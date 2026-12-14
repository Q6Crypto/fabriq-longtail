import type { SimulationResult } from "@fabriq/longtail-contracts";
import { useState } from "react";
import { tone, usd } from "../lib/data";
import { money } from "../lib/pnl-plot";
import { stressSize } from "../lib/range-outcomes";
import type { Recommendations } from "../lib/range-recommendations";
import { duration, type FormValues, roundTripCost } from "../lib/simulation";

export type SizingProps = {
  fields: FormValues;
  resize: (capital: string) => void;
};

export function StressSizing({
  result,
  adverse,
  book,
  fields,
  resize,
}: SizingProps & {
  book: Recommendations;
  result: SimulationResult;
  adverse: number;
}) {
  const [budget, setBudget] = useState("");
  const fixed = Number(fields.overhead || 0);
  const amount = stressSize({
    adverse,
    capital: result.capital,
    budget: Number(budget),
    fixed,
    costUsd: result.costUsd ?? 0,
  });
  const current =
    Number(fields.capital) === result.capital &&
    (result.costUsd ?? 0) === roundTripCost(fields);
  const applied = amount === result.capital;
  const action = applied ? "Applied" : "Use deposit";
  return (
    <details className="risk-size">
      <summary>
        {book.source} stress test ·{" "}
        <b className={tone(adverse)}>{money(adverse)}</b> on a{" "}
        {(100 * book.closeDrawdown).toFixed(2)}% drop{" "}
        <span>Size by loss budget</span>
      </summary>
      <p>
        Replay the largest peak-to-trough decline in traded closes over the{" "}
        {duration(book.windowMinutes)} before entry. Hold the quote price flat,
        earn no fees and include the selected costs. Actual losses can be
        larger.
      </p>
      <div className="risk-order">
        <label htmlFor="loss-budget">Loss budget (USD)</label>
        <input
          id="loss-budget"
          inputMode="decimal"
          min="0.01"
          onChange={(event) => setBudget(event.target.value)}
          placeholder="e.g. 25"
          step="any"
          type="number"
          value={budget}
        />
        <button
          disabled={amount === undefined || !current || applied}
          onClick={() => {
            if (amount !== undefined) {
              resize(String(amount));
            }
          }}
          type="button"
        >
          {action}
          {amount !== undefined && ` · ${usd(amount)}`}
        </button>
        {amount === undefined && budget !== "" && (
          <output>
            No deposit fits this scenario. Check the budget and fixed costs.
          </output>
        )}
      </div>
    </details>
  );
}
