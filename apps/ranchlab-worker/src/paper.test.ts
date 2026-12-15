import { expect, mock, test } from "bun:test";
import type { Discovery, PaperHistory } from "@fabriq/ranchlab-contracts";
import { createPaperFeed } from "./paper";
import {
  InsufficientHistory,
  type loadSimulationHistory,
} from "./simulation-history";
import { createTrackedPools } from "./tracked-pools";

const end = Date.UTC(2026, 11, 13, 18, 13);
const minute = 60_000;
const day = 1440 * minute;
const now = () => end + 12_000;
const pool = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const query = (from = end - minute) =>
  new URLSearchParams({ pool, from: String(from) });
const snapshot: Discovery = {
  asOf: end,
  source: "test",
  warnings: [],
  categories: [],
  tokens: ["SOL", "USDC"].map((mint) => ({
    mint,
    symbol: mint,
    name: mint,
    price: null,
    decimals: 6,
    categories: [],
    logo: null,
    change24h: null,
  })),
  pools: [
    {
      address: pool,
      base: "SOL",
      quote: "USDC",
      basePrice: 109,
      quotePrice: 0.99,
      observedAt: end - 4000,
      dex: "orca_whirlpool",
      tvl: 100_000,
      fees: 123,
      feeBps: 25,
      volume: 123_000,
      categories: [],
    },
  ],
};
const latest = {
  price: 109,
  quoteUsd: 0.99,
  time: end - 4000,
  fees: 123,
  tvl: 100_000,
};

const indexed: typeof loadSimulationHistory = (
  _pool,
  _base,
  _quote,
  { minutes, endMs: close = end }
) => {
  const start = close - minutes * minute;
  return Promise.resolve({
    start,
    end: close,
    baseDecimals: 9,
    quoteDecimals: 6,
    hourlyFeeMinutes: 0,
    estimatedPriceMinutes: 0,
    feeResolutionMinutes: 1,
    points: Array.from({ length: minutes + 1 }, (_, index) => ({
      time: start + index * minute,
      slot: index + 1,
      price: 100 + index,
      quoteUsd: 0.98,
      low: 95,
      high: 105 + index,
      fees: index,
      volume: 250,
      tvl: index === 1 ? null : 5000,
    })),
  });
};

test("paper history carries only verified depth available at the start of each minute", async () => {
  const serve = createPaperFeed(indexed, now, (_p, _b, _q, { slots }) => {
    expect(slots).toEqual([1, 2, 3]);
    return Promise.resolve({
      requested: 3,
      reads: 2,
      status: "partial",
      samples: [1, 3].map((slot) => ({
        slot,
        updatedSlot: slot,
        price: 100,
        liquidity: slot === 3 ? 0 : 12,
      })),
    });
  });
  const { rows } = (await (
    await serve(query(end - 3 * minute), snapshot)
  ).json()) as PaperHistory;
  expect(rows.map((row) => row[7])).toEqual([12, 12, 0]);
});

test("settled paper minutes exclude the seed, start at from and never return positions", async () => {
  const load = mock(indexed);
  const serve = createPaperFeed(load, now);
  const start = end - 2 * minute;
  const response = await serve(query(start), snapshot);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    start,
    end,
    latest,
    rows: [
      [start, 101, 0.98, 95, 106, 1, null],
      [start + minute, 102, 0.98, 95, 107, 2, 5000],
    ],
  });
  expect(load.mock.calls[0][3]).toEqual({
    minutes: 2,
    endMs: end,
    feesAsOfMs: end,
  });
});

test("a fresh position or a settling index still receives the latest pool marks without reads", async () => {
  const load = mock(indexed);
  const serve = createPaperFeed(load, () => now() - 1);
  for (const start of [end - minute, end]) {
    const response = await serve(query(start), snapshot);
    expect(await response.json()).toEqual({
      start,
      end: start,
      rows: [],
      latest,
    });
  }
  const unsafe = {
    ...snapshot,
    pools: [{ ...snapshot.pools[0], basePrice: null }],
  };
  const response = await serve(query(end), unsafe);
  expect(await response.json()).toEqual({ start: end, end, rows: [] });
  expect(load).not.toHaveBeenCalled();
});

