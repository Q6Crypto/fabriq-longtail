import type {
  ComparisonRun,
  PeerResult,
  PoolChart,
  RankedPool,
  SimulationResult,
} from "@fabriq/ranchlab-contracts";
import { ArrowDown, ArrowUp, ArrowUpDown, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import {
  type ComparisonKey,
  type ComparisonSort,
  comparisonColumns,
  comparisonRows,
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
import { largeFeeShare } from "../lib/fee-capacity";
import type { PeerOutcome } from "../lib/peer-replay";
import { money } from "../lib/pnl-plot";
import { duration, snapshotSummary } from "../lib/simulation";
import { useComparison } from "../lib/use-comparison";
import { Venue } from "./common";
import "./pool-comparison.css";

type SortControls = {
  sort: ComparisonSort;
  sortBy: (key: ComparisonKey) => void;
};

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
  const Arrow = sort.direction === "ascending" ? ArrowUp : ArrowDown;
  const sortDirection = (key: ComparisonKey) =>
    key === sort.key ? sort.direction : undefined;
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
  const ascending = sort.direction === "ascending";
  const action = ascending ? "Sort descending" : "Sort ascending";
  const direction = ascending ? "Asc" : "Desc";
  return (
    <div className="peer-sort">
      <label>
        Sort by
        <select
          onChange={(event) => sortBy(event.target.value as ComparisonKey)}
          value={sort.key}
        >
          {comparisonColumns.map(({ key, label }) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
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
    </div>
  );
}

function PoolName({
  base,
  pool,
  current,
  rank,
}: {
  base: string;
  pool: RankedPool;
  current: boolean;
  rank?: number;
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
          {venue}· {feeRate(pool.feeBps)}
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

function ComparisonHeading({
  asOf,
  result,
  title,
}: {
  asOf: number;
  result: SimulationResult;
  title: string;
}) {
  return (
    <div className="peer-heading">
      <h2 aria-live="polite">{title}</h2>
      <div className="peer-context">
        <small>Selected by 24h volume · {shortUtcTime(asOf)} UTC</small>
        <small title={`${time(result.start)} – ${time(result.end)}`}>
          {usd(result.capital)} replay · {duration(result.minutes)} ending{" "}
          {shortUtcTime(result.end)} UTC
        </small>
      </div>
    </div>
  );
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
  const { result, pools, peers, retry } = useComparison(
    comparison,
    initial,
    latest,
    data.market
  );
  const { sorted, showCurrent } = comparisonRows(pools, sort, result, peers);
  const base = data.baseToken.symbol;
  const name = `${base} / ${data.quoteToken.symbol}`;
  const title =
    sorted.length > 1
      ? `Top ${sorted.length} ${name} pools`
      : `${name} pool comparison`;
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
          <PoolName base={base} current={current} pool={pool} rank={rank} />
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
      <ComparisonHeading asOf={comparison.asOf} result={result} title={title} />
      {sorted.length > 1 && <MobileSort sort={sort} sortBy={sortBy} />}
      {(sorted.length > 0 || showCurrent === true) && (
        <table aria-label={title}>
          <SortHeaders sort={sort} sortBy={sortBy} />
          <tbody>{sorted.map((pool, index) => row(pool, index + 1))}</tbody>
          {showCurrent === true && (
            <tfoot>
              {row({ ...data.market, quoteSymbol: data.quoteToken.symbol })}
            </tfoot>
          )}
        </table>
      )}
      {!sorted.some((pool) => pool.address !== result.pool) && (
        <p className="peer-empty">
          No other {name} pools available for this replay.
        </p>
      )}
    </section>
  );
}
