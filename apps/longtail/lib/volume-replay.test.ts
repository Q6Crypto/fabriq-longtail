import { deepEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { PoolCandles } from "@fabriq/longtail-contracts";
import {
  type ReplaySnapshot,
  replay,
  restoreReplay,
} from "@fabriq/longtail-contracts/replay";
import {
  checkExample,
  defaults,
  recalculate,
  swapLimit,
} from "../app/example/day";
import { nearHold } from "./data";
import { rangeRanks } from "./day-book";
import { dayRetention } from "./day-retention";
import { dayVolume } from "./day-volume";
import { checkWindow } from "./replay-sources";
import {
  sampledLpPercent,
  volumeOpportunity,
  volumeResult,
} from "./volume-replay";

const minute = 60_000;

test("only a consistent historical Orca protocol rate sets the scenario default", () => {
  const { snapshot } = fixture();
  for (const point of snapshot.samples) {
    point.protocolFeeRate = 1300;
  }
  equal(sampledLpPercent(snapshot), undefined);
  snapshot.market.dex = "orca_whirlpool";
  equal(sampledLpPercent(snapshot), 87);
  snapshot.samples[1].protocolFeeRate = 1100;
  equal(sampledLpPercent(snapshot), undefined);
  snapshot.samples[1].protocolFeeRate = undefined;
  equal(sampledLpPercent(snapshot), undefined);
});
const start = Date.UTC(2026, 11, 12);
const market = {
  address: "pool",
  base: "base",
  dex: "raydium_cpmm",
  feeBps: 25,
};
function fixture() {
  const snapshot: ReplaySnapshot = {
    version: 1,
    start,
    end: start + 2 * minute,
    requested: 2,
    status: "complete",
    samples: [
      { slot: 0, price: 100, liquidity: 45 },
      { slot: 1, price: 100, liquidity: 95 },
    ],
    market: { dex: market.dex, baseDecimals: 6, quoteDecimals: 6 },
    rows: [
      [100, 0, 0, 1, 0, 9000],
      [100, 0, 0, 1, 20, 9000],
      [100, 0, 0, 1, 20, 9000],
    ].flat(),
    estimatedPriceMinutes: 0,
    hourlyFeeMinutes: 0,
  };
  const page: PoolCandles = {
    pool: "pool",
    base: "base",
    interval: "1m",
    source: "CoinGecko",
    fetchedAt: snapshot.end,
    bars: [0, 1].map((i) => ({
      time: start + i * minute,
      low: 100,
      high: 100,
      open: 100,
      close: 100,
      volume: 4000 * (i + 1),
    })),
  };
  const restored = restoreReplay(snapshot);
  const result = replay(
    { pool: "pool", minutes: 2, capital: 100, costUsd: 0.05, range: null },
    restored.market,
    restored.data
  );
  const estimate = () =>
    volumeOpportunity(
      page,
      snapshot,
      result,
      checkWindow(page, snapshot, market, result)
    );
  return { snapshot, page, result, estimate };
}
test("flat CoinGecko candles earn on the same tick edge as the native position", () => {
  for (const inverted of [true, false]) {
    const { page, snapshot, result } = fixture();
    snapshot.market = { ...snapshot.market, dex: "orca_whirlpool", inverted };
    result.model = "concentrated";
    const low = 99;
    const high = 101;
    result.effectiveRange = { low, high };
    for (const [i, edge] of [low, high].entries()) {
      Object.assign(page.bars[i], {
        open: edge,
        close: edge,
        high: edge,
        low: edge,
      });
    }
    const audit = checkWindow(
      page,
      snapshot,
      { ...market, dex: snapshot.market.dex },
      result
    );
    deepEqual(
      volumeOpportunity(page, snapshot, result, audit)?.grossBySample,
      inverted ? [0, 20] : [10, 0]
    );
  }
});
test("gross opportunity uses the active depth before each candle, independently of indexed fees", () => {
  const { estimate, result, snapshot } = fixture();
  const opportunity = estimate();
  ok(opportunity);
  deepEqual(opportunity.grossBySample, [10, 20]);
  // Position depth 5. Fees before protocol cut = 10 * 5/50 + 20 * 5/100.
  const trial = volumeResult(result, snapshot, opportunity, {
    retention: 0.75,
  });
  ok(trial);
  equal(trial.fees, 1.5);
  ok(Math.abs(trial.net - 1.45) < 1e-9);
  ok(Math.abs(trial.vsHold - 1.45) < 1e-9);
  equal(trial.independentExit, false);
  equal(
    volumeResult(result, snapshot, opportunity, { retention: 1.1 }),
    undefined
  );
});
test("zero depth earns nothing and missing observations never borrow future depth", () => {
  const { estimate, snapshot, page } = fixture();
  snapshot.samples[0].liquidity = 0;
  deepEqual(estimate()?.grossBySample, [0, 20]);
  snapshot.samples[0].liquidity = null;
  equal(estimate(), undefined);
  snapshot.samples.shift();
  equal(estimate(), undefined);
  page.bars.shift();
  equal(estimate(), undefined);
});
test("traded candle ranks, quote-aware volume and a holding reversal reproduce offline", async () => {
  const day = await checkExample(
    JSON.parse(
      readFileSync(new URL("../public/pump-day.json", import.meta.url), "utf8")
    )
  );
  const profiles = recalculate(day, defaults);
  deepEqual(
    Object.values(rangeRanks).map((r) => [r.steps, r.count]),
    [
      [7, 122],
      [17, 203],
      [21, 258],
    ]
  );
  const testRange = (
    name: "Aggressive" | "Balanced",
    retention: number,
    cases = profiles
  ) =>
    volumeResult(
      cases[name],
      day.snapshot,
      {
        ...dayVolume,
        grossBySample: dayVolume.bands[name],
        source: "CoinGecko",
        interval: "5m",
        omittedMinutes: 0,
      },
      {
        retention,
        exit: {
          status: "Traded",
          source: "CoinGecko",
          close: dayVolume.exitClose,
        },
      }
    );
  const wide = testRange("Balanced", 1);
  equal(testRange("Balanced", 0.87)?.fees.toFixed(2), "8.10");
  const limit = swapLimit(profiles.Aggressive, 0.05);
  ok(limit !== undefined);
  equal(Math.floor(limit), 37);
  equal(swapLimit(profiles.Aggressive, 100), undefined);
  const expensive = recalculate(day, {
    ...defaults,
    swapBps: String(Math.floor(limit)),
  });
  const cg = testRange("Aggressive", dayRetention.lpPercent / 100, expensive);
  ok(cg);
  const { capital, finalValue, holdValue } = expensive.Aggressive;
  equal((finalValue - holdValue).toFixed(2), "0.06");
  equal(cg.feesOnly.toFixed(2), "0.19");
  equal(cg.vsHold.toFixed(2), "-0.09");
  equal(nearHold(cg.vsHold, capital), true);
  equal(nearHold(finalValue - holdValue, capital), true);
  const tight = testRange("Aggressive", 0.5);
  ok(wide && tight && tight.independentExit);
  equal(wide.fees.toFixed(2), "9.31");
  equal(wide.vsHold.toFixed(2), "6.55");
  equal(tight.vsHold.toFixed(2), "-0.65");
  ok(tight.required > 0.59 && tight.required < 0.591);
  const mixed = testRange("Aggressive", 0.57);
  ok(mixed);
  equal(mixed.feesOnly.toFixed(2), "0.14");
  equal(mixed.vsHold.toFixed(2), "-0.15");
  equal(mixed.priceEffect.toFixed(2), "-0.29");
  equal(Math.ceil(mixed.feesRequired * 1000) / 10, 55.1);
  ok(profiles.Aggressive.finalValue > profiles.Aggressive.holdValue);
});
