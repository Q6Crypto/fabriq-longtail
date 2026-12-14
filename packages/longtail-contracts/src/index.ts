export type ImportedPosition = {
  pool: string;
  position: string;
  asset: string;
  slot: number;
  lower: number;
  upper: number;
  nativeRange: PriceRange;
};
export type Token = {
  mint: string;
  symbol: string;
  name: string;
  logo: string | null;
  decimals: number | null;
  price: number | null;
  change24h: number | null;
  categories: string[];
  sparkline?: number[];
};
export type Pool = {
  /** True when the displayed base is the pool's second native mint. */
  inverted?: boolean;
  observedAt?: number;
  basePrice?: number | null;
  quotePrice?: number | null;
  address: string;
  dex: string;
  base: string;
  quote: string;
  volume: number | null;
  fees: number | null;
  tvl: number | null;
  /** Only the quote reserve is shown when it backs less than 1% of the reported sum. */
  quoteOnlyUsd?: number;
  feeBps: number | null;
  categories: string[];
  binStep?: number;
  createdAt?: number;
  eligible?: boolean;
};
export type Discovery = {
  asOf: number;
  source: string;
  categories: { id: string; label: string; tokenCount?: number }[];
  tokens: Token[];
  pools: Pool[];
  warnings: string[];
};
export type RankedPool = Pick<
  Pool,
  | "address"
  | "base"
  | "quote"
  | "dex"
  | "volume"
  | "tvl"
  | "quoteOnlyUsd"
  | "binStep"
  | "feeBps"
> & { quoteSymbol: string; archived?: boolean };
export type PoolRanking = { asOf: number; pools: RankedPool[] };
export type TokenTopPools = {
  base: string;
  asOf: number;
  source: "CoinGecko" | "GeckoTerminal";
  listed: number;
  pools: (RankedPool & { providerRank: number })[];
};
export type ComparisonRun = PoolRanking & {
  run: string;
  /** Pair activity over 24 full hours ending no later than entry. */
  beforeEntry?: PoolRanking;
  /** Ranked before limiting to ten. Older workers only send all-quote pools. */
  pairPools?: RankedPool[];
};

function recordedVolume({ volume }: Pool) {
  return volume !== null && Number.isFinite(volume) && volume >= 0
    ? volume
    : null;
}

export function rankedPool(pool: Pool, quoteSymbol?: string): RankedPool {
  return {
    address: pool.address,
    base: pool.base,
    quote: pool.quote,
    quoteSymbol:
      quoteSymbol?.trim() ||
      `${pool.quote.slice(0, 4)}…${pool.quote.slice(-4)}`,
    dex: pool.dex,
    volume: recordedVolume(pool),
    tvl: pool.tvl,
    quoteOnlyUsd: pool.quoteOnlyUsd,
    binStep: pool.binStep,
    feeBps: pool.feeBps,
  };
}

/** Apply the mint filters before ranking by current 24h USD volume. */
export function rankPools(
  snapshot: Discovery,
  base: string,
  quote?: string
): PoolRanking {
  const unique = new Map<string, Pool>();
  for (const pool of snapshot.pools) {
    if (pool.base !== base || (quote !== undefined && pool.quote !== quote)) {
      continue;
    }
    const prior = unique.get(pool.address);
    if (
      !prior ||
      (recordedVolume(pool) ?? -1) > (recordedVolume(prior) ?? -1)
    ) {
      unique.set(pool.address, pool);
    }
  }
  const ranked = [...unique.values()].sort((a, b) => {
    const delta = (recordedVolume(b) ?? -1) - (recordedVolume(a) ?? -1);
    if (delta || a.address === b.address) {
      return delta;
    }
    return a.address < b.address ? -1 : 1;
  });
  const symbols = new Map(snapshot.tokens.map((t) => [t.mint, t.symbol]));
  const pools = ranked
    .slice(0, 10)
    .map((pool) => rankedPool(pool, symbols.get(pool.quote)));
  return { asOf: snapshot.asOf, pools };
}

