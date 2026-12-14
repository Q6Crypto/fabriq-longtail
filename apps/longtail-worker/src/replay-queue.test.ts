import { expect, test } from "bun:test";
import { maxMinutes, type Token } from "@fabriq/longtail-contracts";
import type { ReplayData } from "@fabriq/longtail-contracts/replay";
import { createReplayQueue, type HistoryRequest } from "./replay-queue";
import { InsufficientHistory } from "./simulation-history";

const endMs = Date.UTC(2026, 11, 14);
function token(mint: string): Token {
  return {
    mint,
    name: mint,
    symbol: mint,
    decimals: 6,
    price: null,
    change24h: null,
    logo: null,
    categories: [],
  };
}
function request(
  address: string,
  started?: Set<string>,
  minutes = 60
): HistoryRequest {
  return {
    started,
    window: { minutes, endMs, feesAsOfMs: endMs },
    pair: {
      market: {
        address,
        dex: "orca_whirlpool",
        base: "a",
        quote: "b",
        feeBps: 4,
        categories: [],
        fees: null,
        volume: null,
        tvl: null,
      },
      base: token("a"),
      quote: token("b"),
    },
  };
}
function history(minutes = 60): ReplayData {
  return {
    history: {
      start: endMs - minutes * 60_000,
      end: endMs,
      baseDecimals: 6,
      quoteDecimals: 6,
      estimatedPriceMinutes: 0,
      hourlyFeeMinutes: 0,
      points: new Array(minutes + 1),
    },
    helius: { samples: [], requested: 0, status: "unconfigured" },
  };
}

function blocked(waitMs = 5000) {
  const tasks = new Map<string, PromiseWithResolvers<ReplayData>>();
  const queue = createReplayQueue(({ pair }) => {
    const task = Promise.withResolvers<ReplayData>();
    tasks.set(pair.market.address, task);
    return task.promise;
  }, waitMs);
  return {
    queue,
    tasks,
    release: (id: string) => tasks.get(id)?.resolve(history()),
  };
}

test("oldest eligible history runs first, at most two peers and three total, with room for the main pool", async () => {
  const { queue, tasks, release } = blocked();
  const started = new Set<string>();
  const first = queue(request("a", started));
  const second = queue(request("b", started));
  const third = queue(request("c", started));
  const fourth = queue(request("d", started));
  expect([...tasks.keys()]).toEqual(["a", "b"]);
  const main = queue(request("main"));
  const other = queue(request("other"));
  expect([...tasks.keys()]).toEqual(["a", "b", "main"]);
  expect([...started]).toEqual(["a", "b"]);
  release("main");
  await main;
  expect([...tasks.keys()]).toEqual(["a", "b", "main", "other"]);
  release("a");
  await first;
  expect([...started]).toEqual(["a", "b", "c"]);
  release("b");
  await second;
  expect([...started]).toEqual(["a", "b", "c", "d"]);
  for (const key of ["c", "d", "other"]) {
    release(key);
  }
  await Promise.all([third, fourth, other]);
});

test("duplicate visitors promote a queued peer without starting another paid read", async () => {
  const { queue, tasks, release } = blocked();
  const started = new Set<string>();
  const other = new Set<string>();
  const pending = ["a", "b", "c"].map((id) => queue(request(id, started)));
  expect(queue(request("c", other))).toBe(pending[2]);
  expect(other.size).toBe(0);
  const primary = queue(request("c"));
  expect(primary).toBe(pending[2]);
  expect([...other]).toEqual(["c"]);
  expect([...started]).toEqual(["a", "b", "c"]);
  expect(queue(request("c"))).toBe(primary);
  expect(tasks.size).toBe(3);
  for (const id of tasks.keys()) {
    release(id);
  }
  await Promise.all(pending);
  const fromCache = new Set<string>();
  expect(await queue(request("c", fromCache))).toBe(await primary);
  expect(fromCache.has("c")).toBe(true);
});

test("full queues still coalesce duplicates, expire followers together, and leave skipped peers retryable", async () => {
  const { queue, tasks, release } = blocked(30);
  const started = new Set<string>();
  const active = [
    queue(request("a")),
    queue(request("b")),
    queue(request("c")),
  ];
  const peers = Array.from({ length: 8 }, (_, i) =>
    queue(request(`p${i}`, started))
  );
  const mains = Array.from({ length: 4 }, (_, i) => queue(request(`m${i}`)));
  expect(peers.every(Boolean)).toBe(true);
  expect(mains.every(Boolean)).toBe(true);
  expect(queue(request("overflow", started))).toBeNull();
  expect(queue(request("overflow"))).toBeNull();
  const follower = new Set<string>();
  expect(queue(request("p1", follower))).toBe(peers[1]);
  expect(queue(request("m1"))).toBe(mains[1]);
  expect(queue(request("a"))).toBe(active[0]);
  const results = await Promise.all([...mains, ...peers]);
  expect(results.every((value) => value === null)).toBe(true);
  expect(tasks.size).toBe(3);
  expect(started.size).toBe(0);
  expect(follower.size).toBe(0);
  for (const id of tasks.keys()) {
    release(id);
  }
  await Promise.all(active);
  const retry = queue(request("p1", started));
  expect(started.has("p1")).toBe(true);
  release("p1");
  expect(await retry).toBeTruthy();
});

test("admitted errors reject every follower, free a slot and retain per-run accounting", async () => {
  const { queue, tasks, release } = blocked();
  const started = new Set<string>();
  const first = queue(request("a", started));
  const duplicate = queue(request("a"));
  const second = queue(request("b", started));
  const next = queue(request("c", started));
  const failed = Promise.allSettled([first, duplicate]);
  tasks.get("a")?.reject(new Error("unavailable"));
  expect((await failed).map((r) => r.status)).toEqual(["rejected", "rejected"]);
  expect([...started]).toEqual(["a", "b", "c"]);
  expect(() => queue(request("a", started))).toThrow(InsufficientHistory);
  release("b");
  release("c");
  await Promise.all([second, next]);
});

test("cache permits 64 short replays, retains recently used data and never exceeds sixteen 30-day windows", async () => {
  let calls = 0;
  const queue = createReplayQueue(({ window }) => {
    calls += 1;
    return Promise.resolve(history(window.minutes));
  });
  for (let i = 0; i < 64; i++) {
    await queue(request(String(i)));
  }
  await queue(request("0"));
  expect(calls).toBe(64);
  await queue(request("64"));
  await queue(request("0"));
  expect(calls).toBe(65);
  await queue(request("1"));
  expect(calls).toBe(66);
  const started = new Set<string>();
  for (let i = 0; i < 16; i++) {
    await queue(request(`long${i}`, started, maxMinutes));
  }
  await queue(request("long0", started, maxMinutes));
  expect(calls).toBe(82);
  await queue(request("small"));
  expect(() => queue(request("long1", started, maxMinutes))).toThrow(
    InsufficientHistory
  );
  await queue(request("long0", started, maxMinutes));
  expect(calls).toBe(83);
});
