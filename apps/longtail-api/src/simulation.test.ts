import { expect, test } from "bun:test";
import {
  replayDelayMs,
  simulationInput,
  simulationQuery,
} from "@fabriq/longtail-contracts";
import {
  chartPool,
  comparisonQuery,
  limiter,
  publicRoute,
  topPoolsQuery,
} from "./routes";

const pool = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const path = "/v1/simulation";
const params = () =>
  new URLSearchParams({ pool, minutes: "60", capital: "1000" });

test("simulations use the public read route and one known pool", () => {
  expect(publicRoute(path, "GET")).toBe(path);
  expect(publicRoute(path, "OPTIONS")).toBe(path);
  expect(publicRoute(path, "POST")).toBeNull();
  expect(publicRoute("/simulation", "GET")).toBeNull();
  const catalog = new Map([[pool, "SOL"]]);
  const search = params();
  expect(chartPool(search, catalog)).toEqual({ pool });
  expect(chartPool(search, new Map()).status).toBe(404);
  search.append("pool", pool);
  expect(chartPool(search, catalog).status).toBe(400);
});

test("top pools accepts only known addresses, forwards an optional replay and strips other inputs", () => {
  const endpoint = "/v1/top-pools";
  expect(publicRoute(endpoint, "GET")).toBe(endpoint);
  expect(publicRoute(endpoint, "OPTIONS")).toBe(endpoint);
  expect(publicRoute(endpoint, "POST")).toBeNull();
  const catalog = new Map([[pool, "SOL"]]);
  const input = params();
  expect(topPoolsQuery(input, catalog)).toEqual({
    query: new URLSearchParams({ pool }),
  });
  expect(topPoolsQuery(input, new Map())).toMatchObject({ status: 404 });
  const run = crypto.randomUUID();
  input.set("run", run);
  expect(topPoolsQuery(input, catalog)).toEqual({
    query: new URLSearchParams({ run, pool }),
  });
  input.append("run", run);
  expect(topPoolsQuery(input, catalog)).toMatchObject({ status: 400 });
});

test("ranked peers can only request a specific comparison and pool", () => {
  const endpoint = "/v1/comparison";
  expect(publicRoute(endpoint, "GET")).toBe(endpoint);
  expect(publicRoute(endpoint, "OPTIONS")).toBe(endpoint);
  expect(publicRoute(endpoint, "POST")).toBeNull();
  const run = crypto.randomUUID();
  const input = new URLSearchParams({ run, pool, minutes: "43200", end: "1" });
  expect(comparisonQuery(input)?.toString()).toBe(
    new URLSearchParams({ run, pool }).toString()
  );
  for (const key of ["run", "pool"]) {
    const copy = new URLSearchParams(input);
    copy.append(key, "duplicate");
    expect(comparisonQuery(copy)).toBeNull();
    copy.set(key, "bogus");
    expect(comparisonQuery(copy)).toBeNull();
    copy.delete(key);
    expect(comparisonQuery(copy)).toBeNull();
  }
});

test("simulation requests omit deductions even when replaying legacy URLs", () => {
  const input = { pool, minutes: 60, capital: 500, range: null };
  const query = new URLSearchParams(
    simulationQuery({ ...input, costUsd: 0.05 })
  );
  expect(query.has("costUsd")).toBe(false);
  query.set("costUsd", "0.05");
  expect(simulationInput(query)).toEqual(input);
});

test("a 1 minute full range and 30 day price range both round-trip", () => {
  for (const input of [
    { pool, minutes: 1, capital: 0.01, range: null },
    {
      pool,
      minutes: 43_200,
      capital: 100_000_000,
      range: { low: 1e-15, high: 1.4e-15 },
    },
  ]) {
    const encoded = simulationQuery(input);
    expect(simulationInput(new URLSearchParams(encoded))).toEqual(input);
  }
});

