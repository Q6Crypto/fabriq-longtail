import type { SimulationResult } from "@fabriq/ranchlab-contracts";
import {
  type ReplaySnapshot,
  replay,
  restoreReplay,
} from "@fabriq/ranchlab-contracts/replay";

// Thin only the depth series. The opening deposit, end marks, minute
// prices and indexed fees stay fixed. Depth always comes from a prior slot.
export function canThinDepth(
  result: SimulationResult,
  snapshot?: ReplaySnapshot
): snapshot is ReplaySnapshot {
  return (
    !!snapshot &&
    result.start === snapshot.start &&
    result.end === snapshot.end &&
    snapshot.samples.length >= 6 &&
    snapshot.samples[0].slot === 0 &&
    snapshot.samples.every(
      (s, i) =>
        (i === 0 || s.slot > snapshot.samples[i - 1].slot) &&
        (result.model === "bins" ? (s.binValue ?? 0) : (s.liquidity ?? 0)) > 0
    )
  );
}
export function depthSensitivity(
  result: SimulationResult,
  snapshot?: ReplaySnapshot
) {
  if (!canThinDepth(result, snapshot)) {
    return [];
  }
  const { market, data } = restoreReplay(snapshot);
  const { pool, range, capital, costUsd, minutes } = result;
  const { samples } = snapshot;
  const settings = { pool, range, capital, costUsd, minutes };
  function scenario(stride: number) {
    const coarse = samples.map((sample, i) => {
      const previous = samples[i - (i % stride)];
      return {
        ...sample,
        liquidity: previous.liquidity,
        binValue: previous.binValue,
      };
    });
    const outcome = replay(settings, market, {
      history: data.history,
      helius: { ...data.helius, samples: coarse },
    });
    return {
      fees: outcome.fees,
      margin: outcome.finalValue - outcome.holdValue,
      count: Math.ceil(samples.length / stride),
    };
  }
  return [
    {
      fees: result.fees,
      margin: result.finalValue - result.holdValue,
      count: samples.length,
    },
    scenario(2),
    scenario(samples.length),
  ];
}
