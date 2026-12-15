import { expect, spyOn, test } from "bun:test";
import type {
  ComparisonRun,
  Discovery,
  Pool,
  Token,
  TokenTopPools,
} from "@fabriq/ranchlab-contracts";
import { replay, restoreReplay } from "@fabriq/ranchlab-contracts/replay";
import { getAddressDecoder } from "@solana/addresses";
import { comparisonPeer, getMarket, registerComparison } from "./comparisons";
import { priorRanking, rankingTime } from "./pre-entry";
import { comparisonResponse, simulationResponse } from "./simulation";
import type { SimulationHistory } from "./simulation-history";
import { createTopPoolsReader, topPoolsResponse } from "./top-pools";

const accounts = await import("./helius-history");
const history = await import("./simulation-history");

const end = Date.UTC(2026, 11, 13, 10);
const minute = 60_000;
const range = { low: 90, high: 115 };
const address = (i: number) =>
  getAddressDecoder().decode(new Uint8Array(32).fill(i));
const base = address(220);
const quote = address(221);

test("a historical shortlist closes before entry and pins retained peers outside today's Discovery", () => {
  const selected = pool(51, 600);
  const other = pool(52, 25);
  const archived = pool(53, 10);
  const data = catalog([selected, other]);
  const pair = getMarket(data, selected.address);
  if (!pair) {
    throw new Error("Missing pair");
  }
  const window = { minutes: 91, endMs: end, feesAsOfMs: end };
  const at = rankingTime(window);
  expect(at).toBe(end - 120 * minute);
  expect(rankingTime({ ...window, minutes: 60 })).toBe(end - 60 * minute);
  const row = {
    address: archived.address,
    dex: 5,
    volume: 1400,
    tvl: 0,
    binStep: 4,
  };
  const ranking = priorRanking(
    [
      row,
      row,
      { ...row, address: other.address, volume: 100, tvl: 7800 },
      { ...row, address: selected.address, volume: 0 },
    ],
    at,
    data,
    pair
  );
  const thin = priorRanking(
    [{ ...row, tvl: 1_000_000, quoteReserve: 250 }],
    at,
    data,
    pair
  );
  expect(thin.pools[0]).toMatchObject({ tvl: null, quoteOnlyUsd: 250 });
  expect(
    ranking.pools.map((p) => [p.address, p.volume, p.tvl, p.feeBps, p.archived])
  ).toEqual([
    [archived.address, 1400, null, null, true],
    [other.address, 100, 7800, null, false],
  ]);
  const result = registerComparison(data, selected, window, ranking);
  expect(result.beforeEntry).toEqual(ranking);
  expect(result.pairPools?.some((p) => p.address === archived.address)).toBe(
    false
  );
  const prior = comparisonPeer(
    new URLSearchParams({ run: result.run, pool: archived.address })
  );
  expect(prior?.window).toEqual(window);
  expect(prior?.pair.market).toMatchObject({
    address: archived.address,
    dex: "orca_whirlpool",
    base,
    quote,
    binStep: 4,
  });
  expect(prior?.pair.quote).toEqual(pair.quote);
  expect(
    comparisonPeer(new URLSearchParams({ run: result.run, pool: address(54) }))
  ).toBeUndefined();
});

function pool(i: number, volume: number, dex = "orca_whirlpool"): Pool {
  return {
    address: address(i),
    base,
    quote,
    volume,
    dex,
    binStep: 4,
    fees: 10,
    tvl: 120_000,
    categories: [],
    feeBps: 25,
  };
}

function catalog(pools: Pool[]): Discovery {
  const mints = new Set(pools.flatMap((p) => [p.base, p.quote]));
  return {
    asOf: end,
    source: "test",
    pools,
    warnings: [],
    categories: [],
    tokens: [...mints].map((mint) => ({
      mint,
      symbol: mint === base ? "SOL" : "USD",
      name: mint,
      decimals: 6,
      logo: null,
      categories: [],
      change24h: null,
      price: null,
    })),
  };
}

