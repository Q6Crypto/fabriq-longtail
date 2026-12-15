import { equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dayBook } from "./day-book";
import { checkExample, defaults, recalculate } from "./fixtures/day";
import { edgeScenario, stressSize } from "./range-outcomes";

const file = new URL("./fixtures/data/pump-day.json", import.meta.url);
const day = checkExample(JSON.parse(readFileSync(file, "utf8")));

function close(actual: number | undefined, expected: number) {
  ok(
    actual !== undefined && Math.abs(actual - expected) < 1e-8,
    `${actual} vs ${expected}`
  );
}

test("equal USD declines keep the native ratio fixed and charge costs once", async () => {
  const { original, snapshot } = await day;
  const both = edgeScenario(original, snapshot, 0.1, -0.1);
  close(both?.adverse, -100.05);
  close(both?.inventory?.base, original.entry.base);
  close(both?.inventory?.quote, original.entry.quote);
  close(edgeScenario(original, snapshot, 0, 0)?.adverse, -0.05);
  equal(edgeScenario(original, snapshot, 0.05, -1)?.adverse, undefined);
});

test("a USD quote shock rebalances the pool into the correct token", async () => {
  const { original, snapshot } = await day;
  const low = edgeScenario(original, snapshot, dayBook.closeDrawdown, -0.1);
  const flat = edgeScenario(original, snapshot, dayBook.closeDrawdown);
  const high = edgeScenario(original, snapshot, dayBook.closeDrawdown, 0.1);
  ok(low?.inventory && high?.inventory && flat?.inventory);
  equal(low.inventory.base, 0);
  equal(high.inventory.quote, 0);
  close(
    low.adverse,
    low.inventory.quote * original.entryQuoteUsd * 0.9 - 1000 - 0.05
  );
  close(
    high.adverse,
    high.inventory.base * original.entryPrice * (1 - dayBook.closeDrawdown) -
      1000 -
      0.05
  );
  // Both scenarios are already fully in PUMP, so a further SOL rise has no effect.
  close(high.adverse, flat.adverse ?? Number.NaN);
});

test("the largest affordable cent survives repricing under each quote move", async () => {
  const fixture = await day;
  for (const move of [-0.1, 0, 0.1]) {
    const pnl = (capital: number) => {
      const r = recalculate(fixture, {
        ...defaults,
        capital: String(capital),
      }).Balanced;
      const change = edgeScenario(
        r,
        fixture.snapshot,
        dayBook.closeDrawdown,
        move
      )?.adverse;
      ok(change !== undefined);
      return change;
    };
    const amount = stressSize({
      budget: 25,
      fixed: 0.05,
      capital: 1000,
      costUsd: 0.05,
      adverse: pnl(1000),
    });
    equal(amount, move < 0 ? 262.04 : 568.75);
    ok(pnl(amount) >= -25);
    ok(pnl(amount + 0.01) < -25);
  }
});
