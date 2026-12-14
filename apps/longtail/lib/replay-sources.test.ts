import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import type { PoolCandles } from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { checkPrice, endpointClose, sampleLedger } from "./replay-sources";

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
