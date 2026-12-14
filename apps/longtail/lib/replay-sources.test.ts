import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import type { PoolCandles } from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import {
  alternateMark,
  checkPrice,
  checkWindow,
  diagnosticWindow,
  endpointClose,
  sampleLedger,
} from "./replay-sources";

test("an independent exit mark can flip the holding comparison without changing token quantities", () => {
  const r = {
    entry: { base: 5, quote: 500 },
    exit: { base: 8, quote: 200 },
    exitPrice: 100,
    pnl: 1,
    finalValue: 1001,
    holdValue: 1000,
  };
  deepEqual(
    alternateMark(r, { status: "Traded", source: "CoinGecko", close: 99 }),
    { net: -7, versusHolding: -2, flips: true }
  );
  equal(alternateMark(r, { status: "No trade" }), undefined);
});

const minute = 60_000;
const at = Date.UTC(2026, 11, 14);
const id = { pool: "pool", base: "base", at };
const bar = {
  time: at - minute,
  open: 100,
  high: 101,
  low: 100,
  close: 100,
  volume: 30,
};
const page: PoolCandles = {
  ...id,
  source: "CoinGecko",
  interval: "1m",
  fetchedAt: at + 5000,
  bars: [bar],
};

const market = {
  address: "pool",
  base: "base",
  dex: "raydium_cpmm",
  feeBps: 25,
};
function auditFixture(minutes: number, offset = 0) {
  const start = at + offset * minute;
  const end = start + minutes * minute;
  const bounds = diagnosticWindow(start, end);
  const snapshot: ReplaySnapshot = {
    version: 1,
    start,
    end,
    requested: 0,
    samples: [],
    status: "unsupported",
    estimatedPriceMinutes: 0,
    hourlyFeeMinutes: 0,
    market: { dex: market.dex, baseDecimals: 6, quoteDecimals: 6 },
    rows: Array.from({ length: minutes + 1 }, (_, index) => [
      50,
      0,
      0,
      2,
      index ? 1 : 0,
      50_000,
    ]).flat(),
  };
  const candles: PoolCandles = {
    ...page,
    interval: bounds.interval,
    fetchedAt: end,
    bars: Array.from({ length: bounds.expected }, (_, index) => ({
      ...bar,
      time: bounds.first + index * bounds.width,
      volume: 400,
    })),
  };
  return { bounds, snapshot, candles };
}

test("the whole replay fits a single page without counting partial entry or exit candles", () => {
  for (const [minutes, interval] of [
    [1, "1m"],
    [400, "1m"],
    [401, "5m"],
    [1440, "5m"],
    [10_080, "1h"],
    [43_200, "4h"],
  ] as const) {
    const period = diagnosticWindow(at, at + minutes * minute);
    equal(period.interval, interval);
    ok(period.expected <= 400);
    equal(period.first % period.width, 0);
    equal(period.until % period.width, 0);
  }
  const { snapshot, candles, bounds } = auditFixture(402, 2);
  equal(bounds.expected, 79);
  equal(bounds.first, at + 5 * minute);
  equal(bounds.until, at + 400 * minute);
  candles.bars.push(
    { ...bar, time: at, volume: 9_000_000, close: 76 },
    { ...bar, time: bounds.until, volume: 8_000_000, close: 25 }
  );
  const result = checkWindow(candles, snapshot, market, snapshot);
  ok(result);
  equal(result.traded, 79);
  equal(result.volume, 79 * 400);
  equal(result.flagged, 0);
  deepEqual(result.fees, { gross: 79, lpFees: 395, feeBps: 25 });
});

test("the largest exact USD close gap uses the candle end, quote conversion and raw Fabriq mark", () => {
  const { snapshot, candles } = auditFixture(4);
  snapshot.rows[6] = 99;
  snapshot.rows[9] = 1;
  snapshot.rows[12] = 0.001;
  snapshot.rows[15] = 2000;
  snapshot.rows[18] = 54;
  snapshot.samples = [{ slot: 3, price: 94, liquidity: 1 }];
  candles.bars[1].close = 1;
  candles.bars[3].volume = 0;
  candles.bars[3].close = 999;
  const result = checkWindow(candles, snapshot, market, snapshot);
  ok(result);
  equal(result.covered, 4);
  equal(result.traded, 3);
  equal(result.flagged, 2);
  deepEqual(result.largest, {
    at: at + 3 * minute,
    observed: 108,
    close: 100,
    delta: 8,
    percent: 8,
  });
  deepEqual(result.fees, { gross: 3, lpFees: 4, feeBps: 25 });
});

