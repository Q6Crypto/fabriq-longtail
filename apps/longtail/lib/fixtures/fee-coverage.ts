import type { SimulationResult } from "@fabriq/longtail-contracts";
import { dayRetention } from "../../lib/day-retention";
import { dayVolume } from "../../lib/day-volume";
import { horizonBook } from "../../lib/horizon-books";
import { feeSchedule } from "../../lib/lp-retention";
import { coverageAtFees, type PairedMove } from "../../lib/paired-history";
import { quoteCost } from "../../lib/quote-cost";
import { type Profile, profiles } from "../../lib/range-recommendations";
import {
  dailyCalibration,
  type RollingReport,
} from "../../lib/rolling-coverage";
import {
  compareVolume,
  type DailyCap,
  type RollingPlan,
  type Sensitivity,
  type VolumeMode,
} from "../../lib/rolling-plan";
import { savedTurnover } from "../../lib/saved-turnover";
import { type Opportunity, volumeResult } from "../../lib/volume-replay";
import { xsolVolume } from "../../lib/xsol-book";
import { type Day, type Example, examples } from "./day";

export type FeeCases = (NonNullable<ReturnType<typeof coverageAtFees>> & {
  capital: number;
  costUsd: number;
  plan: RollingPlan;
  sensitivity?: Sensitivity;
  profile: Profile;
  percent: number;
  unknownImpact: boolean;
  versusHolding: number;
  rolling?: RollingReport;
  calibration?: ReturnType<typeof dailyCalibration>;
  active: number;
  indexedFees: number;
})[];

export function savedVolume(example: Example, profile: Profile) {
  const volume = example === "pump" ? dayVolume : xsolVolume;
  const observations = example === "pump" ? dayRetention : undefined;
  const schedule = feeSchedule(examples[example].dex);
  const opportunity: Opportunity = {
    schedule,
    grossBySample: volume.bands[profile],
    lpPercent: observations?.lpPercent ?? schedule?.percent,
    rate: volume.rate,
    interval: "5m",
    source: "CoinGecko",
    traded: volume.traded,
    total: volume.total,
    volume: volume.volume,
    omittedMinutes: 0,
  };
  return { opportunity, observations, exitClose: volume.exitClose };
}

type Options = {
  mode?: VolumeMode;
  cap?: DailyCap;
  days?: number;
  keepRange?: boolean;
  retention?: number;
};
export function scenarioPlan(
  example: Example,
  profile: Profile,
  { days, mode = "capped", keepRange, cap }: Options
): RollingPlan {
  if (keepRange || !(days === 7 || days === 30)) {
    return { mode, cap, dailyLoss: true };
  }
  const { bands, asOf, count } = horizonBook(example, days);
  const { low, high } = bands[profile];
  return {
    mode,
    cap,
    dailyLoss: true,
    fit: {
      asOf,
      count,
      interval: days === 7 ? "1h" : "4h",
      range: { low: Number(low), high: Number(high) },
    },
  };
}

// Keep a one-day fixed-fee control alongside the path and volume test.
export function feeCoverage(
  day: Day,
  outcomes: Record<Profile, SimulationResult>,
  moves: readonly PairedMove[],
  options: Options = {}
) {
  const { retention, days = 1 } = options;
  const rows: FeeCases = [];
  const turnover = savedTurnover(day.example);
  for (const profile of profiles) {
    const result = outcomes[profile];
    const { opportunity } = savedVolume(day.example, profile);
    const percent = retention ?? opportunity.lpPercent ?? 100;
    const estimate = volumeResult(result, day.snapshot, opportunity, {
      retention: percent / 100,
    });
    const coverage =
      estimate && coverageAtFees(result, day.snapshot, moves, estimate.fees);
    if (!coverage) {
      return;
    }
    const plan = scenarioPlan(day.example, profile, options);
    const test = compareVolume(
      result,
      day.snapshot,
      { daily: moves, turnover, days },
      {
        volumeUsd: opportunity.volume,
        feeBps: opportunity.rate,
        lpPercent: percent,
        plan,
      }
    );
    const unknownImpact =
      quoteCost(test?.position ?? result, day.snapshot, opportunity.rate)
        ?.impactUsd === undefined;
    rows.push({
      calibration: dailyCalibration(result, day.snapshot, {
        volumeUsd: opportunity.volume,
        feeBps: opportunity.rate,
        lpPercent: percent,
      }),
      active: result.inRange,
      indexedFees: result.fees,
      profile,
      percent,
      unknownImpact,
      versusHolding: result.finalValue - result.holdValue,
      capital: result.capital,
      costUsd: result.costUsd ?? 0,
      plan,
      sensitivity: test?.sensitivity,
      rolling: test?.rolling,
      ...coverage,
    });
  }
  return rows;
}
