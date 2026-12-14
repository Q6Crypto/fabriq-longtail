import { expect, test } from "bun:test";
import {
  type Discovery,
  type Pool,
  rankPools,
  type Token,
} from "@fabriq/longtail-contracts";

function pool(address: string, volume: number | null): Pool {
  return {
    address,
    base: "asset",
    quote: "usd",
    dex: "orca_whirlpool",
    volume,
    tvl: 500,
    fees: 20,
    feeBps: 25,
    binStep: 4,
    categories: ["bluechips"],
    eligible: false,
  };
}

function token(mint: string, symbol: string): Token {
  return {
    mint,
    symbol,
    name: symbol,
    logo: null,
    decimals: 6,
    price: null,
    change24h: null,
    categories: [],
  };
}

function snapshot(pools: Pool[]): Discovery {
  return {
    pools,
    asOf: 1_800_000_000_000,
    source: "Fabriq Trending",
    tokens: [
      token("asset", "TEST"),
      token("unrelated", "TEST"),
      token("usd", "USDC"),
      token("sol", "SOL"),
    ],
    warnings: [],
    categories: [],
  };
}

test("the ranking matches the base mint across quotes and returns only table metadata", () => {
  const data = snapshot([
    { ...pool("other", 9000), base: "unrelated", quote: "asset" },
    pool("one", 300),
    { ...pool("two", 650), quote: "sol", dex: "meteora_dlmm" },
  ]);
  const ranking = rankPools(data, "asset");
  expect(ranking.asOf).toBe(data.asOf);
  expect(ranking.pools.map((p) => p.quoteSymbol)).toEqual(["SOL", "USDC"]);
  expect(ranking.pools[1]).toEqual({
    address: "one",
    base: "asset",
    quote: "usd",
    quoteSymbol: "USDC",
    dex: "orca_whirlpool",
    volume: 300,
    tvl: 500,
    feeBps: 25,
    binStep: 4,
  });
  expect(rankPools(data, "absent").pools).toEqual([]);
});

test("only the ten most traded distinct pools are included, with stable address ties", () => {
  const pools = Array.from({ length: 12 }, (_, i) => pool(`pool-${i}`, i));
  pools.push(pool("pool-10", 1), pool("pool-10", 11));
  const data = snapshot(pools);
  const ranking = rankPools(data, "asset");
  expect(ranking.pools.map((p) => p.address)).toEqual([
    "pool-10",
    "pool-11",
    "pool-9",
    "pool-8",
    "pool-7",
    "pool-6",
    "pool-5",
    "pool-4",
    "pool-3",
    "pool-2",
  ]);
  expect(rankPools(snapshot([...pools].reverse()), "asset")).toEqual(ranking);
  expect(data.pools[0].address).toBe("pool-0");
});

test("unknown or invalid volumes rank below zero and missing symbols use the mint", () => {
  const data = snapshot([
    pool("missing", null),
    pool("negative", -10),
    pool("infinite", Number.POSITIVE_INFINITY),
    pool("invalid", Number.NaN),
    { ...pool("zero", 0), quote: "unknown-mint" },
  ]);
  const { pools } = rankPools(data, "asset");
  expect(pools[0].quoteSymbol).toBe("unkn…mint");
  expect(pools.map((p) => p.volume)).toEqual([0, null, null, null, null]);
  expect(pools.map((p) => p.address)).toEqual([
    "zero",
    "infinite",
    "invalid",
    "missing",
    "negative",
  ]);
});
