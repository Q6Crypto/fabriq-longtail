"use client";

import { ArrowLeft, ArrowRight, ArrowUpRight, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Brand, Venue } from "../../components/common";
import { PnlChart } from "../../components/pnl-chart";
import { RollingChart } from "../../components/rolling-chart";
import { holdingTone, tone, usd, usdAmount } from "../../lib/data";
import { money } from "../../lib/pnl-plot";
import { type Day, examples } from "../example/day";
import type { DailyEntries } from "../example/refit";
import { useExample } from "../example/use-example";
import { compareFees, guideStudy, maxShare, minShare } from "./decision";
import "../../components/fee-coverage.css";
import "./walkthrough.css";

const steps = ["One day", "30 entries", "Fee share"];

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
          Providing liquidity left <strong>{usdAmount(edge)} more</strong> than
          holding the same tokens. Estimated LP fees covered impermanent loss
          and the fixed cost.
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
            <Stat label="Fixed cost" value={-study.settings.costUsd} />
            <Stat color={tone(edge)} label="Vs. holding" value={edge} />
          </dl>
          <p>
            {r.effectiveRange !== null && (
              <>
                Balanced range at entry · {usd(r.effectiveRange.low)} –{" "}
                {usd(r.effectiveRange.high)}.{" "}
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
          <br />
          Still down {usdAmount(-selected.totalPnl)} overall.
        </h1>
        <p>
          The LP beat holding by{" "}
          <strong>{usdAmount(selected.totalEdge)}</strong>, but only{" "}
          {selected.profitable} positions made money. Each day starts with a
          fresh $1,000 deposit and a {usdAmount(settings.costUsd)} fixed cost.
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

type FeeProps = {
  study: DailyEntries;
  trial: ReturnType<typeof compareFees>;
  edit: (share: number) => void;
};

function FeePlot({ study, trial, edit }: FeeProps) {
  const { lpPercent } = study.settings;
  const { percent } = trial;
  const left = compareFees(study, minShare);
  const right = compareFees(study, maxShare);
  const x = (share: number) =>
    ((share - minShare) * 100) / (maxShare - minShare);
  const y = (dollars: number) =>
    (100 * (right.high - dollars)) / (right.high - left.low);
  const amount = (value: number) => `${value}%`;
  const points = `0,100 0,${y(left.high)} 100,0 100,${y(right.low)}`;
  const nearest = Math.round(trial.breakEven);
  return (
    <div className="walk-plot">
      <div className="walk-presets">
        <button
          aria-pressed={percent === lpPercent}
          onClick={() => edit(lpPercent)}
          type="button"
        >
          Original · {lpPercent}%
        </button>
        <button
          aria-pressed={percent === nearest}
          onClick={() => edit(nearest)}
          type="button"
        >
          Near tie · {nearest}%
        </button>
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
        <span
          className="walk-guide"
          style={{ left: amount(x(trial.breakEven)) }}
        >
          Break-even
          <br />≈ {trial.breakEven.toFixed(1)}%
        </span>
        <span
          className="walk-handle"
          style={{ left: amount(x(percent)), top: amount(y(trial.edge)) }}
        />
        <input
          aria-label="Share of pool fees paid to liquidity providers"
          aria-valuetext={`${percent}%, ${money(trial.edge)} vs. holding`}
          max={maxShare}
          min={minShare}
          onChange={(e) => edit(e.currentTarget.valueAsNumber)}
          type="range"
          value={percent}
        />
        <span className="walk-ends" style={{ top: amount(y(left.edge)) }}>
          {money(left.edge)}
        </span>
        <span className="walk-ends" style={{ top: amount(y(right.edge)) }}>
          {money(right.edge)}
        </span>
      </div>
      <div className="walk-axis">
        <span>{minShare}%</span>Drag to change fee share<span>{maxShare}%</span>
      </div>
    </div>
  );
}

function FeeResult({ study, trial, edit }: FeeProps) {
  const winner =
    trial.edge > 0 ? "LP finishes ahead" : "holding finishes ahead";
  const title = trial.tie ? "there’s no clear winner" : winner;
  return (
    <>
      <div className="walk-lead">
        <h1>
          At a {trial.percent}% fee share,
          <br />
          {title}.
        </h1>
        <p>
          The original estimate assumes liquidity providers split{" "}
          <strong>{study.settings.lpPercent}% of pool fees</strong>. Change that
          percentage while keeping volume, prices and liquidity fixed.
        </p>
      </div>
      <div className="walk-stage">
        <FeePlot edit={edit} study={study} trial={trial} />
        <div aria-live="polite" className="walk-ledger">
          <h2>Across 30 entries</h2>
          <dl>
            <Stat label="Estimated LP fees" value={trial.fees} />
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
            With 5% less or more fee income, the difference ranges from{" "}
            <strong>
              {money(trial.low)} to {money(trial.high)}
            </strong>
            . Actual fees could fall outside this test.
          </p>
        </div>
      </div>
    </>
  );
}

function Guide({ day, study }: { day: Day; study: DailyEntries }) {
  const [step, setStep] = useState(0);
  const [percent, edit] = useState(study.settings.lpPercent);
  const trial = step === 2 ? compareFees(study, percent) : undefined;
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
        {trial !== undefined && (
          <FeeResult edit={edit} study={study} trial={trial} />
        )}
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
          {trial ? (
            <Link className="walk-next" href={trial.link} prefetch={false}>
              Explore these results <ArrowRight size={17} />
            </Link>
          ) : (
            <button
              className="walk-next"
              onClick={() => change(step + 1)}
              type="button"
            >
              {step === 0 ? "Test 30 earlier days" : "Test fee share"}{" "}
              <ArrowRight size={17} />
            </button>
          )}
        </div>
      </section>
      <div className="walk-note">
        <p>
          {step === 0
            ? "13–14 Dec 2026 · 20:00 UTC. The previous 24 hours of prices set the range. Fee estimates use 100 Solana snapshots."
            : "13 Nov–12 Dec 2026 · No compounding. Each UTC day uses the preceding 24 hours to set its range. We pair hourly prices and volume with 100 Solana depth samples about seven hours apart."}
        </p>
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
