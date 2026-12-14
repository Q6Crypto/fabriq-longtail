import {
  intervalMs,
  type PoolCandles,
  type SimulationResult,
} from "@fabriq/longtail-contracts";
import { type Position, value } from "@fabriq/longtail-contracts/position";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import {
  recommendationCutoff,
  stressDays,
  stressHorizon,
  stressWindows,
} from "./range-recommendations";
import { stressPosition } from "./stress-distribution";

export const SOL_MARKET = {
  address: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
  base: "So11111111111111111111111111111111111111112",
} as const;
const dayMs = intervalMs["1d"];

/** Opening UTC millisecond of the later day, and signed USD returns. */
export type PairedMove = {
  day: number;
  base: number;
  quote: number;
  days?: number;
};
type Market = { address: string; base: string };
type Outcome = PairedMove & {
  loss: number;
  holdLoss: number;
  breakEvenFees: number;
};

function signedReturn(change?: number) {
  if (change !== undefined) {
    const fraction = Number(change.toFixed(8));
    if (Number.isFinite(fraction) && fraction > -1) {
      return fraction === 0 ? 0 : fraction;
    }
  }
}

// Match windows by the last traded day and require a preceding close on both pools.
export function pairedMoves(
  page: PoolCandles,
  solPage: PoolCandles,
  market: Market & { quote: string },
  window: number | { entry: number; minutes: number }
): PairedMove[] {
  const { entry, minutes } =
    typeof window === "number" ? { entry: window, minutes: 1440 } : window;
  if (
    !Number.isSafeInteger(entry) ||
    entry <= 0 ||
    market.quote !== SOL_MARKET.base ||
    market.base === SOL_MARKET.base ||
    market.address === SOL_MARKET.address
  ) {
    return [];
  }
  const days = stressHorizon(minutes);
  const sol = new Map(
    stressWindows(solPage, SOL_MARKET, entry, minutes).map(
      ({ end, change }) => [end, signedReturn(change)]
    )
  );
  const moves: PairedMove[] = [];
  for (const { end, change } of stressWindows(page, market, entry, minutes)) {
    const base = signedReturn(change);
    const quote = sol.get(end);
    if (base !== undefined && quote !== undefined) {
      moves.push({ day: end, base, quote, ...(days > 1 && { days }) });
    }
  }
  return moves;
}

function validMove(
  { day, base, quote, days = 1 }: PairedMove,
  cutoff: number,
  horizon: number
) {
  return (
    Number.isSafeInteger(day) &&
    day % dayMs === 0 &&
    days === horizon &&
    day >= cutoff - (stressDays - days + 1) * dayMs &&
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
    // Compare signed changes before clamping. Holding can gain while LP loses.
    breakEvenFees: Math.max(0, principal - held + (r.costUsd ?? 0)),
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
  const days = stressHorizon(result.minutes);
  const seen = new Set<number>();
  const rows: Outcome[] = [];
  for (const move of moves) {
    if (!validMove(move, cutoff, days) || seen.has(move.day)) {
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
    days,
    exceeded: losses.filter((loss) => loss > budget).length,
    tail: rows[Math.ceil(0.95 * total) - 1],
    worst: rows[total - 1],
    medianLoss: (lower + upper) / 2,
    losses,
    rows,
    feeHurdles: rows.map((row) => row.breakEvenFees).sort((a, b) => a - b),
  };
}

// A fee estimate for a partial day cannot be compared to whole days of
// price movement. Keep this test on exact, matching horizons.
export function coverageAtFees(
  result: SimulationResult,
  snapshot: ReplaySnapshot,
  moves: readonly PairedMove[],
  fees: number
) {
  if (
    moves.length < 20 ||
    result.minutes % 1440 !== 0 ||
    !Number.isFinite(fees) ||
    fees < 0
  ) {
    return;
  }
  const history = pairedOutcomes(result, snapshot, moves, 0);
  if (!history) {
    return;
  }
  const { feeHurdles, total, days } = history;
  const median =
    (feeHurdles[Math.floor((total - 1) / 2)] +
      feeHurdles[Math.floor(total / 2)]) /
    2;
  const covered = feeHurdles.filter((needed) => fees >= needed).length;
  const halfCovered = feeHurdles.filter((needed) => fees / 2 >= needed).length;
  const tail = feeHurdles[Math.ceil(total * 0.95) - 1];
  return { days, fees, covered, halfCovered, total, median, tail };
}
