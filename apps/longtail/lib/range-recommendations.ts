import {
  type Candle,
  type ChartInterval,
  chartIntervals,
  intervalMs,
  maxMinutes,
  type Pool,
  type PoolCandles,
  supportsRanges,
  validRange,
} from "@fabriq/longtail-contracts";
import type { PairedMove } from "./paired-history";
import type { RollingInputs } from "./rolling-coverage";
import { priceFactor, priceText } from "./simulation";

export const profiles = ["Conservative", "Balanced", "Aggressive"] as const;
export type Profile = (typeof profiles)[number];
const minimumBars = 12;
type Band = { low: string; high: string; width: number };
export type Recommendations = {
  paired?: readonly PairedMove[];
  rolling?: RollingInputs;
  stress?: {
    intraday: number[];
    worstDay: number;
    closes?: number[];
    days?: number;
  };
  closeDrawdown: number;
  interval: ChartInterval;
  windowMinutes: number;
  bands: Record<Profile, Band>;
  anchor: number;
  asOf: number;
  count: number;
  source: PoolCandles["source"];
};

export const stressDays = 180;

export function stressHorizon(minutes: number) {
  return Math.ceil(minutes / 1440);
}

// One extra daily close seeds the first close-to-close return. Every day
// in a window must trade, even when only the two end prices are needed.
export function stressWindows(
  page: PoolCandles,
  market: { address: string; base: string },
  entry: number,
  minutes: number
) {
  const cutoff = recommendationCutoff(entry, "1d");
  if (
    !Number.isSafeInteger(entry) ||
    entry <= 0 ||
    !Number.isInteger(minutes) ||
    minutes < 1 ||
    minutes > maxMinutes ||
    page.pool !== market.address ||
    page.base !== market.base ||
    page.interval !== "1d" ||
    page.source !== "CoinGecko" ||
    !Number.isSafeInteger(page.fetchedAt) ||
    page.fetchedAt < cutoff ||
    !Array.isArray(page.bars)
  ) {
    return [];
  }
  const day = intervalMs["1d"];
  const days = stressHorizon(minutes);
  const bars = tradedBars(page.bars, cutoff, day, (stressDays + 1) * day);
  const windows: {
    start: number;
    end: number;
    drop: number;
    change?: number;
  }[] = [];
  for (let i = 0; i + days <= bars.length; i++) {
    const first = bars[i];
    const last = bars[i + days - 1];
    if (
      first.time < cutoff - stressDays * day ||
      last.time - first.time !== (days - 1) * day
    ) {
      continue;
    }
    const previous = bars[i - 1];
    windows.push({
      start: first.time,
      end: last.time,
      // Open precedes the low, unlike a high that may follow it.
      drop:
        1 -
        Math.min(...bars.slice(i, i + days).map((bar) => bar.low)) / first.open,
      change:
        previous?.time === first.time - day
          ? last.close / previous.close - 1
          : undefined,
    });
  }
  return windows;
}

export function dailyStress(
  page: PoolCandles,
  market: { address: string; base: string },
  entry: number,
  minutes = 1440
) {
  const windows = stressWindows(page, market, entry, minutes);
  if (!windows.length) {
    return;
  }
  const days = stressHorizon(minutes);
  const intraday = windows.map((row) => row.drop);
  const worstDay = windows[intraday.indexOf(Math.max(...intraday))].start;
  // Keep the existing 30 consecutive daily returns for the one-day preset.
  const recent = recommendationCutoff(entry, "1d") - 30 * intervalMs["1d"];
  const changes = windows.flatMap(({ start, change }) =>
    change === undefined || (days === 1 && start < recent)
      ? []
      : [Math.max(0, -change)]
  );
  const closes = changes.length >= (days === 1 ? 30 : 1) ? changes : undefined;
  return {
    intraday: intraday.sort((a, b) => b - a),
    worstDay,
    closes,
    ...(days > 1 && { days }),
  };
}

// Keep the entire observation window in one page, with enough closes for
// the short presets and no dependency on the user's visible chart interval.
export function recommendationWindow(minutes: number) {
  const windowMinutes = Math.max(180, minutes);
  const interval =
    chartIntervals.find(
      (step) => windowMinutes * intervalMs["1m"] <= 360 * intervalMs[step]
    ) ?? "1d";
  return { interval, windowMinutes };
}

export function recommendationCutoff(
  entry: number,
  interval: ChartInterval = "5m"
) {
  const step = intervalMs[interval];
  return Math.floor(entry / step) * step;
}

