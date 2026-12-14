"use client";

import { maxCapital, type SimulationResult } from "@fabriq/longtail-contracts";
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Download,
  RotateCcw,
  Snowflake,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  checkExample,
  type Day,
  defaults,
  exampleFields,
  readOrder,
  recalculate,
  type Settings,
} from "../app/example/day";
import { rangePercent, shortUtcTime, tone, usd, usdAmount } from "../lib/data";
import { dayBook } from "../lib/day-book";
import { dayVolume } from "../lib/day-volume";
import { money } from "../lib/pnl-plot";
import { type Profile, profiles } from "../lib/range-recommendations";
import { setupPath } from "../lib/shared-setup";
import { Brand, Venue } from "./common";
import { EntryWindows } from "./entry-windows";
import { ExamplePrice } from "./example-price";
import { PnlChart } from "./pnl-chart";
import { RangeEvidence } from "./range-evidence";
import { RangeOutcomes, ReplayRisk } from "./range-outcomes";
import { ReplayCoverage } from "./replay-coverage";
import { StressSizing } from "./stress-sizing";
import { VolumeReplay } from "./volume-replay";
import "./example-replay.css";

const filePath = "/pump-day.json";

function Readout({
  result,
  snapshot,
  widest,
}: {
  result: SimulationResult;
  snapshot: Day["snapshot"];
  widest: SimulationResult;
}) {
  const delta = result.finalValue - result.holdValue;
  const held = result.holdValue - result.capital;
  return (
    <section aria-label="Replay results" className="panel example-chart">
      <div aria-live="polite" className="example-metrics">
        <div>
          Net P&amp;L
          <strong className={tone(result.pnl)}>{money(result.pnl)}</strong>
        </div>
        <div>
          Vs. holding<strong className={tone(delta)}>{money(delta)}</strong>
        </div>
        <div>
          LP fees<strong>{money(result.fees)}</strong>
        </div>
        <div>
          Impermanent loss<strong>{money(result.impermanentLoss)}</strong>
        </div>
        <div>
          In range<strong>{rangePercent(result.inRange)}</strong>
        </div>
      </div>
      <ReplayCoverage result={result} snapshot={snapshot} />
      <ExamplePrice result={result} snapshot={snapshot} widest={widest} />
      <PnlChart points={result.pnlSeries} />
      <p className="example-story">
        Holding the same tokens {held < 0 ? "lost" : "gained"}{" "}
        <b>{usdAmount(Math.abs(held))}</b>. After fees and costs, the LP
        finished{" "}
        {Math.abs(delta) < 1e-9 ? (
          "level with holding"
        ) : (
          <b className={tone(delta)}>
            {usdAmount(Math.abs(delta))} {delta > 0 ? "ahead" : "behind"}
          </b>
        )}
        .
      </p>
    </section>
  );
}

type CaseProps = {
  result: SimulationResult;
  profile: Profile;
  select: (profile: Profile) => void;
  draft: Settings;
  edit: (patch: Partial<Settings>) => void;
  reset: () => void;
  error?: string;
};

