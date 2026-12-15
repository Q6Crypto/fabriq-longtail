import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import {
  type Candle,
  intervalMs,
  type PoolCandles,
} from "@fabriq/ranchlab-contracts";
import { dailyTurnover } from "./daily-turnover";
import { savedMoves } from "./saved-moves";
import { savedTurnover } from "./saved-turnover";

const market = { address: "pool", base: "token" };
const midnight = Date.UTC(2026, 11, 13);
const entry = midnight + 12 * intervalMs["1h"];
const ago = (days: number) => midnight - days * intervalMs["1d"];

function candle(days: number, volume = 10_000): Candle {
  return { time: ago(days), volume, low: 1, high: 1, open: 1, close: 1 };
}

function page(bars: Candle[]): PoolCandles {
  return {
    bars,
    source: "CoinGecko",
    interval: "1d",
    pool: market.address,
    base: market.base,
    fetchedAt: midnight,
  };
}

test("turnover uses each UTC day's own volume once and counts zero returns", () => {
  const bars = [
    candle(1, 12_345.678_976),
    candle(0, 1e9),
    candle(2, 40_000),
    candle(3, 20_000),
    candle(2, 40_000),
    candle(-1, 2e9),
  ];
  for (const cutoff of [midnight, entry, ago(-1) - 1]) {
    deepStrictEqual(dailyTurnover(page(bars), market, cutoff), [
      { day: ago(2), perBps: 4 },
      { day: ago(1), perBps: 1.234_567_9 },
    ]);
  }
});

test("missing, invalid and ambiguous days also remove the next day's unmatched volume", () => {
  const others = [candle(5), candle(4), candle(2), candle(1)];
  for (const problem of [
    [],
    [candle(3, 0)],
    [candle(3, -1)],
    [candle(3, Number.NaN)],
    [candle(3, Number.POSITIVE_INFINITY)],
    [{ ...candle(3), time: ago(3) + 1 }],
    [{ ...candle(3), high: 0.5 }],
    [candle(3), candle(3, 9)],
    [candle(3, 9), candle(3)],
  ]) {
    deepStrictEqual(
      dailyTurnover(page([...others, ...problem]), market, entry),
      [
        { day: ago(4), perBps: 1 },
        { day: ago(1), perBps: 1 },
      ]
    );
  }
});

test("turnover rejects stale or unrelated history and requires a daily CoinGecko page", () => {
  const valid = page([candle(2), candle(1)]);
  for (const invalid of [
    { pool: "other" },
    { base: "other" },
    { interval: "1h" as const },
    { source: "GeckoTerminal" as const },
    { fetchedAt: midnight - 1 },
  ]) {
    deepStrictEqual(dailyTurnover({ ...valid, ...invalid }, market, entry), []);
  }
  deepStrictEqual(dailyTurnover(valid, market, Number.NaN), []);
});

test("the previous close seeds the first of 180 eligible daily fee inputs", () => {
  const bars = Array.from({ length: 190 }, (_, index) => candle(index));
  const turnover = dailyTurnover(page(bars), market, entry);
  equal(turnover.length, 180);
  equal(turnover[0].day, ago(180));
  equal(turnover.at(-1)?.day, ago(1));
});

test("saved fee inputs align with the PUMP and xSOL paired price shocks", () => {
  for (const example of ["pump", "xsol"] as const) {
    const rows = savedTurnover(example);
    equal(rows.length, example === "pump" ? 180 : 87);
    deepStrictEqual(
      rows.map(({ day }) => day),
      savedMoves(example).map(({ day }) => day)
    );
    ok(rows.every(({ perBps }) => Number.isFinite(perBps) && perBps > 0));
  }
});
