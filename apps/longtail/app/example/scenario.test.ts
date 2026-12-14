import { deepEqual, equal } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkExample, recalculate } from "./day";
import { freshScenario, restoredScenario, scenarioSearch } from "./scenario";

const replay = () =>
  checkExample(
    JSON.parse(
      readFileSync(
        new URL("../../public/pump-day.json", import.meta.url),
        "utf8"
      )
    )
  );
test("shareable setups round-trip prices, fee splits, stress controls and venue mode", async () => {
  const day = await replay();
  const search =
    "?range=Aggressive&capital=2500&fixed=0.25&bps=21&exit=CoinGecko&share=57&quote=-10&budget=10&drop=tail";
  const value = restoredScenario(day, search);
  equal(scenarioSearch(day.example, value), search);
  equal(recalculate(day, value.settings)[value.profile].costUsd, 5.5);
  equal(value.mode, "CoinGecko");
  equal(value.choice, "tail");
  equal(value.retention, 57);
  const zero = restoredScenario(day, "?share=0&drop=10.25&fixed=0&bps=0");
  deepEqual(zero.choice, { custom: "10.25" });
  equal(zero.retention, 0);
  equal(recalculate(day, zero.settings).Balanced.costUsd ?? 0, 0);
  equal(scenarioSearch("pump", freshScenario("pump")), "");
  equal(scenarioSearch("xsol", freshScenario("xsol")), "?pool=xsol");
});
test("untrusted links cannot inject prices or outcomes or bypass the simulator input checks", async () => {
  const day = await replay();
  for (const search of [
    "?capital=1e500&range=Aggressive",
    "?capital=1&fixed=100",
    "?drop=100&exit=Other&quote=90&range=Bad&share=200&pnl=15",
    "?capital=-1&bps=-1",
    "?fixed=NaN",
  ]) {
    const value = restoredScenario(day, search);
    equal(scenarioSearch(day.example, value), "");
    equal(
      recalculate(day, value.settings)[value.profile].pnl,
      day.original.pnl
    );
  }
});
