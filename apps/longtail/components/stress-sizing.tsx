import type { SimulationResult } from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { ChevronDown, Shield } from "lucide-react";
import { useMemo, useState } from "react";
import type { ScenarioControl } from "../app/example/scenario";
import { pct, tone, usdAmount } from "../lib/data";
import { pairedOutcomes } from "../lib/paired-history";
import { money } from "../lib/pnl-plot";
import { edgeScenario, stressSize } from "../lib/range-outcomes";
import {
  type Recommendations,
  recommendationWindow,
  stressDays,
  stressHorizon,
} from "../lib/range-recommendations";
import { duration, type FormValues, roundTripCost } from "../lib/simulation";
import { stressDistribution } from "../lib/stress-distribution";
import { type DropChoice, stressDrop } from "../lib/stress-drop";
import { LossHistory } from "./loss-history";
import { type PairedChoice, PairedSizing } from "./paired-sizing";
import "./stress-sizing.css";

export type SizingProps = {
  fields: FormValues;
  resize: (capital: string) => void;
  baseSymbol?: string;
  quoteSymbol?: string;
};

function shift(percent: number) {
  if (!percent) {
    return "0%";
  }
  return `${percent > 0 ? "+" : "−"}${Math.abs(percent)}%`;
}

function dropSource(
  { active, worstDay }: ReturnType<typeof stressDrop>,
  book: Recommendations
) {
  const days = book.stress?.days ?? 1;
  if (active === "intraday" && worstDay !== undefined) {
    const date = new Date(worstDay).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
    return days === 1
      ? `Worst drop from open to low in the prior ${stressDays} days, on ${date} UTC.`
      : `Worst ${days}-day drop from the opening price to the lowest low in the prior ${stressDays} days. This window opened on ${date} UTC.`;
  }
  if (active === "worst") {
    return days === 1
      ? "Worst drop between consecutive UTC closes over the prior 30 days."
      : `Worst ${days}-day drop between UTC closes in the prior ${stressDays} days.`;
  }
  if (active === "tail") {
    return days === 1
      ? "95th percentile of open-to-low moves on traded days before entry."
      : `95th percentile of ${days}-day open-to-low moves before entry.`;
  }
  if (active === "observed") {
    return `Largest decline from an earlier ${book.source} close over the ${duration(book.windowMinutes)} before entry.`;
  }
  return;
}

function period(days: number, n: number) {
  const unit = days === 1 ? "day" : `${days}-day window`;
  return `${unit}${n === 1 ? "" : "s"}`;
}

function DropControls({
  drop,
  book,
  base,
  select,
  custom,
}: {
  drop: ReturnType<typeof stressDrop>;
  book: Recommendations;
  base: string;
  select: (choice: DropChoice) => void;
  custom: boolean;
}) {
  const { value, input, frequency, intraday, worst, active } = drop;
  const description = dropSource(drop, book);
  const days = book.stress?.days ?? 1;
  return (
    <div className="stress-drop">
      <label>
        {base} price drop in USD (%)
        <input
          aria-invalid={value === undefined}
          inputMode="decimal"
          max={custom ? 99 : 100}
          min={custom ? 0.1 : 0}
          onChange={(event) => select({ custom: event.target.value })}
          step="any"
          type="number"
          value={input}
        />
      </label>
      <div className="stress-shortcuts">
        {intraday !== undefined && (
          <button
            aria-pressed={active === "intraday"}
            onClick={() => select("intraday")}
            type="button"
          >
            {days === 1 ? "Daily" : `${days}d`} low{" "}
            <b>{(intraday * 100).toFixed(2)}%</b>
          </button>
        )}
        {worst !== undefined && (
          <button
            aria-pressed={active === "worst"}
            onClick={() => select("worst")}
            type="button"
          >
            {days === 1 ? "Daily" : `${days}d`} close{" "}
            <b>{(worst * 100).toFixed(2)}%</b>
          </button>
        )}
        <button
          aria-pressed={active === "observed"}
          onClick={() => select("observed")}
          type="button"
        >
          Recent <b>{(book.closeDrawdown * 100).toFixed(2)}%</b>
        </button>
      </div>
      {value === undefined && (
        <output className="sim-warning">Enter a drop from 0.1% to 99%.</output>
      )}
      {description !== undefined && <p>{description}</p>}
      {frequency !== undefined && (
        <p className="stress-frequency">
          <b>
            {frequency.matches} of {frequency.total} {days === 1 && "traded "}
            {period(days, frequency.total)}
          </b>{" "}
          {value === 0 ? "fell" : "fell at least this much"} from{" "}
          {active === "worst" ? "close to close" : "open to low"} on CoinGecko
          {active !== "worst" &&
            active !== "intraday" &&
            ` in the prior ${stressDays} days`}
          .
        </p>
      )}
    </div>
  );
}

