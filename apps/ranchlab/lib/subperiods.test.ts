import { deepEqual, equal, ok } from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  type ReplaySnapshot,
  replay,
  restoreReplay,
} from "@fabriq/ranchlab-contracts/replay";
import { verifyReplayEvidence } from "./replay-evidence";
import { subperiods } from "./subperiods";

function fixture(dex: string, minutes = 8) {
  const start = Date.UTC(2026, 11, 13);
  const snapshot: ReplaySnapshot = {
    version: 1,
    market: { dex, baseDecimals: 6, quoteDecimals: 6, binStep: 10 },
    start,
    end: start + minutes * 60_000,
    rows: Array.from({ length: minutes + 1 }, (_, i) => [
      100,
      0,
      0,
      1 + Math.floor(i / 2),
      i,
      100_000,
    ]).flat(),
    requested: 4,
    status: "complete",
    samples: [0, 1, 3, 6]
      .filter((slot) => slot <= minutes)
      .map((slot) => ({
        slot,
        price: slot === 1 ? 101 : 100,
        liquidity: slot === 1 ? 0 : 4000,
        binValue: slot === 1 ? 0 : 4000,
      })),
    estimatedPriceMinutes: 0,
    hourlyFeeMinutes: Math.min(3, minutes),
  };
  const { market, data } = restoreReplay(snapshot);
  const range = dex === "raydium_cpmm" ? null : { low: 90, high: 110 };
  const result = replay(
    { pool: "pool", capital: 1000, costUsd: 3, range, minutes },
    market,
    data
  );
  return { snapshot, result };
}

test("each independent LP pays one round trip, with the same tick or bin IDs despite quote moves", () => {
  for (const dex of ["orca_whirlpool", "meteora_dlmm", "raydium_cpmm"]) {
    const { snapshot, result } = fixture(dex);
    const rows = subperiods(snapshot, result);
    equal(rows.length, 4);
    deepEqual(
      rows.map((r) => r.poolFees),
      [3, 7, 11, 15]
    );
    deepEqual(
      rows.map((r) => r.coverage.hourlyFeeMinutes),
      [2, 1, 0, 0]
    );
    for (const [i, row] of rows.entries()) {
      equal(row.start, snapshot.start + i * 120_000);
      equal(row.end, row.start + 120_000);
      equal(row.model, result.model);
      equal(row.minutes, 2);
      equal(row.capital, 1000);
      equal(row.costUsd, 3);
      ok(
        Math.abs(
          row.pnl - (row.holdValue + row.impermanentLoss + row.fees - 1003)
        ) < 1e-7
      );
      if (result.effectiveRange) {
        ok(row.effectiveRange);
        for (const side of ["low", "high"] as const) {
          ok(
            Math.abs(
              row.effectiveRange[side] / row.entryQuoteUsd -
                result.effectiveRange[side] / result.entryQuoteUsd
            ) < 1e-8
          );
        }
      } else {
        equal(row.effectiveRange, null);
      }
    }
  }
});

test("a prior zero depth prices the first fee without replacing the later entry or borrowing future depth", () => {
  for (const dex of ["orca_whirlpool", "meteora_dlmm"]) {
    const { snapshot, result } = fixture(dex);
    const original = JSON.stringify(snapshot);
    const rows = subperiods(snapshot, result);
    equal(JSON.stringify(snapshot), original);
    equal(rows[1].entryPrice, 200);
    equal(rows[1].coverage.missingFeesUsd, 3);
    equal(rows[1].coverage.tvlFeeShare, 0);
    ok(rows[1].fees > 0 && rows[1].fees < 4);
    snapshot.samples[3].price = 120;
    snapshot.samples[3].liquidity = 1;
    snapshot.samples[3].binValue = 1;
    deepEqual(subperiods(snapshot, result).slice(0, 2), rows.slice(0, 2));
  }
});

test("equal periods trim only trailing minutes and incompatible windows produce no rows", () => {
  const { snapshot, result } = fixture("orca_whirlpool", 11);
  const rows = subperiods(snapshot, result);
  equal(rows.at(-1)?.end, snapshot.end - 3 * 60_000);
  const short = fixture("orca_whirlpool", 3);
  deepEqual(subperiods(short.snapshot, short.result), []);
  deepEqual(subperiods(undefined, result), []);
  deepEqual(subperiods(snapshot, { ...result, range: null }), []);
  deepEqual(subperiods({ ...snapshot, start: 0 }, result), []);
  deepEqual(subperiods({ ...snapshot, rows: [] }, result), []);
});

test("the verified one-day PUMP/SOL example splits into four six-hour LPs without losing pool fees", async () => {
  const raw = await readFile(
    new URL("./fixtures/data/pump-day.json", import.meta.url),
    "utf8"
  );
  const evidence = JSON.parse(raw);
  const result = await verifyReplayEvidence(evidence);
  const rows = subperiods(evidence.payload.snapshot, result);
  deepEqual(
    rows.map((row) => row.minutes),
    [360, 360, 360, 360]
  );
  equal(rows[0].entryPrice, result.entryPrice);
  equal(rows[3].exitPrice, result.exitPrice);
  ok(
    Math.abs(
      rows.reduce((sum, row) => sum + row.poolFees, 0) - result.poolFees
    ) < 1e-8
  );
});
