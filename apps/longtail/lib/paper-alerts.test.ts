import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import type { Token } from "@fabriq/longtail-contracts";
import { type PaperRecord, paperView } from "./paper";
import { watchRanges } from "./paper-alerts";

function mark(markedAt: number, inRange: boolean, id = "a") {
  return {
    id,
    markedAt,
    inRange,
    status: "live" as const,
    closedAt: null,
    nativeRange: { low: 1, high: 2 },
  };
}

test("range alerts start silently, reject stale marks and group simultaneous crossings by position", () => {
  const observe = watchRanges();
  deepEqual(observe([mark(1, true), mark(1, false, "b")]), []);
  deepEqual(observe([mark(2, true), mark(2, false, "b")]), []);
  deepEqual(observe([mark(1, false), mark(2, true, "b")]), []);
  const crossed = [mark(3, false), mark(3, true, "b")];
  deepEqual(observe(crossed), crossed);
  deepEqual(observe(crossed), []);
  deepEqual(observe([mark(4, true), mark(4, true, "b")]), [mark(4, true)]);
});

test("delayed prices, syncing, hidden tabs and closed positions reset the baseline", () => {
  for (const skipped of [
    [],
    [{ ...mark(2, false), status: "delayed" as const }],
    [{ ...mark(2, false), status: "syncing" as const }],
    [{ ...mark(2, false), status: "closed" as const, closedAt: 2 }],
    [{ ...mark(2, false), closedAt: 2 }],
    [{ ...mark(2, false), nativeRange: null }],
  ]) {
    const observe = watchRanges();
    deepEqual(observe([mark(1, true)]), []);
    deepEqual(observe([...skipped]), []);
    deepEqual(observe([mark(3, false)]), []);
    deepEqual(observe([mark(4, true)]), [mark(4, true)]);
  }
});

function token(symbol: string): Token {
  return {
    symbol,
    mint: symbol,
    name: symbol,
    price: null,
    logo: null,
    categories: [],
    change24h: null,
    decimals: 6,
  };
}

test("a USD move that stays in the native Orca range does not trigger an alert", () => {
  const entry = { price: 100, quoteUsd: 2, time: 0, tvl: 5000, fees: 100 };
  const position: PaperRecord = {
    id: "orca",
    pool: "pool",
    dex: "orca_whirlpool",
    binStep: 4,
    base: token("A"),
    quote: token("B"),
    capital: 1000,
    entry,
    range: { low: 90, high: 110 },
    version: 0,
    openedAt: 0,
    closedAt: null,
    mark: entry,
    through: 0,
    earned: 0,
    incomplete: false,
  };
  const observe = watchRanges();
  const at = (time: number, price: number, quoteUsd: number) =>
    paperView(
      position,
      {
        state: "ready",
        latest: { ...entry, time, price, quoteUsd },
      },
      time
    );
  const initial = at(0, 100, 2);
  ok(initial.nativeRange);
  const upper = initial.nativeRange.high;
  deepEqual(observe([initial]), []);
  deepEqual(observe([at(1, 200, 4)]), []);
  deepEqual(observe([at(2, upper * 4 - 0.000_001, 4)]), []);
  equal(observe([at(3, upper * 4, 4)])[0]?.inRange, false);
  equal(observe([at(4, initial.nativeRange.low * 4, 4)])[0]?.inRange, true);
});
