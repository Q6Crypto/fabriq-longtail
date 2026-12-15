import { equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { restoreReplay } from "@fabriq/ranchlab-contracts/replay";
import { largeFeeShare } from "./fee-capacity";
import { checkExample, defaults, recalculate } from "./fixtures/day";
import { pricePeer } from "./peer-replay";

test("large fee shares use the unrounded fraction of all recorded pool fees", () => {
  equal(largeFeeShare({ fees: 4.999, poolFees: 100 }), undefined);
  equal(largeFeeShare({ fees: 5, poolFees: 100 }), "5.0%");
  equal(largeFeeShare({ fees: 99.99, poolFees: 100 }), ">99.9%");
  equal(largeFeeShare({ fees: 100, poolFees: 100 }), "100.0%");
});

test("missing, unavailable and invalid fee shares do not raise warnings", () => {
  for (const row of [
    undefined,
    null,
    "retryable",
    "range-required",
    { fees: 0, poolFees: 0 },
    { fees: 0, poolFees: 5 },
    { fees: 1, poolFees: 0 },
    { fees: 2, poolFees: 1 },
    { fees: Number.NaN, poolFees: 1 },
    { fees: 1, poolFees: Number.POSITIVE_INFINITY },
  ]) {
    equal(largeFeeShare(row), undefined);
  }
});

test("sizing the saved PUMP replay triggers the same warning in a peer row", async () => {
  const file = new URL("./fixtures/data/pump-day.json", import.meta.url);
  const day = await checkExample(JSON.parse(readFileSync(file, "utf8")));
  equal(largeFeeShare(day.original), undefined);
  const { Balanced: larger } = recalculate(day, {
    ...defaults,
    capital: "12500",
  });
  const peer = pricePeer(larger.pool, restoreReplay(day.snapshot), larger);
  ok(peer && typeof peer === "object");
  equal(peer.poolFees, day.original.poolFees);
  equal(largeFeeShare(larger), "5.1%");
  equal(largeFeeShare(peer), largeFeeShare(larger));
});
