import type { FeeCases } from "../app/example/fee-coverage";
import { tone, usdAmount } from "../lib/data";
import { money } from "../lib/pnl-plot";
import type { Profile } from "../lib/range-recommendations";
import { RollingChart } from "./rolling-chart";
import "./fee-coverage.css";

const periods = [1, 7, 30] as const;
type Horizon = (typeof periods)[number];
type Props = {
  rows: FeeCases;
  selected: Profile;
  choose: (profile: Profile) => void;
  swapBps: number;
  horizon: Horizon;
  setHorizon: (days: Horizon) => void;
};

function CoverageBar({
  count,
  total,
  half = false,
}: {
  count: number;
  total: number;
  half?: boolean;
}) {
  return (
    <span className="fee-rate-row">
      <span>{half ? "Half fees" : "Daily volume"}</span>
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
      onClick={() => choose(row.profile)}
      type="button"
    >
      <span className="fee-case-name">
        <b>{row.profile}</b>
        {row.percent === 100 && <strong>Gross fees</strong>}
      </span>
      {row.unknownImpact === true && (
        <span className="fee-caution">
          Price impact unknown · {swapBps} bps assumed
        </span>
      )}
      <CoverageBar count={r.covered} total={r.total} />
      <CoverageBar count={r.halfCovered} half total={r.total} />
      <span>
        Median net P&amp;L{" "}
        <b className={tone(r.medianPnl)}>{money(r.medianPnl)}</b>
      </span>
      <span>
        Median vs. holding{" "}
        <b className={tone(r.medianEdge)}>{money(r.medianEdge)}</b>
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
  rows,
  selected,
  choose,
  swapBps,
  horizon,
  setHorizon,
}: Props) {
  const current = rows.find((row) => row.profile === selected);
  if (!current) {
    return null;
  }
  const r = current.rolling;
  return (
    <div className="fee-coverage">
      <div className="rolling-head">
        <h2>How often would LP match holding?</h2>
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
      <p>
        Replay both tokens’ daily moves and each day’s pool volume from
        CoinGecko. Each scenario starts with the same range and pays one round
        trip. {horizon > 1 && "Windows overlap."}
      </p>
      {r ? (
        <>
          <p className="fee-context">
            <span>
              Replay day · {selected}{" "}
              <b>{money(current.versusHolding)} vs. holding</b> using Fabriq
              fees
            </span>
            {current.percent === 100 ? (
              <strong>Gross fees · Assumes no protocol cut</strong>
            ) : (
              <span>{current.percent}% of fees to LPs</span>
            )}
          </p>
          {r.hurdle !== undefined && (
            <p className="rolling-rank">
              The replay needed <b>{usdAmount(r.hurdle)}</b> in fees to match
              holding.{" "}
              <b>
                {r.atOrBelow} of {r.total}
              </b>{" "}
              prior days needed that much or less.
            </p>
          )}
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
          {r.limited !== undefined && (
            <p className="rolling-cap">
              <b>Thin liquidity</b> · {selected} assumes{" "}
              {(100 * r.share).toFixed(1)}% of active liquidity. At{" "}
              {r.limited.percent}% it matches holding in{" "}
              <b>
                {r.limited.covered} of {r.total}
              </b>{" "}
              scenarios. Median vs. holding falls to{" "}
              <b>{money(r.limited.median)}</b>. High volume can attract more
              liquidity and dilute fees.
            </p>
          )}
          <RollingChart key={horizon} report={r} />
          <p className="rolling-note">
            <a
              href="https://www.coingecko.com/en/api"
              rel="noreferrer"
              target="_blank"
            >
              Powered by CoinGecko API
            </a>{" "}
            · Modeled scenarios assume the replay’s average share of active
            liquidity
            {r.limited === undefined &&
              ` (${(100 * r.share).toFixed(2)}% for ${selected})`}{" "}
            and uniform volume between daily closes. Actual depth, intraday
            swings and fees can differ. Both LP and holding can lose money.
          </p>
        </>
      ) : (
        <p>
          Fewer than 20 complete windows or insufficient liquidity data for this
          duration.
        </p>
      )}
      <FixedFees row={current} />
    </div>
  );
}
