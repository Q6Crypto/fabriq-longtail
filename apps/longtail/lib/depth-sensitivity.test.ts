import { deepEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { checkExample } from "../app/example/day";
import { depthSensitivity } from "./depth-sensitivity";

for (const example of ["pump", "xsol"] as const) {
  test(`${example} depth test preserves the opening position and exit marks while thinning observations`, async () => {
    const { original, snapshot } = await checkExample(
      JSON.parse(
        readFileSync(
          new URL(`../public/${example}-day.json`, import.meta.url),
          "utf8"
        )
      ),
      example
    );
    const before = structuredClone(snapshot);
    const trials = depthSensitivity(original, snapshot);
    deepEqual(
      trials.map((t) => t.count),
      [100, 50, 1]
    );
    equal(trials[2].fees.toFixed(2), example === "pump" ? "7.43" : "12.64");
    for (const row of trials) {
      ok(
        Math.abs(
          row.margin -
            row.fees -
            (original.finalValue - original.holdValue - original.fees)
        ) < 1e-9
      );
    }
    deepEqual(snapshot, before);
    snapshot.samples[1].liquidity = 0;
    deepEqual(depthSensitivity(original, snapshot), []);
  });
}
