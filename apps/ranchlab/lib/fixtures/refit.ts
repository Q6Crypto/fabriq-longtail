import type { SimulationResult } from "@fabriq/ranchlab-contracts";
import { entryStudy } from "../../lib/entry-study";
import { savedHourly } from "../../lib/hourly-check";
import { feeCheck } from "../../lib/lp-retention";
import { refits } from "../../lib/refit-captures";
import { refitSamples } from "../../lib/refit-samples";
import { activeShare } from "../../lib/rolling-coverage";
import { stressPosition } from "../../lib/stress-distribution";
import { volumeResult } from "../../lib/volume-replay";
import type { Day } from "./day";
import { savedVolume } from "./fee-coverage";
import type { Scenario } from "./scenario";

export function dailyEntries(
  day: Day,
  result: SimulationResult,
  scenario: Scenario
) {
  const { example, snapshot } = day;
  const { profile, retention } = scenario;
  const { opportunity } = savedVolume(example, profile);
  const first = snapshot.samples[0];
  const baseline = first?.liquidity;
  if (!(baseline && baseline > 0 && first.chainSlot)) {
    return;
  }
  const settings = {
    capital: result.capital,
    costUsd: result.costUsd ?? 0,
    feeBps: opportunity.rate,
    lpPercent: retention ?? opportunity.lpPercent ?? 100,
  };
  const study = entryStudy({
    pool: result.pool,
    days: refits[example],
    book: refitSamples[example],
    baseline,
    slot: first.chainSlot,
    settings,
    choices: scenario,
  });
  const position = stressPosition(result, snapshot);
  if (!position) {
    return;
  }
  const replayShare = position.depth / (position.depth + baseline);
  const sampleShare = activeShare(snapshot, position, result.minutes);
  const hourly = savedHourly[example][profile];
  const hourlyFees =
    (hourly.eligibleVolume *
      settings.feeBps *
      settings.lpPercent *
      replayShare) /
    1_000_000;
  const fiveMinute = volumeResult(result, snapshot, opportunity, {
    retention: settings.lpPercent / 100,
  });
  return {
    ...study,
    source: "saved" as const,
    quoteSource: "CoinGecko" as const,
    defaultPercent: opportunity.lpPercent,
    schedule: opportunity.schedule,
    indexedPercent: feeCheck(
      result.poolFees,
      opportunity.volume,
      opportunity.rate
    ),
    calibration: {
      replayShare,
      sampleShare,
      hourlyFees,
      active: hourly.active,
      fiveMinute: fiveMinute?.fees,
      minute: result.fees,
      minuteActive: result.inRange,
    },
    example,
  };
}

export type DailyEntries = NonNullable<ReturnType<typeof dailyEntries>>;

// The benchmark compares one deposit for the replay and the sum of
// independent deposits for the daily study, including the near-tie threshold.
export function replaySummary(result: SimulationResult, study?: DailyEntries) {
  if (study) {
    const { selected, settings } = study;
    const count = selected.rows.length;
    return {
      label: `${count} entries`,
      uncertain: study.stress.tie,
      net: selected.totalPnl,
      delta: selected.totalEdge,
      capital: settings.capital * count,
    };
  }
  return {
    uncertain: false,
    label: "24h replay",
    net: result.pnl,
    delta: result.finalValue - result.holdValue,
    capital: result.capital,
  };
}
