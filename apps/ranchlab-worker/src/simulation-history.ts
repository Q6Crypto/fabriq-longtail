import {
  maxMinutes,
  type Pool,
  replayDelayMs,
  type Token,
} from "@fabriq/ranchlab-contracts";
import type { HourlyQuote } from "@fabriq/ranchlab-contracts/replay";
import { query } from "./clickhouse";
import { poolLiquidity } from "./liquidity";

export class InsufficientHistory extends Error {}

export type SimulationPoint = {
  /** UTC milliseconds at the end of the minute. No swaps at or after this time. */
  time: number;
  slot: number;
  /** Human units of quote per base, including token decimal adjustments. */
  price: number;
  low: number;
  high: number;
  quoteUsd: number;
  /** This minute's pool totals in USD, before applying a simulated LP share. */
  volume: number;
  fees: number;
  tvl: number | null;
};

export type SimulationHistory = {
  inverted?: boolean;
  start: number;
  end: number;
  baseDecimals: number;
  quoteDecimals: number;
  /** Opening mark followed by one point per completed minute. */
  points: SimulationPoint[];
  feeResolutionMinutes: 1 | 60;
  estimatedPriceMinutes: number;
  carriedMinutes?: number;
  /** Time of the last observed price, before any carried minutes. */
  lastPriceAt?: number;
  hourlyQuotes?: HourlyQuote[];
  hourlyFeeMinutes: number;
};

const minute = 60;
const hour = 3600;
const day = 24 * hour;
const hourFloor = (seconds: number) => Math.floor(seconds / hour) * hour;

export type ReplayWindow = {
  minutes: number;
  endMs: number;
  feesAsOfMs: number;
};

// The minute-fee rollup is retained relative to today, even for a replay
// ending weeks ago. Clamp the switch to the selected interval (UTC seconds).
export function feeCutoff({ minutes, endMs, feesAsOfMs }: ReplayWindow) {
  const end = endMs / 1000;
  const retainedFrom = hourFloor(feesAsOfMs / 1000) - 3 * day;
  return Math.min(end, Math.max(end - minutes * minute, retainedFrom));
}

// Pool and token identities are checked independently of the requested price range.
const identitySql = `
 SELECT is_inversed AS inverted,
        (SELECT any(decimals) FROM ranchlab_tokens WHERE id={base:String}) AS baseDecimals,
        (SELECT any(decimals) FROM ranchlab_tokens WHERE id={quote:String}) AS quoteDecimals
 FROM ranchlab_pools
 WHERE pool_id={pool:String} AND base_token_id={base:String} AND quote_token_id={quote:String}
 LIMIT 1`;

type Identity = {
  inverted: boolean;
  baseDecimals: number | null;
  quoteDecimals: number | null;
};

// Minute OHLC and liquidity states arrive independently. Fold preceding history
// into one seed, separate from the requested interval (no first-trade lookahead).
const marksSql = `
 SELECT toUInt32(max(bucket_start)) AS at,
        argMaxIfMerge(close_state) AS lastPrice, min(low) AS lo, max(high) AS hi,
        sum(volume_usd) AS volume, sum(trade_count) AS trades,
        max(liquidity) AS reserves
 FROM ranchlab_candles
 WHERE pool_id={pool:String} AND resolution_seconds IN (60,3600)
   AND resolution_seconds=if(bucket_start < toDateTime({seedHour:UInt32},'UTC'),3600,60)
   AND bucket_start >= toDateTime({lookback:UInt32},'UTC')
   AND bucket_start < toDateTime({end:UInt32},'UTC')
 GROUP BY greatest(toUInt32(bucket_start), {anchor:UInt32})
 ORDER BY at`;

type Mark = {
  at: number;
  lastPrice: [number | null, number | null, number | null];
  lo: number | null;
  hi: number | null;
  volume: number;
  trades: number;
  // Monotonic slot/order key, X and Y token amounts, then X and Y USD valuations.
  reserves: [number, number, number, number, number];
};

