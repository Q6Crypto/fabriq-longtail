import { expect, test } from "bun:test";
import type { Pool, Token } from "@fabriq/ranchlab-contracts";
import { createHistoryLoader, InsufficientHistory } from "./simulation-history";

const pool: Pool = {
  address: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
  dex: "orca_whirlpool",
  base: "SOL",
  quote: "USDC",
  tvl: null,
  fees: null,
  volume: null,
  feeBps: null,
  categories: [],
};
const base: Token = {
  mint: pool.base,
  symbol: "SOL",
  name: "Solana",
  decimals: 9,
  logo: null,
  categories: [],
  price: null,
  change24h: null,
};
const quote: Token = { ...base, mint: pool.quote, decimals: 6 };
const end = Date.UTC(2026, 11, 13, 18) / 1000;
const cut = end - 72 * 3600;
const fee = { at: end - 60, volume: 250, fees: 0.75 };
const mark = {
  at: end - 60,
  lastPrice: [0.05, 0.049, 1000],
  lo: 0.04,
  hi: 0.07,
  volume: 250,
  trades: 5,
  reserves: [1, 30, 2000, 1500, 1960],
};
const seed = { ...mark, at: end - 120, lastPrice: [0.06, 0.06, 1000] };
const proxy = {
  ...mark,
  lastPrice: [null, null, null],
  hi: null,
  lo: null,
  volume: 0,
  trades: 0,
};

type Fixture = {
  marks?: (typeof mark | typeof proxy)[];
  fees?: (typeof fee)[];
  decimals?: [number, number];
  inverted?: boolean;
  skipSlot?: number;
};

function fixture({
  marks = [seed, mark],
  fees = [fee],
  inverted = false,
  decimals,
  skipSlot,
}: Fixture = {}) {
  const requests: { sql: string; pool: string }[] = [];
  const load = createHistoryLoader(
    <T>(sql: string, params: Record<string, string> = {}) => {
      requests.push({ sql, pool: params.pool });
      if (sql.includes("FROM ranchlab_slots")) {
        const slots: { at: number; lastSlot: number }[] = [];
        for (
          let at = Number(params.anchor) + 60;
          at <= Number(params.end);
          at += 60
        ) {
          if (at !== skipSlot) {
            slots.push({ at, lastSlot: 400_000_000 + (at - end) * 4 });
          }
        }
        return Promise.resolve(slots as T[]);
      }
      if (sql.includes("FROM ranchlab_candles")) {
        return Promise.resolve(
          marks.filter((row) => row.at < Number(params.end)) as T[]
        );
      }
      if (sql.includes("FROM ranchlab_fees_1m")) {
        return Promise.resolve(fees as T[]);
      }
      if (sql.includes("FROM ranchlab_pools")) {
        return Promise.resolve([
          {
            inverted,
            baseDecimals: decimals?.[0],
            quoteDecimals: decimals?.[1],
          },
        ] as T[]);
      }
      throw new Error("Unexpected database read");
    },
    () => end * 1000 + 59_999
  );
  return {
    requests,
    read: (minutes = 1, endMs?: number, feesAsOfMs?: number) =>
      load(pool, base, quote, { minutes, endMs, feesAsOfMs }),
  };
}

test("a completed minute uses the prior close as entry and only this minute's LP fees", async () => {
  const { read, requests } = fixture();
  const data = await read();
  expect(requests).toHaveLength(4);
  for (const request of requests) {
    expect(request.pool).toBe(pool.address);
    expect(request.sql).not.toContain(pool.address);
  }
  expect(data.start).toBe((end - 60) * 1000);
  expect(data.end).toBe(end * 1000);
  expect(data.feeResolutionMinutes).toBe(1);
  expect(data.estimatedPriceMinutes).toBe(0);
  expect(data.points).toHaveLength(2);
  expect(data.points[0]).toMatchObject({
    price: 60,
    low: 60,
    high: 60,
    volume: 0,
    fees: 0,
  });
  expect(data.points[1]).toMatchObject({
    price: 50,
    quoteUsd: 0.98,
    low: 40,
    high: 70,
    tvl: 3460,
    volume: 250,
    fees: 0.75,
  });
});

