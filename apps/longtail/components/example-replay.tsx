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
  type Capture,
  captures,
  checkExample,
  type Day,
  type Example,
  exampleFields,
  examples,
  exportDay,
  initialSetup,
  readOrder,
  recalculate,
  type Settings,
  swapLimit,
} from "../app/example/day";
import {
  type FeeCases,
  feeCoverage,
  savedVolume,
  scenarioPlan,
} from "../app/example/fee-coverage";
import { type DailyEntries, dailyEntries } from "../app/example/refit";
import {
  launchScenario,
  restoredScenario,
  type Scenario,
  type ScenarioControl,
  scenarioSearch,
} from "../app/example/scenario";
import {
  holdingTone,
  nearHold,
  rangePercent,
  shortUtcTime,
  tone,
  usd,
  usdAmount,
} from "../lib/data";
import { type PairedInputs, pairedInputs } from "../lib/paired-evidence";
import { money } from "../lib/pnl-plot";
import { type Profile, profiles } from "../lib/range-recommendations";
import { savedMoves } from "../lib/saved-moves";
import { savedTurnover } from "../lib/saved-turnover";
import { setupPath } from "../lib/shared-setup";
import { subperiods } from "../lib/subperiods";
import { Brand, Venue } from "./common";
import { DailyTest } from "./daily-entries";
import { EntryWindows, WindowVerdict } from "./entry-windows";
import {
  CompareNav,
  QuickNav,
  useExampleNavigation,
} from "./example-navigation";
import { ExamplePrice } from "./example-price";
import { FeeCoverage } from "./fee-coverage";
import { GrowthCheck } from "./growth-check";
import { PnlChart } from "./pnl-chart";
import { RangeEvidence } from "./range-evidence";
import { RangeOutcomes, ReplayRisk } from "./range-outcomes";
import { ReplayCoverage } from "./replay-coverage";
import { ReplayDownload } from "./replay-download";
import { type PeerCaptures, SavedVenues } from "./saved-venues";
import { StressSizing } from "./stress-sizing";
import { SwapCheck } from "./swap-check";
import { VolumeReplay } from "./volume-replay";
import "./example-replay.css";

function outcome(amount: number) {
  if (amount === 0) {
    return "broke even";
  }
  return `${amount < 0 ? "lost" : "gained"} ${usdAmount(Math.abs(amount))}`;
}

