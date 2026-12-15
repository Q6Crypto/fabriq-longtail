import { deepEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { intervalMs } from "@fabriq/ranchlab-contracts";
import { dayBook } from "./day-book";
import { checkExample, defaults, recalculate } from "./fixtures/day";
import { edgeScenario } from "./range-outcomes";
import { type Recommendations, stressDays } from "./range-recommendations";
import { stressDistribution } from "./stress-distribution";
import { xsolBook } from "./xsol-book";

async function load(name: "pump" | "xsol" | "meteora" = "pump") {
  const file = name === "meteora" ? "pump-meteora" : `${name}-day`;
  const url = new URL(`./fixtures/data/${file}.json`, import.meta.url);
  const day = await checkExample(JSON.parse(readFileSync(url, "utf8")), name);
  return {
    result: day.original,
    snapshot: day.snapshot,
    book: name === "xsol" ? xsolBook : dayBook,
    budget: 25,
  };
}

function moves(intraday: number[]): Recommendations {
  ok(dayBook.stress);
  return { ...dayBook, stress: { ...dayBook.stress, intraday } };
}

function close(actual: number, expected: number) {
  ok(Math.abs(actual - expected) < 1e-8, `${actual} vs ${expected}`);
}

test("the 95th percentile uses the paired held inventory and ignores missing days", async () => {
  for (const name of ["pump", "xsol"] as const) {
    const input = await load(name);
    const result = stressDistribution(input);
    ok(result && input.book.stress);
    const { entry, entryPrice } = input.result;
    equal(result.total, name === "pump" ? 180 : 88);
    equal(result.exceeded, name === "pump" ? 110 : 53);
    equal(result.tailDrop, input.book.stress.intraday[name === "pump" ? 9 : 4]);
    close(result.tailHoldLoss, entry.base * entryPrice * result.tailDrop);
    equal(result.tailLoss.toFixed(2), name === "pump" ? "115.68" : "193.25");
    equal(result.worstLoss.toFixed(2), name === "pump" ? "231.59" : "566.10");
    equal(result.medianLoss.toFixed(2), name === "pump" ? "35.79" : "38.69");
  }
});

test("unsorted shocks preserve zero days, both middle observations and exact budget ties", async () => {
  const input = await load();
  const intraday = [0, 0.1, 0.05, 0];
  const book = moves(intraday);
  const result = stressDistribution({ ...input, book, budget: 0.05 });
  ok(result);
  const { losses } = result;
  equal(losses[0], 0.05);
  equal(losses[3], 0.05);
  equal(result.exceeded, 2);
  equal(result.tailLoss, losses[1]);
  equal(result.medianLoss, (0.05 + losses[2]) / 2);
  equal(result.worstDrop, 0.1);
  equal(stressDistribution({ ...input, book, budget: losses[2] })?.exceeded, 1);
  deepEqual(intraday, [0, 0.1, 0.05, 0]);
});

test("seven-day sizing requires complete seven-day history with a matching pre-entry horizon", async () => {
  const { result, snapshot } = await load();
  const minutes = 10_080;
  const end = result.start + minutes * intervalMs["1m"];
  const midnight =
    Math.floor(result.start / intervalMs["1d"]) * intervalMs["1d"];
  const week = {
    intraday: [0.5],
    days: 7,
    worstDay: midnight - 7 * intervalMs["1d"],
  };
  const run = (stress: Recommendations["stress"]) =>
    stressDistribution({
      book: { ...dayBook, interval: "1h", windowMinutes: minutes, stress },
      result: { ...result, minutes, end },
      snapshot: { ...snapshot, end },
      budget: 25,
    });
  const history = run(week);
  equal(history?.days, 7);
  equal(history?.exceeded, 1);
  equal(run({ ...week, days: undefined }), undefined);
  equal(
    run({ ...week, worstDay: week.worstDay + intervalMs["1d"] }),
    undefined
  );
  equal(run({ ...week, intraday: new Array(175).fill(0.1) }), undefined);
});

test("all native CLMM and DLMM revaluations agree with individual stresses across quote reversals", async () => {
  for (const venue of ["pump", "xsol", "meteora"] as const) {
    const input = await load(venue);
    const { book, result: r, snapshot } = input;
    ok(book.stress);
    for (const quoteChange of [-0.1, 0, 0.1]) {
      const series = stressDistribution({ ...input, quoteChange });
      ok(series);
      for (const [i, drop] of book.stress.intraday.entries()) {
        const edge = edgeScenario(r, snapshot, drop, quoteChange);
        ok(edge?.adverse !== undefined);
        close(series.losses[i], Math.max(0, -edge.adverse));
      }
      const held =
        r.entry.base * r.entryPrice * series.tailDrop -
        r.entry.quote * r.entryQuoteUsd * quoteChange;
      close(series.tailHoldLoss, Math.max(0, held));
    }
  }
});

test("equal moves keep the token mix and charge the LP once even with a single observation", async () => {
  const input = await load();
  const series = stressDistribution({
    ...input,
    quoteChange: -0.1,
    book: moves([0.1]),
    budget: 100.05,
  });
  ok(series);
  equal(series.tailHoldLoss, 100);
  equal(series.tailLoss, 100.05);
  equal(series.exceeded, 0);
  equal(series.medianLoss, series.worstLoss);
  const gains = stressDistribution({
    ...input,
    quoteChange: 0.1,
    book: moves([0]),
    budget: 0,
  });
  ok(gains);
  equal(gains.exceeded, 0);
  equal(gains.tailLoss, 0);
  equal(gains.tailHoldLoss, 0);
});

test("resizing uses the current capital and cost, independent of realized fees", async () => {
  const input = await load();
  const { result: original, snapshot } = input;
  const day = { original, snapshot, example: "pump" as const };
  const result = recalculate(day, { ...defaults, capital: "107.75" }).Balanced;
  const resized = stressDistribution({ ...input, result });
  ok(resized);
  equal(resized.exceeded, 0);
  equal(resized.worstLoss.toFixed(2), "25.00");
  const larger = recalculate(day, { ...defaults, capital: "107.76" }).Balanced;
  equal(stressDistribution({ ...input, result: larger })?.exceeded, 1);
  deepEqual(
    stressDistribution({ ...input, result: { ...result, fees: 0 } }),
    resized
  );
});

test("incomplete or stale histories, invalid drops and inconsistent entry marks fail closed", async () => {
  const input = await load();
  const { result, snapshot } = input;
  const day = intervalMs["1d"];
  const cutoff = Math.floor(result.start / day) * day;
  const invalid: Recommendations[] = [
    { ...dayBook, stress: undefined },
    { ...dayBook, source: "GeckoTerminal" },
    { ...dayBook, asOf: result.start + intervalMs["5m"] },
    { ...dayBook, asOf: result.start - intervalMs["1h"] },
    { ...dayBook, stress: { intraday: [0.1], worstDay: cutoff } },
    { ...dayBook, stress: { intraday: [0.1], worstDay: cutoff - day * 181 } },
    moves([]),
    moves([0, 1]),
    moves([-0.1]),
    moves([Number.NaN]),
    moves(Array.from({ length: stressDays + 1 }, () => 0)),
  ];
  for (const book of invalid) {
    equal(stressDistribution({ ...input, book }), undefined);
  }
  for (const budget of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    equal(stressDistribution({ ...input, budget }), undefined);
    equal(stressDistribution({ ...input, quoteChange: budget }), undefined);
  }
  const foreign = await load("meteora");
  equal(
    stressDistribution({ ...input, snapshot: foreign.snapshot }),
    undefined
  );
  equal(
    stressDistribution({
      ...input,
      snapshot: { ...snapshot, end: snapshot.end + 60_000 },
    }),
    undefined
  );
  equal(
    stressDistribution({ ...input, result: { ...result, capital: 100 } }),
    undefined
  );
});