test("old pages finish at a full UTC hour and the next page starts exactly at end", async () => {
  const load = mock(indexed);
  const serve = createPaperFeed(load, now);
  const start = end - 37 * day;
  const boundary = end - 7 * day - 13 * minute;
  const first = await serve(query(start), snapshot);
  const page = (await first.json()) as PaperHistory;
  expect(page.start).toBe(start);
  expect(page.end).toBe(boundary);
  expect(page.rows.at(-1)?.[0]).toBe(boundary - minute);
  expect(load.mock.calls[0][3]).toEqual({
    minutes: 43_200 - 13,
    endMs: boundary,
    feesAsOfMs: end,
  });
  const next = await serve(query(page.end), snapshot);
  const tail = (await next.json()) as PaperHistory;
  expect(tail.rows[0][0]).toBe(boundary);
  expect(tail.end).toBe(end);
});

test("a page is shared in flight and cached with fresh Discovery prices, while concurrency stays bounded", async () => {
  const load = mock(indexed);
  const serve = createPaperFeed(load, now);
  const replies = await Promise.all(
    [1, 1, 2, 3, 4].map((ago) => serve(query(end - ago * minute), snapshot))
  );
  expect(replies.map((r) => r.status)).toEqual([200, 200, 200, 200, 429]);
  const fresh = { ...snapshot.pools[0], observedAt: end, basePrice: 110 };
  const response = await serve(query(), { ...snapshot, pools: [fresh] });
  expect(await response.json()).toMatchObject({
    latest: { price: 110, time: end },
  });
  expect(load).toHaveBeenCalledTimes(3);
});

test("bad requests and data gaps never advance a cursor or poison a retry", async () => {
  const load = mock(indexed)
    .mockRejectedValueOnce(new InsufficientHistory("gap"))
    .mockRejectedValueOnce(new Error("internal details"));
  const serve = createPaperFeed(
    load,
    now,
    undefined,
    createTrackedPools(() => Promise.resolve(undefined)).resolve
  );
  expect((await serve(query(end + minute), snapshot)).status).toBe(400);
  expect((await serve(query(), null)).status).toBe(503);
  expect((await serve(query(), { ...snapshot, pools: [] })).status).toBe(404);
  expect(load).not.toHaveBeenCalled();
  expect((await serve(query(), snapshot)).status).toBe(422);
  const retry = await serve(query(), snapshot);
  expect(retry.status).toBe(503);
  expect(await retry.text()).not.toContain("internal details");
  expect((await serve(query(), snapshot)).status).toBe(200);
  expect(load).toHaveBeenCalledTimes(3);
});

test("paper settlement continues after removal from Discovery and on a cold reload", async () => {
  let clock = now();
  const unlisted = { ...snapshot, pools: [], tokens: [] };
  const pair = {
    market: { ...snapshot.pools[0], basePrice: 95, observedAt: end + 60_000 },
    base: snapshot.tokens[0],
    quote: snapshot.tokens[1],
  };
  const lookup = mock(() => Promise.resolve(pair));
  const load = mock(indexed);
  const book = () =>
    createPaperFeed(
      load,
      () => clock,
      undefined,
      createTrackedPools(lookup, () => clock).resolve
    );
  const serve = book();
  expect((await serve(query(), snapshot)).status).toBe(200);
  expect(lookup).not.toHaveBeenCalled();
  clock += minute;
  for (const read of [serve, book()]) {
    const response = await read(query(end), unlisted);
    expect(response.status).toBe(200);
    const page: PaperHistory = await response.json();
    expect(page.latest?.price).toBe(95);
    expect(page.end).toBe(end + minute);
    expect(page.rows).toEqual([[end, 101, 0.98, 95, 106, 1, null]]);
  }
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(unlisted.pools).toHaveLength(0);
});
