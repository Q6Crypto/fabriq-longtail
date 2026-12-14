import { createHash } from "node:crypto";
import { maxReplaySnapshots, type Pool } from "@fabriq/longtail-contracts";
import {
  address,
  getAddressDecoder,
  getAddressEncoder,
  getProgramDerivedAddress,
  isAddress,
} from "@solana/addresses";

export type AccountSample = {
  slot: number;
  updatedSlot: number;
  /** Quote tokens per base token, in human units. */
  price: number;
  /** Active L scaled by sqrt(10^(decimalsBase + decimalsQuote)). */
  liquidity: number | null;
  /** Active DLMM bin reserves in quote tokens, at this bin's price. */
  binValue?: number;
  binBaseFraction?: number;
  /** Orca protocol share of swap fees, in raw basis points. */
  protocolFeeRate?: number;
};
export type HeliusHistory = {
  samples: AccountSample[];
  /** Planned distinct slot snapshots. */
  requested: number;
  /** Actual account RPC calls, excluding cached or coalesced lookups. */
  reads: number;
  status:
    | "complete"
    | "partial"
    | "unsupported"
    | "unavailable"
    | "unconfigured";
};

const coverageStart = 444_959_999;
const q64 = 2 ** 64;
const dlmm = "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo";
const tokenPrograms = new Set([
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
]);
type Layout = {
  owner: string;
  name: string | null;
  mints: [number, number];
} & (
  | {
      kind: "sqrt";
      capital: number;
      sqrt: number;
      scale?: number;
      protocolFeeOffset?: number;
    }
  | { kind: "vault"; vaults: [number, number] }
  | { kind: "bins" }
  | { kind: "reserve" }
);
function clmm(owner: string): Layout {
  return {
    owner,
    name: "PoolState",
    kind: "sqrt",
    mints: [73, 105],
    capital: 237,
    sqrt: 253,
  };
}
// Offsets include the Anchor discriminator. Raydium AMM v4 predates Anchor.
const layouts: Record<string, Layout> = {
  heaven: {
    owner: "HEAVENoP2qxoeuF8Dj2oT1GHEnu49U5mJYkdeC8BAX2o",
    name: "LiquidityPoolState",
    kind: "reserve",
    mints: [792, 857],
  },
  orca_whirlpool: {
    owner: "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc",
    name: "Whirlpool",
    kind: "sqrt",
    mints: [101, 181],
    // Orca Whirlpool.protocol_fee_rate follows fee_rate. Its denominator
    // is 10,000 (programs/whirlpool/src/math/token_math.rs).
    protocolFeeOffset: 47,
    capital: 49,
    sqrt: 65,
  },
  raydium_clmm: clmm("CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK"),
  pancakeswap_clmm: clmm("HpNfyc2Saw7RKkQd8nEL4khUcuPhQ7WwY1B2qjx8jxFq"),
  byreal_clmm: clmm("REALQqNEomY6cQGZJUGwywTBD2UmDT32rZcNnfxQ5N2"),
  meteora_dlmm_pro: {
    owner: "dPro1D5wiqnGMH8vMDG23jh35btTHoWdyqXjqkqxe8n",
    name: "Pool",
    kind: "sqrt",
    mints: [8, 40],
    capital: 328,
    sqrt: 360,
  },
  meteora_damm_v2: {
    owner: "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG",
    name: "Pool",
    kind: "sqrt",
    mints: [168, 200],
    capital: 360,
    sqrt: 456,
    scale: q64,
  },
  meteora_dlmm: { owner: dlmm, name: "LbPair", kind: "bins", mints: [88, 120] },
  pumpswap: {
    owner: "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA",
    name: "Pool",
    kind: "vault",
    mints: [43, 75],
    vaults: [139, 171],
  },
  raydium_cpmm: {
    owner: "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C",
    name: "PoolState",
    kind: "vault",
    mints: [168, 200],
    vaults: [72, 104],
  },
  raydium_amm_v4: {
    owner: "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8",
    name: null,
    kind: "vault",
    mints: [400, 432],
    vaults: [336, 368],
  },
};
type Account = { data: Buffer; owner: string; updatedSlot: number };
type Lookup = (id: string, slot: number) => Promise<Account | null>;
type PoolContext = {
  pool: Pool;
  baseDecimals: number;
  quoteDecimals: number;
  lookup: Lookup;
};
type Snapshot = PoolContext & {
  account: Account;
  slot: number;
  reversed: boolean;
};

