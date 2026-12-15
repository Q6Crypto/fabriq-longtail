import type {
  PnlPoint,
  PriceRange,
  SimulationInput,
  SimulationResult,
} from "./index";
import {
  feeShare,
  openPosition,
  overlap,
  type Position,
  type PositionMarket,
  value,
} from "./position";
import {
  type AccountSample,
  decodeMinutes,
  encodeMinutes,
  type ReplayData,
  type ReplaySnapshot,
  type SimulationPoint,
} from "./snapshot";

export type { PositionMarket } from "./position";
export type { HourlyQuote, ReplayData, ReplaySnapshot } from "./snapshot";

export function captureReplay(
  { dex, binStep, baseDecimals, quoteDecimals, inverted }: PositionMarket,
  { history, helius }: ReplayData
): ReplaySnapshot {
  return {
    version: 1,
    market: { dex, binStep, baseDecimals, quoteDecimals, inverted },
    start: history.start,
    end: history.end,
    estimatedPriceMinutes: history.estimatedPriceMinutes,
    carriedMinutes: history.carriedMinutes ?? 0,
    hourlyQuotes: history.hourlyQuotes,
    hourlyFeeMinutes: history.hourlyFeeMinutes,
    requested: helius.requested,
    status: helius.status,
    ...encodeMinutes(history.points, helius.samples),
  };
}

export function restoreReplay(snapshot: ReplaySnapshot): {
  market: PositionMarket;
  data: ReplayData;
} {
  const { market, start, end, samples, requested, status } = snapshot;
  return {
    market,
    data: {
      history: {
        start,
        end,
        points: decodeMinutes(snapshot),
        inverted: market.inverted,
        baseDecimals: market.baseDecimals,
        quoteDecimals: market.quoteDecimals,
        estimatedPriceMinutes: snapshot.estimatedPriceMinutes,
        carriedMinutes: snapshot.carriedMinutes ?? 0,
        hourlyQuotes: snapshot.hourlyQuotes,
        hourlyFeeMinutes: snapshot.hourlyFeeMinutes,
      },
      helius: { requested, status, samples },
    },
  };
}

function convert(range: PriceRange | null, rate: number) {
  return range ? { low: range.low * rate, high: range.high * rate } : null;
}
function depth(position: Position, sample?: AccountSample) {
  return position.model === "bins" ? sample?.binValue : sample?.liquidity;
}

function share(
  position: Position,
  sample: AccountSample | undefined,
  point: SimulationPoint
) {
  return feeShare(position, depth(position, sample), point);
}

function earnings(
  position: Position,
  points: SimulationPoint[],
  samples: AccountSample[]
) {
  let cursor = -1;
  let active = 0;
  let fees = 0;
  let total = 0;
  let fallback = 0;
  let missing = 0;
  let eligible = 0;
  const accrued = new Float64Array(points.length);
  for (let index = 1; index < points.length; index++) {
    const point = points[index];
    // A sample is the end-of-slot state. Don't assign future liquidity to
    // earlier fees when a position is added or removed in the next sample.
    const previous = points[index - 1];
    while (
      cursor + 1 < samples.length &&
      samples[cursor + 1].slot <= previous.slot
    ) {
      cursor += 1;
    }
    const fraction = overlap(
      position.bounds,
      point.low,
      point.high,
      position.inverted
    );
    active += fraction * (point.time - previous.time);
    total += point.fees;
    const earned = point.fees * fraction;
    eligible += earned;
    const weight = earned ? share(position, samples[cursor], point) : null;
    if (weight) {
      fees += earned * weight.fraction;
    } else {
      missing += earned;
    }
    if (weight?.fallback) {
      fallback += earned;
    }
    accrued[index] = fees;
  }
  return {
    accrued,
    fees,
    poolFees: total,
    active,
    tvlFeeShare: eligible ? fallback / eligible : 0,
    missingFeesUsd: missing,
  };
}

function valuation(
  position: Position,
  point: SimulationPoint,
  sample?: AccountSample
) {
  const price = sample?.price ?? point.price;
  const amounts = position.amounts(price, sample?.binBaseFraction);
  return { price, amounts, principal: value(amounts, price) * point.quoteUsd };
}

function appendExtremes(series: PnlPoint[], low: PnlPoint, high: PnlPoint) {
  if (low === high) {
    series.push(low);
  } else if (low.time < high.time) {
    series.push(low, high);
  } else {
    series.push(high, low);
  }
}

