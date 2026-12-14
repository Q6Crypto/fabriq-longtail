import type { SimulationResult } from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { ChevronDown, Shield } from "lucide-react";
import { useState } from "react";
import { tone, usdAmount } from "../lib/data";
import { money } from "../lib/pnl-plot";
import { edgeScenario, stressSize } from "../lib/range-outcomes";
import type { Recommendations } from "../lib/range-recommendations";
import { duration, type FormValues, roundTripCost } from "../lib/simulation";
import { type DropChoice, stressDrop } from "../lib/stress-drop";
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
  const { value, input, frequency, daily, worst } = drop;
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
        <button
          aria-pressed={!(worst || custom)}
          onClick={() => select("observed")}
          type="button"
        >
          Observed · {(book.closeDrawdown * 100).toFixed(2)}%
        </button>
        {daily !== undefined && (
          <button
            aria-pressed={worst}
            onClick={() => select("worst")}
            type="button"
          >
            Worst 24h · {(daily.worst * 100).toFixed(2)}%
          </button>
        )}
      </div>
      {value === undefined && (
        <output className="sim-warning">Enter a drop from 0.1% to 99%.</output>
      )}
      <p>
        Observed uses the largest drop from a prior {book.source} close in the
        pre-entry window ({duration(book.windowMinutes)}).
      </p>
      {frequency !== undefined && (
        <p className="stress-frequency">
          <b>
            {frequency.matches} of {frequency.total} prior days
          </b>{" "}
          {value === 0 ? "fell" : "fell at least this much"} from close to close
          on CoinGecko.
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
  initialBudget,
  adverse,
}: Pick<SizingProps, "fields" | "resize"> & {
  result: SimulationResult;
  quote: string;
  initialBudget: string;
  adverse?: number;
}) {
  const [budget, setBudget] = useState(initialBudget);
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

export function StressSizing({
  result,
  snapshot,
  book,
  fields,
  resize,
  baseSymbol = "Base",
  quoteSymbol = "Quote",
  initialBudget = "",
}: SizingProps & {
  book: Recommendations;
  result: SimulationResult;
  snapshot: ReplaySnapshot;
  initialBudget?: string;
}) {
  const [move, setMove] = useState(0);
  const [choice, select] = useState<DropChoice>("observed");
  const drop = stressDrop(choice, book);
  if (!result.range || book.asOf > result.start) {
    return null;
  }
  const scenario = edgeScenario(result, snapshot, drop.value, move / 100);
  const adverse = scenario?.adverse;
  const inventory = scenario?.inventory;
  return (
    <details className="risk-size">
      <summary>
        <span className="stress-title">
          <Shield aria-hidden size={15} /> Size by loss budget{" "}
          <ChevronDown aria-hidden size={15} />
        </span>
        <span className="stress-quote">
          <span>
            {baseSymbol}{" "}
            {drop.value === undefined
              ? "—"
              : `−${(100 * drop.value).toFixed(2)}%`}{" "}
            · {quoteSymbol} {shift(move)}
          </span>
          {adverse !== undefined && (
            <b className={tone(adverse)}>{money(adverse)}</b>
          )}
        </span>
        <span className="stress-context">
          No fees earned ·{" "}
          {result.costUsd ? "Costs included" : "Costs set to zero"}
        </span>
      </summary>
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
      <BudgetControls
        adverse={adverse}
        fields={fields}
        initialBudget={initialBudget}
        quote={quoteSymbol}
        resize={resize}
        result={result}
      />
    </details>
  );
}
