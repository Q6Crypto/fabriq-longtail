import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { createBoundsLayer } from "../components/vela-bounds";
import {
  effectiveBounds,
  replayQuotes,
  visibleQuoteIndices,
} from "./effective-bounds";

const minute = 60_000;
const start = Date.UTC(2026, 11, 14, 10, 37);
const end = start + 3 * minute;
const range = { low: 12, high: 24 };
const result = { start, end, effectiveRange: range, entryQuoteUsd: 60 };
const rows = [60, 0, 55, 65].flatMap((mark) => [1, 0, 0, mark, 5, 1000]);

test("the entry USD range stays fixed in native quote across carried marks", () => {
  const quotes = replayQuotes({ start, end, rows });
  const band = effectiveBounds(quotes, result);
  ok(band);
  deepEqual(Array.from(band.usd), [60, 60, 55, 65]);
  deepEqual([band.low, band.high], [0.2, 0.4]);
  equal(
    effectiveBounds(quotes, { ...result, effectiveRange: null }),
    undefined
  );
  equal(effectiveBounds(quotes, { ...result, end: end + minute }), undefined);
  equal(effectiveBounds(quotes, { ...result, entryQuoteUsd: 61 }), undefined);
  equal(effectiveBounds(undefined, result), undefined);
  equal(replayQuotes({ start, end, rows: rows.slice(6) }), undefined);
  equal(replayQuotes({ start, end, rows: rows.map(() => 0) }), undefined);
});

test("30 days fit a phone with ordered extremes, endpoints and precise zoom", () => {
  const usd = new Float64Array(43_201).fill(1);
  usd[10] = 1.3;
  usd[11] = 0.7;
  const history = { start, end: start + 43_200 * minute, usd };
  const indices = visibleQuoteIndices(
    history,
    { from: start, to: history.end },
    300
  );
  deepEqual(indices.slice(0, 3), [0, 10, 11]);
  equal(indices.at(-1), 43_200);
  ok(indices.length <= 602);
  deepEqual(
    visibleQuoteIndices(
      history,
      { from: start + minute / 2, to: end - 1 },
      300
    ),
    [0, 1, 2, 3]
  );
  deepEqual(
    visibleQuoteIndices(history, { from: start - minute, to: start - 1 }, 300),
    []
  );
});

test("Vela paints exact time and price coordinates through pans, resizes, edits and hiding", () => {
  const layer = createBoundsLayer();
  const quotes = replayQuotes({ start, end, rows });
  const points: number[][] = [];
  const plot = (x: number, y: number) => points.push([x, y]);
  const noop = () => {
    // Only the projected path and clear operations are recorded.
  };
  const ctx = {
    canvas: { width: 800, height: 400 },
    moveTo: plot,
    lineTo: plot,
    save: noop,
    restore: noop,
    beginPath: noop,
    clip: noop,
    setTransform: noop,
    rect: noop,
    stroke: noop,
    clearRect: () => {
      points.length = 0;
    },
  };
  const canvas = {
    style: {},
    getContext: () => ctx,
  } as unknown as HTMLCanvasElement;
  const frame = (offset: number, width: number) =>
    ({
      coords: {
        width,
        dpr: 2,
        barCount: 5,
        visibleTimeRange: () => ({ from: start, to: end }),
        // A gap in the chart compresses the last two minutes.
        timeToX: (time: number) =>
          offset + [0, 20, 25, 30][(time - start) / minute],
        priceToY: (price: number) => width / 2 - price,
      },
      bounds: { top: 0, height: 200 },
      scale: {},
    }) as unknown as Parameters<typeof layer.render>[0];
  layer.mount(canvas);
  equal(canvas.style.pointerEvents, "none");
  layer.render(frame(10, 400));
  equal(points.length, 0);
  layer.update(effectiveBounds(quotes, result));
  deepEqual(points, [
    [10, 188],
    [30, 188],
    [35, 189],
    [40, 187],
    [10, 176],
    [30, 176],
    [35, 178],
    [40, 174],
  ]);
  layer.render(frame(25, 300));
  deepEqual(points[0], [25, 138]);
  layer.update(
    effectiveBounds(quotes, { ...result, effectiveRange: { low: 6, high: 12 } })
  );
  deepEqual(points.at(-1), [55, 137]);
  layer.update(undefined);
  equal(points.length, 0);
  layer.destroy();
});
