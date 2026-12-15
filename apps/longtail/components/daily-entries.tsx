import { Download } from "lucide-react";
import type { Settings } from "../app/example/day";
import type { DailyEntries as SavedEntries } from "../app/example/refit";
import {
  holdingTone,
  nearHold,
  rangePercent,
  tone,
  usdAmount,
} from "../lib/data";
import {
  type EntryChoices,
  entryCsv,
  type PricedDay,
  sampleCsv,
} from "../lib/entry-study";
import { hourlyAuditCsv } from "../lib/hourly-audit";
import { outsideFeeBand } from "../lib/lp-retention";
import { money } from "../lib/pnl-plot";
import type { PoolStudy } from "../lib/pool-study";
import { profiles } from "../lib/range-recommendations";
import { RollingChart } from "./rolling-chart";
import "./daily-entries.css";
import "./fee-coverage.css";

type DailyEntries = SavedEntries | PoolStudy;
type EntryControl = { change: (patch: Partial<EntryChoices>) => void };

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
          <dd className={study.stress.tie ? "" : tone(s.totalEdge)}>
            {money(s.totalEdge)}
          </dd>
        </div>
      </dl>
    </div>
  );
}
function FeeSensitivity({ study }: { study: DailyEntries }) {
  const { low, high } = study.stress;
  const budget = study.settings.capital * study.selected.rows.length;
  if (low === high) {
    return null;
  }
  let message = "No clear advantage";
  if (low < 0 && high > 0) {
    message = "Fees can flip the result";
  } else if (low > 0 && !nearHold(low, budget)) {
    message = "LP stays ahead";
  } else if (high < 0 && !nearHold(high, budget)) {
    message = "Holding stays ahead";
  }
  return (
    <p className="refit-fee-stress">
      <b>{message}.</b> With 5% less or more fee income, the total vs. holding
      ranges from <b className={holdingTone(low, budget)}>{money(low)}</b> to{" "}
      <b className={holdingTone(high, budget)}>{money(high)}</b>. Actual fees
      could vary by more.
    </p>
  );
}

function SplitNote({ study }: { study: DailyEntries }) {
  const { schedule, defaultPercent, settings } = study;
  const share = settings.lpPercent;
  if (share === 100 && defaultPercent !== 100) {
    return <>Gross fee scenario · LPs keep 100% before any protocol cut. </>;
  }
  if (defaultPercent === undefined) {
    return (
      <>
        Fee split unavailable.{" "}
        {share === 0 ? "No fees credited." : `Assuming ${share}% to LPs.`}{" "}
      </>
    );
  }
  if (share !== defaultPercent) {
    return <>Custom fee split · {share}% to LPs. </>;
  }
  return schedule ? (
    <>
      <a href={schedule.href} rel="noreferrer" target="_blank">
        {schedule.venue} ↗
      </a>{" "}
      · {share}% to LPs assumed.{" "}
    </>
  ) : null;
}

function FeeBasis({
  study,
  control,
}: {
  study: DailyEntries;
  control: EntryControl;
}) {
  const { defaultPercent, indexedPercent, schedule, settings } = study;
  const reset = defaultPercent ?? 0;
  const basis = schedule ? `${schedule.venue} assumption` : "Orca samples";
  return (
    <div className="refit-basis">
      <p>
        {defaultPercent !== undefined && (
          <>
            {basis} · {defaultPercent}% to LPs.{" "}
          </>
        )}
        {indexedPercent !== undefined && (
          <>
            Fabriq’s indexed LP fees equal {indexedPercent.toFixed(2)}% of
            CoinGecko volume × fee tier{" "}
            {study.source === "live"
              ? "over these 30 days"
              : "on the separate 24h replay"}
            . Differences in coverage or rates can affect this check.
          </>
        )}
      </p>
      {settings.lpPercent !== reset && (
        <button
          onClick={() => control.change({ retention: undefined })}
          type="button"
        >
          Reset to {reset}%
        </button>
      )}
    </div>
  );
}

