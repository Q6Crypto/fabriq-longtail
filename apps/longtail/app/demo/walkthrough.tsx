"use client";

import { ArrowLeft, ArrowRight, ArrowUpRight, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Brand, Venue } from "../../components/common";
import { PnlChart } from "../../components/pnl-chart";
import { RollingChart } from "../../components/rolling-chart";
import { holdingTone, tone, usdAmount } from "../../lib/data";
import { money } from "../../lib/pnl-plot";
import { type Day, examples } from "../example/day";
import type { DailyEntries } from "../example/refit";
import { useExample } from "../example/use-example";
import {
  baseRate,
  compareCosts,
  guideStudy,
  maxRate,
  minRate,
} from "./decision";
import "../../components/fee-coverage.css";
import "./walkthrough.css";

const steps = ["One day", "30 entries", "Swap costs"];

function Stat({
  label,
  value,
  color,
}: {
  label: string;
  value: number;
  color?: string;
}) {
  return (
    <div>
      <dt>{label}</dt>
      <dd className={color}>{money(value)}</dd>
    </div>
  );
}

function DayResult({ day, study }: { day: Day; study: DailyEntries }) {
  const r = day.original;
  const edge = r.finalValue - r.holdValue;
  return (
    <>
      <div className="walk-lead">
        <h1>
          LP lost <span className={tone(r.pnl)}>{usdAmount(-r.pnl)}</span>.
          <br />
          Holding lost {usdAmount(r.capital - r.holdValue)}.
        </h1>
        <p>
          Providing liquidity left <strong>{usdAmount(edge)} more</strong> after
          costs. Holding assumes you already own the same tokens and pay no swap
          fees.
        </p>
      </div>
      <div className="walk-stage">
        <div className="walk-plot">
          <PnlChart result={r} snapshot={day.snapshot} />
        </div>
        <div className="walk-ledger">
          <h2>Why the LP did better</h2>
          <dl>
            <Stat color={tone(r.fees)} label="Estimated fees" value={r.fees} />
            <Stat label="Impermanent loss" value={r.impermanentLoss} />
            <Stat label="Round-trip costs" value={-study.settings.costUsd} />
            <Stat color={tone(edge)} label="Vs. holding" value={edge} />
          </dl>
          <p>
            {study.calibration.fiveMinute !== undefined && (
              <>
                CoinGecko volume implies{" "}
                {usdAmount(study.calibration.fiveMinute)} in fees at the sampled{" "}
                {study.settings.lpPercent}% LP share.{" "}
              </>
            )}
            Figures round separately.
          </p>
        </div>
      </div>
    </>
  );
}

function MonthResult({ study }: { study: DailyEntries }) {
  const { selected, stress, settings } = study;
  const { rows } = selected;
  const report = {
    rows,
    total: rows.length,
    days: 1,
    worstEdge: Math.min(...rows.map((row) => row.edge)),
  };
  return (
    <>
      <div className="walk-lead">
        <h1>
          Ahead on {selected.wins} of {rows.length} days.
          <br />A near tie overall.
        </h1>
        <p>
          Only <strong>{selected.profitable} positions made money</strong>. Each
          $1,000 entry assumes {study.costs.current} basis points (bps) in swap
          costs, or{" "}
          {usdAmount((settings.capital * study.costs.current) / 10_000)}, plus{" "}
          {usdAmount(study.costs.fixed)} fixed.
        </p>
      </div>
      <div className="walk-stage">
        <div className="walk-plot">
          <RollingChart capital={settings.capital} report={report} />
        </div>
        <div className="walk-ledger">
          <h2>30 separate deposits</h2>
          <dl>
            <Stat
              color={tone(selected.totalPnl)}
              label="LP net P&L"
              value={selected.totalPnl}
            />
            <Stat label="Holding P&L" value={selected.totalHold} />
            <Stat
              color={holdingTone(selected.meanEdge, settings.capital)}
              label="Vs. holding"
              value={selected.totalEdge}
            />
          </dl>
          <p>
            With 5% less or more fee income, the difference ranges from{" "}
            <strong>
              {money(stress.low)} to {money(stress.high)}
            </strong>
            .
          </p>
        </div>
      </div>
    </>
  );
}

