import {
  addressPattern,
  type Candle,
  type ChartInterval,
  intervalMs,
  type Pool,
  type PoolCandles,
} from "@fabriq/ranchlab-contracts";

const limit = 400;
const maxAge = 300_000;
const windows: Record<ChartInterval, [string, number]> = {
  "1m": ["minute", 1],
  "5m": ["minute", 5],
  "15m": ["minute", 15],
  "1h": ["hour", 1],
  "4h": ["hour", 4],
  "1d": ["day", 1],
};

export type CoinGeckoConfig = {
  key?: string;
  plan?: string;
  now?: () => number;
  send?: (url: URL, init: RequestInit) => Promise<Response>;
};
type Payload = {
  meta?: { base?: { address?: string }; quote?: { address?: string } };
  data?: { attributes?: { ohlcv_list?: unknown } };
};
type Page = { pool: Pool; interval: ChartInterval; before?: number };

export function validBefore(
  before: number,
  interval: ChartInterval,
  now: number
) {
  return (
    Number.isSafeInteger(before) &&
    before >= 1_000_000_000_000 &&
    before <= now &&
    before % intervalMs[interval] === 0
  );
}

function validatePage({ pool, interval, before }: Page, at: number) {
  if (
    !Object.hasOwn(windows, interval) ||
    pool.base === pool.quote ||
    ![pool.address, pool.base, pool.quote].every((value) =>
      addressPattern.test(value)
    )
  ) {
    throw new Error("Invalid pool or chart interval.");
  }
  if (before !== undefined && !validBefore(before, interval, at)) {
    throw new Error("Invalid candle cursor.");
  }
}

export function coinGeckoConnection({ key, plan }: CoinGeckoConfig) {
  const headers = new Headers({ Accept: "application/json" });
  if (!key) {
    return {
      headers,
      origin: "https://api.geckoterminal.com/api/v2",
      source: "GeckoTerminal" as const,
      ttl: 60_000,
      perMinute: 24,
    };
  }
  const pro = plan === "pro";
  headers.set(pro ? "x-cg-pro-api-key" : "x-cg-demo-api-key", key);
  const host = pro ? "pro-api.coingecko.com" : "api.coingecko.com";
  return {
    headers,
    origin: `https://${host}/api/v3/onchain`,
    source: "CoinGecko" as const,
    ttl: pro ? 30_000 : 60_000,
    perMinute: pro ? 180 : 24,
  };
}

function chartUrl(origin: string, { pool, interval, before }: Page) {
  const [unit, aggregate] = windows[interval];
  const url = new URL(
    `${origin}/networks/solana/pools/${pool.address}/ohlcv/${unit}`
  );
  // The provider's default base can be the opposite mint. Select the
  // requested token directly, since USD candles cannot be inverted safely.
  url.search = new URLSearchParams({
    aggregate: String(aggregate),
    currency: "usd",
    include_empty_intervals: "true",
    limit: String(limit),
    token: pool.base,
  }).toString();
  if (before !== undefined) {
    // CoinGecko includes the bar containing before_timestamp (Unix seconds).
    url.searchParams.set("before_timestamp", String(before / 1000 - 1));
  }
  return url;
}

function candle(row: unknown, width: number, now: number): Candle | null {
  if (!Array.isArray(row) || row.length !== 6 || !row.every(Number.isFinite)) {
    return null;
  }
  const [seconds, open, high, low, close, volume] = row;
  const time = seconds * 1000;
  if (
    !Number.isSafeInteger(time) ||
    time <= 0 ||
    time > now ||
    time % width !== 0 ||
    low <= 0 ||
    low > Math.min(open, close) ||
    high < Math.max(open, close) ||
    volume < 0
  ) {
    return null;
  }
  return { time, open, high, low, close, volume };
}

function decode(
  payload: Payload,
  { pool, interval, before }: Page,
  now: number
) {
  const x = payload?.meta?.base?.address;
  const y = payload?.meta?.quote?.address;
  const matches =
    (x === pool.base && y === pool.quote) ||
    (x === pool.quote && y === pool.base);
  const rows = payload?.data?.attributes?.ohlcv_list;
  if (!(matches && Array.isArray(rows))) {
    throw new Error("Pool history could not be verified.");
  }
  const byTime = new Map<number, Candle>();
  for (const row of rows) {
    const bar = candle(row, intervalMs[interval], now);
    if (bar && !byTime.has(bar.time)) {
      byTime.set(bar.time, bar);
    }
  }
  if (rows.length && !byTime.size) {
    throw new Error("No valid candles returned.");
  }
  return [...byTime.values()]
    .filter((bar) => before === undefined || bar.time < before)
    .sort((a, b) => a.time - b.time)
    .slice(-limit);
}

