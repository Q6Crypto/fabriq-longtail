import {
  addressPattern,
  type SimulationResult,
} from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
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
import { type RollingInputs, rollingCoverage } from "./rolling-coverage";
import { type Opportunity, volumeResult } from "./volume-replay";

type FeeInputs = {
  grossBySample: readonly number[];
  feeBps: number;
  lpPercent: number;
};

export type PairedInputs = {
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
  pool: string;
  moves?: readonly PairedMove[];
  budget: string;
  paired?: PairedInputs["selected"];
  opportunity?: Opportunity;
  retention?: number;
  rolling?: RollingInputs;
};

export function pairedInputs({
  pool,
  moves,
  budget,
  paired,
  opportunity,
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
    ...dailyData(input),
  };
}

function normalizeFees({ grossBySample, lpPercent, feeBps }: FeeInputs) {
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
  return { grossBySample: [...grossBySample], lpPercent, feeBps };
}

function feeTest(
  r: SimulationResult,
  snapshot: ReplaySnapshot,
  inputs: PairedInputs
) {
  const { volume, moves } = inputs;
  if (!volume || r.minutes % 1440 !== 0) {
    return;
  }
  const estimate = volumeResult(r, snapshot, volume, {
    retention: volume.lpPercent / 100,
  });
  const coverage =
    estimate && coverageAtFees(r, snapshot, moves, estimate.fees);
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

export function pairedReport(
  r: SimulationResult,
  snapshot: ReplaySnapshot,
  inputs: PairedInputs | undefined,
  fixedUsd?: number
) {
  if (!inputs) {
    return;
  }
  const input = normalize(inputs);
  const budget = input.budgetUsd;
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
    source: "CoinGecko",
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
    fixedFees: feeTest(r, snapshot, input),
    rolling:
      input.volume && input.turnover && input.windowDays
        ? rollingCoverage(
            r,
            snapshot,
            {
              daily: input.daily ?? input.moves,
              turnover: input.turnover,
              days: input.windowDays,
            },
            input.volume
          )
        : undefined,
  };
}
