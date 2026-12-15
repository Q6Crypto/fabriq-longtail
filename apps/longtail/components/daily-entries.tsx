import { Download } from "lucide-react";
import type { Settings } from "../app/example/day";
import {
  type DailyEntries,
  entryCsv,
  type PricedDay,
  sampleCsv,
} from "../app/example/refit";
import type { ScenarioControl } from "../app/example/scenario";
import {
  holdingTone,
  nearHold,
  rangePercent,
  tone,
  usdAmount,
} from "../lib/data";
import { money } from "../lib/pnl-plot";
import { profiles } from "../lib/range-recommendations";
import { RollingChart } from "./rolling-chart";
import "./daily-entries.css";

function percent(fraction: number) {
  if (fraction > 0 && fraction < 0.000_001) {
    return "<0.0001%";
  }
  return `${(100 * fraction).toLocaleString("en-US", { maximumFractionDigits: 4 })}%`;
}

function FeeThreshold({ row, baseline }: { row: PricedDay; baseline: number }) {
  const threshold = row.maxCompetitor;
  const limit =
    threshold === null
      ? "Unlimited"
      : `${Number((threshold / baseline).toPrecision(3))}×`;
  const peakOrLimit = row.slices ? percent(row.peak) : limit;
  return (
    <div className="refit-detail">
      <span>
        {row.slices ? "Volume-weighted share" : "Position share"}{" "}
        <b>{percent(row.share)}</b>
      </span>
      {row.requiredShare === null ? (
        <b>Even all eligible fees fall short.</b>
      ) : (
        <>
          <span>
            Share needed to match holding <b>{percent(row.requiredShare)}</b>
          </span>
          <span>
            {row.slices ? "Peak share" : "Competition limit"}{" "}
            <b>{peakOrLimit}</b>
          </span>
        </>
      )}
      <span>
        Range vs. entry{" "}
        <b>
          −{percent(1 - row.low)} to +{percent(row.high - 1)}
        </b>
      </span>
    </div>
  );
}

function EntryTotals({ study }: { study: DailyEntries }) {
  const { selected: s, settings } = study;
  const count = s.rows.length;
  return (
    <div className="refit-totals">
      <div>
        <b>{count} separate entries · No compounding</b>
        <span>
          {usdAmount(settings.capital)} each · {usdAmount(settings.costUsd)} in
          costs per entry
        </span>
      </div>
      <dl>
        <div>
          <dt>LP net P&amp;L</dt>
          <dd className={tone(s.totalPnl)}>{money(s.totalPnl)}</dd>
        </div>
        <div>
          <dt>Holding P&amp;L</dt>
          <dd>{money(s.totalHold)}</dd>
        </div>
        <div>
          <dt>Total vs. holding</dt>
          <dd className={holdingTone(s.totalEdge, settings.capital * count)}>
            {money(s.totalEdge)}
          </dd>
        </div>
      </dl>
    </div>
  );
}
function EntrySummary({ study }: { study: DailyEntries }) {
  const { selected: s, losses, settings, example } = study;
  const total = s.rows.length;
  return (
    <>
      <div aria-live="polite" className="refit-finding">
        <EntryTotals study={study} />
        <p>
          {nearHold(s.meanEdge, settings.capital) && <b>Near tie overall. </b>}
          <b>
            {s.wins} of {total} entries beat holding
          </b>{" "}
          after costs.{" "}
          {losses > 0 && (
            <>
              {losses} of those {s.wins} still lost money.{" "}
            </>
          )}
          {s.ties > 0 && (
            <>
              {s.ties} near {s.ties === 1 ? "tie" : "ties"}.{" "}
            </>
          )}
          <b>
            {s.profitable} of {total} made money.
          </b>
        </p>
        <p>
          Per entry vs. holding · Average <b>{money(s.meanEdge)}</b> · Median{" "}
          <b>{money(s.medianEdge)}</b>
        </p>
      </div>
      {(s.overCapacity > 0 || s.impossible > 0 || example === "xsol") && (
        <p className="refit-caution">
          {example === "xsol" && (
            <>
              Historical swap impact unknown.{" "}
              {settings.lpPercent === 100
                ? "Gross fees before a protocol cut."
                : "LP fee split assumed."}{" "}
            </>
          )}
          {s.overCapacity > 0 && (
            <>
              Your share reaches 10% or more on {s.overCapacity}{" "}
              {s.overCapacity === 1 ? "day" : "days"} and peaks at{" "}
              {(100 * s.maxShare).toFixed(2)}%. Volume could change at this
              size.{" "}
            </>
          )}
          {s.impossible > 0 && (
            <>
              On {s.impossible} {s.impossible === 1 ? "day" : "days"}, even all
              eligible fees fall short of holding.
            </>
          )}
        </p>
      )}
    </>
  );
}

