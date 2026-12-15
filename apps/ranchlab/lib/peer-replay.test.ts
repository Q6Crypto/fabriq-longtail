import { deepEqual, equal, notEqual, ok } from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { PeerResult, RankedPool } from "@fabriq/ranchlab-contracts";
import { restoreReplay } from "@fabriq/ranchlab-contracts/replay";
import {
  type PeerOutcome,
  type PeerUpdate,
  peerReplay,
  pricePeer,
} from "./peer-replay";

const end = 1_800_000_060_000;
const start = end - 60_000;
const input = { capital: 1000, range: { low: 98, high: 104 } };
function history(dex: string) {
  return restoreReplay({
    version: 1,
    market: { dex, baseDecimals: 9, quoteDecimals: 6 },
    start,
    end,
    rows: [50, 0, 0, 2, 0, 100_000, 51, 49, 53, 2, 40, 100_000],
    requested: 0,
    samples: [],
    status: "unsupported",
    estimatedPriceMinutes: 0,
    hourlyFeeMinutes: 0,
  });
}
const markets: RankedPool[] = ["orca_whirlpool", "raydium_cpmm", "missing"].map(
  (dex) => ({
    address: dex,
    base: "base",
    quote: "quote",
    quoteSymbol: "Q",
    dex,
    volume: 10,
    tvl: 100_000,
    feeBps: 20,
  })
);
const batch = { api: "", run: "test", pools: markets, start, end };

function assertPriced(row?: PeerOutcome): asserts row is PeerResult {
  ok(row && typeof row === "object");
}

test("peer prices use USD bounds with that pool's own quote and liquidity model", () => {
  const concentrated = history("orca_whirlpool");
  const ranged = pricePeer("orca", concentrated, input);
  const full = pricePeer("amm", history("raydium_cpmm"), input);
  assertPriced(ranged);
  assertPriced(full);
  deepEqual(ranged.effectiveRange, input.range);
  equal(full.effectiveRange, null);
  equal(full.inRange, 1);
  equal(ranged.maxDrawdown, 0);
  const costly = pricePeer("orca", concentrated, { ...input, costUsd: 50 });
  assertPriced(costly);
  ok(costly.pnl < 0);
  // The final gain recovers part of the cost reserved at entry.
  ok(costly.pnl > -50);
  equal(costly.maxDrawdown, 50 / input.capital);
  ok(ranged.inRange < full.inRange && ranged.inRange > 0);
  notEqual(ranged.impermanentLoss, full.impermanentLoss);
  equal(
    pricePeer("orca", concentrated, { ...input, range: null }),
    "range-required"
  );
  concentrated.market.binStep = 32_768;
  const splash = pricePeer("splash", concentrated, { ...input, range: null });
  assertPriced(splash);
  equal(splash.effectiveRange, null);
});

test("a missing range cannot turn an empty DLMM bin into positive reserve-based fees", () => {
  const dlmm = history("meteora_dlmm");
  dlmm.market.binStep = 10;
  dlmm.data.helius.samples = dlmm.data.history.points.map(
    ({ slot, price }) => ({
      slot,
      price,
      liquidity: null,
      binValue: 0,
    })
  );
  dlmm.data.helius.requested = 2;
  dlmm.data.helius.status = "complete";
  equal(pricePeer("dlmm", dlmm, { ...input, range: null }), "range-required");
  const bounded = pricePeer("dlmm", dlmm, input);
  assertPriced(bounded);
  equal(bounded.fees, 0);
  equal(bounded.helius.zeroDepthSamples, 2);
  equal(bounded.coverage.tvlFeeShare, 0);
  ok(bounded.coverage.missingFeesUsd > 0);
  dlmm.market.binStep = undefined;
  equal(pricePeer("dlmm", dlmm, input), "missing-bin-step");
});

test("full-range comparisons skip incompatible reads, price valid peers and recover if bounds arrive", async () => {
  const dlmm = {
    ...markets[0],
    address: "dlmm",
    dex: "meteora_dlmm",
    binStep: 10,
  };
  const rangeOnly = [dlmm, markets[0]];
  const seen: string[] = [];
  const noRange = { ...input, pairOnly: true, range: null };
  const first = Promise.withResolvers<PeerUpdate>();
  const all = Promise.withResolvers<PeerUpdate>();
  const bounded = Promise.withResolvers<PeerUpdate>();
  const session = peerReplay(
    { ...batch, pairPools: rangeOnly, pools: [...rangeOnly, markets[1]] },
    noRange,
    (update) => {
      first.resolve(update);
      if (update.peers.has("raydium_cpmm")) {
        all.resolve(update);
      }
      if (
        typeof update.peers.get("dlmm") === "object" &&
        typeof update.peers.get("orca_whirlpool") === "object"
      ) {
        bounded.resolve(update);
      }
    },
    (_request, pool) => {
      seen.push(pool.dex);
      const snapshot = history(pool.dex);
      snapshot.market.binStep = pool.binStep;
      return Promise.resolve(snapshot);
    }
  );
  try {
    const skipped = await first.promise;
    deepEqual(seen, []);
    deepEqual(
      [...skipped.peers.values()],
      ["range-required", "range-required"]
    );
    session.update({ ...noRange, pairOnly: false });
    const valid = await all.promise;
    assertPriced(valid.peers.get("raydium_cpmm"));
    deepEqual(seen, ["raydium_cpmm"]);
    session.update(input);
    const results = await bounded.promise;
    assertPriced(results.peers.get("dlmm"));
    assertPriced(results.peers.get("orca_whirlpool"));
    deepEqual(seen, ["raydium_cpmm", "meteora_dlmm", "orca_whirlpool"]);
  } finally {
    session.dispose();
  }
});