function CostPlot({
  study,
  bps,
  edit,
}: {
  study: DailyEntries;
  bps: number;
  edit: (rate: number) => void;
}) {
  const { costs } = study;
  const trial = compareCosts(study, bps);
  const left = compareCosts(study, minRate);
  const right = compareCosts(study, maxRate);
  const x = (rate: number) => ((rate - minRate) * 100) / (maxRate - minRate);
  const y = (dollars: number) =>
    (100 * (left.high - dollars)) / (left.high - right.low);
  const amount = (value: number) => `${value}%`;
  const points = `0,${y(left.low)} 0,0 100,${y(right.high)} 100,100`;
  const estimate = costs.estimate?.rate;
  return (
    <div className="walk-plot walk-cost">
      <div className="walk-presets">
        <button
          aria-pressed={bps === baseRate}
          onClick={() => edit(baseRate)}
          type="button"
        >
          Original · {baseRate} bps
        </button>
        {estimate !== undefined && (
          <button
            aria-pressed={bps === estimate}
            onClick={() => edit(estimate)}
            type="button"
          >
            Estimate · {estimate} bps
          </button>
        )}
      </div>
      <div className="walk-curve">
        <div className="walk-zero" style={{ top: amount(y(0)) }}>
          <span>$0</span>
        </div>
        <svg
          aria-hidden="true"
          preserveAspectRatio="none"
          viewBox="0 0 100 100"
        >
          <polygon fill="#ff904b1c" points={points} />
          <path
            d={`M0 ${y(left.edge)} L100 ${y(right.edge)}`}
            fill="none"
            stroke="#ff834a"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span className="walk-guide" style={{ left: amount(x(costs.limit)) }}>
          Break-even
          <br />
          {costs.limit.toFixed(3)} bps
        </span>
        <span
          className="walk-handle"
          style={{ left: amount(x(bps)), top: amount(y(trial.edge)) }}
        />
        <input
          aria-label="Round-trip swap cost in basis points"
          aria-valuetext={`${bps} basis points, ${money(trial.edge)} vs. holding`}
          max={maxRate}
          min={minRate}
          onChange={(e) => edit(e.currentTarget.valueAsNumber)}
          step={0.01}
          type="range"
          value={bps}
        />
        <span className="walk-ends" style={{ top: amount(y(left.edge)) }}>
          {money(left.edge)}
        </span>
        <span className="walk-ends" style={{ top: amount(y(right.edge)) }}>
          {money(right.edge)}
        </span>
      </div>
      <div className="walk-axis">
        <span>{minRate} bps</span>Drag to change costs<span>{maxRate} bps</span>
      </div>
    </div>
  );
}

function CostResult({
  study,
  bps,
  edit,
}: {
  study: DailyEntries;
  bps: number;
  edit: (rate: number) => void;
}) {
  const trial = compareCosts(study, bps);
  const winner =
    trial.edge > 0 ? "LP finishes ahead" : "holding finishes ahead";
  const title = trial.tie ? "it’s a near tie" : winner;
  return (
    <>
      <div className="walk-lead">
        <h1>
          At {bps.toFixed(2)} bps per entry,
          <br />
          {title}.
        </h1>
        <p>
          One basis point (bp) is 0.01%, or $0.10 per $1,000 entry.{" "}
          {study.costs.estimate !== undefined && (
            <>
              The {study.costs.estimate.rate} bps estimate comes from the single
              replay.{" "}
            </>
          )}{" "}
          Actual past swap costs are unknown.
        </p>
      </div>
      <div className="walk-stage">
        <CostPlot bps={bps} edit={edit} study={study} />
        <div aria-live="polite" className="walk-ledger">
          <h2>Across 30 entries</h2>
          <dl>
            <div>
              <dt>Cost per entry</dt>
              <dd>{usdAmount(trial.perEntry)}</dd>
            </div>
            <Stat
              color={tone(trial.pnl)}
              label="LP net P&L"
              value={trial.pnl}
            />
            <Stat label="Holding P&L" value={study.selected.totalHold} />
            <Stat
              color={trial.tie ? "" : tone(trial.edge)}
              label="Vs. holding"
              value={trial.edge}
            />
          </dl>
          <p>
            Shading shows the impact of 5% more or less fee income.{" "}
            {trial.low < 0 && trial.high > 0 ? (
              <strong>That alone can reverse the result.</strong>
            ) : (
              <>
                The difference spans {money(trial.low)} to {money(trial.high)}.
              </>
            )}
          </p>
        </div>
      </div>
    </>
  );
}

