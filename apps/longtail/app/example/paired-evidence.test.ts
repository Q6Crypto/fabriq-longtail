import { deepEqual, equal, ok, rejects } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { replay, restoreReplay } from "@fabriq/longtail-contracts/replay";
import { pairedInputs } from "../../lib/paired-evidence";
import {
  createReplayEvidence,
  readReplayEvidence,
} from "../../lib/replay-evidence";
import { savedMoves } from "../../lib/saved-moves";
import { savedTurnover } from "../../lib/saved-turnover";
import {
  checkExample,
  type Example,
  exportDay,
  initialSetup,
  recalculate,
} from "./day";
import { savedVolume, scenarioPlan } from "./fee-coverage";

const providerName = /coingecko|geckoterminal/i;

async function replayInputs(
  example: Example,
  retention?: number,
  aggressive = false,
  mode?: "historical" | "capped" | { cap: "median" | number }
) {
  const raw = JSON.parse(
    readFileSync(
      new URL(`../../public/${example}-day.json`, import.meta.url),
      "utf8"
    )
  );
  const day = await checkExample(raw, example);
  const settings = initialSetup(example);
  const profile = aggressive ? "Aggressive" : "Balanced";
  const position = recalculate(day, settings)[profile];
  const { opportunity, exitClose } = savedVolume(example, profile);
  const paired = pairedInputs({
    plan: mode
      ? scenarioPlan(example, profile, {
          days: 30,
          ...(typeof mode === "string" ? { mode } : mode),
        })
      : undefined,
    rolling: {
      days: 30,
      daily: savedMoves(example),
      turnover: savedTurnover(example),
    },
    pool: position.pool,
    moves: savedMoves(example),
    paired: "tail",
    budget: "25",
    retention,
    opportunity,
    exit: { source: "CoinGecko", status: "Traded", close: exitClose },
  });
  ok(paired);
  Object.assign(paired, { localDraft: "do-not-export" });
  Object.assign(paired.moves[0], { notes: "do-not-export" });
  return { ...exportDay(day, position, settings), paired };
}

async function exported(...args: Parameters<typeof replayInputs>) {
  const file = await createReplayEvidence(await replayInputs(...args));
  const encoded = JSON.stringify(file);
  ok(!encoded.includes("do-not-export"));
  return JSON.parse(encoded) as typeof file;
}

test("app downloads retain verifiable rolling scenarios without provider comparisons", async () => {
  for (const market of ["pump", "xsol"] as const) {
    const file = await createReplayEvidence(
      await replayInputs(market, 87, false, "capped"),
      "app"
    );
    ok(!providerName.test(JSON.stringify(file)));
    deepEqual(file.payload.input.costs, { fixedUsd: 0.05, swapBps: 0 });
    const { pairedRisk } = await readReplayEvidence(file);
    ok(pairedRisk?.rolling);
    equal(pairedRisk.coinGecko, undefined);
  }
});

test("legacy archives retain the CoinGecko reversal while new exports keep only fixed costs", async () => {
  const inputs = await replayInputs("pump", 87, true);
  const current = await readReplayEvidence(await createReplayEvidence(inputs));
  equal(current.original.costUsd, 0.05);
  equal(
    current.pairedRisk?.coinGecko?.withExit?.versusHolding.toFixed(2),
    "3.61"
  );
  const { market, data } = restoreReplay(inputs.snapshot);
  const legacy = await createReplayEvidence({
    ...inputs,
    costs: { fixedUsd: 0.05, swapBps: 37 },
    result: replay({ ...inputs.result, costUsd: 3.75 }, market, data),
  });
  const { original, pairedRisk } = await readReplayEvidence(legacy);
  equal(original.costUsd, 3.75);
  equal(original.fees, current.original.fees);
  const { opportunity, exitClose } = savedVolume("pump", "Aggressive");
  ok(pairedRisk);
  const { coinGecko, calibration, input } = pairedRisk;
  ok(coinGecko?.withExit && calibration);
  equal(input.volume?.volumeUsd, opportunity.volume);
  equal(input.volume?.exitClose, exitClose);
  equal((original.finalValue - original.holdValue).toFixed(2), "0.06");
  equal(coinGecko.feesOnly.versusHolding.toFixed(2), "0.19");
  equal(coinGecko.withExit.versusHolding.toFixed(2), "-0.09");
  equal(coinGecko.feesOnly.net, original.pnl - original.fees + coinGecko.fees);
  equal(
    coinGecko.withExit.net.toFixed(8),
    (
      coinGecko.feesOnly.net +
      original.exit.base * (exitClose - original.exitPrice)
    ).toFixed(8)
  );
  equal(calibration.active, 1);
  equal(calibration.fees.toFixed(2), "22.45");
  equal(coinGecko.fees.toFixed(2), "6.24");
});