function tradedBars(
  bars: Candle[],
  before: number,
  candleStep: number,
  span: number
) {
  const byTime = new Map<number, Candle | null>();
  for (const bar of bars) {
    const prior = byTime.get(bar.time);
    // An ambiguous day invalidates every window that includes it.
    if (
      prior === null ||
      (prior &&
        (prior.open !== bar.open ||
          prior.close !== bar.close ||
          prior.low !== bar.low ||
          prior.high !== bar.high ||
          prior.volume !== bar.volume))
    ) {
      byTime.set(bar.time, null);
      continue;
    }
    if (
      bar.time >= before - span &&
      bar.time + candleStep <= before &&
      bar.time % candleStep === 0 &&
      [bar.low, bar.open, bar.high, bar.close, bar.volume].every(
        Number.isFinite
      ) &&
      bar.volume > 0 &&
      bar.low > 0 &&
      bar.low <= Math.min(bar.open, bar.close) &&
      bar.high >= Math.max(bar.open, bar.close)
    ) {
      byTime.set(bar.time, bar);
    } else {
      byTime.set(bar.time, null);
    }
  }
  return [...byTime.values()]
    .filter((bar) => bar !== null)
    .sort((a, b) => a.time - b.time);
}

function band(anchor: number, radius: number): Band {
  const factor = Math.exp(radius);
  const low = priceText(anchor / factor);
  const high = priceText(anchor * factor);
  return { low, high, width: (Number(high) - Number(low)) / anchor };
}

// Measure how far the entire high/low of each traded candle extends from
// the final pre-entry close. Log distances keep both bounds positive and
// give reciprocal price moves the same weight.
export function bandDistance({ high, low }: Candle, anchor: number) {
  return Math.log(Math.max(high / anchor, anchor / low));
}
export function bandsFor(bars: Candle[], anchor: number, step: number) {
  const distances = bars
    .map((bar) => bandDistance(bar, anchor))
    .sort((a, b) => a - b);
  if (!distances.at(-1)) {
    return;
  }
  // Round coverage up to a whole grid step and separate tied percentiles.
  const ticks = (fraction: number) =>
    Math.ceil(distances[Math.ceil(fraction * bars.length) - 1] / step);
  const tight = Math.max(1, ticks(0.4));
  const middle = Math.max(tight + 1, ticks(0.7));
  const wide = Math.max(middle + 1, ticks(0.9));
  const bands = {
    Conservative: band(anchor, wide * step),
    Balanced: band(anchor, middle * step),
    Aggressive: band(anchor, tight * step),
  };
  if (
    Object.values(bands).every(
      ({ low, high, width }) =>
        Number.isFinite(width) &&
        validRange({ low: Number(low), high: Number(high) })
    )
  ) {
    return bands;
  }
}

// Ordered closes avoid guessing whether an intrabar high preceded its low.
export function closeDrawdown(bars: Pick<Candle, "close">[]) {
  let peak = 0;
  let worst = 0;
  for (const { close } of bars) {
    peak = Math.max(peak, close);
    worst = Math.max(worst, 1 - close / peak);
  }
  return worst;
}
export function recommendRanges(
  pool: Pick<Pool, "address" | "base" | "dex" | "binStep">,
  page: PoolCandles,
  entry: number,
  minutes = 1440
): Recommendations | undefined {
  const { interval, windowMinutes } = recommendationWindow(minutes);
  const before = recommendationCutoff(entry, interval);
  const candleStep = intervalMs[interval];
  if (
    !supportsRanges(pool) ||
    page.pool !== pool.address ||
    page.base !== pool.base ||
    page.interval !== interval
  ) {
    return;
  }
  const bars = tradedBars(
    page.bars,
    before,
    candleStep,
    windowMinutes * intervalMs["1m"]
  );
  const last = bars.at(-1);
  if (
    !last ||
    bars.length < minimumBars ||
    before - (last.time + candleStep) > Math.max(30 * 60_000, 2 * candleStep)
  ) {
    return;
  }
  const step = Math.log(priceFactor(pool.dex, pool.binStep || 1));
  if (!Number.isFinite(step) || step <= 0) {
    return;
  }
  const bands = bandsFor(bars, last.close, step);
  if (bands) {
    return {
      bands,
      interval,
      windowMinutes,
      anchor: last.close,
      closeDrawdown: closeDrawdown(bars),
      asOf: last.time + candleStep,
      count: bars.length,
      source: page.source,
    };
  }
}
