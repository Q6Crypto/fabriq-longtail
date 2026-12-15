import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import type { Discovery, Pool, Token } from "@fabriq/longtail-contracts";
import {
  type Filter,
  feeRate,
  holdingTone,
  marketIndex,
  nearHold,
  poolRatio,
  poolSpacing,
  rangePercent,
  ratioPercent,
  reserveCoverage,
  rowsFor,
  tabs,
  usd,
  usdAmount,
} from "./data";

test("LP comparisons report a near tie up to one basis point in either direction", () => {
  equal(nearHold(1000.1 - 1000, 1000), true);
  equal(holdingTone(-0.1, 1000), "");
  equal(holdingTone(0.06, 1000), "");
  equal(holdingTone(-0.09, 1000), "");
  equal(holdingTone(-0.09, 100), "loss");
  equal(holdingTone(0.100_01, 1000), "gain");
});

test("amounts round to cents independently of token price precision", () => {
  equal(usdAmount(0.512_68), "$0.51");
  equal(usdAmount(0.448), "$0.45");
  equal(usdAmount(0.0001), "<$0.01");
  equal(usdAmount(0), "$0.00");
});

test("partial time in range stays distinct from all or none", () => {
  equal(rangePercent(1), "100.0%");
  equal(rangePercent(0.9995), ">99.9%");
  equal(rangePercent(0.0001), "<0.1%");
  equal(rangePercent(0), "0.0%");
  equal(rangePercent(0.8712), "87.1%");
});

import { applyChanges } from "./use-market";

test("base fees display two decimals including zeroes and half-basis-point ties", () => {
  equal(feeRate(1.045_99), "0.01%");
  equal(feeRate(1.5), "0.02%");
  equal(feeRate(0), "0.00%");
  equal(feeRate(10), "0.10%");
  equal(feeRate(100), "1.00%");
  equal(feeRate(4), "0.04%");
  equal(feeRate(null), "Variable");
});

const filter: Filter = {
  category: "all",
  term: "",
  venue: "",
  active: false,
  asc: false,
  stars: [],
  sort: "volume",
};
function token(mint: string, categories: string[]): Token {
  return {
    mint,
    categories,
    symbol: "Same",
    name: "Token",
    price: null,
    logo: null,
    decimals: 6,
    change24h: null,
  };
}
const pool: Pool = {
  base: "first",
  quote: "second",
  address: "poolA",
  volume: 23,
  fees: 1,
  tvl: 44,
  feeBps: null,
  categories: ["degen", "equity"],
  dex: "meteora_dlmm",
  eligible: true,
};
const snapshot: Discovery = {
  tokens: [
    token("first", ["degen", "equity"]),
    token("second", ["equity"]),
    token("third", ["lst"]),
  ],
  categories: [
    { id: "degen", label: "Degen" },
    { id: "rwa", label: "RWA" },
    { id: "equity", label: "Equity", tokenCount: 2 },
  ],
  asOf: 1,
  pools: [
    pool,
    {
      ...pool,
      address: "poolB",
      categories: ["degen"],
      volume: 17,
      fees: null,
      dex: "orca_whirlpool",
    },
  ],
  warnings: [],
  source: "Test",
};
const index = marketIndex(snapshot);
test("Ratio uses the same percentage and sort direction for expanded pools", () => {
  const markets = marketIndex({
    ...snapshot,
    pools: [
      pool,
      { ...pool, address: "high", fees: 3, volume: 0 },
      { ...pool, address: "excluded", quoteOnlyUsd: 1 },
    ],
  });
  const order = (asc: boolean) =>
    rowsFor(markets, { ...filter, sort: "ratio", asc })[0].pools.map((p) =>
      ratioPercent(poolRatio(p))
    );
  deepEqual(order(false), ["6.82%", "2.27%", "—"]);
  deepEqual(order(true), ["2.27%", "6.82%", "—"]);
  equal(ratioPercent(0), "0.00%");
  equal(ratioPercent(0.000_001), "<0.01%");
});

test("Discovery divides total fees by displayed liquidity after filtering pools", () => {
  const markets = marketIndex({
    ...snapshot,
    pools: [
      ...snapshot.pools,
      { ...pool, address: "skewed", fees: 3, quoteOnlyUsd: 1, tvl: 10_000 },
    ],
  });
  equal(rowsFor(markets, filter)[0].ratio, 4 / 88);
  equal(rowsFor(markets, { ...filter, category: "equity" })[0].ratio, 4 / 44);
  equal(
    rowsFor(markets, { ...filter, venue: "orca_whirlpool" })[0].ratio,
    null
  );
});