test("partial volume and non-CoinGecko marks cannot become day totals or independent exits", () => {
  const { opportunity, exitClose } = savedVolume("pump", "Balanced");
  const input = pairedInputs({
    moves: savedMoves("pump"),
    budget: "25",
    pool: "sample",
    opportunity: { ...opportunity, omittedMinutes: 4 },
    exit: { source: "GeckoTerminal", status: "Traded", close: exitClose },
  });
  ok(input?.volume);
  equal(input.volume.exitClose, undefined);
  equal(input.volume.volumeUsd, undefined);
  equal(input.volume.omittedMinutes, 4);
});

test("prior captures with no volume total or independent mark remain verifiable", async () => {
  const file = await exported("pump");
  const risk = file.payload.pairedRisk;
  ok(risk?.input.volume);
  risk.input.volume.exitClose = undefined;
  risk.input.volume.volumeUsd = undefined;
  risk.coinGecko = undefined;
  risk.calibration = undefined;
  file.sha256 = createHash("sha256")
    .update(JSON.stringify(file.payload))
    .digest("hex");
  const { pairedRisk } = await readReplayEvidence(file);
  equal(pairedRisk?.coinGecko, undefined);
  equal(pairedRisk?.calibration, undefined);
  equal(pairedRisk?.fixedFees?.covered, 92);
});