function indexed(
  _market: Pool,
  _base: Token,
  _quote: Token,
  { minutes, endMs: close = end }: { minutes: number; endMs?: number }
): Promise<SimulationHistory> {
  const start = close - minutes * minute;
  return Promise.resolve({
    start,
    end: close,
    baseDecimals: 9,
    quoteDecimals: 6,
    feeResolutionMinutes: 1,
    estimatedPriceMinutes: 0,
    hourlyFeeMinutes: 0,
    points: Array.from({ length: minutes + 1 }, (_, i) => ({
      time: start + i * minute,
      slot: 490_000_000 + 150 * i,
      price: 100 + i / 10,
      low: 99 + i / 10,
      high: 101 + i / 10,
      volume: 1000,
      fees: 1,
      tvl: 120_000,
      quoteUsd: 1,
    })),
  });
}

function request(main: Pool) {
  return new URLSearchParams({
    pool: main.address,
    minutes: "100",
    capital: "1000",
    low: String(range.low),
    high: String(range.high),
    replay: "1",
    compare: "1",
  });
}

function peer(run: string, market: Pool) {
  return comparisonResponse(new URLSearchParams({ run, pool: market.address }));
}

function listing(market: Pool, first = base, second = quote) {
  return {
    id: `solana_${market.address}`,
    type: "pool",
    attributes: {
      address: market.address,
      volume_usd: { h24: "200.75" },
      reserve_in_usd: "1250",
    },
    relationships: {
      base_token: { data: { id: `solana_${first}` } },
      quote_token: { data: { id: `solana_${second}` } },
    },
  };
}

test("CoinGecko matches exact mints in either order and only pins its matching peers to the selected replay", async () => {
  const selected = pool(130, 200);
  const extra = pool(131, 1);
  const imitation = pool(132, 2);
  const data = catalog([
    selected,
    extra,
    imitation,
    ...Array.from({ length: 10 }, (_, i) => pool(133 + i, 100 + i)),
  ]);
  const window = { minutes: 30, endMs: end, feesAsOfMs: end };
  const { run } = registerComparison(data, selected, window);
  const query = new URLSearchParams({ pool: selected.address, run });
  const peerQuery = new URLSearchParams({ pool: extra.address, run });
  const requests: string[] = [];
  const read = createTopPoolsReader({
    key: "mock",
    plan: "pro",
    now: () => end,
    send(url, init) {
      requests.push(url.href);
      expect(new Headers(init.headers).get("x-cg-pro-api-key")).toBe("mock");
      expect(init.redirect).toBe("error");
      const missing = listing(selected);
      missing.attributes.volume_usd.h24 = "";
      missing.attributes.reserve_in_usd = "-9";
      return Promise.resolve(
        Response.json({
          data: [
            listing(imitation, base, address(222)),
            listing(extra, quote, base),
            listing(pool(199, 20)),
            listing(extra),
            { ...listing(imitation), id: `eth_${imitation.address}` },
            missing,
          ],
        })
      );
    },
  });
  expect((await topPoolsResponse(peerQuery, data, read)).status).toBe(410);
  expect(requests).toHaveLength(0);
  expect(comparisonPeer(peerQuery)).toBeUndefined();
  const publicPage = await topPoolsResponse(
    new URLSearchParams({ pool: selected.address }),
    data,
    read
  );
  expect(comparisonPeer(peerQuery)).toBeUndefined();
  const result: TokenTopPools = await (
    await topPoolsResponse(query, data, read)
  ).json();
  expect(requests).toEqual([
    `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${base}/pools?page=1`,
  ]);
  expect(result).toEqual(await publicPage.json());
  expect(result).toMatchObject({
    base,
    source: "CoinGecko",
    listed: 6,
    asOf: end,
  });
  expect(result.pools).toHaveLength(2);
  expect(result.pools[0]).toMatchObject({
    address: extra.address,
    providerRank: 2,
    volume: 200.75,
    tvl: 1250,
  });
  expect(result.pools[1]).toMatchObject({
    address: selected.address,
    providerRank: 6,
    volume: null,
    tvl: null,
  });
  const imbalanced = catalog([
    selected,
    { ...extra, tvl: null, quoteOnlyUsd: 5 },
  ]);
  const updated = await topPoolsResponse(
    new URLSearchParams({ pool: selected.address }),
    imbalanced,
    read
  );
  const flagged: TokenTopPools = await updated.json();
  expect(flagged.pools[0]).toMatchObject({
    address: extra.address,
    tvl: null,
    quoteOnlyUsd: 5,
    volume: 200.75,
  });
  const match = comparisonPeer(peerQuery);
  expect(match?.window).toEqual(window);
  expect(match?.started.size).toBe(0);
  expect(match?.pair.market).toEqual(extra);
  expect(
    comparisonPeer(new URLSearchParams({ run, pool: imitation.address }))
  ).toBeUndefined();
  const pinned = await topPoolsResponse(query, catalog([selected]), read);
  expect(await pinned.json()).toEqual(result);
});

