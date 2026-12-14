import type {
  ComparisonRun,
  PeerResult,
  PoolChart,
  RankedPool,
  SimulationResult,
  TokenTopPools,
} from "@fabriq/longtail-contracts";
import { ArrowDown, ArrowUp, ArrowUpDown, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import {
  type ComparisonKey,
  type ComparisonSort,
  canGroupShares,
  comparisonColumns,
  initialSort,
  nextSort,
  sortPools,
  vsHolding,
} from "../lib/comparison-sort";
import {
  dex,
  feeRate,
  holdingTone,
  pct,
  poolSpacing,
  rangePercent,
  short,
  shortUtcTime,
  time,
  tone,
  usd,
} from "../lib/data";
import { feeShareWarningPercent, largeFeeShare } from "../lib/fee-capacity";
import type { PeerOutcome } from "../lib/peer-replay";
import { money } from "../lib/pnl-plot";
import { duration, snapshotSummary } from "../lib/simulation";
import { useComparison, useTokenTopPools } from "../lib/use-comparison";
import { Venue } from "./common";
import "./pool-comparison.css";

type SortControls = {
  sort: ComparisonSort | undefined;
  sortBy: (key: ComparisonKey) => void;
};

type Scope = "pair" | "before" | "all" | "provider";
const empty: RankedPool[] = [];
const drawdownHint =
  "Largest drop in position value from a previous peak during the replay. Lower is better.";

type Props = SortControls & {
  data: PoolChart;
  result: SimulationResult;
  initial: SimulationResult;
  comparison: ComparisonRun;
  hidden: boolean;
};

function SortHeaders({ sort, sortBy }: SortControls) {
  const Arrow = sort?.direction === "ascending" ? ArrowUp : ArrowDown;
  const sortDirection = (key: ComparisonKey) =>
    key === sort?.key ? sort.direction : undefined;
  return (
    <thead>
      <tr>
        {comparisonColumns.map(({ key, label }) => {
          const direction = sortDirection(key);
          return (
            <th aria-sort={direction} data-column={key} key={key} scope="col">
              <button
                onClick={() => sortBy(key)}
                title={
                  key === "maxDrawdown" ? drawdownHint : `Sort by ${label}`
                }
                type="button"
              >
                {key === "impermanentLoss" ? (
                  <abbr title={label}>IL</abbr>
                ) : (
                  label
                )}
                {direction ? (
                  <Arrow aria-hidden size={12} />
                ) : (
                  <ArrowUpDown aria-hidden size={12} />
                )}
              </button>
            </th>
          );
        })}
      </tr>
    </thead>
  );
}

function MobileSort({ sort, sortBy }: SortControls) {
  const ascending = sort?.direction === "ascending";
  const action = ascending ? "Sort descending" : "Sort ascending";
  const direction = ascending ? "Asc" : "Desc";
  return (
    <div className="peer-sort">
      <label>
        Sort by
        <select
          onChange={(event) => sortBy(event.target.value as ComparisonKey)}
          value={sort?.key ?? "rank"}
        >
          {!sort && <option value="rank">Provider rank</option>}
          {comparisonColumns.map(({ key, label }) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {sort !== undefined && (
        <button
          aria-label={action}
          className="outline"
          onClick={() => sortBy(sort.key)}
          title={action}
          type="button"
        >
          {ascending ? (
            <ArrowUp aria-hidden size={14} />
          ) : (
            <ArrowDown aria-hidden size={14} />
          )}
          {direction}
        </button>
      )}
    </div>
  );
}

function PoolName({
  base,
  pool,
  current,
  rank,
  historical,
}: {
  base: string;
  pool: RankedPool;
  current: boolean;
  rank?: number;
  historical: boolean;
}) {
  const pair = `${base} / ${pool.quoteSymbol}`;
  const venue = dex(pool.dex);
  const spacing = poolSpacing(pool);
  return (
    <div className="peer-identity">
      <span className="peer-rank">{rank ?? "—"}</span>
      <Venue name={pool.dex} />
      <div>
        <div className="peer-pair">
          {current || pool.archived ? (
            <strong>{pair}</strong>
          ) : (
            <Link
              aria-label={`View ${pair} on ${venue} · ${pool.address}`}
              href={`/pool/${pool.address}`}
              prefetch={false}
            >
              {pair} <ArrowUpRight aria-hidden size={13} />
            </Link>
          )}
          {Boolean(current) && <span className="peer-badge">Current</span>}
          {pool.archived === true && (
            <span className="peer-archived" title="Outside today’s Discovery">
              Archived
            </span>
          )}
          <small title={pool.address}>{short(pool.address)}</small>
        </div>
        <small>
          {venue}
          {!historical && ` · ${feeRate(pool.feeBps)}`}
          {spacing !== null && (
            <span className="peer-step">
              {" "}
              · {spacing.label} {spacing.value}
            </span>
          )}
        </small>
      </div>
    </div>
  );
}

function FeeNote({ outcome }: { outcome: PeerResult }) {
  const { coverage, helius } = outcome;
  const feeShare = largeFeeShare(outcome);
  const { label, depth } = snapshotSummary(helius);
  const detail = depth ?? `Historical accounts ${helius.status}`;
  return (
    <>
      <small
        aria-description={`Helius · ${detail}`}
        className={
          helius.samples < helius.requested || !depth ? "sim-warning" : ""
        }
        title={`Helius · ${label} · ${detail}`}
      >
        {label}
      </small>
      {depth !== null && helius.depthSamples < helius.samples && (
        <small className="sim-warning">{depth}</small>
      )}
      {coverage.missingFeesUsd > 0 && (
        <small className="sim-warning">Partial fees</small>
      )}
      {coverage.tvlFeeShare > 0 && (
        <small className="sim-warning">TVL estimate</small>
      )}
      {feeShare !== undefined && (
        <small
          className="sim-warning"
          title="Your share of the pool’s recorded LP fees over this replay"
        >
          {feeShare} of fees
        </small>
      )}
    </>
  );
}

const unavailableReasons: Record<Extract<PeerOutcome, string>, string> = {
  retryable: "Temporarily unavailable",
  expired: "Comparison expired · Refresh simulation",
  insufficient: "Insufficient history",
  "range-required": "Requires a price range",
  "missing-bin-step": "Missing bin step",
};

function PoolReturns({
  capital,
  outcome,
  retry,
}: {
  capital: number;
  outcome?: PeerOutcome;
  retry: () => void;
}) {
  if (!outcome || typeof outcome === "string") {
    const unavailable = outcome
      ? unavailableReasons[outcome]
      : "Replay unavailable";
    const status = outcome === undefined ? "Simulating…" : unavailable;
    return (
      <>
        <td className="peer-skip" />
        <td className="peer-status" colSpan={5}>
          {status}
          {outcome === "retryable" && (
            <button onClick={retry} type="button">
              Retry pool
            </button>
          )}
        </td>
      </>
    );
  }
  const vsHold = vsHolding(capital, outcome);
  return (
    <>
      <td data-label="LP fees">
        <span className={tone(outcome.fees)}>{money(outcome.fees)}</span>
        <FeeNote outcome={outcome} />
      </td>
      <td className={tone(outcome.impermanentLoss)} data-label="IL">
        {money(outcome.impermanentLoss)}
      </td>
      <td className="peer-range" data-label="In range">
        {outcome.effectiveRange ? rangePercent(outcome.inRange) : "Full range"}
      </td>
      <td
        className="peer-drawdown"
        data-label="Max drawdown"
        title={drawdownHint}
      >
        {Number.isFinite(outcome.maxDrawdown)
          ? `${(100 * outcome.maxDrawdown).toFixed(2)}%`
          : "—"}
      </td>
      <td
        className={`peer-hold ${holdingTone(vsHold, capital)}`}
        data-label="Vs. holding"
      >
        {money(vsHold)}
      </td>
      <td className={`peer-net ${tone(outcome.pnl)}`} data-label="Net P&L">
        <strong>{money(outcome.pnl)}</strong>
        <small>{pct((outcome.pnl / capital) * 100)}</small>
      </td>
    </>
  );
}

function ProviderDetails({
  ranking,
  restore,
  ranked,
}: {
  ranking: TokenTopPools;
  restore?: () => void;
  ranked: boolean;
}) {
  const { source, listed, pools } = ranking;
  const coinGecko = source === "CoinGecko";
  return (
    <small className="peer-source">
      <a
        href={
          coinGecko
            ? "https://www.coingecko.com/en/api"
            : "https://www.geckoterminal.com/"
        }
        rel="noopener noreferrer"
        target="_blank"
      >
        Powered by {source}
        {coinGecko ? " API" : ""} <ArrowUpRight aria-hidden size={12} />
      </a>{" "}
      · Showing {pools.length} of {listed} pools matched by address and mints.{" "}
      Rank, volume and liquidity are current. Fees and P&amp;L use the replay
      window.
      {!ranked && " Current row from Fabriq."}
      {restore !== undefined && (
        <button onClick={restore} type="button">
          Restore rank
        </button>
      )}
    </small>
  );
}

function ProviderStatus({
  provider,
}: {
  provider: ReturnType<typeof useTokenTopPools>;
}) {
  if (provider.error === "expired") {
    return (
      <output className="peer-empty">
        Comparison expired. Run the backtest again to load CoinGecko pools.
      </output>
    );
  }
  if (provider.error) {
    return (
      <output className="peer-empty">
        CoinGecko pools are temporarily unavailable.{" "}
        <button onClick={provider.load} type="button">
          Retry
        </button>
      </output>
    );
  }
  return (
    <output className="peer-empty">Matching CoinGecko pools to Fabriq…</output>
  );
}

function ComparisonScopes({
  comparison,
  scope,
  choose,
}: {
  comparison: ComparisonRun;
  scope: Scope;
  choose: (value: Scope) => void;
}) {
  const { pairPools, beforeEntry, pools } = comparison;
  if (!(pairPools || beforeEntry)) {
    return null;
  }
  const options: { id: Scope; label: string; count?: number }[] = [];
  if (pairPools) {
    options.push({ id: "pair", label: "Same pair", count: pairPools.length });
  }
  if (beforeEntry) {
    options.push({
      id: "before",
      label: "Before entry",
      count: beforeEntry.pools.length,
    });
  }
  options.push(
    { id: "all", label: "All quotes", count: pools.length },
    { id: "provider", label: "CoinGecko" }
  );
  return (
    <fieldset
      aria-label="Comparison scope"
      className="peer-scope"
      data-count={options.length}
    >
      {options.map(({ id, label, count }) => (
        <button
          aria-pressed={scope === id}
          key={id}
          onClick={() => choose(id)}
          type="button"
        >
          {label}
          {count !== undefined && <span>{count}</span>}
        </button>
      ))}
    </fieldset>
  );
}

function RankingTime({
  comparison,
  scope,
  provider,
}: {
  comparison: ComparisonRun;
  scope: Scope;
  provider?: TokenTopPools;
}) {
  if (scope === "before" && comparison.beforeEntry) {
    const { asOf } = comparison.beforeEntry;
    return (
      <small title={`${time(asOf - 86_400_000)} – ${time(asOf)}`}>
        Ranked by USD swap volume · 24 full hours ending {shortUtcTime(asOf)}{" "}
        UTC
      </small>
    );
  }
  if (scope === "provider") {
    return (
      <small>
        Ranked by liquidity and 24h volume
        {provider ? ` · ${shortUtcTime(provider.asOf)} UTC` : ""}
      </small>
    );
  }
  return (
    <small>Selected by 24h volume · {shortUtcTime(comparison.asOf)} UTC</small>
  );
}

function ComparisonHeading({
  comparison,
  result,
  title,
  scope,
  provider,
  restore,
  ranked,
  choose,
  mixedQuotes,
}: {
  comparison: ComparisonRun;
  result: SimulationResult;
  title: string;
  scope: Scope;
  provider?: TokenTopPools;
  restore?: () => void;
  ranked: boolean;
  choose: (value: Scope) => void;
  mixedQuotes: boolean;
}) {
  const historical = scope === "before";
  return (
    <div className="peer-heading">
      <div className="peer-title">
        <h2 aria-live="polite">{title}</h2>
        <ComparisonScopes
          choose={choose}
          comparison={comparison}
          scope={scope}
        />
      </div>
      <div className="peer-context">
        <RankingTime
          comparison={comparison}
          provider={provider}
          scope={scope}
        />
        <small title={`${time(result.start)} – ${time(result.end)}`}>
          {usd(result.capital)} replay · {duration(result.minutes)}{" "}
          {historical
            ? `from ${shortUtcTime(result.start)}`
            : `ending ${shortUtcTime(result.end)}`}{" "}
          UTC
          {(result.costUsd ?? 0) > 0 && ` · ${usd(result.costUsd)} costs`}
        </small>
      </div>
      {provider !== undefined && (
        <ProviderDetails ranked={ranked} ranking={provider} restore={restore} />
      )}
      {historical ? (
        <small className="peer-history-note">
          Uses retained pool records, including pools outside today’s Discovery.
          Missing records can still bias results. Liquidity shows the last USD
          reserves recorded during those 24 hours. Dashes mark unavailable
          values.
        </small>
      ) : (
        <small>
          Rankings use today’s pools and activity. Pools that closed or were
          delisted after entry may be missing (survivorship bias).
        </small>
      )}
      {Boolean(mixedQuotes) && (
        <small className="sim-warning">
          Different quote tokens change your exposure and the holding benchmark.
        </small>
      )}
    </div>
  );
}

function useRankingSort(scope: Scope, controls: SortControls) {
  const [providerSort, setProviderSort] = useState<ComparisonSort>();
  const [historicalSort, setHistoricalSort] = useState(initialSort);
  if (scope === "provider") {
    return {
      sortControls: {
        sort: providerSort,
        sortBy: (key: ComparisonKey) =>
          setProviderSort((current) => nextSort(current, key)),
      },
      restore: providerSort ? () => setProviderSort(undefined) : undefined,
    };
  }
  if (scope === "before") {
    return {
      sortControls: {
        sort: historicalSort,
        sortBy: (key: ComparisonKey) =>
          setHistoricalSort((current) => nextSort(current, key)),
      },
    };
  }
  return { sortControls: controls };
}

function useScope(
  comparison: ComparisonRun,
  data: PoolChart,
  controls: SortControls
) {
  const [scope, select] = useState<Scope>(
    comparison.pairPools ? "pair" : "all"
  );
  const ordering = useRankingSort(scope, controls);
  const provider = useTokenTopPools(
    comparison.run,
    data.market.address,
    data.market.base
  );
  const listing = scope === "provider" ? provider.data : undefined;
  const historical = scope === "before";
  const extra = historical ? comparison.beforeEntry?.pools : undefined;
  // Both additional views share one queue and decoded histories. An empty
  // list while a source loads also stops enqueuing the prior scope's peers.
  const providerPools =
    scope === "provider" ? (listing?.pools ?? empty) : extra;
  const pairOnly = scope === "pair";
  const pools =
    providerPools ??
    (pairOnly && comparison.pairPools
      ? comparison.pairPools
      : comparison.pools);
  function choose(next: Scope) {
    select(next);
    if (next === "provider") {
      provider.load();
    }
  }
  const base = data.baseToken.symbol;
  const name =
    pairOnly || historical ? `${base} / ${data.quoteToken.symbol}` : base;
  const count = pools.length;
  const title =
    count > 1 ? `Top ${count} ${name} pools` : `${name} pool comparison`;
  return {
    ...ordering,
    scope,
    historical,
    choose,
    provider,
    listing,
    pools,
    name,
    title: listing ? `${base} pools on ${listing.source}` : title,
    visibility: { pairOnly, provider: providerPools },
  };
}

function emptyMessage(scope: Scope, name: string) {
  if (scope === "provider") {
    return "No other listed pools matched this base token in Discovery.";
  }
  if (scope === "before") {
    return `No other ${name} pools were recorded in this 24-hour window.`;
  }
  return `No other ${name} pools in Discovery.`;
}

export function PoolComparison({
  data,
  result: latest,
  initial,
  comparison,
  hidden,
  sort,
  sortBy,
}: Props) {
  const view = useScope(comparison, data, { sort, sortBy });
  const [groupLargeShares, setGroupLargeShares] = useState(true);
  const { pools, title, sortControls, listing } = view;
  const { result, peers, retry } = useComparison(
    comparison,
    initial,
    latest,
    view.visibility
  );
  const sorted = sortControls.sort
    ? sortPools(
        pools,
        { ...sortControls.sort, groupLargeShares },
        result,
        peers
      )
    : pools;
  const base = data.baseToken.symbol;
  const ranked = pools.some((pool) => pool.address === result.pool);
  const highShare =
    largeFeeShare(result) !== undefined ||
    pools.some((pool) => largeFeeShare(peers.get(pool.address)));
  const ranks = new Map(
    listing?.pools.map((pool) => [pool.address, pool.providerRank])
  );
  function row(pool: RankedPool, rank?: number) {
    const current = pool.address === result.pool;
    const outcome = current ? result : peers.get(pool.address);
    return (
      <tr
        data-archived={pool.archived}
        data-current={current}
        key={pool.address}
      >
        <th scope="row">
          <PoolName
            base={base}
            current={current}
            historical={view.historical}
            pool={pool}
            rank={rank}
          />
        </th>
        <td data-label="24h volume">{usd(pool.volume, true)}</td>
        <td className="peer-tvl" data-label="Liquidity">
          {pool.quoteOnlyUsd !== undefined ? (
            <span
              className="reserve-alert"
              title="Quote reserves are under 1% of the reported pool value."
            >
              Imbalanced
            </span>
          ) : (
            usd(pool.tvl, true)
          )}
        </td>
        <PoolReturns
          capital={result.capital}
          outcome={outcome}
          retry={() => retry(pool.address)}
        />
      </tr>
    );
  }
  return (
    <section
      aria-label="Pool comparison"
      className="pool-comparison"
      hidden={hidden}
    >
      <ComparisonHeading
        choose={view.choose}
        comparison={comparison}
        mixedQuotes={pools.some((pool) => pool.quote !== data.market.quote)}
        provider={listing}
        ranked={ranked}
        restore={view.restore}
        result={result}
        scope={view.scope}
        title={title}
      />
      {view.scope === "provider" && !listing ? (
        <ProviderStatus provider={view.provider} />
      ) : (
        <>
          {Boolean(highShare) && (
            <small className="peer-capacity sim-warning">
              Highlighted shares reach at least {feeShareWarningPercent}% of the
              pool’s recorded LP fees during the replay. The estimate assumes
              your deposit leaves trading volume unchanged.
              {canGroupShares(sortControls.sort?.key) && (
                <label>
                  <input
                    checked={groupLargeShares}
                    onChange={(event) =>
                      setGroupLargeShares(event.target.checked)
                    }
                    type="checkbox"
                  />
                  Group highlighted estimates last
                </label>
              )}
            </small>
          )}
          {pools.length > 1 && <MobileSort {...sortControls} />}
          <table aria-label={title}>
            <SortHeaders {...sortControls} />
            <tbody>
              {sorted.map((pool, index) =>
                row(pool, ranks.get(pool.address) ?? index + 1)
              )}
            </tbody>
            {!ranked && (
              <tfoot>
                {row({
                  ...data.market,
                  quoteSymbol: data.quoteToken.symbol,
                  ...(view.historical
                    ? { volume: null, tvl: null, feeBps: null }
                    : {}),
                })}
              </tfoot>
            )}
          </table>
          {!pools.some((pool) => pool.address !== result.pool) && (
            <p className="peer-empty">{emptyMessage(view.scope, view.name)}</p>
          )}
        </>
      )}
    </section>
  );
}
