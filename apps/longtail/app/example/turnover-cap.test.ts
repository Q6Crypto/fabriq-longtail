import { deepEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dayVolume } from "../../lib/day-volume";
import { rollingCoverage } from "../../lib/rolling-coverage";
import { savedMoves } from "../../lib/saved-moves";
import { savedTurnover } from "../../lib/saved-turnover";
import { xsolVolume } from "../../lib/xsol-book";
import {
  checkExample,
  type Day,
  type Example,
  initialSetup,
  recalculate,
} from "./day";
import { feeCoverage, scenarioPlan } from "./fee-coverage";

function near(actual: number, expected: number) {
  ok(Math.abs(actual - expected) < 1e-7, `${actual} differs from ${expected}`);
}

async function fixture(example: Example) {
  const file = new URL(`../../public/${example}-day.json`, import.meta.url);
  return await checkExample(JSON.parse(readFileSync(file, "utf8")), example);
}

function terms(example: Example) {
  const volume = example === "pump" ? dayVolume : xsolVolume;
  return {
    cap: volume.volume,
    rates: { feeBps: volume.rate, lpPercent: example === "pump" ? 87 : 100 },
  };
}

function run(day: Day, days: number, capUsd?: number) {
  const { example } = day;
  const inputs = {
    daily: savedMoves(example),
    turnover: savedTurnover(example),
    days,
    capUsd,
  };
  const report = rollingCoverage(
    day.original,
    day.snapshot,
    inputs,
    terms(example).rates
  );
  ok(report);
  return report;
}

// Recover liquidity from deposited quote units for the original position or
// from the value of one unit for a newly fitted range.
function position(
  { original: r, snapshot }: Day,
  fitted?: { low: number; high: number }
) {
  const bounds = fitted ?? r.effectiveRange;
  ok(bounds);
  const low = bounds.low / r.entryQuoteUsd;
  const high = bounds.high / r.entryQuoteUsd;
  const spot = r.entryPrice / r.entryQuoteUsd;
  ok(low < spot && spot < high);
  const units = fitted
    ? r.capital /
      (r.entryQuoteUsd *
        (2 * Math.sqrt(spot) - Math.sqrt(low) - spot / Math.sqrt(high)))
    : r.entry.quote / (Math.sqrt(spot) - Math.sqrt(low));
  let sum = 0;
  for (let minute = 0; minute < r.minutes; minute++) {
    const sample = snapshot.samples.findLast((s) => s.slot <= minute);
    ok(sample && sample.liquidity !== null && sample.liquidity > 0);
    sum += units / (units + sample.liquidity);
  }
  return { low, high, spot, units, share: sum / r.minutes };
}

// Both return series in these fixtures are contiguous. Intersect each
// log-price segment with the range, then weight that day's capped volume.
function reference(
  day: Day,
  days: number,
  cap = terms(day.example).cap,
  fitted?: { low: number; high: number }
) {
  const { original: r, example } = day;
  equal(r.costUsd, 0.05);
  const { low, high, spot, units, share } = position(day, fitted);
  const { rates } = terms(example);
  const rate = (rates.feeBps * rates.lpPercent * share) / 1_000_000;
  const moves = savedMoves(example);
  const volume = savedTurnover(example);
  equal(moves.length, volume.length);
  const bottom = Math.log(low / spot);
  const top = Math.log(high / spot);
  return moves.slice(days - 1).map(({ day: end }, start) => {
    let from = 0;
    let quote = r.entryQuoteUsd;
    let capped = 0;
    let raw = 0;
    for (let i = start; i < start + days; i++) {
      const step = moves[i];
      equal(step.day, volume[i].day);
      equal(end - step.day, (start + days - 1 - i) * 86_400_000);
      const to = from + Math.log1p(step.base) - Math.log1p(step.quote);
      const clamp = (n: number) => Math.min(top, Math.max(bottom, n));
      const active =
        from === to
          ? Number(from > bottom && from < top)
          : (clamp(to) - clamp(from)) / (to - from);
      const usd = volume[i].perBps * 10_000;
      capped += Math.min(cap, usd) * active * rate;
      raw += usd * active * rate;
      quote *= 1 + step.quote;
      from = to;
    }
    const price = spot * Math.exp(from);
    const root = Math.sqrt(Math.min(high, Math.max(low, price)));
    const baseChange = units * (1 / root - 1 / Math.sqrt(spot));
    const quoteChange = units * (root - Math.sqrt(spot));
    const before = (price * baseChange + quoteChange) * quote - 0.05;
    return { end, capped, raw, before };
  });
}

const cappedOutcomes = {
  pump: {
    1: [89, "-0.18"],
    7: [71, "-9.58"],
    30: [46, "-54.94"],
  },
  xsol: {
    1: [64, "4.77"],
    7: [47, "15.54"],
    30: [15, "-109.81"],
  },
} as const;

for (const example of ["pump", "xsol"] as const) {
  for (const days of [1, 7, 30] as const) {
    test(`${example} Balanced · ${days}d limits gross volume separately on each active day`, async () => {
      const day = await fixture(example);
      const capped = run(day, days, terms(example).cap);
      const raw = run(day, days);
      const expected = reference(day, days);
      equal(capped.total, expected.length);
      equal(raw.total, expected.length);
      for (const [i, window] of expected.entries()) {
        const actual = capped.rows[i];
        const full = raw.rows[i];
        equal(actual.day, window.end);
        equal(full.day, window.end);
        near(actual.fees, window.capped);
        near(full.fees, window.raw);
        near(actual.edge, window.before + window.capped);
        near(full.edge, window.before + window.raw);
        near(full.pnl - actual.pnl, window.raw - window.capped);
        equal(actual.active, full.active);
      }
      const [matched, median] = cappedOutcomes[example][days];
      equal(capped.covered, matched);
      equal(capped.medianEdge.toFixed(2), median);
      const edges = expected
        .map((v) => v.before + v.capped)
        .sort((a, b) => a - b);
      const mid = (edges.length - 1) / 2;
      near(
        capped.medianEdge,
        (edges[Math.floor(mid)] + edges[Math.ceil(mid)]) / 2
      );
    });
  }
}

