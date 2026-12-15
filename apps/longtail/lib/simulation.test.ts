import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import {
  maxMinutes,
  type Pool,
  simulationInput,
  simulationQuery,
} from "@fabriq/longtail-contracts";
import {
  duration,
  initialBounds,
  lookbackMinutes,
  movePrice,
  parseSimulation,
  snapshotSummary,
  splitLookback,
} from "./simulation";

test("snapshot counts distinguish zero liquidity from incomplete or unavailable accounts", () => {
  const samples = {
    status: "complete" as const,
    requested: 100,
    samples: 100,
    depthSamples: 0,
    zeroDepthSamples: 100,
  };
  deepEqual(snapshotSummary(samples), {
    label: "100 snapshots",
    depth: "No active liquidity",
  });
  const partial = {
    ...samples,
    status: "partial" as const,
    zeroDepthSamples: 0,
  };
  deepEqual(snapshotSummary(partial), {
    label: "100 snapshots",
    depth: "Price only",
  });
  deepEqual(snapshotSummary({ ...partial, samples: 83, depthSamples: 81 }), {
    label: "83/100 snapshots",
    depth: "81 with liquidity",
  });
  equal(
    snapshotSummary({ ...partial, samples: 0, status: "unavailable" }).label,
    "No snapshots"
  );
  equal(
    snapshotSummary({
      ...samples,
      samples: 1,
      requested: 1,
      depthSamples: 1,
      zeroDepthSamples: 0,
    }).label,
    "1 snapshot"
  );
});

test("lookback units stay readable and respect the exact minute cap", () => {
  equal(duration(1), "1 min");
  equal(duration(59), "59 min");
  equal(duration(60), "1 hour");
  equal(duration(133), "2 hours 13 min");
  equal(duration(1440), "1 day");
  equal(duration(1501), "1 day 1 hour 1 min");
  equal(duration(maxMinutes), "30 days");
});

test("lookback fields round-trip presets and mixed durations to exact minutes", () => {
  deepEqual(splitLookback(1563), { days: "1", hours: "2", minutes: "3" });
  deepEqual(splitLookback(maxMinutes), {
    days: "30",
    hours: "0",
    minutes: "0",
  });
  for (const total of [
    1,
    59,
    60,
    360,
    1439,
    1440,
    1563,
    10_080,
    43_199,
    maxMinutes,
  ]) {
    equal(lookbackMinutes(splitLookback(total)), total);
  }
  equal(lookbackMinutes({ days: "", hours: "", minutes: "1" }), 1);
  equal(lookbackMinutes({ days: "1", hours: "2", minutes: "" }), 1560);
});

test("fixed fees survive the API query and legacy swap rates are ignored", () => {
  const market = { address: "A", dex: "raydium_cpmm" };
  const fields = {
    low: "",
    high: "",
    capital: "1000",
    lookback: splitLookback(60),
    overhead: "0.25",
    swapBps: "10",
  };
  const order = parseSimulation(market, fields);
  ok(typeof order !== "string");
  equal(order.costUsd, 0.25);
  const larger = parseSimulation(market, { ...fields, capital: "2500" });
  ok(typeof larger !== "string");
  equal(larger.costUsd, 0.25);
  const query = new URLSearchParams(simulationQuery(order));
  deepEqual(simulationInput(query), order);
  for (const invalid of ["-1", "1001", "Infinity", "abc"]) {
    query.set("costUsd", invalid);
    equal(simulationInput(query), null);
    equal(
      typeof parseSimulation(market, { ...fields, overhead: invalid }),
      "string"
    );
  }
});

test("changing a deposit preserves a pinned close, and latest omits the close entirely", () => {
  const market = { address: "A", dex: "raydium_cpmm" };
  const fields = {
    low: "",
    high: "",
    capital: "300",
    lookback: splitLookback(62),
  };
  const end = Date.UTC(2026, 11, 12, 18, 42);
  for (const capital of ["300", "1700"]) {
    const pinned = parseSimulation(market, { ...fields, capital }, end);
    ok(typeof pinned !== "string");
    const query = new URLSearchParams(simulationQuery(pinned));
    equal(query.get("end"), String(end));
    equal(query.get("capital"), capital);
    equal(query.get("minutes"), "62");
  }
  const live = parseSimulation(market, fields);
  ok(typeof live !== "string");
  equal(new URLSearchParams(simulationQuery(live)).has("end"), false);
});