function Readout({
  study,
  control,
  benchmark,
  coverage,
  settings,
  edit,
  example,
  revision,
  profile,
  result,
  snapshot,
  widest,
}: {
  study?: DailyEntries;
  benchmark: SimulationResult;
  coverage?: FeeCases[number];
  control: ScenarioControl;
  settings: Settings;
  edit: (patch: Partial<Settings>) => void;
  result: SimulationResult;
  snapshot: Day["snapshot"];
  widest: SimulationResult;
  revision: number;
  profile: Profile;
  example: Example;
}) {
  const { opportunity, observations, exitClose } = savedVolume(
    example,
    profile
  );
  const delta = result.finalValue - result.holdValue;
  const held = result.holdValue - result.capital;
  const tied = nearHold(delta, result.capital);
  const periods = useMemo(
    () => subperiods(snapshot, result),
    [snapshot, result]
  );
  return (
    <section
      aria-label="Replay results"
      className="panel example-chart"
      id="results"
    >
      <p aria-atomic="true" aria-live="polite" className="example-verdict">
        <span>
          Providing liquidity <b>{outcome(result.pnl)}</b> after costs.
        </span>
        <span>
          Holding the same tokens <b>{outcome(held)}</b>.
        </span>
        <strong className={holdingTone(delta, result.capital)}>
          {tied
            ? "Near tie · within 0.01% of the deposit"
            : `LP finished ${usdAmount(Math.abs(delta))} ${delta > 0 ? "ahead" : "behind"}`}
        </strong>
      </p>
      <div className="example-metrics">
        <div>
          Fabriq net P&amp;L
          <strong className={tone(result.pnl)}>{money(result.pnl)}</strong>
        </div>
        <div>
          Vs. holding{tied === true && " · Near tie"}
          <strong className={holdingTone(delta, result.capital)}>
            {money(delta)}
          </strong>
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
      <PnlChart result={result} snapshot={snapshot} />
      <VolumeReplay
        exit={{
          source: "CoinGecko",
          status: "Traded",
          close: exitClose,
        }}
        key={revision}
        observations={observations}
        opportunity={opportunity}
        result={result}
        selection={{
          percent: control.value.retention,
          set: (retention) => control.change({ retention }),
        }}
        snapshot={snapshot}
      />
      {study !== undefined && (
        <a className="refit-link" href="#daily">
          <span>
            <b>30 daily entries</b> · {study.selected.wins} beat holding ·{" "}
            {money(study.selected.totalEdge)} total vs. holding at{" "}
            {study.selected.multiplier}× {study.sampled ? "sampled" : "fixed"}{" "}
            depth
            {nearHold(study.selected.meanEdge, study.settings.capital) &&
              " · Near tie"}
            {study.example === "xsol" && study.settings.lpPercent === 100
              ? " · Gross fees"
              : ""}
          </span>
          <ArrowUpRight aria-hidden size={14} />
        </a>
      )}
      {coverage !== undefined && (
        <a className="example-coverage" href="#entry-windows">
          {coverage.rolling
            ? `Test daily volume and price moves over ${coverage.rolling.total} windows · ${coverage.rolling.days}d`
            : "Compare fixed and half fees"}
          <ArrowUpRight aria-hidden size={13} />
        </a>
      )}
      <ReplayCoverage result={result} snapshot={snapshot} />
      {example === "xsol" && (
        <SwapCheck
          edit={edit}
          feeBps={Number(examples[example].bps)}
          fields={settings}
          quote="SOL"
          result={result}
          snapshot={snapshot}
        />
      )}
      <ExamplePrice
        result={result}
        snapshot={snapshot}
        symbol={examples[example].symbol}
        widest={widest}
      />
      {example === "pump" && (
        <GrowthCheck
          opportunity={opportunity}
          profile={profile}
          result={benchmark}
          snapshot={snapshot}
        />
      )}
      <p className="example-story">
        {periods.length > 0 && (
          <a className="example-timing" href="#entry-windows">
            Six-hour entries · <WindowVerdict rows={periods} />{" "}
            <ArrowUpRight aria-hidden size={12} />
          </a>
        )}
        {example === "pump" && (
          <a className="example-timing" href="#venues">
            Compare Orca, Raydium and Meteora{" "}
            <ArrowUpRight aria-hidden size={12} />
          </a>
        )}
      </p>
    </section>
  );
}

type CaseProps = {
  example: Example;
  snapshot: Day["snapshot"];
  result: SimulationResult;
  profile: Profile;
  select: (profile: Profile) => void;
  draft: Settings;
  edit: (patch: Partial<Settings>) => void;
  reset: () => void;
  error?: string;
};

