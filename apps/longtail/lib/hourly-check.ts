import {
  intervalMs,
  type PoolCandles,
  type SimulationResult,
} from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { SOL_MARKET } from "./paired-history";
import type { Profile } from "./range-recommendations";
import { hourlyExposure, hourlyHistory } from "./refit-history";
import { stressPosition } from "./stress-distribution";

// Keep the replay's actual position, so a change in the training set cannot
// be mistaken for a difference in how we price one hour of trading.
export function hourlyCheck(
  snapshot: ReplaySnapshot,
  outcomes: readonly { name: Profile; result: SimulationResult }[],
  history: {
    pool: { address: string; base: string };
    assetPages: PoolCandles[];
    solPages: PoolCandles[];
  }
) {
  const { start, end } = snapshot;
  if (start % intervalMs["1h"] !== 0 || end - start !== intervalMs["1d"]) {
    throw new Error("Expected one hour-aligned replay day");
  }
  const asset = hourlyHistory(history.assetPages, history.pool, end, 2);
  const sol = hourlyHistory(history.solPages, SOL_MARKET, end, 2);
  if (sol.slice(-25).some((c) => c.volume <= 0)) {
    throw new Error("Missing SOL quote for hourly check");
  }
  const checks = {} as Record<
    Profile,
    { eligibleVolume: number; active: number }
  >;
  for (const { name, result } of outcomes) {
    const position = stressPosition(result, snapshot);
    if (!position || result.pool !== history.pool.address) {
      throw new Error("Hourly check position mismatch");
    }
    const { eligibleVolume, active } = hourlyExposure(position, 24, {
      asset,
      sol,
    });
    checks[name] = {
      eligibleVolume: Number(eligibleVolume.toFixed(8)),
      active: Number(active.toFixed(10)),
    };
  }
  return checks;
}

// Only derived aggregates enter the archived fixtures. verify-ranges recomputes
// all six from the two hourly CoinGecko series, including the SOL mark.
export const savedHourly = {
  pump: {
    Conservative: {
      eligibleVolume: 1_301_219.170_591_52,
      active: 0.970_141_752_6,
    },
    Balanced: { eligibleVolume: 1_099_849.215_327_68, active: 0.832_672_467_9 },
    Aggressive: { eligibleVolume: 429_899.379_306_81, active: 0.317_387_453_9 },
  },
  xsol: {
    Conservative: {
      eligibleVolume: 22_050.896_505_04,
      active: 0.994_807_846_9,
    },
    Balanced: { eligibleVolume: 21_841.213_757_18, active: 0.974_673_284_7 },
    Aggressive: { eligibleVolume: 16_497.992_237_72, active: 0.513_070_480_9 },
  },
} as const;
