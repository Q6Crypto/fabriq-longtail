import type { SimulationResult } from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { useMemo } from "react";
import {
  holdingTone,
  nearHold,
  rangePercent,
  tone,
  usdAmount,
} from "../lib/data";
import { money } from "../lib/pnl-plot";
import { edgeScenario, profileOutcomes } from "../lib/range-outcomes";
import type { Profile, Recommendations } from "../lib/range-recommendations";
import { widthAtAnchor } from "../lib/replay-coverage";
import { matchingPreset } from "../lib/replay-evidence";
import { duration } from "../lib/simulation";
import {
  type SizingProps,
  StressSizing,
  type useLiveStress,
} from "./stress-sizing";
import "./range-outcomes.css";

type Props = { result: SimulationResult; snapshot?: ReplaySnapshot };
export function ReplayRisk({
  result: r,
  liveStress,
  snapshot,
  book,
  fields,
  resize,
  baseSymbol,
  quoteSymbol,
  showSizing = true,
}: Props &
  SizingProps & {
    book?: Recommendations;
    showSizing?: boolean;
    liveStress?: ReturnType<typeof useLiveStress>;
  }) {
  const preset = matchingPreset(r, book);
  const custom = r.range
    ? "Custom range · may reflect hindsight"
    : "Full range";
  const edges = snapshot && edgeScenario(r, snapshot);
  const source = preset
    ? `${preset.source} · ${preset.matchingProfile} based on pre-entry candles`
    : custom;
  const vsHold = r.finalValue - r.holdValue;
  const stress = vsHold - r.fees / 2;
  const marginBps = Math.abs(vsHold / r.capital) * 10_000;
  return (
    <div className="risk-block">
      <div className="risk-grid">
        <div>
          Max drawdown
          <strong>
            {(100 * r.maxDrawdown).toFixed(2)}% · {usdAmount(r.maxDrawdownUsd)}
          </strong>
        </div>
        <div>
          Fees to match holding<strong>{usdAmount(r.breakEvenFees)}</strong>
        </div>
        <div>
          Vs. hold at half fees
          <strong className={holdingTone(stress, r.capital)}>
            {money(stress)}
          </strong>
        </div>
        <div>
          Round-trip costs
          <strong>
            {r.costUsd ? usdAmount(r.costUsd) : "Excluded · $0.00"}
          </strong>
        </div>
      </div>
      <div className="risk-line">
        <span>
          {nearHold(vsHold, r.capital) ? (
            "Near tie with holding"
          ) : (
            <>
              {vsHold > 0 ? "LP beat holding by " : "Holding beat LP by "}
              <b className={tone(vsHold)}>{usdAmount(Math.abs(vsHold))}</b>
            </>
          )}
          {r.costUsd
            ? " after estimated costs"
            : " before swaps, slippage and network fees"}
          .
        </span>
        {edges !== undefined && (
          <span>
            Without fees, at the lower bound{" "}
            <b className={tone(edges.low)}>{money(edges.low)}</b> · upper{" "}
            <b className={tone(edges.high)}>{money(edges.high)}</b> (quote held
            flat).
          </span>
        )}
      </div>
      <div className="risk-note">
        {nearHold(vsHold, r.capital) && (
          <strong className="sim-warning">
            Within 1 bp of holding · {marginBps.toFixed(2)} bps separates the
            two.{" "}
          </strong>
        )}
        {source} · Fees assume sampled depth and uniform movement within each
        minute.
      </div>
      {Boolean(showSizing) &&
        book !== undefined &&
        liveStress !== undefined &&
        snapshot !== undefined &&
        edges !== undefined && (
          <StressSizing
            baseSymbol={baseSymbol}
            book={book}
            control={liveStress}
            fields={fields}
            quoteSymbol={quoteSymbol}
            resize={resize}
            result={r}
            snapshot={snapshot}
          />
        )}
    </div>
  );
}

export function RangeOutcomes({
  book,
  snapshot,
  choose,
  result: r,
}: Props & {
  book: Recommendations;
  snapshot: ReplaySnapshot;
  choose: (name: Profile) => void;
}) {
  const { pool, capital, costUsd } = r;
  const rows = useMemo(
    () => profileOutcomes(snapshot, book, { pool, capital, costUsd }),
    [snapshot, book, pool, capital, costUsd]
  );
  if (!rows.length) {
    return null;
  }
  return (
    <div className="range-outcomes">
      <div className="outcome-heading">
        <h3>Compare ranges</h3>
        <span>
          {book.source} · {book.count} traded candles over{" "}
          {duration(book.windowMinutes)} before entry
        </span>
      </div>
      <div className="outcome-columns">
        <span>Width · requested → effective</span>
        <span>In range</span>
        <span>LP fees</span>
        <span>IL</span>
        <span>Drawdown</span>
        <span>Vs. holding</span>
        <span>Net P&amp;L</span>
      </div>
      {rows.map(({ name, result: row }) => {
        const active =
          r.range?.low === row.range?.low && r.range?.high === row.range?.high;
        const delta = row.finalValue - row.holdValue;
        return (
          <button
            aria-pressed={active}
            className="outcome-columns"
            key={name}
            onClick={() => choose(name)}
            title={`Apply ${name} range`}
            type="button"
          >
            <span>
              <b>{name}</b>
              <small>
                {widthAtAnchor(row.range, book.anchor)} →{" "}
                {widthAtAnchor(row.effectiveRange, book.anchor)}
              </small>
            </span>
            <span data-label="In range">{rangePercent(row.inRange)}</span>
            <span data-label="LP fees">{usdAmount(row.fees)}</span>
            <span className={tone(row.impermanentLoss)} data-label="IL">
              {money(row.impermanentLoss)}
            </span>
            <span data-label="Drawdown">
              {(row.maxDrawdown * 100).toFixed(2)}%
            </span>
            <span
              className={holdingTone(delta, row.capital)}
              data-label="Vs. holding"
            >
              {money(delta)}
              {nearHold(delta, row.capital) && <small>Near tie</small>}
            </span>
            <span className={tone(row.pnl)} data-label="Net P&L">
              {money(row.pnl)}
            </span>
          </button>
        );
      })}
      <p>
        Select a range to apply it. Requested → effective widths use the same
        pre-entry close, before and after {r.model === "bins" ? "bin" : "tick"}{" "}
        rounding. Each row compares the same deposit and costs with holding its
        own starting tokens.
      </p>
    </div>
  );
}