const decoder = getAddressDecoder();
const encoder = getAddressEncoder();
function key(data: Buffer, offset: number) {
  return decoder.decode(data.subarray(offset, offset + 32));
}
function verify(account: Account, owner: string, name: string | null) {
  if (account.owner !== owner) {
    return false;
  }
  if (!name) {
    return account.data.length === 752;
  }
  const signature = createHash("sha256")
    .update(`account:${name}`)
    .digest()
    .subarray(0, 8);
  return account.data.subarray(0, 8).equals(signature);
}
function u128(data: Buffer, offset: number) {
  return (
    data.readBigUInt64LE(offset) + data.readBigUInt64LE(offset + 8) * 2n ** 64n
  );
}
function oriented(
  point: Snapshot,
  raw: number,
  capital?: number
): AccountSample {
  const price =
    (point.reversed ? 1 / raw : raw) *
    10 ** (point.baseDecimals - point.quoteDecimals);
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error("Invalid pool price");
  }
  return {
    slot: point.slot,
    updatedSlot: point.account.updatedSlot,
    price,
    // A verified empty tick still has a valid price. Bins use binValue instead.
    liquidity:
      capital === undefined
        ? null
        : capital / 10 ** ((point.baseDecimals + point.quoteDecimals) / 2),
  };
}

async function bins(point: Snapshot) {
  const {
    account: { data },
    pool,
    slot,
    lookup,
  } = point;
  const active = data.readInt32LE(76);
  const step = data.readUInt16LE(80);
  if (!step || (pool.binStep && step !== pool.binStep)) {
    return null;
  }
  const sample = oriented(point, (1 + step / 10_000) ** active);
  // Signed division rounds down for negative bins, with 70 bins per PDA.
  const index = Math.floor(active / 70);
  const seed = Buffer.alloc(8);
  seed.writeBigInt64LE(BigInt(index));
  const [pda] = await getProgramDerivedAddress({
    programAddress: address(dlmm),
    seeds: ["bin_array", encoder.encode(address(pool.address)), seed],
  });
  const array = await lookup(pda, slot);
  if (
    !(array && verify(array, dlmm, "BinArray")) ||
    array.data.length < 10_136 ||
    array.data.readBigInt64LE(8) !== BigInt(index) ||
    key(array.data, 24) !== pool.address
  ) {
    return sample;
  }
  const offset = 56 + 144 * (active - index * 70);
  const x = Number(array.data.readBigUInt64LE(offset));
  const y = Number(array.data.readBigUInt64LE(offset + 8));
  const baseValue =
    ((point.reversed ? y : x) / 10 ** point.baseDecimals) * sample.price;
  const quoteValue = (point.reversed ? x : y) / 10 ** point.quoteDecimals;
  const binValue = baseValue + quoteValue;
  if (Number.isFinite(binValue)) {
    sample.binValue = binValue;
    if (binValue > 0) {
      sample.binBaseFraction = baseValue / binValue;
    }
  }
  sample.updatedSlot = Math.max(sample.updatedSlot, array.updatedSlot);
  return sample;
}

