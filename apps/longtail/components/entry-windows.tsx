import type { SimulationResult } from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { useMemo } from "react";
import {
  nearHold,
  rangePercent,
  shortUtcTime,
  time,
  tone,
  usdAmount,
} from "../lib/data";
import { money } from "../lib/pnl-plot";
import { duration } from "../lib/simulation";
import { type Subperiod, subperiods } from "../lib/subperiods";
import "./entry-windows.css";

function comparison(row: Subperiod) {
  const delta = row.finalValue - row.holdValue;
  if (row.coverage.missingFeesUsd > 0) {
    return "Partial fees";
  }
  if (nearHold(delta, row.capital)) {
    return "Near tie";
  }
  return delta > 0 ? "Ahead" : "Behind";
}

type Symbols = { baseSymbol?: string; quoteSymbol?: string };

function singleAsset({ entry }: Subperiod, symbols: Symbols) {
  if (entry.base > 0 && entry.quote === 0) {
    return symbols.baseSymbol?.trim() || "Base token";
  }
  if (entry.quote > 0 && entry.base === 0) {
    return symbols.quoteSymbol?.trim() || "Quote token";
  }
}

function EntryCard({ row, symbols }: { row: Subperiod; symbols: Symbols }) {
  const status = comparison(row);
  const asset = singleAsset(row, symbols);
  const delta = row.finalValue - row.holdValue;
  const color = status === "Ahead" || status === "Behind" ? tone(delta) : "";
  return (
    <li>
      <div className="entry-window-top">
        <time
          dateTime={new Date(row.start).toISOString()}
          title={`${time(row.start)} – ${time(row.end)}`}
        >
          {shortUtcTime(row.start)} UTC
        </time>
        <span className={color}>{status}</span>
      </div>
      <dl>
        <div>
          <dt>Net P&amp;L</dt>
          <dd className={tone(row.pnl)}>{money(row.pnl)}</dd>
        </div>
        <div>
          <dt>Vs. holding</dt>
          <dd className={color}>{money(delta)}</dd>
        </div>
        <div>
          <dt>LP fees</dt>
          <dd>{money(row.fees)}</dd>
        </div>
        <div>
          <dt>In range</dt>
          <dd>
            {row.effectiveRange ? rangePercent(row.inRange) : "Full range"}
          </dd>
        </div>
      </dl>
      {asset !== undefined && (
        <span className="entry-one-sided">{asset} only at entry</span>
      )}
    </li>
  );
}

export function WindowVerdict({ rows }: { rows: Subperiod[] }) {
  const states = rows.map(comparison);
  const wins = states.filter((status) => status === "Ahead").length;
  const close = states.filter((status) => status === "Near tie").length;
  const count = states.filter((status) => status !== "Partial fees").length;
  if (!count) {
    return <span className="sim-warning">Fee gaps in every window</span>;
  }
  return (
    <span>
      LP beat holding by &gt;1 bp in{" "}
      <strong>
        {wins} of {count}
      </strong>{" "}
      {count < rows.length && "complete "}
      {count === 1 ? "window" : "windows"}
      {close > 0 && ` · ${close} near ${close === 1 ? "tie" : "ties"}`}
    </span>
  );
}

export function EntryWindows({
  result,
  snapshot,
  ...symbols
}: Symbols & {
  result: SimulationResult;
  snapshot?: ReplaySnapshot;
}) {
  const rows = useMemo(() => subperiods(snapshot, result), [snapshot, result]);
  if (!rows.length) {
    return null;
  }
  const skipped = result.minutes - rows.length * rows[0].minutes;
  const fallback = rows.some((row) => row.coverage.tvlFeeShare > 0);
  const beforeCosts = rows.filter(
    (r) => r.finalValue + (r.costUsd ?? 0) - r.holdValue > r.capital / 10_000
  ).length;
  return (
    <section aria-label="Entry timing" className="entry-windows">
      <div className="entry-windows-heading">
        <h3>Did entry time matter?</h3>
        <WindowVerdict rows={rows} />
      </div>
      <p>
        Four consecutive positions use{" "}
        {result.range ? "the same native price range" : "full-range liquidity"}.{" "}
        Each runs for {duration(rows[0].minutes)} with{" "}
        {usdAmount(result.capital)} and {usdAmount(result.costUsd ?? 0)} in
        round-trip costs.
        {Boolean(result.costUsd) &&
          rows.every((r) => r.coverage.missingFeesUsd === 0) && (
            <>
              {" "}
              Before those costs, LP beat holding by more than 1 bp in{" "}
              {beforeCosts} of {rows.length} windows.
            </>
          )}
      </p>
      <ol>
        {rows.map((row) => (
          <EntryCard key={row.start} row={row} symbols={symbols} />
        ))}
      </ol>
      <p>
        Each window compares LP with holding its opening tokens. Differences
        within 1 bp of the deposit count as near ties.
        {fallback === true && " Some fees use estimated depth from pool TVL."}
        {skipped > 0 &&
          ` We skip the final ${duration(skipped)} to keep windows equal.`}
      </p>
    </section>
  );
}
