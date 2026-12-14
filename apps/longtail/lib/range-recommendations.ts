import {
  type Candle,
  type ChartInterval,
  chartIntervals,
  intervalMs,
  type Pool,
  type PoolCandles,
  supportsRanges,
  validRange,
} from "@fabriq/longtail-contracts";
import type { PairedMove } from "./paired-history";
import { priceFactor, priceText } from "./simulation";

export const profiles = ["Conservative", "Balanced", "Aggressive"] as const;
export type Profile = (typeof profiles)[number];
const minimumBars = 12;
type Band = { low: string; high: string; width: number };
export type Recommendations = {
  paired?: readonly PairedMove[];
  stress?: { intraday: number[]; worstDay: number; closes?: number[] };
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

// Open precedes the low, unlike a high that might occur after it. Each
// completed, traded UTC day stands alone, so a gap never implies zero loss.
export function dailyStress(
  page: PoolCandles,
  market: { address: string; base: string },
  entry: number
) {
  if (
    page.pool !== market.address ||
    page.base !== market.base ||
    page.interval !== "1d" ||
    page.source !== "CoinGecko"
  ) {
    return;
  }
  const cutoff = recommendationCutoff(entry, "1d");
  const day = intervalMs["1d"];
  const bars = tradedBars(page.bars, cutoff, day, stressDays * day);
  if (!(bars.length && page.fetchedAt >= cutoff)) {
    return;
  }
  const intraday = bars.map((bar) => 1 - bar.low / bar.open);
  const worstDay = bars[intraday.indexOf(Math.max(...intraday))].time;
  // Only offer the 30-day close comparison with 31 consecutive closes.
  const recent = bars.filter((bar) => bar.time >= cutoff - 31 * day);
  const closes =
    recent.length === 31
      ? recent
          .slice(1)
          .map((bar, i) => Math.max(0, 1 - bar.close / recent[i].close))
      : undefined;
  return { intraday: intraday.sort((a, b) => b - a), worstDay, closes };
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
  const byTime = new Map<number, Candle>();
  for (const bar of bars) {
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
    }
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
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
function bandsFor(bars: Candle[], anchor: number, step: number) {
  const distances = bars
    .map(({ high, low }) => Math.log(Math.max(high / anchor, anchor / low)))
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
