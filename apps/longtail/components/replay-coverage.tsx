import type { SimulationResult } from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { ChartNoAxesCombined, Layers } from "lucide-react";
import { useMemo, useState } from "react";
import { holdingTone, usdAmount } from "../lib/data";
import { canThinDepth, depthSensitivity } from "../lib/depth-sensitivity";
import { largeFeeShare } from "../lib/fee-capacity";
import { money } from "../lib/pnl-plot";
import { depthCoverage } from "../lib/replay-coverage";
import "./replay-coverage.css";

export function ReplayCoverage({
  result,
  snapshot,
}: {
  result: SimulationResult;
  snapshot?: ReplaySnapshot;
}) {
  const { carriedMinutes, estimatedPriceMinutes } = result.coverage;
  const { count, maxGap } = depthCoverage(result, snapshot);
  const feeShare = largeFeeShare(result);
  const [inspect, toggle] = useState(false);
  const trials = useMemo(
    () => (inspect ? depthSensitivity(result, snapshot) : []),
    [inspect, result, snapshot]
  );
  return (
    <div className="replay-coverage">
      <div>
        <b>
          <ChartNoAxesCombined aria-hidden size={13} />
          Prices · {result.minutes.toLocaleString("en-US")} min
        </b>
        <span>
          {carriedMinutes === undefined
            ? "Reuse unknown"
            : `${carriedMinutes} reused`}
        </span>
        <span>{estimatedPriceMinutes} from pool balances</span>
      </div>
      <div>
        <b>
          <Layers aria-hidden size={13} /> Depth
        </b>
        {count > 0 ? (
          <>
            <span>
              {count} usable {count === 1 ? "sample" : "samples"}
            </span>
            <span>
              {maxGap === null
                ? "Gap unknown"
                : `${maxGap.toLocaleString("en-US")} min max gap`}
            </span>
          </>
        ) : (
          <span className="sim-warning">
            {result.helius.samples > 0 &&
            result.helius.zeroDepthSamples === result.helius.samples
              ? "No active liquidity at sampled slots"
              : "No usable depth samples"}
          </span>
        )}
      </div>
      <details className="coverage-guide">
        <summary>How to read the data</summary>
        <p>
          Holding uses the original tokens at the same prices as the LP. The
          chart compares them at the displayed LP marks. Only the LP pays the
          assumed round-trip costs. Differences use unrounded values, so the
          displayed totals can differ by a cent.
        </p>
        <p>
          When a minute has no direct price, the replay estimates it from the
          pool’s token balances or reuses the last known price. Either method
          can miss a move outside your range.
        </p>
        <p>
          Depth samples measure the active liquidity sharing fees. The max gap
          is the longest stretch without a usable sample, including gaps at
          entry and close. Changes during a gap can raise or lower your fee
          share.
        </p>
      </details>
      {canThinDepth(result, snapshot) && (
        <button
          aria-expanded={inspect}
          className="depth-test"
          onClick={() => toggle(!inspect)}
          type="button"
        >
          {inspect ? "Hide depth test" : "Test fewer samples"}
        </button>
      )}
      {trials.length > 0 && (
        <section aria-label="Depth sensitivity" className="depth-sensitivity">
          <dl>
            {trials.map(({ fees, margin, count: samples }) => (
              <div key={samples}>
                <dt>
                  {samples === 1 ? "Entry depth only" : `${samples} samples`}
                </dt>
                <dd>{usdAmount(fees)} in fees</dd>
                <dd className={holdingTone(margin, result.capital)}>
                  {money(margin)} vs. holding
                </dd>
              </div>
            ))}
          </dl>
          <p>
            Same prices and volume with every depth sample, every other sample,
            then entry depth alone. This shows how sampling affects fees. Unseen
            changes can have a larger effect.
          </p>
        </section>
      )}
      {feeShare !== undefined && (
        <span className="sim-warning">
          Estimated share of recorded LP fees · {feeShare}. The replay assumes
          unchanged volume. A deposit this large could change it.
        </span>
      )}
    </div>
  );
}
