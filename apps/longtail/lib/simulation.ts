import {
  type Candle,
  maxCapital,
  maxMinutes,
  type Pool,
  type PriceRange,
  type SimulationInput,
  type SimulationResult,
  supportsRanges,
  validRange,
} from "@fabriq/longtail-contracts";

export function snapshotSummary({
  requested,
  samples,
  depthSamples,
  zeroDepthSamples,
  status,
}: SimulationResult["helius"]) {
  if (samples === 0) {
    return {
      label: status === "unsupported" ? "Unsupported pool" : "No snapshots",
      depth: null,
    };
  }
  const count =
    samples < requested ? `${samples}/${requested}` : String(samples);
  const label = `${count} ${requested === 1 ? "snapshot" : "snapshots"}`;
  if (samples === zeroDepthSamples) {
    return { label, depth: "No active liquidity" };
  }
  return {
    label,
    depth: depthSamples === 0 ? "Price only" : `${depthSamples} with liquidity`,
  };
}

export const lookbackUnits = [
  { key: "days", label: "Days", max: maxMinutes / 1440 },
  { key: "hours", label: "Hours", max: 23 },
  { key: "minutes", label: "Minutes", max: 59 },
] as const;

type Lookback = Record<(typeof lookbackUnits)[number]["key"], string>;

export function splitLookback(total: number): Lookback {
  return {
    days: String(Math.floor(total / 1440)),
    hours: String(Math.floor((total % 1440) / 60)),
    minutes: String(total % 60),
  };
}

const wholeUnit = /^\d*$/;
function invalidUnit(lookback: Lookback) {
  return lookbackUnits.find(
    ({ key, max }) =>
      !wholeUnit.test(lookback[key]) || Number(lookback[key]) > max
  );
}

export function lookbackMinutes(lookback: Lookback) {
  if (invalidUnit(lookback)) {
    return;
  }
  const total =
    Number(lookback.days) * 1440 +
    Number(lookback.hours) * 60 +
    Number(lookback.minutes);
  return total >= 1 && total <= maxMinutes ? total : undefined;
}

export function unitLabel(plural: string, value: string) {
  return Number(value) === 1 ? plural.slice(0, -1) : plural;
}

export function duration(minutes: number) {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > maxMinutes) {
    return "1 min – 30 days";
  }
  const { days, hours, minutes: rest } = splitLookback(minutes);
  const parts: string[] = [];
  if (days !== "0") {
    parts.push(`${days} ${unitLabel("days", days)}`);
  }
  if (hours !== "0") {
    parts.push(`${hours} ${unitLabel("hours", hours)}`);
  }
  if (rest !== "0") {
    parts.push(`${rest} min`);
  }
  return parts.join(" ");
}

export const priceText = (n: number) => String(Number(n.toPrecision(9)));

export function initialBounds(bars: Candle[], last: number) {
  const recent = bars.slice(-100);
  const low = Math.min(last * 0.999, ...recent.map((bar) => bar.low));
  const high = Math.max(last * 1.001, ...recent.map((bar) => bar.high));
  return {
    low: priceText(last - (last - low) * 0.8),
    high: priceText(last + (high - last) * 0.8),
  };
}

export function movePrice(price: number, direction: number, pool: Pool) {
  const step = pool.binStep ?? 0;
  const factor =
    step > 0 && supportsRanges(pool) ? priceFactor(pool.dex, step) : 1.001;
  return priceText(price * factor ** direction);
}

export function priceFactor(dex: string, spacing: number) {
  return dex === "meteora_dlmm" ? 1 + spacing / 10_000 : 1.0001 ** spacing;
}

export type FormValues = {
  low: string;
  high: string;
  lookback: Lookback;
  capital: string;
  overhead?: string;
  swapBps?: string;
  // Only present after a user applies a depth-based estimate.
  swapOrigin?: {
    capital: number;
    low?: number;
    high?: number;
    start: number;
    end: number;
  };
};
export function roundTripCost(form: FormValues) {
  const overhead = Number(form.overhead || 0);
  const swapBps = Number(form.swapBps || 0);
  const capital = Number(form.capital);
  const total = overhead + capital * (swapBps / 10_000);
  if (
    !(
      overhead >= 0 &&
      swapBps >= 0 &&
      Number.isFinite(total) &&
      total <= capital
    )
  ) {
    return;
  }
  return total;
}
export function parseSimulation(
  market: Pick<Pool, "address" | "dex" | "binStep">,
  form: FormValues,
  end?: number
): SimulationInput | string {
  const capital = Number(form.capital);
  const minutes = lookbackMinutes(form.lookback);
  const range: PriceRange | null = supportsRanges(market)
    ? { low: Number(form.low), high: Number(form.high) }
    : null;
  if (!(capital >= 0.01 && capital <= maxCapital)) {
    return "Enter a deposit between $0.01 and $100 million.";
  }
  if (market.dex === "meteora_dlmm" && !market.binStep) {
    return "Waiting for the DLMM bin step.";
  }
  if (range && !validRange(range)) {
    return "Enter positive prices with the upper price above the lower price.";
  }
  if (minutes === undefined) {
    const unit = invalidUnit(form.lookback);
    return unit
      ? `${unit.label} must be a whole number from 0 to ${unit.max}.`
      : "Choose a lookback between 1 minute and 30 days.";
  }
  const costUsd = roundTripCost(form);
  if (costUsd === undefined) {
    return "Enter non-negative costs up to the deposit amount.";
  }
  const input = {
    pool: market.address,
    capital,
    range,
    minutes,
    ...(costUsd ? { costUsd } : {}),
  };
  return end === undefined ? input : { ...input, end };
}