// The minute fee rollup expires after four days. Switch on a complete UTC
// hour inside that retention period, so neither partial merges nor boundary
// minutes are double counted. lp_fee_usd already excludes protocol fees.
const feesSql = `
 SELECT toUInt32(bucket) AS at, sum(lp_fee_usd) AS fees,
        sum(volume_x_for_y_usd + volume_y_for_x_usd) AS volume
 FROM ranchlab_fees_1m
 WHERE pool_id={pool:String} AND bucket>=toDateTime({cut:UInt32},'UTC')
   AND bucket<toDateTime({end:UInt32},'UTC')
 GROUP BY bucket
 UNION ALL
 SELECT toUInt32(bucket) AS at, sum(lp_fee_usd) AS fees,
        sum(volume_x_for_y_usd + volume_y_for_x_usd) AS volume
 FROM ranchlab_fees_1h
 WHERE pool_id={pool:String} AND bucket>=toDateTime({first:UInt32},'UTC')
   AND bucket<toDateTime({cut:UInt32},'UTC')
 GROUP BY bucket`;

type Totals = { volume: number; fees: number };
type FeeRow = Totals & { at: number };

// The pool may be inactive. Helius needs the chain slot at the minute boundary,
// not the slot of the last swap or an extrapolation from today's block speed.
const slotsSql = `
 SELECT toUInt32(toStartOfMinute(block_time))+60 AS at, toUInt32(max(slot)) AS lastSlot
 FROM ranchlab_slots
 WHERE block_time >= toDateTime({anchor:UInt32},'UTC')
   AND block_time < toDateTime({end:UInt32},'UTC') AND valued=1
 GROUP BY at`;
type SlotRow = { at: number; lastSlot: number };

function positive(value: number | null): value is number {
  return value !== null && Number.isFinite(value) && value > 0;
}

function marketUnits(
  identity: Identity | undefined,
  base: Token,
  quote: Token
) {
  const x = identity?.baseDecimals ?? base.decimals;
  const y = identity?.quoteDecimals ?? quote.decimals;
  if (
    !identity ||
    x === null ||
    y === null ||
    !Number.isInteger(x) ||
    !Number.isInteger(y)
  ) {
    throw new InsufficientHistory("Pool token details are unavailable.");
  }
  return {
    inverted: identity.inverted,
    scale: 10 ** (x - y),
    baseDecimals: x,
    quoteDecimals: y,
  };
}

type Price = Pick<SimulationPoint, "price" | "quoteUsd" | "low" | "high">;
type Observation = Price & {
  observedAt: number;
  estimated: boolean;
  carried?: boolean;
  tvl: number | null;
};

function poolPrice(
  mark: Mark,
  units: ReturnType<typeof marketUnits>
): Price | null {
  const [raw, xUsd, yUsd] = mark.lastPrice;
  if (!positive(raw)) {
    return null;
  }
  // Indexer stores raw atomic Y/X plus X and Y marks computed using the
  // opposite token's USD price. Recover that quote rather than a USD inverse.
  const { inverted, scale } = units;
  const quoteUsd = inverted ? (yUsd ?? 0) * raw : (xUsd ?? 0) / raw;
  const convert = (value: number) => scale * (inverted ? 1 / value : value);
  const price = convert(raw);
  if (!(positive(price) && positive(quoteUsd))) {
    return null;
  }
  const high = positive(mark.hi) ? mark.hi : raw;
  const low = positive(mark.lo) ? mark.lo : raw;
  return {
    price,
    quoteUsd,
    high: convert(inverted ? low : high),
    low: convert(inverted ? high : low),
  };
}

function reservePrice(mark: Mark, inverted: boolean): Price | null {
  const [, x, y, xUsd, yUsd] = mark.reserves;
  const baseUsd = inverted ? yUsd / y : xUsd / x;
  const quoteUsd = inverted ? xUsd / x : yUsd / y;
  const price = baseUsd / quoteUsd;
  if (!(positive(price) && positive(quoteUsd))) {
    return null;
  }
  return { price, quoteUsd, low: price, high: price };
}

