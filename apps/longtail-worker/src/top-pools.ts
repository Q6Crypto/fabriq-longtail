import {
  addressPattern,
  type Discovery,
  rankedPool,
  type TokenTopPools,
} from "@fabriq/longtail-contracts";
import {
  type CoinGeckoConfig,
  coinGeckoConfig,
  coinGeckoConnection,
  retryAfter,
} from "./candles";
import { getMarket, providerComparison } from "./comparisons";

type Relationship = { data?: { id?: string } };
type PoolRow = {
  type?: string;
  id?: string;
  attributes?: {
    address?: string;
    reserve_in_usd?: unknown;
    volume_usd?: { h24?: unknown };
  };
  relationships?: { base_token?: Relationship; quote_token?: Relationship };
};
type Listing = {
  base: string;
  asOf: number;
  source: TokenTopPools["source"];
  rows: PoolRow[];
};

function amount(value: unknown) {
  if (
    typeof value !== "number" &&
    !(typeof value === "string" && value.trim())
  ) {
    return null;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0 ? numeric : null;
}

// The provider may call the same Solana pair the other way around.
// Require the exact address and both mints, never a ticker or pool name.
function matchPool(snapshot: Discovery, base: string, row: PoolRow) {
  const address = row?.attributes?.address;
  if (!address || row.type !== "pool" || row.id !== `solana_${address}`) {
    return;
  }
  const pair = getMarket(snapshot, address);
  if (pair?.market.base !== base) {
    return;
  }
  const mints = new Set([
    row.relationships?.base_token?.data?.id,
    row.relationships?.quote_token?.data?.id,
  ]);
  if (mints.has(`solana_${base}`) && mints.has(`solana_${pair.market.quote}`)) {
    return {
      ...rankedPool(pair.market, pair.quote.symbol),
      volume: amount(row.attributes?.volume_usd?.h24),
      tvl:
        pair.market.quoteOnlyUsd === undefined
          ? amount(row.attributes?.reserve_in_usd)
          : null,
    };
  }
}

function matchListing(snapshot: Discovery, listing: Listing): TokenTopPools {
  const { base, asOf, source, rows } = listing;
  const pools: TokenTopPools["pools"] = [];
  const seen = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const match = matchPool(snapshot, base, row);
    if (!match || seen.has(match.address)) {
      continue;
    }
    seen.add(match.address);
    pools.push({ ...match, providerRank: index + 1 });
    if (pools.length === 10) {
      break;
    }
  }
  return { base, asOf, source, listed: rows.length, pools };
}

export function createTopPoolsReader(config: CoinGeckoConfig) {
  const { send = fetch, now = Date.now } = config;
  const { origin, headers, source, perMinute } = coinGeckoConnection(config);
  const cache = new Map<string, { listing?: Listing; expires: number }>();
  const loading = new Map<string, Promise<Listing | null>>();
  let requests: number[] = [];
  let blockedUntil = 0;

  async function load(base: string): Promise<Listing> {
    const url = new URL(`${origin}/networks/solana/tokens/${base}/pools`);
    url.searchParams.set("page", "1");
    const response = await send(url, {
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
    if (!response.ok) {
      throw new Error("Top pools unavailable.");
    }
    const body: { data?: PoolRow[] } = await response.json();
    if (!Array.isArray(body?.data)) {
      throw new Error("Invalid top pools response.");
    }
    return { base, asOf: now(), source, rows: body.data.slice(0, 20) };
  }

  // Share the provider page per mint across runs, but always match against
  // the current catalog before pinning a new run. Never cache user inputs.
  return async (base: string) => {
    const at = now();
    const cached = cache.get(base);
    if (cached && cached.expires > at) {
      return cached.listing;
    }
    const pending = loading.get(base);
    if (pending) {
      return pending;
    }
    requests = requests.filter((stamp) => stamp > at - 60_000);
    if (
      blockedUntil > at ||
      loading.size >= 3 ||
      requests.length >= Math.min(15, perMinute / 4)
    ) {
      return;
    }
    requests.push(at);
    const promise = load(base).catch(() => null);
    loading.set(base, promise);
    const listing = await promise;
    loading.delete(base);
    if (listing) {
      cache.set(base, { listing, expires: now() + 300_000 });
    } else {
      cache.set(base, { expires: now() + 15_000 });
    }
    const oldest = cache.keys().next().value;
    if (cache.size > 128 && oldest) {
      cache.delete(oldest);
    }
    return listing;
  };
}

const readTopPools = createTopPoolsReader(coinGeckoConfig);

export async function topPoolsResponse(
  params: URLSearchParams,
  snapshot: Discovery | null,
  read = readTopPools
) {
  const selected = params.get("pool") ?? "";
  const run = params.get("run");
  if (!snapshot) {
    return Response.json(
      { error: "Waiting for a Fabriq snapshot." },
      { status: 503 }
    );
  }
  const pair = getMarket(snapshot, selected);
  if (!(pair && addressPattern.test(pair.market.base))) {
    return Response.json(
      { error: "Pool unavailable in Discovery." },
      { status: 404 }
    );
  }
  const session = run === null ? undefined : providerComparison(run, selected);
  if (run !== null && !session) {
    return Response.json({ error: "Run the backtest again." }, { status: 410 });
  }
  if (session?.existing) {
    return Response.json(session.existing);
  }
  const listing = await read(pair.market.base);
  if (!listing) {
    return Response.json(
      { error: "Top pools temporarily unavailable." },
      { status: 503 }
    );
  }
  const ranking = matchListing(snapshot, listing);
  return Response.json(session?.pin(ranking, snapshot) ?? ranking);
}
