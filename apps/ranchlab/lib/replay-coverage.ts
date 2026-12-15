import type { PriceRange, SimulationResult } from "@fabriq/ranchlab-contracts";
import type { ReplaySnapshot } from "@fabriq/ranchlab-contracts/replay";

export function depthCoverage(
  result: Pick<SimulationResult, "start" | "end" | "model" | "helius">,
  snapshot?: Pick<ReplaySnapshot, "start" | "end" | "samples">
) {
  if (
    !snapshot ||
    snapshot.start !== result.start ||
    snapshot.end !== result.end
  ) {
    return { count: result.helius.depthSamples, maxGap: null };
  }
  // Replay slots are minute indices. Only positive depth supports fee
  // attribution. Price-only samples and known zero liquidity stay distinct
  // in the account summary and neither breaks a gap in usable depth.
  const minutes = (result.end - result.start) / 60_000;
  const usable = new Set<number>();
  for (const sample of snapshot.samples) {
    const { slot } = sample;
    const depth = result.model === "bins" ? sample.binValue : sample.liquidity;
    if (
      Number.isInteger(slot) &&
      slot >= 0 &&
      slot <= minutes &&
      typeof depth === "number" &&
      Number.isFinite(depth) &&
      depth > 0
    ) {
      usable.add(slot);
    }
  }
  let last = 0;
  let longest = 0;
  for (const minute of [...usable].sort((a, b) => a - b)) {
    longest = Math.max(longest, minute - last);
    last = minute;
  }
  return {
    count: usable.size,
    maxGap: usable.size ? Math.max(longest, minutes - last) : null,
  };
}

export function widthAtAnchor(range: PriceRange | null, anchor: number) {
  if (!(range && anchor > 0 && Number.isFinite(anchor))) {
    return "—";
  }
  return `${(((range.high - range.low) / anchor) * 100).toFixed(2)}%`;
}