test("an extreme quote imbalance removes prior TVL fallback in either mint order", async () => {
  for (const inverted of [true, false]) {
    const reserves = [1, 30, 2000, ...(inverted ? [9, 991] : [991, 9])];
    const data = await fixture({
      marks: [seed, { ...mark, reserves }],
      inverted,
    }).read();
    expect(data.points[0].tvl).toBe(3460);
    expect(data.points[1].tvl).toBeNull();
    expect(data.points[1].fees).toBe(0.75);
  }
});

test("a delayed comparison uses the selected replay's exact entry and close", async () => {
  const close = end - 3600;
  const { read } = fixture({
    marks: [
      { ...seed, at: close - 120 },
      { ...mark, at: close - 60 },
    ],
    fees: [{ ...fee, at: close - 60 }],
  });
  const data = await read(1, close * 1000);
  expect(data.start).toBe((close - 60) * 1000);
  expect(data.end).toBe(close * 1000);
  expect(data.points.map((p) => p.time)).toEqual([data.start, data.end]);
  expect(data.points[1].fees).toBe(fee.fees);
});

test("an invalid closing boundary cannot silently shift the replay", async () => {
  const { requests, read } = fixture();
  for (const endMs of [
    0,
    60_000,
    Number.NaN,
    end * 1000 - 1,
    (end + 60) * 1000,
  ]) {
    await expect(read(1, endMs)).rejects.toThrow(InsufficientHistory);
  }
  expect(requests).toHaveLength(0);
});

test("indexed token decimals take precedence over stale token metadata", async () => {
  const data = await fixture({ decimals: [8, 6] }).read();
  expect(data.baseDecimals).toBe(8);
  expect(data.quoteDecimals).toBe(6);
  expect(data.points[1].price).toBe(5);
});

test("reversed pools invert extrema and recover the real quote currency independently", async () => {
  const { read } = fixture({
    inverted: true,
    marks: [seed, { ...mark, lastPrice: [20, 3, 0.05], lo: 10, hi: 25 }],
  });
  const { points, inverted } = await read();
  expect(inverted).toBe(true);
  expect(points[1]).toMatchObject({
    price: 50,
    low: 40,
    high: 100,
    quoteUsd: 1,
  });
});

test("sparse minutes carry only prior observations and still have independent chain slots", async () => {
  const { read } = fixture({ marks: [{ ...seed, at: end - 3600 }, mark] });
  const { points } = await read(10);
  expect(points).toHaveLength(11);
  expect(new Set(points.map((point) => point.slot)).size).toBe(11);
  expect(points[9]).toMatchObject({
    price: 60,
    low: 60,
    high: 60,
    fees: 0,
    volume: 0,
  });
  expect(points[10].price).toBe(50);
});

test("older hourly LP fees use minute volume and keep pre-entry trades out of the total", async () => {
  const a = { ...seed, at: cut - 3660 };
  const b = { ...mark, at: cut - 3600, volume: 750 };
  const c = { ...mark, at: cut - 1800, volume: 250 };
  const { read } = fixture({
    marks: [a, b, c],
    fees: [{ at: cut - 3600, volume: 1000, fees: 3 }],
  });
  const data = await read(72 * 60 + 30);
  expect(data.hourlyFeeMinutes).toBe(30);
  expect(data.feeResolutionMinutes).toBe(60);
  expect(data.points[1]).toMatchObject({ fees: 0.75, volume: 250 });
  expect(data.points.reduce((sum, p) => sum + p.fees, 0)).toBe(0.75);
});

test("an entire paper page before minute retention uses hourly LP fees through its last minute", async () => {
  const close = end - 7 * 86_400;
  const { read } = fixture({
    marks: [
      { ...seed, at: close - 3660 },
      { ...mark, at: close - 3600, volume: 750 },
      { ...mark, at: close - 60, volume: 250 },
    ],
    fees: [{ at: close - 3600, volume: 1000, fees: 3 }],
  });
  const data = await read(30, close * 1000, end * 1000);
  expect(data.hourlyFeeMinutes).toBe(30);
  expect(data.points.at(-1)).toMatchObject({ fees: 0.75, volume: 250 });
  expect(data.points.reduce((sum, point) => sum + point.fees, 0)).toBe(0.75);
});

