import { deepEqual, equal } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { pairedOutcomes } from "../../lib/paired-history";
import { stressSize } from "../../lib/range-outcomes";
import { savedMoves } from "../../lib/saved-moves";
import { readSetup, setupPath } from "../../lib/shared-setup";
import { checkExample, exampleFields, recalculate } from "./day";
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
    "?range=Aggressive&capital=2500&fixed=0.25&exit=Orca&share=57&quote=-10&budget=10&drop=tail";
  const value = restoredScenario(day, search);
  equal(scenarioSearch(day.example, value), search);
  equal(recalculate(day, value.settings)[value.profile].costUsd, 0.25);
  equal(value.mode, "Orca");
  const legacy = restoredScenario(day, "?exit=CoinGecko&bps=37");
  equal(legacy.mode, "Each pool");
  equal(scenarioSearch(day.example, legacy), "");
  equal(value.choice, "tail");
  equal(value.retention, 57);
  const zero = restoredScenario(day, "?share=0&drop=10.25&fixed=0&bps=0");
  deepEqual(zero.choice, { custom: "10.25" });
  equal(zero.retention, 0);
  equal(recalculate(day, zero.settings).Balanced.costUsd ?? 0, 0);
  equal(scenarioSearch("pump", freshScenario("pump")), "");
  equal(scenarioSearch("xsol", freshScenario("xsol")), "?pool=xsol");
  equal(
    scenarioSearch("pump", restoredScenario(day, "?horizon=30")),
    "?horizon=30"
  );
  const original = "?horizon=30&fit=replay&volume=historical";
  equal(scenarioSearch("pump", restoredScenario(day, original)), original);
  equal(
    scenarioSearch(
      "pump",
      restoredScenario(day, "?horizon=17&fit=unknown&volume=abc")
    ),
    ""
  );
});
test("old xSOL swap quotes disappear when resizing, reopening or sharing", async () => {
  const day = await checkExample(
    JSON.parse(
      readFileSync(
        new URL("../../public/xsol-day.json", import.meta.url),
        "utf8"
      )
    ),
    "xsol"
  );
  for (const capital of ["50", "80", "1000"]) {
    const scenario = restoredScenario(
      day,
      `?pool=xsol&capital=${capital}&bps=50.59&priced=50,1,2,60000,120000`
    );
    deepEqual(scenario.settings, { capital, overhead: "0.05" });
    equal(scenarioSearch("xsol", scenario).includes("bps="), false);
    const result = recalculate(day, scenario.settings).Balanced;
    equal(result.costUsd, 0.05);
    const query = setupPath(
      result,
      exampleFields(scenario.settings, "Balanced", "xsol")
    ).split("?")[1];
    const market = { address: result.pool, ...day.snapshot.market };
    equal(
      readSetup(query, market, result.end + 60_000)?.fields.overhead,
      "0.05"
    );
  }
});
test("paired scenario links preserve matched dates and a sized deposit across reloads", async () => {
  const day = await replay();
  const { original, snapshot } = day;
  const moves = savedMoves("pump");
  const budget = 25;
  const checked = pairedOutcomes(original, snapshot, moves, budget);
  equal(checked?.total, 180);
  equal(checked?.exceeded, 60);
  equal(checked?.worst.loss.toFixed(2), "159.60");
  equal(checked?.tail.holdLoss.toFixed(2), "64.23");
  equal(checked?.tail.day, Date.UTC(2026, 8, 23));
  const amount = stressSize({
    budget,
    capital: original.capital,
    costUsd: original.costUsd ?? 0,
    fixed: 0.05,
    adverse: -(checked?.tail.loss ?? 0),
  });
  equal(amount, 247.22);
  const setup = restoredScenario(day, `?capital=${amount}&paired=tail`);
  equal(setup.paired, "tail");
  equal(scenarioSearch("pump", setup), "?capital=247.22&paired=tail");
  const sized = recalculate(day, setup.settings).Balanced;
  const after = pairedOutcomes(sized, snapshot, moves, budget);
  equal(after?.exceeded, 9);
  equal(after?.tail.loss.toFixed(2), "25.00");
  equal(restoredScenario(day, "?paired=invalid").paired, undefined);
  equal(savedMoves("xsol").length, 87);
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

test("daily cap accepts USD, median or zero and keeps the comparison on reload", async () => {
  const day = await replay();
  for (const cap of [0, 2_200_000, 0.25, "median"]) {
    const path = `?horizon=30&volume=historical&cap=${cap}`;
    const saved = restoredScenario(day, path);
    equal(saved.cap, cap);
    equal(scenarioSearch("pump", saved), path);
  }
  for (const query of [
    "",
    "wrong",
    "1.001",
    "Infinity",
    "-5",
    "10000000000000",
  ]) {
    equal(restoredScenario(day, `?cap=${query}`).cap, undefined);
  }
});
test("independent entries keep competition and reject unsupported depth settings", async () => {
  const day = await replay();
  for (const depth of ["2", "5", "0.5", "1", "0", "NaN", "-1", "0.01"]) {
    const search = `?depth=${depth}`;
    equal(
      scenarioSearch(day.example, restoredScenario(day, search)),
      ["2", "5", "0.5"].includes(depth) ? search : ""
    );
  }
});