function DepthLimit({ study }: { study: DailyEntries }) {
  const { limit } = study;
  if (limit === "unlimited") {
    return <b>Fees aren’t needed to match holding.</b>;
  }
  if (limit === undefined) {
    return <b>Even all eligible fees fall short overall.</b>;
  }
  return (
    <b>
      Break-even ≈ {Number(limit.toPrecision(4))}×{" "}
      {study.sampled ? "sampled" : "fixed"} depth.
    </b>
  );
}

function HourlyCheck({ study }: { study: DailyEntries }) {
  const { calibration: c } = study;
  return (
    <details className="refit-calibration">
      <summary>
        Check the replay day · Hourly fees <b>{usdAmount(c.hourlyFees)}</b> at
        fixed depth · Indexed <b>{usdAmount(c.minute)}</b>
      </summary>
      <p>
        The same {study.profile} range on the saved 24h replay was active{" "}
        {rangePercent(c.active)} using hourly candles and{" "}
        {rangePercent(c.minuteActive)} using minute data. At the opening depth
        it held {percent(c.replayShare)} of active liquidity.
        {c.sampleShare !== undefined && (
          <>
            {" "}
            The one-day Timing model instead weights the share by time across
            samples, giving {percent(c.sampleShare)}.
          </>
        )}
      </p>
      <p>
        CoinGecko hourly volume uses the opening depth here.
        {c.fiveMinute !== undefined && (
          <>
            {" "}
            With five-minute candles and changing depth, estimated fees are{" "}
            {usdAmount(c.fiveMinute)}.
          </>
        )}{" "}
        Both use {study.settings.lpPercent}% LP retention. The minute replay
        uses Fabriq’s indexed fees. This checks a single day. The 30 earlier
        days each use a fresh range.
      </p>
    </details>
  );
}
function EntryMethod({ study }: { study: DailyEntries }) {
  const { slot, settings, example, profile, baseline } = study;
  return (
    <div className="refit-method">
      <details>
        <summary>How the 30 entries work</summary>
        <p>
          At midnight UTC, fit a new {profile} range to the previous 24 hours of
          traded USD highs and lows. Snap it outward to the pool’s tick grid.
          Start each day with {usdAmount(settings.capital)} and close 24 hours
          later. Totals include near ties and use unrounded amounts. The average
          divides the total difference by 30. A win must clear 0.01% of the
          deposit. A smaller difference in either direction counts as a near
          tie. The median averages the two middle differences after sorting.
        </p>
        <p>
          Use the pool and SOL/USDC closes to value both tokens. Spread each
          hour’s volume uniformly over its log price range, with SOL fixed at
          the start of the hour. Empty hours earn nothing. The chart estimates
          active time from this overlap. Trades within an hour can cluster.
        </p>
        <p>
          {study.sampled ? (
            <>
              At 1× each hour uses the latest pool account at or before the hour
              opened. Helius returned 100 historical snapshots, up to{" "}
              {study.longest} minutes apart. The closing snapshot earns no fees.
              Competition can change between reads. Share is weighted by
              eligible volume, and peak share excludes hours with no eligible
              trades.
            </>
          ) : (
            <>
              1× uses the active liquidity at Solana slot {slot} (
              {Number(baseline.toPrecision(7)).toLocaleString("en-US")} in
              token-adjusted liquidity units). This later sample gives a
              reference for fixed competition.
            </>
          )}{" "}
          The fee rate stays at {settings.feeBps} bps with {settings.lpPercent}%
          going to LPs. The break-even multiple is where total estimated fees
          cover impermanent loss and costs.
        </p>
        <p>
          Each day uses its own volume. The separate Timing tab tests fixed
          ranges and daily volume caps.{" "}
          <a
            href="https://www.coingecko.com/en/api"
            rel="noreferrer"
            target="_blank"
          >
            Powered by CoinGecko API ↗
          </a>
        </p>
      </details>
      {study.sampled === true && (
        <a
          download={`longtail-${example}-${profile}-depth.csv`}
          href={`data:text/csv;charset=utf-8,${encodeURIComponent(sampleCsv(study))}`}
        >
          <Download aria-hidden size={14} /> Solana depth CSV
        </a>
      )}
      <a
        download={`longtail-${example}-${profile}-entries.csv`}
        href={`data:text/csv;charset=utf-8,${encodeURIComponent(entryCsv(study))}`}
      >
        <Download aria-hidden size={14} />
        30 entries CSV
      </a>
    </div>
  );
}

function DepthSource({
  study,
  control,
}: {
  study: DailyEntries;
  control: ScenarioControl;
}) {
  const { selected, settings } = study;
  return (
    <fieldset aria-label="Liquidity source" className="refit-source">
      {[true, false].map((sampled) => {
        const active = study.sampled === sampled;
        const total = active ? selected.totalEdge : study.alternateEdge;
        const tie = nearHold(total, settings.capital * selected.rows.length);
        return (
          <button
            aria-pressed={active}
            key={String(sampled)}
            onClick={() => control.change({ fixedDepth: !sampled })}
            type="button"
          >
            <span>
              <b>{sampled ? "Historical depth" : "Fixed depth"}</b>
              <small>
                {sampled
                  ? `100 Solana samples · up to ${Math.floor(study.longest / 60)}h ${study.longest % 60}m apart`
                  : "Replay opening only"}
              </small>
            </span>
            <span>
              <b
                className={holdingTone(
                  total,
                  settings.capital * selected.rows.length
                )}
              >
                {money(total)}
              </b>
              <small>{tie ? "Near tie" : "vs. holding"}</small>
            </span>
          </button>
        );
      })}
    </fieldset>
  );
}

