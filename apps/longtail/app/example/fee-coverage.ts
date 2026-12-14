import type { SimulationResult } from "@fabriq/longtail-contracts";
import { dayRetention } from "../../lib/day-retention";
import { dayVolume } from "../../lib/day-volume";
import { coverageAtFees, type PairedMove } from "../../lib/paired-history";
import { quoteCost } from "../../lib/quote-cost";
import { type Profile, profiles } from "../../lib/range-recommendations";
import { type Opportunity, volumeResult } from "../../lib/volume-replay";
import { xsolVolume } from "../../lib/xsol-book";
import type { Day, Example } from "./day";

export type FeeCases = (NonNullable<ReturnType<typeof coverageAtFees>> & {
  profile: Profile;
  percent: number;
  unknownImpact: boolean;
  versusHolding: number;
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

// Only the relative price path's endpoint changes in these scenarios.
// Fee income stays fixed at the selected replay's volume-based estimate.
export function feeCoverage(
  day: Day,
  outcomes: Record<Profile, SimulationResult>,
  moves: readonly PairedMove[],
  retention?: number
) {
  const rows: FeeCases = [];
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
      profile,
      percent,
      unknownImpact,
      versusHolding: result.finalValue - result.holdValue,
      ...coverage,
    });
  }
  return rows;
}
