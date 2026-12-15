import {
  type Candle,
  intervalMs,
  maxCapital,
  maxMinutes,
  type Pool,
  type PoolChart,
  type PriceRange,
  type SimulationResult,
  supportsRanges,
  type Tick,
  validRange,
} from "@fabriq/longtail-contracts";
import {
  Eye,
  EyeOff,
  InfinityIcon,
  LoaderCircle,
  Minus,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { initialSort, nextSort } from "../lib/comparison-sort";
import { shortUtcTime, time, usd } from "../lib/data";
import type { WindowEdit } from "../lib/move-window";
import { chartSelection, openForChart, paperMinutes } from "../lib/paper-chart";
import { profiles, type Recommendations } from "../lib/range-recommendations";
import type { ChartTiming, ReplayWindow } from "../lib/replay-window";
import { readSetup } from "../lib/shared-setup";
import {
  type FormValues,
  initialBounds,
  lookbackMinutes,
  lookbackUnits,
  movePrice,
  priceText,
  roundTripCost,
  splitLookback,
  unitLabel,
} from "../lib/simulation";
import { usePaper } from "../lib/use-paper";
import { useSimulatorInputs } from "../lib/use-simulator-inputs";
import { OrcaImport } from "./orca-import";
import {
  OpenPaperDetails,
  PaperControls,
  PaperSummary,
} from "./paper-controls";
import { PoolComparison } from "./pool-comparison";
import { PoolDailyStudy } from "./pool-daily-study";
import { PaperPositions } from "./portfolio";
import { RangePresets } from "./range-presets";
import { ReplayResults, ReplaySummary } from "./replay-results";
import "./lp-simulator.css";

type Update = (patch: Partial<FormValues>) => void;

function preventLiveSubmit(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key === "Enter") {
    event.preventDefault();
  }
}

function Bound({
  side,
  fields,
  change,
  onKeyDown,
  market,
  spot,
}: {
  side: "low" | "high";
  fields: FormValues;
  change: Update;
  onKeyDown: typeof preventLiveSubmit | undefined;
  market: Pool;
  spot: number;
}) {
  const value = Number(fields[side]);
  const label = side === "low" ? "Lower" : "Upper";
  const difference = (value / spot - 1) * 100;
  function move(direction: number) {
    const next = movePrice(value > 0 ? value : spot, direction, market);
    change({ [side]: next });
  }
  return (
    <div className={`bound bound-${side}`}>
      <div className="sim-label">
        <label htmlFor={`lp-${side}`}>{label} price</label>
        {value > 0 && (
          <span>
            {difference > 0 ? "+" : ""}
            {difference.toFixed(2)}%
          </span>
        )}
      </div>
      <div className="sim-input">
        <button
          aria-label={`Decrease ${label.toLowerCase()} price`}
          onClick={() => move(-1)}
          type="button"
        >
          <Minus size={14} />
        </button>
        <span>$</span>
        <input
          autoComplete="off"
          id={`lp-${side}`}
          inputMode="decimal"
          min="0"
          onChange={(event) => change({ [side]: event.target.value })}
          onKeyDown={onKeyDown}
          step="any"
          type="number"
          value={fields[side]}
        />
        <button
          aria-label={`Increase ${label.toLowerCase()} price`}
          onClick={() => move(1)}
          type="button"
        >
          <Plus size={14} />
        </button>
      </div>
    </div>
  );
}

const presets = [
  [60, "1h"],
  [360, "6h"],
  [1440, "1d"],
  [10_080, "7d"],
  [maxMinutes, "30d"],
] as const;

type FitLookback = (minutes: number, end?: number) => void;
function useLookbackView(
  minutes: number | undefined,
  preview: boolean,
  fitLookback: FitLookback,
  end?: number
) {
  useEffect(() => {
    if (!preview || minutes === undefined) {
      return;
    }
    if (presets.some(([value]) => value === minutes)) {
      fitLookback(minutes, end);
      return;
    }
    // Wait for a complete typed duration before requesting a new candle series.
    const timer = setTimeout(() => fitLookback(minutes, end), 250);
    return () => clearTimeout(timer);
  }, [minutes, preview, fitLookback, end]);
}