test("a historical close survives API forwarding, independently of the duration cap", () => {
  const end = Date.UTC(2026, 5, 4, 10, 37);
  const now = end + 61 * 86_400_000;
  const input = { pool, minutes: 43_200, capital: 1000, range: null, end };
  const search = new URLSearchParams(
    simulationQuery(input, { replay: true, compare: true })
  );
  expect(simulationInput(search, now)).toEqual(input);
  expect(simulationInput(search, end + replayDelayMs)).toEqual(input);
  expect(simulationInput(search, end + replayDelayMs - 1)).toBeNull();
  search.delete("end");
  expect(simulationInput(search, now)).not.toHaveProperty("end");
});

test("duplicate, malformed, future and unaligned closes never fall back to live", () => {
  const end = Date.UTC(2026, 5, 4, 10, 37);
  const now = end + replayDelayMs;
  const search = params();
  for (const value of [
    "",
    "-60000",
    "0",
    "3600000",
    "NaN",
    String(end + 1),
    String(end + 60_000),
    String(end / 1000),
    `${end}.0`,
    `${end}e0`,
    `0${end}`,
  ]) {
    search.set("end", value);
    expect(simulationInput(search, now)).toBeNull();
  }
  search.set("end", String(end));
  search.append("end", String(end));
  expect(simulationInput(search, now)).toBeNull();
});

test("ranged and full positions can opt into a reusable replay snapshot", () => {
  const input = {
    pool,
    capital: 1000,
    minutes: 60,
    range: { low: 1, high: 2 },
  };
  expect(simulationQuery(input)).not.toContain("replay");
  expect(simulationQuery(input, { replay: true })).not.toContain("compare");
  expect(simulationQuery(input, { replay: true, compare: true })).toContain(
    "compare=1"
  );
  expect(simulationQuery(input, { replay: true })).toContain("replay=1");
  const full = new URLSearchParams(
    simulationQuery({ ...input, range: null }, { replay: true })
  );
  expect(full.get("replay")).toBe("1");
  expect(full.has("low")).toBe(false);
  expect(full.has("high")).toBe(false);
  expect(simulationQuery({ ...input, range: null })).not.toContain("replay");
});

test("invalid durations, capital amounts and duplicate fields are rejected", () => {
  for (const value of [
    "0",
    "-1",
    "0.7",
    "1.5",
    "43201",
    "",
    "1m",
    "Infinity",
    "NaN",
    "0x10",
  ]) {
    const search = params();
    search.set("minutes", value);
    expect(simulationInput(search)).toBeNull();
  }
  for (const value of [
    "-1",
    "0",
    "0.001",
    "100000000.1",
    "1e309",
    "0x10",
    "NaN",
    "1,000",
    "",
  ]) {
    const search = params();
    search.set("capital", value);
    expect(simulationInput(search)).toBeNull();
  }
  for (const key of ["minutes", "capital", "low", "high"]) {
    const search = params();
    search.set("low", "1");
    search.set("high", "2");
    search.append(key, "1");
    expect(simulationInput(search)).toBeNull();
  }
});

test("malformed or partial bounds never become a full-range position", () => {
  for (const fields of [
    "low=1",
    "high=2",
    "low=&high=2",
    "low=1&high=1",
    "low=3&high=2",
    "low=-1&high=2",
    "low=0&high=1",
    "low=1&high=1e309",
    "low=NaN&high=3",
    "low=1e-31&high=1",
    "low=1&high=1e31",
  ]) {
    expect(
      simulationInput(new URLSearchParams(`${params()}&${fields}`))
    ).toBeNull();
  }
});

test("simulation budget is isolated per IP, resets after a minute and leaves chart requests available", () => {
  const simulations = limiter(12);
  const general = limiter();
  const ip = "192.0.2.1";
  for (let index = 0; index < 12; index++) {
    expect(simulations.allow(ip, index)).toBeTrue();
  }
  expect(simulations.allow(ip, 59_999)).toBeFalse();
  expect(general.allow(ip, 59_999)).toBeTrue();
  expect(simulations.allow("192.0.2.2", 59_999)).toBeTrue();
  simulations.prune(60_000);
  expect(simulations.allow(ip, 60_000)).toBeTrue();
});