function vaultAmount(account: Account | null, mint: string) {
  if (
    !(account && tokenPrograms.has(account.owner)) ||
    account.data.length < 165 ||
    key(account.data, 0) !== mint ||
    account.data[108] !== 1
  ) {
    throw new Error("Invalid token vault");
  }
  return account.data.readBigUInt64LE(64);
}
function reserves(dex: string, data: Buffer, x: bigint, y: bigint) {
  if (dex === "pumpswap") {
    // Signed virtual quote reserve already nets unswept protocol and creator fees.
    const delta = data.length >= 261 ? BigInt.asIntN(128, u128(data, 245)) : 0n;
    return [x, y + delta];
  }
  if (dex === "raydium_amm_v4") {
    // Net pending PnL. Legacy balances on OpenBook are outside the vaults.
    return [x - data.readBigUInt64LE(192), y - data.readBigUInt64LE(200)];
  }
  // CPMM balances include protocol, fund and creator fees.
  const fees = (i: number) =>
    data.readBigUInt64LE(341 + i) +
    data.readBigUInt64LE(357 + i) +
    data.readBigUInt64LE(397 + i);
  return [x - fees(0), y - fees(8)];
}
function constantProduct(point: Snapshot, x: bigint, y: bigint) {
  if (x <= 0n || y <= 0n) {
    return null;
  }
  return oriented(point, Number(y) / Number(x), Math.sqrt(Number(x * y)));
}
function directReserves(point: Snapshot) {
  // Heaven LiquidityPoolState tracks its own SPL reserves. The key precedes
  // the two LiquidityPoolTokenInfo structs in the live program layout.
  const { data } = point.account;
  if (key(data, 760) !== point.pool.address) {
    return null;
  }
  return constantProduct(
    point,
    data.readBigUInt64LE(456),
    data.readBigUInt64LE(464)
  );
}
async function vaults(
  point: Snapshot,
  layout: Extract<Layout, { kind: "vault" }>
) {
  const {
    account: { data },
    lookup,
    slot,
  } = point;
  const [a, b] = await Promise.all(
    layout.vaults.map((offset) => lookup(key(data, offset), slot))
  );
  const [x, y] = reserves(
    point.pool.dex,
    data,
    vaultAmount(a, key(data, layout.mints[0])),
    vaultAmount(b, key(data, layout.mints[1]))
  );
  const sample = constantProduct(point, x, y);
  if (!(a && b && sample)) {
    return null;
  }
  sample.updatedSlot = Math.max(
    sample.updatedSlot,
    a.updatedSlot,
    b.updatedSlot
  );
  return sample;
}
async function snapshot(ctx: PoolContext, layout: Layout, slot: number) {
  const account = await ctx.lookup(ctx.pool.address, slot);
  if (!(account && verify(account, layout.owner, layout.name))) {
    return null;
  }
  const { data } = account;
  const x = key(data, layout.mints[0]);
  const y = key(data, layout.mints[1]);
  const reversed = x === ctx.pool.quote && y === ctx.pool.base;
  if (!(reversed || (x === ctx.pool.base && y === ctx.pool.quote))) {
    return null;
  }
  const point = { ...ctx, slot, account, reversed };
  switch (layout.kind) {
    case "sqrt": {
      const sample = oriented(
        point,
        (Number(u128(data, layout.sqrt)) / q64) ** 2,
        Number(u128(data, layout.capital)) / (layout.scale ?? 1)
      );
      if (layout.protocolFeeOffset !== undefined) {
        const rate = data.readUInt16LE(layout.protocolFeeOffset);
        if (rate > 10_000) {
          return null;
        }
        sample.protocolFeeRate = rate;
      }
      return sample;
    }
    case "bins":
      return bins(point);
    case "vault":
      return vaults(point, layout);
    case "reserve":
      return directReserves(point);
    default:
      return null;
  }
}

type RpcResponse = {
  error?: { code?: number };
  result?: {
    context?: { slot: number };
    value?: {
      owner: string;
      lastUpdatedAt?: { slot: number };
      data?: [string, string];
    } | null;
  };
};
type Options = {
  key?: string;
  send?: (url: URL, init: RequestInit) => Promise<Response>;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
};
// Each observation uses all of its accounts at one indexed slot.
const readsPerSnapshot = { bins: 2, vault: 3, sqrt: 1, reserve: 1 };
type Run = { reads: number; budget: number; until: number };