function Controls({
  result,
  profile,
  select,
  draft,
  edit,
  reset,
  error,
}: CaseProps) {
  return (
    <section aria-label="Edit replay" className="panel example-controls">
      <div className="between">
        <h2>Change the setup</h2>
        <button className="example-reset" onClick={reset} type="button">
          <RotateCcw aria-hidden size={13} /> Reset
        </button>
      </div>
      <div>
        <fieldset aria-label="Pre-entry range" className="example-choices">
          {profiles.map((name) => (
            <button
              aria-pressed={name === profile}
              key={name}
              onClick={() => select(name)}
              type="button"
            >
              {name}
            </button>
          ))}
        </fieldset>
        {result.effectiveRange !== null && (
          <small>
            At entry · {usd(result.effectiveRange.low)} –{" "}
            {usd(result.effectiveRange.high)}
          </small>
        )}
      </div>
      <label>
        Deposit (USD)
        <input
          inputMode="decimal"
          max={maxCapital}
          min={0.01}
          onChange={(e) => edit({ capital: e.target.value })}
          step="any"
          type="number"
          value={draft.capital}
        />
      </label>
      <div className="example-costs">
        <label>
          Fixed cost (USD)
          <input
            inputMode="decimal"
            min="0"
            onChange={(e) => edit({ overhead: e.target.value })}
            placeholder="0"
            step="any"
            type="number"
            value={draft.overhead}
          />
        </label>
        <label>
          Swap cost (bps)
          <input
            inputMode="decimal"
            min="0"
            onChange={(e) => edit({ swapBps: e.target.value })}
            placeholder="0"
            step="any"
            type="number"
            value={draft.swapBps}
          />
        </label>
      </div>
      <small className="example-rate">
        One basis point (bp) is 0.01% of your deposit. Include both entry and
        exit costs.
      </small>
      {error ? (
        <p className="example-error" role="alert">
          {error} Showing the last valid setup.
        </p>
      ) : (
        <div className="between example-total">
          Round-trip costs <b>{usdAmount(result.costUsd ?? 0)}</b>
        </div>
      )}
    </section>
  );
}

function SnapshotNote({ original: r }: Day) {
  return (
    <footer className="example-sources">
      <div>
        <b>
          <CheckCircle2 aria-hidden size={14} /> Original replay checked in this
          browser
        </b>
        <p>
          <a
            href="https://www.coingecko.com/en/api"
            rel="noreferrer"
            target="_blank"
          >
            Powered by CoinGecko API
          </a>{" "}
          · {dayBook.count} traded {dayBook.interval} candles before entry
          informed the ranges. Fabriq supplied minute prices and fees. Helius
          supplied {r.helius.samples} historical pool snapshots.
        </p>
        <p>
          The checksum and replay confirm arithmetic consistency. They cannot
          authenticate the data sources.
        </p>
        <p>
          <a
            href="https://github.com/Q6Crypto/fabriq-longtail/blob/main/apps/longtail-worker/src/orca-growth.test.ts"
            rel="noreferrer"
            target="_blank"
          >
            Check the model against Orca
          </a>{" "}
          · One existing position, 19:17–20:00 UTC on 14 Dec. On-chain fee
          growth was worth $0.38779 at exit. The minute model estimated
          $0.38781. This fixed check covers one in-range position, separate from
          your simulated deposit.
        </p>
      </div>
      <a className="outline" download href={filePath}>
        <Download aria-hidden size={14} /> Original JSON
      </a>
    </footer>
  );
}