function Controls({
  example,
  snapshot,
  result,
  profile,
  select,
  draft,
  edit,
  reset,
  error,
}: CaseProps) {
  const limit = swapLimit(result, Number(draft.overhead || 0));
  const trial = limit !== undefined ? Math.floor(limit) : undefined;
  return (
    <section
      aria-label="Edit replay"
      className="panel example-controls"
      id="setup"
    >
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
      {!error && trial !== undefined && limit !== undefined && (
        <div className="example-trial">
          <small>
            Swap break-even <b>{limit.toFixed(1)} bps</b>
          </small>
          <button
            disabled={trial === Number(draft.swapBps)}
            onClick={() => edit({ swapBps: String(trial) })}
            type="button"
          >
            {trial === Number(draft.swapBps) ? "Testing" : "Test"} {trial} bps
          </button>
        </div>
      )}
      <small className="example-rate">
        1 bp is 0.01% of your deposit. Swap costs cover both trades.
      </small>
      {example === "pump" && !error && (
        <SwapCheck
          edit={edit}
          feeBps={Number(examples[example].bps)}
          fields={draft}
          quote="SOL"
          result={result}
          snapshot={snapshot}
        />
      )}
      {snapshot.hourlyFeeMinutes > 0 && (
        <div className="example-liquidity">
          <b>{usdAmount(snapshot.rows[5])} in pool at entry</b>
          <span>
            Fees use hourly totals. A larger deposit can earn less per dollar.
          </span>
          <div>
            {["50", "100", "1000", "2500"].map((capital) => (
              <button
                aria-pressed={draft.capital === capital}
                key={capital}
                onClick={() => edit({ capital })}
                type="button"
              >
                {usd(Number(capital))}
              </button>
            ))}
          </div>
        </div>
      )}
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

function SnapshotNote({
  day,
  result,
  settings,
  paired,
}: {
  day: Day;
  result: SimulationResult;
  settings: Settings;
  paired?: PairedInputs;
}) {
  const { original: r, example } = day;
  const { book, file } = examples[example];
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
          · {book.count} traded {book.interval} candles before entry informed
          the ranges. Fabriq supplied minute prices and fees. Helius supplied{" "}
          {r.helius.samples} historical pool snapshots.
        </p>
        <p>
          The checksum and replay confirm arithmetic consistency. They cannot
          authenticate the data sources.
        </p>
        {example === "pump" ? (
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
            $0.38781. Sampling depth every 15 minutes gave $0.38544. This fixed
            check covers one in-range position, separate from your simulated
            deposit.
          </p>
        ) : (
          <p>
            The xSOL pool had about $10,491 in liquidity at entry. The replay
            allocates hourly indexed fees across minutes. The CoinGecko check
            starts with gross fees because this capture does not establish the
            protocol cut.
          </p>
        )}
      </div>
      <div className="example-files">
        <ReplayDownload {...exportDay(day, result, settings)} paired={paired} />
        <a className="outline" download href={file}>
          <Download aria-hidden size={14} /> Original JSON
        </a>
      </div>
    </footer>
  );
}

function useExampleSettings(day: Day) {
  const [value, set] = useState(() =>
    restoredScenario(day, window.location.search)
  );
  const [draft, setDraft] = useState(value.settings);
  const change = (patch: Partial<Scenario>) =>
    set((current) => ({ ...current, ...patch }));
  const search = scenarioSearch(day.example, value);
  useEffect(() => {
    if (window.location.search === search) {
      return;
    }
    const save = () => {
      const { pathname, hash } = window.location;
      if (pathname === "/example") {
        window.history.replaceState(null, "", pathname + search + hash);
      }
    };
    // A slider can deliver many inputs per frame. Save only settled edits.
    const timer = window.setTimeout(save, 120);
    window.addEventListener("pagehide", save);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", save);
    };
  }, [search]);
  useEffect(() => {
    function restore() {
      if (window.location.search === search) {
        return;
      }
      const next = restoredScenario(day, window.location.search);
      set(next);
      setDraft(next.settings);
    }
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [day, search]);
  return { control: { value, change }, draft, setDraft, set };
}

function Explorer({ day, peers }: { day: Day; peers: PeerCaptures }) {
  const { example } = day;
  const { symbol, venue } = examples[example];
  const book = useMemo(
    () => ({ ...examples[example].book, paired: savedMoves(example) }),
    [example]
  );
  const defaults = useMemo(() => initialSetup(example), [example]);
  const { control, draft, setDraft, set } = useExampleSettings(day);
  const section = useExampleNavigation(example);
  const { profile, settings: active } = control.value;
  const select = (next: Profile) => control.change({ profile: next });
  const [revision, restart] = useState(0);
  const baseline = useMemo(() => recalculate(day, defaults), [day, defaults]);
  const outcomes = useMemo(
    () => (active === defaults ? baseline : recalculate(day, active)),
    [day, active, baseline, defaults]
  );
  const result = outcomes[profile];
  const study = dailyEntries(day, result, control.value);
  const retention = control.value.retention;
  const horizon = control.value.horizon ?? 1;
  const { volumeMode, keepRange, cap } = control.value;
  const { opportunity, exitClose } = savedVolume(example, profile);
  const paired = pairedInputs({
    plan: scenarioPlan(example, profile, {
      days: horizon,
      mode: volumeMode,
      cap,
      keepRange,
    }),
    rolling: {
      days: horizon,
      daily: book.paired,
      turnover: savedTurnover(example),
    },
    pool: result.pool,
    moves: book.paired,
    budget: control.value.budget,
    paired: control.value.paired,
    opportunity,
    exit: { status: "Traded", source: "CoinGecko", close: exitClose },
    retention,
  });
  const cases = useMemo(
    () =>
      feeCoverage(day, outcomes, book.paired, {
        retention,
        days: horizon,
        mode: volumeMode,
        cap,
        keepRange,
      }),
    [day, outcomes, book.paired, retention, horizon, volumeMode, keepRange, cap]
  );
  const fields = exampleFields(active, profile, example);
  const order = readOrder(day, draft);
  const error = typeof order === "string" ? order : undefined;
  function edit(patch: Partial<Settings>) {
    const next = { ...draft, ...patch };
    if ("swapBps" in patch) {
      next.swapOrigin = patch.swapOrigin;
    }
    setDraft(next);
    if (typeof readOrder(day, next) !== "string") {
      control.change({ settings: next });
    }
  }
  const applyCost = error === undefined ? edit : undefined;
  function reset() {
    const start = launchScenario(day);
    setDraft(start.settings);
    set(start);
    restart((key) => key + 1);
  }
  const { Aggressive: tight, Balanced: middle } = outcomes;
  return (
    <>
      <div className="example-head">
        <div>
          <div className="example-pair">
            <h1>{symbol} / SOL</h1>
            <span>{venue}</span>
          </div>
          <p>
            {shortUtcTime(result.start)} → {shortUtcTime(result.end)} UTC ·{" "}
            {new Date(result.end).getUTCFullYear()} · 24h
          </p>
        </div>
        <Link
          aria-label="Open in live simulator"
          className="example-live"
          href={setupPath(result, fields)}
          prefetch={false}
        >
          <span>Open in</span> Live simulator{" "}
          <ArrowUpRight aria-hidden size={16} />
        </Link>
      </div>
      <QuickNav result={result} />
      <div className="example-workspace">
        <Readout
          benchmark={baseline[profile]}
          control={control}
          coverage={cases?.find((row) => row.profile === profile)}
          edit={edit}
          example={example}
          profile={profile}
          result={result}
          revision={revision}
          settings={active}
          snapshot={day.snapshot}
          study={study}
          widest={outcomes.Conservative}
        />
        <div className="example-sidebar">
          <StressSizing
            baseSymbol={symbol}
            book={book}
            control={control}
            fields={exampleFields(draft, profile, example)}
            id="budget"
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
            example={example}
            profile={profile}
            reset={reset}
            result={result}
            select={select}
            snapshot={day.snapshot}
          />
        </div>
      </div>
      <CompareNav example={example} section={section} />
      {section === "daily" && study && (
        <DailyTest applyCost={applyCost} control={control} study={study} />
      )}
      {section === "venues" && (
        <SavedVenues
          changeMode={(mode) => control.change({ mode })}
          day={day}
          mode={control.value.mode}
          paired={paired}
          peers={peers}
          profile={profile}
          result={result}
          select={select}
          settings={active}
        />
      )}
      <section
        aria-label="Compare pre-entry ranges"
        className="panel example-comparison"
        hidden={section !== "ranges"}
        id="ranges"
      >
        <RangeOutcomes
          book={book}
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
        {example === "pump" && <RangeEvidence />}
      </section>
      <section
        aria-label="Timing comparison"
        className="panel example-comparison"
        hidden={section !== "entry-windows"}
        id="entry-windows"
      >
        {cases !== undefined && (
          <FeeCoverage
            choose={select}
            defaultPercent={opportunity.lpPercent ?? 100}
            horizon={horizon}
            rows={cases}
            selected={profile}
            setCap={(next) =>
              control.change({ cap: next, volumeMode: "capped" })
            }
            setHorizon={(next) => control.change({ horizon: next })}
            setKeepRange={(keep) => control.change({ keepRange: keep })}
            setMode={(next) => control.change({ volumeMode: next })}
            setPercent={(next) => control.change({ retention: next })}
            sizing={{
              budget: control.value.budget,
              setBudget: (budget) => control.change({ budget }),
              fixedUsd: Number(active.overhead || 0),
              resize: (capital) => edit({ capital }),
              invalid: error !== undefined,
            }}
            swapBps={Number(active.swapBps || 0)}
          />
        )}
        <EntryWindows
          baseSymbol={symbol}
          quoteSymbol="SOL"
          result={result}
          snapshot={day.snapshot}
        />
      </section>
      <div hidden={section !== "risk"} id="risk">
        <ReplayRisk
          book={book}
          fields={fields}
          resize={(capital) => edit({ capital })}
          result={result}
          showSizing={false}
          snapshot={day.snapshot}
        />
      </div>
      <SnapshotNote
        day={day}
        paired={paired}
        result={result}
        settings={active}
      />
    </>
  );
}

function useExample(example: Capture) {
  const [day, load] = useState<Day>();
  const [retry, request] = useState(0);
  const [error, fail] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      const response = await fetch(captures[example].file, {
        signal: controller.signal,
        mode: "same-origin",
        cache: retry ? "reload" : "default",
      });
      if (!response.ok) {
        throw new Error("Snapshot unavailable");
      }
      const verified = await checkExample(await response.json(), example);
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
  }, [retry, example]);
  return {
    day,
    error,
    repeat: () => {
      fail(false);
      request((value) => value + 1);
    },
  };
}

