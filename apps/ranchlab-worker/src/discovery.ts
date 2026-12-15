import {
  addressPattern,
  type Discovery,
  type Pool,
  type Token,
} from "@fabriq/ranchlab-contracts";
import { query } from "./clickhouse";
import type { MarketData } from "./comparisons";
import { poolLiquidity } from "./liquidity";

// Eligible pools stay in All even if they have no named category.
// Named tabs follow the serving table's base/quote-specific category_tab.
// Do not page by score. Widely traded mints can occupy an entire top-N response.
const POOL_FIELDS = `
SELECT pool_id AS address, dex_id AS dex, base_token_id AS base, quote_token_id AS quote,
       category_tab AS category, eligible, is_inversed AS inverted,
       toUnixTimestamp(coalesce(live_as_of, window_as_of)) AS observed,
       toUnixTimestamp(pool_created_at) AS created,
       if(is_inversed, token_y_price_usd, token_x_price_usd) AS basePrice,
       if(is_inversed, token_x_price_usd, token_y_price_usd) AS quotePrice,
       h24_price_change_pct AS change24h,
       if(row_number() OVER (PARTITION BY base_token_id ORDER BY observed DESC, pool_id) = 1,
          sparkline_24h, []) AS sparkline,
       h24_swap_usd AS volume, h24_lp_fee_usd AS fees,
       if(is_inversed, current_liquidity_token_x_usd, current_liquidity_token_y_usd) AS quoteReserve,
       current_liquidity_usd AS tvl, coalesce(total_fee_percent, base_fee_percent) AS feePct,
       bin_step AS binStep
FROM ranchlab_pools`;
const POOL_QUERY = `${POOL_FIELDS}
WHERE eligible OR category_tab IS NOT NULL
ORDER BY observed DESC, pool_id`;

const TOKEN_FIELDS = `
SELECT ids.mint AS mint,
       coalesce(nullIf(j.symbol,''), nullIf(c.symbol,''), nullIf(c.asset_symbol,''), d.symbol) AS symbol,
       coalesce(nullIf(j.name,''), nullIf(c.name,''), nullIf(c.asset_name,''), d.name) AS name,
       coalesce(nullIf(d.image_url,''), nullIf(j.icon_url,''), c.logo_url) AS logo,
       j.decimals AS decimals
FROM wanted AS ids
LEFT JOIN (SELECT id, symbol, name, icon_url, decimals
           FROM ranchlab_token_metadata FINAL WHERE _deleted = 0 AND id IN wanted) j ON j.id = ids.mint
LEFT JOIN (SELECT id, symbol, name, image_url
           FROM ranchlab_token_images FINAL WHERE _deleted = 0 AND id IN wanted) d ON d.id = ids.mint
LEFT JOIN (SELECT id, name, symbol, asset_name, asset_symbol, logo_url
           FROM ranchlab_token_assets FINAL WHERE _deleted = 0 AND id IN wanted) c ON c.id = ids.mint`;

const DIRECTORY_QUERY = `
WITH wanted AS
  (SELECT DISTINCT arrayJoin([base_token_id, quote_token_id]) AS mint
   FROM ranchlab_pools WHERE eligible OR category_tab IS NOT NULL)
${TOKEN_FIELDS}`;

export const DEXES: Record<number, string> = {
  1: "meteora_damm_v2",
  2: "meteora_dlmm",
  3: "heaven",
  4: "pumpswap",
  5: "orca_whirlpool",
  6: "raydium_amm_v4",
  7: "raydium_clmm",
  8: "raydium_cpmm",
  9: "pancakeswap_clmm",
  10: "byreal_clmm",
  11: "meteora_dlmm_pro",
};

const TABS = new Map([
  ["bluechips", "Bluechips"],
  ["stablecoin", "Stablecoin"],
  ["equity", "Equity"],
  ["commodity", "Commodity"],
  ["etf", "ETF"],
  ["lst", "LST"],
]);

type Identity = {
  mint: string;
  symbol: string | null;
  name: string | null;
  logo: string | null;
  decimals: number | null;
};

type PoolRow = {
  inverted?: boolean;
  address: string;
  dex: number;
  base: string;
  quote: string;
  category: string | null;
  eligible: boolean;
  observed: number;
  created: number | null;
  basePrice: number | null;
  quotePrice: number | null;
  change24h: number | null;
  sparkline: number[];
  volume: number | null;
  fees: number | null;
  tvl: number | null;
  quoteReserve?: number | null;
  feePct: number | null;
  binStep: number | null;
};

function identity(mint: string, metadata?: Identity): Token {
  const symbol =
    metadata?.symbol?.trim() || `${mint.slice(0, 4)}…${mint.slice(-4)}`;
  return {
    mint,
    symbol,
    name: metadata?.name?.trim() || symbol,
    decimals: metadata?.decimals ?? null,
    logo: metadata?.logo?.startsWith("https://") ? metadata.logo : null,
    categories: [],
    price: null,
    change24h: null,
  };
}

