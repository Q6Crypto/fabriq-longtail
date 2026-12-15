import type { Discovery, Pool, Tick } from "@fabriq/ranchlab-contracts";
import type { MarketData } from "./comparisons";

export type StreamTick = Tick;

type SlotMessage = {
  v: number;
  slot: number;
  prev: number | null;
  block_time: number | null;
  swaps: Swap[];
};

type Swap = {
  pool_id: string;
  dex_id: number;
  token_x_id: string;
  token_y_id: string;
  price_per_token: number | null;
  bin_step: number | null;
  data: string | { end_bin_id?: number } | null;
  token_x_price_usd: number | null;
  token_y_price_usd: number | null;
  token_x_price_error: number | null;
  token_y_price_error: number | null;
  token_x_post_price_usd: number | null;
  token_y_post_price_usd: number | null;
  token_x_post_price_tier: number | null;
  token_y_post_price_tier: number | null;
  valuation_status: number;
  value_usd: number | null;
};

type SlotBar = {
  open: number;
  high: number;
  low: number;
  price: number;
  quoteUsd?: number;
  marketPrice: number;
  volume: number | null;
};

const DLMM_DEX_ID = 2;
const ERROR_CAP = 9.99;

function parseSlot(message: string): SlotMessage | null {
  try {
    const value: SlotMessage = JSON.parse(message);
    if (
      value?.v === 1 &&
      Number.isSafeInteger(value.slot) &&
      value.slot > 0 &&
      Array.isArray(value.swaps)
    ) {
      return value;
    }
  } catch {
    // A malformed slot is treated as lost by the next message's prev check.
  }
  return null;
}

function rawPoolPrice(swap: Swap) {
  // Indexer's DLMM candle uses the active bin after the swap.
  if (swap.dex_id === DLMM_DEX_ID && swap.bin_step && swap.bin_step > 0) {
    try {
      const data =
        typeof swap.data === "string" ? JSON.parse(swap.data) : swap.data;
      const bin = data?.end_bin_id;
      if (Number.isInteger(bin)) {
        return (1 + swap.bin_step / 10_000) ** bin;
      }
    } catch {
      // The swap may still have a direct pool quote.
    }
  }
  return swap.price_per_token;
}

function poolPrice(swap: Swap, baseIsX: boolean, scale: number | null) {
  const quote = baseIsX ? swap.token_y_price_usd : swap.token_x_price_usd;
  const error = baseIsX ? swap.token_y_price_error : swap.token_x_price_error;
  if (
    !(scale && quote && quote > 0 && Number.isFinite(quote)) ||
    (error ?? 0) >= ERROR_CAP
  ) {
    return null;
  }
  // The raw pool quote is token Y units per token X unit. Convert to USD
  // with the quote's pre-swap mark, matching Indexer's pool candles.
  const raw = rawPoolPrice(swap);
  if (!(raw && raw > 0 && Number.isFinite(raw))) {
    return null;
  }
  const price = (baseIsX ? raw : 1 / raw) * quote * scale;
  return Number.isFinite(price) && price > 0
    ? { price, quoteUsd: quote }
    : null;
}

function swapPrices(swap: Swap, pool: Pool, scale: number | null) {
  const x = pool.base === swap.token_x_id && pool.quote === swap.token_y_id;
  const y = pool.base === swap.token_y_id && pool.quote === swap.token_x_id;
  if (!(x || y) || swap.valuation_status === 5) {
    return null;
  }
  const price = x ? swap.token_x_post_price_usd : swap.token_y_post_price_usd;
  const tier = x ? swap.token_x_post_price_tier : swap.token_y_post_price_tier;
  if (
    price === null ||
    !Number.isFinite(price) ||
    price <= 0 ||
    (tier ?? 0) > 3
  ) {
    return null;
  }
  return {
    marketPrice: price,
    ...(poolPrice(swap, x, scale) ?? { price }),
  };
}

function addVolume(total: number | null, value: number | null) {
  if (
    total === null ||
    value === null ||
    !Number.isFinite(value) ||
    value < 0
  ) {
    return null;
  }
  const sum = total + value;
  return Number.isFinite(sum) ? sum : null;
}

type Watched = (address: string) => MarketData | undefined;

function streamPool(pool: Pool, base?: number | null, quote?: number | null) {
  const scale =
    typeof base === "number" && typeof quote === "number"
      ? 10 ** (base - quote)
      : null;
  return { pool, scale };
}

