import { equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { SimulationResult } from "@fabriq/longtail-contracts";
import { compareVolume } from "../../lib/rolling-plan";
import { savedMoves } from "../../lib/saved-moves";
import { savedTurnover } from "../../lib/saved-turnover";
import {
  checkExample,
  type Day,
  type Example,
  initialSetup,
  recalculate,
} from "./day";
import { savedVolume, scenarioPlan } from "./fee-coverage";

const budget = 25;
const fixed = 0.05;

async function fixture(example: Example) {
  const file = new URL(`../../public/${example}-day.json`, import.meta.url);
  return await checkExample(JSON.parse(readFileSync(file, "utf8")), example);
}

function simulate(day: Day, days: number, keepRange: boolean, capital: number) {
  const { example, snapshot } = day;
  const result = recalculate(day, {
    ...initialSetup(example),
    capital: String(capital),
  }).Balanced;
  const { opportunity } = savedVolume(example, "Balanced");
  const plan = {
    ...scenarioPlan(example, "Balanced", { days, keepRange }),
    dailyLoss: true as const,
  };
  const comparison = compareVolume(
    result,
    snapshot,
    { daily: savedMoves(example), turnover: savedTurnover(example), days },
    {
      volumeUsd: opportunity.volume,
      feeBps: opportunity.rate,
      lpPercent: opportunity.lpPercent ?? 100,
      plan,
    }
  );
  ok(comparison);
  return comparison;
}

// Value one liquidity unit at each daily close. The ratio to the unit's
// entry value scales the principal without using the engine's LP balances.
function inventory(r: SimulationResult) {
  ok(r.effectiveRange);
  const lower = Math.sqrt(r.effectiveRange.low / r.entryQuoteUsd);
  const upper = Math.sqrt(r.effectiveRange.high / r.entryQuoteUsd);
  return (base: number, quote: number) => {
    const root = Math.max(lower, Math.min(upper, Math.sqrt(base / quote)));
    return (1 / root - 1 / upper) * base + (root - lower) * quote;
  };
}

function reference(example: Example, days: number, r: SimulationResult) {
  const moves = savedMoves(example);
  const value = inventory(r);
  const entry = value(r.entryPrice, r.entryQuoteUsd);
  equal(r.costUsd, fixed);
  return moves.slice(days - 1).map(({ day }, first) => {
    let base = r.entryPrice;
    let quote = r.entryQuoteUsd;
    let low = entry;
    for (let i = first; i < first + days; i++) {
      const step = moves[i];
      equal(step.day, moves[first].day + (i - first) * 86_400_000);
      base *= 1 + step.base;
      quote *= 1 + step.quote;
      low = Math.min(low, value(base, quote));
    }
    return { day, rate: (entry - low) / entry };
  });
}
function loss(rate: number, deposit: number) {
  return rate * deposit + fixed;
}

// Test every date before sorting for the nearest-rank 95th percentile.
function benchmark(
  day: Day,
  days: number,
  keepRange: boolean,
  capital: number
) {
  const { position, rolling } = simulate(day, days, keepRange, capital);
  const expected = reference(day.example, days, position);
  equal(rolling.total, expected.length);
  equal(rolling.rows.length, expected.length);
  for (const [i, row] of rolling.rows.entries()) {
    equal(row.day, expected[i].day);
    const dollars = loss(expected[i].rate, capital);
    ok(
      row.dailyLoss !== undefined && Math.abs(row.dailyLoss - dollars) < 1e-7,
      `Expected ${dollars} at ${row.day}, received ${row.dailyLoss}`
    );
  }
  const rates = expected.map((row) => row.rate).sort((a, b) => a - b);
  const tail = rates[Math.ceil(rates.length * 0.95) - 1];
  const worst = Math.max(...rates);
  const size = (rate: number) =>
    Math.floor(((budget - fixed) * 100) / rate) / 100;
  return {
    breaches: rates.filter((rate) => loss(rate, capital) > budget).length,
    tail: loss(tail, capital),
    worst: loss(worst, capital),
    tailSize: size(tail),
    worstSize: size(worst),
  };
}

// The original 24h range and the fitted range coincide at one day.
// Columns after keepRange give breaches at $1k, 95th and worst losses,
// deposit at the 95th, residual breaches and deposit at the worst loss.
const cases = [
  ["pump", 1, true, 60, 100.97, 159.6, 247.22, 9, 156.37],
  ["pump", 7, false, 129, 220.24, 284.68, 113.3, 8, 87.65],
  ["pump", 7, true, 134, 220.34, 287.53, 113.25, 8, 86.78],
  ["pump", 30, false, 120, 440.8, 512.5, 56.6, 7, 48.68],
  ["pump", 30, true, 129, 453.36, 523.45, 55.03, 7, 47.66],
  ["xsol", 1, true, 28, 129.56, 425.02, 192.65, 4, 58.7],
  ["xsol", 7, false, 66, 508.06, 550.84, 49.11, 4, 45.29],
  ["xsol", 7, true, 66, 517.12, 559.12, 48.25, 4, 44.62],
  ["xsol", 30, false, 55, 752.15, 786.96, 33.17, 2, 31.7],
  ["xsol", 30, true, 55, 790.93, 820.3, 31.54, 2, 30.41],
] as const;

for (const [
  example,
  days,
  keepRange,
  breaches,
  tail,
  worst,
  tailSize,
  residual,
  worstSize,
] of cases) {
  const range = keepRange ? "original" : "fitted";
  test(`${example} Balanced ${days}d ${range} daily-close losses and $25 budget`, async () => {
    const day = await fixture(example);
    const check = (capital: number) => benchmark(day, days, keepRange, capital);
    const base = check(1000);
    equal(base.breaches, breaches);
    equal(base.tail.toFixed(2), tail.toFixed(2));
    equal(base.worst.toFixed(2), worst.toFixed(2));
    equal(base.tailSize, tailSize);
    equal(base.worstSize, worstSize);
    const sized = check(tailSize);
    equal(sized.breaches, residual);
    ok(sized.tail <= budget);
    const strict = check(worstSize);
    equal(strict.breaches, 0);
    ok(strict.worst <= budget);
  });
}

test("xSOL 30d fitted range breaches the $25 budget at $127.49 in 50 of 58 windows", async () => {
  const day = await fixture("xsol");
  const previous = benchmark(day, 30, false, 127.49);
  equal(previous.breaches, 50);
  equal(previous.tail.toFixed(2), "95.93");
  equal(previous.worst.toFixed(2), "100.37");
  const sized = benchmark(day, 30, false, 33.17);
  equal(sized.worst.toFixed(2), "26.15");
});
