import { deepEqual, equal, ok, rejects } from "node:assert/strict";
import { test } from "node:test";
import {
  intervalMs,
  type Pool,
  type PoolCandles,
} from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { createDailyStudyLoader } from "./live-refit-request";
import { SOL_MARKET } from "./paired-history";

const market: Pool = {
  address: "BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW",
  base: "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn",
  quote: SOL_MARKET.base,
  inverted: true,
  binStep: 16,
  dex: "orca_whirlpool",
  volume: 10_000,
  fees: 16,
  tvl: 10_000,
  feeBps: 16,
  categories: [],
};
const hour = intervalMs["1h"];
const unsupportedPool = /supported concentrated/;
const invalidDay = /UTC day/;
const missingHistory = /31 complete days/;
const missingTrades = /Too few trades|SOL price history/;
const invalidDepth = /depth/;
const busy = /busy/;
const staleQuote = /an hour or more out of date/;
const end = Date.UTC(2025, 6, 1);
const start = end - 30 * intervalMs["1d"];
const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

function page(
  query: URLSearchParams,
  pool: Pool
): PoolCandles & { market: Pool } {
  const before = Number(query.get("before"));
  const sol = query.get("pool") === SOL_MARKET.address;
  const pair = sol ? { ...pool, ...SOL_MARKET, quote: usdc } : pool;
  const price = sol ? 60 : 2;
  return {
    pool: pair.address,
    base: pair.base,
    market: { ...pair },
    source: "CoinGecko",
    interval: "1h",
    fetchedAt: end,
    bars: Array.from({ length: 400 }, (_, index) => ({
      time: before + (index - 400) * hour,
      close: price,
      open: price,
      high: price * 1.03,
      low: price * 0.97,
      volume: 1000,
    })),
  };
}

function replay() {
  const rows = new Array<number>(6 * 43_201).fill(0);
  rows[0] = 2;
  rows[3] = 1;
  const snapshot: ReplaySnapshot = {
    version: 1,
    start,
    end,
    rows,
    market: {
      dex: market.dex,
      inverted: true,
      binStep: 16,
      baseDecimals: 6,
      quoteDecimals: 9,
    },
    requested: 100,
    status: "complete",
    estimatedPriceMinutes: 0,
    carriedMinutes: 0,
    hourlyQuotes: Array.from({ length: 721 }, () => ({
      source: "pool",
      ageMinutes: 0,
    })),
    hourlyFeeMinutes: 0,
    samples: Array.from({ length: 100 }, (_, i) => {
      const slot = Math.round((i * 43_200) / 99);
      return {
        slot,
        chainSlot: 400_000_000 + slot,
        updatedSlot: 399_999_998 + slot,
        price: 2,
        liquidity: 1_000_000,
        protocolFeeRate: 1300,
      };
    }),
  };
  return { pool: market.address, start, end, minutes: 43_200, snapshot };
}

function fixture(
  options: {
    pool?: Pool;
    editPage?: (candles: ReturnType<typeof page>) => void;
    editResult?: (result: ReturnType<typeof replay>) => void;
    fail?: number;
  } = {}
) {
  const requests: URL[] = [];
  const progress: string[] = [];
  const controller = new AbortController();
  const pool = options.pool ?? market;
  const load = createDailyStudyLoader((url, init) => {
    const request = new URL(url);
    requests.push(request);
    ok(init.signal && !init.signal.aborted);
    if (options.fail) {
      return Promise.resolve(
        Response.json({ error: "untrusted message" }, { status: options.fail })
      );
    }
    if (request.pathname === "/v1/candles") {
      const history = page(request.searchParams, pool);
      options.editPage?.(history);
      return Promise.resolve(Response.json(history));
    }
    equal(request.pathname, "/v1/simulation");
    const result = replay();
    options.editResult?.(result);
    return Promise.resolve(Response.json(result));
  });
  const run = (until = end) =>
    load(pool, until, controller.signal, (step) => progress.push(step));
  return { run, load, requests, progress, controller };
}

test("a SOL-quoted study checks both 31-day histories before a single pool-only replay", async () => {
  const { run, requests, progress } = fixture();
  equal(requests.length, 0);
  const result = await run();
  equal(result.days.length, 30);
  equal(result.book.samples.length, 100);
  equal(result.quoteSource, "CoinGecko");
  deepEqual(progress, ["candles", "depth"]);
  equal(requests.length, 5);
  const seen = requests
    .slice(0, 4)
    .map(({ searchParams }) => Object.fromEntries(searchParams));
  deepEqual(
    seen,
    [market.address, SOL_MARKET.address].flatMap((pool) =>
      [end, end - 400 * hour].map((before) => ({
        pool,
        interval: "1h",
        before: String(before),
      }))
    )
  );
  deepEqual(Object.fromEntries(requests[4].searchParams), {
    pool: market.address,
    capital: "1000",
    minutes: "43200",
    end: String(end),
    replay: "1",
  });
});