function observation(
  mark: Mark | undefined,
  previous: Observation | null,
  units: ReturnType<typeof marketUnits>
): Observation | null {
  const total = mark ? mark.reserves[3] + mark.reserves[4] : null;
  const tvl =
    mark && positive(total)
      ? poolLiquidity(total, mark.reserves[units.inverted ? 3 : 4]).tvl
      : (previous?.tvl ?? null);
  if (mark) {
    const direct = poolPrice(mark, units);
    if (direct) {
      return { ...direct, tvl, estimated: false, observedAt: mark.at + minute };
    }
    const proxy = reservePrice(mark, units.inverted);
    if (proxy) {
      return { ...proxy, tvl, estimated: true, observedAt: mark.at + minute };
    }
  }
  if (!previous) {
    return null;
  }
  return {
    ...previous,
    tvl,
    carried: true,
    low: previous.price,
    high: previous.price,
  };
}

type Weights = { volume: number; updates: number };

// Use minute swap volumes when available. Before the pool price feed began,
// spread the actual hourly total over observed reserve updates. Include the
// whole hour in the denominator at both edges of a partial window.
function hourWeights(marks: Mark[], cut: number) {
  const weights = new Map<number, Weights>();
  for (const mark of marks) {
    const at = hourFloor(mark.at);
    if (at >= cut) {
      continue;
    }
    const w = weights.get(at) ?? { volume: 0, updates: 0 };
    w.volume += mark.volume;
    w.updates += 1;
    weights.set(at, w);
  }
  return weights;
}

function share(mark: Mark | undefined, weight: Weights | undefined) {
  if (!weight) {
    return 1 / 60;
  }
  if (!mark) {
    return 0;
  }
  return weight.volume > 0 ? mark.volume / weight.volume : 1 / weight.updates;
}

function minuteTotals(
  at: number,
  mark: Mark | undefined,
  {
    fees,
    weights,
    cut,
  }: { fees: Map<number, FeeRow>; weights: Map<number, Weights>; cut: number }
): Totals {
  const key = at < cut ? hourFloor(at) : at;
  const row = fees.get(key);
  if (!row) {
    if (mark?.trades) {
      throw new InsufficientHistory(
        "The pool's indexed fee history is incomplete for this period."
      );
    }
    return { volume: 0, fees: 0 };
  }
  if (
    !(Number.isFinite(row.volume) && Number.isFinite(row.fees)) ||
    row.volume < 0 ||
    row.fees < 0
  ) {
    throw new InsufficientHistory(
      "The pool's indexed fee totals are unavailable."
    );
  }
  const fraction = at < cut ? share(mark, weights.get(key)) : 1;
  return { volume: row.volume * fraction, fees: row.fees * fraction };
}

type HistoryRows = {
  marks: Mark[];
  fees: FeeRow[];
  slots: SlotRow[];
  units: ReturnType<typeof marketUnits>;
};

type Window = { start: number; end: number; cut: number };

function openingMark(start: number, rows: HistoryRows) {
  let value: Observation | null = null;
  for (const row of rows.marks) {
    if (row.at >= start) {
      break;
    }
    value = observation(row, value, rows.units);
  }
  if (!value) {
    throw new InsufficientHistory(
      "No pool price is available at the start. Try a shorter duration."
    );
  }
  return value;
}

