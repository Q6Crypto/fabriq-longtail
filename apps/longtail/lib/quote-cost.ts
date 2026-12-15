import {
  intervalMs,
  maxCapital,
  type SimulationResult,
} from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";

type QuoteCost = {
  limitUsd: number;
  entryLimited: boolean;
  exitLimited: boolean;
  swapUsd?: number;
  impactUsd?: number;
};

type Leg = {
  sample: ReplaySnapshot["samples"][number] | undefined;
  base: number;
  usd: number;
  quoteUsd: number;
  buying: boolean;
};

const tickLog = Math.log1p(0.0001);
const lastTick = 443_636;

// Express the grid in quote per displayed base. Reversing mint order
// negates tick indices and swaps decimal scales, leaving the same multiples
// of spacing. A base purchase always moves up this displayed price axis.
function adjacentTick(
  price: number,
  scale: number,
  spacing: number,
  buying: boolean
) {
  const tick = Math.log(price / scale) / tickLog;
  const index = tick / spacing;
  // At a grid edge a price alone cannot identify the active side.
  if (
    !Number.isFinite(tick) ||
    Math.abs(tick) >= lastTick ||
    Math.abs(index - Math.round(index)) * spacing <= 1e-7
  ) {
    return;
  }
  const edge = buying
    ? Math.min(lastTick, Math.ceil(index) * spacing)
    : Math.max(-lastTick, Math.floor(index) * spacing);
  return Math.expm1(((tick - edge) * tickLog) / 2);
}

function legCost(
  { sample, base, usd, quoteUsd, buying }: Leg,
  scale: number,
  spacing: number,
  fee: number
) {
  if (base === 0) {
    return { multiple: Number.POSITIVE_INFINITY, swap: 0, impact: 0 };
  }
  const depth = sample?.liquidity;
  if (
    !(
      sample &&
      depth &&
      [depth, base, usd, quoteUsd, sample.price].every(
        (v) => Number.isFinite(v) && v > 0
      )
    ) ||
    Math.abs(usd / quoteUsd / sample.price - 1) > 1e-10
  ) {
    return;
  }
  const change = adjacentTick(sample.price, scale, spacing, buying);
  if (change === undefined) {
    return;
  }
  // Virtual base reserve X = L / sqrt(P). Entry buys an exact output of
  // base from quote. Exit sells the withdrawn base, net of the input fee.
  const retained = 1 - fee;
  const fraction =
    ((base * Math.sqrt(sample.price)) / depth) * (buying ? 1 : retained);
  const multiple = Math.abs(change) / fraction;
  if (multiple <= 1) {
    return { multiple, swap: 0, impact: 0 };
  }
  const mid = base * usd;
  const flat = buying ? mid / retained : mid * retained;
  const impact = (flat * fraction) / (buying ? 1 - fraction : 1 + fraction);
  return { multiple, swap: Math.abs(flat - mid) + impact, impact };
}

/** Isolated pool swaps immediately before deposit and after withdrawal.
 * This replaces the variable cost budget, excludes fixed costs and leaves
 * both the price path and position unchanged. Without tick arrays, stop at
 * the first possible liquidity change and return only the sizing limit. */
export function quoteCost(
  result: SimulationResult,
  snapshot: ReplaySnapshot,
  feeBps: number
): QuoteCost | undefined {
  const { market, samples, start, end } = snapshot;
  const { dex, binStep, baseDecimals, quoteDecimals } = market;
  const { capital, minutes } = result;
  if (
    result.model !== "concentrated" ||
    !(dex === "orca_whirlpool" || dex === "raydium_clmm") ||
    !binStep ||
    !Number.isInteger(binStep) ||
    binStep < 1 ||
    ![baseDecimals, quoteDecimals].every(
      (n) => Number.isInteger(n) && n >= 0 && n <= 255
    ) ||
    !(feeBps >= 0 && feeBps < 10_000 && capital > 0 && capital <= maxCapital) ||
    start !== result.start ||
    end !== result.end ||
    !(minutes > 0 && end - start === minutes * intervalMs["1m"])
  ) {
    return;
  }
  const scale = 10 ** (baseDecimals - quoteDecimals);
  const fee = feeBps / 10_000;
  const entry = legCost(
    {
      sample: samples.find((s) => s.slot === 0),
      base: result.entry.base,
      usd: result.entryPrice,
      quoteUsd: result.entryQuoteUsd,
      buying: true,
    },
    scale,
    binStep,
    fee
  );
  const exit = legCost(
    {
      sample: samples.find((s) => s.slot === minutes),
      base: result.exit.base,
      usd: result.exitPrice,
      quoteUsd: result.exitQuoteUsd,
      buying: false,
    },
    scale,
    binStep,
    fee
  );
  if (!(entry && exit)) {
    return;
  }
  // LP token amounts scale linearly with capital. The exact boundary is
  // excluded even if it is a whole number of cents.
  const multiple = Math.min(entry.multiple, exit.multiple);
  const limitUsd = Math.min(
    maxCapital,
    Math.max(0, Math.ceil(capital * multiple * 100) - 1) / 100
  );
  const limits = {
    limitUsd,
    entryLimited: entry.multiple <= 1,
    exitLimited: exit.multiple <= 1,
  };
  if (limits.entryLimited || limits.exitLimited) {
    return limits;
  }
  const swapUsd = entry.swap + exit.swap;
  if (Number.isFinite(swapUsd)) {
    return { ...limits, swapUsd, impactUsd: entry.impact + exit.impact };
  }
}

export function budgetRate(swapUsd: number | undefined, capital: number) {
  return swapUsd === undefined
    ? undefined
    : Math.ceil((swapUsd / capital) * 1_000_000) / 100;
}
export function appliedRate(result: SimulationResult, rate: number) {
  return {
    swapBps: String(rate),
    swapOrigin: {
      capital: result.capital,
      low: result.range?.low,
      high: result.range?.high,
      start: result.start,
      end: result.end,
    },
  };
}
