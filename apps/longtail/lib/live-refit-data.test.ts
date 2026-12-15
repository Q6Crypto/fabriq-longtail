import { deepStrictEqual, equal, ok, throws } from "node:assert/strict";
import { test } from "node:test";
import {
  intervalMs,
  type Pool,
  type PoolCandles,
} from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { hourlyAuditCsv } from "./hourly-audit";
import { liveRefitData, supportsDailyStudy } from "./live-refit-data";
import { SOL_MARKET } from "./paired-history";
import { poolStudy } from "./pool-study";
import { refitRows } from "./refit-history";
import { splitLookback } from "./simulation";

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
    hourlyQuotes: Array.from({ length: 721 }, () => ({
      source: "pool",
      ageMinutes: 0,
    })),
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

test("quote coverage distinguishes the 721 actual boundaries from the minute totals", () => {
  const input = setup();
  const marks = input.snapshot.hourlyQuotes;
  ok(marks);
  marks[0] = { source: "reserves", ageMinutes: 4 };
  marks[1] = { source: "reserves", ageMinutes: 59 };
  input.snapshot.estimatedPriceMinutes = 25_741;
  const report = liveRefitData(input);
  equal(report.estimatedPriceMinutes, 25_741);
  equal(report.quality?.reserves, 2);
  equal(report.quality?.reused, 2);
  equal(report.quality?.oldest, 59);
  input.snapshot.carriedMinutes = 58;
  throws(() => liveRefitData(input));
  input.snapshot.carriedMinutes = 59;
  input.snapshot.estimatedPriceMinutes = 0;
  throws(() => liveRefitData(input));
});

test("unverifiable, expired and entirely carried quote feeds cannot price a position", () => {
  const input = setup();
  for (const patch of [
    { hourlyQuotes: undefined },
    { hourlyQuotes: input.snapshot.hourlyQuotes?.slice(1) },
    { carriedMinutes: 43_200 },
    { carriedMinutes: undefined },
    { carriedMinutes: -1 },
    { estimatedPriceMinutes: 43_000 },
    { estimatedPriceMinutes: 0.5 },
  ]) {
    throws(() =>
      liveRefitData({ ...input, snapshot: { ...input.snapshot, ...patch } })
    );
  }
  const marks = input.snapshot.hourlyQuotes;
  ok(marks);
  for (const ageMinutes of [60, 1440, -1, 0.1, Number.NaN]) {
    marks[720] = { source: "pool", ageMinutes };
    throws(() => liveRefitData(input));
  }
});

test("hourly CSV traces each fit to the prior day and reconciles all fees after edits", () => {
  const input = setup();
  const marks = input.snapshot.hourlyQuotes;
  ok(marks);
  marks[1] = { source: "reserves", ageMinutes: 4 };
  input.snapshot.estimatedPriceMinutes = 1;
  input.assetPages[0].bars[1].volume = 0;
  const data = liveRefitData(input);
  for (const fixedDepth of [true, false]) {
    const result = poolStudy(
      data,
      { profile: "Aggressive", competition: 2, retention: 67, fixedDepth },
      {
        capital: "211",
        low: "",
        high: "",
        lookback: splitLookback(1440),
      }
    );
    ok(result);
    const [header, ...lines] = hourlyAuditCsv(result).split("\r\n");
    const names = header.split(",");
    ok(!names.includes("round_trip_usd"));
    const hours = lines.map((row) => {
      const cells = row.split(",");
      equal(cells.length, names.length);
      return Object.fromEntries(names.map((key, i) => [key, cells[i]]));
    });
    equal(hours.length, 720);
    equal(hours[0].quote_end_source, "reserves");
    equal(hours[1].quote_start_age_min, "4");
    equal(hours[1].traded_log_distance, "");
    equal(Number(hours[0].traded_log_distance), Math.log(2 / 1.98));
    equal(
      hours.at(-1)?.sample_slot,
      String(data.book.samples[fixedDepth ? 0 : 98][1])
    );
    for (const [i, row] of result.selected.rows.entries()) {
      const group = hours.slice(i * 24, i * 24 + 24);
      let fees = 0;
      for (const h of group) {
        equal(
          Date.parse(h.test_hour_utc) - Date.parse(h.training_hour_utc),
          intervalMs["1d"]
        );
        ok(Date.parse(h.training_hour_utc) < row.day);
        const depth = Number(h.position_liquidity);
        const share = depth / (depth + 2 * Number(h.active_liquidity));
        fees += (Number(h.active_volume_usd) * 16 * 0.67 * share) / 10_000;
      }
      ok(Math.abs(fees - row.fees) < 1e-10);
    }
  }
});

test("a non-Orca venue never inherits an Orca protocol share", () => {
  const input = setup();
  const market = { ...pool, dex: "raydium_clmm" };
  input.snapshot.market.dex = market.dex;
  throws(() => liveRefitData({ ...input, market }));
  for (const s of input.snapshot.samples) {
    s.protocolFeeRate = undefined;
  }
  for (const [dex, percent] of [
    ["raydium_clmm", 84],
    ["pancakeswap_clmm", 84],
    ["byreal_clmm", 80],
  ] as const) {
    input.snapshot.market.dex = dex;
    // 720 trade hours × $100 turnover × 16 bps. The training day is excluded.
    input.snapshot.rows[10] = 720 * 100 * 0.0016 * 0.81;
    const data = liveRefitData({ ...input, market: { ...market, dex } });
    equal(data.indexedPercent?.toFixed(2), "81.00");
    equal(data.lpPercent, percent);
    equal(data.schedule?.percent, percent);
  }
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
