import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import type { PriceAxisTickContext } from "@luxalgo/vela";
import { moveBound, priceAt, pricePosition, priceScale } from "./vela-range";

const pane: PriceAxisTickContext = {
  pane: { id: "price", kind: "price" },
  min: 10,
  max: 90,
  log: false,
  height: 400,
  fontSize: 12,
  mode: "price",
  priceToY: (price) => 5 * (90 - price),
  defaults: [],
};

test("Vela's price pane determines the range regardless of other panes", () => {
  equal(
    priceScale({ ...pane, pane: { id: "volume", kind: "study" } }),
    undefined
  );
  equal(priceScale({ ...pane, height: 0 }), undefined);
  equal(priceScale({ ...pane, max: pane.min }), undefined);
  const axis = priceScale(pane);
  ok(axis);
  equal(pricePosition(axis, 70), 0.25);
  equal(priceAt(axis, 0.25), 70);
  equal(pricePosition(axis, 110), -0.25);
  equal(pricePosition(axis, 2), 1.1);
});
test("dragged bounds match logarithmic and upside-down price axes after rescaling", () => {
  for (const inverted of [true, false]) {
    for (const log of [true, false]) {
      const axis = priceScale({
        ...pane,
        log,
        min: 0.000_001,
        max: 0.0001,
        height: 253,
        priceToY: (price) => (inverted ? price : -price),
      });
      ok(axis);
      equal(axis.inverted, inverted);
      const midpoint = log ? 0.000_01 : 0.000_050_5;
      ok(Math.abs(priceAt(axis, 0.5) - midpoint) < 1e-14);
      for (const fraction of [0, 0.1, 0.5, 0.8, 1]) {
        const price = priceAt(axis, fraction);
        ok(Math.abs(pricePosition(axis, price) - fraction) < 1e-12);
      }
    }
  }
});

test("the two handles preserve positive ordered limits, even for very small prices", () => {
  const range = { low: 0.000_000_14, high: 0.000_000_16 };
  for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY, -1, 0]) {
    equal(moveBound(range, "low", invalid), range);
  }
  equal(moveBound(range, "low", range.high), range);
  equal(moveBound(range, "high", range.low / 2), range);
  deepEqual(moveBound(range, "high", 0.000_000_17), {
    low: range.low,
    high: 0.000_000_17,
  });
  deepEqual(moveBound(range, "low", 0.000_000_15), {
    low: 0.000_000_15,
    high: range.high,
  });
});
