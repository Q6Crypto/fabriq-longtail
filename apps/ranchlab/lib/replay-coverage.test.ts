import { deepEqual, equal } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dayBook } from "./day-book";
import { checkExample, defaults, recalculate } from "./fixtures/day";
import { depthCoverage, widthAtAnchor } from "./replay-coverage";

const file = new URL("./fixtures/data/pump-day.json", import.meta.url);
const example = checkExample(JSON.parse(readFileSync(file, "utf8")));

test("coverage and requested versus effective widths use the same pre-entry anchor", async () => {
  const day = await example;
  const { Aggressive, Balanced, Conservative } = recalculate(day, defaults);
  deepEqual(depthCoverage(Aggressive, day.snapshot), {
    count: 100,
    maxGap: 15,
  });
  equal(Aggressive.coverage.carriedMinutes, 483);
  equal(Aggressive.coverage.estimatedPriceMinutes, 57);
  for (const [row, requested, effective] of [
    [Aggressive, "2.24%", "2.40%"],
    [Balanced, "5.44%", "5.60%"],
    [Conservative, "6.72%", "6.88%"],
  ] as const) {
    equal(widthAtAnchor(row.range, dayBook.anchor), requested);
    equal(widthAtAnchor(row.effectiveRange, dayBook.anchor), effective);
  }
});

test("positive depth gaps include both edges, ignore duplicate slots and honor bin depth", async () => {
  const { original: result, snapshot } = await example;
  const sample = (
    slot: number,
    liquidity: number | null = 1,
    binValue?: number
  ) => ({
    slot,
    liquidity,
    price: 1,
    binValue,
  });
  const samples = [
    sample(1300),
    sample(900, 0, 2),
    sample(1000),
    sample(1000),
    sample(400, null, 0),
    sample(-1),
    sample(1441),
  ];
  deepEqual(depthCoverage(result, { ...snapshot, samples }), {
    count: 2,
    maxGap: 1000,
  });
  deepEqual(
    depthCoverage({ ...result, model: "bins" }, { ...snapshot, samples }),
    { count: 1, maxGap: 900 }
  );
  deepEqual(depthCoverage(result, { ...snapshot, samples: [sample(20)] }), {
    count: 1,
    maxGap: 1420,
  });
  deepEqual(
    depthCoverage(result, {
      ...snapshot,
      samples: [sample(0, 0), sample(900, null)],
    }),
    { count: 0, maxGap: null }
  );
  deepEqual(depthCoverage(result), { count: 100, maxGap: null });
  deepEqual(depthCoverage(result, { ...snapshot, end: 0 }), {
    count: 100,
    maxGap: null,
  });
});
