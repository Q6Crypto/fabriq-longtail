import { expect, test } from "bun:test";
import { maxMinutes, type SimulationInput } from "@fabriq/ranchlab-contracts";
import {
  captureReplay,
  type PositionMarket,
  replay,
  restoreReplay,
} from "@fabriq/ranchlab-contracts/replay";
import type { HeliusHistory } from "./helius-history";
import type { SimulationHistory } from "./simulation-history";

type ReplayData = { history: SimulationHistory; helius: HeliusHistory };

const market: PositionMarket = {
  dex: "orca_whirlpool",
  binStep: 4,
  baseDecimals: 9,
  quoteDecimals: 6,
};
const start = Date.UTC(2026, 11, 10);
const minute = 60_000;

function fixture(minutes = 4): ReplayData {
  const points = Array.from({ length: minutes + 1 }, (_, i) => {
    const price = [1, 1.01, 1.01, 0.97][i % 4];
    return {
      time: start + i * minute,
      slot: 478_000_000 + 150 * i + (i % 11),
      price,
      low: i % 2 ? price * 0.995 : price,
      high: i % 2 ? price * 1.005 : price,
      quoteUsd: i > 2 ? 1.005 : 1,
      fees: i ? 2 : 0,
      volume: 9777,
      tvl: i % 3 === 1 ? null : 100_000,
    };
  });
  return {
    history: {
      points,
      start,
      end: start + minutes * minute,
      baseDecimals: market.baseDecimals,
      quoteDecimals: market.quoteDecimals,
      feeResolutionMinutes: 1,
      estimatedPriceMinutes: 1,
      hourlyFeeMinutes: 2,
    },
    helius: {
      samples: [],
      requested: Math.min(minutes + 1, 100),
      reads: 2,
      status: "partial",
    },
  };
}

function input(minutes = 4): SimulationInput {
  return {
    pool: "pool",
    range: { low: 0.9, high: 1.1 },
    capital: 1000,
    minutes,
  };
}

function roundtrip(venue: PositionMarket, raw: ReplayData) {
  const snapshot = captureReplay(venue, raw);
  return restoreReplay(JSON.parse(JSON.stringify(snapshot)));
}

test("hourly sources survive the worker and browser JSON handoff", () => {
  const raw = fixture();
  raw.history.hourlyQuotes = [{ source: "reserves", ageMinutes: 4 }];
  expect(roundtrip(market, raw).data.history.hourlyQuotes).toEqual(
    raw.history.hourlyQuotes
  );
});

test("zero active liquidity survives client replay without creating fee income or confusing missing depth", () => {
  const venue = { ...market, dex: "meteora_dlmm_pro" };
  const raw = fixture();
  raw.helius.samples = raw.history.points.map((point, i) => ({
    slot: point.slot,
    updatedSlot: point.slot,
    price: point.price,
    liquidity: i === 0 ? null : 0,
  }));
  const restored = roundtrip(venue, raw);
  const result = replay(input(), restored.market, restored.data);
  expect(result.helius).toMatchObject({
    samples: 5,
    depthSamples: 0,
    zeroDepthSamples: 4,
  });
  expect(result.coverage.tvlFeeShare).toBe(0);
  expect(result.fees).toBe(0);
  expect(result.coverage.missingFeesUsd).toBeGreaterThan(0);
  for (const point of raw.history.points) {
    point.fees = 0;
  }
  expect(replay(input(), venue, raw).fees).toBe(0);
});

test("changed bounds use the same partial coverage, sampled prices and fixed window as the server", () => {
  const raw = fixture();
  const { points } = raw.history;
  // Helius reads can finish out of order. Missing early samples must not
  // receive a later depth reading or lose the TVL fallback.
  raw.helius.samples = [4, 2].map((i) => ({
    slot: points[i].slot,
    updatedSlot: points[i].slot - 2,
    price: points[i].price * 1.002,
    liquidity: 11_000,
  }));
  const captured = captureReplay(market, raw);
  expect(captured.samples.map((s) => s.slot)).toEqual([2, 4]);
  expect(captured.samples[0].chainSlot).toBe(points[2].slot);
  expect(captured.samples[0].updatedSlot).toBe(points[2].slot - 2);
  expect(captured.rows).not.toContain(points[0].volume);
  expect(captured).not.toHaveProperty("reads");
  const restored = roundtrip(market, raw);
  const run = input();
  const original = replay(run, market, raw);
  expect(replay(run, restored.market, restored.data)).toEqual(original);
  const edit = { ...run, range: { low: 0.998, high: 1.003 } };
  const local = replay(edit, restored.market, restored.data);
  expect(local).toEqual(replay(edit, market, raw));
  expect(local.start).toBe(original.start);
  expect(local.end).toBe(original.end);
  expect(local.inRange).not.toBe(original.inRange);
  expect(local.pnlSeries).not.toEqual(original.pnlSeries);
  expect(replay(run, restored.market, restored.data)).toEqual(original);
});