test("portable evidence preserves the selected loss budget and both fee levels", async () => {
  const { pairedRisk: risk } = await readReplayEvidence(await exported("pump"));
  ok(risk?.fixedFees);
  equal(risk.input.selected, "tail");
  equal(risk.input.budgetUsd, 25);
  equal(risk.scenarios.length, 180);
  equal(risk.noFees.exceeded, 60);
  equal(risk.noFees.tailDeposit, 247.22);
  equal(risk.noFees.tail.loss.toFixed(2), "100.97");
  equal(risk.fixedFees.covered, 92);
  equal(risk.fixedFees.halfCovered, 66);
  equal(risk.fixedFees.grossFees, false);
  equal(risk.fixedFees.unknownImpact, false);
  equal(risk.rolling?.total, 151);
  equal(risk.rolling?.covered, 79);
  equal(risk.rolling?.days, 30);
});
test("the assumed cut scales only fee coverage, including zero, and keeps impact warnings", async () => {
  const testRisk = async (percent?: number) =>
    (await readReplayEvidence(await exported("xsol", percent))).pairedRisk;
  const gross = await testRisk(100);
  const standard = await testRisk();
  equal(standard?.input.volume?.lpPercent, 84);
  equal(standard?.fixedFees?.grossFees, false);
  equal(standard?.fixedFees?.covered, 71);
  const half = await testRisk(50);
  const none = await testRisk(0);
  ok(gross?.fixedFees && half?.fixedFees && none?.fixedFees);
  deepEqual(gross.noFees, half.noFees);
  equal(gross.fixedFees.unknownImpact, true);
  equal(gross.fixedFees.grossFees, true);
  equal(gross.fixedFees.covered, 73);
  equal(gross.fixedFees.halfCovered, 65);
  equal(half.fixedFees.covered, 65);
  equal(half.fixedFees.grossFees, false);
  equal(none.fixedFees.covered, 0);
  equal(gross.rolling?.covered, 16);
  equal(gross.rolling?.halfCovered, 12);
  equal(half.rolling?.covered, 12);
  equal(none.rolling?.covered, 0);
});
test("rehashing cannot hide inconsistent loss, fees, sample dates or count edits", async () => {
  const original = await exported("pump");
  function check(
    edit: (risk: NonNullable<typeof original.payload.pairedRisk>) => void
  ) {
    const file = structuredClone(original);
    ok(file.payload.pairedRisk);
    edit(file.payload.pairedRisk);
    file.sha256 = createHash("sha256")
      .update(JSON.stringify(file.payload))
      .digest("hex");
    return rejects(readReplayEvidence(file));
  }
  await check((r) => {
    r.noFees.tailDeposit = 999;
  });
  await check((r) => {
    r.scenarios[0].loss += 1;
  });
  await check((r) => {
    ok(r.fixedFees);
    r.fixedFees.halfCovered += 1;
  });
  await check((r) => {
    ok(r.input.volume);
    r.input.volume.lpPercent = 49;
  });
  await check((r) => {
    r.input.moves[0].day = original.payload.input.end;
  });
  await check((r) => {
    r.input.moves[0].day = r.input.moves[1].day;
  });
  await check((r) => {
    r.input.budgetUsd = -1;
  });
  await check((r) => {
    ok(r.rolling);
    r.rolling.rows[0].fees += 10;
  });
  await check((r) => {
    ok(r.input.turnover);
    r.input.turnover[0].perBps *= 2;
  });
  await check((r) => {
    r.input.windowDays = 7;
  });
  await check((r) => {
    ok(r.coinGecko?.withExit);
    r.coinGecko.withExit.versusHolding += 1;
  });
  await check((r) => {
    ok(r.coinGecko);
    r.coinGecko.feesOnly.net -= 1;
  });
  await check((r) => {
    ok(r.calibration);
    r.calibration.fees += 1;
  });
  await check((r) => {
    ok(r.input.volume);
    r.input.volume.volumeUsd = 0;
  });
  await check((r) => {
    ok(r.input.volume);
    r.input.volume.exitClose = 0;
  });
  await check((r) => {
    ok(r.input.volume?.exitClose);
    r.input.volume.exitClose *= 1.1;
  });
  await check((r) => {
    ok(r.input.volume);
    r.input.volume.omittedMinutes = 10;
  });
});
test("a saved 30-day range preserves the volume reversal and verifies both alternatives", async () => {
  const file = await exported("pump", 87, false, "capped");
  const { pairedRisk: r } = await readReplayEvidence(file);
  ok(r?.sensitivity && r.rolling);
  equal(r.input.plan?.fit?.count, 180);
  equal(r.rolling.covered, 51);
  equal(r.rollingBudget?.exceeded, 120);
  equal(r.rollingBudget?.tail.deposit, 56.6);
  equal(r.rollingBudget?.worst.deposit, 48.68);
  equal(r.sensitivity.capped.medianEdge.toFixed(2), "-39.68");
  equal(r.sensitivity.historical.medianEdge.toFixed(2), "47.57");
  const raw = await readReplayEvidence(
    await exported("pump", 87, false, "historical")
  );
  equal(raw.pairedRisk?.rolling?.covered, r.sensitivity.historical.covered);
  deepEqual(raw.pairedRisk?.sensitivity?.capped, r.sensitivity.capped);
  const risk = file.payload.pairedRisk;
  ok(risk?.sensitivity);
  risk.sensitivity.historical.covered += 1;
  file.sha256 = createHash("sha256")
    .update(JSON.stringify(file.payload))
    .digest("hex");
  await rejects(readReplayEvidence(file), {
    message: "Recorded risk results differ from the paired price scenarios.",
  });
});
test("saved rolling sizing uses the fitted range, excludes fees, and rejects changed risk amounts", async () => {
  const file = await exported("xsol", 100, false, "capped");
  const { pairedRisk } = await readReplayEvidence(file);
  const stress = pairedRisk?.rollingBudget;
  ok(stress);
  equal(stress.days, 30);
  equal(stress.exceeded, 55);
  equal(stress.closedOver, 53);
  equal(stress.tail.deposit, 33.17);
  equal(stress.tail.exceeded, 2);
  equal(stress.worst.deposit, 31.7);
  equal(stress.worst.exceeded, 0);
  const raw = await readReplayEvidence(
    await exported("xsol", 0, false, "historical")
  );
  deepEqual(raw.pairedRisk?.rollingBudget?.tail, stress.tail);
  deepEqual(raw.pairedRisk?.rollingBudget?.worst, stress.worst);
  const payload = file.payload.pairedRisk;
  ok(payload?.rollingBudget);
  payload.rollingBudget.tail.deposit = 127.49;
  file.sha256 = createHash("sha256")
    .update(JSON.stringify(file.payload))
    .digest("hex");
  await rejects(readReplayEvidence(file), {
    message: "Recorded risk results differ from the paired price scenarios.",
  });
});
test("the offline verifier replays custom and matched median volume and rejects caps substituted after export", async () => {
  const file = await exported("pump", 87, false, { cap: 2_200_000 });
  const { pairedRisk } = await readReplayEvidence(file);
  equal(pairedRisk?.sensitivity?.capUsd, 2_200_000);
  const median = await readReplayEvidence(
    await exported("pump", 87, false, { cap: "median" })
  );
  equal(
    median.pairedRisk?.sensitivity?.capUsd,
    median.pairedRisk?.sensitivity?.medianVolume
  );
  equal(
    median.pairedRisk?.rollingBudget?.tail.deposit,
    pairedRisk?.rollingBudget?.tail.deposit
  );
  const risk = file.payload.pairedRisk;
  ok(risk?.input.plan);
  risk.input.plan.cap = "median";
  file.sha256 = createHash("sha256")
    .update(JSON.stringify(file.payload))
    .digest("hex");
  await rejects(readReplayEvidence(file), {
    message: "Recorded risk results differ from the paired price scenarios.",
  });
});
