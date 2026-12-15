import { deepEqual, equal, ok, rejects, throws } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dayBook } from "../../lib/day-book";
import {
  createReplayEvidence,
  readReplayEvidence,
} from "../../lib/replay-evidence";
import { readSetup, setupPath } from "../../lib/shared-setup";
import {
  captures,
  checkExample,
  compareDay,
  comparisonClose,
  defaults,
  exampleFields,
  exportDay,
  initialSetup,
  readOrder,
  recalculate,
} from "./day";

const sample = new URL("../../public/pump-day.json", import.meta.url);
const fixture = () => JSON.parse(readFileSync(sample, "utf8"));

test("the saved day verifies and all three pre-entry ranges replay offline", async () => {
  const file = fixture();
  const { original: archived } = await readReplayEvidence(file);
  const day = await checkExample(file);
  equal(day.snapshot.market.inverted, true);
  const { Balanced, Aggressive, Conservative } = recalculate(day, defaults);
  equal(Balanced.pnl, day.original.pnl);
  equal(Balanced.fees, day.original.fees);
  equal(Balanced.costUsd, 0.05);
  equal(Balanced.fees, archived.fees);
  equal(Balanced.holdValue, archived.holdValue);
  equal((Balanced.pnl - archived.pnl).toFixed(2), "1.60");
  ok(Balanced.pnl < 0 && Balanced.finalValue > Balanced.holdValue);
  ok(Aggressive.inRange < Balanced.inRange && Aggressive.fees < Balanced.fees);
  ok(Conservative.inRange > Balanced.inRange);
  const edited = { capital: "2500", overhead: "0.25" };
  const updated = recalculate(day, edited).Aggressive;
  equal(updated.costUsd, 0.25);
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
    overhead: "0.25",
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
      venue === "raydium" ? "7.68" : "6.18"
    );
    const edited = compareDay(peer, aggressive);
    equal(edited.costUsd, aggressive.costUsd);
    deepEqual(edited.range, aggressive.range);
    ok(edited.effectiveRange?.low !== aggressive.effectiveRange?.low);
    equal(
      (edited.finalValue - edited.holdValue).toFixed(2),
      venue === "raydium" ? "4.63" : "1.48"
    );
    const resized = compareDay(peer, small);
    equal(resized.capital, 100);
    equal(resized.costUsd, 0.05);
    throws(() =>
      compareDay(peer, { ...balanced, start: balanced.start + 60_000 })
    );
  }
});

function loadPeer(name: "raydium" | "meteora") {
  const raw = readFileSync(
    new URL(`../../public${captures[name].file}`, import.meta.url),
    "utf8"
  );
  return checkExample(JSON.parse(raw), name);
}

test("edited venue downloads verify the selected setup and both reference prices offline", async () => {
  const day = await checkExample(fixture());
  const orca = recalculate(day, defaults).Aggressive;
  const selected = [day, await loadPeer("raydium"), await loadPeer("meteora")];
  for (const [index, peer] of selected.entries()) {
    const r = index === 0 ? orca : compareDay(peer, orca);
    for (const mode of ["Each pool", "Orca"] as const) {
      const shared = comparisonClose(orca, mode);
      const file = await createReplayEvidence(
        exportDay(peer, r, defaults, shared)
      );
      const { original, sharedExit } = await readReplayEvidence(
        JSON.parse(JSON.stringify(file))
      );
      equal(file.payload.preset?.matchingProfile, "Aggressive");
      equal(file.payload.sources.rangePool, orca.pool);
      equal(file.payload.input.costs?.fixedUsd, 0.05);
      equal(file.payload.input.costs?.swapBps, 0);
      equal(original.costUsd, 0.05);
      equal(original.pool, peer.original.pool);
      deepEqual(original.range, r.range);
      equal(original.fees, r.fees);
      equal(
        (original.finalValue - original.holdValue).toFixed(2),
        ["3.76", "4.83", "1.68"][index]
      );
      if (mode === "Each pool") {
        equal(sharedExit, undefined);
        continue;
      }
      ok(sharedExit);
      const expected = ["3.76", "4.79", "1.57"];
      equal(sharedExit.versusHolding.toFixed(2), expected[index]);
      equal(sharedExit.mark.quoteUsd, orca.exitQuoteUsd);
      equal(sharedExit.pnl.toFixed(2), ["-13.37", "-12.55", "-16.41"][index]);
    }
  }
});

test("a shared close changes valuation only and detects inconsistent saved costs or outcomes", async () => {
  const day = await checkExample(fixture());
  const peer = await loadPeer("raydium");
  const setup = { capital: "2500", overhead: "0.25" };
  const source = recalculate(day, setup).Conservative;
  const row = compareDay(peer, source);
  const shared = comparisonClose(source, "Orca");
  ok(shared);
  const props = exportDay(peer, row, setup, shared);
  const file = await createReplayEvidence(props);
  const { original, sharedExit } = await readReplayEvidence(file);
  ok(sharedExit);
  equal(original.capital, 2500);
  equal(original.costUsd, 0.25);
  deepEqual(original.exit, row.exit);
  equal(
    sharedExit.holdValue,
    row.entry.base * shared.baseUsd + row.entry.quote * shared.quoteUsd
  );
  const replay = async () => {
    file.sha256 = createHash("sha256")
      .update(JSON.stringify(file.payload))
      .digest("hex");
    await readReplayEvidence(file);
  };
  ok(file.payload.sharedExit && file.payload.input.costs);
  file.payload.sharedExit.pnl += 1;
  await rejects(replay);
  file.payload.sharedExit.pnl = sharedExit.pnl;
  file.payload.input.costs.fixedUsd = 1;
  await rejects(replay);
  await rejects(
    createReplayEvidence({
      ...props,
      sharedClose: { ...shared, end: source.end + 60_000 },
    })
  );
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
  equal(result.costUsd, 0.05);
  equal(result.fees, (await readReplayEvidence(raw)).original.fees);
  equal(result.pnl.toFixed(2), "-89.68");
  equal((result.finalValue - result.holdValue).toFixed(2), "-7.27");
  equal(result.coverage.hourlyFeeMinutes, 1440);
  equal(((100 * result.fees) / result.poolFees).toFixed(1), "27.0");
  const smaller = recalculate(day, { ...setup, capital: "100" }).Balanced;
  equal(smaller.fees.toFixed(2), "1.66");
  ok(smaller.fees * 10 > result.fees);
});