test("Discovery sorts raw fee ratios in either direction with missing ratios last", () => {
  const pools = [
    { base: "lower", fees: 1001, tvl: 100_000 },
    { base: "higher", fees: 501, tvl: 50_000 },
    { base: "zeroFees", fees: 0, tvl: 100 },
    { base: "noFees", fees: null, tvl: 100 },
    { base: "noLiquidity", fees: 1, tvl: null },
    { base: "zeroLiquidity", fees: 1, tvl: 0 },
  ];
  const markets = marketIndex({
    ...snapshot,
    tokens: pools.map(({ base }) => token(base, [])),
    pools: pools.map((p) => ({ ...pool, ...p, address: p.base })),
  });
  const ratios = (asc: boolean) =>
    rowsFor(markets, { ...filter, sort: "ratio", asc }).map((row) => row.ratio);
  const lower = 1001 / 100_000;
  const higher = 501 / 50_000;
  deepEqual(ratios(true), [0, lower, higher, null, null, null]);
  deepEqual(ratios(false), [higher, lower, 0, null, null, null]);
});

test("only wholly skewed token rows replace the name, and a filtered view recalculates coverage", () => {
  const flagged = {
    ...pool,
    address: "skewed",
    dex: "orca_whirlpool",
    quoteOnlyUsd: 1,
    tvl: 10_000_000,
  };
  const markets = marketIndex({ ...snapshot, pools: [pool, flagged] });
  const [mixed] = rowsFor(markets, filter);
  deepEqual(reserveCoverage(mixed.pools), { excluded: 1, allExcluded: false });
  equal(mixed.tvl, 44);
  const [only] = rowsFor(markets, { ...filter, venue: flagged.dex });
  deepEqual(reserveCoverage(only.pools), { excluded: 1, allExcluded: true });
  equal(only.tvl, null);
  deepEqual(reserveCoverage([pool]), { excluded: 0, allExcluded: false });
});
const pumpMint = "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn";
const pumpPool = "BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW";
const similarMint = `P${pumpMint.slice(1)}`;
const searchIndex = marketIndex({
  ...snapshot,
  tokens: [
    token(similarMint, []),
    { ...token("suffixpump", []), symbol: "CAT" },
    { ...token("partial", []), symbol: "PUMPY" },
    { ...token("duplicate", []), symbol: "pump" },
    { ...token(pumpMint, []), symbol: "PUMP", name: "Pump" },
  ],
  pools: [
    { ...pool, base: similarMint, address: pumpPool.toLowerCase(), volume: 99 },
    { ...pool, base: "suffixpump", address: "cat", volume: 90 },
    { ...pool, base: "partial", address: "pumpy", volume: 80 },
    { ...pool, base: "duplicate", address: "other", volume: 3 },
    { ...pool, base: pumpMint, address: "larger", volume: 9 },
    {
      ...pool,
      base: pumpMint,
      address: pumpPool,
      dex: "orca_whirlpool",
      volume: 1,
    },
  ],
});

test("Discovery ranks whole tickers above popular partial hits in either sort direction", () => {
  const mints = (term: string, asc = false) =>
    rowsFor(searchIndex, { ...filter, term, asc }).map((r) => r.token.mint);
  deepEqual(mints("  PuMp "), [
    pumpMint,
    "duplicate",
    similarMint,
    "suffixpump",
    "partial",
  ]);
  deepEqual(mints("pump", true), [
    "duplicate",
    pumpMint,
    "partial",
    "suffixpump",
    similarMint,
  ]);
  deepEqual(mints("  "), [
    similarMint,
    "suffixpump",
    "partial",
    pumpMint,
    "duplicate",
  ]);
});

