import type { SimulationResult } from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { ChartNoAxesCombined, Layers } from "lucide-react";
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
    </div>
  );
}