function SizeFeedback({
  current,
  noLossRate,
  invalid,
  quote,
}: {
  current: boolean;
  noLossRate: boolean;
  invalid: boolean;
  quote: string;
}) {
  if (!current) {
    return <output>Finish editing the setup before applying a size.</output>;
  }
  if (noLossRate) {
    return (
      <output>
        This scenario has no added loss per dollar. Choose a lower {quote} price
        to size by loss.
      </output>
    );
  }
  return invalid ? (
    <output>
      No deposit fits this scenario. Check the budget and fixed costs.
    </output>
  ) : null;
}

function BudgetControls({
  result,
  fields,
  resize,
  quote,
  budget,
  setBudget,
  adverse,
}: Pick<SizingProps, "fields" | "resize"> & {
  result: SimulationResult;
  quote: string;
  budget: string;
  setBudget: (value: string) => void;
  adverse?: number;
}) {
  const fixed = Number(fields.overhead || 0);
  const current =
    Number(fields.capital) === result.capital &&
    Number(fields.low) === result.range?.low &&
    Number(fields.high) === result.range?.high &&
    (result.costUsd ?? 0) === roundTripCost(fields);
  const amount =
    current && adverse !== undefined
      ? stressSize({
          adverse,
          capital: result.capital,
          budget: Number(budget),
          fixed,
          costUsd: result.costUsd ?? 0,
        })
      : undefined;
  const applied = amount === result.capital;
  return (
    <>
      <div className="risk-order">
        <label>
          Loss budget (USD)
          <input
            inputMode="decimal"
            min="0.01"
            onChange={(event) => setBudget(event.target.value)}
            placeholder="e.g. 25"
            step="any"
            type="number"
            value={budget}
          />
        </label>
        <button
          disabled={amount === undefined || applied}
          onClick={() => {
            if (amount !== undefined) {
              resize(String(amount));
            }
          }}
          type="button"
        >
          {applied ? "Applied" : "Use deposit"}
          {amount !== undefined && <b>{usdAmount(amount)}</b>}
        </button>
      </div>
      {adverse !== undefined && (
        <SizeFeedback
          current={current}
          invalid={amount === undefined && budget !== ""}
          noLossRate={-adverse - fixed <= 1e-10 * result.capital}
          quote={quote}
        />
      )}
    </>
  );
}

