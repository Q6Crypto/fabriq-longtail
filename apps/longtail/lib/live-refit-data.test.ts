import { deepStrictEqual, equal, ok, throws } from "node:assert/strict";
import { test } from "node:test";
import {
  intervalMs,
  type Pool,
  type PoolCandles,
} from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { liveRefitData, supportsDailyStudy } from "./live-refit-data";
import { SOL_MARKET } from "./paired-history";
import { refitRows } from "./refit-history";

const end = Date.UTC(2026, 11, 12);
const pool: Pool = {
  address: "asset-pool",
  base: "asset",
  quote: "quote",
  dex: "orca_whirlpool",
  binStep: 16,
  inverted: true,
  feeBps: 16,
  volume: null,
  tvl: null,
  fees: null,
  categories: [],
};

function candles(
  { address, base }: Pick<Pool, "address" | "base">,
  price: number
): PoolCandles {
  return {
    pool: address,
    base,
    interval: "1h",
    source: "CoinGecko",
    fetchedAt: end,
    bars: Array.from({ length: 744 }, (_, i) => ({
      time: end - (744 - i) * intervalMs["1h"],
      open: price,
      close: price,
      low: price * 0.99,
      high: price * 1.01,
      volume: 100,
    })),
  };
}
function snapshot(): ReplaySnapshot {
  const rows = new Array<number>(43_201 * 6).fill(0);
  rows[0] = 2;
  rows[3] = 1;
  return {
    version: 1,
    market: {
      dex: pool.dex,
      binStep: pool.binStep,
      inverted: pool.inverted,
      baseDecimals: 6,
      quoteDecimals: 9,
    },
    start: end - 30 * intervalMs["1d"],
    end,
    rows,
    estimatedPriceMinutes: 0,
    carriedMinutes: 240,
    hourlyFeeMinutes: 0,
    requested: 100,
    status: "complete",
    samples: Array.from({ length: 100 }, (_, i) => ({
      slot: Math.round((i * 43_200) / 99),
      chainSlot: i + 100,
      updatedSlot: i + 98,
      liquidity: 5000 + i,
      price: 2,
      protocolFeeRate: 1300,
    })),
  };
}
function setup() {
  return {
    market: pool,
    snapshot: snapshot(),
    assetPages: [candles(pool, 2)],
    end,
  };
}

test("only tick-based venues with a known tier, spacing and custom ranges qualify", () => {
  for (const dex of [
    "orca_whirlpool",
    "raydium_clmm",
    "pancakeswap_clmm",
    "byreal_clmm",
  ]) {
    ok(supportsDailyStudy({ ...pool, dex }));
  }
  for (const patch of [
    { dex: "meteora_dlmm" },
    { dex: "meteora_dlmm_pro" },
    { dex: "raydium_cpmm" },
    { feeBps: null },
    { feeBps: 0 },
    { feeBps: 10_000 },
    { feeBps: Number.NaN },
    { binStep: undefined },
    { binStep: 1.5 },
    { binStep: 32_768 },
  ]) {
    const market = { ...pool, ...patch };
    equal(supportsDailyStudy(market), false);
    throws(() => liveRefitData({ ...setup(), market }));
  }
});

test("Fabriq quote marks revalue inventory at each boundary without leaking a close into that hour", () => {
  const input = setup();
  const first = liveRefitData(input);
  equal(first.quoteSource, "Fabriq");
  equal(first.lpPercent, 87);
  equal(first.carriedMinutes, 240);
  equal(first.days.length, 30);
  equal(first.book.samples.length, 100);
  equal(
    first.book.periods.flat().reduce((t, p) => t + p[1], 0),
    720
  );
  const [original] = refitRows(first.days, "Balanced");
  equal(original.hold, 1);
  equal(original.eligibleVolume, 2400);
  input.snapshot.rows[1440 * 6 + 3] = 2;
  const now = liveRefitData(input);
  const [changed] = refitRows(now.days, "Balanced");
  ok(changed.hold > 1 && changed.hold < 2);
  ok(changed.principal > 1 && changed.principal < changed.hold);
  equal(changed.depth, original.depth);
  deepStrictEqual(now.book.periods[0], first.book.periods[0]);
  input.snapshot.rows[1440 * 6 + 3] = -1;
  throws(() => liveRefitData(input));
});

test("SOL quotes require their own traded CoinGecko market even when Fabriq marks exist", () => {
  const input = { ...setup(), market: { ...pool, quote: SOL_MARKET.base } };
  throws(() => liveRefitData(input));
  throws(() => liveRefitData({ ...input, solPages: input.assetPages }));
  const sol = candles(SOL_MARKET, 1);
  const paired = { ...input, solPages: [sol] };
  const original = liveRefitData(paired);
  equal(original.quoteSource, "CoinGecko");
  input.snapshot.rows[3] = 200;
  deepStrictEqual(liveRefitData(paired), original);
  sol.bars[743].volume = 0;
  throws(() => liveRefitData(paired));
});

test("a non-Orca venue never inherits an Orca protocol share", () => {
  const input = setup();
  const market = { ...pool, dex: "raydium_clmm" };
  input.snapshot.market.dex = market.dex;
  throws(() => liveRefitData({ ...input, market }));
  for (const s of input.snapshot.samples) {
    s.protocolFeeRate = undefined;
  }
  equal(liveRefitData({ ...input, market }).lpPercent, undefined);
});

test("wrong dates, pool, source, orientation or token units fail closed", () => {
  const input = setup();
  throws(() => liveRefitData({ ...input, end: end - 1 }));
  throws(() => liveRefitData({ ...input, end: end - intervalMs["1d"] }));
  for (const patch of [
    { dex: "raydium_clmm" },
    { binStep: 32 },
    { inverted: false },
    { quoteDecimals: -1 },
  ]) {
    throws(() =>
      liveRefitData({
        ...input,
        snapshot: {
          ...input.snapshot,
          market: { ...input.snapshot.market, ...patch },
        },
      })
    );
  }
  for (const patch of [
    { pool: "other" },
    { source: "GeckoTerminal" as const },
    { base: "wrong" },
    { fetchedAt: end - 1000 },
  ]) {
    throws(() =>
      liveRefitData({
        ...input,
        assetPages: [{ ...input.assetPages[0], ...patch }],
      })
    );
  }
  input.assetPages[0].bars.pop();
  throws(() => liveRefitData(input));
});

test("partial observations, missing writes, zero depth and fee changes cannot be filled in", () => {
  const input = setup();
  const { samples } = input.snapshot;
  throws(() =>
    liveRefitData({
      ...input,
      snapshot: { ...input.snapshot, status: "partial" },
    })
  );
  throws(() =>
    liveRefitData({
      ...input,
      snapshot: { ...input.snapshot, samples: samples.slice(1) },
    })
  );
  const point = samples[50];
  for (const patch of [
    { chainSlot: undefined },
    { updatedSlot: undefined },
    { updatedSlot: 999_999 },
    { liquidity: 0 },
    { liquidity: null },
    { price: 0 },
    { protocolFeeRate: 2500 },
  ]) {
    samples[50] = { ...point, ...patch };
    throws(() => liveRefitData(input));
  }
});
