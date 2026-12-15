import {
  addressPattern,
  type Discovery,
  type PoolRanking,
  type RankedPool,
} from "@fabriq/ranchlab-contracts";
import { hasClickhouse, query } from "./clickhouse";
import type { MarketData } from "./comparisons";
import { DEXES } from "./discovery";
import { poolLiquidity } from "./liquidity";
import type { ReplayWindow } from "./simulation-history";

// Deliberately no eligibility, category, current volume or TVL predicate.
// The market registry supplies pair identities and immutable spacing only.
// max(liquidity) orders the tuple by its leading slot/order key.
const priorSql = `
WITH shortlist AS (
  SELECT pool_id AS address, dex_id AS dex, bin_step AS binStep, is_inversed AS inverted,
         prior.volume AS volume
  FROM ranchlab_pools
  INNER JOIN (
    SELECT pool_id, sum(volume_x_for_y_usd + volume_y_for_x_usd) AS volume
    FROM ranchlab_fees_1h
    WHERE bucket>=toDateTime({cut:UInt32},'UTC') - INTERVAL 24 HOUR AND bucket<toDateTime({cut:UInt32},'UTC')
      AND pool_id IN (SELECT pool_id FROM ranchlab_pools WHERE base_token_id={base:String} AND quote_token_id={quote:String})
    GROUP BY pool_id HAVING volume>0
  ) AS prior USING (pool_id)
  WHERE base_token_id={base:String} AND quote_token_id={quote:String}
  ORDER BY volume DESC, address
  LIMIT 10
)
SELECT address,dex,binStep,volume, balances.4 + balances.5 AS tvl,
       if(inverted, balances.4, balances.5) AS quoteReserve
FROM shortlist
LEFT JOIN (
  SELECT pool_id AS id, max(liquidity) AS balances
  FROM ranchlab_candles
  WHERE resolution_seconds=3600
    AND bucket_start>=toDateTime({cut:UInt32},'UTC') - INTERVAL 24 HOUR
    AND bucket_start<toDateTime({cut:UInt32},'UTC')
    AND pool_id IN (SELECT address FROM shortlist)
  GROUP BY pool_id
) AS historical ON historical.id=shortlist.address
ORDER BY volume DESC,address`;

type PriorRow = {
  address: string;
  dex: number;
  binStep: number | null;
  volume: number;
  tvl: number | null;
  quoteReserve?: number | null;
};
const hourMs = 3_600_000;
export function rankingTime({ endMs, minutes }: ReplayWindow) {
  return Math.floor((endMs - minutes * 60_000) / hourMs) * hourMs;
}

export function priorRanking(
  rows: PriorRow[],
  asOf: number,
  snapshot: Discovery,
  { base, quote }: MarketData
): PoolRanking {
  const live = new Set(snapshot.pools.map((p) => p.address));
  const selected = new Map<string, RankedPool>();
  for (const { address, dex, volume, tvl, binStep, quoteReserve } of rows) {
    if (
      !(
        addressPattern.test(address) &&
        DEXES[dex] &&
        Number.isFinite(volume)
      ) ||
      volume <= 0 ||
      selected.has(address)
    ) {
      continue;
    }
    selected.set(address, {
      address,
      base: base.mint,
      quote: quote.mint,
      quoteSymbol: quote.symbol,
      dex: DEXES[dex],
      volume,
      ...poolLiquidity(tvl && tvl > 0 ? tvl : null, quoteReserve),
      binStep: binStep ?? undefined,
      feeBps: null,
      archived: !live.has(address),
    });
    if (selected.size === 10) {
      break;
    }
  }
  return { asOf, pools: [...selected.values()] };
}

// Collapse repeats within an hour and keep the optional query off the
// critical path when the index is unavailable. Never label current rows
// as a historical ranking.
type Entry = { expires: number; value: Promise<PriorRow[]> };
const recent = new Map<string, Entry>();
function readPair({ market }: MarketData, asOf: number) {
  const { base, quote } = market;
  const key = `${base}/${quote}/${asOf}`;
  const now = Date.now();
  const hit = recent.get(key);
  if (hit && hit.expires > now) {
    return hit.value;
  }
  for (const [name, entry] of recent) {
    if (entry.expires > now && recent.size < 128) {
      break;
    }
    recent.delete(name);
  }
  const value = query<PriorRow>(
    priorSql,
    { base, quote, cut: String(asOf / 1000) },
    1600
  );
  recent.set(key, { expires: now + 300_000, value });
  // A timeout should not take this view offline for the whole cache TTL.
  value.catch(() => {
    if (recent.get(key)?.value === value) {
      recent.delete(key);
    }
  });
  return value;
}

export async function preEntryRanking(
  snapshot: Discovery,
  pair: MarketData,
  window: ReplayWindow
) {
  if (!hasClickhouse()) {
    return;
  }
  try {
    const asOf = rankingTime(window);
    const rows = await readPair(pair, asOf);
    const ranking = priorRanking(rows, asOf, snapshot, pair);
    return ranking.pools.length ? ranking : undefined;
  } catch {
    return;
  }
}
