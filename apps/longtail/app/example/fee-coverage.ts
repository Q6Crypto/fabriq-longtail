import type { SimulationResult } from "@fabriq/longtail-contracts";
import { dayRetention } from "../../lib/day-retention";
import { dayVolume } from "../../lib/day-volume";
import { coverageAtFees, type PairedMove } from "../../lib/paired-history";
import { quoteCost } from "../../lib/quote-cost";
import { type Profile, profiles } from "../../lib/range-recommendations";
import {
  dailyCalibration,
  type RollingReport,
  rollingCoverage,
} from "../../lib/rolling-coverage";
import { savedTurnover } from "../../lib/saved-turnover";
import { type Opportunity, volumeResult } from "../../lib/volume-replay";
import { xsolVolume } from "../../lib/xsol-book";
import type { Day, Example } from "./day";

export type FeeCases = (NonNullable<ReturnType<typeof coverageAtFees>> & {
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
  const opportunity: Opportunity = {
    grossBySample: volume.bands[profile],
    lpPercent: observations?.lpPercent,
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

// Keep a one-day fixed-fee control alongside the path and volume test.
export function feeCoverage(
  day: Day,
  outcomes: Record<Profile, SimulationResult>,
  moves: readonly PairedMove[],
  { retention, days = 1 }: { retention?: number; days?: number } = {}
) {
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
    const unknownImpact =
      quoteCost(result, day.snapshot, opportunity.rate)?.impactUsd ===
      undefined;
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
      rolling: rollingCoverage(
        result,
        day.snapshot,
        { daily: moves, turnover, days },
        {
          feeBps: opportunity.rate,
          lpPercent: percent,
        }
      ),
      ...coverage,
    });
  }
  return rows;
}
