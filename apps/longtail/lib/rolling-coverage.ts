import { intervalMs, type SimulationResult } from "@fabriq/longtail-contracts";
import {
  overlap,
  type Position,
  value,
} from "@fabriq/longtail-contracts/position";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import type { DailyTurnover } from "./daily-turnover";
import { feeShareWarningPercent } from "./fee-capacity";
import type { PairedMove } from "./paired-history";
import { recommendationCutoff, stressDays } from "./range-recommendations";
import { stressPosition } from "./stress-distribution";

const dayMs = intervalMs["1d"];
type Rate = { feeBps: number; lpPercent: number };
export type RollingInputs = {
  daily: readonly PairedMove[];
  turnover: readonly DailyTurnover[];
  days: number;
  capUsd?: number;
  dailyLoss?: boolean;
};
type Step = PairedMove & { perBps: number };
type WindowResult = {
  day: number;
  fees: number;
  edge: number;
  pnl: number;
  active: number;
  dailyLoss?: number;
};

// Assume each minute of the sampled replay is equally representative of
// competition while active. The final snapshot has no time weight.
export function activeShare(
  snapshot: ReplaySnapshot,
  position: Position,
  minutes: number
) {
  const samples = snapshot.samples;
  if (samples[0]?.slot !== 0) {
    return;
  }
  let average = 0;
  for (const [i, { slot, liquidity }] of samples.entries()) {
    const end = samples[i + 1]?.slot ?? minutes;
    if (
      !Number.isSafeInteger(slot) ||
      slot > minutes ||
      end < slot ||
      (end === slot && slot !== minutes)
    ) {
      return;
    }
    if (slot === minutes) {
      continue;
    }
    if (
      typeof liquidity !== "number" ||
      !Number.isFinite(liquidity) ||
      liquidity < 0
    ) {
      return;
    }
    if (liquidity > 0) {
      average +=
        (((end - slot) / minutes) * position.depth) /
        (position.depth + liquidity);
    }
  }
  return average;
}

function validCap(capUsd?: number) {
  return capUsd === undefined || (Number.isFinite(capUsd) && capUsd >= 0);
}
function joinDays(
  start: number,
  moves: readonly PairedMove[],
  turnover: readonly DailyTurnover[],
  capUsd?: number
) {
  if (!validCap(capUsd)) {
    return;
  }
  const ceiling =
    capUsd === undefined ? Number.POSITIVE_INFINITY : capUsd / 10_000;
  const end = recommendationCutoff(start, "1d");
  const valid = (day: number) =>
    Number.isSafeInteger(day) &&
    day % dayMs === 0 &&
    day < end &&
    day >= end - stressDays * dayMs;
  if (moves.length > stressDays || turnover.length > stressDays) {
    return;
  }
  const fees = new Map<number, number>();
  for (const { day, perBps } of turnover) {
    if (
      !valid(day) ||
      fees.has(day) ||
      !Number.isFinite(perBps) ||
      perBps < 0
    ) {
      return;
    }
    fees.set(day, Math.min(perBps, ceiling));
  }
  const series: Step[] = [];
  let previous = 0;
  for (const { day, base, quote, days = 1 } of moves) {
    if (
      !valid(day) ||
      day <= previous ||
      days !== 1 ||
      !Number.isFinite(base) ||
      !Number.isFinite(quote) ||
      base <= -1 ||
      quote <= -1
    ) {
      return;
    }
    previous = day;
    const perBps = fees.get(day);
    if (perBps !== undefined) {
      series.push({ day, base, quote, perBps });
    }
  }
  return series;
}

// Reset to the same opening balances for each contiguous window. Only the
// relative path determines range crossings. Each day's volume is spread
// evenly along the log-price segment connecting its two closes.
function roll(
  r: SimulationResult,
  position: Position,
  steps: Step[],
  {
    sharePerBp,
    measureLoss = false,
  }: { sharePerBp: number; measureLoss?: boolean }
): WindowResult | undefined {
  let quote = r.entryQuoteUsd;
  let price = r.entryPrice / quote;
  let fees = 0;
  let active = 0;
  let lowest = r.capital;
  for (const step of steps) {
    const next = price * ((1 + step.base) / (1 + step.quote));
    quote *= 1 + step.quote;
    if (
      !(
        next > 0 &&
        quote > 0 &&
        Number.isFinite(next) &&
        Number.isFinite(quote)
      )
    ) {
      return;
    }
    const fraction = overlap(
      position.bounds,
      Math.min(price, next),
      Math.max(price, next),
      position.inverted
    );
    active += fraction;
    fees += step.perBps * fraction * sharePerBp;
    price = next;
    if (measureLoss) {
      lowest = Math.min(lowest, value(position.amounts(price), price) * quote);
    }
  }
  const principal = value(position.amounts(price), price) * quote;
  const hold = value(r.entry, price) * quote;
  const net = fees - (r.costUsd ?? 0);
  const edge = principal - hold + net;
  const pnl = principal - r.capital + net;
  const last = steps.at(-1);
  if (!(last && [edge, pnl, fees, active].every(Number.isFinite))) {
    return;
  }
  return {
    day: last.day,
    fees,
    edge,
    pnl,
    active: active / steps.length,
    ...(measureLoss && { dailyLoss: r.capital - lowest + (r.costUsd ?? 0) }),
  };
}
function median(values: number[]) {
  values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return (values[middle] + values[Math.floor((values.length - 1) / 2)]) / 2;
}