test("a zero ceiling removes fees and an upper ceiling leaves every day unchanged", async () => {
  const day = await fixture("xsol");
  const peak = Math.max(...savedTurnover("xsol").map((d) => d.perBps)) * 10_000;
  const raw = run(day, 1);
  const none = run(day, 1, 0);
  const above = run(day, 1, peak + 1);
  equal(none.covered, 0);
  for (const [i, row] of raw.rows.entries()) {
    equal(none.rows[i].fees, 0);
    near(none.rows[i].edge, row.edge - row.fees);
    near(above.rows[i].fees, row.fees);
  }
});

test("a malformed turnover cap cannot silently switch back to uncapped volume", async () => {
  const { original, snapshot } = await fixture("pump");
  const daily = savedMoves("pump");
  const turnover = savedTurnover("pump");
  for (const capUsd of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    equal(
      rollingCoverage(
        original,
        snapshot,
        { daily, turnover, days: 1, capUsd },
        terms("pump").rates
      ),
      undefined
    );
  }
});

test("raising the round-trip cost affects each capped window only once", async () => {
  const day = await fixture("pump");
  const adjusted = recalculate(day, {
    ...initialSetup("pump"),
    overhead: "3.05",
  }).Balanced;
  const original = run(day, 30, dayVolume.volume);
  const changed = run({ ...day, original: adjusted }, 30, dayVolume.volume);
  for (const [i, row] of original.rows.entries()) {
    equal(changed.rows[i].fees, row.fees);
    near(changed.rows[i].edge, row.edge - 3);
    near(changed.rows[i].pnl, row.pnl - 3);
  }
});

function midpoint(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = (sorted.length - 1) / 2;
  return (sorted[Math.floor(mid)] + sorted[Math.ceil(mid)]) / 2;
}

// Exercise both even and odd samples without rounding the selected median
// to the compact dollar amount shown in the interface.
for (const [example, days, cap, matched, medianEdge, medianFees] of [
  ["pump", 1, undefined, 89, "-0.18", "6.83"],
  ["pump", 1, "median", 97, "2.03", "10.34"],
  ["pump", 1, 2_200_000, 95, "1.64", "9.21"],
  ["pump", 7, 2_200_000, 86, "-0.68", "24.21"],
  ["xsol", 1, "median", 63, "3.93", "9.01"],
  ["xsol", 1, 10_000, 59, "2.86", "6.64"],
  ["xsol", 30, "median", 16, "-33.55", "40.83"],
] as const) {
  test(`${example} ${days}d Balanced applies the ${cap ?? "replay"} volume cap per day`, async () => {
    const day = await fixture(example);
    const cases = recalculate(day, initialSetup(example));
    const options = { days, cap, retention: terms(example).rates.lpPercent };
    const rows = feeCoverage(day, cases, savedMoves(example), options);
    const row = rows?.find((item) => item.profile === "Balanced");
    ok(row?.sensitivity && row.rolling);
    deepEqual(row.plan, scenarioPlan(example, "Balanced", options));
    const { rolling, sensitivity } = row;
    const volumes = savedTurnover(example).map((item) => item.perBps * 10_000);
    const medianUsd = midpoint(volumes);
    near(medianUsd, example === "pump" ? 2_684_402.885_45 : 15_581.1835);
    const expectedCap =
      cap === "median" ? medianUsd : (cap ?? terms(example).cap);
    near(sensitivity.capUsd, expectedCap);
    equal(
      sensitivity.clippedDays,
      volumes.filter((v) => v > expectedCap).length
    );
    const expected = reference(day, days, expectedCap, sensitivity.range);
    equal(rolling.rows.length, expected.length);
    for (const [i, window] of expected.entries()) {
      const actual = rolling.rows[i];
      equal(actual.day, window.end);
      near(actual.fees, window.capped);
      near(actual.edge, window.before + window.capped);
    }
    near(
      sensitivity.historical.medianEdge,
      midpoint(expected.map((v) => v.before + v.raw))
    );
    equal(rolling.covered, matched);
    equal(rolling.medianEdge.toFixed(2), medianEdge);
    equal(rolling.medianFees.toFixed(2), medianFees);
  });
}

test("median cap excludes turnover that has no corresponding pair return", async () => {
  const day = await fixture("pump");
  const moves = savedMoves("pump").slice(1);
  const dates = new Set(moves.map((m) => m.day));
  const volumes = savedTurnover("pump")
    .filter((v) => dates.has(v.day))
    .map((v) => v.perBps * 10_000);
  const rows = feeCoverage(day, recalculate(day, initialSetup("pump")), moves, {
    days: 1,
    cap: "median",
  });
  const row = rows?.find((item) => item.profile === "Balanced");
  ok(row?.sensitivity);
  equal(row.sensitivity.volumeDays, 179);
  near(row.sensitivity.capUsd, midpoint(volumes));
});
