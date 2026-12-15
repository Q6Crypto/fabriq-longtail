import { maxMinutes, maxReplaySnapshots, type SimulationResult } from "./index";
import type { PositionMarket } from "./position";

// Only the numeric inputs used by the shared valuation and earnings models.
// The worker can provide richer observations without making them public.
export type SimulationPoint = {
  time: number;
  slot: number;
  price: number;
  low: number;
  high: number;
  quoteUsd: number;
  fees: number;
  tvl: number | null;
};

export type AccountSample = {
  slot: number;
  /** Public Solana slot and last account write, distinct from the replay index. */
  chainSlot?: number;
  updatedSlot?: number;
  price: number;
  liquidity: number | null;
  binValue?: number;
  binBaseFraction?: number;
  /** Orca protocol share of swap fees in basis points. Absent if unknown. */
  protocolFeeRate?: number;
};

export type HourlyQuote = {
  source: "pool" | "reserves";
  /** Minutes since the last completed observation at this boundary. */
  ageMinutes: number;
};

type Coverage = Pick<
  SimulationResult["coverage"],
  "estimatedPriceMinutes" | "hourlyFeeMinutes" | "carriedMinutes"
> & { hourlyQuotes?: HourlyQuote[] };
type Sampling = Pick<SimulationResult["helius"], "requested" | "status">;

export type ReplayData = {
  history: Coverage & {
    inverted?: boolean;
    start: number;
    end: number;
    points: SimulationPoint[];
    baseDecimals: number;
    quoteDecimals: number;
    feeResolutionMinutes?: 1 | 60;
  };
  helius: Sampling & { samples: AccountSample[]; reads?: number };
};

export type ReplaySnapshot = Coverage &
  Sampling & {
    version: 1;
    market: PositionMarket;
    start: number;
    end: number;
    /** Flat rows of price, low, high, quote USD, accrued minute fees and TVL. */
    rows: number[];
    /** A slot here is the index of the sampled minute, including the opening mark at 0. */
    samples: AccountSample[];
  };

const fields = 6;
const minute = 60_000;

function checkedProtocolFeeRate(rate?: number, market?: PositionMarket) {
  if (
    rate !== undefined &&
    ((market && market.dex !== "orca_whirlpool") ||
      !Number.isInteger(rate) ||
      rate < 0 ||
      rate > 10_000)
  ) {
    throw new Error("Invalid Orca protocol fee rate.");
  }
  return rate;
}

export function encodeMinutes(
  points: SimulationPoint[],
  observations: AccountSample[]
) {
  const samples: AccountSample[] = [];
  const bySlot = new Map(observations.map((sample) => [sample.slot, sample]));
  const rows: number[] = [];
  for (const [i, point] of points.entries()) {
    const { price, low, high, quoteUsd, fees, tvl } = point;
    // Prices and observed TVL are strictly positive. Zero encodes repeated
    // prices or unavailable TVL without rounding tiny token prices.
    rows.push(
      price === points[i - 1]?.price ? 0 : price,
      low === price ? 0 : low,
      high === price ? 0 : high,
      quoteUsd === points[i - 1]?.quoteUsd ? 0 : quoteUsd,
      fees,
      tvl ?? 0
    );
    const sample = bySlot.get(point.slot);
    if (sample) {
      samples.push({
        slot: i,
        chainSlot: sample.chainSlot ?? sample.slot,
        updatedSlot: sample.updatedSlot,
        price: sample.price,
        liquidity: sample.liquidity,
        binValue: sample.binValue,
        binBaseFraction: sample.binBaseFraction,
        protocolFeeRate: checkedProtocolFeeRate(sample.protocolFeeRate),
      });
    }
  }
  if (samples.length !== observations.length) {
    throw new Error("Historical account sample is outside the replay.");
  }
  return { rows, samples };
}

export function decodeMinutes(snapshot: ReplaySnapshot): SimulationPoint[] {
  const { start, end, rows, samples } = snapshot;
  const minutes = (end - start) / minute;
  if (
    snapshot.version !== 1 ||
    (snapshot.market.inverted !== undefined &&
      typeof snapshot.market.inverted !== "boolean") ||
    !Number.isInteger(minutes) ||
    minutes < 1 ||
    minutes > maxMinutes ||
    rows.length !== (minutes + 1) * fields ||
    samples.length > maxReplaySnapshots ||
    !(rows[0] > 0 && rows[3] > 0)
  ) {
    throw new Error("Invalid replay snapshot.");
  }
  for (const sample of samples) {
    checkedProtocolFeeRate(sample.protocolFeeRate, snapshot.market);
  }
  const points: SimulationPoint[] = [];
  // Historical samples are always picked from monotonically increasing
  // minute slots. Their indices preserve order and exact matches for replay.
  for (let slot = 0; slot <= minutes; slot++) {
    const i = slot * fields;
    const price = rows[i] || points[slot - 1].price;
    points.push({
      time: start + slot * minute,
      slot,
      price,
      low: rows[i + 1] || price,
      high: rows[i + 2] || price,
      quoteUsd: rows[i + 3] || points[slot - 1].quoteUsd,
      fees: rows[i + 4],
      tvl: rows[i + 5] || null,
    });
  }
  return points;
}
