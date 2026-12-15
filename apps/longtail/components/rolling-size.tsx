import { Shield } from "lucide-react";
import { usdAmount } from "../lib/data";
import { type RollingBudgetReport, rollingBudget } from "../lib/rolling-budget";
import type { RollingReport } from "../lib/rolling-coverage";
import "./rolling-size.css";

export type RollingSizeControls = {
  budget: string;
  fixedUsd: number;
  setBudget: (budget: string) => void;
  resize: (amount: string) => void;
  invalid?: boolean;
};
type Props = {
  report: RollingReport;
  capital: number;
  costUsd: number;
  controls: RollingSizeControls;
};

function SizeChoice({
  name,
  scenario,
  controls,
  capital,
}: {
  name: string;
  scenario: RollingBudgetReport["tail"];
  controls: RollingSizeControls;
  capital: number;
}) {
  const { deposit, loss, exceeded } = scenario;
  const applied = deposit === capital;
  return (
    <div className="roll-choice">
      <span>
        {name} loss <b>{usdAmount(loss)}</b>
      </span>
      {deposit !== undefined ? (
        <button
          aria-label={`${applied ? "Applied" : "Apply"} ${usdAmount(deposit)} deposit for ${name.toLowerCase()} loss`}
          disabled={applied || controls.invalid}
          onClick={() => controls.resize(deposit.toFixed(2))}
          type="button"
        >
          {applied ? "Applied" : "Use"} {usdAmount(deposit)}{" "}
          <span>
            · {exceeded} {exceeded === 1 ? "window" : "windows"} over
          </span>
        </button>
      ) : (
        <span>No size available</span>
      )}
    </div>
  );
}

export function RollingSize({ report, capital, costUsd, controls }: Props) {
  const { budget, fixedUsd } = controls;
  const risk = rollingBudget(report, {
    capital,
    costUsd,
    fixedUsd,
    budgetUsd: Number(budget),
  });
  return (
    <section
      aria-label={`${report.days}-day loss budget`}
      className="rolling-size"
    >
      <div className="roll-size-controls">
        <label>
          <span>
            <Shield aria-hidden size={14} />
            {report.days}d loss budget
          </span>
          <span className="roll-amount">
            $
            <input
              aria-label={`${report.days}-day loss budget (USD)`}
              inputMode="decimal"
              min="0.01"
              onChange={(event) =>
                controls.setBudget(event.currentTarget.value)
              }
              placeholder="25"
              step="0.01"
              type="number"
              value={budget}
            />
          </span>
        </label>
        {risk ? (
          <>
            <SizeChoice
              capital={capital}
              controls={controls}
              name="95th percentile"
              scenario={risk.tail}
            />
            <SizeChoice
              capital={capital}
              controls={controls}
              name="Worst observed"
              scenario={risk.worst}
            />
          </>
        ) : (
          <span>Enter a positive loss budget in USD.</span>
        )}
      </div>
      {risk !== undefined && (
        <div aria-live="polite" className="roll-exposure">
          At {usdAmount(capital)},{" "}
          <b>
            {risk.exceeded} of {risk.total}
          </b>{" "}
          windows exceeded the budget at a daily close without LP fees.{" "}
          <b>{risk.closedOver}</b> ended over budget after estimated fees.
        </div>
      )}
      {controls.invalid === true && (
        <div>Correct the setup before applying a size.</div>
      )}
      {risk !== undefined && risk.budgetUsd <= fixedUsd && (
        <div>The budget must exceed fixed costs of {usdAmount(fixedUsd)}.</div>
      )}
      <details>
        <summary>How sizing works · No fee income assumed</summary>
        <p>
          For each {report.days}-day window, we measure the largest loss from
          the deposit at entry or a daily close, including one round trip. We
          sort the losses and use the first value at or above the 95th
          percentile. “Over” counts those still above budget at the proposed
          size.
        </p>
        <p>
          Applying a size updates the deposit across the page. Fixed costs stay
          constant and swap costs scale with the deposit. Changing volume
          affects the after-fee count only. Intraday losses, future losses and
          actual trading costs can be higher.
        </p>
      </details>
    </section>
  );
}