export type Tick = {
  pool: string;
  time: number;
  slot: number;
  price: number;
  /** USD value of the quote used to convert this swap's pool price. */
  quoteUsd?: number;
  marketPrice?: number;
  open?: number;
  high?: number;
  low?: number;
  volume?: number | null;
};
export const chartIntervals = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;
export type ChartInterval = (typeof chartIntervals)[number];
export const intervalMs: Record<ChartInterval, number> = {
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
};
export type Candle = {
  /** Opening instant in UTC milliseconds. */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};
export type PoolCandles = {
  pool: string;
  base: string;
  interval: ChartInterval;
  source: "CoinGecko" | "GeckoTerminal";
  fetchedAt: number;
  bars: Candle[];
};
export type PoolChart = PoolCandles & {
  market: Pool;
  baseToken: Token;
  quoteToken: Token;
};
export type SubscriptionUpdate =
  | {
      type: "prices";
      asOf: number;
      mints: string[];
      tokens: Token[];
      pools: Pool[];
    }
  | { type: "ticks"; ticks: Tick[] };
export const addressPattern = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export type PriceRange = { low: number; high: number };
export const maxMinutes = 30 * 24 * 60;
export const maxReplaySnapshots = 100;
// Let the indexer finish the closing minute before exposing it as a replay.
export const replayDelayMs = 12_000;
export const maxCapital = 100_000_000;
/** Indexed pool data only. The interval [start, end) uses UTC milliseconds. */
export type PaperHistory = {
  start: number;
  end: number;
  /** Discovery's latest USD prices, independent of completed history. */
  latest?: {
    price: number;
    quoteUsd: number;
    time: number;
    /** Latest 24-hour LP fees and current TVL in USD. */
    fees?: number | null;
    tvl?: number | null;
  };
  /** Opening timestamp, closing price and extremes in quote, other values in USD. */
  rows: [
    time: number,
    price: number,
    quoteUsd: number,
    low: number,
    high: number,
    fees: number,
    tvl: number | null,
    /** Last sampled depth at or before the start of this minute, in the pool model's units. */
    activeDepth?: number,
  ][];
};
const utcMilliseconds = /^[1-9]\d{12}$/;
export function paperQuery(params: URLSearchParams, now = Date.now()) {
  const pool = params.get("pool") ?? "";
  const value = params.get("from") ?? "";
  const from = Number(value);
  if (
    params.size !== 2 ||
    !addressPattern.test(pool) ||
    !utcMilliseconds.test(value) ||
    from % 60_000 !== 0 ||
    from > now
  ) {
    return null;
  }
  return { pool, from };
}
export type SimulationInput = {
  pool: string;
  minutes: number;
  /** All-in round-trip costs in USD, reserved once in each valuation. */
  costUsd?: number;
  /** Exclusive closing minute in UTC milliseconds. Omit for the latest settled minute. */
  end?: number;
  capital: number;
  range: PriceRange | null;
};
/** Net USD P&L if closed at this UTC millisecond, including LP fees and costs. */
export type PnlPoint = { time: number; pnl: number };
export type SimulationResult = SimulationInput & {
  start: number;
  end: number;
  model: "concentrated" | "bins" | "full";
  entryPrice: number;
  exitPrice: number;
  entryQuoteUsd: number;
  exitQuoteUsd: number;
  entry: { base: number; quote: number };
  exit: { base: number; quote: number };
  effectiveRange: PriceRange | null;
  fees: number;
  holdValue: number;
  impermanentLoss: number;
  finalValue: number;
  pnl: number;
  pnlSeries: PnlPoint[];
  /** Largest percentage decline from the deposit or a higher net minute mark. */
  maxDrawdown: number;
  maxDrawdownUsd: number;
  breakEvenFees: number;
  inRange: number;
  poolFees: number;
  helius: {
    status:
      | "complete"
      | "partial"
      | "unsupported"
      | "unavailable"
      | "unconfigured";
    requested: number;
    /** Verified slot observations, including prices with no usable depth. */
    samples: number;
    /** Observations with positive liquidity usable for fee attribution. */
    depthSamples: number;
    /** Verified zero active liquidity, distinct from missing account data. */
    zeroDepthSamples: number;
  };
  coverage: {
    estimatedPriceMinutes: number;
    carriedMinutes?: number;
    hourlyFeeMinutes: number;
    tvlFeeShare: number;
    missingFeesUsd: number;
  };
};

