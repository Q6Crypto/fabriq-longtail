import { Download } from "lucide-react";
import {
  type DailyEntries,
  entryCsv,
  type PricedDay,
} from "../app/example/refit";
import type { ScenarioControl } from "../app/example/scenario";
import { holdingTone, nearHold, tone, usdAmount } from "../lib/data";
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

function EntrySummary({ study }: { study: DailyEntries }) {
  const { selected: s, losses, settings, example } = study;
  const total = s.rows.length;
  return (
    <>
      <div aria-live="polite" className="refit-finding">
        <p>
          <b>
            {s.wins} of {total} entries beat holding
          </b>{" "}
          by more than 0.01% of the deposit.{" "}
          {s.ties > 0 && (
            <>
              {s.ties} near {s.ties === 1 ? "tie" : "ties"}.{" "}
            </>
          )}
          {losses > 0 && (
            <>
              {losses} of those {s.wins} still lost money.{" "}
            </>
          )}
        </p>
        <p>
          <b>
            {s.profitable} of {total} made money.
          </b>{" "}
          Median net P&amp;L{" "}
          <strong className={tone(s.medianPnl)}>{money(s.medianPnl)}</strong>{" "}
          after {usdAmount(settings.costUsd)} in costs per entry.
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
              Your share reaches 10% or more on {s.overCapacity} days. Volume
              could change at this size.{" "}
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
          later. Each entry stands alone.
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
            30 daily entries of {usdAmount(settings.capital)} · New range at
            midnight UTC · CoinGecko hourly prices and volume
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
            1× uses the replay’s opening depth for every hour. Actual
            competition on these days is unknown.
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
            <b className={holdingTone(c.medianEdge, settings.capital)}>
              {money(c.medianEdge)}
            </b>
            <span>
              {nearHold(c.medianEdge, settings.capital)
                ? "Median · Near tie"
                : "Median vs. holding"}
            </span>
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
      <EntryMethod study={study} />
    </section>
  );
}
