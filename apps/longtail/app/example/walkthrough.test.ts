import { equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { compareFees, guideStudy, maxShare, minShare } from "../demo/decision";
import { checkExample, recalculate } from "./day";
import { dailyEntries, replaySummary } from "./refit";
import { restoredScenario } from "./scenario";

const capture = new URL("../../public/pump-day.json", import.meta.url);
const read = () => checkExample(JSON.parse(readFileSync(capture, "utf8")));

test("the demo compares a fixed-cost deposit with holding and tests LP fee income", async () => {
  const day = await read();
  const study = guideStudy(day);
  ok(study);
  const r = day.original;
  equal(r.costUsd, 0.05);
  equal(r.fees.toFixed(2), "8.18");
  equal(r.pnl.toFixed(2), "-10.90");
  equal((r.finalValue - r.holdValue).toFixed(2), "7.15");
  equal(study.selected.wins, 23);
  equal(study.selected.profitable, 13);
  const original = compareFees(study, study.settings.lpPercent);
  equal(original.edge.toFixed(2), "48.85");
  equal(original.pnl.toFixed(2), "-280.20");
  equal(original.fees.toFixed(2), "247.71");
  equal(original.tie, false);
  equal(original.breakEven.toFixed(3), "69.844");
  ok(Math.abs(compareFees(study, original.breakEven).edge) < 1e-9);
  const near = compareFees(study, Math.round(original.breakEven));
  equal(near.tie, true);
  ok(near.low < 0 && near.high > 0);
  ok(compareFees(study, minShare).high < 0);
  ok(compareFees(study, maxShare).low > 0);
});

test("demo slider, fee band and linked full scenario agree to sub-cent precision across the plotted interval", async () => {
  const day = await read();
  const study = guideStudy(day);
  ok(study);
  for (let percent = minShare; percent <= maxShare; percent++) {
    const trial = compareFees(study, percent);
    const url = new URL(trial.link, "https://longtail.fabriq.trade");
    equal(url.hash, "#daily");
    const scenario = restoredScenario(day, url.search);
    equal(scenario.retention, percent);
    const result = recalculate(day, scenario.settings)[scenario.profile];
    const again = dailyEntries(day, result, scenario);
    ok(again);
    equal(again.stress.tie, trial.tie);
    equal(replaySummary(result, again).uncertain, trial.tie);
    ok(Math.abs(again.selected.totalEdge - trial.edge) < 1e-8);
    ok(Math.abs(again.selected.totalPnl - trial.pnl) < 1e-8);
    ok(Math.abs(again.stress.low - trial.low) < 1e-8);
    ok(Math.abs(again.stress.high - trial.high) < 1e-8);
    equal(again.settings.costUsd, 0.05);
  }
});

test("a lower LP fee share changes the 30 entries while preserving the single replay", async () => {
  const day = await read();
  const scenario = restoredScenario(day, "?share=50");
  const result = recalculate(day, scenario.settings)[scenario.profile];
  const study = dailyEntries(day, result, scenario);
  ok(study);
  const replay = replaySummary(result);
  const daily = replaySummary(result, study);
  equal(replay.label, "24h replay");
  equal(replay.delta.toFixed(2), "7.15");
  equal(replay.net.toFixed(2), "-10.90");
  equal(replay.capital, 1000);
  equal(daily.label, "30 entries");
  equal(daily.delta.toFixed(2), "-56.50");
  equal(daily.net.toFixed(2), "-385.55");
  equal(daily.capital, 30_000);
});