async function historyLimit(response: Response) {
  if (response.status !== 401 && response.status !== 403) {
    return false;
  }
  // The public provider rejects a page beyond its plan's history window.
  // Only this explicit limit means exhaustion. Credential errors still fail.
  const payload = await response.json();
  const message = payload?.errors?.[0]?.title ?? payload?.status?.error_message;
  return (
    typeof message === "string" &&
    message.includes("only access data from the past")
  );
}

export function retryAfter(value: string | null, now: number) {
  if (!value) {
    return now + 60_000;
  }
  const seconds = Number(value);
  const until = Number.isFinite(seconds)
    ? now + seconds * 1000
    : Date.parse(value);
  return until > now ? until : now + 60_000;
}

type Entry = { data?: PoolCandles; next: number };
function available(entry: Entry | undefined, now: number) {
  if (entry?.data && now - entry.data.fetchedAt < maxAge) {
    return entry.data;
  }
  throw new Error("Pool candles temporarily unavailable.");
}

export function createCandleReader(config: CoinGeckoConfig) {
  const { now = Date.now, send = fetch } = config;
  const { origin, headers, source, perMinute, ttl } =
    coinGeckoConnection(config);
  const cache = new Map<string, Entry>();
  const loading = new Map<string, Promise<PoolCandles>>();
  let requests: number[] = [];
  let blockedUntil = 0;

  function remember(id: string, entry: Entry) {
    cache.delete(id);
    if (cache.size >= 256) {
      const oldest = cache.keys().next().value;
      if (oldest) {
        cache.delete(oldest);
      }
    }
    cache.set(id, entry);
  }

  async function load(page: Page): Promise<PoolCandles> {
    const { pool, interval, before } = page;
    const response = await send(chartUrl(origin, page), {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (response.status === 429) {
      blockedUntil = Math.max(
        blockedUntil,
        retryAfter(response.headers.get("retry-after"), now())
      );
    }
    if (
      !(response.ok || (before !== undefined && (await historyLimit(response))))
    ) {
      throw new Error("Pool history unavailable.");
    }
    const payload = response.ok ? await response.json() : undefined;
    const fetchedAt = now();
    return {
      base: pool.base,
      pool: pool.address,
      source,
      interval,
      fetchedAt,
      bars: response.ok ? decode(payload, page, fetchedAt) : [],
    };
  }

  return async (
    pool: Pool,
    interval: ChartInterval,
    before?: number
  ): Promise<PoolCandles> => {
    const at = now();
    const page = { pool, interval, before };
    validatePage(page, at);
    if (before !== undefined && pool.createdAt && before <= pool.createdAt) {
      return {
        base: pool.base,
        pool: pool.address,
        source,
        interval,
        fetchedAt: at,
        bars: [],
      };
    }
    const id = `${pool.address}/${pool.base}/${pool.quote}/${interval}/${before ?? "live"}`;
    const pending = loading.get(id);
    if (pending) {
      return pending;
    }
    const entry = cache.get(id);
    requests = requests.filter((start) => at - start < 60_000);
    if (
      at < blockedUntil ||
      at < (entry?.next ?? 0) ||
      requests.length >= perMinute ||
      loading.size >= 6
    ) {
      return available(entry, at);
    }
    requests.push(at);
    const task = load(page)
      .then((data) => {
        if (
          !data.bars.length &&
          entry?.data?.bars.length &&
          data.fetchedAt - entry.data.fetchedAt < maxAge
        ) {
          throw new Error("An existing pool returned no candles.");
        }
        const freshness = before === undefined ? ttl : maxAge;
        remember(id, { data, next: data.fetchedAt + freshness });
        return data;
      })
      .catch(() => {
        // An unavailable upstream must not turn old history into a fresh read.
        remember(id, { data: entry?.data, next: now() + 10_000 });
        return available(entry, now());
      });
    loading.set(id, task);
    try {
      return await task;
    } finally {
      loading.delete(id);
    }
  };
}

export const coinGeckoConfig = {
  key: process.env.COINGECKO_API_KEY,
  plan: process.env.COINGECKO_PLAN,
};

export const poolCandles = createCandleReader(coinGeckoConfig);
