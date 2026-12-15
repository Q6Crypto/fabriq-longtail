import { describe, expect, test } from "bun:test";
import {
  type ChartInterval,
  chartIntervals,
  type Pool,
} from "@fabriq/ranchlab-contracts";
import { createCandleReader } from "./candles";

const pool: Pool = {
  address: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
  base: "So11111111111111111111111111111111111111112",
  quote: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  dex: "orca_whirlpool",
  volume: null,
  fees: null,
  tvl: null,
  feeBps: null,
  categories: [],
};
const time = Date.UTC(2026, 11, 13);
const seconds = time / 1000;
const row = [seconds, 4, 6, 3, 5, 9];
function response(
  rows: unknown[] = [row],
  base = pool.base,
  quote = pool.quote
) {
  return Response.json({
    meta: { base: { address: base }, quote: { address: quote } },
    data: { attributes: { ohlcv_list: rows } },
  });
}

function setup(config: { key?: string; plan?: string } = {}) {
  let now = time;
  const requests: { url: URL; init: RequestInit }[] = [];
  let upstream: () => Response = () => response();
  const read = createCandleReader({
    ...config,
    now: () => now,
    send(url, init) {
      requests.push({ url, init });
      return Promise.resolve(upstream());
    },
  });
  return {
    requests,
    read,
    reply: (handler: () => Response) => {
      upstream = handler;
    },
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe("pool OHLCV", () => {
  test("all intervals use the selected base mint, USD, and the matching Pro endpoint", async () => {
    const service = setup({ key: "test-only", plan: "pro" });
    const paths: Record<ChartInterval, string> = {
      "1m": "minute/1",
      "5m": "minute/5",
      "15m": "minute/15",
      "1h": "hour/1",
      "4h": "hour/4",
      "1d": "day/1",
    };
    for (const interval of chartIntervals) {
      const result = await service.read(pool, interval);
      expect(result).toMatchObject({
        source: "CoinGecko",
        pool: pool.address,
        base: pool.base,
        interval,
        fetchedAt: time,
      });
      const request = service.requests.at(-1);
      const [unit, aggregate] = paths[interval].split("/");
      expect(request?.url.origin).toBe("https://pro-api.coingecko.com");
      expect(request?.url.pathname).toBe(
        `/api/v3/onchain/networks/solana/pools/${pool.address}/ohlcv/${unit}`
      );
      expect(Object.fromEntries(request?.url.searchParams ?? [])).toEqual({
        token: pool.base,
        currency: "usd",
        include_empty_intervals: "true",
        limit: "400",
        aggregate,
      });
      expect(request?.init.redirect).toBe("error");
      expect(new Headers(request?.init.headers).get("x-cg-pro-api-key")).toBe(
        "test-only"
      );
      expect(JSON.stringify(result)).not.toContain("test-only");
    }
  });

  test("a demo key is never sent to the public fallback", async () => {
    const demo = setup({ key: "demo-fixture" });
    const { source } = await demo.read(pool, "1m");
    expect(source).toBe("CoinGecko");
    const { url, init } = demo.requests[0];
    expect(url.hostname).toBe("api.coingecko.com");
    expect(new Headers(init.headers).get("x-cg-demo-api-key")).toBe(
      "demo-fixture"
    );
    const shared = setup();
    expect((await shared.read(pool, "1m")).source).toBe("GeckoTerminal");
    expect(shared.requests[0].url.hostname).toBe("api.geckoterminal.com");
    expect(
      Object.fromEntries(new Headers(shared.requests[0].init.headers))
    ).toEqual({ accept: "application/json" });
  });

  test("exclusive history pages use seconds, trim overlaps and deduplicate by bar start", async () => {
    const service = setup({ key: "test-only", plan: "pro" });
    const live = await service.read(pool, "5m");
    const earlier = (delta: number) => [seconds - delta, 4, 6, 3, 5, 9];
    service.reply(() =>
      response([row, earlier(300), earlier(900), earlier(600), earlier(600)])
    );
    const [page, joined] = await Promise.all([
      service.read(pool, "5m", time),
      service.read(pool, "5m", time),
    ]);
    expect(page).toBe(joined);
    expect(page.bars.map((b) => b.time)).toEqual([
      time - 900_000,
      time - 600_000,
      time - 300_000,
    ]);
    expect(service.requests[1].url.searchParams.get("before_timestamp")).toBe(
      String(seconds - 1)
    );
    service.reply(() => response([earlier(900), earlier(1200)]));
    const previous = await service.read(pool, "5m", page.bars[0].time);
    expect(previous.bars.map((b) => b.time)).toEqual([time - 1_200_000]);
    expect(service.requests[2].url.searchParams.get("before_timestamp")).toBe(
      String(seconds - 901)
    );
    expect(await service.read(pool, "5m")).toBe(live);
    service.advance(61_000);
    expect(await service.read(pool, "5m", time)).toBe(page);
    expect(service.requests).toHaveLength(3);
  });

  test("empty history and pre-creation cursors stop paging without disrupting the live cache", async () => {
    const service = setup();
    const live = await service.read(pool, "1m");
    expect((await service.read(pool, "1m", time)).bars).toEqual([]);
    service.reply(() => response([]));
    expect((await service.read(pool, "1m", time - 60_000)).bars).toEqual([]);
    const recent = { ...pool, createdAt: time - 120_000 };
    expect((await service.read(recent, "1m", time - 120_000)).bars).toEqual([]);
    expect(await service.read(pool, "1m")).toBe(live);
    expect(service.requests).toHaveLength(3);
  });

  test("rejects malformed or future history cursors before consuming upstream quota", async () => {
    const service = setup();
    for (const invalid of [
      0,
      seconds,
      time + 60_000,
      time - 1,
      time - 60_000,
      Number.NaN,
    ]) {
      await expect(service.read(pool, "5m", invalid)).rejects.toThrow(
        "Invalid candle cursor"
      );
    }
    expect(service.requests).toHaveLength(0);
  });

  test("a provider plan history cutoff ends paging but credential errors remain retryable", async () => {
    const service = setup();
    const reject = (title: string) =>
      Response.json({ errors: [{ title }] }, { status: 401 });
    service.reply(() =>
      reject("You can only access data from the past 180 days with Public API.")
    );
    expect((await service.read(pool, "1d", time)).bars).toEqual([]);
    await expect(service.read(pool, "1d")).rejects.toThrow(
      "temporarily unavailable"
    );
    service.reply(() => reject("Invalid credentials"));
    await expect(service.read(pool, "1d", time - 86_400_000)).rejects.toThrow(
      "temporarily unavailable"
    );
  });

  test("supports reversed pair metadata, partial histories, zero volume and a current candle", async () => {
    const service = setup();
    service.reply(() =>
      response(
        [
          row,
          [seconds, 4, 6, 3, 6, 123],
          [seconds - 600, 4, 4, 4, 4, 0],
          [seconds - 360, 4, 4, 4, 4, 2],
          [seconds - 1200, 4, 3, 3, 5, 1],
          [seconds - 1800, 4, 6, 3, 5, -1],
          [seconds - 2400, 4, 6, 0, 5, 1],
          [seconds - 3000, 4, 6, 3, "5", 1],
          [seconds + 300, 4, 6, 3, 5, 1],
          null,
        ],
        pool.quote,
        pool.base
      )
    );
    const { bars } = await service.read(pool, "5m");
    expect(bars).toEqual([
      { time: time - 600_000, open: 4, high: 4, low: 4, close: 4, volume: 0 },
      { time, open: 4, high: 6, low: 3, close: 5, volume: 9 },
    ]);
    service.reply(() => response([]));
    expect((await service.read(pool, "15m")).bars).toEqual([]);
  });

  test("rejects incorrect mints and malformed data without exposing upstream error content", async () => {
    const service = setup();
    service.reply(() => response([row], pool.base, pool.address));
    await expect(service.read(pool, "1m")).rejects.toThrow(
      "temporarily unavailable"
    );
    service.reply(() => response([[seconds, 0, 0, 0, 0, 0]]));
    await expect(service.read(pool, "5m")).rejects.toThrow(
      "temporarily unavailable"
    );
    service.reply(
      () => new Response("private failure detail", { status: 500 })
    );
    await expect(service.read(pool, "15m")).rejects.toThrow(
      "Pool candles temporarily unavailable."
    );
    await expect(
      service.read({ ...pool, address: "../other" }, "1h")
    ).rejects.toThrow("Invalid pool");
    expect(service.requests).toHaveLength(3);
  });

  test("joins concurrent reads, separates token orientations, and bounds stale fallback", async () => {
    const service = setup({ key: "test-only", plan: "pro" });
    const [one, two] = await Promise.all([
      service.read(pool, "1m"),
      service.read(pool, "1m"),
    ]);
    expect(one).toBe(two);
    expect(service.requests).toHaveLength(1);
    service.advance(29_999);
    expect(await service.read(pool, "1m")).toBe(one);
    const inverted = await service.read(
      { ...pool, base: pool.quote, quote: pool.base },
      "1m"
    );
    expect(inverted.base).toBe(pool.quote);
    expect(service.requests).toHaveLength(2);
    service.advance(1);
    service.reply(() => new Response(null, { status: 503 }));
    expect((await service.read(pool, "1m")).fetchedAt).toBe(time);
    expect(service.requests).toHaveLength(3);
    service.advance(10_000);
    service.reply(() => response([]));
    expect(await service.read(pool, "1m")).toBe(one);
    service.advance(260_000);
    service.reply(() => new Response(null, { status: 503 }));
    await expect(service.read(pool, "1m")).rejects.toThrow(
      "temporarily unavailable"
    );
  });

  test("rolling quota limits distinct charts without blocking cached reads", async () => {
    const service = setup();
    const pools = Array.from("123456789ABCDEFGHJKLMNPQR", (suffix) => ({
      ...pool,
      address: `${pool.address.slice(0, -1)}${suffix}`,
    }));
    for (const target of pools.slice(0, 24)) {
      await service.read(target, "5m");
    }
    await expect(service.read(pools[24], "5m")).rejects.toThrow();
    expect((await service.read(pools[0], "5m")).fetchedAt).toBe(time);
    expect(service.requests).toHaveLength(24);
    service.advance(60_000);
    expect((await service.read(pools[24], "5m")).fetchedAt).toBe(time + 60_000);
  });

  test("honors Retry-After across different pools and intervals and recovers", async () => {
    const service = setup();
    service.reply(
      () =>
        new Response(null, { status: 429, headers: { "Retry-After": "90" } })
    );
    await expect(service.read(pool, "1d")).rejects.toThrow();
    service.advance(89_999);
    service.reply(() => response());
    await expect(
      service.read(
        { ...pool, address: "5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6" },
        "1m"
      )
    ).rejects.toThrow();
    expect(service.requests).toHaveLength(1);
    service.advance(1);
    expect((await service.read(pool, "1d")).fetchedAt).toBe(time + 90_000);
  });
});
