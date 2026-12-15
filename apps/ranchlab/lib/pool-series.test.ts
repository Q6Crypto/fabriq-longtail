import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import {
  chartIntervals,
  intervalMs,
  type PoolCandles,
  type Tick,
} from "@fabriq/ranchlab-contracts";
import {
  appendSlots,
  axisPrice,
  candleCache,
  candleRefreshMs,
  poolSeries,
} from "./pool-series";

test("the fixed width price scale retains four significant digits on tiny pools", () => {
  const format = (v: number) => axisPrice(v, { fallback: () => String(v) });
  equal(format(0.000_057_315_8), "0.0₄5732");
  equal(format(0.001_233_48), "0.001233");
  equal(format(57.81), "57.81");
});

const start = Date.UTC(2026, 11, 13);
const history: PoolCandles = {
  pool: "A",
  base: "SOL",
  source: "CoinGecko",
  interval: "1m",
  fetchedAt: start + 20_000,
  bars: [{ time: start, open: 50, high: 53, low: 47, close: 52, volume: 100 }],
};
const slot: Tick = {
  pool: "A",
  slot: 103,
  time: start + 24_000,
  price: 55,
  marketPrice: 49,
  open: 52,
  high: 56,
  low: 45,
  volume: 12,
};

test("switching back reuses the interval and pool without restarting its expiry", () => {
  const cache = candleCache();
  const now = history.fetchedAt;
  cache.remember(history);
  cache.remember({ ...history, interval: "5m" });
  equal(cache.read("A", "5m", now)?.page.interval, "5m");
  equal(cache.read("A", "15m", now), undefined);
  equal(cache.read("B", "1m", now), undefined);
  deepEqual(cache.read("A", "1m", now + 9000), {
    page: history,
    refreshIn: candleRefreshMs - 9000,
  });
  equal(cache.read("A", "1m", now + candleRefreshMs), undefined);
});

test("an empty interval cannot erase cached candles or duplicate live volume", () => {
  const cache = candleCache();
  cache.remember(history);
  cache.remember({ ...history, bars: [] });
  for (const age of [5000, 10_000]) {
    const cached = cache.read(history.pool, "1m", history.fetchedAt + age);
    if (!cached) {
      throw new Error("Missing cached history");
    }
    equal(poolSeries(cached.page, [slot])[0].volume, 112);
    equal(cached.page.bars[0].volume, 100);
  }
});

test("only applies new slots once and keeps the pool price separate from the market mark", () => {
  const first = appendSlots([], [slot, { ...slot, pool: "B", slot: 104 }], "A");
  const replay = appendSlots(first, [slot, { ...slot, slot: 101 }], "A");
  equal(replay, first);
  equal(replay.length, 1);
  deepEqual(poolSeries(history, replay), [
    { time: start, open: 50, high: 56, low: 45, close: 55, volume: 112 },
  ]);
  equal(history.bars[0].volume, 100);
});

test("refresh reconciles closed bars and does not double count volume during reconnect", () => {
  const past = { ...slot, time: start - 300, price: 400 };
  const replay = { ...slot, time: start + 16_000 };
  const [now] = poolSeries(history, [
    past,
    replay,
    { ...slot, slot: 104, volume: null },
  ]);
  equal(now.volume, 100);
  equal(now.high, 56);
  equal(now.low, 45);
  equal(now.close, 55);
  const refreshed = poolSeries({ ...history, fetchedAt: start + 50_000 }, [
    slot,
  ]);
  deepEqual(refreshed, history.bars);
});

test("on every UTC boundary a new candle opens at the slot open and captures the full range", () => {
  for (const interval of chartIntervals) {
    const time = start + intervalMs[interval];
    const result = poolSeries({ ...history, interval }, [
      { ...slot, time: time - 1 },
      { ...slot, time, slot: 104 },
      { ...slot, time: time + 1000, slot: 105, price: 44, low: 44 },
    ]);
    equal(result.length, 2);
    equal(result[0].volume, 112);
    deepEqual(result[1], {
      time,
      open: 52,
      high: 56,
      low: 44,
      close: 44,
      volume: 24,
    });
  }
});

test("a delayed response cannot erase a new live candle or invent gap trades", () => {
  const current = { ...slot, time: start + 182_000 };
  const result = poolSeries({ ...history, fetchedAt: start + 184_000 }, [
    current,
  ]);
  equal(result.length, 2);
  deepEqual(result[1], {
    open: 52,
    high: 56,
    low: 45,
    time: start + 180_000,
    volume: 12,
    close: 55,
  });
  deepEqual(poolSeries({ ...history, bars: [] }, [current]), [result[1]]);
});