for (const [model, venue] of [
  ["concentrated", market],
  ["bins", { ...market, dex: "meteora_dlmm", binStep: 100 }],
  ["full", { ...market, dex: "raydium_cpmm" }],
] as const) {
  test(`${model} deposit edits preserve bounds and recompute fee share`, () => {
    const raw = fixture(3);
    const first = raw.history.points[0];
    raw.helius.samples = [
      {
        slot: first.slot,
        updatedSlot: first.slot - 1,
        price: first.price,
        liquidity: 10_000,
        binValue: 1000,
        binBaseFraction: 0.45,
      },
    ];
    const restored = roundtrip(venue, raw);
    const range = model === "full" ? null : { low: 0.99, high: 1.03 };
    const latest = { ...input(3), range };
    const before = replay(latest, restored.market, restored.data);
    const edit = { ...latest, capital: 10_000.5 };
    const local = replay(edit, restored.market, restored.data);

    expect(local).toEqual(replay(edit, venue, raw));
    expect(local.model).toBe(model);
    expect(local.range).toEqual(range);
    expect(local.effectiveRange).toEqual(before.effectiveRange);
    expect(local.start).toBe(before.start);
    expect(local.end).toBe(before.end);
    expect(local.inRange).toBe(before.inRange);
    expect(local.helius).toEqual(before.helius);
    expect(local.coverage).toEqual(before.coverage);
    expect(local.fees).toBeGreaterThan(before.fees);
    const depositRatio = edit.capital / latest.capital;
    expect(local.fees).toBeLessThan(before.fees * depositRatio);
    expect(local.impermanentLoss).not.toBe(before.impermanentLoss);
    expect(local.pnl).not.toBe(before.pnl);
    expect(local.pnlSeries.at(-1)).toEqual({ time: local.end, pnl: local.pnl });
  });
}

test("DLMM preserves bin depth and base fractions at entry and exit", () => {
  const pool = { ...market, dex: "meteora_dlmm", binStep: 25 };
  const raw = fixture();
  raw.helius.samples = [0, 4].map((i) => ({
    slot: raw.history.points[i].slot,
    updatedSlot: raw.history.points[i].slot - 42,
    price: 1,
    liquidity: null,
    binValue: 1234.5678,
    binBaseFraction: i ? 1 : 0,
  }));
  const restored = roundtrip(pool, raw);
  for (const low of [0.97, 0.994, 1]) {
    const edit = { ...input(), range: { low, high: 1.04 } };
    const local = replay(edit, restored.market, restored.data);
    expect(local.model).toBe("bins");
    expect(local).toEqual(replay(edit, pool, raw));
  }
});

test("a 30 day snapshot retains every minute and all 100 sample boundaries", () => {
  const raw = fixture(maxMinutes);
  raw.helius.status = "complete";
  raw.helius.samples = Array.from({ length: 100 }, (_, i) => {
    const point = raw.history.points[Math.floor((i * maxMinutes) / 99)];
    return {
      slot: point.slot,
      updatedSlot: point.slot - 12,
      price: point.price * 1.003,
      liquidity: (i + 1) * 500,
    };
  });
  const restored = roundtrip(market, raw);
  expect(restored.data.history.points).toHaveLength(maxMinutes + 1);
  const edit = { ...input(maxMinutes), range: { low: 0.987, high: 1.011 } };
  const local = replay(edit, restored.market, restored.data);
  expect(local.helius.depthSamples).toBe(100);
  expect(local).toEqual(replay(edit, market, raw));
});

test("an incompatible or truncated snapshot fails instead of changing the replay window", () => {
  const snapshot = captureReplay(market, fixture());
  expect(() => restoreReplay({ ...snapshot, end: start + minute })).toThrow(
    "Invalid replay snapshot"
  );
  snapshot.rows.pop();
  expect(() => restoreReplay(snapshot)).toThrow("Invalid replay snapshot");
});
