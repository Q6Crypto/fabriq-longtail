import { deepEqual } from "node:assert/strict";
import { test } from "node:test";
import type { PeerResult, RankedPool } from "@fabriq/longtail-contracts";
import {
  type ComparisonSort,
  comparisonRows,
  initialSort,
  nextSort,
  samePairPools,
  sortPools,
} from "./comparison-sort";
import type { PeerOutcome } from "./peer-replay";

const current: RankedPool = {
  address: "current",
  base: "base",
  quote: "USDC",
  quoteSymbol: "USDC",
  dex: "orca_whirlpool",
  feeBps: 4,
  volume: 90,
  tvl: 20,
};
const pools = Object.freeze([
  { ...current, address: "ray", dex: "raydium_clmm", volume: 100, tvl: 0 },
  current,
  { ...current, address: "full", quoteSymbol: "SOL", volume: 20, tvl: 100 },
]);
const result: PeerResult & { pool: string; capital: number } = {
  pool: current.address,
  capital: 1000,
  pnl: 4,
  maxDrawdown: 0.022,
  fees: 10,
  poolFees: 500,
  impermanentLoss: -2,
  holdValue: 996,
  inRange: 0.7,
  effectiveRange: { low: 40, high: 60 },
  coverage: {
    estimatedPriceMinutes: 0,
    hourlyFeeMinutes: 0,
    tvlFeeShare: 0,
    missingFeesUsd: 0,
  },
  helius: {
    status: "complete",
    requested: 1,
    samples: 1,
    depthSamples: 1,
    zeroDepthSamples: 0,
  },
};
const peers = new Map<string, PeerOutcome>([
  [
    "ray",
    {
      ...result,
      pnl: 7.52,
      maxDrawdown: 0.0265,
      fees: 0.52,
      impermanentLoss: -5,
      holdValue: 1012,
      inRange: 0.8,
    },
  ],
  [
    "full",
    {
      ...result,
      pnl: -10.2,
      maxDrawdown: 0.011,
      fees: 9.1,
      impermanentLoss: -0.3,
      holdValue: 981,
      effectiveRange: null,
      inRange: 0,
    },
  ],
]);

function order(sort: ComparisonSort, rows: readonly RankedPool[] = pools) {
  return sortPools(rows, sort, result, peers).map((p) => p.address);
}

test("pair rankings match both mints even when the server only supplies all quotes", () => {
  const cross = { ...current, address: "differentQuote", quote: "other" };
  const different = { ...current, address: "sameTicker", base: "other" };
  const run = { asOf: 1, run: "test", pools: [cross, current, different] };
  deepEqual(samePairPools(run, current.base, current.quote), [current]);
  const pair = { ...current, address: "pair" };
  deepEqual(
    samePairPools(
      { ...run, pairPools: [cross, pair, different] },
      current.base,
      current.quote
    ),
    [pair]
  );
  deepEqual(
    samePairPools({ ...run, pairPools: [] }, current.base, current.quote),
    []
  );
});

test("comparisons discard only confirmed inactive pools and never restore them in the footer", () => {
  const inactive = {
    ...result,
    fees: 0,
    helius: { ...result.helius, depthSamples: 0, zeroDepthSamples: 1 },
  };
  const outcomes = new Map(peers);
  outcomes.set("ray", inactive);
  outcomes.set("full", { ...result, fees: 0 });
  const rows = comparisonRows(pools, initialSort, inactive, outcomes);
  deepEqual(rows, { sorted: [pools[2]], showCurrent: false });
  deepEqual(comparisonRows([], initialSort, inactive, outcomes), {
    sorted: [],
    showCurrent: false,
  });
  deepEqual(comparisonRows([], initialSort, result, outcomes), {
    sorted: [],
    showCurrent: true,
  });
  const sorted = comparisonRows(
    pools,
    nextSort(initialSort, "pool"),
    result,
    outcomes
  );
  deepEqual(
    sorted.sorted.map((p) => p.address),
    ["full", "current"]
  );
});

test("price-only, missing, pending and partially active pools stay in the comparison", () => {
  for (const [samples, depthSamples, zeroDepthSamples] of [
    [0, 0, 0],
    [1, 0, 0],
    [2, 1, 1],
    [2, 0, 1],
  ]) {
    const outcomes = new Map<string, PeerOutcome>();
    outcomes.set("ray", {
      ...result,
      fees: 0,
      helius: { ...result.helius, samples, depthSamples, zeroDepthSamples },
    });
    deepEqual(
      comparisonRows(pools, initialSort, result, outcomes).sorted,
      pools
    );
  }
});

test("comparison starts by volume and reverses the active header", () => {
  deepEqual(initialSort, { key: "volume", direction: "descending" });
  const ascending = nextSort(initialSort, "volume");
  deepEqual(ascending, { key: "volume", direction: "ascending" });
  deepEqual(nextSort(ascending, "volume"), initialSort);
  deepEqual(nextSort(ascending, "fees"), {
    key: "fees",
    direction: "descending",
  });
  const alphabetical = nextSort(initialSort, "pool");
  deepEqual(order(alphabetical), ["full", "current", "ray"]);
  deepEqual(order(nextSort(alphabetical, "pool")), ["ray", "current", "full"]);
});

test("max drawdown starts with the smallest peak-to-trough loss across rankings", () => {
  const lowRisk = nextSort(initialSort, "maxDrawdown");
  deepEqual(lowRisk, nextSort(undefined, "maxDrawdown"));
  deepEqual(order(lowRisk), ["full", "current", "ray"]);
  deepEqual(order(nextSort(lowRisk, "maxDrawdown")), [
    "ray",
    "current",
    "full",
  ]);
});

test("each numeric column compares the selected pool with its peers in both directions", () => {
  for (const [key, expected] of [
    ["volume", ["ray", "current", "full"]],
    ["tvl", ["full", "current", "ray"]],
    ["fees", ["current", "full", "ray"]],
    ["impermanentLoss", ["full", "current", "ray"]],
    ["inRange", ["full", "ray", "current"]],
    ["maxDrawdown", ["ray", "current", "full"]],
    ["vsHold", ["full", "current", "ray"]],
    ["pnl", ["ray", "current", "full"]],
  ] as const) {
    deepEqual(order({ key, direction: "descending" }), expected, key);
    deepEqual(
      order({ key, direction: "ascending" }),
      [...expected].reverse(),
      key
    );
  }
});

test("missing liquidity and unfinished or unavailable replays stay last, with stable ties", () => {
  const missing = ["waiting", "failed", "short", "unsupported", "missing-bin"];
  const rows = [
    ...missing.map((address) => ({ ...current, address, tvl: null })),
    ...pools,
  ];
  const outcomes = new Map(peers);
  outcomes.set("failed", null);
  outcomes.set("short", "insufficient");
  outcomes.set("unsupported", "range-required");
  outcomes.set("missing-bin", "missing-bin-step");
  for (const direction of ["ascending", "descending"] as const) {
    for (const key of ["pnl", "tvl", "maxDrawdown"] as const) {
      const sorted = sortPools(rows, { key, direction }, result, outcomes);
      deepEqual(
        sorted.slice(3).map((p) => p.address),
        missing
      );
    }
    deepEqual(
      order({ key: "volume", direction }, rows.slice(0, missing.length)),
      missing
    );
  }
});