function reserveEstimate(mark: { estimated: boolean; carried?: boolean }) {
  return Number(mark.estimated && !mark.carried);
}
function dailyStudyWindow(start: number, end: number) {
  return start % day === 0 && end - start === 30 * day;
}
function recordQuote(
  quotes: HourlyQuote[] | undefined,
  at: number,
  value: Observation
) {
  if (quotes && at % hour === 0) {
    quotes.push({
      source: value.estimated ? "reserves" : "pool",
      ageMinutes: (at - value.observedAt) / minute,
    });
  }
}
function nextSlot(slots: Map<number, number>, at: number, previous: number) {
  const slot = slots.get(at);
  if (!slot || slot <= previous) {
    throw new InsufficientHistory(
      "The pool's indexed slot history is incomplete. Try again shortly."
    );
  }
  return slot;
}
function timeline(window: Window, rows: HistoryRows): SimulationHistory {
  const { start, end, cut } = window;
  const marks = new Map(rows.marks.map((row) => [row.at, row]));
  const slots = new Map(rows.slots.map((row) => [row.at, row.lastSlot]));
  const fees = new Map(rows.fees.map((row) => [row.at, row]));
  const weights = hourWeights(rows.marks, cut);
  const allocation = { fees, weights, cut };
  let value = openingMark(start, rows);
  const points: SimulationPoint[] = [];
  let estimatedPriceMinutes = 0;
  let carriedMinutes = 0;
  const hourlyQuotes: HourlyQuote[] | undefined = dailyStudyWindow(start, end)
    ? []
    : undefined;
  for (let at = start; at <= end; at += minute) {
    const slot = nextSlot(slots, at, points.at(-1)?.slot ?? 0);
    const opening = at === start;
    const mark = marks.get(at - minute);
    if (!opening) {
      value = observation(mark, value, rows.units) ?? value;
      estimatedPriceMinutes += reserveEstimate(value);
      carriedMinutes += Number(value.carried === true);
    }
    recordQuote(hourlyQuotes, at, value);
    const { price, quoteUsd, tvl, low, high } = value;
    const amounts = opening
      ? { volume: 0, fees: 0 }
      : minuteTotals(at - minute, mark, allocation);
    points.push({
      time: at * 1000,
      slot,
      price,
      quoteUsd,
      tvl,
      low: opening ? price : low,
      high: opening ? price : high,
      ...amounts,
    });
  }
  return {
    start: start * 1000,
    end: end * 1000,
    points,
    estimatedPriceMinutes,
    carriedMinutes,
    lastPriceAt: value.observedAt * 1000,
    hourlyQuotes,
    inverted: Boolean(rows.units.inverted),
    baseDecimals: rows.units.baseDecimals,
    quoteDecimals: rows.units.quoteDecimals,
    hourlyFeeMinutes: Math.max(0, (cut - start) / minute),
    feeResolutionMinutes: start < cut ? 60 : 1,
  };
}

export function createHistoryLoader(read: typeof query, now = Date.now) {
  return async function load(
    pool: Pool,
    base: Token,
    quote: Token,
    {
      minutes,
      feesAsOfMs = Math.floor(now() / 60_000) * 60_000,
      endMs = feesAsOfMs,
    }: { minutes: number; endMs?: number; feesAsOfMs?: number }
  ): Promise<SimulationHistory> {
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > maxMinutes) {
      throw new InsufficientHistory("Choose between one minute and 30 days.");
    }
    // Comparisons may begin in a later minute. Keep every query on the
    // original replay boundary, including the change in fee resolution.
    if (
      !Number.isSafeInteger(endMs) ||
      endMs <= minutes * 60_000 ||
      endMs % 60_000 !== 0 ||
      endMs > feesAsOfMs
    ) {
      throw new InsufficientHistory("Expected an exact closing minute.");
    }
    const end = endMs / 1000;
    const start = end - minutes * minute;
    const cut = feeCutoff({ minutes, endMs, feesAsOfMs });
    const first = start < cut ? hourFloor(start) : start;
    // Only the weighting denominator needs marks beyond a historical close.
    // Slots, prices and the replay itself still stop at the selected minute.
    const marksEnd = cut === end ? Math.ceil(end / hour) * hour : end;
    // Keep the hour immediately before a daily study ungrouped so the
    // opening quote has its own observation time, even in a quiet market.
    const seed = dailyStudyWindow(start, end) ? first - hour : first;
    const params = {
      pool: pool.address,
      base: pool.base,
      quote: pool.quote,
      anchor: String(Math.max(0, first - minute)),
      lookback: String(Math.max(0, first - 30 * day)),
      seedHour: String(hourFloor(seed)),
      first: String(first),
      cut: String(cut),
      end: String(end),
    };
    const [identities, marks, fees, slots] = await Promise.all([
      read<Identity>(identitySql, params),
      read<Mark>(marksSql, {
        ...params,
        anchor: String(Math.max(0, seed - minute)),
        end: String(marksEnd),
      }),
      read<FeeRow>(feesSql, params),
      read<SlotRow>(slotsSql, params),
    ]);
    return timeline(
      { start, end, cut },
      { marks, fees, slots, units: marketUnits(identities[0], base, quote) }
    );
  };
}

// Wait for the final slots and fee aggregates of the closing minute to settle.
export const replayClock = (now = Date.now()) => now - replayDelayMs;
export const loadSimulationHistory = createHistoryLoader(query, replayClock);