function useStressSettings(control?: ScenarioControl) {
  const [local, update] = useState({
    paired: undefined as PairedChoice | undefined,
    move: 0,
    budget: "",
    choice: "intraday" as DropChoice,
  });
  const { move, budget, choice, paired } = control?.value ?? local;
  const change = (patch: Partial<typeof local>) => {
    if (control) {
      control.change(patch);
    } else {
      update((current) => ({ ...current, ...patch }));
    }
  };
  return {
    move,
    paired,
    pair: (value?: PairedChoice) => change({ paired: value }),
    budget,
    choice,
    setMove: (value: number) => change({ move: value }),
    setBudget: (value: string) => change({ budget: value }),
    select: (value: DropChoice) => change({ choice: value }),
  };
}
const minimumPaired = 20;
function useScenarios(
  {
    result,
    snapshot,
    book,
    quoteSymbol,
  }: {
    result: SimulationResult;
    snapshot: ReplaySnapshot;
    book: Recommendations;
    quoteSymbol: string;
  },
  { budget, paired, choice, move }: ReturnType<typeof useStressSettings>
) {
  const joint = useMemo(
    () =>
      book.paired && book.paired.length >= minimumPaired
        ? pairedOutcomes(
            result,
            snapshot,
            book.paired,
            Math.max(0, Number(budget) || 0)
          )
        : undefined,
    [result, snapshot, book.paired, budget]
  );
  const jointChoice = joint && paired ? joint[paired] : undefined;
  const history = useMemo(
    () =>
      Number(budget) > 0
        ? stressDistribution({
            result,
            snapshot,
            book,
            budget: Number(budget),
            quoteChange: move / 100,
          })
        : undefined,
    [result, snapshot, book, budget, move]
  );
  const drop = stressDrop(choice, book);
  const scenario = edgeScenario(result, snapshot, drop.value, move / 100);
  const adverse = jointChoice ? -jointChoice.loss : scenario?.adverse;
  const inventory = scenario?.inventory;
  const preview = jointChoice ? joint : history;
  const label = jointChoice
    ? `${pct(jointChoice.base * 100)} · ${quoteSymbol} ${pct(jointChoice.quote * 100)}`
    : `${drop.value === undefined ? "—" : `−${(drop.value * 100).toFixed(2)}%`} · ${quoteSymbol} ${shift(move)}`;

  return {
    days: stressHorizon(result.minutes),
    label,
    jointChoice,
    joint,
    preview,
    drop,
    history,
    adverse,
    inventory,
  };
}

function SizeSummary({
  baseSymbol,
  scenarios,
  budget,
  costUsd,
}: {
  baseSymbol: string;
  scenarios: ReturnType<typeof useScenarios>;
  budget: string;
  costUsd?: number;
}) {
  const { label, jointChoice, drop, preview, adverse, days } = scenarios;
  const total = drop.frequency?.total;
  return (
    <summary>
      <span className="stress-title">
        <Shield aria-hidden size={15} /> Size by loss budget{" "}
        <ChevronDown aria-hidden size={15} />
      </span>
      <span className="stress-quote">
        <span>
          {baseSymbol} {label}
        </span>
        {adverse !== undefined && (
          <b className={tone(adverse)}>{money(adverse)}</b>
        )}
      </span>
      <span className="stress-context">
        {jointChoice !== undefined && `${days}d paired closes · `}
        {jointChoice === undefined &&
          drop.active === "intraday" &&
          total !== undefined &&
          `Worst of ${total} ${period(days, total)} · `}
        {jointChoice === undefined &&
          drop.active === "observed" &&
          "Recent closes · "}
        {jointChoice === undefined &&
          drop.active === "tail" &&
          `${days}d 95th percentile · `}
        {jointChoice === undefined &&
          drop.active === "worst" &&
          `${days}d close · `}
        No LP fees · {costUsd ? "After costs" : "Zero costs"}
      </span>
      {preview !== undefined && Number(budget) > 0 && (
        <span className="stress-breaches">
          {preview.exceeded} of {preview.total} CoinGecko moves exceed{" "}
          {usdAmount(Number(budget))}
        </span>
      )}
    </summary>
  );
}

function HistoryNote({
  book,
  minutes,
  scenarios,
}: {
  book: Recommendations;
  minutes: number;
  scenarios: ReturnType<typeof useScenarios>;
}) {
  const { days, jointChoice } = scenarios;
  const count = book.stress?.intraday.length;
  const sparse = !jointChoice && count !== undefined && count < 20;
  const fewPaired =
    book.paired !== undefined && book.paired.length < minimumPaired;
  return (
    <>
      {book.stress !== undefined && minutes !== days * 1440 && (
        <p>
          Daily history rounds {duration(minutes)} up to {duration(days * 1440)}
          .
        </p>
      )}
      {book.stress !== undefined && days > 1 && (
        <p>
          {days}-day windows start one day apart and can overlap. They share
          price moves. We skip windows with missing trades.
        </p>
      )}
      {!book.stress && days > 1 && (
        <p className="sim-warning">
          No complete {days}-day CoinGecko windows available. Recent uses the
          closes before entry.
        </p>
      )}
      {Boolean(sparse) && count !== undefined && (
        <p className="sim-warning">
          Only {count} {period(days, count)} available. With fewer than 20
          observations the 95th percentile equals the worst loss.
        </p>
      )}
      {Boolean(fewPaired) && (
        <p>
          Paired closes need {minimumPaired} matching windows. Found{" "}
          {book.paired?.length}.
        </p>
      )}
    </>
  );
}

