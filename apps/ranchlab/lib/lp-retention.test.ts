import { equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { feeCheck, feeSchedule, outsideFeeBand } from "./lp-retention";

test("fee schedules apply only to covered venues and dates", () => {
  equal(feeSchedule("raydium_cpmm")?.percent, 84);
  equal(feeSchedule("raydium_amm_v4")?.percent, 88);
  equal(feeSchedule("raydium_clmm")?.percent, 84);
  equal(feeSchedule("pancakeswap_clmm")?.percent, 84);
  equal(feeSchedule("byreal_clmm", Date.UTC(2025, 10, 12)), undefined);
  equal(feeSchedule("byreal_clmm"), undefined);
  equal(feeSchedule("byreal_clmm", Date.UTC(2025, 10, 13))?.percent, 80);
  for (const dex of ["orca_whirlpool", "meteora_dlmm", "other"]) {
    equal(feeSchedule(dex, Date.UTC(2026, 11, 1)), undefined);
  }
});

test("fee checks preserve feed divergence and never infer an LP cut without turnover", () => {
  equal(feeCheck(21, 10_000, 25), 84);
  equal(feeCheck(0, 10_000, 25), 0);
  equal(feeCheck(21, 0, 25), undefined);
  equal(feeCheck(21, 1, 0), undefined);
  ok((feeCheck(26, 10_000, 25) ?? 0) > 100);
});

test("compare indexed and modeled pool fees using relative differences, not percentage points", () => {
  equal(outsideFeeBand(84.06, 84), false);
  equal(outsideFeeBand(76, 80), false);
  equal(outsideFeeBand(75.9, 80), true);
  equal(outsideFeeBand(84.1, 80), true);
  equal(outsideFeeBand(0, 80), true);
  equal(outsideFeeBand(undefined, 84), false);
  equal(outsideFeeBand(12, undefined), false);
});
