import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import type { SimulationResult } from "@fabriq/ranchlab-contracts";
import type { ReplaySnapshot } from "@fabriq/ranchlab-contracts/replay";
import { positionReplay } from "./position-replay";

const snapshot: ReplaySnapshot = {
  version: 1,
  market: {
    dex: "orca_whirlpool",
    binStep: 4,
    baseDecimals: 9,
    quoteDecimals: 6,
  },
  start: 1_800_000_000_000,
  end: 1_800_000_060_000,
  rows: [100, 0, 0, 1, 0, 100_000, 102, 99, 103, 1, 40, 100_000],
  requested: 0,
  samples: [],
  status: "unsupported",
  estimatedPriceMinutes: 0,
  hourlyFeeMinutes: 0,
};

const input = (low: number) => ({
  pool: "test",
  minutes: 1,
  capital: 1000,
  range: { low, high: 105 },
});

function frames() {
  let callback: FrameRequestCallback | undefined;
  return {
    requestAnimationFrame(fn: FrameRequestCallback) {
      callback = fn;
      return 1;
    },
    cancelAnimationFrame() {
      callback = undefined;
    },
    next() {
      const run = callback;
      callback = undefined;
      run?.(0);
      return !!run;
    },
  };
}

test("rapid edits use the last bounds, preserve the window and cancel unfinished input", async () => {
  const clock = frames();
  const results: (SimulationResult | null)[] = [];
  const first = Promise.withResolvers<void>();
  const session = positionReplay(
    snapshot,
    (result) => {
      results.push(result);
      first.resolve();
    },
    clock
  );
  try {
    session.update(input(96));
    session.update(input(97));
    session.update(input(98));
    ok(clock.next());
    await first.promise;
    equal(results.length, 1);
    const result = results[0];
    ok(result);
    deepEqual(result.range, input(98).range);
    equal(result.start, snapshot.start);
    equal(result.end, snapshot.end);
    equal(result.pnlSeries.at(-1)?.pnl, result.pnl);
    session.update(input(99));
    session.update();
    clock.next();
    equal(results.length, 1);
    session.update(input(100));
  } finally {
    session.dispose();
  }
  equal(clock.next(), false);
});

test("clearing and retyping a deposit applies the latest amount and bounds together", async () => {
  const clock = frames();
  const done = Promise.withResolvers<SimulationResult | null>();
  const session = positionReplay(snapshot, done.resolve, clock);
  try {
    session.update({ ...input(96), capital: 500 });
    session.update();
    ok(clock.next());
    session.update({ ...input(98), capital: 25 });
    session.update({ ...input(98), capital: 2500.75 });
    ok(clock.next());
    const result = await done.promise;
    ok(result);
    equal(result.capital, 2500.75);
    deepEqual(result.range, input(98).range);
    equal(result.start, snapshot.start);
    equal(result.end, snapshot.end);
    equal(result.pnlSeries.at(-1)?.pnl, result.pnl);
    equal(clock.next(), false);
  } finally {
    session.dispose();
  }
});

test("the newest range is calculated after an in-flight edit is invalidated", async () => {
  const results: (SimulationResult | null)[] = [];
  const done = Promise.withResolvers<void>();
  const session = positionReplay(
    snapshot,
    (result) => {
      results.push(result);
      done.resolve();
    },
    {
      requestAnimationFrame(fn) {
        queueMicrotask(() => fn(0));
        return 1;
      },
      cancelAnimationFrame() {
        // This clock only schedules microtasks.
      },
    }
  );
  try {
    session.update(input(96));
    await Promise.resolve();
    session.update();
    session.update(input(99));
    await done.promise;
    deepEqual(
      results.map((result) => result?.range),
      [input(99).range]
    );
  } finally {
    session.dispose();
  }
});