function EntrySummary({ study }: { study: DailyEntries }) {
  const { selected: s, losses, settings } = study;
  const discrepancy =
    study.source === "live" &&
    outsideFeeBand(study.indexedPercent, study.defaultPercent);
  const assumed =
    study.schedule !== undefined || settings.lpPercent !== study.defaultPercent;
  const total = s.rows.length;
  return (
    <>
      <div aria-live="polite" className="refit-finding">
        {study.sampled === false && (
          <b>Hypothetical · One depth reading reused for all 720 hours.</b>
        )}
        <EntryTotals study={study} />
        <p>
          {study.stress.tie === true && <b>No clear winner. </b>}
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
        <FeeSensitivity study={study} />
      </div>
      {(s.overCapacity > 0 || s.impossible > 0 || assumed || discrepancy) && (
        <p className="refit-caution">
          <SplitNote study={study} />
          {discrepancy === true && (
            <>
              Indexed pool fees differ from the default estimate by more than
              5%. Check volume and fee assumptions under Competition.{" "}
            </>
          )}
          {study.schedule !== undefined && "Historical swap impact unknown. "}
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

function HourlyCheck({ study }: { study: SavedEntries }) {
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
function HourlyDownload({ study }: { study: PoolStudy }) {
  function save() {
    const csv = new Blob([hourlyAuditCsv(study)], {
      type: "text/csv;charset=utf-8",
    });
    const link = document.createElement("a");
    const url = URL.createObjectURL(csv);
    link.href = url;
    link.download = `longtail-${study.pool}-${study.profile}-hourly.csv`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <button className="refit-audit" onClick={save} type="button">
      <Download aria-hidden size={14} /> Hourly inputs CSV
    </button>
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
          {study.quoteSource === "CoinGecko"
            ? "Use CoinGecko closes for the pool and SOL/USDC."
            : "Use the CoinGecko pool close with the Fabriq quote-token USD mark at each hour boundary."}{" "}
          Spread each hour’s volume uniformly over its log price range, with the
          quote fixed at the start of the hour. Empty hours earn nothing. The
          chart estimates active time from this overlap. Trades within an hour
          can cluster.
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
              token-adjusted liquidity units). That sample stays fixed for all
              30 entries.
            </>
          )}{" "}
          The model holds the fee rate at {settings.feeBps} bps with{" "}
          {settings.lpPercent}% going to LPs. The break-even multiple is where
          total estimated fees cover impermanent loss and costs.
        </p>
        <p>
          Each day uses its own volume. Depth is sampled at the active tick and
          can change across the range. The ±5% fee test changes modeled income
          only and gives no probability of future returns.{" "}
          <a
            href="https://www.coingecko.com/en/api"
            rel="noreferrer"
            target="_blank"
          >
            Powered by CoinGecko API ↗
          </a>
        </p>
      </details>
      {study.source === "live" && <HourlyDownload study={study} />}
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
  control: EntryControl;
}) {
  const { selected, settings } = study;
  const fixedSource =
    study.source === "saved"
      ? "Replay opening only"
      : "First day’s opening only";
  const sampleInfo = `100 Solana samples · up to ${Math.floor(study.longest / 60)}h ${study.longest % 60}m apart`;
  return (
    <fieldset aria-label="Liquidity source" className="refit-source">
      {[
        { sampled: true, description: sampleInfo },
        { sampled: false, description: fixedSource },
      ].map(({ sampled, description }) => {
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
                {!sampled && "Hypothetical · "}
                {description}
              </small>
            </span>
            <span>
              <b
                className={
                  sampled
                    ? holdingTone(
                        total,
                        settings.capital * selected.rows.length
                      )
                    : "refit-hypothetical"
                }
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
  const noQuote =
    study.source === "saved"
      ? "No usable swap estimate at this deposit and fixed cost."
      : "The same cost budget applies to each entry. Historical price impact is unknown.";
  const capital = study.settings.capital * study.selected.rows.length;
  return (
    <div className="refit-cost">
      <div>
        <b>Swap budget · {current} bps</b>{" "}
        {limit < 0 ? (
          "· LP trails holding even with free swaps."
        ) : (
          <>· Break-even ≈ {limit.toFixed(1)} bps</>
        )}
        {estimate === undefined ? (
          <p>{noQuote}</p>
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
  control: EntryControl;
}) {
  const { cases, selected, settings, profile, baseline } = study;
  const { rows } = selected;
  const basis = study.sampled ? "historical" : "fixed";
  const anchor =
    study.source === "saved" ? "the later replay’s" : "the first day’s";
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
      id={study.source === "saved" ? "daily" : "pool-daily-results"}
    >
      <div className="refit-head">
        <div>
          <h2>
            {study.source === "saved"
              ? "Would the result have repeated?"
              : "30 daily entries"}
          </h2>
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
                : `1× holds ${anchor} opening liquidity constant on all 30 days.`}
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
              step={Number.isInteger(study.defaultPercent ?? 0) ? 1 : 0.01}
              type="range"
              value={settings.lpPercent}
            />
          </label>
        </div>
        <FeeBasis control={control} study={study} />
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
      {study.source === "saved" && <HourlyCheck study={study} />}
      <EntryMethod study={study} />
    </section>
  );
}