test("gaps, stale pages, wrong pools, dynamic fees and missing replays cannot imply full fee coverage", () => {
  const { snapshot, candles } = auditFixture(5);
  const dynamic = { ...market, dex: "meteora_dlmm" };
  const dlmm = {
    ...snapshot,
    market: { ...snapshot.market, dex: dynamic.dex },
  };
  equal(
    checkWindow(candles, dlmm, dynamic, dlmm)?.fees,
    "Variable or unverified fee schedule"
  );
  equal(
    checkWindow(candles, snapshot, { ...market, feeBps: null }, snapshot)?.fees,
    "Variable or unverified fee schedule"
  );
  equal(checkWindow(candles, undefined, market, snapshot), null);
  equal(
    checkWindow(
      { ...candles, fetchedAt: snapshot.end - 1 },
      snapshot,
      market,
      snapshot
    ),
    null
  );
  equal(
    checkWindow({ ...candles, pool: "another" }, snapshot, market, snapshot),
    null
  );
  equal(
    checkWindow(candles, snapshot, market, { ...snapshot, start: at - minute }),
    null
  );
  candles.bars.splice(1, 1);
  candles.bars.push(candles.bars[0]);
  const partial = checkWindow(candles, snapshot, market, snapshot);
  ok(partial);
  equal(partial.traded, 4);
  equal(partial.covered, 4);
  equal(partial.fees, "Incomplete volume or no traded candles");
});

test("only a trade in the full minute immediately before the endpoint supplies the check", () => {
  const older = { ...bar, time: at - 2 * minute, close: 80 };
  const after = { ...bar, time: at, close: 120 };
  deepEqual(endpointClose({ ...page, bars: [older, bar, after] }, id), {
    source: "CoinGecko",
    status: "Traded",
    close: 100,
  });
  equal(endpointClose({ ...page, bars: [after] }, id).status, "Missing");
  equal(endpointClose({ ...page, bars: [older] }, id).status, "Stale");
  equal(
    endpointClose({ ...page, bars: [{ ...bar, volume: 0 }] }, id).status,
    "No trade"
  );
  equal(endpointClose({ ...page, fetchedAt: at - 1 }, id).status, "Stale");
  equal(
    endpointClose({ ...page, source: "GeckoTerminal" }, id).source,
    "GeckoTerminal"
  );
});

test("missing, invalid or mismatched observations have no price delta", () => {
  for (const invalid of [
    null,
    { ...page, bars: [] },
    { ...page, pool: "other" },
    { ...page, base: "other" },
    { ...page, interval: "5m" as const },
    { ...page, bars: [{ ...bar, close: Number.NaN }] },
  ]) {
    equal(checkPrice(100, endpointClose(invalid, id)), undefined);
  }
  equal(checkPrice(Number.NaN, endpointClose(page, id)), undefined);
  equal(checkPrice(100, endpointClose(page, { ...id, at: at + 1 })), undefined);
});

test("the traded USD close is the denominator and the tolerance is inclusive", () => {
  const reference = endpointClose(page, id);
  deepEqual(checkPrice(99, reference), {
    delta: -1,
    percent: -1,
    flagged: false,
  });
  deepEqual(checkPrice(101, reference), {
    delta: 1,
    percent: 1,
    flagged: false,
  });
  equal(checkPrice(101.001, reference)?.flagged, true);
  equal(checkPrice(98.999, reference)?.flagged, true);
});

test("Solana links use real slots and preserve the sample minute index independently", () => {
  const window = { start: at, end: at + 10 * minute };
  const samples = Array.from({ length: 5 }, (_, slot) => ({
    slot: slot * 2,
    chainSlot: 450_000_000 + 300 * slot,
    updatedSlot: 449_999_999 + 300 * slot,
    price: 0.5,
    liquidity: 2,
  }));
  const snapshot: ReplaySnapshot = {
    ...window,
    version: 1,
    samples,
    rows: [],
    requested: 5,
    status: "complete",
    estimatedPriceMinutes: 0,
    hourlyFeeMinutes: 0,
    market: { dex: "orca_whirlpool", baseDecimals: 6, quoteDecimals: 6 },
  };
  const ledger = sampleLedger(snapshot, window);
  equal(ledger.length, 3);
  equal(ledger[1].time, at + 4 * minute);
  equal(ledger[1].chainSlot, samples[2].chainSlot);
  equal(ledger[2].updatedSlot, samples[4].updatedSlot);
  deepEqual(sampleLedger(undefined, window), []);
  deepEqual(sampleLedger(snapshot, { ...window, start: at - minute }), []);
  const partial = sampleLedger(
    {
      ...snapshot,
      samples: [
        { ...samples[0], chainSlot: undefined },
        { ...samples[1], slot: 11 },
        { ...samples[2], updatedSlot: samples[2].chainSlot + 1 },
      ],
    },
    window
  );
  equal(partial.length, 1);
  ok(partial[0].chainSlot > 0);
  equal(partial[0].updatedSlot, undefined);
});
