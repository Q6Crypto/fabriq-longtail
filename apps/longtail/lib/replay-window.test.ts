import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import {
  chartIntervals,
  intervalMs,
  maxMinutes,
} from "@fabriq/longtail-contracts";
import {
  historyInterval,
  lookbackInterval,
  lookbackWindow,
  previewClock,
  replayCandles,
  replayInterval,
  replayView,
  timeLabels,
} from "./replay-window";

const end = Date.UTC(2026, 11, 13, 2, 17);
test("fitting a pinned history window allows for the distance to the latest candle", () => {
  const run = lookbackWindow(60, end - 8 * 86_400_000);
  equal(historyInterval("1m", run, end), "1h");
  equal(historyInterval("4h", run, end), "4h");
  equal(historyInterval("1m", lookbackWindow(60, end), end), "1m");
});
function windowFor(minutes: number) {
  return { start: end - minutes * 60_000, end };
}

test("lookbacks end at the latest whole minute and preserve custom durations", () => {
  for (const minutes of [1, 1563, maxMinutes]) {
    deepEqual(lookbackWindow(minutes, end), windowFor(minutes));
    deepEqual(lookbackWindow(minutes, end + 59_999), windowFor(minutes));
  }
});

test("the preview advances both ends when the worker can replay a new minute", () => {
  const before = previewClock(end + 11_999);
  const after = previewClock(before.next);
  equal(before.end, end - 60_000);
  equal(before.next, end + 12_000);
  equal(after.end, end);
  equal(after.next, end + 72_000);
  for (const minutes of [1, 60, 360, 1440, 1563, 10_080, maxMinutes]) {
    const first = lookbackWindow(minutes, before.end);
    const second = lookbackWindow(minutes, after.end);
    deepEqual(second, windowFor(minutes));
    equal(second.start - first.start, 60_000);
    equal(second.end - first.end, 60_000);
  }
});

test("returning to the chart resyncs to the latest settled minute across UTC midnight", () => {
  const midnight = Date.UTC(2026, 11, 14);
  const { end: close, next } = previewClock(midnight + 7000);
  equal(close, midnight - 60_000);
  equal(next, midnight + 12_000);
  const resumed = previewClock(midnight + 70 * 60_000 + 38_000);
  equal(resumed.end, midnight + 70 * 60_000);
  equal(resumed.next, midnight + 71 * 60_000 + 12_000);
});

test("each preset selects a readable desktop interval when switching lookbacks", () => {
  for (const [minutes, interval] of [
    [60, "1m"],
    [360, "5m"],
    [1440, "15m"],
    [10_080, "1h"],
    [maxMinutes, "4h"],
  ] as const) {
    equal(lookbackInterval(windowFor(minutes), 900), interval);
  }
});

test("lookbacks fit the full period in one page on mobile and desktop", () => {
  equal(lookbackInterval(windowFor(10_080), 370), "4h");
  equal(lookbackInterval(windowFor(maxMinutes), 370), "1d");
  for (const width of [300, 370, 900]) {
    for (const minutes of [
      1,
      60,
      360,
      1440,
      1563,
      10_080,
      43_199,
      maxMinutes,
    ]) {
      const run = lookbackWindow(minutes, end + 31_000);
      const interval = lookbackInterval(run, width);
      const span = replayView(run, interval, width);
      ok(span);
      ok(span.from < run.start && run.end < span.to);
      ok((span.to - span.from) / intervalMs[interval] <= 400);
    }
  }
});

test("the fit keeps readable candle sizes and adapts the interval for extreme windows", () => {
  equal(replayInterval("5m", windowFor(60), 900), "5m");
  equal(replayInterval("5m", windowFor(1440), 900), "5m");
  equal(replayInterval("5m", windowFor(1440), 370), "15m");
  equal(replayInterval("1d", windowFor(1), 370), "1m");
  equal(replayInterval("1m", windowFor(43_200), 900), "4h");
  equal(replayView(windowFor(43_200), "1m", 900), undefined);
});

test("the guide uses the containing UTC candle without rounding the exact run times", () => {
  const run = windowFor(60);
  const { entry, close } = replayCandles(run, "5m");
  equal(entry, Date.UTC(2026, 11, 13, 1, 15));
  equal(close, Date.UTC(2026, 11, 13, 2, 15));
  equal(run.end, end);
});

test("every interval fits both endpoints inside one page from one minute to 30 days", () => {
  for (const width of [300, 370, 800, 1560]) {
    for (const current of chartIntervals) {
      for (const minutes of [1, 5, 60, 320, 1440, 1501, 10_080, maxMinutes]) {
        const run = windowFor(minutes);
        const interval = replayInterval(current, run, width);
        const span = replayView(run, interval, width);
        ok(span);
        const { entry, close } = replayCandles(run, interval);
        ok(span.from < entry && entry < close && close < span.to);
        ok(span.from < run.start && run.end < span.to);
        ok((span.to - span.from) / intervalMs[interval] <= 400);
      }
    }
  }
});

test("entry and close labels remain separate on adjacent candles and during pans", () => {
  for (const width of [170, 250, 290, 820]) {
    for (const start of [-500, 0, width / 2, width - 1, width + 500]) {
      const { left, right } = timeLabels(start, start + 1, width);
      const spacing = width < 290 ? 80 : 120;
      ok(left >= spacing / 2);
      ok(right <= width - spacing / 2);
      ok(right - left >= spacing);
    }
  }
});
