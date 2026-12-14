import {
  type Candle,
  intervalMs,
  type PoolCandles,
  type SimulationResult,
} from "@fabriq/longtail-contracts";
import { type Position, value } from "@fabriq/longtail-contracts/position";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { recommendationCutoff, stressDays } from "./range-recommendations";
import { stressPosition } from "./stress-distribution";

export const SOL_MARKET = {
  address: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
  base: "So11111111111111111111111111111111111111112",
} as const;
const dayMs = intervalMs["1d"];

/** Opening UTC millisecond of the later day, and signed USD returns. */
export type PairedMove = { day: number; base: number; quote: number };
type Market = { address: string; base: string };
type Outcome = PairedMove & { loss: number; holdLoss: number };

function traded({ low, high, open, close, volume }: Candle) {
  return (
    [low, high, open, close, volume].every(Number.isFinite) &&
    volume > 0 &&
    low > 0 &&
    low <= Math.min(open, close) &&
    high >= Math.max(open, close)
  );
}

function dailyCloses(page: PoolCandles, market: Market, cutoff: number) {
  if (
    page.pool !== market.address ||
    page.base !== market.base ||
    page.interval !== "1d" ||
    page.source !== "CoinGecko" ||
    !Number.isSafeInteger(page.fetchedAt) ||
    page.fetchedAt < cutoff ||
    !Array.isArray(page.bars)
  ) {
    return;
  }
  // One extra close seeds the first return. A conflicting duplicate cannot
  // supply either leg of a return, regardless of the incoming page order.
  const start = cutoff - (stressDays + 1) * dayMs;
  const closes = new Map<number, number>();
  for (const bar of page.bars) {
    const day = bar.time;
    if (
      !Number.isSafeInteger(day) ||
      day < start ||
      day >= cutoff ||
      day % dayMs !== 0
    ) {
      continue;
    }
    const prior = closes.get(day);
    const usable = (prior === undefined || prior === bar.close) && traded(bar);
    closes.set(day, usable ? bar.close : 0);
  }
  return closes;
}

function change(closes: Map<number, number>, day: number) {
  const close = closes.get(day);
  const previous = closes.get(day - dayMs);
  if (close && previous) {
    const fraction = Number((close / previous - 1).toFixed(8));
    if (Number.isFinite(fraction) && fraction > -1) {
      return fraction === 0 ? 0 : fraction;
    }
  }
}

// Both endpoints must trade on both markets on consecutive days. Carrying
// prices through a gap would pair moves over different elapsed periods.
export function pairedMoves(
  page: PoolCandles,
  solPage: PoolCandles,
  market: Market & { quote: string },
  entry: number
): PairedMove[] {
  if (
    !Number.isSafeInteger(entry) ||
    entry <= 0 ||
    market.quote !== SOL_MARKET.base ||
    market.base === SOL_MARKET.base ||
    market.address === SOL_MARKET.address
  ) {
    return [];
  }
  const cutoff = recommendationCutoff(entry, "1d");
  const token = dailyCloses(page, market, cutoff);
  const sol = dailyCloses(solPage, SOL_MARKET, cutoff);
  if (!(token && sol)) {
    return [];
  }
  const moves: PairedMove[] = [];
  for (let day = cutoff - stressDays * dayMs; day < cutoff; day += dayMs) {
    const base = change(token, day);
    const quote = change(sol, day);
    if (base !== undefined && quote !== undefined) {
      moves.push({ day, base, quote });
    }
  }
  return moves;
}

function validMove({ day, base, quote }: PairedMove, cutoff: number) {
  return (
    Number.isSafeInteger(day) &&
    day % dayMs === 0 &&
    day >= cutoff - stressDays * dayMs &&
    day < cutoff &&
    Number.isFinite(base) &&
    Number.isFinite(quote) &&
    base > -1 &&
    quote > -1
  );
}

function revalue(
  r: SimulationResult,
  position: Position,
  { day, base, quote }: PairedMove
): Outcome | undefined {
  const quoteUsd = r.entryQuoteUsd * (1 + quote);
  const price = (r.entryPrice * (1 + base)) / quoteUsd;
  if (!(Number.isFinite(price) && price > 0 && quoteUsd > 0)) {
    return;
  }
  // Equal returns preserve the price ratio and the sampled DLMM bin mix.
  const held =
    base === quote
      ? -r.capital * base
      : -r.entry.base * r.entryPrice * base -
        r.entry.quote * r.entryQuoteUsd * quote;
  const principal =
    base === quote
      ? held
      : r.capital - value(position.amounts(price), price) * quoteUsd;
  if (!(Number.isFinite(held) && Number.isFinite(principal))) {
    return;
  }
  return {
    day,
    base,
    quote,
    // Keep sub-cent precision while suppressing arithmetic noise at ties.
    loss: Number(Math.max(0, principal + (r.costUsd ?? 0)).toPrecision(14)),
    holdLoss: Number(Math.max(0, held).toPrecision(14)),
  };
}

// Apply each historical pair independently to the same entry balances.
// No earned fees, one round trip, and no costs on the holding benchmark.
export function pairedOutcomes(
  result: SimulationResult,
  snapshot: ReplaySnapshot,
  moves: readonly PairedMove[],
  budget: number
) {
  const costs = result.costUsd ?? 0;
  if (
    !(
      Number.isSafeInteger(result.start) &&
      moves.length &&
      moves.length <= stressDays &&
      Number.isFinite(budget) &&
      budget >= 0 &&
      Number.isFinite(costs) &&
      costs >= 0 &&
      costs <= result.capital
    )
  ) {
    return;
  }
  const position = stressPosition(result, snapshot);
  if (!position) {
    return;
  }
  const cutoff = recommendationCutoff(result.start, "1d");
  const seen = new Set<number>();
  const rows: Outcome[] = [];
  for (const move of moves) {
    if (!validMove(move, cutoff) || seen.has(move.day)) {
      return;
    }
    const row = revalue(result, position, move);
    if (!row) {
      return;
    }
    seen.add(move.day);
    rows.push(row);
  }
  rows.sort((a, b) => a.loss - b.loss || a.day - b.day);
  const losses = rows.map((row) => row.loss);
  const total = losses.length;
  const lower = losses[Math.floor((total - 1) / 2)];
  const upper = losses[Math.floor(total / 2)];
  return {
    total,
    exceeded: losses.filter((loss) => loss > budget).length,
    tail: rows[Math.ceil(0.95 * total) - 1],
    worst: rows[total - 1],
    medianLoss: (lower + upper) / 2,
    losses,
  };
}
