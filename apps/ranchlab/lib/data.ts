import type { Discovery, Pool, Token } from "@fabriq/ranchlab-contracts";
export const api =
  process.env.NEXT_PUBLIC_RANCHLAB_API ?? "https://ranchlab-api.fabriq.trade";
export const pageSize = 25;
const currency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});
export function usdAmount(n: number) {
  if (!Number.isFinite(n)) {
    return "—";
  }
  if (n !== 0 && Math.abs(n) < 0.01) {
    return n < 0 ? "−<$0.01" : "<$0.01";
  }
  return currency.format(n);
}
export function rangePercent(fraction: number) {
  if (fraction > 0 && fraction < 0.001) {
    return "<0.1%";
  }
  if (fraction < 1 && fraction > 0.999) {
    return ">99.9%";
  }
  return `${(fraction * 100).toFixed(1)}%`;
}
export const usd = (v: number | null | undefined, compact = false) => {
  if (v === undefined || v === null || !Number.isFinite(v)) {
    return "—";
  }
  const abs = Math.abs(v);
  const abbreviated = compact && abs >= 1000;
  if (abs > 0 && abs < 0.000_001) {
    return `$${v.toPrecision(3)}`;
  }
  return v.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    notation: abbreviated ? "compact" : "standard",
    minimumFractionDigits: abbreviated ? 0 : 2,
    maximumFractionDigits:
      abs > 0 && abs < 1 ? Math.min(9, 4 - Math.floor(Math.log10(abs))) : 2,
  });
};
export const short = (s: string) => `${s.slice(0, 4)}…${s.slice(-4)}`;
export const count = (n: number) => n.toLocaleString("en-US");
export const sign = (n: number | null) => (n !== null && n > 0 ? "+" : "");
export function tone(n: number | null) {
  if (!n) {
    return "";
  }
  return n > 0 ? "gain" : "loss";
}

/** One basis point of the deposit, allowing for cancellation of two USD balances. */
export function nearHold(delta: number, capital: number) {
  return Math.abs(delta) <= capital * (0.0001 + 8 * Number.EPSILON);
}
export function holdingTone(delta: number, capital: number) {
  return nearHold(delta, capital) ? "" : tone(delta);
}
export const pct = (value: number | null) =>
  value === null ? "—" : `${sign(value) + value.toFixed(2)}%`;
export const time = (ms: number) =>
  `${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC`;
const stamp = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
  hourCycle: "h23",
});
export const shortUtcTime = (ms: number) => stamp.format(ms).replace(",", "");
export function feeRate(bps: number | null) {
  return bps === null ? "Variable" : `${(Math.round(bps) / 100).toFixed(2)}%`;
}
export function dex(venue: string) {
  const [name, ...type] = venue.split("_");
  return [
    name === "pumpswap"
      ? "PumpSwap"
      : name.charAt(0).toUpperCase() + name.slice(1),
    ...type.map((t) => (t === "whirlpool" ? "Whirlpool" : t.toUpperCase())),
  ].join(" ");
}
// Fabriq Trending puts both native spacing parameters in binStep.
const tickVenues = new Set([
  "orca_whirlpool",
  "raydium_clmm",
  "pancakeswap_clmm",
  "byreal_clmm",
  "meteora_dlmm_pro",
]);
export function poolSpacing({
  dex: venue,
  binStep,
}: Pick<Pool, "dex" | "binStep">) {
  if (binStep === undefined || !Number.isSafeInteger(binStep) || binStep <= 0) {
    return null;
  }
  if (venue === "meteora_dlmm") {
    return { label: "Bin step", value: binStep };
  }
  return tickVenues.has(venue)
    ? { label: "Tick spacing", value: binStep }
    : null;
}
export type Sort =
  | "price"
  | "volume"
  | "fees"
  | "tvl"
  | "change24h"
  | "size"
  | "ratio";
