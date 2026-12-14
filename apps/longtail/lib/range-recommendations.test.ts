import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import type { Candle, PoolCandles } from "@fabriq/longtail-contracts";
import {
  closeDrawdown,
  dailyStress,
  profiles,
  recommendationCutoff,
  recommendationWindow,
  recommendRanges,
} from "./range-recommendations";

const pool = { address: "P", base: "A", dex: "orca_whirlpool", binStep: 1 };
const cutoff = Date.UTC(2026, 11, 13, 18);
const step = 5 * 60_000;

function candle(ago: number, changes: Partial<Candle> = {}): Candle {
  return {
    time: cutoff - ago * step,
    open: 1,
    high: 1.001,
    low: 1,
    close: 1,
    volume: 3,
    ...changes,
  };
}

function page(bars: Candle[]): PoolCandles {
  return {
    pool: pool.address,
    base: pool.base,
    interval: "5m",
    source: "CoinGecko",
    fetchedAt: cutoff + 10 * step,
    bars,
  };
}

const hour = Array.from({ length: 12 }, (_, i) => candle(i + 1));

test("an intraday gap removes that traded day and suppresses nonconsecutive closing returns", () => {
  const midnight = recommendationCutoff(cutoff, "1d");
  const bars = Array.from({ length: 32 }, (_, i) =>
    candle(0, {
      time: midnight - (31 - i) * 86_400_000,
      low: 0.01,
      close: i === 31 ? 0.01 : 1,
    })
  );
  bars[14].close = 0.75;
  const history: PoolCandles = { ...page(bars), interval: "1d" };
  const stress = dailyStress(history, pool, cutoff);
  equal(stress?.closes?.length, 30);
  equal(stress?.closes?.filter((n) => n > 0).length, 1);
  equal(stress?.closes?.[13], 0.25);
  equal(stress?.intraday.length, 31);
  bars[4].volume = 0;
  equal(dailyStress(history, pool, cutoff)?.intraday.length, 30);
  equal(dailyStress(history, pool, cutoff)?.closes, undefined);
});

test("daily lows use only complete traded CoinGecko UTC days in the 180 days before entry", () => {
  const midnight = recommendationCutoff(cutoff, "1d");
  const day = (ago: number, low: number) =>
    candle(0, {
      time: midnight - ago * 86_400_000,
      open: 2,
      low,
      close: 2,
      high: 4,
    });
  const bars = [
    day(181, 0.01),
    day(180, 1.5),
    day(0, 0.1),
    day(1, 1),
    day(1, 1),
    { ...day(5, 0.01), volume: 0 },
    day(8, 0),
    day(0.5, 0.1),
    day(6, 2),
  ];
  const history: PoolCandles = { ...page(bars), interval: "1d" };
  const stress = dailyStress(history, pool, cutoff);
  deepEqual(stress?.intraday, [0.5, 0.25, 0]);
  equal(stress?.worstDay, midnight - 86_400_000);
  equal(stress?.closes, undefined);
  equal(
    dailyStress({ ...history, fetchedAt: midnight - 1 }, pool, cutoff),
    undefined
  );
  equal(
    dailyStress({ ...history, base: "different" }, pool, cutoff),
    undefined
  );
  equal(
    dailyStress({ ...history, bars: [day(0, 0.01)] }, pool, cutoff),
    undefined
  );
});

test("stress decline compares closes with earlier peaks, not later highs or intrabar wicks", () => {
  equal(
    closeDrawdown([{ close: 10 }, { close: 8 }, { close: 24 }, { close: 18 }]),
    0.25
  );
  equal(closeDrawdown([{ close: 5 }, { close: 12 }]), 0);
});

function historyBefore(count: number) {
  const midnight = recommendationCutoff(cutoff, "1d");
  const bars = Array.from({ length: count }, (_, i) =>
    candle(0, { time: midnight - (i + 1) * 86_400_000 })
  );
  return { ...page(bars), interval: "1d" as const };
}

test("7-day and 30-day lows capture the lowest later price from each opening, never the entry day", () => {
  const history = historyBefore(182);
  history.bars[0].low = 0.75;
  history.bars[1].low = 0.375;
  history.bars[6].open = 1.5;
  history.bars[6].high = 1.6;
  history.bars[29].open = 3;
  history.bars[29].high = 4;
  history.bars[180].low = 0.0001;
  history.bars.push(
    candle(0, { time: recommendationCutoff(cutoff, "1d"), low: 0.0001 })
  );
  const week = dailyStress(history, pool, cutoff, 10_080);
  equal(week?.days, 7);
  equal(week?.intraday.length, 174);
  equal(week?.closes?.length, 174);
  equal(week?.intraday[0], 0.75);
  equal(week?.worstDay, history.bars[6].time);
  const month = dailyStress(history, pool, cutoff, 43_200);
  equal(month?.days, 30);
  equal(month?.intraday.length, 151);
  equal(month?.closes?.length, 151);
  equal(month?.intraday[0], 0.875);
  equal(month?.worstDay, history.bars[29].time);
});

