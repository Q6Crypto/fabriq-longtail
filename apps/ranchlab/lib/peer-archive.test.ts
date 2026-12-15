import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import type { RankedPool } from "@fabriq/ranchlab-contracts";
import { restoreReplay } from "@fabriq/ranchlab-contracts/replay";
import { type PeerUpdate, type PositionEdit, peerReplay } from "./peer-replay";

const start = Date.UTC(2026, 11, 13);
const end = start + 60_000;
const shared: RankedPool = {
  address: "shared",
  base: "base",
  quote: "quote",
  quoteSymbol: "Q",
  dex: "orca_whirlpool",
  feeBps: 4,
  volume: 10_000,
  tvl: 100_000,
};
const archived = { ...shared, address: "archived", archived: true, tvl: null };
const current = { ...shared, address: "current" };
const cross = { ...shared, address: "cross", quote: "other" };
const pair = { capital: 1000, range: { low: 95, high: 105 }, pairOnly: true };

test("retry only reopens a failed transport and uses the latest LP setup", async () => {
  const calls: string[] = [];
  let next = Promise.withResolvers<PeerUpdate>();
  const session = peerReplay(
    { api: "", run: "test", pools: [shared, archived], start, end },
    pair,
    (update) => {
      if (update.peers.size === 2) {
        next.resolve(update);
      }
    },
    (_window, pool) => {
      calls.push(pool.address);
      if (pool.address === archived.address && calls.length === 2) {
        return Promise.resolve("retryable" as const);
      }
      return Promise.resolve(history);
    }
  );
  try {
    const first = await next.promise;
    equal(first.peers.get(archived.address), "retryable");
    next = Promise.withResolvers<PeerUpdate>();
    session.update({ ...pair, capital: 2500 });
    await next.promise;
    deepEqual(calls, ["shared", "archived"]);
    next = Promise.withResolvers<PeerUpdate>();
    session.retry(shared.address);
    session.retry(archived.address);
    session.retry(archived.address);
    const last = await next.promise;
    equal(last.capital, 2500);
    deepEqual(last.peers.get(archived.address), last.peers.get(shared.address));
    deepEqual(calls, ["shared", "archived", "archived"]);
  } finally {
    session.dispose();
  }
});
const history = restoreReplay({
  version: 1,
  market: { dex: shared.dex, baseDecimals: 9, quoteDecimals: 6 },
  start,
  end,
  rows: [100, 0, 0, 1, 0, 100_000, 101, 99, 102, 1, 40, 100_000],
  requested: 0,
  samples: [],
  status: "unsupported",
  estimatedPriceMinutes: 0,
  hourlyFeeMinutes: 0,
});

test("switching to historical peers and back reuses pending and cached reads by address", async () => {
  const reads: string[] = [];
  const pending = Promise.withResolvers<typeof history>();
  let published = Promise.withResolvers<PeerUpdate>();
  const session = peerReplay(
    {
      api: "",
      run: "comparison",
      pools: [shared, cross],
      pairPools: [shared, current],
      start,
      end,
    },
    pair,
    (update) => published.resolve(update),
    (_window, pool) => {
      reads.push(pool.address);
      return pool.address === archived.address
        ? pending.promise
        : Promise.resolve(history);
    }
  );
  function change(edit: PositionEdit) {
    published = Promise.withResolvers<PeerUpdate>();
    session.update(edit);
    return published.promise;
  }
  // A worker receives fresh objects even when it has seen these addresses.
  function historical() {
    return {
      ...pair,
      pairOnly: false,
      providerPools: [{ ...archived }, { ...shared, volume: 2000 }],
    };
  }
  try {
    await published.promise;
    // An empty optional ranking while loading must not fetch all-quote peers.
    const initial = await change({ ...historical(), providerPools: [] });
    deepEqual(reads, ["shared", "current"]);
    const baseline = initial.peers.get(shared.address);
    ok(baseline && typeof baseline === "object");

    await change(historical());
    await change(pair);
    await change(historical());
    deepEqual(reads, ["shared", "current", "archived"]);

    // Complete the outstanding archive read while today's list is active.
    const edited = { ...pair, costUsd: 5 };
    await change(edited);
    published = Promise.withResolvers<PeerUpdate>();
    pending.resolve(history);
    const completed = await published.promise;
    equal(completed.pairOnly, true);
    const peer = completed.peers.get(archived.address);
    ok(peer && typeof peer === "object");
    ok(Math.abs(peer.pnl - (baseline.pnl - 5)) < 1e-8);

    const revisited = await change(historical());
    deepEqual(revisited.peers.get(archived.address), baseline);
    const back = await change(pair);
    deepEqual(back.peers.get(current.address), baseline);
    deepEqual(back.peers.get(shared.address), baseline);
    deepEqual(reads, ["shared", "current", "archived"]);
  } finally {
    session.dispose();
  }
});
