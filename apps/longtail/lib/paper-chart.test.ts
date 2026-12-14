import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { chartIntervals, intervalMs } from "@fabriq/longtail-contracts";
import { openingCandle, paperLevels, paperWindow } from "./paper-chart";
import { lookbackInterval, replayView } from "./replay-window";

test("new and older open positions fit at the latest candle with no simulated close", () => {
  const now = Date.UTC(2026, 11, 14, 1, 12, 43);
  for (const age of [0, 3000, 3_600_000, 86_400_000, 45 * 86_400_000]) {
    const at = now - age;
    const run = paperWindow(at, now);
    const interval = lookbackInterval(run, 390);
    const view = replayView(run, interval, 390);
    ok(view && view.from < at && view.to > now);
    for (const step of chartIntervals) {
      const candle = openingCandle(at, step);
      ok(candle <= at && candle + intervalMs[step] > at);
    }
  }
  deepEqual(paperWindow(now, now), paperWindow(undefined, now));
});

test("the paper overlay keeps min and max readable on narrow, offscreen and inverted ranges", () => {
  const scale = { height: 300, min: 50, max: 100 };
  for (const inverted of [true, false]) {
    for (const log of [true, false]) {
      const axis = { ...scale, log, inverted };
      for (const range of [
        { low: 15, high: 20 },
        { low: 150, high: 160 },
        { low: 60, high: 60.01 },
        { low: 30, high: 140 },
      ]) {
        const { top, bottom, high, low } = paperLevels(axis, range);
        ok(top >= 0 && top <= bottom && bottom <= 1);
        ok(
          Math.min(high.label, low.label) > 0 &&
            Math.max(high.label, low.label) < 1
        );
        ok(Math.abs(high.label - low.label) * axis.height >= 29.99);
        equal(high.label > low.label, inverted);
        equal(high.at > low.at, inverted);
      }
    }
  }
});
