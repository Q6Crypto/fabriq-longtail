import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkExample } from "./fixtures/day";
import { rollingCoverage } from "./rolling-coverage";
import { savedMoves } from "./saved-moves";
import { savedTurnover } from "./saved-turnover";
import { replayFeeStress, windowInsight } from "./window-insight";

function row(date: number, edge: number, pnl: number, fees = 0) {
  return { day: Date.UTC(2026, 9, date), edge, pnl, fees, active: 1 };
}

test("ties can lose money and net gains can trail holding", () => {
  const rows = [
    row(1, -1, 5, 2),
    row(2, 0, -3, 2),
    row(3, 10, 0, 40),
    row(4, -2, -1, 4),
  ];
  const before = structuredClone(rows);
  const insight = windowInsight(rows);
  equal(insight.profitable, 1);
  equal(insight.meanEdge, 1.75);
  equal(insight.coveredLosses, 1);
  equal(insight.worstNet, -3);
  equal(insight.halfMedian, -3);
  deepStrictEqual(insight.cluster, {
    first: rows[1].day,
    last: rows[2].day,
    count: 2,
  });
  deepStrictEqual(rows, before);
});

test("a cluster requires all covered windows to form a single proper span", () => {
  const a = row(1, 1, 5);
  const b = row(2, 1, 5);
  const c = row(3, -1, -5);
  const d = row(4, 1, 3);
  for (const rows of [[a], [c], [a, c], [a, b], [a, b, c, d], [a, c, d]]) {
    equal(windowInsight(rows).cluster, undefined);
  }
  // The missing Oct 3 date cannot silently bridge Oct 2 and Oct 4.
  equal(windowInsight([row(1, -1, 0), b, d]).cluster, undefined);
  equal(windowInsight([a]).worstNet, 5);
  equal(windowInsight([a, b, c]).halfMedian, 1);
});

async function balanced(example: "xsol" | "pump", days: number) {
  const file = new URL(`./fixtures/data/${example}-day.json`, import.meta.url);
  const day = await checkExample(
    JSON.parse(readFileSync(file, "utf8")),
    example
  );
  const report = rollingCoverage(
    day.original,
    day.snapshot,
    { daily: savedMoves(example), turnover: savedTurnover(example), days },
    example === "pump"
      ? { feeBps: 16, lpPercent: 87 }
      : { feeBps: 25, lpPercent: 100 }
  );
  ok(report);
  return windowInsight(report.rows);
}

test("xSOL 30-day outcomes concentrate in one span of October end dates", async () => {
  const insight = await balanced("xsol", 30);
  equal(insight.profitable, 10);
  equal(insight.coveredLosses, 6);
  deepStrictEqual(insight.cluster, {
    first: Date.UTC(2026, 9, 13),
    last: Date.UTC(2026, 9, 28),
    count: 16,
  });
});

test("PUMP distinguishes half fees, absolute losses and relative outperformance", async () => {
  const daily = await balanced("pump", 1);
  equal(daily.profitable, 109);
  equal(daily.coveredLosses, 34);
  equal(daily.halfMedian.toFixed(2), "-0.62");
  equal(daily.cluster, undefined);
  const monthly = await balanced("pump", 30);
  equal(monthly.worstNet.toFixed(2), "-487.78");
});
test("one-day fee sensitivity reprices each window, avoids upside extrapolation and skips longer fits", () => {
  const report = {
    days: 1,
    rows: [
      row(1, 6, 5, 20),
      row(2, 4, 5, 4),
      row(3, 1, 0, 0),
      row(4, -5, -1, 2),
    ],
  };
  deepStrictEqual(replayFeeStress(report, 10, 5), {
    fraction: 0.5,
    median: -1.5,
    covered: 2,
  });
  equal(replayFeeStress({ ...report, days: 7 }, 10, 5), undefined);
  equal(replayFeeStress(report, 0, 0), undefined);
  equal(replayFeeStress(report, 5, 7), undefined);
});
