import { deepEqual, equal, ok, rejects } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dayBook } from "../../lib/day-book";
import { readSetup, setupPath } from "../../lib/shared-setup";
import {
  checkExample,
  defaults,
  exampleFields,
  readOrder,
  recalculate,
} from "./day";

const sample = new URL("../../public/pump-day.json", import.meta.url);
const fixture = () => JSON.parse(readFileSync(sample, "utf8"));

test("the saved day verifies and all three pre-entry ranges replay offline", async () => {
  const day = await checkExample(fixture());
  const { Balanced, Aggressive, Conservative } = recalculate(day, defaults);
  equal(Balanced.pnl, day.original.pnl);
  equal(Balanced.fees, day.original.fees);
  ok(Balanced.pnl < 0 && Balanced.finalValue > Balanced.holdValue);
  ok(Aggressive.inRange < Balanced.inRange && Aggressive.fees < Balanced.fees);
  ok(Conservative.inRange > Balanced.inRange);
  const edited = { capital: "2500", overhead: "0.25", swapBps: "20" };
  const updated = recalculate(day, edited).Aggressive;
  equal(updated.costUsd, 5.25);
  equal(updated.capital, 2500);
  equal(updated.range?.low, Number(dayBook.bands.Aggressive.low));
  const fields = exampleFields(edited, "Aggressive");
  const query = setupPath(updated, fields).split("?")[1];
  deepEqual(
    readSetup(
      query,
      { address: updated.pool, ...day.snapshot.market },
      updated.end + 60_000
    ),
    { fields, end: updated.end }
  );
  equal(typeof readOrder(day, { ...defaults, capital: "" }), "string");
  equal(typeof readOrder(day, { ...defaults, overhead: "-2" }), "string");
});

test("a changed minute fails verification before the example can render", async () => {
  const file = fixture();
  file.payload.snapshot.rows[10] += 1;
  await rejects(checkExample(file));
});