function unpack(payload: RpcResponse, slot: number): Account | null {
  const value = payload.result?.value;
  const updatedSlot = value?.lastUpdatedAt?.slot;
  if (
    !value ||
    updatedSlot === undefined ||
    !Number.isSafeInteger(updatedSlot) ||
    updatedSlot > slot ||
    updatedSlot < 0
  ) {
    return null;
  }
  // context.slot is the service's high-water mark, not the sampled slot.
  if (
    (payload.result?.context?.slot ?? 0) < slot ||
    value.data?.[1] !== "base64" ||
    typeof value.data[0] !== "string" ||
    value.data[0].length > 15_000
  ) {
    return null;
  }
  return {
    owner: value.owner,
    data: Buffer.from(value.data[0], "base64"),
    updatedSlot,
  };
}

// The owner of a shared lookup may have a later deadline than the visitor
// joining it. Stop waiting locally without cancelling the owner's paid read.
async function joinAccount(active: Promise<Account | null>, remaining: number) {
  if (remaining <= 0) {
    return null;
  }
  const timeout = Promise.withResolvers<null>();
  const timer = setTimeout(() => timeout.resolve(null), remaining);
  try {
    return await Promise.race([active, timeout.promise]);
  } finally {
    clearTimeout(timer);
  }
}

function createReader({
  key: apiKey,
  send = fetch,
  now = Date.now,
  wait = (ms) => Bun.sleep(ms),
}: Options) {
  const endpoint = new URL("https://mainnet.helius-rpc.com/");
  endpoint.searchParams.set("api-key", apiKey ?? "");
  const cache = new Map<string, { account: Account; expires: number }>();
  function remember(name: string, account: Account) {
    if (cache.size >= 2048) {
      const oldest = cache.keys().next().value;
      if (oldest) {
        cache.delete(oldest);
      }
    }
    cache.set(name, { account, expires: now() + 900_000 });
  }
  const loading = new Map<string, Promise<Account | null>>();
  let blockedUntil = 0;
  let nextRequest = 0;
  async function waitForTurn(until: number) {
    // Smooth bursts across simulations sharing this worker. Historical Account
    // has a 100 RPS service limit. Leave headroom for other Fabriq consumers.
    // A transient error pauses the queue instead of dropping every later slot.
    let at: number;
    do {
      const current = now();
      at = Math.max(current, nextRequest, blockedUntil);
      if (at >= until) {
        return false;
      }
      nextRequest = at + 14;
      if (at > current) {
        await wait(at - current);
      }
    } while (at < blockedUntil);
    return true;
  }
  async function request(id: string, slot: number, run: Run) {
    if (!(await waitForTurn(run.until))) {
      return null;
    }
    const remaining = run.until - now();
    if (remaining <= 0 || run.reads >= run.budget) {
      return null;
    }
    run.reads += 1;
    const response = await send(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      redirect: "error",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: slot,
        method: "getHistoricalAccountInfo",
        params: [id, { slot }, { encoding: "base64", commitment: "confirmed" }],
      }),
      signal: AbortSignal.timeout(Math.min(3500, remaining)),
    });
    if (!response.ok) {
      const pause = [401, 403].includes(response.status) ? 60_000 : 2000;
      blockedUntil = Math.max(blockedUntil, now() + pause);
      return null;
    }
    const payload: RpcResponse = await response.json();
    if (payload.error?.code === -32_601) {
      blockedUntil = now() + 60_000;
    }
    return unpack(payload, slot);
  }
  return async (
    id: string,
    slot: number,
    run: Run
  ): Promise<Account | null> => {
    const name = `${id}/${slot}`;
    const hit = cache.get(name);
    if (hit && now() < hit.expires) {
      return hit.account;
    }
    const active = loading.get(name);
    if (active) {
      return joinAccount(active, run.until - now());
    }
    if (loading.size >= 48 || now() >= run.until) {
      return null;
    }
    const task = request(id, slot, run).catch(() => {
      // Redact all transport errors since they may include the private RPC URL.
      blockedUntil = Math.max(blockedUntil, now() + 2000);
      return null;
    });
    loading.set(name, task);
    try {
      const account = await task;
      if (account) {
        remember(name, account);
      }
      return account;
    } finally {
      loading.delete(name);
    }
  };
}

