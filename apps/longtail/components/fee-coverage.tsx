import type { FeeCases } from "../app/example/fee-coverage";
import { holdingTone, rangePercent, tone, usdAmount } from "../lib/data";
import { money } from "../lib/pnl-plot";
import type { Profile } from "../lib/range-recommendations";
import { ModelCheck, WindowSummary } from "./model-check";
import {
  PeakWarning,
  RollingAssumptions,
  type RollingControls,
} from "./rolling-assumptions";
import { RollingChart } from "./rolling-chart";
import { RollingSize, type RollingSizeControls } from "./rolling-size";
import "./fee-coverage.css";

const periods = [1, 7, 30] as const;
type Horizon = (typeof periods)[number];
type Props = RollingControls & {
  rows: FeeCases;
  sizing: RollingSizeControls;
  selected: Profile;
  choose: (profile: Profile) => void;
  swapBps: number;
  setPercent: (percent?: number) => void;
  defaultPercent: number;
  horizon: Horizon;
  setHorizon: (days: Horizon) => void;
};

function CoverageBar({ count, total }: { count: number; total: number }) {
  return (
    <span className="fee-rate-row">
      <span>Matched or beat holding</span>
      <b>
        {count} / {total}
      </b>
      <span className="fee-track">
        <i style={{ width: `${(100 * count) / total}%` }} />
      </span>
    </span>
  );
}

function RangeCard({
  row,
  swapBps,
  selected,
  choose,
}: Pick<Props, "swapBps" | "selected" | "choose"> & { row: FeeCases[number] }) {
  const r = row.rolling;
  if (!r) {
    return null;
  }
  return (
    <button
      aria-pressed={row.profile === selected}
      data-count={`${r.covered} / ${r.total} matched or beat holding`}
      onClick={() => choose(row.profile)}
      type="button"
    >
      <span className="fee-case-name">
        <b>{row.profile}</b>
        {row.percent === 100 && <strong>Gross · no cut</strong>}
      </span>
      {row.unknownImpact === true && (
        <span className="fee-caution">
          Price impact unknown · {swapBps} bps assumed
        </span>
      )}
      <CoverageBar count={r.covered} total={r.total} />
      <span>
        At half fees{" "}
        <b>
          {r.halfCovered} / {r.total}
        </b>
      </span>
      {row.sensitivity !== undefined && (
        <span>
          Median time in range{" "}
          <b>{rangePercent(row.sensitivity.medianActive)}</b>
        </span>
      )}
      <span>
        Median net P&amp;L{" "}
        <b className={tone(r.medianPnl)}>{money(r.medianPnl)}</b>
      </span>
      <span>
        Median vs. holding{" "}
        <b className={holdingTone(r.medianEdge, row.capital)}>
          {money(r.medianEdge)}
        </b>
      </span>
    </button>
  );
}

function FixedFees({ row }: { row: FeeCases[number] }) {
  return (
    <details className="fee-control">
      <summary>Hold the replay day’s fees fixed · 1d</summary>
      <p>
        Keep the same {row.percent === 100 ? "gross " : ""}fee estimate for
        every one-day price move, regardless of that day’s volume or time in
        range. {row.profile} matches holding in{" "}
        <b>
          {row.covered}/{row.total}
        </b>{" "}
        scenarios at {usdAmount(row.fees)} and{" "}
        <b>
          {row.halfCovered}/{row.total}
        </b>{" "}
        at half fees ({usdAmount(row.fees / 2)}). The median fee needed was{" "}
        {usdAmount(row.median)} and the 95th percentile was{" "}
        {usdAmount(row.tail)}.
      </p>
    </details>
  );
}

export function FeeCoverage({
  sizing,
  rows,
  selected,
  choose,
  swapBps,
  setPercent,
  defaultPercent,
  horizon,
  setHorizon,
  setMode,
  setCap,
  setKeepRange,
}: Props) {
  const current = rows.find((row) => row.profile === selected);
  if (!current) {
    return null;
  }
  const r = current.rolling;
  return (
    <div className="fee-coverage">
      <div className="rolling-head">
        <h2>Rolling scenarios</h2>
        <div className="rolling-cut">
          <label>
            LPs keep <b>{current.percent}%</b>
            <input
              aria-label="LP retention in rolling scenarios and CoinGecko check"
              max="100"
              min="0"
              onChange={(event) =>
                setPercent(event.currentTarget.valueAsNumber)
              }
              step="1"
              type="range"
              value={current.percent}
            />
          </label>
          <button
            disabled={current.percent === defaultPercent}
            onClick={() => setPercent(undefined)}
            type="button"
          >
            Reset
          </button>
        </div>
        <fieldset aria-label="Scenario duration" className="rolling-switch">
          {periods.map((days) => (
            <button
              aria-pressed={horizon === days}
              key={days}
              onClick={() => setHorizon(days)}
              type="button"
            >
              {days}d
            </button>
          ))}
        </fieldset>
      </div>
      <p className="rolling-description">
        {horizon}d windows use CoinGecko prices and daily volume.{" "}
        {horizon > 1 && "Windows overlap. "}The headline stays on the 24h
        replay.
        {r !== undefined && (
          <>
            {" "}
            Timing uses a <b>{(100 * r.share).toFixed(2)}%</b> liquidity share,
            weighted by time across the replay samples. For historical Solana
            depth, see the 30 entries tab.
          </>
        )}
      </p>
      {r ? (
        <>
          <RollingAssumptions
            current={current}
            setCap={setCap}
            setKeepRange={setKeepRange}
            setMode={setMode}
          />
          <WindowSummary current={current} report={r} />
          {r.limited !== undefined && (
            <p className="rolling-cap">
              <b>Thin liquidity</b> · {selected} assumes{" "}
              {(100 * r.share).toFixed(1)}% of active liquidity. At{" "}
              {r.limited.percent}%, {r.limited.covered} of {r.total} windows
              match holding and the median difference is{" "}
              {money(r.limited.median)}.
            </p>
          )}
          <PeakWarning current={current} />
          <RollingChart capital={current.capital} key={horizon} report={r} />
          <RollingSize
            capital={current.capital}
            controls={sizing}
            costUsd={current.costUsd}
            report={r}
          />
          <div className="fee-cases">
            {rows.map((row) => (
              <RangeCard
                choose={choose}
                key={row.profile}
                row={row}
                selected={selected}
                swapBps={swapBps}
              />
            ))}
          </div>
          {horizon === 1 && <ModelCheck current={current} rows={rows} />}
          <p className="rolling-note">
            <a
              href="https://www.coingecko.com/en/api"
              rel="noreferrer"
              target="_blank"
            >
              Powered by CoinGecko API
            </a>{" "}
            · One range fits the saved entry and stays fixed across earlier
            windows. Each pays one round trip. We spread volume uniformly
            between daily closes. Actual depth, intraday swings and fees can
            differ. Both LP and holding can lose money.
          </p>
        </>
      ) : (
        <p>
          Fewer than 20 complete windows or insufficient liquidity data for this
          duration.
        </p>
      )}
      {r?.hurdle !== undefined && (
        <p className="rolling-rank">
          The replay needed <b>{usdAmount(r.hurdle)}</b> in fees to match
          holding.{" "}
          <b>
            {r.atOrBelow} of {r.total}
          </b>{" "}
          prior days needed that much or less.
        </p>
      )}
      {horizon === 1 && <FixedFees row={current} />}
    </div>
  );
}
