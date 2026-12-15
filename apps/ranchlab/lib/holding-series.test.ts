import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { intervalMs, maxMinutes } from "@fabriq/ranchlab-contracts";
import {
  type ReplaySnapshot,
  replay,
  restoreReplay,
} from "@fabriq/ranchlab-contracts/replay";
import { captures, checkExample } from "./fixtures/day";
import { holdingSeries } from "./holding-series";

const minute = intervalMs["1m"];

for (const capture of ["pump", "xsol", "raydium", "meteora"] as const) {
  test(`${capture} holding values match decoded prices at every downsampled LP mark`, async () => {
    const file = new URL(
      `./fixtures/data${captures[capture].file}`,
      import.meta.url
    );
    const { original, snapshot } = await checkExample(
      JSON.parse(readFileSync(file, "utf8")),
      capture
    );
    const held = holdingSeries(original, snapshot);
    ok(held);
    equal(held.length, original.pnlSeries.length);
    equal(held[0], 0);
    equal(held.at(-1), original.holdValue - original.capital);
    const { data } = restoreReplay(snapshot);
    ok(held.length < data.history.points.length);
    if (capture === "meteora") {
      equal(original.model, "bins");
    }
    const points = new Map(data.history.points.map((p) => [p.time, p]));
    for (const [i, mark] of original.pnlSeries.entries()) {
      const point = points.get(mark.time);
      ok(point);
      const sample = data.helius.samples.find((s) => s.slot === point.slot);
      const baseUsd = (sample?.price ?? point.price) * point.quoteUsd;
      const expected =
        original.entry.base * baseUsd +
        original.entry.quote * point.quoteUsd -
        original.capital;
      ok(Math.abs(held[i] - expected) < 1e-9);
    }
  });
}

function fixture() {
  const start = Date.UTC(2026, 11, 13);
  const snapshot: ReplaySnapshot = {
    version: 1,
    market: { dex: "raydium_cpmm", baseDecimals: 6, quoteDecimals: 6 },
    start,
    end: start + 4 * minute,
    rows: [
      [10, 0, 0, 1, 0, 1000],
      [0, 0, 0, 0, 2, 1000],
      [0, 0, 0, 2, 2, 1000],
      [16, 0, 0, 0, 2, 1000],
      [0, 0, 0, 0.5, 2, 1000],
    ].flat(),
    requested: 3,
    status: "complete",
    samples: [
      { slot: 0, price: 20, liquidity: 100 },
      { slot: 1, price: 30, liquidity: 100 },
      { slot: 4, price: 8, liquidity: 100 },
    ],
    estimatedPriceMinutes: 0,
    hourlyFeeMinutes: 0,
  };
  const { market, data } = restoreReplay(snapshot);
  const result = replay(
    { pool: "pool", capital: 200, costUsd: 3, range: null, minutes: 4 },
    market,
    data
  );
  return { result, snapshot };
}

test("sample prices apply only to their minute, quotes move independently and LP costs stay out", () => {
  const { result, snapshot } = fixture();
  equal(result.pnlSeries[0].pnl, -3);
  ok(result.fees > 0);
  const held = holdingSeries(result, snapshot);
  ok(held);
  deepStrictEqual(
    held.map((pnl) => Math.round(pnl)),
    [0, 50, 100, 160, -130]
  );
  // A range or deposit edit can reuse the same sampled prices.
  const doubled = {
    ...result,
    capital: 400,
    holdValue: result.holdValue * 2,
    entry: { base: result.entry.base * 2, quote: result.entry.quote * 2 },
  };
  deepStrictEqual(
    holdingSeries(doubled, snapshot),
    held.map((n) => n * 2)
  );
});

test("a 30-day sparse chart recovers both columns even when the changes fall between markers", () => {
  const { result, snapshot } = fixture();
  const end = snapshot.start + maxMinutes * minute;
  const rows = new Array<number>((maxMinutes + 1) * 6).fill(0);
  rows[0] = 10;
  rows[3] = 1;
  rows[100 * 6] = 16;
  rows[200 * 6 + 3] = 2;
  rows[maxMinutes * 6 + 3] = 0.5;
  const points = [0, 1, 150, 300, 400, maxMinutes].map((slot) => ({
    time: snapshot.start + slot * minute,
    pnl: 0,
  }));
  snapshot.samples[2].slot = maxMinutes;
  const held = holdingSeries(
    { ...result, minutes: maxMinutes, end, pnlSeries: points },
    { ...snapshot, end, rows }
  );
  ok(held);
  deepStrictEqual(
    held.map((n) => Math.round(n)),
    [0, 50, -20, 160, 160, -130]
  );
});

test("missing endpoints, fractional minutes, repeated or unsorted marks and mismatched results fail closed", () => {
  const { result, snapshot } = fixture();
  const [a, b, c, d, e] = result.pnlSeries;
  for (const pnlSeries of [
    [],
    [a, b],
    [b, e],
    [a, b, b, e],
    [a, d, c, e],
    [a, { ...b, time: b.time + 1 }, e],
    [a, { ...c, pnl: Number.NaN }, e],
  ]) {
    equal(holdingSeries({ ...result, pnlSeries }, snapshot), undefined);
  }
  for (const bad of [
    { minutes: 3 },
    { entryPrice: 21 },
    { exitQuoteUsd: 0.7 },
    { holdValue: result.holdValue + 1 },
    { capital: 250 },
    { entry: { base: -1, quote: 220 } },
  ]) {
    equal(holdingSeries({ ...result, ...bad }, snapshot), undefined);
  }
});

test("incomplete rows, ambiguous samples and unusable prices suppress the holding line", () => {
  const { result, snapshot } = fixture();
  equal(
    holdingSeries(result, { ...snapshot, end: snapshot.end + minute }),
    undefined
  );
  equal(
    holdingSeries(result, { ...snapshot, rows: snapshot.rows.slice(6) }),
    undefined
  );
  for (const bad of [{ slot: 0 }, { slot: 5 }, { slot: 1.5 }, { price: 0 }]) {
    const samples = [...snapshot.samples];
    samples[1] = { ...samples[1], ...bad };
    equal(holdingSeries(result, { ...snapshot, samples }), undefined);
  }
  for (const offset of [0, 3, 12, 15]) {
    const rows = [...snapshot.rows];
    rows[offset] = Number.NaN;
    equal(holdingSeries(result, { ...snapshot, rows }), undefined);
  }
});
