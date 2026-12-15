import { intervalMs, maxMinutes } from "@fabriq/ranchlab-contracts";
import type { ReplayWindow } from "./replay-window";

export type WindowPart = "entry" | "close" | "window";
export type WindowEdit = (
  phase: "start" | "move" | "commit" | "cancel",
  window: ReplayWindow
) => void;

const minute = intervalMs["1m"];
const longest = maxMinutes * minute;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

// Compute from the gesture origin so that sub-minute motion accumulates
// and dragging back from a constraint restores the original timestamps.
export function moveWindow(
  original: ReplayWindow,
  part: WindowPart,
  deltaMs: number,
  limits: { latest: number; earliest?: number }
): ReplayWindow {
  const { start, end } = original;
  const delta = Math.round(deltaMs / minute) * minute;
  const earliest = Math.ceil((limits.earliest ?? minute) / minute) * minute;
  const latest = Math.floor(limits.latest / minute) * minute;
  if (!Number.isFinite(delta) || delta === 0 || latest - earliest < minute) {
    return original;
  }
  if (part === "entry") {
    const min = Math.max(earliest, end - longest);
    return min >= end
      ? original
      : { start: clamp(start + delta, min, end - minute), end };
  }
  if (part === "close") {
    const max = Math.min(latest, start + longest);
    return max <= start
      ? original
      : { start, end: clamp(end + delta, start + minute, max) };
  }
  if (end - start > latest - earliest) {
    return original;
  }
  const shift = clamp(delta, earliest - start, latest - end);
  return { start: start + shift, end: end + shift };
}
