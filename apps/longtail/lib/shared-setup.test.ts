import { deepEqual, equal } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { simulationQuery } from "@fabriq/longtail-contracts";
import { checkExample, defaults, exampleFields } from "../app/example/day";
import { readSetup, setupPath } from "./shared-setup";

const sample = new URL("../public/pump-day.json", import.meta.url);
const fields = exampleFields(defaults, "Balanced");

test("shared URLs trim computed cost noise and preserve the exact split in old and new links", async () => {
  const { original, snapshot } = await checkExample(
    JSON.parse(readFileSync(sample, "utf8"))
  );
  const query = new URLSearchParams(setupPath(original, fields).split("?")[1]);
  equal(query.get("costUsd"), "1.65");
  equal(query.get("fixed"), "0.05");
  equal(query.get("bps"), "16");
  const legacy = new URLSearchParams(simulationQuery(original));
  equal(legacy.get("costUsd"), "1.6500000000000001");
  const market = { address: original.pool, ...snapshot.market };
  for (const cost of ["1.65", "1.6500000000000001"]) {
    query.set("costUsd", cost);
    deepEqual(readSetup(query.toString(), market, original.end + 60_000), {
      end: original.end,
      fields,
    });
  }
});

test("sharing preserves meaningful cost precision, range prices and zero or absent costs", async () => {
  const { original } = await checkExample(
    JSON.parse(readFileSync(sample, "utf8"))
  );
  const range = { low: 0.000_001_234_567_890_123_456_7, high: 0.0025 };
  for (const costUsd of [0.123_456_789_012_345_6, 4e-12, 0, undefined]) {
    const path = setupPath({ ...original, range, costUsd }, fields);
    const params = new URLSearchParams(path.split("?")[1]);
    equal(
      params.get("costUsd"),
      costUsd === undefined ? null : String(costUsd)
    );
    equal(params.get("low"), String(range.low));
    equal(params.has("fixed"), false);
  }
});
