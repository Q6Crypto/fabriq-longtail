import { intervalMs, maxCapital } from "@fabriq/ranchlab-contracts";
import { nearHold } from "./data";
import type { DepthSlice } from "./refit-depth";

/** End values and native liquidity per dollar, with bounds relative to entry. */
export type RefitRow = {
  day: number;
  hold: number;
  principal: number;
  depth: number;
  eligibleVolume: number;
  low: number;
  high: number;
  active: number;
  hours: number;
  slices?: readonly DepthSlice[];
};

type RefitSettings = {
  capital: number;
  costUsd: number;
  competitor: number;
  multiplier?: number;
  feeBps: number;
  lpPercent: number;
};

function checkSettings(settings: RefitSettings) {
  const {
    capital,
    costUsd,
    competitor,
    feeBps,
    lpPercent,
    multiplier = 1,
  } = settings;
  if (
    !(
      [capital, costUsd, competitor, feeBps, lpPercent].every(
        Number.isFinite
      ) &&
      capital >= 0.01 &&
      capital <= maxCapital &&
      costUsd >= 0 &&
      costUsd <= capital &&
      competitor >= 0 &&
      Number.isFinite(multiplier) &&
      multiplier >= 0 &&
      feeBps >= 0 &&
      feeBps < 10_000 &&
      lpPercent >= 0 &&
      lpPercent <= 100
    )
  ) {
    throw new RangeError(
      "Invalid daily refit costs, liquidity or fee settings."
    );
  }
}

function checkSlices({ slices, eligibleVolume }: RefitRow) {
  if (!slices) {
    return;
  }
  const volume = slices.reduce((sum, s) => sum + s.volume, 0);
  if (
    !slices.every(
      (s) =>
        Number.isFinite(s.liquidity) &&
        s.liquidity > 0 &&
        Number.isFinite(s.volume) &&
        s.volume >= 0 &&
        Number.isInteger(s.hours) &&
        s.hours > 0
    ) ||
    slices.reduce((sum, s) => sum + s.hours, 0) !== 24 ||
    Math.abs(volume - eligibleVolume) > 1e-10 * Math.max(1, eligibleVolume)
  ) {
    throw new RangeError("Invalid hourly depth or volume.");
  }
}

function checkRow(row: RefitRow, previous: number) {
  checkSlices(row);
  const {
    day,
    hold,
    principal,
    depth,
    eligibleVolume,
    low,
    high,
    active,
    hours,
  } = row;
  if (
    !(
      Number.isSafeInteger(day) &&
      day > previous &&
      day % intervalMs["1d"] === 0
    )
  ) {
    throw new RangeError("Expected distinct, ordered UTC days.");
  }
  if (
    !(
      [hold, principal, depth, low, high].every(
        (v) => Number.isFinite(v) && v > 0
      ) &&
      high > low &&
      Number.isFinite(eligibleVolume) &&
      eligibleVolume >= 0
    )
  ) {
    throw new RangeError("Invalid daily refit position.");
  }
  if (
    !(
      Number.isInteger(hours) &&
      hours >= 0 &&
      hours <= 24 &&
      Number.isFinite(active) &&
      active >= 0 &&
      active <= 1 &&
      active <= hours / 24 + 1e-9 &&
      (active > 0 || eligibleVolume === 0)
    )
  ) {
    throw new RangeError("Invalid daily refit activity.");
  }
}

// The fee hurdle is independent of the assumed competing liquidity.
// A null required share means even all eligible fees fall short. A zero
// share means holding is already matched and competition has no ceiling.
function breakEven(needed: number, available: number, depth: number) {
  if (needed <= 0) {
    return { requiredShare: 0, maxCompetitor: null };
  }
  if (needed > available) {
    return { requiredShare: null, maxCompetitor: null };
  }
  const requiredShare = needed / available;
  const maxCompetitor = depth * ((available - needed) / needed);
  if (!Number.isFinite(maxCompetitor)) {
    throw new RangeError("Unrepresentable break-even liquidity.");
  }
  return { requiredShare, maxCompetitor };
}