test("partial days round up and incomplete, conflicting or untraded days exclude every affected window", () => {
  const history = historyBefore(5);
  history.bars[0].close = 0.5;
  history.bars[0].low = 0.5;
  const twoDays = dailyStress(history, pool, cutoff, 1441);
  equal(twoDays?.days, 2);
  deepEqual(twoDays?.intraday, [0.5, 0, 0, 0]);
  deepEqual(twoDays?.closes, [0, 0, 0.5]);
  deepEqual(twoDays, dailyStress(history, pool, cutoff, 2880));
  deepEqual(
    dailyStress(history, pool, cutoff, 1),
    dailyStress(history, pool, cutoff)
  );
  for (const invalid of [0, -2, 43_201, 3.5, Number.NaN]) {
    equal(dailyStress(history, pool, cutoff, invalid), undefined);
  }
  const gap = history.bars[2];
  for (const bars of [
    history.bars.filter((bar) => bar !== gap),
    [...history.bars, { ...gap, low: 0.1 }],
    [{ ...gap, volume: 0 }, ...history.bars],
  ]) {
    const series = { ...history, bars };
    const moves = dailyStress(series, pool, cutoff, 2880);
    deepEqual(moves?.intraday, [0.5, 0]);
    equal(moves?.closes, undefined);
    equal(dailyStress(series, pool, cutoff, 4320), undefined);
  }
});

test("adaptive horizons use complete bars from one page for each holding period", () => {
  for (const [minutes, resolution, windowMinutes] of [
    [1, "1m", 180],
    [360, "1m", 360],
    [1440, "5m", 1440],
    [10_080, "1h", 10_080],
    [43_200, "4h", 43_200],
  ] as const) {
    deepEqual(recommendationWindow(minutes), {
      interval: resolution,
      windowMinutes,
    });
  }
  const interval = "4h";
  const before = recommendationCutoff(cutoff, interval);
  const bars = Array.from({ length: 183 }, (_, i) =>
    candle(1, { time: before - (i - 1) * 14_400_000 })
  );
  const book = recommendRanges(
    pool,
    { ...page(bars), interval },
    cutoff,
    43_200
  );
  equal(book?.asOf, before);
  equal(book?.count, 180);
});

test("only fully closed candles from the day before entry inform a recommendation", () => {
  equal(recommendationCutoff(cutoff - 1), cutoff - step);
  equal(recommendationCutoff(cutoff), cutoff);
  equal(recommendationCutoff(cutoff + step - 1), cutoff);
  const bars = [candle(288), ...hour];
  const original = recommendRanges(pool, page(bars), cutoff);
  ok(original);
  equal(original.count, 13);
  equal(original.anchor, 1);
  equal(original.asOf, cutoff);
  equal(original.source, "CoinGecko");
  const withFuture = page([
    candle(-1, { high: 200, close: 150 }),
    candle(0, { high: 99, close: 90 }),
    ...bars.toReversed(),
    candle(289, { high: 1000 }),
  ]);
  deepEqual(recommendRanges(pool, withFuture, cutoff + step - 1), original);
  const moved = recommendRanges(pool, withFuture, cutoff + step);
  equal(moved?.anchor, 90);
  equal(moved?.asOf, cutoff + step);
});

test("widths cover the 90th, 70th and 40th percentiles of high and low excursions", () => {
  const bars = Array.from({ length: 20 }, (_, i) => {
    const factor = 1 + (i + 1) / 1000;
    return candle(i + 1, i % 2 ? { low: 1 / factor } : { high: factor });
  });
  const result = recommendRanges(pool, page(bars), cutoff);
  ok(result);
  const covered = profiles.map((profile) => {
    const band = result.bands[profile];
    const low = Number(band.low);
    const high = Number(band.high);
    ok(low < result.anchor && high > result.anchor);
    ok(Math.abs(low * high - 1) < 1e-8);
    equal(band.width, (high - low) / result.anchor);
    return bars.filter((bar) => bar.low >= low && bar.high <= high).length;
  });
  deepEqual(covered, [18, 14, 8]);
});

test("tied widths stay distinct and respect each venue's minimum price step", () => {
  for (const [dex, factor] of [
    ["meteora_dlmm", 1.01],
    ["orca_whirlpool", 1.0001 ** 100],
  ] as const) {
    const market = { ...pool, dex, binStep: 100 };
    const result = recommendRanges(market, page(hour), cutoff);
    ok(result);
    for (const [i, profile] of profiles.entries()) {
      const { high, low } = result.bands[profile];
      ok(Math.abs(Number(high) - factor ** (3 - i)) < 1e-8);
      ok(Math.abs(Number(low) - factor ** (i - 3)) < 1e-8);
    }
  }
});

test("empty intervals, duplicates and invalid candles cannot pad sparse history", () => {
  const sparse = [
    ...hour.slice(1),
    candle(2),
    candle(1, { volume: 0 }),
    candle(1, { time: cutoff - step - 1 }),
    candle(1, { low: 0 }),
    candle(1, { high: 0.99 }),
    candle(1, { close: Number.NaN }),
  ];
  equal(recommendRanges(pool, page([]), cutoff), undefined);
  equal(recommendRanges(pool, page(sparse), cutoff), undefined);
  const stale = hour.map((bar) => ({ ...bar, time: bar.time - 7 * step }));
  equal(recommendRanges(pool, page(stale), cutoff), undefined);
});

test("flat prices and extreme ranges outside the simulator limits have no preset", () => {
  for (const high of [1, 1e31]) {
    const bars = hour.map((bar) => ({ ...bar, high }));
    equal(recommendRanges(pool, page(bars), cutoff), undefined);
  }
});

test("report the actual provider and reject other pools, tokens, intervals and full-range venues", () => {
  const data = page(hour);
  data.source = "GeckoTerminal";
  equal(recommendRanges(pool, data, cutoff)?.source, "GeckoTerminal");
  for (const market of [
    { ...pool, address: "Q" },
    { ...pool, base: "B" },
    { ...pool, dex: "raydium_amm_v4" },
    { ...pool, binStep: 32_768 },
  ]) {
    equal(recommendRanges(market, data, cutoff), undefined);
  }
  equal(recommendRanges(pool, { ...data, interval: "1m" }, cutoff), undefined);
});