test("lookback validation checks individual units as well as the total", () => {
  const market = { address: "A", dex: "raydium_cpmm" };
  const fields = { low: "", high: "", capital: "300" };
  for (const lookback of [
    { days: "", hours: "", minutes: "" },
    { days: "0", hours: "0", minutes: "0" },
    { days: "30", hours: "0", minutes: "1" },
    { days: "0", hours: "24", minutes: "0" },
    { days: "0", hours: "0", minutes: "60" },
    { days: "1", hours: "0", minutes: "-1" },
    { days: "1", hours: "-1", minutes: "1" },
    { days: "0.5", hours: "0", minutes: "0" },
    { days: "0", hours: "1.5", minutes: "0" },
    { days: "0", hours: "0", minutes: "0.5" },
  ]) {
    equal(lookbackMinutes(lookback), undefined);
    equal(typeof parseSimulation(market, { ...fields, lookback }), "string");
  }
});

test("typing one side of a range cannot submit a partial or reversed position", () => {
  const market = { address: "A", dex: "orca_whirlpool", binStep: 4 };
  const fields = {
    low: "0.00001234",
    high: "0.00002",
    capital: "300",
    lookback: { days: "1", hours: "2", minutes: "3" },
  };
  deepEqual(parseSimulation(market, fields), {
    pool: "A",
    capital: 300,
    minutes: 1563,
    range: { low: 0.000_012_34, high: 0.000_02 },
  });
  for (const patch of [
    { low: "" },
    { high: "0" },
    { high: "0.0000001" },
    { capital: "-1" },
  ]) {
    equal(typeof parseSimulation(market, { ...fields, ...patch }), "string");
  }
});

test("full-range and unknown pools never submit price bounds, even after a pool change", () => {
  const fields = {
    low: "5",
    high: "10",
    capital: "300",
    lookback: splitLookback(71),
  };
  for (const market of [
    { dex: "raydium_cpmm" },
    { dex: "raydium_amm_v4" },
    { dex: "meteora_damm_v2" },
    { dex: "pumpswap" },
    { dex: "heaven" },
    { dex: "dex_999", binStep: 4 },
    { dex: "orca_whirlpool", binStep: 32_768 },
    { dex: "orca_whirlpool", binStep: 32_896 },
  ]) {
    const input = parseSimulation({ address: "A", ...market }, fields);
    ok(typeof input !== "string");
    deepEqual(input, { pool: "A", capital: 300, minutes: 71, range: null });
    const query = new URLSearchParams(simulationQuery(input));
    equal(query.has("low"), false);
    equal(query.has("high"), false);
  }
});

test("tick and bin pools retain custom prices", () => {
  for (const dex of [
    "orca_whirlpool",
    "raydium_clmm",
    "byreal_clmm",
    "pancakeswap_clmm",
    "meteora_dlmm",
    "meteora_dlmm_pro",
  ]) {
    const input = parseSimulation(
      { address: "A", dex, binStep: 4 },
      {
        low: "5",
        high: "10",
        capital: "300",
        lookback: splitLookback(71),
      }
    );
    ok(typeof input !== "string");
    deepEqual(input.range, { low: 5, high: 10 });
  }
});
test("range defaults work for flat markets and step by venue spacing", () => {
  const { low, high } = initialBounds([], 0.000_000_012_34);
  ok(Number(low) > 0 && Number(high) > Number(low));
  equal(
    movePrice(10, 1, { dex: "meteora_dlmm", binStep: 100 } as Pool),
    "10.1"
  );
  equal(
    movePrice(10, 1, { dex: "orca_whirlpool", binStep: 2 } as Pool),
    "10.0020001"
  );
});
