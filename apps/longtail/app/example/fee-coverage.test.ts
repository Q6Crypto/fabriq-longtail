import { deepEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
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
      ["Conservative", 86, 180, 87],
      ["Balanced", 79, 180, 87],
      ["Aggressive", 54, 180, 87],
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
  equal(aggressive.calibration?.edge.toFixed(2), "18.50");
  ok(balanced.versusHolding > aggressive.versusHolding);
  ok((balanced.calibration?.edge ?? 0) < (aggressive.calibration?.edge ?? 0));
  equal(balanced.fees.toFixed(2), "8.10");
  equal(balanced.halfCovered, 55);
  equal(balanced.unknownImpact, false);
  equal(balanced.median.toFixed(2), "9.61");
  equal(balanced.tail.toFixed(2), "53.16");
  const expensive = await scenario("pump", "5.05");
  ok(expensive);
  equal(expensive[1].fees, balanced.fees);
  equal((expensive[1].median - balanced.median).toFixed(2), "5.00");
  ok(expensive[1].covered < balanced.covered);
});
test("a gross fee scenario for the thin pool never claims unrecorded trading days", async () => {
  const xsol = await scenario("xsol");
  const zero = await scenario("xsol", "0.05", 0);
  ok(xsol && zero);
  equal(xsol[1].halfCovered, 58);
  equal(xsol[1].unknownImpact, true);
  deepEqual(
    xsol.map((row) => [row.total, row.covered, row.percent]),
    [
      [87, 71, 100],
      [87, 71, 100],
      [87, 66, 100],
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