test("a historical close within the hour excludes post-close volume, fees and prices", async () => {
  const hour = end - 7 * 86_400;
  const close = hour + 1800;
  const { read } = fixture({
    marks: [
      { ...seed, at: hour - 60 },
      { ...mark, at: hour, volume: 200 },
      { ...mark, at: close - 60, volume: 250 },
      { ...mark, at: close, volume: 550, lastPrice: [0.15, 0.15, 1000] },
    ],
    fees: [{ at: hour, volume: 1000, fees: 4 }],
  });
  const data = await read(10, close * 1000);
  expect(data.hourlyFeeMinutes).toBe(10);
  expect(data.points).toHaveLength(11);
  expect(data.points.at(-1)).toMatchObject({
    time: close * 1000,
    price: 50,
    fees: 1,
    volume: 250,
  });
  expect(data.points.reduce((sum, p) => sum + p.fees, 0)).toBe(1);
});

test("thirty days can use historical reserve valuations and preserve full hourly totals", async () => {
  const start = end - 30 * 86_400;
  const { read } = fixture({
    marks: [
      { ...proxy, at: start - 60 },
      { ...proxy, at: start },
      { ...proxy, at: start + 600 },
    ],
    fees: [{ at: start, volume: 300, fees: 3 }],
  });
  const data = await read(43_200);
  expect(data.points).toHaveLength(43_201);
  expect(data.estimatedPriceMinutes).toBe(2);
  expect(data.carriedMinutes).toBe(43_198);
  expect(data.points[0].price).toBeCloseTo(50 / 0.98);
  expect(data.points[0].quoteUsd).toBeCloseTo(0.98);
  expect(data.points[1].fees).toBe(1.5);
  expect(data.points[11].fees).toBe(1.5);
  expect(data.points.reduce((sum, p) => sum + p.fees, 0)).toBe(3);
});

test("hourly boundaries retain the last source and age without looking ahead", async () => {
  const close = end - 18 * 3600;
  const start = close - 30 * 86_400;
  const { read } = fixture({
    marks: [
      { ...seed, at: start - 180 },
      { ...proxy, at: start + 58 * 60 },
      { ...seed, at: start + 60 * 60, trades: 0 },
      { ...proxy, at: close - 60 },
    ],
    fees: [],
  });
  const history = await read(43_200, close * 1000, end * 1000);
  expect(history.hourlyQuotes).toHaveLength(721);
  expect(history.hourlyQuotes?.slice(0, 4)).toEqual([
    { source: "pool", ageMinutes: 2 },
    { source: "reserves", ageMinutes: 1 },
    { source: "pool", ageMinutes: 59 },
    { source: "pool", ageMinutes: 119 },
  ]);
  expect(history.hourlyQuotes?.at(-1)).toEqual({
    source: "reserves",
    ageMinutes: 0,
  });
  expect(history.estimatedPriceMinutes).toBe(2);
  expect(history.carriedMinutes).toBe(43_197);
});

test("missing opening marks, chain slots and swap fees cannot be backfilled from the future", async () => {
  await expect(fixture({ marks: [mark] }).read()).rejects.toThrow(
    InsufficientHistory
  );
  await expect(fixture({ skipSlot: end }).read()).rejects.toThrow(
    InsufficientHistory
  );
  await expect(fixture({ fees: [] }).read()).rejects.toThrow(
    InsufficientHistory
  );
});

test("invalid durations stop before issuing database reads", async () => {
  const { requests, read } = fixture();
  for (const minutes of [0, -1, 0.5, 43_201, Number.NaN]) {
    await expect(read(minutes)).rejects.toThrow(InsufficientHistory);
  }
  expect(requests).toHaveLength(0);
});