test("peer edits reuse each history and keep missing rows in place", async () => {
  const initial = Promise.withResolvers<PeerUpdate>();
  const edited = Promise.withResolvers<PeerUpdate>();
  const seen: string[] = [];
  const session = peerReplay(
    batch,
    input,
    (update) => {
      if (update.peers.size === 3) {
        (update.capital === input.capital ? initial : edited).resolve(update);
      }
    },
    (_request, market) => {
      seen.push(market.dex);
      return market.dex === "missing"
        ? Promise.reject(new Error("No history"))
        : Promise.resolve(history(market.dex));
    }
  );
  try {
    const before = await initial.promise;
    session.update({ ...input, capital: 1500 });
    session.update({ capital: 2500, range: { low: 85, high: 110 } });
    const after = await edited.promise;
    equal(after.capital, 2500);
    equal(after.peers.get("missing"), null);
    const full = after.peers.get("raydium_cpmm");
    const previous = before.peers.get("orca_whirlpool");
    const current = after.peers.get("orca_whirlpool");
    assertPriced(full);
    assertPriced(previous);
    assertPriced(current);
    equal(full.effectiveRange, null);
    deepEqual(current.effectiveRange, after.range);
    notEqual(previous.pnl, current.pnl);
    deepEqual(
      seen,
      markets.map((pool) => pool.dex)
    );
  } finally {
    session.dispose();
  }
});

test("switching scope loads only new visible pools and reuses the shared history", async () => {
  const common = markets[0];
  const extra = { ...common, address: "second" };
  const hidden = { ...common, address: "third" };
  const cross = { ...common, address: "cross", quote: "other" };
  const provider = { ...common, address: "provider" };
  const window = {
    ...batch,
    pools: [common, cross],
    pairPools: [common, extra, hidden],
  };
  const slow = Promise.withResolvers<ReturnType<typeof history>>();
  const all = Promise.withResolvers<PeerUpdate>();
  const pair = Promise.withResolvers<PeerUpdate>();
  const listed = Promise.withResolvers<PeerUpdate>();
  const edited = Promise.withResolvers<PeerUpdate>();
  const seen: string[] = [];
  const session = peerReplay(
    window,
    { ...input, pairOnly: true },
    (update) => {
      if (update.peers.has(cross.address)) {
        all.resolve(update);
      }
      if (update.peers.size === 4) {
        (update.costUsd ? edited : pair).resolve(update);
      }
      if (update.peers.has(provider.address)) {
        listed.resolve(update);
      }
    },
    (_request, market) => {
      seen.push(market.address);
      return market === cross || market === hidden
        ? Promise.resolve(history(common.dex))
        : slow.promise;
    }
  );
  try {
    await setImmediate();
    deepEqual(seen, [common.address, extra.address]);
    session.update({ ...input, pairOnly: false });
    deepEqual(seen, [common.address, extra.address]);
    slow.resolve(history(common.dex));
    await all.promise;
    deepEqual(seen, [common.address, extra.address, cross.address]);
    session.update({ ...input, pairOnly: true });
    const before = (await pair.promise).peers.get(common.address);
    session.update({ ...input, costUsd: 5, pairOnly: true });
    const after = (await edited.promise).peers.get(common.address);
    assertPriced(before);
    assertPriced(after);
    ok(Math.abs(before.pnl - after.pnl - 5) < 1e-8);
    equal(before.fees, after.fees);
    deepEqual(seen, [
      common.address,
      extra.address,
      cross.address,
      hidden.address,
    ]);
    session.update({
      ...input,
      costUsd: 5,
      providerPools: [cross, common, provider],
    });
    const third = await listed.promise;
    deepEqual(third.peers.get(provider.address), after);
    deepEqual(seen, [
      common.address,
      extra.address,
      cross.address,
      hidden.address,
      provider.address,
    ]);
  } finally {
    session.dispose();
  }
});

test("leaving a comparison aborts both reads and ignores late results", async () => {
  const pending = Promise.withResolvers<ReturnType<typeof history>>();
  const signals: AbortSignal[] = [];
  const updates: PeerUpdate[] = [];
  const session = peerReplay(
    batch,
    input,
    (value) => updates.push(value),
    (_request, _pool, signal) => {
      signals.push(signal);
      return pending.promise;
    }
  );
  await setImmediate();
  session.dispose();
  pending.resolve(history("orca_whirlpool"));
  await setImmediate();
  equal(signals.length, 2);
  ok(signals.every((signal) => signal.aborted));
  equal(updates.length, 0);
});