function Explorer({ day }: { day: Day }) {
  const [profile, select] = useState<Profile>("Balanced");
  const [draft, setDraft] = useState(defaults);
  const [active, setActive] = useState(defaults);
  const [revision, restart] = useState(0);
  const outcomes = useMemo(() => recalculate(day, active), [day, active]);
  const result = outcomes[profile];
  const fields = exampleFields(active, profile);
  const order = readOrder(day, draft);
  const error = typeof order === "string" ? order : undefined;
  function edit(patch: Partial<Settings>) {
    const next = { ...draft, ...patch };
    setDraft(next);
    if (typeof readOrder(day, next) !== "string") {
      setActive(next);
    }
  }
  function reset() {
    setDraft(defaults);
    setActive(defaults);
    select("Balanced");
    restart((key) => key + 1);
  }
  const { Aggressive: tight, Balanced: middle } = outcomes;
  return (
    <>
      <div className="example-head">
        <div>
          <div className="example-pair">
            <h1>PUMP / SOL</h1>
            <span>
              <Venue name={day.snapshot.market.dex} /> Orca Whirlpool
            </span>
          </div>
          <p>
            {shortUtcTime(result.start)} → {shortUtcTime(result.end)} UTC ·{" "}
            {new Date(result.end).getUTCFullYear()} · 24h
          </p>
        </div>
        <Link
          className="example-live"
          href={setupPath(result, fields)}
          prefetch={false}
        >
          Open in live simulator <ArrowUpRight aria-hidden size={16} />
        </Link>
      </div>
      <div className="example-workspace">
        <Readout
          result={result}
          snapshot={day.snapshot}
          widest={outcomes.Conservative}
        />
        <StressSizing
          baseSymbol="PUMP"
          book={dayBook}
          fields={exampleFields(draft, profile)}
          initialBudget="25"
          key={revision}
          quoteSymbol="SOL"
          resize={(capital) => edit({ capital })}
          result={result}
          snapshot={day.snapshot}
        />
        <Controls
          draft={draft}
          edit={edit}
          error={error}
          profile={profile}
          reset={reset}
          result={result}
          select={select}
        />
      </div>
      <section
        aria-label="Compare pre-entry ranges"
        className="panel example-comparison"
      >
        <RangeOutcomes
          book={dayBook}
          choose={select}
          result={result}
          snapshot={day.snapshot}
        />
        <p className="example-insight">
          The tighter Aggressive range stayed active for{" "}
          <b>{rangePercent(tight.inRange)}</b> of the day. It earned{" "}
          <b>{usdAmount(tight.fees)}</b> in fees compared with{" "}
          <b>{usdAmount(middle.fees)}</b> for Balanced.
        </p>
        <RangeEvidence />
        <VolumeReplay
          exit={{
            source: "CoinGecko",
            status: "Traded",
            close: dayVolume.exitClose,
          }}
          key={revision}
          opportunity={{
            grossBySample: dayVolume.bands[profile],
            lpPercent: 87,
            rate: dayVolume.rate,
            interval: "5m",
            source: "CoinGecko",
            traded: dayVolume.traded,
            total: dayVolume.total,
            volume: dayVolume.volume,
            omittedMinutes: 0,
          }}
          result={result}
          snapshot={day.snapshot}
        />
        <EntryWindows
          baseSymbol="PUMP"
          quoteSymbol="SOL"
          result={result}
          snapshot={day.snapshot}
        />
      </section>
      <ReplayRisk
        book={dayBook}
        fields={fields}
        resize={(capital) => edit({ capital })}
        result={result}
        showSizing={false}
        snapshot={day.snapshot}
      />
      <SnapshotNote {...day} />
    </>
  );
}

export function ExampleReplay() {
  const [day, load] = useState<Day>();
  const [retry, request] = useState(0);
  const [error, fail] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      const response = await fetch(filePath, {
        signal: controller.signal,
        mode: "same-origin",
        cache: retry ? "reload" : "default",
      });
      if (!response.ok) {
        throw new Error("Snapshot unavailable");
      }
      const verified = await checkExample(await response.json());
      if (!controller.signal.aborted) {
        load(verified);
      }
    }
    read().catch(() => {
      if (!controller.signal.aborted) {
        fail(true);
      }
    });
    return () => controller.abort();
  }, [retry]);
  return (
    <>
      <header>
        <div className="wrap nav">
          <Brand />
          <div className="connection">
            <Link className="text-link" href="/" prefetch={false}>
              <ArrowLeft aria-hidden size={15} /> Discovery
            </Link>
          </div>
        </div>
      </header>
      <main className="wrap example-page">
        <div className="example-frozen">
          <Snowflake aria-hidden size={15} /> Frozen snapshot · Offline replay
        </div>
        {day ? (
          <Explorer day={day} />
        ) : (
          <div aria-live="polite" className="panel empty">
            {error ? (
              <>
                <h1>Replay unavailable</h1>
                <p>
                  We couldn’t load and verify the saved prices, fees and
                  results.
                </p>
                <button
                  className="outline"
                  onClick={() => {
                    fail(false);
                    request((value) => value + 1);
                  }}
                  type="button"
                >
                  Try again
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