test("non-SOL pairs reuse the replay quote without requesting SOL candles", async () => {
  const { run, requests } = fixture({ pool: { ...market, quote: usdc } });
  equal((await run()).quoteSource, "Fabriq");
  equal(requests.length, 3);
  ok(requests.every((req) => req.searchParams.get("pool") === market.address));
});

test("non-SOL quotes with stale hourly data surface the exact reason for refusal", async () => {
  const { run } = fixture({
    pool: { ...market, quote: usdc },
    editResult({ snapshot }) {
      const marks = snapshot.hourlyQuotes;
      ok(marks);
      marks[5].ageMinutes = 60;
    },
  });
  await rejects(run, staleQuote);
});

test("unsupported pools, future days and partial days require no network calls", async () => {
  const unsupported = fixture({ pool: { ...market, dex: "meteora_dlmm" } });
  await rejects(unsupported.run(), unsupportedPool);
  equal(unsupported.requests.length, 0);
  const study = fixture();
  await rejects(study.run(end - hour), invalidDay);
  await rejects(study.run(Date.UTC(2200, 1, 1)), invalidDay);
  equal(study.requests.length, 0);
});

test("wrong pool metadata, fallback sources or holes never reach the account endpoint", async () => {
  const edits: ((value: ReturnType<typeof page>) => void)[] = [
    (p) => {
      p.market.quote = usdc;
    },
    (p) => {
      p.base = usdc;
    },
    (p) => {
      p.source = "GeckoTerminal";
    },
    (p) => {
      p.bars.pop();
    },
    (p) => {
      p.bars[3].high = 0;
    },
  ];
  for (const editPage of edits) {
    const { run, progress, requests } = fixture({ editPage });
    await rejects(run(), missingHistory);
    deepEqual(progress, ["candles"]);
    ok(requests.every((r) => r.pathname === "/v1/candles"));
  }
});

test("missing traded entry, exit, training hours or SOL marks stop before depth reads", async () => {
  for (const [from, hours, pool] of [
    [start - hour, 1, market.address],
    [end - hour, 1, market.address],
    [start - 24 * hour, 13, market.address],
    [start + hour, 1, SOL_MARKET.address],
  ] as const) {
    const { run, progress } = fixture({
      editPage(p) {
        for (const bar of p.bars) {
          if (
            p.pool === pool &&
            bar.time >= from &&
            bar.time < from + hours * hour
          ) {
            bar.volume = 0;
          }
        }
      },
    });
    await rejects(run(), missingTrades);
    deepEqual(progress, ["candles"]);
  }
});

test("the replay must identify the same pool, time, venue and complete depth history", async () => {
  const edits: ((value: ReturnType<typeof replay>) => void)[] = [
    (r) => {
      r.pool = SOL_MARKET.address;
    },
    (r) => {
      r.start += hour;
    },
    (r) => {
      r.snapshot.end -= hour;
    },
    (r) => {
      r.snapshot.market.dex = "raydium_clmm";
    },
    (r) => {
      r.snapshot.samples.pop();
    },
    (r) => {
      r.snapshot.rows.pop();
    },
  ];
  for (const editResult of edits) {
    const { run, progress, requests } = fixture({ editResult });
    await rejects(run(), invalidDepth);
    deepEqual(progress, ["candles", "depth"]);
    equal(requests.length, 5);
  }
});

test("upstream errors have safe messages and no retries", async () => {
  for (const fail of [429, 503]) {
    const { run, requests } = fixture({ fail });
    await rejects(run(), fail === 429 ? busy : missingHistory);
    equal(requests.length, 1);
  }
});

test("cancelling at the depth transition prevents a metered request", async () => {
  const { load, requests, controller } = fixture();
  await rejects(
    load(market, end, controller.signal, (step) => {
      if (step === "depth") {
        controller.abort();
      }
    }),
    { name: "AbortError" }
  );
  equal(requests.length, 4);
  await rejects(
    load(market, end, controller.signal, () => controller.abort()),
    { name: "AbortError" }
  );
  equal(requests.length, 4);
});
