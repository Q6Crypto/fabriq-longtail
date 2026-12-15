import {
  deepStrictEqual,
  equal,
  notDeepStrictEqual,
  notEqual,
  ok,
  throws,
} from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { replay, restoreReplay } from "@fabriq/longtail-contracts/replay";
import { dayVolume } from "./day-volume";
import { checkExample, type Example } from "./fixtures/day";
import { horizonBook } from "./horizon-books";
import { rollingCoverage } from "./rolling-coverage";
import { compareVolume, copyPlan, type RollingPlan } from "./rolling-plan";
import { savedMoves } from "./saved-moves";
import { savedTurnover } from "./saved-turnover";
import { xsolVolume } from "./xsol-book";

function fitted(
  example: Example,
  days: 7 | 30
): NonNullable<RollingPlan["fit"]> {
  const { interval, count, asOf, bands } = horizonBook(example, days);
  ok(interval === "1h" || interval === "4h");
  const { low, high } = bands.Balanced;
  return {
    interval,
    count,
    asOf,
    range: { low: Number(low), high: Number(high) },
  };
}

async function scenario(example: Example, days: 7 | 30) {
  const file = new URL(`./fixtures/data/${example}-day.json`, import.meta.url);
  const { original, snapshot } = await checkExample(
    JSON.parse(readFileSync(file, "utf8")),
    example
  );
  const { rate, volume } = example === "pump" ? dayVolume : xsolVolume;
  const pricing = {
    volumeUsd: volume,
    feeBps: rate,
    lpPercent: example === "pump" ? 87 : 100,
  };
  const inputs = {
    daily: savedMoves(example),
    turnover: savedTurnover(example),
    days,
  };
  return { original, snapshot, inputs, pricing };
}

for (const example of ["pump", "xsol"] as const) {
  for (const days of [7, 30] as const) {
    test(`${example} ${days}d refit rebuilds balances, active share and range crossings for both volume modes`, async () => {
      const { original, snapshot, inputs, pricing } = await scenario(
        example,
        days
      );
      const fit = fitted(example, days);
      const { market, data } = restoreReplay(snapshot);
      const position = replay(
        {
          pool: original.pool,
          capital: original.capital,
          costUsd: original.costUsd,
          minutes: original.minutes,
          end: original.end,
          range: fit.range,
        },
        market,
        data
      );
      const unchanged = rollingCoverage(original, snapshot, inputs, pricing);
      const historical = rollingCoverage(position, snapshot, inputs, pricing);
      // Limit each observed day by hand rather than using the planner's cap.
      const turnover = inputs.turnover.map(({ day, perBps }) => ({
        day,
        perBps: Math.min(perBps, pricing.volumeUsd / 10_000),
      }));
      const capped = rollingCoverage(
        position,
        snapshot,
        { ...inputs, turnover },
        pricing
      );
      ok(unchanged && historical && capped);
      notDeepStrictEqual(position.entry, original.entry);
      notEqual(historical.share, unchanged.share);
      ok(
        historical.rows.some(
          (row, i) => row.active !== unchanged.rows[i].active
        )
      );
      equal(historical.total, (example === "pump" ? 180 : 87) - days + 1);
      ok(historical.medianFees > capped.medianFees);
      for (const mode of ["capped", "historical"] as const) {
        const report = compareVolume(original, snapshot, inputs, {
          ...pricing,
          plan: { mode, fit },
        });
        ok(report);
        deepStrictEqual(report.position, position);
        deepStrictEqual(
          report.rolling,
          mode === "capped" ? capped : historical
        );
        const { sensitivity } = report;
        equal(sensitivity.mode, mode);
        equal(sensitivity.capUsd, pricing.volumeUsd);
        deepStrictEqual(sensitivity.range, position.effectiveRange);
        equal(sensitivity.volumeDays, inputs.daily.length);
        equal(
          sensitivity.clippedDays,
          inputs.turnover.filter((v) => v.perBps * 10_000 > pricing.volumeUsd)
            .length
        );
        equal(sensitivity.capped.covered, capped.covered);
        equal(sensitivity.historical.covered, historical.covered);
        equal(sensitivity.capped.medianEdge, capped.medianEdge);
        equal(sensitivity.historical.medianNet, historical.medianPnl);
        const active = historical.rows
          .map((row) => row.active)
          .sort((a, b) => a - b);
        equal(
          sensitivity.medianActive,
          (active[Math.floor(active.length / 2)] +
            active[Math.ceil(active.length / 2) - 1]) /
            2
        );
      }
    });
  }
}