export function StressSizing({
  control,
  result,
  snapshot,
  book,
  fields,
  resize,
  baseSymbol = "Base",
  quoteSymbol = "Quote",
}: SizingProps & {
  book: Recommendations;
  result: SimulationResult;
  snapshot: ReplaySnapshot;
  control?: ScenarioControl;
}) {
  const settings = useStressSettings(control);
  const { move, budget, choice, setMove, setBudget, select, paired, pair } =
    settings;
  const scenarios = useScenarios(
    { result, snapshot, book, quoteSymbol },
    settings
  );
  const { jointChoice, joint, drop, history, adverse, inventory, days } =
    scenarios;
  if (
    !result.range ||
    book.asOf > result.start ||
    book.windowMinutes !== recommendationWindow(result.minutes).windowMinutes ||
    (book.stress && (book.stress.days ?? 1) !== days)
  ) {
    return null;
  }
  const id = control ? "budget" : undefined;
  return (
    <details className="risk-size" id={id}>
      <SizeSummary
        baseSymbol={baseSymbol}
        budget={budget}
        costUsd={result.costUsd}
        scenarios={scenarios}
      />
      {joint !== undefined && (
        <fieldset aria-label="Loss scenarios" className="stress-modes">
          <button
            aria-pressed={paired === undefined}
            onClick={() => pair()}
            type="button"
          >
            {days === 1 ? "Daily lows" : `${days}d lows`}
          </button>
          <button
            aria-pressed={paired !== undefined}
            onClick={() => pair("tail")}
            type="button"
          >
            Paired closes
          </button>
        </fieldset>
      )}
      <HistoryNote book={book} minutes={result.minutes} scenarios={scenarios} />
      {joint !== undefined && paired !== undefined ? (
        <PairedSizing
          base={baseSymbol}
          book={joint}
          budget={Number(budget)}
          choose={pair}
          selected={paired}
        />
      ) : (
        <>
          <DropControls
            base={baseSymbol}
            book={book}
            custom={typeof choice === "object"}
            drop={drop}
            select={select}
          />
          <fieldset className="stress-moves">
            <legend>{quoteSymbol} price change in USD</legend>
            {[-10, 0, 10].map((percent) => (
              <button
                aria-pressed={move === percent}
                key={percent}
                onClick={() => setMove(percent)}
                type="button"
              >
                {shift(percent)}
              </button>
            ))}
          </fieldset>
          {inventory !== undefined && (
            <p className="stress-inventory">
              {inventory.base === 0 && (
                <>At these prices the position holds only {quoteSymbol}.</>
              )}
              {inventory.quote === 0 && (
                <>At these prices the position holds only {baseSymbol}.</>
              )}
              {inventory.base > 0 && inventory.quote > 0 && (
                <>At these prices the position holds both tokens.</>
              )}{" "}
              Actual losses can be larger.
            </p>
          )}
        </>
      )}
      <BudgetControls
        adverse={adverse}
        budget={budget}
        fields={fields}
        quote={quoteSymbol}
        resize={resize}
        result={result}
        setBudget={setBudget}
      />
      {jointChoice === undefined && history !== undefined && (
        <LossHistory
          base={baseSymbol}
          budget={Number(budget)}
          history={history}
          select={() => select("tail")}
          selected={drop.active === "tail"}
        />
      )}
    </details>
  );
}
