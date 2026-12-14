import { deepEqual, equal, ok, rejects, throws } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dayBook } from "../../lib/day-book";
import { readSetup, setupPath } from "../../lib/shared-setup";
import {
  captures,
  checkExample,
  compareDay,
  defaults,
  exampleFields,
  initialSetup,
  readOrder,
  recalculate,
} from "./day";

const sample = new URL("../../public/pump-day.json", import.meta.url);
const fixture = () => JSON.parse(readFileSync(sample, "utf8"));

test("the saved day verifies and all three pre-entry ranges replay offline", async () => {
  const day = await checkExample(fixture());
  equal(day.snapshot.market.inverted, true);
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

test("same-window venue comparison follows the primary range, costs and capital", async () => {
  const day = await checkExample(fixture());
  const balanced = recalculate(day, defaults).Balanced;
  const aggressive = recalculate(day, {
    ...defaults,
    swapBps: "37",
  }).Aggressive;
  const small = recalculate(day, { ...defaults, capital: "100" }).Conservative;
  for (const venue of ["raydium", "meteora"] as const) {
    const raw = JSON.parse(
      readFileSync(
        new URL(`../../public${captures[venue].file}`, import.meta.url),
        "utf8"
      )
    );
    await rejects(
      checkExample(raw, venue === "raydium" ? "meteora" : "raydium")
    );
    const peer = await checkExample(raw, venue);
    const baseline = compareDay(peer, balanced);
    equal(baseline.pnl, peer.original.pnl);
    equal(baseline.helius.depthSamples, 100);
    equal(
      (baseline.finalValue - baseline.holdValue).toFixed(2),
      venue === "raydium" ? "6.08" : "4.58"
    );
    const edited = compareDay(peer, aggressive);
    equal(edited.costUsd, aggressive.costUsd);
    deepEqual(edited.range, aggressive.range);
    ok(edited.effectiveRange?.low !== aggressive.effectiveRange?.low);
    equal(
      (edited.finalValue - edited.holdValue).toFixed(2),
      venue === "raydium" ? "1.13" : "-2.02"
    );
    equal(compareDay(peer, small).capital, 100);
    throws(() =>
      compareDay(peer, { ...balanced, start: balanced.start + 60_000 })
    );
  }
});

test("a changed minute fails verification before the example can render", async () => {
  const file = fixture();
  file.payload.snapshot.rows[10] += 1;
  await rejects(checkExample(file));
});

test("Raydium is an independent thin-pool example with a negative margin even in range all day", async () => {
  const raw = JSON.parse(
    readFileSync(new URL("../../public/xsol-day.json", import.meta.url), "utf8")
  );
  await rejects(checkExample(raw));
  await rejects(checkExample(fixture(), "xsol"));
  const day = await checkExample(raw, "xsol");
  equal(day.snapshot.market.inverted, true);
  const setup = initialSetup("xsol");
  const { Balanced: result } = recalculate(day, setup);
  equal(result.inRange, 1);
  equal(result.fees.toFixed(2), "12.54");
  equal(result.pnl.toFixed(2), "-92.18");
  equal((result.finalValue - result.holdValue).toFixed(2), "-9.77");
  equal(result.coverage.hourlyFeeMinutes, 1440);
  equal(((100 * result.fees) / result.poolFees).toFixed(1), "27.0");
  const smaller = recalculate(day, { ...setup, capital: "100" }).Balanced;
  equal(smaller.fees.toFixed(2), "1.66");
  ok(smaller.fees * 10 > result.fees);
});
