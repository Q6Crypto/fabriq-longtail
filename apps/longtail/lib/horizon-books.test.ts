import { deepEqual, equal, match, ok } from "node:assert/strict";
import { test } from "node:test";
import { intervalMs, type PoolCandles } from "@fabriq/longtail-contracts";
import { examples } from "../app/example/day";
import { horizonBook, horizonDigest } from "./horizon-books";
import {
  profiles,
  recommendationCutoff,
  recommendationWindow,
  recommendRanges,
} from "./range-recommendations";

const sha256Hex = /^[a-f0-9]{64}$/;

// Outward-rounded 90th, 70th and 40th percentile radii in native grid steps.
// verify-ranges checks their derivation from the original CoinGecko history.
const captures = [
  ["pump", 7, 16, [32, 27, 21]],
  ["pump", 30, 16, [126, 73, 40]],
  ["xsol", 7, 60, [72, 28, 12]],
  ["xsol", 30, 60, [185, 119, 103]],
] as const;

for (const [example, days, binStep, radii] of captures) {
  const { book, base, pool: address, dex } = examples[example];
  const saved = horizonBook(example, days);
  const minutes = days * 1440;
  const { interval } = recommendationWindow(minutes);
  const step = intervalMs[interval];
  const entry = book.asOf;

  test(`${example} ${days}d ranges use the complete pre-entry window and native price grid`, () => {
    equal(saved.interval, days === 7 ? "1h" : "4h");
    equal(saved.interval, interval);
    equal(saved.source, "CoinGecko");
    equal(saved.count * step, days * intervalMs["1d"]);
    equal(saved.windowMinutes, minutes);
    equal(saved.asOf, recommendationCutoff(entry, interval));
    equal(saved.asOf, entry);
    equal(saved.anchor, book.anchor);
    ok(saved.closeDrawdown > 0 && saved.closeDrawdown < 1);
    match(horizonDigest(example, days), sha256Hex);
    for (const [index, profile] of profiles.entries()) {
      const { low, high, width } = saved.bands[profile];
      const factor = 1.0001 ** (binStep * radii[index]);
      ok(Math.abs((Number(low) * factor) / saved.anchor - 1) < 1e-8);
      ok(Math.abs(Number(high) / factor / saved.anchor - 1) < 1e-8);
      equal(width, (Number(high) - Number(low)) / saved.anchor);
    }
  });

  test(`${example} ${days}d planner excludes unfinished and older candles and rejects a stale close`, () => {
    const pool = { address, base, dex, binStep };
    const page: PoolCandles = {
      pool: address,
      base,
      interval,
      fetchedAt: entry + step,
      source: "CoinGecko",
      bars: Array.from({ length: saved.count }, (_, i) => ({
        time: entry - (saved.count - i) * step,
        open: 1,
        high: 1.04,
        low: 0.97,
        close: 1,
        volume: 10,
      })),
    };
    const baseline = recommendRanges(pool, page, entry, minutes);
    equal(baseline?.asOf, entry);
    equal(baseline?.count, saved.count);
    const spike = { open: 1, high: 100, low: 1, close: 100, volume: 10 };
    const padded = {
      ...page,
      bars: [
        { ...spike, time: entry - (saved.count + 1) * step },
        ...page.bars,
        { ...spike, time: entry },
      ],
    };
    deepEqual(
      recommendRanges(pool, padded, entry + step - 1, minutes),
      baseline
    );
    const stale = { ...page, bars: page.bars.slice(0, -3) };
    equal(recommendRanges(pool, stale, entry, minutes), undefined);
  });
}