function feeRatio(fees: number | null, liquidity: number | null) {
  if (fees === null || liquidity === null || liquidity <= 0) {
    return null;
  }
  const ratio = fees / liquidity;
  return Number.isFinite(ratio) ? ratio : null;
}
export function poolRatio(pool: Pool) {
  return pool.quoteOnlyUsd === undefined ? feeRatio(pool.fees, pool.tvl) : null;
}
export function ratioPercent(ratio: number | null) {
  if (ratio === null) {
    return "—";
  }
  if (ratio > 0 && ratio < 0.0001) {
    return "<0.01%";
  }
  return `${(ratio * 100).toFixed(2)}%`;
}
export type Filter = {
  category: string;
  venue: string;
  term: string;
  sort: Sort;
  asc: boolean;
  active: boolean;
  stars: string[];
};
function sum(pools: Pool[], field: "volume" | "fees" | "tvl") {
  const values = pools
    .map((p) =>
      field === "tvl" && p.quoteOnlyUsd !== undefined ? null : p[field]
    )
    .filter((v): v is number => v !== null);
  return values.length ? values.reduce((a, b) => a + b, 0) : null;
}
export function reserveCoverage(pools: Pool[]) {
  const excluded = pools.filter(
    (pool) => pool.quoteOnlyUsd !== undefined
  ).length;
  return {
    excluded,
    allExcluded: excluded > 0 && excluded === pools.length,
  };
}
export function marketIndex(data: Discovery) {
  const tokens = new Map(data.tokens.map((t) => [t.mint, t]));
  const byBase = new Map<string, Pool[]>();
  for (const pool of data.pools) {
    const list = byBase.get(pool.base) ?? [];
    list.push(pool);
    byBase.set(pool.base, list);
  }
  const counts = new Map<string, number>();
  for (const pools of byBase.values()) {
    const ids = new Set(pools.flatMap((p) => p.categories));
    for (const id of ids) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    pools.sort((a, b) => (b.volume ?? -1) - (a.volume ?? -1));
  }
  return {
    tokens,
    byBase,
    categories: data.categories
      .filter((t) => !["rwa", "degen"].includes(t.id.trim().toLowerCase()))
      .map((t) => ({ ...t, tokenCount: counts.get(t.id) ?? 0 })),
    venues: [...new Set(data.pools.map((p) => p.dex))].sort(),
  };
}
export type Index = ReturnType<typeof marketIndex>;
export function tabs(idx: Index, stars: string[]) {
  return [
    { id: "all", label: "All tokens", tokenCount: undefined },
    ...idx.categories,
    {
      id: "saved",
      label: "Watchlist",
      tokenCount: stars.filter((mint) => idx.byBase.has(mint)).length,
    },
  ];
}
function searchGroup(t: Token, pools: Pool[], query: string, term: string) {
  if (!query) {
    return "other";
  }
  // Solana addresses are case sensitive. Keep case-insensitive fragments
  // searchable without treating them as an exact pasted address.
  if (t.mint === query || pools.some((p) => p.address === query)) {
    return "address";
  }
  const symbol = t.symbol.toLowerCase();
  if (symbol === term) {
    return "ticker";
  }
  if (
    symbol.includes(term) ||
    t.name.toLowerCase().includes(term) ||
    t.mint.toLowerCase().includes(term) ||
    pools.some((p) => p.address.toLowerCase().includes(term))
  ) {
    return "other";
  }
}
function listFor(token: Token, idx: Index, filter: Filter) {
  const { category, venue, active } = filter;
  return (idx.byBase.get(token.mint) ?? []).filter(
    (pool) =>
      (category === "all" ||
        category === "saved" ||
        pool.categories.includes(category)) &&
      (!venue || pool.dex === venue) &&
      (!active || pool.eligible)
  );
}
function compareMetric(
  left: number | null,
  right: number | null,
  asc: boolean
) {
  if (left === right) {
    return 0;
  }
  if (left === null) {
    return 1;
  }
  if (right === null) {
    return -1;
  }
  return (left - right) * (asc ? 1 : -1);
}
export function rowsFor(idx: Index, f: Filter) {
  const query = f.term.trim();
  const term = query.toLowerCase();
  const groups: Record<"address" | "ticker" | "other", Row[]> = {
    address: [],
    ticker: [],
    other: [],
  };
  for (const mint of idx.byBase.keys()) {
    const t = idx.tokens.get(mint);
    if (!t || (f.category === "saved" && !f.stars.includes(mint))) {
      continue;
    }
    const pools = listFor(t, idx, f);
    if (!pools.length) {
      continue;
    }
    const group = searchGroup(t, pools, query, term);
    if (!group) {
      continue;
    }
    if (f.sort === "ratio") {
      pools.sort((a, b) => compareMetric(poolRatio(a), poolRatio(b), f.asc));
    }
    if (group === "address" && t.mint !== query) {
      // listFor returns a copy. Surface the pasted pool when expanded
      // without changing the index or excluding other pools from totals.
      pools.sort(
        (a, b) => Number(b.address === query) - Number(a.address === query)
      );
    }
    const fees = sum(pools, "fees");
    const tvl = sum(pools, "tvl");
    groups[group].push({
      token: t,
      pools,
      size: pools.length,
      price: t.price,
      change24h: t.change24h,
      volume: sum(pools, "volume"),
      fees,
      tvl,
      ratio: feeRatio(fees, tvl),
    });
  }
  const compare = (a: Row, b: Row) =>
    compareMetric(a[f.sort], b[f.sort], f.asc) ||
    b.size - a.size ||
    a.token.symbol.localeCompare(b.token.symbol);
  return [
    ...groups.address.sort(compare),
    ...groups.ticker.sort(compare),
    ...groups.other.sort(compare),
  ];
}
export type Row = {
  token: Token;
  pools: Pool[];
  size: number;
  price: number | null;
  change24h: number | null;
  volume: number | null;
  tvl: number | null;
  fees: number | null;
  ratio: number | null;
};
