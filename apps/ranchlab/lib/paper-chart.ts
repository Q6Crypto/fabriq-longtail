import { type ChartInterval, intervalMs } from "@fabriq/ranchlab-contracts";
import type { PaperView } from "./paper";
import { lookbackWindow } from "./replay-window";
import { type PoolRange, pricePosition, type RangeAxis } from "./vela-range";

export function openForChart(positions: PaperView[], pool: string) {
  return positions
    .filter((p) => p.pool === pool && p.closedAt === null)
    .sort((a, b) => b.openedAt - a.openedAt);
}

// An explicit missing ID must never silently display a different position.
// null is the editable draft, undefined is the default paper view.
export function chartSelection(open: PaperView[], id?: string | null) {
  return id === undefined ? open[0] : open.find((p) => p.id === id);
}

export function paperMinutes(openedAt: number | undefined, now: number) {
  if (openedAt === undefined) {
    return 60;
  }
  return Math.max(60, Math.ceil((now - openedAt) / intervalMs["1m"]));
}

export function paperWindow(openedAt: number | undefined, now: number) {
  return lookbackWindow(paperMinutes(openedAt, now), now);
}

export function openingCandle(openedAt: number, interval: ChartInterval) {
  const step = intervalMs[interval];
  return Math.floor(openedAt / step) * step;
}

// Keep both bound labels visible even when the market has moved entirely
// above or below the position, or the price axis has been inverted.
export function paperLevels(axis: RangeAxis, range: PoolRange) {
  const low = pricePosition(axis, range.low);
  const high = pricePosition(axis, range.high);
  const top = Math.min(low, high);
  const bottom = Math.max(low, high);
  const inset = Math.min(0.2, 16 / axis.height);
  // Reserve space for Vela's opening badge at the foot of the plot.
  const floor = 1 - Math.min(0.3, 38 / axis.height);
  const gap = Math.min(0.5, 30 / axis.height);
  const first = Math.max(inset, Math.min(floor - gap, top));
  const last = Math.min(floor, Math.max(first + gap, bottom));
  return {
    top: Math.min(1, Math.max(0, top)),
    bottom: Math.min(1, Math.max(0, bottom)),
    high: { at: high, label: axis.inverted ? last : first },
    low: { at: low, label: axis.inverted ? first : last },
  };
}