function poolIndex(snapshot: Discovery) {
  const decimals = new Map(
    snapshot.tokens.map((token) => [token.mint, token.decimals])
  );
  return new Map(
    snapshot.pools.map((pool) => [
      pool.address,
      streamPool(pool, decimals.get(pool.base), decimals.get(pool.quote)),
    ])
  );
}

function watchedPool(address: string, watched?: Watched) {
  const pair = address && watched?.(address);
  if (pair) {
    return streamPool(pair.market, pair.base.decimals, pair.quote.decimals);
  }
}

function slotBars(
  swaps: Swap[],
  pools: ReturnType<typeof poolIndex>,
  watched?: Watched
) {
  // Indexer publishes in transaction/decoder order. Preserve every
  // intra-slot extreme even though we emit once per pool per slot.
  const bars = new Map<string, SlotBar>();
  const incomplete = new Set<string>();
  for (const swap of swaps) {
    const entry =
      pools.get(swap?.pool_id) ?? watchedPool(swap?.pool_id, watched);
    if (!entry) {
      continue;
    }
    const prices = swapPrices(swap, entry.pool, entry.scale);
    if (!prices) {
      incomplete.add(swap.pool_id);
      continue;
    }
    const { price } = prices;
    const bar = bars.get(swap.pool_id);
    bars.set(swap.pool_id, {
      ...prices,
      open: bar?.open ?? price,
      high: Math.max(bar?.high ?? price, price),
      low: Math.min(bar?.low ?? price, price),
      volume: addVolume(bar ? bar.volume : 0, swap.value_usd),
    });
  }
  // Never advertise a partial total when a swap failed valuation.
  for (const pool of incomplete) {
    const bar = bars.get(pool);
    if (bar) {
      bar.volume = null;
    }
  }
  return bars;
}

function blockTime(block: SlotMessage) {
  return Number.isSafeInteger(block.block_time)
    ? Number(block.block_time) * 1000
    : 0;
}

// Indexer publishes before persistence. Keep only a volatile cursor and emit
// provisional prices. The independent indexed snapshot remains authoritative.
export function createSlotReader(
  getSnapshot: () => Discovery | null,
  emit: (tick: StreamTick) => void,
  watched?: Watched
) {
  let last = 0;
  let resumeAt = 0;
  let previous: Discovery | undefined;
  let pools: ReturnType<typeof poolIndex> = new Map();
  return (message: string, now = Date.now()) => {
    const block = parseSlot(message);
    if (!block || block.slot <= last) {
      return;
    }
    const time = blockTime(block);
    // Compare *before* filtering. Even an empty block advances the cursor and
    // a nonconsecutive slot number is legal when the chain skipped slots.
    const gap = last !== 0 && block.prev !== last;
    last = block.slot;
    const current = getSnapshot();
    if (gap) {
      resumeAt = Math.max((current?.asOf ?? 0) + 1, Math.min(time, now));
      return;
    }
    if (
      !current ||
      current.asOf < resumeAt ||
      time < current.asOf ||
      time < now - 60_000 ||
      time > now + 10_000
    ) {
      return;
    }
    if (previous !== current) {
      previous = current;
      pools = poolIndex(current);
    }
    for (const [pool, bar] of slotBars(block.swaps, pools, watched)) {
      emit({ pool, slot: block.slot, time, ...bar });
    }
  };
}

export function startStream(
  getSnapshot: () => Discovery | null,
  emit: (tick: StreamTick) => void,
  watched?: Watched
): void {
  const url = process.env.RANCHLAB_REDIS_URL;
  if (!url) {
    return;
  }
  const read = createSlotReader(getSnapshot, emit, watched);
  let delay = 1000;
  const connect = () => {
    let closed = false;
    let client: Bun.RedisClient | undefined;
    const retry = () => {
      if (closed) {
        return;
      }
      closed = true;
      client?.close();
      setTimeout(connect, delay).unref();
      delay = Math.min(30_000, delay * 2);
    };
    try {
      client = new Bun.RedisClient(url, {
        autoReconnect: false,
        connectionTimeout: 5000,
        idleTimeout: 15_000,
      });
      client.onclose = retry;
      client
        .subscribe("ranchlab:swaps", (message) => {
          if (closed) {
            return;
          }
          delay = 1000;
          try {
            read(message);
          } catch {
            // A subscriber failure must not take down durable snapshots.
            retry();
          }
        })
        .catch(retry);
    } catch {
      retry();
    }
  };
  connect();
}
