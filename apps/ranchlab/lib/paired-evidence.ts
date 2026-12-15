import {
  addressPattern,
  type SimulationResult,
} from "@fabriq/ranchlab-contracts";
import type { ReplaySnapshot } from "@fabriq/ranchlab-contracts/replay";
import type { DailyTurnover } from "./daily-turnover";
import {
  coverageAtFees,
  type PairedMove,
  pairedOutcomes,
  SOL_MARKET,
} from "./paired-history";
import { quoteCost } from "./quote-cost";
import { stressSize } from "./range-outcomes";
import { stressDays } from "./range-recommendations";
import type { Reference } from "./replay-sources";
import { rollingBudget } from "./rolling-budget";
import {
  dailyCalibration,
  type RollingInputs,
  rollingCoverage,
} from "./rolling-coverage";
import { compareVolume, copyPlan, type RollingPlan } from "./rolling-plan";
import { type Opportunity, volumeResult } from "./volume-replay";

type FeeInputs = {
  grossBySample: readonly number[];
  feeBps: number;
  lpPercent: number;
  volumeUsd?: number;
  omittedMinutes?: number;
  exitClose?: number;
};

export type PairedInputs = {
  plan?: RollingPlan;
  basePool: string;
  moves: readonly PairedMove[];
  budgetUsd?: number;
  selected?: "tail" | "worst";
  volume?: FeeInputs;
  turnover?: readonly DailyTurnover[];
  daily?: readonly PairedMove[];
  windowDays?: number;
};

type Setup = {
  plan?: RollingPlan;
  pool: string;
  moves?: readonly PairedMove[];
  budget: string;
  paired?: PairedInputs["selected"];
  opportunity?: Opportunity;
  exit?: Reference;
  retention?: number;
  rolling?: RollingInputs;
};

export function pairedInputs({
  plan,
  pool,
  moves,
  budget,
  paired,
  opportunity,
  exit,
  retention,
  rolling,
}: Setup): PairedInputs | undefined {
  if (!moves || moves.length < 20) {
    return;
  }
  const budgetUsd = Number(budget);
  return {
    basePool: pool,
    moves,
    budgetUsd:
      budgetUsd > 0 && Number.isFinite(budgetUsd) ? budgetUsd : undefined,
    selected: paired,
    ...(rolling &&
      opportunity?.source === "CoinGecko" && {
        plan: opportunity.omittedMinutes === 0 ? plan : undefined,
        turnover: rolling.turnover,
        windowDays: rolling.days,
        daily: moves[0].days === undefined ? undefined : rolling.daily,
      }),
    volume:
      opportunity?.source === "CoinGecko"
        ? {
            feeBps: opportunity.rate,
            grossBySample: opportunity.grossBySample,
            lpPercent: retention ?? opportunity.lpPercent ?? 100,
            volumeUsd:
              opportunity.omittedMinutes === 0 ? opportunity.volume : undefined,
            omittedMinutes: opportunity.omittedMinutes || undefined,
            exitClose:
              exit?.status === "Traded" && exit.source === "CoinGecko"
                ? exit.close
                : undefined,
          }
        : undefined,
  };
}

function dailyData(input: PairedInputs) {
  const { turnover, daily, windowDays, volume } = input;
  if (
    turnover === undefined &&
    daily === undefined &&
    windowDays === undefined
  ) {
    return;
  }
  if (
    !(volume && Array.isArray(turnover)) ||
    turnover.length > stressDays ||
    (daily !== undefined &&
      (!Array.isArray(daily) || daily.length > stressDays)) ||
    windowDays === undefined ||
    !Number.isInteger(windowDays) ||
    windowDays < 1 ||
    windowDays > 30
  ) {
    throw new Error("Invalid rolling fee inputs.");
  }
  return {
    turnover: turnover.map(({ day, perBps }) => ({ day, perBps })),
    daily: daily?.map(({ day, base, quote }) => ({ day, base, quote })),
    windowDays,
  };
}

export function withoutFeeInputs(input: PairedInputs): PairedInputs {
  const { basePool, moves, budgetUsd, selected } = input;
  return { basePool, moves, budgetUsd, selected };
}