function Duration({
  lookback,
  change,
  end,
  latest,
}: {
  lookback: FormValues["lookback"];
  change: Update;
  end?: number;
  latest: () => void;
}) {
  const minutes = lookbackMinutes(lookback);
  return (
    <fieldset className="sim-time">
      <legend>
        <span className="sim-label">
          Lookback
          {end !== undefined && (
            <span className="sim-pinned">
              <time dateTime={new Date(end).toISOString()} title={time(end)}>
                Ends {shortUtcTime(end)} UTC
              </time>
              <button
                onClick={latest}
                title="Return to the latest settled minute"
                type="button"
              >
                Latest
              </button>
            </span>
          )}
        </span>
      </legend>
      <div className="duration-controls">
        {lookbackUnits.map(({ key, label, max }) => (
          <label className="sim-input" htmlFor={`lp-${key}`} key={key}>
            <input
              aria-label={label}
              autoComplete="off"
              id={`lp-${key}`}
              inputMode="numeric"
              max={max}
              min={0}
              onChange={(event) =>
                change({ lookback: { ...lookback, [key]: event.target.value } })
              }
              onFocus={(event) => event.currentTarget.select()}
              placeholder="0"
              step={1}
              type="number"
              value={lookback[key]}
            />
            <span>{unitLabel(label, lookback[key])}</span>
          </label>
        ))}
      </div>
      <div className="sim-presets">
        {presets.map(([n, label]) => (
          <button
            aria-pressed={minutes === n}
            key={label}
            onClick={() => change({ lookback: splitLookback(n) })}
            type="button"
          >
            {label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function FormHeader({
  show,
  toggle,
  reset,
  canSetRange,
  viewing,
}: {
  show: boolean;
  toggle: () => void;
  reset: () => void;
  canSetRange: boolean;
  viewing: boolean;
}) {
  const label = show ? "Hide chart range" : "Show chart range";
  return (
    <div className="sim-header">
      <h2>
        <SlidersHorizontal size={16} /> LP simulator
      </h2>
      {Boolean(canSetRange) && !viewing && (
        <button
          aria-label={label}
          className="icon"
          onClick={toggle}
          title={label}
          type="button"
        >
          {show ? <Eye size={16} /> : <EyeOff size={16} />}
        </button>
      )}
      {!viewing && (
        <button
          aria-label="Reset simulation"
          className="icon"
          onClick={reset}
          title="Reset simulation"
          type="button"
        >
          <RotateCcw size={15} />
        </button>
      )}
    </div>
  );
}

function initialValues(
  data: PoolChart,
  bars: Candle[],
  price: number
): FormValues {
  const created = data.market.createdAt;
  const age = created
    ? Math.floor((data.fetchedAt - created) / 60_000) - 2
    : 1440;
  const lookback = [1440, 360, 60].find((n) => n <= age) ?? Math.max(1, age);
  return {
    ...initialBounds(bars, price),
    lookback: splitLookback(lookback),
    capital: "1000",
    swapBps: data.market.feeBps === null ? "" : String(data.market.feeBps),
  };
}
function TradingCosts({
  fields,
  change,
}: {
  fields: FormValues;
  change: Update;
}) {
  const amount = roundTripCost(fields);
  return (
    <details className="sim-costs">
      <summary>
        Costs &amp; slippage{" "}
        <span>{amount === undefined ? "Check costs" : usd(amount)}</span>
      </summary>
      <div>
        <label>
          Network &amp; rent
          <span className="sim-input">
            <span>$</span>
            <input
              inputMode="decimal"
              min="0"
              onChange={(event) => change({ overhead: event.target.value })}
              onKeyDown={preventLiveSubmit}
              placeholder="0"
              step="any"
              type="number"
              value={fields.overhead ?? ""}
            />
          </span>
        </label>
        <label>
          Swap &amp; slippage
          <span className="sim-input">
            <input
              inputMode="decimal"
              max="10000"
              min="0"
              onChange={(event) => change({ swapBps: event.target.value })}
              onKeyDown={preventLiveSubmit}
              placeholder="0"
              step="any"
              type="number"
              value={fields.swapBps ?? ""}
            />
            <span>bps</span>
          </span>
        </label>
      </div>
      <p>
        Estimate both swaps. The default assumes half the deposit swaps each way
        at the displayed fee, or zero for an unknown rate. Add slippage and
        unrecovered rent. 10 bps costs 0.1% of your deposit.
      </p>
    </details>
  );
}
function RunControls({
  running,
  interactive,
  canSetRange,
  invalid,
  problem,
}: {
  running: boolean;
  interactive: boolean;
  canSetRange: boolean;
  invalid: boolean;
  problem: string;
}) {
  const action = interactive ? "Refresh simulation" : "Run simulation";
  const buttonLabel = running ? "Replaying pool activity…" : action;
  const keepResult = interactive && invalid;
  const liveHint = canSetRange
    ? "Deposit and range edits update instantly"
    : "Deposit edits update instantly";
  return (
    <div className="sim-run">
      {Boolean(problem) && (
        <p role="alert">
          {problem}
          {Boolean(keepResult) && " Showing the last valid result."}
        </p>
      )}
      <button className="primary" disabled={running || invalid} type="submit">
        {running ? (
          <LoaderCircle className="spin" size={16} />
        ) : (
          <Play fill="currentColor" size={14} />
        )}
        {buttonLabel}
      </button>
      <p className="sim-help">
        {interactive ? liveHint : "1 min to 30 days · Fabriq + Helius"}
      </p>
    </div>
  );
}

type ChartRender = (
  range: PriceRange | undefined,
  move: ((next: PriceRange) => void) | undefined,
  timing: ChartTiming,
  summary?: ReactNode
) => ReactNode;
type Props = {
  chart: ChartRender;
  onLookback: FitLookback;
  onReplay: (run: SimulationResult) => void;
  data: PoolChart;
  bars: Candle[];
  expanded: boolean;
  last?: number;
  initialPaper: boolean;
  initialPosition?: string;
  setup: string;
  tick?: Tick;
};
function windowDuration(window: ReplayWindow) {
  return splitLookback((window.end - window.start) / intervalMs["1m"]);
}

function profileMatch(fields: FormValues, book?: Recommendations) {
  return profiles.find(
    (name) =>
      book?.bands[name].low === fields.low &&
      book.bands[name].high === fields.high
  );
}
function useSimulatorForm(props: Props) {
  const { data, bars, last, initialPaper, onLookback, onReplay } = props;
  const spot = last ?? data.market.basePrice ?? 1;
  const canSetRange = supportsRanges(data.market);
  const [show, toggle] = useState(true);
  const [paper, setPaper] = useState(initialPaper);
  const [shared] = useState(() => readSetup(props.setup, data.market));
  const [end, pin] = useState<number | undefined>(shared?.end);
  const [manual, setManual] = useState(false);
  const [draft, preview] = useState<ReplayWindow>();
  const selection = usePaperSelection(props, paper);
  const inputs = useSimulatorInputs({
    shared,
    market: data.market,
    paper,
    viewing: selection.selected !== undefined,
    end,
    onReplay,
    initial: () => initialValues(data, bars, spot),
  });
  const { fields, minutes, cancel, running, session, input, error } = inputs;
  const pinned = paper ? undefined : end;
  useLookbackView(
    minutes,
    !(paper || manual || running || session),
    onLookback,
    pinned
  );
  const edit: WindowEdit = (phase, window) => {
    if (phase === "move" || phase === "start") {
      preview(window);
      return;
    }
    preview(undefined);
    if (phase === "cancel") {
      return;
    }
    setManual(true);
    pin(window.end);
    inputs.moveWindow(windowDuration(window), window.end);
  };
  function latest() {
    pin(undefined);
    setManual(false);
    preview(undefined);
    cancel();
  }
  function switchMode(next: boolean) {
    if (paper === next) {
      return;
    }
    if (running) {
      cancel();
    }
    setManual(false);
    preview(undefined);
    if (!next && session && !running) {
      onReplay(session.initial);
    }
    setPaper(next);
  }
  function change(update: Partial<FormValues>) {
    if ("lookback" in update) {
      setManual(false);
    }
    inputs.change(update);
  }
  function reset() {
    toggle(true);
    if (!paper) {
      latest();
    }
    inputs.resetFields();
  }
  function drag(next: PriceRange) {
    change({ low: priceText(next.low), high: priceText(next.high) });
  }
  const range = { low: Number(fields.low), high: Number(fields.high) };
  const problem = typeof input === "string" ? input : error;
  const interactive = session?.interactive ?? false;
  const profile =
    inputs.profile ?? profileMatch(fields, inputs.recommendations.book);
  const common = {
    fields,
    market: data.market,
    change,
    spot: profile ? (inputs.recommendations.book?.anchor ?? spot) : spot,
    onKeyDown: interactive || paper ? preventLiveSubmit : undefined,
  };
  const drawnRange =
    canSetRange && show && validRange(range) ? range : undefined;
  const onRangeChange = drawnRange ? drag : undefined;
  const activeSession = paper || running ? undefined : session;
  return {
    selection,
    presets: {
      ...inputs.recommendations,
      profile,
      choose: inputs.choose,
      paper,
    },
    timing: {
      minutes,
      paper,
      simulation: activeSession?.initial,
      overlayResult: activeSession?.result,
      snapshot: activeSession?.snapshot,
      manual,
      edit,
      end: pinned,
      draft,
      earliest: data.market.createdAt,
    },
    latest,
    drawnRange,
    onRangeChange,
    session,
    paper,
    switchMode,
    reset,
    show,
    toggle,
    canSetRange,
    common,
    fields,
    change,
    input,
    interactive,
    problem,
    submit: inputs.submit,
    running,
  };
}
function usePaperSelection(props: Props, paper: boolean) {
  const { data, initialPosition, onLookback } = props;
  const workspace = useRef<HTMLDivElement>(null);
  const book = usePaper();
  const positions = openForChart(book.positions, data.pool);
  const [id, pick] = useState<string | null | undefined>(initialPosition);
  const selected = paper ? chartSelection(positions, id) : undefined;
  const openedAt = selected?.openedAt;
  const selectedId = selected?.id;
  useEffect(() => {
    if (paper) {
      onLookback(paperMinutes(openedAt, Date.now()));
    }
  }, [paper, openedAt, onLookback]);
  useEffect(() => {
    if (paper && !book.ready) {
      return;
    }
    const url = new URL(window.location.href);
    if (paper) {
      url.searchParams.set("mode", "paper");
    } else {
      url.searchParams.delete("mode");
    }
    if (selectedId) {
      url.searchParams.set("position", selectedId);
    } else {
      url.searchParams.delete("position");
    }
    if (url.href !== window.location.href) {
      window.history.replaceState(null, "", url);
    }
  }, [paper, book.ready, selectedId]);
  function select(next: string | null) {
    pick(next);
    const chart = workspace.current?.querySelector(".chart-panel");
    if (next && chart && chart.getBoundingClientRect().top < 0) {
      chart.scrollIntoView({
        block: "start",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
    }
  }
  return { book, positions, selected, select, workspace };
}

function PositionInputs({
  form,
  data,
  tick,
  onOpened,
}: {
  form: ReturnType<typeof useSimulatorForm>;
  data: PoolChart;
  tick?: Tick;
  onOpened: (id: string) => void;
}) {
  const {
    common,
    change,
    fields,
    canSetRange,
    paper,
    input,
    timing,
    latest,
    interactive,
    problem,
    running,
  } = form;
  const allowImport = canSetRange && (paper || (!running && interactive));
  return (
    <>
      <div className="sim-deposit">
        <label htmlFor="lp-capital">Deposit</label>
        <div className="sim-input">
          <span>$</span>
          <input
            id="lp-capital"
            inputMode="decimal"
            max={maxCapital}
            min={0.01}
            onChange={(event) => change({ capital: event.target.value })}
            onKeyDown={common.onKeyDown}
            step="any"
            type="number"
            value={fields.capital}
          />
          <span>USD</span>
        </div>
        <TradingCosts change={change} fields={fields} />
        {Boolean(allowImport) && (
          <OrcaImport
            change={change}
            data={data}
            paper={paper}
            quote={
              paper
                ? (tick?.quoteUsd ??
                  data.market.quotePrice ??
                  data.quoteToken.price ??
                  0)
                : (form.session?.result.entryQuoteUsd ?? 0)
            }
          />
        )}
      </div>
      {canSetRange ? (
        <>
          <RangePresets {...form.presets} source={data.source} />
          <div className="bounds">
            <Bound {...common} side="low" />
            <Bound {...common} side="high" />
          </div>
        </>
      ) : (
        <div className="sim-full-range">
          <strong>
            <InfinityIcon aria-hidden="true" size={17} />
            Full range
          </strong>
          This pool provides liquidity across all prices.
        </div>
      )}
      {paper ? (
        <PaperControls
          data={data}
          input={input}
          onOpened={onOpened}
          tick={tick}
        />
      ) : (
        <>
          <Duration
            change={change}
            end={timing.draft?.end ?? timing.end}
            latest={latest}
            lookback={
              timing.draft ? windowDuration(timing.draft) : fields.lookback
            }
          />
          <RunControls
            canSetRange={canSetRange}
            interactive={interactive}
            invalid={typeof input === "string"}
            problem={problem}
            running={running}
          />
        </>
      )}
    </>
  );
}

export function Simulator(props: Props) {
  const { chart, data, tick, expanded } = props;
  const [sort, sortBy] = useReducer(nextSort, initialSort);
  const form = useSimulatorForm(props);
  const {
    timing,
    drawnRange,
    onRangeChange,
    session,
    paper,
    switchMode,
    reset,
    show,
    toggle,
    canSetRange,
    input,
    submit,
    running,
  } = form;
  const { book, positions, selected, select, workspace } = form.selection;
  function onChart(id: string) {
    switchMode(true);
    select(selected?.id === id ? null : id);
  }
  const backtestSummary = session?.interactive ? (
    <ReplaySummary
      overlay={
        Boolean(show) &&
        session.snapshot !== undefined &&
        session.result.effectiveRange !== null
      }
      result={session.result}
      updating={running}
    />
  ) : undefined;
  const summary = paper ? (
    <PaperSummary positions={positions} selected={selected} />
  ) : (
    backtestSummary
  );
  const range = selected ? undefined : drawnRange;
  return (
    <>
      <div className="pool-workspace" ref={workspace}>
        {chart(
          range,
          onRangeChange,
          { ...timing, paperPosition: selected },
          summary
        )}
        <form
          className="simulator"
          hidden={expanded}
          onSubmit={(event) => {
            event.preventDefault();
            if (!paper && typeof input !== "string" && !running) {
              submit();
            }
          }}
        >
          <FormHeader
            canSetRange={canSetRange}
            reset={reset}
            show={show}
            toggle={() => toggle(!show)}
            viewing={selected !== undefined}
          />
          <div className="sim-body">
            <fieldset aria-label="LP mode" className="sim-mode">
              <button
                aria-pressed={!paper}
                onClick={() => switchMode(false)}
                type="button"
              >
                Backtest
              </button>
              <button
                aria-pressed={paper}
                onClick={() => switchMode(true)}
                type="button"
              >
                Paper trading
              </button>
            </fieldset>
            {selected ? (
              <OpenPaperDetails
                position={selected}
                positions={positions}
                select={select}
              />
            ) : (
              <PositionInputs
                data={data}
                form={form}
                onOpened={select}
                tick={tick}
              />
            )}
          </div>
        </form>
      </div>
      {!expanded && (
        <PaperPositions
          book={book}
          onChart={onChart}
          pool={data.pool}
          selectedId={selected?.id}
          showLast={paper}
        />
      )}
      <PoolDailyStudy
        end={timing.end}
        fields={form.fields}
        hidden={expanded || paper}
        market={data.market}
        profile={form.presets.profile}
      />
      {session !== undefined && (
        <ReplayResults
          book={paper || running ? undefined : form.presets.book}
          choose={form.presets.choose}
          data={data}
          edit={form.change}
          fields={form.fields}
          hidden={expanded || paper}
          resize={(capital) => form.change({ capital })}
          result={session.result}
          snapshot={session.snapshot}
          updating={running}
        />
      )}
      {!running && session?.comparison !== undefined && (
        <PoolComparison
          comparison={session.comparison}
          data={data}
          hidden={expanded || paper}
          initial={session.initial}
          key={session.comparison.run}
          result={session.result}
          sort={sort}
          sortBy={sortBy}
        />
      )}
    </>
  );
}
