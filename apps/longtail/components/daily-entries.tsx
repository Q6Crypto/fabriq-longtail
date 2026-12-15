import { Download } from "lucide-react";
import {
  type DailyEntries,
  entryCsv,
  type PricedDay,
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
  return (
    <div className="refit-detail">
      <span>
        Position share <b>{percent(row.share)}</b>
      </span>
      {row.requiredShare === null ? (
        <b>Even all eligible fees fall short.</b>
      ) : (
        <>
          <span>
            Share needed to match holding <b>{percent(row.requiredShare)}</b>
          </span>
          <span>
            Competition limit{" "}
            <b>
              {threshold === null
                ? "Unlimited"
                : `${Number((threshold / baseline).toPrecision(3))}×`}
            </b>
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
          <b>
            {s.wins} of {total} entries beat holding
          </b>{" "}
          by more than 0.01% of the deposit.{" "}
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
      </div>
      {(s.overCapacity > 0 || s.impossible > 0 || example === "xsol") && (
        <p className="refit-caution">
          {example === "xsol" && (
            <>
              Unknown price impact.{" "}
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
      Break-even across 30 entries ≈ {Number(limit.toPrecision(3))}× opening
      depth.
    </b>
  );
}

function HourlyCheck({ study }: { study: DailyEntries }) {
  const { calibration: c } = study;
  return (
    <details className="refit-calibration">
      <summary>
        Check the replay day · Hourly fees <b>{usdAmount(c.hourlyFees)}</b> at
        1× · Indexed <b>{usdAmount(c.minute)}</b>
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
          divides the total difference by 30. The median averages the two middle
          differences after sorting.
        </p>
        <p>
          Use the pool and SOL/USDC closes to value both tokens. Spread each
          hour’s volume uniformly over its log price range, with SOL fixed at
          the start of the hour. Empty hours earn nothing. The chart estimates
          active time from this overlap. Trades within an hour can cluster.
        </p>
        <p>
          1× uses the active liquidity at Solana slot {slot} (
          {Number(baseline.toPrecision(7)).toLocaleString("en-US")} in
          token-adjusted liquidity units). This later sample gives a reference
          for competition. Historical liquidity and fee splits are unknown. The
          fee rate stays at {settings.feeBps} bps with {settings.lpPercent}%
          going to LPs. The competition limit is where estimated fees just cover
          impermanent loss and costs.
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

export function DailyTest({
  study,
  control,
}: {
  study: DailyEntries;
  control: ScenarioControl;
}) {
  const { cases, selected, settings, profile, baseline } = study;
  const { rows } = selected;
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
      <div className="refit-competition">
        <div>
          <h3>Competing liquidity</h3>
          <p>
            <DepthLimit study={study} /> 1× uses the replay’s opening liquidity.
            Historical competition is unknown.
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
              {c.multiplier}× {c.multiplier === 1 ? "reference" : "depth"}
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
      <EntrySummary study={study} />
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