// Copy only the derived data used by the calculation. Never include the live
// candle page, unvalidated extra keys, or the user's application state.
function normalize(input: PairedInputs): PairedInputs {
  const { basePool, moves, budgetUsd, selected, volume } = input;
  if (
    typeof basePool !== "string" ||
    !addressPattern.test(basePool) ||
    !Array.isArray(moves) ||
    moves.length < 20 ||
    moves.length > stressDays ||
    (budgetUsd !== undefined &&
      !(Number.isFinite(budgetUsd) && budgetUsd > 0)) ||
    (selected !== undefined && selected !== "tail" && selected !== "worst")
  ) {
    throw new Error("Invalid paired price scenario.");
  }
  return {
    basePool,
    moves: moves.map(({ day, base, quote, days }) => ({
      day,
      base,
      quote,
      days,
    })),
    budgetUsd,
    selected,
    volume: volume === undefined ? undefined : normalizeFees(volume),
    plan: input.plan === undefined ? undefined : copyPlan(input.plan),
    ...dailyData(input),
  };
}

function normalizeFees({
  grossBySample,
  lpPercent,
  feeBps,
  volumeUsd,
  omittedMinutes,
  exitClose,
}: FeeInputs) {
  if (
    !Array.isArray(grossBySample) ||
    grossBySample.length > 100 ||
    !grossBySample.every((value) => Number.isFinite(value) && value >= 0) ||
    !(
      Number.isFinite(lpPercent) &&
      lpPercent >= 0 &&
      lpPercent <= 100 &&
      Number.isFinite(feeBps) &&
      feeBps >= 0 &&
      feeBps < 10_000
    )
  ) {
    throw new Error("Invalid paired fee inputs.");
  }
  if (
    (exitClose !== undefined &&
      !(Number.isFinite(exitClose) && exitClose > 0)) ||
    (volumeUsd !== undefined &&
      !(Number.isFinite(volumeUsd) && volumeUsd >= 0)) ||
    (omittedMinutes !== undefined &&
      !(
        volumeUsd === undefined &&
        Number.isSafeInteger(omittedMinutes) &&
        omittedMinutes > 0
      ))
  ) {
    throw new Error("Invalid CoinGecko volume or exit assumptions.");
  }
  return {
    grossBySample: [...grossBySample],
    lpPercent,
    feeBps,
    volumeUsd,
    omittedMinutes,
    exitClose,
  };
}

function coinGeckoCheck(
  r: SimulationResult,
  snapshot: ReplaySnapshot,
  inputs: PairedInputs
) {
  const { volume } = inputs;
  // Older captures recorded only weights for the fixed-fee stress test.
  if (
    !volume ||
    (volume.volumeUsd === undefined &&
      volume.omittedMinutes === undefined &&
      volume.exitClose === undefined)
  ) {
    return;
  }
  const { exitClose, lpPercent } = volume;
  const estimate = volumeResult(r, snapshot, volume, {
    retention: lpPercent / 100,
    exit:
      exitClose !== undefined
        ? { source: "CoinGecko", status: "Traded", close: exitClose }
        : undefined,
  });
  if (
    !estimate ||
    inputs.basePool !== r.pool ||
    (volume.omittedMinutes ?? 0) >= r.minutes ||
    ![estimate.net, estimate.feesOnly, estimate.vsHold, estimate.fees].every(
      Number.isFinite
    )
  ) {
    throw new Error("CoinGecko estimate does not match this position.");
  }
  return {
    fees: estimate.fees,
    feesOnly: {
      net: r.pnl - r.fees + estimate.fees,
      versusHolding: estimate.feesOnly,
    },
    withExit: estimate.independentExit
      ? { net: estimate.net, versusHolding: estimate.vsHold }
      : undefined,
  };
}

