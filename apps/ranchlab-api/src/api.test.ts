import { expect, test } from "bun:test";
import { chartIntervals, paperQuery } from "@fabriq/ranchlab-contracts";
import {
  changesFor,
  index,
  latestMarks,
  poolBatches,
  poolChanges,
  subscription,
} from "./feed";
import {
  allowedOrigin,
  chartBefore,
  chartInterval,
  chartPool,
  clientAddress,
  indexedPool,
  limiter,
  publicRoute,
} from "./routes";

const sol = "So11111111111111111111111111111111111111112";
test("Empty subscriptions still identify the mint whose pools disappeared", () => {
  const data = index({
    asOf: 12,
    source: "test",
    pools: [],
    tokens: [],
    warnings: [],
    categories: [],
  });
  expect(data.update(new Set([sol]))).toEqual({
    type: "prices",
    asOf: 12,
    mints: [sol],
    tokens: [],
    pools: [],
  });
});

test("subscriptions validate mints, deduplicate, and accept an empty page", () => {
  expect(subscription([sol, sol])).toEqual(new Set([sol]));
  expect(subscription([])).toEqual(new Set<string>());
  for (const invalid of [
    null,
    sol,
    {},
    ["not a mint"],
    [3],
    new Array(61).fill(sol),
  ]) {
    expect(subscription(invalid)).toBeNull();
  }
});

test("each connection gets the latest mark once, including late joiners", () => {
  const recent = { pool: "new", time: 5000, price: 123, slot: 42 };
  const marks = latestMarks(
    [
      recent,
      { ...recent, pool: "old", slot: 39 },
      { ...recent, pool: "other" },
    ],
    new Map([
      ["new", sol],
      ["old", sol],
    ])
  );
  const mints = new Set([sol]);
  const cursor = new Map<string, number>();
  expect(changesFor(mints, cursor, marks)).toEqual([recent]);
  expect(changesFor(mints, cursor, marks)).toEqual([]);
  expect(changesFor(mints, new Map(), marks)).toEqual([recent]);
  expect(changesFor(new Set(), new Map(), marks)).toEqual([]);
});

test("Chart ticks preserve all slots for the requested pool and deduplicate each connection", () => {
  const first = {
    pool: "orca",
    slot: 42,
    time: 1000,
    price: 122,
    open: 121,
    high: 123,
    low: 120,
    volume: 15,
  };
  const next = { ...first, slot: 43, price: 125, high: 126 };
  const other = { ...first, pool: "raydium", slot: 44, price: 124 };
  const ticks = [next, other, first, first];
  const chart = { pool: "orca", slot: 0 };
  const batches = poolBatches(ticks);
  const marks = latestMarks(
    ticks,
    new Map([
      [first.pool, sol],
      [other.pool, sol],
    ])
  );
  expect(marks.get(sol)).toEqual(other);
  expect(poolChanges(chart, batches)).toEqual([first, next]);
  expect(poolChanges(chart, batches)).toEqual([]);
  expect(poolChanges({ pool: "orca", slot: 0 }, batches)).toEqual([
    first,
    next,
  ]);
  const last = { ...first, slot: 45, time: 2000 };
  expect(poolChanges(chart, poolBatches([last, next]))).toEqual([last]);
  expect(poolChanges({ pool: "unknown", slot: 0 }, batches)).toEqual([]);
});

test("Pool and chart parameters validate the exact market, format and interval", () => {
  const address = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
  const catalog = new Map([[address, sol]]);
  const params = new URLSearchParams({ pool: address });
  expect(chartPool(params, catalog)).toEqual({ pool: address });
  expect(chartPool(params, undefined).status).toBe(503);
  expect(chartPool(new URLSearchParams({ pool: sol }), catalog).status).toBe(
    404
  );
  // A pool missing from the public list can still be verified by the worker.
  expect(indexedPool(new URLSearchParams({ pool: sol }))).toEqual({
    pool: sol,
  });
  for (const query of [
    "",
    "pool=",
    "pool=invalid",
    `pool=${address}&pool=${address}`,
  ]) {
    expect(chartPool(new URLSearchParams(query), catalog).status).toBe(400);
    expect(indexedPool(new URLSearchParams(query)).status).toBe(400);
  }
  for (const interval of chartIntervals) {
    expect(chartInterval(new URLSearchParams({ interval }))).toBe(interval);
  }
  for (const query of [
    "",
    "interval=10m",
    "interval=1h&interval=1h",
    "interval=hour",
  ]) {
    expect(chartInterval(new URLSearchParams(query))).toBeUndefined();
  }
});

