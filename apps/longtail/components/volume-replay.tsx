import type { SimulationResult } from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { ChevronDown } from "lucide-react";
import { rangePercent, usd, usdAmount } from "../lib/data";
import { coverageAtFees, type PairedMove } from "../lib/paired-history";
import { money } from "../lib/pnl-plot";
import { quoteCost } from "../lib/quote-cost";
import type { RollingInputs } from "../lib/rolling-coverage";
import { compareVolume } from "../lib/rolling-plan";
import { type Opportunity, volumeResult } from "../lib/volume-replay";
import { windowInsight } from "../lib/window-insight";
import { type CapControl, DailyCapInput } from "./daily-cap";
import { RollingSize, type RollingSizeControls } from "./rolling-size";
import "./volume-replay.css";

type Props = {
  sizing?: RollingSizeControls;
  rolling?: RollingInputs;
  paired?: readonly PairedMove[];
  selection: Partial<CapControl> & {
    percent?: number;
    set: (next?: number) => void;
  };
  result: SimulationResult;
  snapshot: ReplaySnapshot;
  opportunity: Opportunity;
};

function RollingComparison({
  comparison,
}: {
  comparison: NonNullable<ReturnType<typeof compareVolume>>;
}) {
  const { rolling, sensitivity } = comparison;
  const { capUsd, historical, medianActive } = sensitivity;
  return (
    <span className="volume-daily">
      <b>{rolling.days}-day scenarios</b> · Median time in range{" "}
      {rangePercent(medianActive)}. Both estimates spread volume evenly between
      daily closes using the replay’s average liquidity share.
      <br />
      <b>Capped at {usd(capUsd, true)}/day</b> · {rolling.covered} of{" "}
      {rolling.total} matched or beat holding after costs ({rolling.halfCovered}{" "}
      at half fees). Median vs. holding <b>{money(rolling.medianEdge)}</b>.{" "}
      {windowInsight(rolling.rows).profitable} made money. Median net{" "}
      {money(rolling.medianPnl)}.{" "}
      {rolling.limited !== undefined && (
        <span className="sim-warning">
          At {rolling.limited.percent}% active share, {rolling.limited.covered}{" "}
          of {rolling.total} match or beat holding.
        </span>
      )}
      <br />
      <b>Full daily volume</b> · {historical.covered} of {rolling.total} matched
      or beat holding. Median vs. holding <b>{money(historical.medianEdge)}</b>.{" "}
      {historical.aboveDeposit > 0 && (
        <span className="sim-warning">
          Estimated fees exceed the deposit in {historical.aboveDeposit} of{" "}
          {rolling.total} windows. Actual competition during spikes is unknown.
        </span>
      )}
    </span>
  );
}

function Coverage({
  selection,
  rolling,
  sizing,
  result,
  snapshot,
  coverage,
  opportunity,
  percent,
  fees,
}: Props & {
  coverage: NonNullable<ReturnType<typeof coverageAtFees>>;
  percent: number;
  fees: number;
}) {
  const unknown =
    quoteCost(result, snapshot, opportunity.rate)?.impactUsd === undefined;
  const comparison =
    rolling && opportunity.omittedMinutes === 0
      ? compareVolume(result, snapshot, rolling, {
          volumeUsd: opportunity.volume,
          feeBps: opportunity.rate,
          lpPercent: percent,
          plan: { mode: "capped", dailyLoss: true, cap: selection.cap },
        })
      : undefined;
  return (
    <>
      {comparison !== undefined && selection.setCap !== undefined && (
        <DailyCapInput
          cap={selection.cap}
          setCap={selection.setCap}
          summary={comparison.sensitivity}
        />
      )}
      <p className="volume-match">
        {comparison !== undefined && (
          <RollingComparison comparison={comparison} />
        )}
        <b>Fixed-fee stress test</b> · Fees and range stay fixed across{" "}
        {coverage.total} earlier {coverage.days}-day price moves. The LP matches
        holding after costs in <b>{coverage.covered}</b> scenarios at{" "}
        {usdAmount(fees)}, and <b>{coverage.halfCovered}</b> at half fees (
        {usdAmount(fees / 2)}). Median fees needed ·{" "}
        <b>{usdAmount(coverage.median)}</b>.
        {coverage.days > 1 && " Windows overlap."}
        {percent === 100 && (
          <span className="sim-warning">
            {" "}
            Gross fees assume no protocol cut.
          </span>
        )}
        {unknown === true && (
          <span className="sim-warning"> Price impact excluded.</span>
        )}
      </p>
      {comparison !== undefined && sizing !== undefined && (
        <RollingSize
          capital={result.capital}
          controls={sizing}
          costUsd={result.costUsd ?? 0}
          report={comparison.rolling}
        />
      )}
    </>
  );
}

export function VolumeReplay(props: Props) {
  const { selection, result, snapshot, opportunity, paired } = props;
  const observed = opportunity.lpPercent;
  const percent = selection.percent ?? observed ?? 100;
  const change = selection.set;
  if (!paired?.length) {
    return null;
  }
  const estimate = volumeResult(result, snapshot, opportunity, {
    retention: percent / 100,
  });
  const coverage =
    estimate && coverageAtFees(result, snapshot, paired, estimate.fees);
  if (!(estimate && coverage)) {
    return null;
  }
  return (
    <details className="volume-replay">
      <summary className="volume-preview">
        <b>Historical scenarios</b>
        <span className="volume-toggle">
          Test fees and sizing <ChevronDown aria-hidden size={14} />
        </span>
      </summary>
      <div className="volume-body">
        <p>
          Test different LP fee shares against past price moves. Daily closes
          can miss intraday range crossings.
        </p>
        <div className="volume-scenario">
          <label>
            Share kept by LPs <strong>{percent}%</strong>
            <input
              aria-label="Share of gross fees kept by LPs"
              aria-valuetext={`${percent} percent`}
              max={100}
              min={0}
              onChange={(event) => change(event.currentTarget.valueAsNumber)}
              step={
                observed !== undefined && !Number.isInteger(observed) ? 0.01 : 1
              }
              type="range"
              value={percent}
            />
          </label>
        </div>

        <Coverage
          {...props}
          coverage={coverage}
          fees={estimate.fees}
          percent={percent}
        />
      </div>
    </details>
  );
}