test("without refitting, the 30d PUMP comparison keeps the original inventory and isolates volume", async () => {
  const { original, snapshot, inputs, pricing } = await scenario("pump", 30);
  const report = compareVolume(original, snapshot, inputs, {
    ...pricing,
    plan: { mode: "capped" },
  });
  ok(report);
  deepStrictEqual(report.position, original);
  const turnover = inputs.turnover.map(({ day, perBps }) => ({
    day,
    perBps: Math.min(perBps, pricing.volumeUsd / 10_000),
  }));
  deepStrictEqual(
    report.rolling,
    rollingCoverage(original, snapshot, { ...inputs, turnover }, pricing)
  );
  equal(report.rolling.covered, 46);
  equal(report.sensitivity.historical.covered, 79);
  equal(report.sensitivity.capped.medianEdge.toFixed(2), "-54.94");
  equal(report.sensitivity.historical.medianEdge.toFixed(2), "28.02");
});

test("copyPlan keeps only plan fields and detaches the range", () => {
  const fit = fitted("pump", 7);
  const extra = { ...fit, extra: 1, range: { ...fit.range, extra: 2 } };
  const copy = copyPlan({ mode: "historical", fit: extra });
  deepStrictEqual(copy, { mode: "historical", fit });
  ok(copy.fit);
  notEqual(copy.fit, extra);
  notEqual(copy.fit.range, extra.range);
  deepStrictEqual(copyPlan({ mode: "capped" }), { mode: "capped" });
});

test("direct comparisons and copied plans reject unknown volume modes", async () => {
  const { original, snapshot, inputs, pricing } = await scenario("pump", 7);
  const plan = { mode: "unbounded" } as unknown as RollingPlan;
  throws(() => copyPlan(plan));
  throws(() => compareVolume(original, snapshot, inputs, { ...pricing, plan }));
});

test("refits reject mismatched timestamps, incomplete candles, wrong intervals and invalid bounds", async () => {
  const { original, snapshot, inputs, pricing } = await scenario("pump", 7);
  const fit = fitted("pump", 7);
  const invalid: Partial<typeof fit>[] = [
    { asOf: fit.asOf - 3_600_000 },
    { asOf: fit.asOf + 3_600_000 },
    { interval: "4h" },
    { count: fit.count - 1 },
    { count: fit.count + 1 },
    { count: 12.5 },
    { range: { low: 0, high: 1 } },
    { range: { low: 2, high: 1 } },
    { range: { low: 1, high: Number.POSITIVE_INFINITY } },
    { range: { low: "1" as unknown as number, high: 2 } },
  ];
  for (const override of invalid) {
    throws(
      () =>
        compareVolume(original, snapshot, inputs, {
          ...pricing,
          plan: { mode: "historical", fit: { ...fit, ...override } },
        }),
      JSON.stringify(override)
    );
  }
  throws(() =>
    compareVolume(
      original,
      snapshot,
      { ...inputs, days: 30 },
      {
        ...pricing,
        plan: { mode: "capped", fit },
      }
    )
  );
});

test("invalid rates, missing history and partial-day replays produce no comparison", async () => {
  const { original, snapshot, inputs, pricing } = await scenario("xsol", 7);
  const settings = { ...pricing, plan: { mode: "capped" } as const };
  for (const invalid of [
    { volumeUsd: -1 },
    { volumeUsd: Number.NaN },
    { feeBps: 10_000 },
    { lpPercent: 101 },
  ]) {
    equal(
      compareVolume(original, snapshot, inputs, { ...settings, ...invalid }),
      undefined
    );
  }
  equal(
    compareVolume(original, snapshot, { ...inputs, turnover: [] }, settings),
    undefined
  );
  equal(
    compareVolume({ ...original, minutes: 1439 }, snapshot, inputs, settings),
    undefined
  );
});
test("replay inputs preserve a valid cap and reject invalid units and precision", () => {
  for (const cap of ["median", 0, 125.5] as const) {
    const plan = { mode: "capped" as const, cap };
    deepStrictEqual(copyPlan(plan), plan);
  }
  for (const cap of [
    null,
    false,
    "100",
    Number.NaN,
    -1,
    1.001,
    Number.POSITIVE_INFINITY,
  ]) {
    throws(() => copyPlan({ mode: "historical", cap } as RollingPlan));
  }
});
