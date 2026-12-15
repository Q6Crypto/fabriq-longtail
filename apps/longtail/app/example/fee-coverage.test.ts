import { deepEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { rollingBudget } from "../../lib/rolling-budget";
import { savedMoves } from "../../lib/saved-moves";
import { checkExample, type Example, initialSetup, recalculate } from "./day";
import { feeCoverage } from "./fee-coverage";

async function scenario(
  example: Example,
  overhead = "0.05",
  retention?: number
) {
  const file = new URL(`../../public/${example}-day.json`, import.meta.url);
  const day = await checkExample(
    JSON.parse(readFileSync(file, "utf8")),
    example
  );
  const positions = recalculate(day, { ...initialSetup(example), overhead });
  return feeCoverage(day, positions, savedMoves(example), { retention });
}
test("paired fee thresholds reprice three strategies with the same CoinGecko assumption", async () => {
  const pump = await scenario("pump");
  ok(pump);
  deepEqual(
    pump.map((row) => [row.profile, row.covered, row.total, row.percent]),
    [
      ["Conservative", 98, 180, 87],
      ["Balanced", 92, 180, 87],
      ["Aggressive", 61, 180, 87],
    ]
  );
  const balanced = pump[1];
  equal(balanced.calibration?.fees.toFixed(2), "9.72");
  const aggressive = pump[2];
  equal(aggressive.indexedFees.toFixed(2), "6.10");
  equal(aggressive.fees.toFixed(2), "6.24");
  equal(aggressive.calibration?.fees.toFixed(2), "22.45");
  equal(aggressive.calibration?.active, 1);
  equal(aggressive.active.toFixed(3), "0.297");
  equal(aggressive.calibration?.edge.toFixed(2), "20.10");
  ok(balanced.versusHolding > aggressive.versusHolding);
  ok((balanced.calibration?.edge ?? 0) < (aggressive.calibration?.edge ?? 0));
  equal(balanced.fees.toFixed(2), "8.10");
  equal(balanced.halfCovered, 66);
  equal(balanced.costUsd, 0.05);
  equal(balanced.unknownImpact, false);
  equal(balanced.median.toFixed(2), "8.01");
  equal(balanced.tail.toFixed(2), "51.56");
  const expensive = await scenario("pump", "5.05");
  ok(expensive);
  equal(expensive[1].fees, balanced.fees);
  equal((expensive[1].median - balanced.median).toFixed(2), "5.00");
  ok(expensive[1].covered < balanced.covered);
});
test("a gross fee scenario for the thin pool never claims unrecorded trading days", async () => {
  const xsol = await scenario("xsol", "0.05", 100);
  const standard = await scenario("xsol");
  ok(standard);
  equal(standard[1].percent, 84);
  equal(standard[1].covered, 71);
  equal(standard[1].halfCovered, 60);
  equal(standard[1].fees.toFixed(2), "12.45");
  const zero = await scenario("xsol", "0.05", 0);
  ok(xsol && zero);
  equal(xsol[1].halfCovered, 65);
  equal(xsol[1].costUsd, 0.05);
  equal(xsol[1].unknownImpact, true);
  deepEqual(
    xsol.map((row) => [row.total, row.covered, row.percent]),
    [
      [87, 73, 100],
      [87, 73, 100],
      [87, 67, 100],
    ]
  );
  deepEqual(
    zero.map((row) => row.covered),
    [0, 0, 0]
  );
  deepEqual(
    zero.map((row) => row.tail),
    xsol.map((row) => row.tail)
  );
});
test("reapplying a monthly size recomputes actual breaches and preserves fixed costs", async () => {
  const file = new URL("../../public/xsol-day.json", import.meta.url);
  const day = await checkExample(
    JSON.parse(readFileSync(file, "utf8")),
    "xsol"
  );
  for (const [capital, exceeded, closedOver] of [
    [127.49, 50, 48],
    [33.17, 2, 0],
    [31.7, 0, 0],
  ]) {
    const positions = recalculate(day, {
      ...initialSetup("xsol"),
      capital: String(capital),
    });
    const row = feeCoverage(day, positions, savedMoves("xsol"), {
      days: 30,
    })?.[1];
    ok(row?.rolling);
    const pricing = { capital, costUsd: row.costUsd, budgetUsd: 25 };
    const risk = rollingBudget(row.rolling, { ...pricing, fixedUsd: 0.05 });
    ok(risk);
    equal(risk.tail.deposit, 33.17);
    equal(risk.worst.deposit, 31.7);
    equal(risk.exceeded, exceeded);
    equal(risk.closedOver, closedOver);
    equal(rollingBudget(row.rolling, pricing)?.tail.deposit, undefined);
    equal(
      rollingBudget(row.rolling, {
        ...pricing,
        fixedUsd: 0.05,
        budgetUsd: 0.04,
      })?.tail.deposit,
      undefined
    );
    equal(
      rollingBudget(row.rolling, { ...pricing, fixedUsd: 0.05, budgetUsd: 0 }),
      undefined
    );
  }
});
