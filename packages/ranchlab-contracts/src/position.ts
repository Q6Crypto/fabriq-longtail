import {
  addressPattern,
  type PriceRange,
  type SimulationResult,
  supportsRanges,
} from "./index";

export type PositionMarket = {
  inverted?: boolean;
  dex: string;
  binStep?: number;
  baseDecimals: number;
  quoteDecimals: number;
};
type Balances = { base: number; quote: number };
export type Position = {
  /** Reversed tick interval only. DLMM uses its own bin edges. */
  inverted?: boolean;
  model: SimulationResult["model"];
  entry: Balances;
  amounts: (price: number, binBaseFraction?: number) => Balances;
  // CLMM liquidity in human token units, or quote notional per DLMM bin.
  depth: number;
  bounds: PriceRange;
  effective: PriceRange | null;
};
export function value(amounts: Balances, price: number) {
  return amounts.base * price + amounts.quote;
}
function clmmUnits({ low, high }: PriceRange, price: number) {
  const root = Math.sqrt(Math.max(low, Math.min(high, price)));
  return { base: 1 / root - 1 / Math.sqrt(high), quote: root - Math.sqrt(low) };
}

function gridPrice(step: number, scale: number) {
  return {
    index: (price: number) => Math.log(price / scale) / step,
    at: (index: number) => scale * Math.exp(step * index),
  };
}

function priceScale(market: PositionMarket) {
  return 10 ** (market.baseDecimals - market.quoteDecimals);
}

const tickLog = Math.log1p(0.0001);
const base58Padding = /^1+/;
export function tickPrice(tick: number, scale: number) {
  return scale * Math.exp(tickLog * tick);
}

// Pre-orientation paper positions and replay files still carry both mints.
// Orca and Raydium order the 32 public-key bytes. Base58 sorts numerically
// by significant digit count, then ASCII, after removing zero-byte padding.
export function legacyTickOrder(dex: string, base: string, quote: string) {
  if (
    !(dex === "orca_whirlpool" || dex === "raydium_clmm") ||
    base === quote ||
    !addressPattern.test(base) ||
    !addressPattern.test(quote)
  ) {
    return;
  }
  const a = base.replace(base58Padding, "");
  const b = quote.replace(base58Padding, "");
  return a.length === b.length ? a > b : a.length > b.length;
}

function snap(market: PositionMarket, range: PriceRange) {
  if (!market.binStep) {
    return range;
  }
  const spacing = market.binStep;
  const scale = priceScale(market);
  const grid = gridPrice(tickLog * spacing, scale);
  const lower = grid.index(range.low);
  const upper = grid.index(range.high);
  // A reciprocal or a USD round trip can move an exact tick by a few
  // billionths of a tick. Bound the tolerance in ticks, not token units.
  const slack = Math.max(1e-9, 1e-7 / spacing);
  const low = Math.floor(lower + slack);
  const high = Math.ceil(upper - slack);
  if (low >= high) {
    return {
      low: grid.at(Math.floor(lower)),
      high: grid.at(Math.max(Math.floor(lower) + 1, Math.ceil(upper))),
    };
  }
  return {
    low: tickPrice(low * spacing, scale),
    high: tickPrice(high * spacing, scale),
  };
}

type EntryArgs = {
  market: PositionMarket;
  range: PriceRange | null;
  price: number;
  // Deposit and range already converted to quote units at entry.
  capital: number;
  binBaseFraction?: number;
};

