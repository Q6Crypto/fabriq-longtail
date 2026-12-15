import { expect, mock, test } from "bun:test";
import type { Discovery } from "@fabriq/ranchlab-contracts";
import { loadIndexedPool } from "./discovery";
import { createTrackedPools } from "./tracked-pools";

const address = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const base = "So11111111111111111111111111111111111111112";
const quote = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const empty: Discovery = {
  asOf: 1,
  source: "fixture",
  tokens: [],
  pools: [],
  warnings: [],
  categories: [],
};
const market = {
  address,
  base,
  quote,
  dex: 5,
  observed: 1234,
  basePrice: 58,
  quotePrice: 1,
  eligible: false,
  category: null,
  sparkline: [],
  created: null,
  change24h: 0,
  volume: 300,
  fees: 1,
  tvl: 5000,
  feePct: 0.04,
  binStep: 4,
};

test("address lookup uses the exact indexed pair without requiring a trend rank", async () => {
  const found = await loadIndexedPool(
    address,
    <T>(sql: string, params?: Record<string, string>) => {
      if (params?.pool) {
        expect(params).toEqual({ pool: address });
        expect(sql).toContain("pool_id={pool:String}");
        expect(sql).not.toContain("WHERE eligible");
        return Promise.resolve([market] as T[]);
      }
      expect(params).toEqual({ base, quote });
      return Promise.resolve([
        { mint: quote, decimals: 6 },
        { mint: base, decimals: 9 },
      ] as T[]);
    }
  );
  expect(found?.market).toMatchObject({
    address,
    base,
    quote,
    observedAt: 1_234_000,
    eligible: false,
    dex: "orca_whirlpool",
  });
  expect(found?.base.decimals).toBe(9);
  expect(found?.quote.price).toBe(1);
});

test("only validated pools are tracked, lookups share work and recover after an outage", async () => {
  const load = mock(() => Promise.resolve(undefined)).mockRejectedValueOnce(
    new Error("busy")
  );
  let clock = 0;
  const registry = createTrackedPools(load, () => clock);
  expect(await registry.resolve(empty, "invalid")).toBeUndefined();
  expect(load).not.toHaveBeenCalled();
  await expect(registry.resolve(empty, address)).rejects.toThrow("busy");
  await Promise.all([
    registry.resolve(empty, address),
    registry.resolve(empty, address),
  ]);
  expect(await registry.resolve(empty, address)).toBeUndefined();
  expect(load).toHaveBeenCalledTimes(2);
  expect(registry.watched(address)).toBeUndefined();
  clock += 60_000;
  await registry.resolve(empty, address);
  expect(load).toHaveBeenCalledTimes(3);
});

test("short refreshes keep the live subscription but a dormant watch expires", async () => {
  let clock = 0;
  const listed: Discovery = {
    ...empty,
    pools: [{ ...market, dex: "orca_whirlpool", feeBps: 4, categories: [] }],
    tokens: [base, quote].map((mint) => ({
      mint,
      symbol: mint,
      name: mint,
      logo: null,
      price: null,
      change24h: null,
      decimals: 6,
      categories: [],
    })),
  };
  const registry = createTrackedPools(
    () => Promise.resolve(undefined),
    () => clock
  );
  await registry.resolve(listed, address);
  clock += 60_000;
  expect(registry.watched(address)?.market.base).toBe(base);
  clock += 180_000;
  expect(registry.watched(address)).toBeUndefined();
});
