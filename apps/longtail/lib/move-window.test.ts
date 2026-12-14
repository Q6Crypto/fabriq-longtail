import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { intervalMs, maxMinutes } from "@fabriq/longtail-contracts";
import { moveWindow } from "./move-window";
import { lookbackWindow } from "./replay-window";

const minute = intervalMs["1m"];
const end = Date.UTC(2026, 11, 13, 0, 30);
const initial = lookbackWindow(60, end);
const { start } = initial;
const limits = {
  latest: end + 10 * minute + 500,
  earliest: start - 10 * minute - 500,
};

test("dragging either edge moves only that edge in whole minutes", () => {
  deepEqual(moveWindow(initial, "entry", 1.6 * minute, limits), {
    start: start + 2 * minute,
    end,
  });
  deepEqual(moveWindow(initial, "close", -1.6 * minute, limits), {
    start,
    end: end - 2 * minute,
  });
  deepEqual(moveWindow(initial, "entry", 0.4 * minute, limits), initial);
  deepEqual(moveWindow(initial, "close", Number.NaN, limits), initial);
});

test("a drag cannot cross the opposite edge, pool creation or the last settled minute", () => {
  const far = minute * 100;
  deepEqual(moveWindow(initial, "entry", far, limits), {
    start: end - minute,
    end,
  });
  deepEqual(moveWindow(initial, "close", -far, limits), {
    start,
    end: start + minute,
  });
  equal(moveWindow(initial, "entry", -far, limits).start, start - 10 * minute);
  equal(moveWindow(initial, "close", far, limits).end, end + 10 * minute);
});

test("moving the whole position preserves duration across UTC midnight and at limits", () => {
  for (const [delta, shift] of [
    [-200, -10],
    [-3, -3],
    [5, 5],
    [100, 10],
  ] as const) {
    deepEqual(
      moveWindow(initial, "window", delta * minute, limits),
      lookbackWindow(60, end + shift * minute)
    );
  }
  deepEqual(
    moveWindow(initial, "window", -minute, {
      latest: end,
      earliest: start + minute,
    }),
    initial
  );
});

test("entry and close support old dates but cap each individual replay at 30 days", () => {
  const far = 90 * 1440 * minute;
  const history = { latest: end + far };
  equal(
    moveWindow(initial, "entry", -far, history).start,
    end - maxMinutes * minute
  );
  equal(
    moveWindow(initial, "close", far, history).end,
    start + maxMinutes * minute
  );
  deepEqual(
    moveWindow(initial, "window", -far, history),
    lookbackWindow(60, end - far)
  );
});