function bins(
  { market, capital, price, binBaseFraction }: EntryArgs,
  range: PriceRange
): Position {
  const step = Math.log1p((market.binStep ?? 0) / 10_000);
  const grid = gridPrice(step, priceScale(market));
  const first = Math.floor(grid.index(range.low) + 1e-9);
  const last = Math.ceil(grid.index(range.high) - 1e-9);
  // Equal quote notional in each bin. Below the active bin the position is
  // entirely quote, above it entirely base. Sum 1/P_i as a geometric series.
  function units(p: number, fraction = 0.5) {
    const active = Math.round(grid.index(p));
    const above = Math.max(first, active + 1);
    const count = Math.max(0, last - above + 1);
    const base = count
      ? Math.expm1(-count * step) / Math.expm1(-step) / grid.at(above)
      : 0;
    const quote = Math.min(last - first + 1, Math.max(0, active - first));
    if (active < first || active > last) {
      return { base, quote };
    }
    return {
      base: base + fraction / grid.at(active),
      quote: quote + 1 - fraction,
    };
  }
  const depth = capital / value(units(price, binBaseFraction), price);
  function amounts(p: number, fraction?: number) {
    const { base, quote } = units(p, fraction);
    return { base: depth * base, quote: depth * quote };
  }
  return {
    model: "bins",
    depth,
    amounts,
    entry: amounts(price, binBaseFraction),
    bounds: { low: grid.at(first - 0.5), high: grid.at(last + 0.5) },
    effective: { low: grid.at(first), high: grid.at(last) },
  };
}

export const fullRangeOnly =
  "This pool only supports full-range liquidity. Remove the price bounds.";

export function openPosition(args: EntryArgs): Position {
  const { market, range, price, capital } = args;
  if (range && !supportsRanges(market)) {
    throw new RangeError(fullRangeOnly);
  }
  if (market.dex === "meteora_dlmm") {
    if (!(range && market.binStep)) {
      throw new RangeError(
        "DLMM positions require a bin step and explicit price bounds."
      );
    }
    return bins(args, range);
  }
  const effective = range ? snap(market, range) : null;
  const bounds = effective ?? { low: 0, high: Number.POSITIVE_INFINITY };
  const depth = capital / value(clmmUnits(bounds, price), price);
  function amounts(p: number) {
    const units = clmmUnits(bounds, p);
    return { base: units.base * depth, quote: units.quote * depth };
  }
  return {
    model: range ? "concentrated" : "full",
    inverted: range ? market.inverted : undefined,
    depth,
    amounts,
    entry: amounts(price),
    bounds,
    effective,
  };
}

// A verified empty tick or bin cannot support fee estimates based on TVL.
export function feeShare(
  position: Position,
  activeDepth: number | null | undefined,
  point: { price: number; quoteUsd: number; tvl: number | null }
) {
  if (typeof activeDepth === "number") {
    return activeDepth > 0
      ? {
          fraction: position.depth / (position.depth + activeDepth),
          fallback: false,
        }
      : null;
  }
  if (point.tvl && point.tvl > 0) {
    const deposit =
      value(position.amounts(point.price), point.price) * point.quoteUsd;
    return { fraction: deposit / (point.tvl + deposit), fallback: true };
  }
  return null;
}

// Native CLMM ticks include the lower endpoint and exclude the upper.
// Reciprocals reverse those endpoint rules. Use relative error only at a
// known grid edge, leaving unsnapped and DLMM half-bin intervals unchanged.
export function containsPrice(
  bounds: PriceRange,
  price: number,
  inverted?: boolean
) {
  if (inverted !== undefined) {
    if (Math.abs(price / bounds.low - 1) <= 1e-11) {
      return !inverted;
    }
    if (Math.abs(price / bounds.high - 1) <= 1e-11) {
      return inverted;
    }
  }
  return price >= bounds.low && price < bounds.high;
}

// Uniform log-price traversal within a minute approximates partial crosses.
// The entire minute is counted when a flat price is inside the position.
export function overlap(
  bounds: PriceRange,
  low: number,
  high: number,
  inverted?: boolean
) {
  if (low === high) {
    return Number(containsPrice(bounds, low, inverted));
  }
  const left = Math.max(low, bounds.low);
  const right = Math.min(high, bounds.high);
  return left < right ? Math.log(right / left) / Math.log(high / low) : 0;
}
