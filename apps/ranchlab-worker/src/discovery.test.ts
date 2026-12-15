import { describe, expect, test } from "bun:test";
import { buildDiscovery, normalizeDiscovery } from "./discovery";

const identity = (mint: string) => ({
  mint,
  name: "A test token",
  symbol: "TEST",
  logo: "https://example.com/logo",
  decimals: 6,
});

const row = {
  address: "pool",
  dex: 2,
  base: "a",
  quote: "b",
  category: "bluechips",
  eligible: true,
  observed: 123,
  created: 23,
  basePrice: 18,
  quotePrice: 0.99,
  change24h: -2.3,
  sparkline: [20, 19, 18],
  volume: 524,
  fees: 3,
  tvl: 3020,
  feePct: 0.25,
  binStep: 8,
};

describe("Fabriq discovery snapshot", () => {
  test("thin quote reserves keep the pool visible without inflating liquidity", () => {
    const catalog = buildDiscovery(
      [],
      [
        { ...row, tvl: 893_813_082, quoteReserve: 167_544 },
        { ...row, address: "edge", tvl: 1000, quoteReserve: 10 },
        { ...row, address: "one-sided", tvl: 2000, quoteReserve: 0 },
      ]
    );
    expect(
      normalizeDiscovery(catalog).pools.map((p) => [p.tvl, p.quoteOnlyUsd])
    ).toEqual([
      [null, 167_544],
      [1000, undefined],
      [null, 0],
    ]);
  });
  test("retains the native orientation for direct and reversed tick pools", () => {
    const discovery = buildDiscovery(
      [identity("a"), identity("b")],
      [
        { ...row, dex: 5, inverted: true },
        { ...row, address: "pool2", dex: 7, inverted: false },
      ]
    );
    expect(discovery.pools.find((p) => p.address === "pool")?.inverted).toBe(
      true
    );
    expect(discovery.pools.find((p) => p.address === "pool2")?.inverted).toBe(
      false
    );
  });
  test("keeps every pool beyond the Trending page limit and omits orphan mints", () => {
    const catalog = Array.from({ length: 520 }, (_, i) =>
      identity(`asset${i}`)
    );
    const pools = catalog.slice(0, 257).map(({ mint }) => ({
      ...row,
      address: `pool-${mint}`,
      base: mint,
      category: "equity",
    }));
    const discovery = buildDiscovery(catalog, pools);
    expect(discovery.tokens).toHaveLength(258);
    expect(discovery.pools).toHaveLength(257);
    expect(discovery.categories).toEqual([
      { id: "equity", label: "Equity", tokenCount: 257 },
    ]);
    expect(
      discovery.tokens.find((token) => token.mint === "asset519")
    ).toBeUndefined();
  });

  test("deduplicates by mint and pool address, keeping the freshest signals", () => {
    const older = { ...row, basePrice: 2, observed: 100, fees: 30 };
    const discovery = buildDiscovery(
      [identity("a"), identity("b"), identity("a")],
      [row, older, { ...older, address: "other-pool", dex: 5 }]
    );
    expect(discovery.asOf).toBe(123_000);
    expect(discovery.tokens).toHaveLength(2);
    expect(discovery.tokens.find(({ mint }) => mint === "a")).toMatchObject({
      categories: ["bluechips"],
      price: 18,
      change24h: -2.3,
      sparkline: [20, 19, 18],
    });
    expect(discovery.tokens.find(({ mint }) => mint === "b")).toMatchObject({
      categories: [],
      price: 0.99,
      change24h: null,
    });
    expect(discovery.pools).toHaveLength(2);
    expect(discovery.categories).toEqual([
      { id: "bluechips", label: "Bluechips", tokenCount: 1 },
    ]);
    expect(discovery.pools[0]).toMatchObject({
      createdAt: 23_000,
      dex: "meteora_dlmm",
      feeBps: 25,
      fees: 3,
      tvl: 3020,
      volume: 524,
    });
    expect(discovery.pools[1].dex).toBe("orca_whirlpool");
  });

  test("keeps future provider categories and distinguishes ineligible pools", () => {
    const discovery = buildDiscovery(
      [identity("a"), identity("old")],
      [
        {
          ...row,
          category: "new-category",
          eligible: false,
          feePct: null,
          fees: null,
        },
      ]
    );
    expect(discovery.categories).toEqual([
      { id: "new-category", label: "new-category", tokenCount: 1 },
    ]);
    expect(discovery.pools[0]).toMatchObject({
      categories: ["new-category"],
      eligible: false,
      fees: null,
      feeBps: null,
    });
    expect(discovery.tokens.map(({ mint }) => mint)).toEqual(["a", "b"]);
    expect(discovery.tokens[1]).toMatchObject({
      categories: [],
      decimals: null,
    });
  });

  test("unavailable metadata cannot silently erase current mints", () => {
    const result = buildDiscovery([], [row]);
    expect(result.warnings).toHaveLength(1);
    expect(result.tokens.map(({ mint }) => mint)).toEqual(["a", "b"]);
    expect(result.tokens[0].categories).toContain("bluechips");
    expect(() => buildDiscovery([], [])).toThrow("no dated pool");
  });

  test("keeps all pools when Degen and RWA tabs are removed", () => {
    const result = buildDiscovery(
      [identity("b")],
      [
        { ...row, category: null },
        { ...row, address: "two", base: "c", category: "rwa", eligible: false },
        { ...row, address: "three", base: "d", category: "Degen" },
      ]
    );
    expect(result.pools).toHaveLength(3);
    expect(result.tokens.map((t) => t.mint)).toEqual(["a", "b", "c", "d"]);
    expect(result.categories).toEqual([]);
    expect(result.pools.every((p) => p.categories.length === 0)).toBe(true);
    expect(result.tokens.every((t) => t.categories.length === 0)).toBe(true);
    expect(result.tokens[1].symbol).toBe("TEST");
  });

  test("old snapshots are normalized without mutating metadata or counting quotes", () => {
    const current = buildDiscovery([identity("b")], [row]);
    const old = {
      ...current,
      tokens: [
        { ...current.tokens[0], categories: ["degen", "bluechips"] },
        { ...current.tokens[1], categories: ["stablecoin"] },
        { ...current.tokens[1], mint: "orphan", categories: ["equity"] },
      ],
      categories: [{ id: "degen", label: "Degen", tokenCount: 3 }],
      pools: [
        { ...current.pools[0], categories: ["degen", "RWA", "bluechips"] },
      ],
    };
    const restored = normalizeDiscovery(old);
    expect(restored).toEqual(current);
    expect(old.pools[0].categories).toEqual(["degen", "RWA", "bluechips"]);
    expect(old.tokens[0].categories).toEqual(["degen", "bluechips"]);
    expect(normalizeDiscovery(restored)).toEqual(restored);
  });
});
