import type {
  ComparisonRun,
  PeerResult,
  RankedPool,
  SimulationResult,
} from "@fabriq/longtail-contracts";
import { dex } from "./data";
import type { PeerOutcome } from "./peer-replay";
import { noActiveLiquidity } from "./simulation";

export const comparisonColumns = [
  { key: "pool", label: "Pool" },
  { key: "volume", label: "24h volume" },
  { key: "tvl", label: "Liquidity" },
  { key: "fees", label: "LP fees" },
  { key: "impermanentLoss", label: "Impermanent loss" },
  { key: "inRange", label: "In range" },
  { key: "maxDrawdown", label: "Max drawdown" },
  { key: "vsHold", label: "Vs. holding" },
  { key: "pnl", label: "Net P&L" },
] as const;
export type ComparisonKey = (typeof comparisonColumns)[number]["key"];
export type ComparisonSort = {
  key: ComparisonKey;
  direction: "ascending" | "descending";
};
export const initialSort: ComparisonSort = {
  key: "volume",
  direction: "descending",
};

export function nextSort(
  current: ComparisonSort | undefined,
  key: ComparisonKey
): ComparisonSort {
  const ascending =
    key === current?.key
      ? current.direction === "descending"
      : key === "pool" || key === "maxDrawdown";
  return { key, direction: ascending ? "ascending" : "descending" };
}

export function vsHolding(capital: number, outcome: PeerResult) {
  return capital + outcome.pnl - outcome.holdValue;
}

const names = new Intl.Collator("en", { sensitivity: "base", numeric: true });
function comparePool(a: RankedPool, b: RankedPool) {
  // All the pools share the base token. The quote and venue distinguish them.
  return (
    names.compare(a.quoteSymbol, b.quoteSymbol) ||
    names.compare(dex(a.dex), dex(b.dex))
  );
}

function metric(
  key: Exclude<ComparisonKey, "pool">,
  pool: RankedPool,
  outcome: PeerOutcome | undefined,
  capital: number
) {
  if (key === "volume" || key === "tvl") {
    return pool[key];
  }
  if (!outcome || typeof outcome === "string") {
    return null;
  }
  if (key === "vsHold") {
    return vsHolding(capital, outcome);
  }
  if (key === "inRange" && !outcome.effectiveRange) {
    return 1;
  }
  if (key === "maxDrawdown" && !Number.isFinite(outcome.maxDrawdown)) {
    return null;
  }
  return outcome[key];
}

export function sortPools(
  pools: readonly RankedPool[],
  { key, direction }: ComparisonSort,
  result: Pick<SimulationResult, "pool" | "capital"> & PeerResult,
  peers: ReadonlyMap<string, PeerOutcome>
): RankedPool[] {
  const sign = direction === "ascending" ? 1 : -1;
  if (key === "pool") {
    return [...pools].sort((a, b) => sign * comparePool(a, b));
  }
  const outcome = (pool: RankedPool) =>
    pool.address === result.pool ? result : peers.get(pool.address);
  // Always put pending or unavailable results last. Stable ties retain the
  // original volume ranking, including when only some peers have finished.
  return [...pools].sort((a, b) => {
    const lhs = outcome(a);
    const rhs = outcome(b);
    const left = metric(key, a, lhs, result.capital);
    const right = metric(key, b, rhs, result.capital);
    if (left === null || right === null) {
      return Number(left === null) - Number(right === null);
    }
    return sign * (left - right);
  });
}

// Older responses can contain only the all-quote ranking. Match both
// token mints before requesting any peer history, even for a pair ranking.
export function samePairPools(
  comparison: ComparisonRun,
  base: string,
  quote: string
) {
  return (comparison.pairPools ?? comparison.pools).filter(
    (pool) => pool.base === base && pool.quote === quote
  );
}

export function comparisonRows(
  pools: readonly RankedPool[],
  sort: ComparisonSort,
  result: Pick<SimulationResult, "pool" | "capital"> & PeerResult,
  peers: ReadonlyMap<string, PeerOutcome>
) {
  const candidates = pools.filter(({ address }) => {
    const outcome = address === result.pool ? result : peers.get(address);
    // Pending, unavailable and price-only observations do not prove zero depth.
    return (
      !outcome ||
      typeof outcome === "string" ||
      !noActiveLiquidity(outcome.helius)
    );
  });
  return {
    sorted: sortPools(candidates, sort, result, peers),
    showCurrent: !(
      noActiveLiquidity(result.helius) ||
      pools.some((p) => p.address === result.pool)
    ),
  };
}