test("provider lookups share one page per mint, cap matches at ten and expire in five minutes", async () => {
  const pools = Array.from({ length: 21 }, (_, i) => pool(150 + i, i));
  const data = catalog(pools);
  let calls = 0;
  let now = end;
  const read = createTopPoolsReader({
    key: "demo",
    now: () => now,
    send(url, init) {
      calls += 1;
      expect(url.hostname).toBe("api.coingecko.com");
      expect(new Headers(init.headers).get("x-cg-demo-api-key")).toBe("demo");
      return Promise.resolve(
        Response.json({ data: pools.map((p) => listing(p)) })
      );
    },
  });
  const load = (p: Pool) =>
    topPoolsResponse(new URLSearchParams({ pool: p.address }), data, read);
  const [one, two] = await Promise.all([load(pools[0]), load(pools[1])]);
  const result: TokenTopPools = await one.json();
  expect(result).toEqual(await two.json());
  expect(result.listed).toBe(20);
  expect(result.pools.map((p) => p.address)).toEqual(
    pools.slice(0, 10).map((p) => p.address)
  );
  now += 299_999;
  await load(pools[1]);
  expect(calls).toBe(1);
  now += 1;
  await load(pools[1]);
  expect(calls).toBe(2);
});

test("keyless provider backs off globally after a 429 and never exposes upstream errors", async () => {
  const one = pool(180, 55);
  const two = { ...pool(181, 78), base: address(211) };
  const data = catalog([one, two]);
  let now = end;
  let calls = 0;
  const read = createTopPoolsReader({
    now: () => now,
    send(url) {
      calls += 1;
      expect(url.hostname).toBe("api.geckoterminal.com");
      return Promise.resolve(
        calls === 1
          ? new Response("private provider error", {
              status: 429,
              headers: { "retry-after": "45" },
            })
          : Response.json({ data: [] })
      );
    },
  });
  const load = (selected: string) =>
    topPoolsResponse(new URLSearchParams({ pool: selected }), data, read);
  expect((await load(address(200))).status).toBe(404);
  expect((await load(one.address)).status).toBe(503);
  now += 20_000;
  const unavailable = await load(two.address);
  expect(unavailable.status).toBe(503);
  expect(await unavailable.text()).not.toContain("private");
  expect(calls).toBe(1);
  now += 25_000;
  expect(await (await load(two.address)).json()).toMatchObject({
    source: "GeckoTerminal",
    pools: [],
  });
  expect(calls).toBe(2);
});

test("enabling comparisons reuses the selected pool's full history", async () => {
  using clock = spyOn(history, "replayClock").mockReturnValue(end);
  using fab = spyOn(history, "loadSimulationHistory").mockImplementation(
    indexed
  );
  using helius = spyOn(accounts, "readHeliusHistory").mockImplementation(
    accounts.createHeliusHistory({})
  );
  const main = pool(51, 10);
  const other = pool(52, 5);
  const data = catalog([main, other]);
  const params = request(main);
  params.delete("replay");
  const plain = await (await simulationResponse(params, data)).json();
  expect(plain.snapshot).toBeUndefined();
  expect(plain.comparison).toBeUndefined();
  params.set("replay", "1");
  params.delete("compare");
  const interactive = await (await simulationResponse(params, data)).json();
  expect(interactive.snapshot.requested).toBe(100);
  expect(interactive.comparison).toBeUndefined();
  params.set("compare", "1");
  const run = await (await simulationResponse(params, data)).json();
  expect(run.comparison.pools).toHaveLength(2);
  expect(run.comparison.run).toBeString();
  expect(run.snapshot.requested).toBe(100);
  expect((await peer(run.comparison.run, main)).status).toBe(404);
  expect((await peer("unknown", other)).status).toBe(404);
  expect(clock).toHaveBeenCalledTimes(3);
  expect(fab).toHaveBeenCalledTimes(1);
  expect(helius).toHaveBeenCalledTimes(1);
});

