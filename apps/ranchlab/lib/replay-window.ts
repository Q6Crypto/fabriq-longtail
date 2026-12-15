import {
  type ChartInterval,
  chartIntervals,
  intervalMs,
  replayDelayMs,
  type SimulationResult,
} from "@fabriq/ranchlab-contracts";
import type { ReplaySnapshot } from "@fabriq/ranchlab-contracts/replay";
import type { WindowEdit } from "./move-window";
import type { PaperView } from "./paper";

export type ReplayWindow = Pick<SimulationResult, "start" | "end">;
export type ChartTiming = {
  minutes?: number;
  paper: boolean;
  paperPosition?: PaperView;
  simulation?: SimulationResult;
  overlayResult?: SimulationResult;
  snapshot?: ReplaySnapshot;
  end?: number;
  earliest?: number;
  edit: WindowEdit;
  draft?: ReplayWindow;
  manual: boolean;
};

export function previewClock(now: number) {
  const minute = intervalMs["1m"];
  const end = Math.floor((now - replayDelayMs) / minute) * minute;
  return { end, next: end + minute + replayDelayMs };
}

// Leave room for context in the current 400-candle page. Keep a user's
// chosen interval whenever both endpoints can be read at that resolution.
const maxBars = 300;

// A fresh series contains the last 400 candles. A short replay several
// days ago needs a wider interval than one ending at the live candle.
export function historyInterval(
  interval: ChartInterval,
  run: ReplayWindow,
  now: number
): ChartInterval {
  return (
    chartIntervals.find(
      (candidate) =>
        intervalMs[candidate] >= intervalMs[interval] &&
        now - run.start <= 350 * intervalMs[candidate]
    ) ?? "1d"
  );
}

export function lookbackWindow(minutes: number, now: number): ReplayWindow {
  const minute = intervalMs["1m"];
  const end = Math.floor(now / minute) * minute;
  return { start: end - minutes * minute, end };
}

// Choose independently of the preceding preset. Aim for three pixels per
// candle after the toolbars, keeping at least a day's worth of 15m candles.
export function lookbackInterval(run: ReplayWindow, panelWidth: number) {
  const duration = run.end - run.start;
  const limit = Math.max(96, Math.min(180, (panelWidth - 110) / 3));
  return (
    chartIntervals.find(
      (interval) => duration <= limit * intervalMs[interval]
    ) ?? "1d"
  );
}

export function replayInterval(
  current: ChartInterval,
  { start, end }: ReplayWindow,
  panelWidth: number
): ChartInterval {
  const duration = end - start;
  const limit = Math.min(maxBars, Math.max(100, (panelWidth - 110) / 1.35));
  const count = (interval: ChartInterval) => duration / intervalMs[interval];
  if (count(current) > limit) {
    return chartIntervals.find((i) => count(i) <= limit) ?? "1d";
  }
  if (count(current) < 6) {
    return chartIntervals.findLast((i) => count(i) >= 6) ?? "1m";
  }
  return current;
}

export function replayCandles(
  { start, end }: ReplayWindow,
  interval: ChartInterval
) {
  const step = intervalMs[interval];
  const entry = Math.floor(start / step) * step;
  const close = Math.floor(end / step) * step;
  return { entry, close, step };
}

export function replayView(
  run: ReplayWindow,
  interval: ChartInterval,
  panelWidth: number
) {
  const { entry, close, step } = replayCandles(run, interval);
  const count = (close - entry) / step;
  // A manual switch back to a finer interval should not fetch thousands
  // of bars. The user can return to the fitted interval via the time strip.
  if (count > maxBars) {
    return;
  }
  // Leave the lower-left Vela attribution clear on narrow plots.
  const plotWidth = Math.max(180, panelWidth - 110);
  const right = Math.max(2, Math.ceil(count * 0.1));
  const inset = Math.ceil(((count + right) * 42) / (plotWidth - 42));
  const left = Math.max(right, 10 - count - right, inset);
  return {
    from: entry - left * step,
    to: close + right * step,
  };
}

// Guide lines stay at the exact timestamps. Only the text moves to prevent
// clipping at the edge of the plot or overlap on very short replays.
export function timeLabels(entry: number, close: number, width: number) {
  const half = Math.min(width < 290 ? 43 : 67, width / 4);
  const middle = Math.max(
    2 * half,
    Math.min(width - 2 * half, (entry + close) / 2)
  );
  return {
    left: Math.max(half, Math.min(middle - half, entry)),
    right: Math.min(width - half, Math.max(middle + half, close)),
  };
}