export function ExampleReplay() {
  const [active, select] = useState<Example>("pump");
  const pump = useExample("pump");
  const xsol = useExample("xsol");
  const raydium = useExample("raydium");
  const meteora = useExample("meteora");
  const { day, error, repeat } = active === "pump" ? pump : xsol;
  useEffect(() => {
    function sync() {
      select(
        new URL(window.location.href).searchParams.get("pool") === "xsol"
          ? "xsol"
          : "pump"
      );
    }
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  function choose(example: Example) {
    if (example === active) {
      return;
    }
    const path =
      example === "xsol" ? "/example?pool=xsol&size=priced" : "/example";
    window.history.pushState(null, "", path);
    select(example);
  }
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
          <span>
            <Snowflake aria-hidden size={15} /> Offline replay
          </span>
          <fieldset aria-label="Saved market">
            <button
              aria-pressed={active === "pump"}
              onClick={() => choose("pump")}
              type="button"
            >
              <Venue name={examples.pump.dex} /> Orca · PUMP
            </button>
            <button
              aria-pressed={active === "xsol"}
              onClick={() => choose("xsol")}
              type="button"
            >
              <Venue name={examples.xsol.dex} /> Raydium · xSOL
            </button>
          </fieldset>
          <a
            className="example-powered"
            href="https://www.coingecko.com/en/api"
            rel="noreferrer"
            target="_blank"
          >
            Powered by CoinGecko API <ArrowUpRight aria-hidden size={13} />
          </a>
        </div>
        {day ? (
          <Explorer day={day} key={active} peers={{ raydium, meteora }} />
        ) : (
          <div aria-live="polite" className="panel empty">
            {error ? (
              <>
                <h1>Replay unavailable</h1>
                <p>
                  We couldn’t load and verify the saved prices, fees and
                  results.
                </p>
                <button className="outline" onClick={repeat} type="button">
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
