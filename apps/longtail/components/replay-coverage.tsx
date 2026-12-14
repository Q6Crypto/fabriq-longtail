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
      <div title="Carried minutes reuse the last price. Reserve estimates use the pool balances.">
        <b>
          <ChartNoAxesCombined aria-hidden size={13} />
          Prices · {result.minutes.toLocaleString("en-US")} min
        </b>
        <span>{carriedMinutes ?? "Unknown"} carried</span>
        <span>
          {estimatedPriceMinutes} reserve{" "}
          {estimatedPriceMinutes === 1 ? "estimate" : "estimates"}
        </span>
      </div>
      <div title="Longest interval between positive depth readings, including the gaps at entry and close.">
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
