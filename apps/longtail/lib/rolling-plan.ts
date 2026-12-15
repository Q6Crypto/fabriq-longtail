import {
  intervalMs,
  type PriceRange,
  type SimulationResult,
  validRange,
} from "@fabriq/longtail-contracts";
import {
  type ReplaySnapshot,
  replay,
  restoreReplay,
} from "@fabriq/longtail-contracts/replay";
import {
  recommendationCutoff,
  recommendationWindow,
} from "./range-recommendations";
import {
  type RollingInputs,
  type RollingReport,
  rollingCoverage,
} from "./rolling-coverage";

export type DailyCap = "median" | number;
export const maxDailyCap = 1_000_000_000_000;
export function validCap(value: unknown): value is DailyCap {
  return (
    value === "median" ||
    (typeof value === "number" &&
      Number.isFinite(value) &&
      value >= 0 &&
      value <= maxDailyCap &&
      Number(value.toFixed(2)) === value)
  );
}
export type VolumeMode = "capped" | "historical";
export type RollingPlan = {
  mode: VolumeMode;
  cap?: DailyCap;
  dailyLoss?: true;
  fit?: {
    range: PriceRange;
    interval: "1h" | "4h";
    asOf: number;
    count: number;
  };
};
type Pricing = {
  volumeUsd: number;
  feeBps: number;
  lpPercent: number;
  plan: RollingPlan;
};

// The range selected for the rolling path may differ from the 24h example.
// Reconstruct the inventory and the active share before applying any returns.
function fitPosition(
  r: SimulationResult,
  snapshot: ReplaySnapshot,
  days: number,
  fit: RollingPlan["fit"]
) {
  if (!fit) {
    return r;
  }
  const { interval, asOf, count, range } = fit;
  const target = recommendationWindow(days * 1440);
  const cutoff = recommendationCutoff(r.start, target.interval);
  if (
    !(
      r.minutes === 1440 &&
      (days === 7 || days === 30) &&
      interval === target.interval &&
      Number.isSafeInteger(asOf) &&
      asOf === cutoff &&
      Number.isSafeInteger(count) &&
      count === (days * intervalMs["1d"]) / intervalMs[interval] &&
      Number.isFinite(range.low) &&
      validRange(range)
    )
  ) {
    throw new Error(
      "Rolling range does not match the selected pre-entry window."
    );
  }
  const { market, data } = restoreReplay(snapshot);
  return replay(
    {
      pool: r.pool,
      range,
      minutes: r.minutes,
      end: r.end,
      capital: r.capital,
      costUsd: r.costUsd,
    },
    market,
    data
  );
}

export function copyPlan(plan: RollingPlan): RollingPlan {
  const { mode, fit } = plan;
  if (mode !== "historical" && mode !== "capped") {
    throw new Error("Invalid volume scenario.");
  }
  if (plan.dailyLoss !== undefined && plan.dailyLoss !== true) {
    throw new Error("Invalid daily loss setting.");
  }
  if (plan.cap !== undefined && !validCap(plan.cap)) {
    throw new Error("Invalid daily volume cap.");
  }
  const options = {
    mode,
    ...(plan.cap !== undefined && { cap: plan.cap }),
    ...(plan.dailyLoss && { dailyLoss: true as const }),
  };
  if (!fit) {
    return options;
  }
  const {
    interval,
    count,
    asOf,
    range: { low, high },
  } = fit;
  return { ...options, fit: { interval, count, asOf, range: { low, high } } };
}

function median(numbers: number[]) {
  numbers.sort((a, b) => a - b);
  return (
    (numbers[Math.floor((numbers.length - 1) / 2)] +
      numbers[Math.floor(numbers.length / 2)]) /
    2
  );
}
function stats(report: RollingReport, capital: number) {
  return {
    covered: report.covered,
    medianEdge: report.medianEdge,
    medianNet: report.medianPnl,
    peakFees: Math.max(...report.rows.map((row) => row.fees)),
    aboveDeposit: report.rows.filter((row) => row.fees > capital).length,
  };
}

// This is a sensitivity test. It only limits volume credited for fees,
// leaving both return paths and competitors' sampled liquidity unchanged.
export function compareVolume(
  result: SimulationResult,
  snapshot: ReplaySnapshot,
  inputs: RollingInputs,
  { volumeUsd, feeBps, lpPercent, plan }: Pricing
) {
  if (
    result.minutes % 1440 !== 0 ||
    !Number.isFinite(volumeUsd) ||
    volumeUsd < 0
  ) {
    return;
  }
  const position = fitPosition(
    result,
    snapshot,
    inputs.days,
    copyPlan(plan).fit
  );
  const dates = new Set(inputs.daily.map((d) => d.day));
  const volumes = inputs.turnover
    .filter((t) => dates.has(t.day))
    .map((t) => t.perBps * 10_000);
  const medianVolume = median(volumes);
  const capUsd =
    plan.cap === "median"
      ? medianVolume
      : (plan.cap ?? volumeUsd / (result.minutes / 1440));
  const rates = { feeBps, lpPercent };
  const capped = rollingCoverage(
    position,
    snapshot,
    { ...inputs, capUsd, dailyLoss: plan.dailyLoss },
    rates
  );
  const historical = rollingCoverage(
    position,
    snapshot,
    { ...inputs, capUsd: undefined, dailyLoss: plan.dailyLoss },
    rates
  );
  if (!(capped && historical && position.effectiveRange)) {
    return;
  }
  const rolling = plan.mode === "historical" ? historical : capped;
  return {
    position,
    rolling,
    sensitivity: {
      mode: plan.mode,
      capUsd,
      medianVolume,
      peakVolume: Math.max(...volumes),
      clippedDays: volumes.filter((v) => v > capUsd).length,
      volumeDays: volumes.length,
      range: position.effectiveRange,
      medianActive: median(rolling.rows.map((row) => row.active)),
      capped: stats(capped, position.capital),
      historical: stats(historical, position.capital),
    },
  };
}
export type Sensitivity = NonNullable<
  ReturnType<typeof compareVolume>
>["sensitivity"];
