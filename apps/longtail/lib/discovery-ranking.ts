import type { Pool, TokenTopPools } from "@fabriq/longtail-contracts";
import { api } from "./data";

type Send = (url: string, init: RequestInit) => Promise<Response>;
type Observation = TokenTopPools["pools"][number];
export type DiscoveryChoice = { pool: Pool; stats?: Observation };

// A listing is only a snapshot of the provider's first page. Keep its
// original ranks, including gaps caused by local filters or absent pools.
export function rankedChoices(pools: Pool[], ranking?: TokenTopPools | null) {
  const matches: { pool: Pool; stats: Observation }[] = [];
  const seen = new Set<string>();
  for (const stats of ranking?.pools ?? []) {
    const pool = pools.find((p) => p.address === stats.address);
    if (
      pool &&
      pool.base === ranking?.base &&
      pool.base === stats.base &&
      pool.quote === stats.quote &&
      !seen.has(pool.address)
    ) {
      matches.push({ pool, stats });
      seen.add(pool.address);
    }
  }
  return matches.sort((a, b) => a.stats.providerRank - b.stats.providerRank);
}

const validValue = (v: number | null) =>
  v === null || (Number.isFinite(v) && v >= 0);

export async function discoveryRanking(
  pool: string,
  base: string,
  signal: AbortSignal,
  send: Send = fetch
) {
  const query = new URLSearchParams({ pool });
  const response = await send(`${api}/v1/top-pools?${query}`, {
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
  });
  if (!response.ok) {
    return null;
  }
  const data: TokenTopPools = await response.json();
  if (
    data?.base !== base ||
    (data.source !== "CoinGecko" && data.source !== "GeckoTerminal") ||
    !Number.isSafeInteger(data.asOf) ||
    !Number.isFinite(new Date(data.asOf).valueOf()) ||
    !Number.isInteger(data.listed) ||
    data.listed < 0 ||
    !Array.isArray(data.pools) ||
    data.pools.length > 10 ||
    data.pools.some(
      (p) =>
        !(
          Number.isInteger(p.providerRank) &&
          p.providerRank >= 1 &&
          p.providerRank <= data.listed &&
          validValue(p.volume) &&
          validValue(p.tvl)
        )
    )
  ) {
    return null;
  }
  return data;
}