// Price every interval independently. A single average depth would ignore
// both the changing denominator and which intervals actually earned fees.
function allocate(
  row: RefitRow,
  depth: number,
  { competitor, multiplier = 1 }: RefitSettings
) {
  if (!row.slices) {
    const share = depth / (depth + competitor * multiplier);
    return { share, peak: share };
  }
  let weighted = 0;
  let peak = 0;
  let total = 0;
  for (const s of row.slices) {
    const share = depth / (depth + s.liquidity * multiplier);
    weighted += share * s.volume;
    total += s.volume;
    if (s.volume > 0) {
      peak = Math.max(peak, share);
    }
  }
  return { share: total > 0 ? weighted / total : 0, peak };
}
function priceDay(row: RefitRow, settings: RefitSettings) {
  const { capital, costUsd, competitor, feeBps, lpPercent } = settings;
  const depth = capital * row.depth;
  const { share, peak } = allocate(row, depth, settings);
  const available = row.eligibleVolume * (feeBps / 10_000) * (lpPercent / 100);
  const fees = share * available;
  const principal = row.principal * capital;
  const held = row.hold * capital;
  const hurdle = held - principal + costUsd;
  // Two rounded balances can make a 100% break-even share appear impossible.
  const tolerance = 8 * Number.EPSILON * Math.max(held, principal, available);
  const needed =
    available > 0 && hurdle > 0 && Math.abs(hurdle - available) <= tolerance
      ? available
      : hurdle;
  const edge = fees - needed;
  const pnl = principal - capital + fees - costUsd;
  if (
    !(
      depth > 0 &&
      [held, depth + competitor, fees, edge, pnl].every(Number.isFinite)
    )
  ) {
    throw new RangeError("Unrepresentable daily refit result.");
  }
  return {
    ...row,
    peak,
    share,
    fees,
    edge,
    pnl,
    ...breakEven(needed, available, depth),
  };
}

function median(values: number[]) {
  values.sort((a, b) => a - b);
  const center = (values.length - 1) / 2;
  return values[Math.floor(center)] / 2 + values[Math.ceil(center)] / 2;
}

export function refitReport(
  inputs: readonly RefitRow[],
  settings: RefitSettings
) {
  checkSettings(settings);
  if (!inputs.length) {
    throw new RangeError("Expected at least one daily refit.");
  }
  const rows = inputs.map((row, i) => {
    checkRow(row, inputs[i - 1]?.day ?? -1);
    return priceDay(row, settings);
  });
  const tie = (row: (typeof rows)[number]) =>
    nearHold(row.edge, settings.capital);
  // Sum the unrounded, equally funded trades. The win threshold affects
  // the count only. Near ties still contribute their full dollar outcome.
  const totalEdge = rows.reduce((sum, r) => sum + r.edge, 0);
  const totalPnl = rows.reduce((sum, r) => sum + r.pnl, 0);
  const totalHold = rows.reduce(
    (sum, r) => sum + (r.hold - 1) * settings.capital,
    0
  );
  if (![totalEdge, totalPnl, totalHold].every(Number.isFinite)) {
    throw new RangeError("Unrepresentable total for daily entries.");
  }
  return {
    rows,
    totalEdge,
    totalPnl,
    totalHold,
    meanEdge: totalEdge / rows.length,
    maxShare: rows.reduce((max, r) => Math.max(r.peak, max), 0),
    profitable: rows.filter(({ pnl }) => pnl > 0).length,
    wins: rows.filter((r) => r.edge > 0 && !tie(r)).length,
    ties: rows.filter(tie).length,
    medianEdge: median(rows.map((r) => r.edge)),
    medianPnl: median(rows.map((r) => r.pnl)),
    medianFees: median(rows.map((r) => r.fees)),
    medianActive: median(rows.map((r) => r.active)),
    overCapacity: rows.filter(({ peak }) => peak >= 0.1).length,
    impossible: rows.filter(({ requiredShare }) => requiredShare === null)
      .length,
  };
}

// Hold each position's native liquidity and each day's eligible volume
// fixed. Every fee share decreases with competition. Solve for zero
// *total* edge rather than interpolating win counts or the median.
export function breakEvenCompetition(
  rows: readonly RefitRow[],
  settings: RefitSettings
) {
  checkSettings(settings);
  const { capital, costUsd, feeBps, lpPercent, competitor } = settings;
  if (!(competitor > 0 && rows.length)) {
    return;
  }
  const required = rows.reduce(
    (sum, r) => sum + (r.hold * capital - r.principal * capital + costUsd),
    0
  );
  if (required <= 0) {
    return "unlimited" as const;
  }
  const terms = rows.flatMap((r) => {
    checkSlices(r);
    const periods = r.slices ?? [
      { liquidity: competitor, volume: r.eligibleVolume },
    ];
    return periods.map((s) => ({
      depth: (r.depth * capital) / s.liquidity,
      revenue: (s.volume * feeBps * lpPercent) / 1_000_000,
    }));
  });
  const fees = (m: number) =>
    terms.reduce((sum, t) => sum + (t.revenue * t.depth) / (t.depth + m), 0);
  const maximum = terms.reduce((sum, t) => sum + t.revenue, 0);
  if (
    Math.abs(maximum - required) <=
    8 * Number.EPSILON * Math.max(maximum, required)
  ) {
    return 0;
  }
  if (maximum < required) {
    return;
  }
  // For m>0, sum(revenue*depth/m) bounds total fees from above.
  let high = terms.reduce((sum, t) => sum + t.revenue * t.depth, 0) / required;
  let low = 0;
  for (let step = 0; step < 64; step++) {
    const mid = (low + high) / 2;
    if (fees(mid) >= required) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return low;
}