test("a custom close pins peer history and Helius reads and separates cache entries", async () => {
  const close = Date.UTC(2025, 6, 7, 9, 43);
  using clock = spyOn(history, "replayClock").mockReturnValue(end);
  using fab = spyOn(history, "loadSimulationHistory").mockImplementation(
    async (...args) => {
      const result = await indexed(...args);
      const offset = (result.end - close) / minute;
      for (const point of result.points) {
        point.slot += offset * 150;
      }
      return result;
    }
  );
  using helius = spyOn(accounts, "readHeliusHistory").mockImplementation(
    accounts.createHeliusHistory({})
  );
  const main = pool(53, 15);
  const other = pool(54, 10);
  const data = catalog([main, other]);
  const params = request(main);
  params.set("end", String(close));
  const initial = await (await simulationResponse(params, data)).json();
  expect(initial.start).toBe(close - 100 * minute);
  expect(initial.end).toBe(close);
  expect(initial.snapshot.end).toBe(close);
  clock.mockReturnValue(end + 60 * minute);
  const result = await (await peer(initial.comparison.run, other)).json();
  expect(result.snapshot.start).toBe(initial.start);
  expect(result.snapshot.end).toBe(close);
  const window = { minutes: 100, endMs: close, feesAsOfMs: end };
  expect(fab.mock.calls.map((call) => call[3])).toEqual([window, window]);
  expect(helius.mock.calls[1][3].slots).toEqual(helius.mock.calls[0][3].slots);

  params.set("capital", "500");
  expect((await simulationResponse(params, data)).status).toBe(200);
  expect(fab).toHaveBeenCalledTimes(2);
  params.set("end", String(close + minute));
  const moved = await (await simulationResponse(params, data)).json();
  expect(moved.end).toBe(close + minute);
  expect(fab).toHaveBeenCalledTimes(3);
  expect(helius).toHaveBeenCalledTimes(3);
  expect(helius.mock.calls[2][3].slots[0]).toBe(
    helius.mock.calls[0][3].slots[1]
  );
});

test("the selected pool and ten peers each get 100 reads for the same UTC window", async () => {
  using clock = spyOn(history, "replayClock").mockReturnValue(end + 4500);
  using fab = spyOn(history, "loadSimulationHistory").mockImplementation(
    indexed
  );
  const reads: string[] = [];
  let rpcTime = end;
  using helius = spyOn(accounts, "readHeliusHistory").mockImplementation(
    accounts.createHeliusHistory({
      key: "test",
      now: () => rpcTime,
      wait: (ms) => {
        rpcTime += ms;
        return Promise.resolve();
      },
      send: (_url, options) => {
        reads.push(JSON.parse(String(options.body)).params[0]);
        return Promise.resolve(Response.json({ result: null }));
      },
    })
  );
  const main = pool(60, 1);
  const peers = Array.from({ length: 10 }, (_, i) => pool(61 + i, 100 - i));
  const unrelated = { ...pool(71, 600), base: address(222) };
  const unranked = pool(72, 2);
  const params = request(main);
  const data = catalog([main, unranked, ...peers, unrelated]);
  const initial = await (await simulationResponse(params, data)).json();
  const { run, pools }: ComparisonRun = initial.comparison;
  expect(pools.map((p) => p.address)).toEqual(peers.map((p) => p.address));
  expect(initial.end).toBe(end);
  expect(initial.snapshot.requested).toBe(100);
  expect(reads.filter((id) => id === main.address)).toHaveLength(100);
  clock.mockReturnValue(end + 2 * minute);
  for (const market of [main, unrelated, unranked]) {
    expect((await peer(run, market)).status).toBe(404);
  }
  expect(fab).toHaveBeenCalledTimes(1);
  for (const market of peers) {
    const response = await comparisonResponse(
      new URLSearchParams({
        run,
        pool: market.address,
        minutes: "1",
        end: String(end + minute),
      })
    );
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result.pool).toBe(market.address);
    expect(result.snapshot.start).toBe(initial.start);
    expect(result.snapshot.end).toBe(initial.end);
    expect(result.snapshot.requested).toBe(100);
    expect(reads.filter((id) => id === market.address)).toHaveLength(100);
  }
  expect((await peer(run, peers[0])).status).toBe(200);
  clock.mockReturnValue(end + 4500);
  const selected = await simulationResponse(request(peers[0]), data);
  expect((await selected.json()).snapshot.requested).toBe(100);
  expect(reads).toHaveLength(1100);
  expect(fab).toHaveBeenCalledTimes(11);
  expect(helius).toHaveBeenCalledTimes(11);
});