function Guide({ day, study }: { day: Day; study: DailyEntries }) {
  const [step, setStep] = useState(0);
  const [bps, edit] = useState(study.costs.estimate?.rate ?? baseRate);
  const close = step === 2;
  const link = compareCosts(study, bps).link;
  const change = (next: number) => {
    setStep(next);
    window.scrollTo({ top: 0, behavior: "instant" });
  };
  return (
    <>
      <nav aria-label="Replay steps" className="walk-steps">
        {steps.map((label, i) => (
          <button
            aria-current={i === step ? "step" : false}
            key={label}
            onClick={() => change(i)}
            type="button"
          >
            <span>0{i + 1}</span>
            {label}
          </button>
        ))}
      </nav>
      <section className="walk-card">
        <div className="walk-pair">
          <Venue name={examples.pump.dex} />
          <b>PUMP / SOL</b> <span>Orca Whirlpool</span>
          <small>$1,000 · Balanced range</small>
        </div>
        {step === 0 && <DayResult day={day} study={study} />}
        {step === 1 && <MonthResult study={study} />}
        {close === true && <CostResult bps={bps} edit={edit} study={study} />}
        <div className="walk-actions">
          {step === 0 ? (
            <Link href="/example" prefetch={false}>
              Full analysis <ArrowUpRight size={16} />
            </Link>
          ) : (
            <button onClick={() => change(step - 1)} type="button">
              <ArrowLeft size={16} /> Back
            </button>
          )}
          {close ? (
            <Link className="walk-next" href={link} prefetch={false}>
              Explore these results <ArrowRight size={17} />
            </Link>
          ) : (
            <button
              className="walk-next"
              onClick={() => change(step + 1)}
              type="button"
            >
              {step === 0 ? "Test 30 earlier days" : "Test swap costs"}{" "}
              <ArrowRight size={17} />
            </button>
          )}
        </div>
      </section>
      <div className="walk-note">
        <p>
          {step === 0
            ? "13–14 Dec 2026 · 20:00 UTC. CoinGecko prices before entry set the range. Fee estimates use Fabriq data and 100 Solana snapshots. Costs include both swaps and $0.05 fixed."
            : "13 Nov–12 Dec 2026 · No compounding. Each UTC day uses the preceding 24 hours to set its range. We pair CoinGecko hourly prices and volume with 100 Solana depth samples about seven hours apart."}
        </p>
        <a
          href="https://www.coingecko.com/en/api"
          rel="noreferrer"
          target="_blank"
        >
          Powered by CoinGecko API <ArrowUpRight aria-hidden size={14} />
        </a>
      </div>
    </>
  );
}

export function Walkthrough() {
  const { day, error, repeat } = useExample("pump");
  const study = useMemo(() => day && guideStudy(day), [day]);
  return (
    <>
      <header>
        <div className="wrap nav">
          <Brand />
          <Link className="walk-exit" href="/" prefetch={false}>
            Discovery <ArrowUpRight size={16} />
          </Link>
        </div>
      </header>
      <main className="walk">
        {day !== undefined && study !== undefined ? (
          <Guide day={day} study={study} />
        ) : (
          <div aria-live="polite" className="walk-loading">
            {error || day ? (
              <>
                <p>We couldn’t verify the saved replay.</p>
                <button onClick={repeat} type="button">
                  <RotateCcw size={15} /> Try again
                </button>
              </>
            ) : (
              "Checking the saved replay…"
            )}
          </div>
        )}
      </main>
    </>
  );
}