function categories(tokens: Token[]) {
  const counts = new Map<string, number>();
  for (const token of tokens) {
    for (const id of token.categories) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  // Preserve new provider categories alongside the known tabs.
  const ids = new Set([...TABS.keys(), ...[...counts.keys()].sort()]);
  return [...ids]
    .filter((id) => counts.has(id))
    .map((id) => ({
      id,
      label: TABS.get(id) ?? id,
      tokenCount: counts.get(id),
    }));
}

function poolFrom(row: PoolRow): Pool {
  return {
    inverted: row.inverted === undefined ? undefined : Boolean(row.inverted),
    observedAt: row.observed * 1000,
    basePrice: row.basePrice,
    quotePrice: row.quotePrice,
    address: row.address,
    base: row.base,
    quote: row.quote,
    eligible: row.eligible,
    categories: row.category ? [row.category] : [],
    dex: DEXES[row.dex] ?? `dex_${row.dex}`,
    ...poolLiquidity(row.tvl, row.quoteReserve),
    volume: row.volume,
    fees: row.fees,
    feeBps: row.feePct === null ? null : row.feePct * 100,
    binStep: row.binStep ?? undefined,
    createdAt: row.created === null ? undefined : row.created * 1000,
  };
}

function observePool(row: PoolRow, base: Token, quote: Token) {
  // A quote can also occur as another pool's base, but only the latter
  // supplies its change and sparkline.
  base.price ??= row.basePrice;
  quote.price ??= row.quotePrice;
  base.change24h ??= row.change24h;
  if (row.sparkline.length > 0) {
    base.sparkline ??= row.sparkline;
  }
}

const hiddenTabs = new Set(["degen", "rwa"]);

// Build membership from pools on both refresh and restore. A mint used
// only as a quote supplies metadata without contributing a token row.
function poolCatalog(createToken: (mint: string) => Token) {
  const byMint = new Map<string, Token>();
  const byPool = new Map<string, Pool>();
  function token(mint: string) {
    let value = byMint.get(mint);
    if (!value) {
      value = createToken(mint);
      byMint.set(mint, value);
    }
    return value;
  }
  function add(pool: Pool) {
    const base = token(pool.base);
    const quote = token(pool.quote);
    const ids = pool.categories.filter(
      (id) => !hiddenTabs.has(id.trim().toLowerCase())
    );
    for (const id of ids) {
      if (!base.categories.includes(id)) {
        base.categories.push(id);
      }
    }
    byPool.set(pool.address, { ...pool, categories: ids });
    return { base, quote };
  }
  function entries() {
    const tokens = [...byMint.values()];
    return {
      tokens,
      pools: [...byPool.values()],
      categories: categories(tokens),
    };
  }
  return { add, entries, has: (address: string) => byPool.has(address) };
}

export function normalizeDiscovery(snapshot: Discovery): Discovery {
  const metadata = new Map(snapshot.tokens.map((t) => [t.mint, t]));
  const catalog = poolCatalog((mint) => {
    const entry = metadata.get(mint);
    return entry ? { ...entry, categories: [] } : identity(mint);
  });
  for (const pool of snapshot.pools) {
    if (!catalog.has(pool.address)) {
      catalog.add(pool);
    }
  }
  return { ...snapshot, ...catalog.entries() };
}

export function buildDiscovery(
  directory: Identity[],
  rows: PoolRow[]
): Discovery {
  const identities = new Map(directory.map((entry) => [entry.mint, entry]));
  const catalog = poolCatalog((mint) => identity(mint, identities.get(mint)));
  let asOf = 0;
  // The query returns newest observations first.
  for (const row of rows) {
    if (catalog.has(row.address)) {
      continue;
    }
    asOf = Math.max(asOf, row.observed * 1000);
    const { base, quote } = catalog.add(poolFrom(row));
    observePool(row, base, quote);
  }
  if (!asOf) {
    throw new Error("Fabriq Trending returned no dated pool observations");
  }
  const warnings: string[] = [];
  if (!directory.length) {
    warnings.push("Token metadata unavailable. Showing mint addresses.");
  }
  return {
    asOf,
    source: "Fabriq Trending",
    ...catalog.entries(),
    warnings,
  };
}

let directoryCache: { expires: number; entries: Identity[] } | undefined;

async function loadDirectory() {
  if (directoryCache && directoryCache.expires > Date.now()) {
    return directoryCache.entries;
  }
  const entries = await query<Identity>(DIRECTORY_QUERY);
  directoryCache = { entries, expires: Date.now() + 60_000 };
  return entries;
}

export async function loadDiscovery(): Promise<Discovery> {
  const [entries, rows] = await Promise.all([
    loadDirectory(),
    query<PoolRow>(POOL_QUERY),
  ]);
  return buildDiscovery(entries, rows);
}

// Discovery is a ranking. Resolve an individual pool against the full
// registry, including both token identities, without publishing it in the list.
export async function loadIndexedPool(
  address: string,
  read = query
): Promise<MarketData | undefined> {
  if (!addressPattern.test(address)) {
    return;
  }
  const [row] = await read<PoolRow>(
    `${POOL_FIELDS} WHERE pool_id={pool:String} ORDER BY observed DESC LIMIT 1`,
    { pool: address },
    4000
  );
  if (
    !row ||
    row.address !== address ||
    row.base === row.quote ||
    !addressPattern.test(row.base) ||
    !addressPattern.test(row.quote) ||
    !DEXES[row.dex]
  ) {
    return;
  }
  const entries = await read<Identity>(
    `WITH wanted AS (SELECT arrayJoin([{base:String}, {quote:String}]) AS mint)
     ${TOKEN_FIELDS}`,
    { base: row.base, quote: row.quote },
    4000
  );
  const token = (mint: string) =>
    identity(
      mint,
      entries.find((t) => t.mint === mint)
    );
  const base = token(row.base);
  const quote = token(row.quote);
  observePool(row, base, quote);
  return { market: poolFrom(row), base, quote };
}