type ApplyCost = (patch: Partial<Settings>) => void;

function CostSensitivity({
  study,
  applyCost,
}: {
  study: DailyEntries;
  applyCost?: ApplyCost;
}) {
  const { current, limit, estimate } = study.costs;
  const capital = study.settings.capital * study.selected.rows.length;
  return (
    <div className="refit-cost">
      <div>
        <b>Swap budget · {current} bps</b>{" "}
        {limit < 0 ? (
          "LP trails holding even with free swaps."
        ) : (
          <>· Break-even {Number(limit.toFixed(3))} bps</>
        )}
        {estimate === undefined ? (
          <p>No usable swap estimate at this deposit and fixed cost.</p>
        ) : (
          <p>
            Using the 24h replay’s {estimate.rate} bps estimate on all 30
            entries gives{" "}
            <b className={holdingTone(estimate.totalEdge, capital)}>
              {money(estimate.totalEdge)} vs. holding
            </b>
            . Historical swap costs are unknown.
          </p>
        )}
      </div>
      {estimate !== undefined && current !== estimate.rate && (
        <button
          disabled={!applyCost}
          onClick={() => applyCost?.(estimate.patch)}
          type="button"
        >
          Apply {estimate.rate} bps
        </button>
      )}
    </div>
  );
}

export function DailyTest({
  study,
  control,
  applyCost,
}: {
  applyCost?: ApplyCost;
  study: DailyEntries;
  control: ScenarioControl;
}) {
  const { cases, selected, settings, profile, baseline } = study;
  const { rows } = selected;
  const basis = study.sampled ? "historical" : "fixed";
  const report = {
    rows,
    days: 1,
    total: rows.length,
    worstEdge: Math.min(...rows.map((x) => x.edge)),
  };
  return (
    <section
      aria-label="Daily range test"
      className="panel example-comparison refit-panel"
      id="daily"
    >
      <div className="refit-head">
        <div>
          <h2>Would the result have repeated?</h2>
          <p>
            Use the previous 24 hours to set each range. Test the next 24 with
            CoinGecko hourly prices and volume.
          </p>
        </div>
        <fieldset aria-label="Daily range profile" className="example-choices">
          {profiles.map((name) => (
            <button
              aria-pressed={name === profile}
              key={name}
              onClick={() => control.change({ profile: name })}
              type="button"
            >
              {name}
            </button>
          ))}
        </fieldset>
      </div>
      <DepthSource control={control} study={study} />
      <EntrySummary study={study} />
      <CostSensitivity applyCost={applyCost} study={study} />
      <details className="refit-stress">
        <summary>
          Competition · {selected.multiplier}× depth · {settings.lpPercent}% to
          LPs <DepthLimit study={study} />
        </summary>
        <div className="refit-competition">
          <div>
            <h3>Competing liquidity</h3>
            <p>
              {study.sampled
                ? "1× uses the most recent Solana sample at each hour’s start. Liquidity can move between samples."
                : "1× holds the later replay’s opening liquidity constant on all 30 days."}
            </p>
          </div>
          <label>
            LPs keep {settings.lpPercent}%
            <input
              aria-label="Daily test LP fee share"
              max="100"
              min="0"
              onChange={(e) =>
                control.change({ retention: e.currentTarget.valueAsNumber })
              }
              type="range"
              value={settings.lpPercent}
            />
          </label>
        </div>
        <fieldset aria-label="Competing liquidity" className="refit-depth">
          {cases.map((c) => (
            <button
              aria-pressed={selected === c}
              key={c.multiplier}
              onClick={() => control.change({ competition: c.multiplier })}
              type="button"
            >
              <span>
                {c.multiplier}× {c.multiplier === 1 ? basis : "depth"}
              </span>
              <b className={holdingTone(c.meanEdge, settings.capital)}>
                {money(c.meanEdge)}
              </b>
              <span>
                Avg. vs. holding
                {nearHold(c.meanEdge, settings.capital) && " · Near tie"}
              </span>
              <span>Median {money(c.medianEdge)}</span>
              <span>
                {c.wins} of {rows.length} ahead
              </span>
            </button>
          ))}
        </fieldset>
      </details>
      <RollingChart
        capital={settings.capital}
        detail={(row) => <FeeThreshold baseline={baseline} row={row} />}
        report={report}
      />
      <HourlyCheck study={study} />
      <EntryMethod study={study} />
    </section>
  );
}
