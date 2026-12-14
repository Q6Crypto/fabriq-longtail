import {
  intervalMs,
  maxCapital,
  type SimulationResult,
  validRange,
} from "@fabriq/longtail-contracts";
import {
  openPosition,
  type Position,
  value,
} from "@fabriq/longtail-contracts/position";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import {
  type Recommendations,
  recommendationCutoff,
  recommendationWindow,
  stressDays,
  stressHorizon,
} from "./range-recommendations";

type Inputs = {
  result: SimulationResult;
  snapshot: ReplaySnapshot;
  book: Recommendations;
  budget: number;
  quoteChange?: number;
};

function observations(r: SimulationResult, book: Recommendations) {
  const { stress, asOf } = book;
  const { interval, windowMinutes } = recommendationWindow(r.minutes);
  const cutoff = recommendationCutoff(r.start, interval);
  const step = intervalMs[interval];
  const day = intervalMs["1d"];
  const midnight = recommendationCutoff(r.start, "1d");
  const days = stressHorizon(r.minutes);
  if (
    book.source === "CoinGecko" &&
    book.interval === interval &&
    book.windowMinutes === windowMinutes &&
    asOf % step === 0 &&
    asOf <= cutoff &&
    cutoff - asOf <= Math.max(30 * intervalMs["1m"], 2 * step) &&
    stress &&
    (stress.days ?? 1) === days &&
    Array.isArray(stress.intraday) &&
    stress.worstDay % day === 0 &&
    stress.worstDay >= midnight - stressDays * day &&
    stress.worstDay + days * day <= midnight &&
    stress.intraday.length > 0 &&
    stress.intraday.length <= stressDays - days + 1
  ) {
    return stress.intraday;
  }
}

function same(a: number, b: number) {
  return Number.isFinite(a) && Math.abs(a - b) <= 1e-10 * Math.abs(a);
}

// Snapshots have no address. The caller selects the pool, and we reconcile
// its opening marks and inventory before applying shocks to this position.
export function stressPosition(r: SimulationResult, snapshot: ReplaySnapshot) {
  const { capital, entryQuoteUsd: quote, range } = r;
  const { market, samples, rows } = snapshot;
  const first = samples.find((s) => s.slot === 0);
  const price = first?.price ?? rows[0];
  if (
    snapshot.start !== r.start ||
    snapshot.end !== r.end ||
    r.end - r.start !== r.minutes * intervalMs["1m"] ||
    !(range && validRange(range) && capital >= 0.01 && capital <= maxCapital) ||
    !(quote > 0 && price > 0 && quote === rows[3]) ||
    !same(price * quote, r.entryPrice)
  ) {
    return;
  }
  try {
    const position = openPosition({
      market,
      price,
      capital: capital / quote,
      range: { low: range.low / quote, high: range.high / quote },
      binBaseFraction: first?.binBaseFraction,
    });
    if (
      position.model === r.model &&
      same(position.entry.base, r.entry.base) &&
      same(position.entry.quote, r.entry.quote)
    ) {
      return position;
    }
  } catch {
    return;
  }
}

type Observation = { drop: number; loss: number; held: number };

function reprice(
  r: SimulationResult,
  position: Position,
  drop: number,
  quoteChange: number
): Observation | undefined {
  if (!(Number.isFinite(drop) && drop >= 0 && drop < 1)) {
    return;
  }
  const quote = r.entryQuoteUsd * (1 + quoteChange);
  const price = (r.entryPrice * (1 - drop)) / quote;
  if (!(Number.isFinite(price) && price > 0)) {
    return;
  }
  // Equal moves leave the native ratio and the opening bin mix intact.
  const unchanged = drop === -quoteChange;
  const held = unchanged
    ? r.capital * drop
    : r.capital - value(r.entry, price) * quote;
  const change = unchanged
    ? held
    : r.capital - value(position.amounts(price), price) * quote;
  if (Number.isFinite(change) && Number.isFinite(held)) {
    // Suppress binary roundoff at exact budget ties (e.g. $1.60 + $0.05)
    // without rounding small losses to display cents.
    const loss = Number(Math.max(0, change + (r.costUsd ?? 0)).toPrecision(15));
    return {
      drop,
      loss,
      held: Math.max(0, held),
    };
  }
}

// Each complete window's open-to-low move independently stresses the same
// entry inventory. Shifts are fractions in USD. Deduct round-trip costs
// only from the LP, with no accrued fees. Equality is within budget.
export function stressDistribution({
  result: r,
  snapshot,
  book,
  budget,
  quoteChange = 0,
}: Inputs) {
  const drops = observations(r, book);
  const costs = r.costUsd ?? 0;
  if (
    !(
      drops &&
      Number.isFinite(budget) &&
      budget >= 0 &&
      Number.isFinite(quoteChange) &&
      quoteChange > -1 &&
      costs >= 0 &&
      costs <= r.capital
    )
  ) {
    return;
  }
  const position = stressPosition(r, snapshot);
  if (!position) {
    return;
  }
  const rows: Observation[] = [];
  for (const drop of drops) {
    const row = reprice(r, position, drop, quoteChange);
    if (!row) {
      return;
    }
    rows.push(row);
  }
  const total = rows.length;
  const losses = rows.map((row) => row.loss);
  // Rank by actual loss. A one-sided position can plateau, so use drop as
  // the tiebreaker and keep the held loss paired with the same observation.
  rows.sort((a, b) => a.loss - b.loss || a.drop - b.drop);
  const tail = rows[Math.ceil(0.95 * total) - 1];
  const worst = rows[total - 1];
  const lower = rows[Math.floor((total - 1) / 2)];
  const upper = rows[Math.floor(total / 2)];
  return {
    total,
    days: stressHorizon(r.minutes),
    exceeded: losses.filter((loss) => loss > budget).length,
    medianLoss: (lower.loss + upper.loss) / 2,
    tailLoss: tail.loss,
    worstLoss: worst.loss,
    tailHoldLoss: tail.held,
    tailDrop: tail.drop,
    worstDrop: worst.drop,
    losses,
  };
}