test("same pair ranks by both mints before the limit and authorizes both views lazily", async () => {
  using clock = spyOn(history, "replayClock").mockReturnValue(end);
  using fab = spyOn(history, "loadSimulationHistory").mockImplementation(
    indexed
  );
  using helius = spyOn(accounts, "readHeliusHistory").mockImplementation(
    accounts.createHeliusHistory({})
  );
  const main = pool(100, 1);
  const pair = Array.from({ length: 10 }, (_, i) => pool(101 + i, 100 - i));
  // These quote mints have the same display symbol as the selected pool's.
  const other = Array.from({ length: 9 }, (_, i) => ({
    ...pool(111 + i, 200 - i),
    quote: address(225),
  }));
  const overflow = pool(120, 5);
  const unrelated = { ...pool(121, 500), base: address(226) };
  const data = catalog([main, ...pair, ...other, overflow, unrelated]);
  const initial = await (await simulationResponse(request(main), data)).json();
  const { run, pools, pairPools }: ComparisonRun = initial.comparison;
  expect(clock).toHaveBeenCalled();
  expect(pairPools?.map((p) => p.address)).toEqual(pair.map((p) => p.address));
  expect(pools.map((p) => p.address)).toEqual(
    [...other, pair[0]].map((p) => p.address)
  );
  expect(fab).toHaveBeenCalledTimes(1);
  expect(helius).toHaveBeenCalledTimes(1);
  for (const market of [main, overflow, unrelated]) {
    expect((await peer(run, market)).status).toBe(404);
  }
  for (const market of [pair[9], pair[0], other[0], pair[0]]) {
    const { snapshot } = await (await peer(run, market)).json();
    expect(snapshot.start).toBe(initial.start);
    expect(snapshot.end).toBe(initial.end);
  }
  expect(fab).toHaveBeenCalledTimes(4);
  expect(helius).toHaveBeenCalledTimes(4);
});

test("missing history is isolated while full-range and concentrated peers remain reusable", async () => {
  const main = pool(80, 500);
  const missing = pool(81, 300);
  const full = pool(82, 200, "raydium_cpmm");
  const concentrated = pool(83, 100);
  const bins = pool(84, 50, "meteora_dlmm");
  using fab = spyOn(history, "loadSimulationHistory").mockImplementation(
    (...args) => {
      if (args[0].address === missing.address) {
        throw new history.InsufficientHistory("No opening price");
      }
      return indexed(...args);
    }
  );
  using helius = spyOn(accounts, "readHeliusHistory").mockImplementation(
    accounts.createHeliusHistory({})
  );
  const data = catalog([main, missing, full, concentrated, bins]);
  const initial = await (await simulationResponse(request(main), data)).json();
  const { run } = initial.comparison;
  expect((await peer(run, missing)).status).toBe(422);
  expect((await peer(run, missing)).status).toBe(422);
  for (const [market, model] of [
    [full, "full"],
    [concentrated, "concentrated"],
    [bins, "bins"],
  ] as const) {
    const [first, again] = await Promise.all([
      peer(run, market),
      peer(run, market),
    ]);
    expect(first.status).toBe(200);
    const body = await first.json();
    expect(body.snapshot.requested).toBe(100);
    expect(await again.json()).toEqual(body);
    const restored = restoreReplay(body.snapshot);
    const result = replay(
      {
        pool: market.address,
        minutes: initial.minutes,
        capital: initial.capital,
        range: market === full ? null : range,
      },
      restored.market,
      restored.data
    );
    expect(result.model).toBe(model);
    expect(result.fees).toBeGreaterThan(0);
    expect(result.start).toBe(initial.start);
    expect(result.end).toBe(initial.end);
  }
  expect(fab).toHaveBeenCalledTimes(5);
  expect(helius).toHaveBeenCalledTimes(4);
});
