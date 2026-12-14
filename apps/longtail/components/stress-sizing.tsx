import type { SimulationResult } from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { ChevronDown, Shield } from "lucide-react";
import { useState } from "react";
import { tone, usd } from "../lib/data";
import { money } from "../lib/pnl-plot";
import { edgeScenario, stressSize } from "../lib/range-outcomes";
import type { Recommendations } from "../lib/range-recommendations";
import { duration, type FormValues, roundTripCost } from "../lib/simulation";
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
  const [budget, setBudget] = useState(initialBudget);
  const [move, setMove] = useState(0);
  const scenario = edgeScenario(
    result,
    snapshot,
    book.closeDrawdown,
    move / 100
  );
  if (
    scenario?.adverse === undefined ||
    !scenario.inventory ||
    book.asOf > result.start
  ) {
    return null;
  }
  const { adverse, inventory } = scenario;
  const fixed = Number(fields.overhead || 0);
  const current =
    Number(fields.capital) === result.capital &&
    Number(fields.low) === result.range?.low &&
    Number(fields.high) === result.range?.high &&
    (result.costUsd ?? 0) === roundTripCost(fields);
  const amount = current
    ? stressSize({
        adverse,
        capital: result.capital,
        budget: Number(budget),
        fixed,
        costUsd: result.costUsd ?? 0,
      })
    : undefined;
  const applied = amount === result.capital;
  const noLossRate = -adverse - fixed <= 1e-10 * result.capital;
  return (
    <details className="risk-size">
      <summary>
        <span className="stress-title">
          <Shield aria-hidden size={15} /> Size by loss budget{" "}
          <ChevronDown aria-hidden size={15} />
        </span>
        <span className="stress-quote">
          <span>
            {baseSymbol} −{(100 * book.closeDrawdown).toFixed(2)}% ·{" "}
            {quoteSymbol} {shift(move)}
          </span>
          <b className={tone(adverse)}>{money(adverse)}</b>
        </span>
        <span className="stress-context">
          No fees earned ·{" "}
          {result.costUsd ? "Costs included" : "Costs set to zero"}
        </span>
      </summary>
      <p>
        {baseSymbol} repeats its largest peak-to-trough drop in USD closes over
        the {duration(book.windowMinutes)} before entry ({book.source}). Change{" "}
        {quoteSymbol} independently. Actual losses can be larger.
      </p>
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
      <p className="stress-inventory">
        {inventory.base === 0 && (
          <>At these prices the position holds only {quoteSymbol}.</>
        )}
        {inventory.quote === 0 && (
          <>At these prices the position holds only {baseSymbol}.</>
        )}
        {inventory.base > 0 && inventory.quote > 0 && (
          <>At these prices the position holds both tokens.</>
        )}
      </p>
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
          {amount !== undefined && <b>{usd(amount)}</b>}
        </button>
      </div>
      <SizeFeedback
        current={current}
        invalid={amount === undefined && budget !== ""}
        noLossRate={noLossRate}
        quote={quoteSymbol}
      />
    </details>
  );
}