test("Pasted mint or pool addresses respect case, filters and ordinary pool ordering after clearing", () => {
  const search = (term: string, venue = "") =>
    rowsFor(searchIndex, { ...filter, term, venue });
  equal(search(` \n${pumpMint}\t`)[0].token.mint, pumpMint);
  equal(search(similarMint)[0].token.mint, similarMint);
  const [row] = search(` ${pumpPool} `);
  equal(row.token.mint, pumpMint);
  equal(row.pools[0].address, pumpPool);
  equal(row.volume, 10);
  equal(row.size, 2);
  equal(search("PUMP")[0].pools[0].address, "larger");
  equal(
    search(pumpPool, "meteora_dlmm").some((r) => r.token.mint === pumpMint),
    false
  );
});

test("Discovery labels the indexed spacing in native units for each venue", () => {
  deepEqual(poolSpacing({ dex: "meteora_dlmm", binStep: 25 }), {
    label: "Bin step",
    value: 25,
  });
  for (const dex of [
    "meteora_dlmm_pro",
    "orca_whirlpool",
    "raydium_clmm",
    "pancakeswap_clmm",
    "byreal_clmm",
  ]) {
    deepEqual(poolSpacing({ dex, binStep: 64 }), {
      label: "Tick spacing",
      value: 64,
    });
  }
});
test("Pools without valid or applicable spacing omit the label", () => {
  for (const binStep of [undefined, 0, -1, 1.5, Number.NaN]) {
    equal(poolSpacing({ dex: "orca_whirlpool", binStep }), null);
  }
  for (const dex of [
    "pumpswap",
    "raydium_cpmm",
    "meteora_damm_v2",
    "heaven",
    "raydium_amm_v4",
  ]) {
    equal(poolSpacing({ dex, binStep: 1 }), null);
  }
});
test("Only base mints with matching pools are listed, even when token symbols repeat", () => {
  const rows = rowsFor(index, filter);
  equal(rows.length, 1);
  equal(rows[0].size, 2);
  equal(rows[0].volume, 40);
  equal(rows[0].fees, 1);
  const equity = rowsFor(index, { ...filter, category: "equity" });
  equal(equity.length, 1);
  equal(equity[0].volume, 23);
  equal(index.tokens.get("second")?.name, "Token");
  deepEqual(rowsFor(index, { ...filter, category: "lst" }), []);
  deepEqual(rowsFor(index, { ...filter, term: "second" }), []);
  deepEqual(
    rowsFor(index, {
      ...filter,
      category: "saved",
      stars: ["third", "second"],
    }),
    []
  );
  deepEqual(
    tabs(index, ["first", "third"]).map((t) => [t.label, t.tokenCount]),
    [
      ["All tokens", undefined],
      ["Equity", 1],
      ["Watchlist", 1],
    ]
  );
});
test("Uncategorized pools remain in All, search and watchlists, respecting other filters", () => {
  const idx = marketIndex({
    ...snapshot,
    pools: [{ ...pool, categories: [], eligible: false }],
  });
  equal(rowsFor(idx, filter).length, 1);
  equal(
    rowsFor(idx, { ...filter, category: "saved", stars: ["first"] }).length,
    1
  );
  equal(rowsFor(idx, { ...filter, term: "poola" })[0].token.mint, "first");
  equal(rowsFor(idx, { ...filter, active: true }).length, 0);
  equal(rowsFor(idx, { ...filter, venue: "orca_whirlpool" }).length, 0);
  equal(rowsFor(idx, { ...filter, category: "equity" }).length, 0);
});
test("Live updates remove the last pool, preserve other tokens and ignore older data", () => {
  const other = { ...pool, address: "other", base: "third" };
  const latest = applyChanges(
    { ...snapshot, pools: [...snapshot.pools, other] },
    { type: "prices", asOf: 2, mints: ["first"], pools: [], tokens: [] }
  );
  const idx = marketIndex(latest);
  deepEqual(
    rowsFor(idx, filter).map((r) => r.token.mint),
    ["third"]
  );
  equal(tabs(idx, ["first"]).at(-1)?.tokenCount, 0);
  const update = {
    type: "prices" as const,
    asOf: 1,
    mints: ["first"],
    tokens: snapshot.tokens,
    pools: [pool],
  };
  equal(applyChanges(latest, update), latest);
  equal(
    rowsFor(marketIndex(applyChanges(latest, { ...update, asOf: 3 })), filter)
      .length,
    2
  );
});
test("Very small values and missing values never round to $0.00", () => {
  equal(usd(null), "—");
  equal(usd(undefined), "—");
  equal(usd(1e-9), "$1.00e-9");
});