function selectSlots(slots: readonly number[], count: number) {
  if (count <= 0) {
    return [];
  }
  const ordered = [
    ...new Set(
      slots.filter((s) => Number.isSafeInteger(s) && s >= coverageStart)
    ),
  ].sort((a, b) => a - b);
  if (count === 1 || ordered.length <= count) {
    return ordered.slice(0, count);
  }
  // Spread observations over blockchain time, never making up interpolated slots.
  const first = ordered[0];
  const span = (ordered.at(-1) ?? first) - first;
  let index = 0;
  return Array.from({ length: count }, (_, i) => {
    const target = first + (span * i) / (count - 1);
    while (
      index < ordered.length - count + i &&
      Math.abs(ordered[index + 1] - target) < Math.abs(ordered[index] - target)
    ) {
      index += 1;
    }
    const selected = ordered[index];
    index += 1;
    return selected;
  });
}

async function collect(ctx: PoolContext, layout: Layout, slots: number[]) {
  const samples: AccountSample[] = [];
  const queue = slots.values();
  async function consume() {
    for (const slot of queue) {
      try {
        const sample = await snapshot(ctx, layout, slot);
        if (sample) {
          samples.push(sample);
        }
      } catch {
        // Discard malformed historical state, never substitute the current pool.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(slots.length, 8) }, consume));
  return samples.sort((a, b) => a.slot - b.slot);
}
function status(
  samples: AccountSample[],
  requested: number
): HeliusHistory["status"] {
  if (!samples.length) {
    return "unavailable";
  }
  if (
    samples.length < requested ||
    samples.some((s) => s.liquidity === null && s.binValue === undefined)
  ) {
    return "partial";
  }
  return "complete";
}

export function createHeliusHistory(options: Options) {
  const get = createReader(options);
  const now = options.now ?? Date.now;
  return async (
    pool: Pool,
    baseDecimals: number,
    quoteDecimals: number,
    {
      slots,
      accountBudget,
      deadlineMs,
    }: { slots: readonly number[]; accountBudget?: number; deadlineMs?: number }
  ): Promise<HeliusHistory> => {
    const layout = layouts[pool.dex];
    const empty = { samples: [], requested: 0, reads: 0 };
    if (
      !(
        Object.hasOwn(layouts, pool.dex) &&
        [pool.address, pool.base, pool.quote].every(isAddress)
      ) ||
      pool.base === pool.quote ||
      ![baseDecimals, quoteDecimals].every(
        (d) => Number.isSafeInteger(d) && d >= 0 && d <= 18
      )
    ) {
      return { ...empty, status: "unsupported" };
    }
    const cost = readsPerSnapshot[layout.kind];
    const budget = accountBudget ?? maxReplaySnapshots * cost;
    const limit = Number.isFinite(budget) ? Math.floor(budget / cost) : 0;
    const chosen = selectSlots(slots, Math.min(maxReplaySnapshots, limit));
    if (!options.key) {
      return { ...empty, requested: chosen.length, status: "unconfigured" };
    }
    // Three concurrent vault replays need 12.6s at the shared 14ms cadence,
    // before network latency. Keep the total inside the API's 38s deadline.
    const run = {
      reads: 0,
      budget: chosen.length * cost,
      until: Math.min(now() + 17_500, deadlineMs ?? Number.POSITIVE_INFINITY),
    };
    const ctx: PoolContext = {
      pool,
      baseDecimals,
      quoteDecimals,
      lookup: (id, slot) => get(id, slot, run),
    };
    const samples = await collect(ctx, layout, chosen);
    return {
      samples,
      requested: chosen.length,
      reads: run.reads,
      status: status(samples, chosen.length),
    };
  };
}

export const readHeliusHistory = createHeliusHistory({
  key: process.env.HELIUS_API_KEY,
});