// Collapse the known replay to its two endpoint marks. Use the same
// volume, fee tier and LP cut as the intraday CoinGecko estimate.
export function dailyCalibration(
  r: SimulationResult,
  snapshot: ReplaySnapshot,
  { volumeUsd, feeBps, lpPercent }: Rate & { volumeUsd: number }
) {
  if (
    r.minutes !== 1440 ||
    r.model !== "concentrated" ||
    !(
      Number.isFinite(volumeUsd) &&
      volumeUsd >= 0 &&
      Number.isFinite(feeBps) &&
      feeBps >= 0 &&
      feeBps < 10_000 &&
      Number.isFinite(lpPercent) &&
      lpPercent >= 0 &&
      lpPercent <= 100
    )
  ) {
    return;
  }
  const position = stressPosition(r, snapshot);
  if (!position) {
    return;
  }
  const share = activeShare(snapshot, position, r.minutes);
  if (share === undefined) {
    return;
  }
  const step = {
    day: r.end,
    base: r.exitPrice / r.entryPrice - 1,
    quote: r.exitQuoteUsd / r.entryQuoteUsd - 1,
    perBps: volumeUsd / 10_000,
  };
  const row = roll(r, position, [step], {
    sharePerBp: (share * feeBps * lpPercent) / 100,
  });
  if (!row) {
    return;
  }
  return { fees: row.fees, active: row.active, edge: row.edge };
}

function limitShare(rows: WindowResult[], share: number) {
  const cap = feeShareWarningPercent / 100;
  if (share <= cap) {
    return;
  }
  const reduced = rows.map((row) => row.edge - row.fees * (1 - cap / share));
  return {
    percent: feeShareWarningPercent,
    covered: reduced.filter((v) => v >= 0).length,
    median: median(reduced),
  };
}

function summarize(
  rows: WindowResult[],
  r: SimulationResult,
  days: number,
  share: number
) {
  const total = rows.length;
  const hurdle = r.fees - (r.finalValue - r.holdValue);
  // The replay fee hurdle belongs in this distribution only when the
  // durations agree. It is not itself one of the pre-entry observations.
  const atOrBelow =
    days * 1440 === r.minutes
      ? rows.filter((row) => row.fees - row.edge <= hurdle).length
      : undefined;
  return {
    total,
    days,
    share,
    limited: limitShare(rows, share),
    covered: rows.filter((row) => row.edge >= 0).length,
    halfCovered: rows.filter((row) => row.edge >= row.fees / 2).length,
    medianFees: median(rows.map((row) => row.fees)),
    medianEdge: median(rows.map((row) => row.edge)),
    worstEdge: Math.min(...rows.map((row) => row.edge)),
    medianPnl: median(rows.map((row) => row.pnl)),
    ...(atOrBelow !== undefined && { atOrBelow, hurdle }),
    rows,
  };
}

export function rollingCoverage(
  r: SimulationResult,
  snapshot: ReplaySnapshot,
  { daily: dailyMoves, turnover, days, capUsd, dailyLoss }: RollingInputs,
  { feeBps, lpPercent }: Rate
) {
  if (
    !Number.isInteger(days) ||
    days < 1 ||
    days > 30 ||
    !(
      Number.isFinite(feeBps) &&
      feeBps >= 0 &&
      feeBps < 10_000 &&
      Number.isFinite(lpPercent) &&
      lpPercent >= 0 &&
      lpPercent <= 100
    ) ||
    r.model !== "concentrated"
  ) {
    return;
  }
  const position = stressPosition(r, snapshot);
  if (!position) {
    return;
  }
  const share = activeShare(snapshot, position, r.minutes);
  const series = joinDays(r.start, dailyMoves, turnover, capUsd);
  if (share === undefined || !series) {
    return;
  }
  const rows: WindowResult[] = [];
  for (let i = days - 1; i < series.length; i++) {
    const first = i - days + 1;
    if (series[i].day - series[first].day !== (days - 1) * dayMs) {
      continue;
    }
    const row = roll(r, position, series.slice(first, i + 1), {
      sharePerBp: (share * feeBps * lpPercent) / 100,
      measureLoss: dailyLoss,
    });
    if (!row) {
      return;
    }
    rows.push(row);
  }
  if (rows.length < 20) {
    return;
  }
  return summarize(rows, r, days, share);
}
export type RollingReport = NonNullable<ReturnType<typeof rollingCoverage>>;