export type PeerResult = Pick<
  SimulationResult,
  | "pnl"
  | "maxDrawdown"
  | "impermanentLoss"
  | "fees"
  | "poolFees"
  | "inRange"
  | "holdValue"
  | "effectiveRange"
  | "coverage"
  | "helius"
>;

const concentratedVenues = new Set([
  "orca_whirlpool",
  "raydium_clmm",
  "pancakeswap_clmm",
  "byreal_clmm",
  "meteora_dlmm_pro",
  "meteora_dlmm",
]);
// Orca's Whirlpool program enforces FULL_RANGE_ONLY_TICK_SPACING_THRESHOLD.
// Fabriq exposes the tick spacing in binStep for tick-based pools.
const orcaFullRangeSpacing = 32_768;
export function supportsRanges({
  dex,
  binStep,
}: Pick<Pool, "dex" | "binStep">) {
  if (
    dex === "orca_whirlpool" &&
    binStep !== undefined &&
    binStep >= orcaFullRangeSpacing
  ) {
    return false;
  }
  return concentratedVenues.has(dex);
}
const decimal = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
function readNumber(params: URLSearchParams, name: string) {
  const fields = params.getAll(name);
  const raw = fields[0];
  return fields.length === 1 && raw.length <= 36 && decimal.test(raw)
    ? Number(raw)
    : Number.NaN;
}
export function validRange({ low, high }: PriceRange) {
  return (
    Number.isFinite(high) &&
    low > 0 &&
    high > low &&
    high / low > 1 + 1e-10 &&
    low >= 1e-30 &&
    high <= 1e30
  );
}
function validCost(cost: number, capital: number) {
  return cost >= 0 && cost <= capital;
}
export function simulationInput(
  params: URLSearchParams,
  now = Date.now()
): SimulationInput | null {
  const minutes = readNumber(params, "minutes");
  const capital = readNumber(params, "capital");
  if (
    !Number.isInteger(minutes) ||
    minutes < 1 ||
    minutes > maxMinutes ||
    !(capital >= 0.01 && capital <= maxCapital)
  ) {
    return null;
  }
  const range =
    params.has("low") || params.has("high")
      ? { low: readNumber(params, "low"), high: readNumber(params, "high") }
      : null;
  if (range && !validRange(range)) {
    return null;
  }
  const input: SimulationInput = {
    pool: params.get("pool") ?? "",
    minutes,
    capital,
    range,
  };
  if (params.has("costUsd")) {
    const cost = readNumber(params, "costUsd");
    if (!validCost(cost, capital)) {
      return null;
    }
    input.costUsd = cost;
  }
  if (params.has("end")) {
    const values = params.getAll("end");
    const end = Number(values[0]);
    if (
      values.length !== 1 ||
      !utcMilliseconds.test(values[0]) ||
      end % 60_000 !== 0 ||
      end <= minutes * 60_000 ||
      end > now - replayDelayMs
    ) {
      return null;
    }
    input.end = end;
  }
  return input;
}
export function simulationQuery(
  { pool, minutes, end, capital, range, costUsd }: SimulationInput,
  options?: { replay: boolean; compare?: boolean }
) {
  const params = new URLSearchParams({
    pool,
    minutes: String(minutes),
    capital: String(capital),
  });
  if (end !== undefined) {
    params.set("end", String(end));
  }
  if (costUsd !== undefined) {
    params.set("costUsd", String(costUsd));
  }
  if (range) {
    params.set("low", String(range.low));
    params.set("high", String(range.high));
  }
  if (options?.replay) {
    params.set("replay", "1");
    if (options.compare) {
      params.set("compare", "1");
    }
  }
  return params.toString();
}