test("Discovery, charts, the live feed and health only accept reads and preflights", () => {
  for (const path of [
    "/v1/discovery",
    "/v1/candles",
    "/v1/live",
    "/health",
    "/v1/orca-position",
    "/v1/top-pools",
  ]) {
    expect(publicRoute(path, "GET")).toBe(path);
    expect(publicRoute(path, "OPTIONS")).toBe(path);
    expect(publicRoute(path, "POST")).toBeNull();
    expect(publicRoute(path, "PUT")).toBeNull();
  }
});

test("candle pagination accepts a single matching millisecond boundary", () => {
  const day = Date.UTC(2025, 2, 1);
  expect(chartBefore(new URLSearchParams(), "1d")).toBeUndefined();
  for (const interval of chartIntervals) {
    expect(
      chartBefore(new URLSearchParams({ before: String(day) }), interval)
    ).toBe(day);
  }
  for (const value of [
    "",
    "0",
    "-1",
    String(day / 1000),
    String(day + 1),
    String(day + 60_000),
    "1.74e12",
    "Infinity",
    "NaN",
    String(Date.UTC(2100, 0, 1)),
    `${day}&before=${day}`,
  ]) {
    expect(
      chartBefore(new URLSearchParams(`before=${value}`), "5m")
    ).toBeNull();
  }
});

test("paper history accepts only a pool and one aligned UTC minute, without position inputs", () => {
  const path = "/v1/paper";
  expect(publicRoute(path, "GET")).toBe(path);
  expect(publicRoute(path, "OPTIONS")).toBe(path);
  expect(publicRoute(path, "POST")).toBeNull();
  const from = Date.UTC(2026, 11, 1);
  const params = new URLSearchParams({ pool: sol, from: String(from) });
  expect(paperQuery(params, from)).toEqual({ pool: sol, from });
  expect(paperQuery(params, from - 1)).toBeNull();
  for (const value of [
    "",
    "0",
    "1e12",
    String(from - 1),
    String(from / 1000),
  ]) {
    const copy = new URLSearchParams(params);
    copy.set("from", value);
    expect(paperQuery(copy, from)).toBeNull();
  }
  for (const key of ["pool", "from", "capital", "high", "low", "end"]) {
    const copy = new URLSearchParams(params);
    copy.append(key, String(from));
    expect(paperQuery(copy, from)).toBeNull();
  }
  params.set("pool", "invalid");
  expect(paperQuery(params, from)).toBeNull();
});

test("worker and retired routes are unavailable even for preflight", () => {
  for (const path of [
    "/snapshot",
    "/ticks",
    "/track",
    "/candles",
    "/paper",
    "/v1/reports",
    "/v1/peers",
    "/v1/reconstruction",
    "/v1/edge",
    "/v1/wallet-replay",
    "/v1/benchmarks",
    "/v1/depth",
    "/v1/history",
    "/v1/runs",
    "/v1/reviews",
  ]) {
    for (const method of ["GET", "POST", "OPTIONS"]) {
      expect(publicRoute(path, method)).toBeNull();
    }
  }
});

test("development rejects external hosts and untrusted browser origins", () => {
  const origins = new Set(["http://localhost:3036"]);
  const local = "http://localhost:3037/v1/discovery";
  expect(allowedOrigin(new Request(local), origins, false)).toBeTrue();
  expect(
    allowedOrigin(new Request("https://example.org"), origins, false)
  ).toBeFalse();
  const headers = { origin: "https://example.org" };
  expect(
    allowedOrigin(new Request(local, { headers }), origins, false)
  ).toBeFalse();
});

test("only a trusted ingress can supply the final IP for request limits", () => {
  const headers = new Headers({ "x-forwarded-for": "192.0.2.9, 192.0.2.8" });
  const proxy = "198.51.100.1";
  expect(clientAddress(proxy, headers, false)).toBe(proxy);
  const ip = clientAddress(proxy, headers, true);
  expect(ip).toBe("192.0.2.8");
  headers.set("x-forwarded-for", "bad value");
  expect(clientAddress(proxy, headers, true)).toBe(proxy);
  const limits = limiter();
  for (let n = 0; n < 180; n += 1) {
    expect(limits.allow(ip, 0)).toBeTrue();
  }
  expect(limits.allow(ip, 100)).toBeFalse();
  expect(limits.allow("192.0.2.9", 100)).toBeTrue();
  expect(limits.allow(ip, 60_000)).toBeTrue();
});