// Minute marks are evenly spaced. Keep both endpoints and reduce only the
// interior to at most 249 buckets of chronologically ordered low/high marks.
function plotPoints(
  points: SimulationPoint[],
  capital: number,
  legacyPlot: boolean,
  pnlAt: (index: number) => number
) {
  let peak = capital;
  let maxDrawdown = 0;
  let maxDrawdownUsd = 0;
  const last = points.length - 1;
  const stride = points.length <= 500 ? 1 : Math.ceil((last - 1) / 249);
  // Native bin arithmetic can differ by a few ULPs across runtimes. For
  // chart selection only, retain the first low and last high of a flat run.
  const tolerance = legacyPlot ? 0 : 64 * Number.EPSILON * capital;
  function mark(index: number) {
    const pnl = pnlAt(index);
    if (!Number.isFinite(pnl)) {
      throw new Error("Invalid position valuation.");
    }
    const equity = capital + pnl;
    peak = Math.max(peak, equity);
    const decline = (peak - equity) / peak;
    if (decline > maxDrawdown) {
      maxDrawdown = decline;
      maxDrawdownUsd = peak - equity;
    }
    return { time: points[index].time, pnl };
  }
  // The original deposit is the first high-water mark. Opening costs can
  // create the largest drawdown even when the position only gains afterward.
  const series: PnlPoint[] = [mark(0)];
  for (let first = 1; first < last; first += stride) {
    const limit = Math.min(last, first + stride);
    let low = mark(first);
    let high = low;
    for (let i = first + 1; i < limit; i++) {
      const point = mark(i);
      if (point.pnl < low.pnl - tolerance) {
        low = point;
      }
      if (point.pnl >= high.pnl - tolerance) {
        high = point;
      }
    }
    appendExtremes(series, low, high);
  }
  series.push(mark(last));
  return { pnlSeries: series, maxDrawdown, maxDrawdownUsd };
}

export function replay(
  input: SimulationInput,
  market: PositionMarket,
  { history, helius }: ReplayData,
  {
    legacyPlot = false,
    legacyCloseCosts = false,
  }: { legacyPlot?: boolean; legacyCloseCosts?: boolean } = {}
): SimulationResult {
  const { points, start, end } = history;
  const entry = points[0];
  const exit = points.at(-1);
  if (!exit || points.length < 2 || end <= start) {
    throw new Error("Missing replay period.");
  }
  const samples = helius.samples.slice().sort((a, b) => a.slot - b.slot);
  const bySlot = new Map(samples.map((s) => [s.slot, s]));
  const opening = bySlot.get(entry.slot);
  const initial = opening?.price ?? entry.price;
  const position = openPosition({
    market,
    range: convert(input.range, 1 / entry.quoteUsd),
    price: initial,
    capital: input.capital / entry.quoteUsd,
    binBaseFraction: opening?.binBaseFraction,
  });
  const {
    price: final,
    amounts,
    principal,
  } = valuation(position, exit, bySlot.get(exit.slot));
  const holdValue = value(position.entry, final) * exit.quoteUsd;
  const { fees, accrued, active, poolFees, tvlFeeShare, missingFeesUsd } =
    earnings(position, points, samples);
  const costs = input.costUsd ?? 0;
  if (!(costs >= 0 && costs <= input.capital)) {
    throw new Error("Invalid round trip costs.");
  }
  const finalValue = principal + fees - costs;
  const pnl = finalValue - input.capital;
  // Each mark answers what the LP would net if closed at that instant.
  // Only verification of earlier exports uses the former gross interim marks.
  const reserved = legacyCloseCosts ? 0 : costs;
  const risk = plotPoints(points, input.capital, legacyPlot, (index) => {
    if (index === 0) {
      return reserved ? -reserved : 0;
    }
    if (index === points.length - 1) {
      return pnl;
    }
    const point = points[index];
    const mark = valuation(position, point, bySlot.get(point.slot));
    return mark.principal + accrued[index] - reserved - input.capital;
  });
  if (
    ![
      finalValue,
      holdValue,
      principal,
      position.depth,
      fees,
      active,
      poolFees,
    ].every(Number.isFinite)
  ) {
    throw new Error("Invalid liquidity simulation.");
  }
  return {
    ...input,
    start,
    end,
    model: position.model,
    entryPrice: initial * entry.quoteUsd,
    exitPrice: final * exit.quoteUsd,
    entryQuoteUsd: entry.quoteUsd,
    exitQuoteUsd: exit.quoteUsd,
    effectiveRange: convert(position.effective, entry.quoteUsd),
    entry: position.entry,
    exit: amounts,
    holdValue,
    impermanentLoss: principal - holdValue,
    finalValue,
    pnl,
    ...risk,
    breakEvenFees: Math.max(0, holdValue - principal + costs),
    fees,
    poolFees,
    inRange: active / (end - start),
    helius: {
      requested: helius.requested,
      status: helius.status,
      samples: samples.length,
      depthSamples: samples.filter((s) => (depth(position, s) ?? 0) > 0).length,
      zeroDepthSamples: samples.filter((s) => depth(position, s) === 0).length,
    },
    coverage: {
      estimatedPriceMinutes: history.estimatedPriceMinutes,
      carriedMinutes: history.carriedMinutes ?? 0,
      hourlyFeeMinutes: history.hourlyFeeMinutes,
      tvlFeeShare,
      missingFeesUsd,
    },
  };
}