function feeTest(
  r: SimulationResult,
  snapshot: ReplaySnapshot,
  inputs: PairedInputs,
  verifiedFees?: number
) {
  const { volume, moves } = inputs;
  if (!volume || r.minutes % 1440 !== 0) {
    return;
  }
  const fees =
    verifiedFees ??
    volumeResult(r, snapshot, volume, {
      retention: volume.lpPercent / 100,
    })?.fees;
  const coverage =
    fees !== undefined && coverageAtFees(r, snapshot, moves, fees);
  if (!coverage || inputs.basePool !== r.pool) {
    throw new Error("Fees cannot be verified for this position.");
  }
  return {
    ...coverage,
    halfFees: coverage.fees / 2,
    grossFees: volume.lpPercent === 100,
    unknownImpact:
      quoteCost(r, snapshot, volume.feeBps)?.impactUsd === undefined,
  };
}

function rollScenarios(
  r: SimulationResult,
  snapshot: ReplaySnapshot,
  input: PairedInputs
) {
  const { volume, turnover, windowDays, plan } = input;
  if (plan && (volume?.volumeUsd === undefined || !turnover || !windowDays)) {
    throw new Error("Missing daily volume for sensitivity analysis.");
  }
  if (!(volume && turnover && windowDays)) {
    return { rolling: undefined, sensitivity: undefined };
  }
  const inputs = {
    daily: input.daily ?? input.moves,
    turnover,
    days: windowDays,
  };
  if (plan && volume.volumeUsd !== undefined) {
    const test = compareVolume(r, snapshot, inputs, {
      ...volume,
      volumeUsd: volume.volumeUsd,
      plan,
    });
    return { rolling: test?.rolling, sensitivity: test?.sensitivity };
  }
  // Captures made before the daily cap option always used full turnover.
  return {
    rolling: rollingCoverage(r, snapshot, inputs, volume),
    sensitivity: undefined,
  };
}

export function pairedReport(
  r: SimulationResult,
  snapshot: ReplaySnapshot,
  inputs: PairedInputs | undefined,
  { fixedUsd, audience }: { fixedUsd?: number; audience: "archive" | "app" }
) {
  if (!inputs) {
    return;
  }
  const input = normalize(inputs);
  const coinGecko = coinGeckoCheck(r, snapshot, input);
  const volume = input.volume;
  const budget = input.budgetUsd;
  const scenarios = rollScenarios(r, snapshot, input);
  const risk = pairedOutcomes(r, snapshot, input.moves, budget ?? 0);
  if (!risk) {
    throw new Error("Paired price moves do not match the replay window.");
  }
  const sized = (loss: number) =>
    budget !== undefined && fixedUsd !== undefined
      ? stressSize({
          budget,
          adverse: -loss,
          fixed: fixedUsd,
          capital: r.capital,
          costUsd: r.costUsd ?? 0,
        })
      : undefined;
  return {
    source: audience === "app" ? "Pool OHLCV" : "CoinGecko",
    quotePool: SOL_MARKET.address,
    input,
    days: risk.days,
    total: risk.total,
    noFees: {
      medianLoss: risk.medianLoss,
      exceeded: budget !== undefined ? risk.exceeded : undefined,
      tail: risk.tail,
      worst: risk.worst,
      tailDeposit: sized(risk.tail.loss),
      worstDeposit: sized(risk.worst.loss),
    },
    scenarios: risk.rows.map(({ day, loss, holdLoss, breakEvenFees }) => ({
      day,
      loss,
      holdLoss,
      breakEvenFees,
    })),
    coinGecko: audience === "archive" ? coinGecko : undefined,
    calibration:
      volume?.volumeUsd !== undefined && r.minutes === 1440
        ? dailyCalibration(r, snapshot, {
            volumeUsd: volume.volumeUsd,
            feeBps: volume.feeBps,
            lpPercent: volume.lpPercent,
          })
        : undefined,
    fixedFees: feeTest(r, snapshot, input, coinGecko?.fees),
    ...scenarios,
    rollingBudget:
      scenarios.rolling && budget !== undefined
        ? rollingBudget(scenarios.rolling, {
            capital: r.capital,
            costUsd: r.costUsd ?? 0,
            fixedUsd,
            budgetUsd: budget,
          })
        : undefined,
  };
}
