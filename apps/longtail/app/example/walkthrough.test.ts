import { equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  baseRate,
  compareCosts,
  guideStudy,
  maxRate,
  minRate,
} from "../demo/decision";
import { checkExample, recalculate } from "./day";
import { dailyEntries, replaySummary } from "./refit";
import { restoredScenario } from "./scenario";

const capture = new URL("../../public/pump-day.json", import.meta.url);
const read = () => checkExample(JSON.parse(readFileSync(capture, "utf8")));

test("the three demo steps trace one deposit through fees, timing and actual replay cost assumptions", async () => {
  const day = await read();
  const study = guideStudy(day);
  ok(study?.costs.estimate);
  const r = day.original;
  equal(r.pnl.toFixed(2), "-12.50");
  equal((r.finalValue - r.holdValue).toFixed(2), "5.55");
  equal(study.selected.wins, 21);
  equal(study.selected.profitable, 13);
  const original = compareCosts(study, baseRate);
  equal(original.edge.toFixed(2), "0.85");
  equal(original.tie, true);
  equal(study.costs.limit.toFixed(3), "16.282");
  ok(Math.abs(compareCosts(study, study.costs.limit).edge) < 1e-9);
  const estimated = compareCosts(study, study.costs.estimate.rate);
  equal(estimated.edge.toFixed(2), "-3.62");
  equal(estimated.tie, true);
  equal(compareCosts(study, minRate).tie, false);
  equal(compareCosts(study, maxRate).tie, false);
  ok(estimated.low < 0 && estimated.high > 0);
});

test("demo slider, fee band and linked full scenario agree to sub-cent precision across the plotted interval", async () => {
  const day = await read();
  const study = guideStudy(day);
  ok(study?.costs.estimate);
  for (const bps of [
    minRate,
    13.46,
    baseRate,
    16.28,
    16.29,
    study.costs.estimate.rate,
    23.99,
    maxRate,
  ]) {
    const trial = compareCosts(study, bps);
    const url = new URL(trial.link, "https://longtail.fabriq.trade");
    equal(url.hash, "#daily");
    const scenario = restoredScenario(day, url.search);
    const result = recalculate(day, scenario.settings)[scenario.profile];
    const again = dailyEntries(day, result, scenario);
    ok(again);
    equal(again.stress.tie, trial.tie);
    equal(replaySummary(result, again).uncertain, trial.tie);
    ok(Math.abs(again.selected.totalEdge - trial.edge) < 1e-8);
    ok(Math.abs(again.selected.totalPnl - trial.pnl) < 1e-8);
    ok(Math.abs(again.stress.low - trial.low) < 1e-8);
    ok(Math.abs(again.stress.high - trial.high) < 1e-8);
    ok(Math.abs(again.settings.costUsd - trial.perEntry) < 1e-8);
  }
});

test("24 bps handoff distinguishes a one-day advantage from the 30-entry shortfall", async () => {
  const day = await read();
  const scenario = restoredScenario(day, "?bps=24");
  const result = recalculate(day, scenario.settings)[scenario.profile];
  const study = dailyEntries(day, result, scenario);
  ok(study);
  const replay = replaySummary(result);
  const daily = replaySummary(result, study);
  equal(replay.label, "24h replay");
  equal(replay.delta.toFixed(2), "4.75");
  equal(replay.net.toFixed(2), "-13.30");
  equal(replay.capital, 1000);
  equal(daily.label, "30 entries");
  equal(daily.delta.toFixed(2), "-23.15");
  equal(daily.net.toFixed(2), "-352.20");
  equal(daily.capital, 30_000);
});
