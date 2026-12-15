import { deepEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkExample } from "./fixtures/day";
import { readSetup, setupPath } from "./shared-setup";

const sample = new URL("./fixtures/data/pump-day.json", import.meta.url);

test("older setup links ignore fixed and swap costs, even when malformed", async () => {
  const { original, snapshot } = await checkExample(
    JSON.parse(readFileSync(sample, "utf8"))
  );
  const query = setupPath(original).split("?")[1];
  const market = { address: original.pool, ...snapshot.market };
  const now = original.end + 60_000;
  const clean = readSetup(query, market, now);
  ok(clean);
  for (const legacy of [
    "costUsd=0.05",
    "fixed=0.05",
    "fixed=0.05&bps=16&costUsd=1.65",
    "fixed=-1&bps=invalid&priced=1&costUsd=invalid&costUsd=12345",
  ]) {
    deepEqual(readSetup(`${query}&${legacy}`, market, now), clean);
  }
});

test("sharing a saved run keeps precise range prices and omits all cost parameters", async () => {
  const { original } = await checkExample(
    JSON.parse(readFileSync(sample, "utf8"))
  );
  const range = { low: 0.000_001_234_567_890_123_456_7, high: 0.0025 };
  for (const costUsd of [0.05, 0, undefined]) {
    const path = setupPath({ ...original, range, costUsd });
    const params = new URLSearchParams(path.split("?")[1]);
    equal(params.get("low"), String(range.low));
    equal(params.get("high"), String(range.high));
    for (const key of ["costUsd", "fixed", "bps", "priced"]) {
      equal(params.has(key), false);
    }
  }
});
