import {
  type ComparisonRun,
  type Discovery,
  type Pool,
  type PoolRanking,
  rankPools,
  type Token,
  type TokenTopPools,
} from "@fabriq/ranchlab-contracts";
import type { ReplayWindow } from "./simulation-history";

export type MarketData = { market: Pool; base: Token; quote: Token };

export function getMarket(data: Discovery, address: string) {
  const market = data.pools.find((pool) => pool.address === address);
  const base = data.tokens.find((token) => token.mint === market?.base);
  const quote = data.tokens.find((token) => token.mint === market?.quote);
  if (market && base && quote) {
    return { market, base, quote };
  }
}

type Batch = {
  selected: string;
  provider?: TokenTopPools;
  expires: number;
  window: ReplayWindow;
  peers: Map<string, MarketData>;
  started: Set<string>;
};

// The browser can only request one of the ranked peers for this completed
// replay. Pin the market metadata and UTC window across discovery refreshes.
const batches = new Map<string, Batch>();

function addHistoricalPeers(
  peers: Map<string, MarketData>,
  snapshot: Discovery,
  market: Pool,
  beforeEntry?: PoolRanking
) {
  const selected = getMarket(snapshot, market.address);
  if (beforeEntry && selected) {
    for (const pool of beforeEntry.pools) {
      if (
        pool.address !== market.address &&
        pool.base === market.base &&
        pool.quote === market.quote &&
        !peers.has(pool.address)
      ) {
        peers.set(pool.address, {
          base: selected.base,
          quote: selected.quote,
          market: { ...pool, fees: null, categories: [] },
        });
      }
    }
  }
}

export function registerComparison(
  snapshot: Discovery,
  market: Pool,
  window: ReplayWindow,
  beforeEntry?: PoolRanking
): ComparisonRun {
  const ranking = rankPools(snapshot, market.base);
  const pairPools = rankPools(snapshot, market.base, market.quote).pools;
  const peers = new Map<string, MarketData>();
  // Register both views under one fixed window. Only requested rows load history.
  for (const pool of [...pairPools, ...ranking.pools]) {
    if (pool.address === market.address || peers.has(pool.address)) {
      continue;
    }
    const pair = getMarket(snapshot, pool.address);
    if (pair?.market.base === market.base && pair.market.quote === pool.quote) {
      peers.set(pool.address, pair);
    }
  }
  addHistoricalPeers(peers, snapshot, market, beforeEntry);
  const now = Date.now();
  for (const [key, batch] of batches) {
    if (batch.expires > now && batches.size < 256) {
      break;
    }
    batches.delete(key);
  }
  const run = crypto.randomUUID();
  batches.set(run, {
    selected: market.address,
    window,
    peers,
    started: new Set(),
    expires: now + 300_000,
  });
  return { ...ranking, pairPools, run, beforeEntry };
}

// Attach at most one provider shortlist to this exact replay. A later
// catalog refresh cannot add more addresses or replace pinned markets.
export function providerComparison(run: string, selected: string) {
  const batch = batches.get(run);
  if (batch?.selected !== selected || batch.expires <= Date.now()) {
    return;
  }
  return {
    existing: batch.provider,
    pin(ranking: TokenTopPools, snapshot: Discovery) {
      if (batch.provider) {
        return batch.provider;
      }
      for (const row of ranking.pools) {
        if (row.address === selected || batch.peers.has(row.address)) {
          continue;
        }
        const pair = getMarket(snapshot, row.address);
        if (
          pair?.market.base === ranking.base &&
          pair.market.quote === row.quote
        ) {
          batch.peers.set(row.address, pair);
        }
      }
      batch.provider = ranking;
      return ranking;
    },
  };
}

export function comparisonPeer(params: URLSearchParams) {
  const batch = batches.get(params.get("run") ?? "");
  const address = params.get("pool") ?? "";
  const pair = batch?.peers.get(address);
  if (!(batch && pair) || batch.expires <= Date.now()) {
    return;
  }
  return {
    pair,
    window: batch.window,
    started: batch.started,
  };
}
