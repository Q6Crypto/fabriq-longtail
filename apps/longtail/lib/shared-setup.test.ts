import { deepEqual, equal } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkExample, defaults, exampleFields } from "../app/example/day";
import { readSetup, setupPath } from "./shared-setup";

const sample = new URL("../public/pump-day.json", import.meta.url);
const fields = exampleFields(defaults, "Balanced");

test("old links drop the swap component and new links include fixed costs only", async () => {
  const { original, snapshot } = await checkExample(
    JSON.parse(readFileSync(sample, "utf8"))
  );
  const query = new URLSearchParams(setupPath(original, fields).split("?")[1]);
  equal(query.get("costUsd"), "0.05");
  equal(query.get("fixed"), "0.05");
  equal(query.has("bps"), false);
  equal(query.has("priced"), false);
  query.set("bps", "16");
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
    const path = setupPath(
      { ...original, range, costUsd },
      { ...fields, overhead: String(costUsd ?? 0) }
    );
    const params = new URLSearchParams(path.split("?")[1]);
    equal(params.get("costUsd"), costUsd ? String(costUsd) : null);
    equal(params.get("low"), String(range.low));
    equal(params.has("fixed"), Boolean(costUsd));
  }
});
