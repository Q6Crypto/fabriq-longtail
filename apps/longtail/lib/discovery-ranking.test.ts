import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import type { Pool, TokenTopPools } from "@fabriq/longtail-contracts";
import { discoveryRanking, rankedChoices } from "./discovery-ranking";

const first: Pool = {
  address: "one",
  base: "pump",
  quote: "sol",
  categories: [],
  dex: "orca_whirlpool",
  volume: 90,
  tvl: 75,
  feeBps: 4,
  fees: 3,
};
const second = { ...first, address: "two", quote: "usdc" };
const ranking: TokenTopPools = {
  source: "CoinGecko",
  base: first.base,
  listed: 20,
  asOf: 1_800_000_000_000,
  pools: [
    { ...first, providerRank: 9, quoteSymbol: "SOL", volume: 10, tvl: null },
    { ...second, providerRank: 2, quoteSymbol: "USDC", volume: 0, tvl: 110 },
  ],
};

test("Discovery top pools use one pool without a simulation or credentials", async () => {
  const result = await discoveryRanking(
    first.address,
    first.base,
    new AbortController().signal,
    (url, init) => {
      const target = new URL(url);
      equal(target.pathname, "/v1/top-pools");
      equal(target.search, "?pool=one");
      equal(init.headers, undefined);
      ok(init.signal);
      return Promise.resolve(Response.json(ranking));
    }
  );
  deepEqual(result, ranking);
});

test("Discovery rank matches respect local filters, mint identity and original provider ranks", () => {
  const choices = rankedChoices([first, second], ranking);
  deepEqual(
    choices.map((c) => c.stats.providerRank),
    [2, 9]
  );
  equal(choices[0].stats.volume, 0);
  equal(choices[1].stats.tvl, null);
  equal(choices[1].pool.tvl, 75);
  equal(choices[1].pool.fees, 3);
  deepEqual(rankedChoices([first], ranking), [choices[1]]);
  deepEqual(rankedChoices([{ ...first, quote: "other" }], ranking), []);
  deepEqual(rankedChoices([{ ...first, base: "other" }], ranking), []);
  deepEqual(rankedChoices([{ ...first, address: "One" }], ranking), []);
  deepEqual(rankedChoices([first], null), []);
});

test("Keyless responses retain attribution and unavailable or invalid responses stay unranked", async () => {
  const read = (response: Response) =>
    discoveryRanking(
      first.address,
      first.base,
      new AbortController().signal,
      () => Promise.resolve(response)
    );
  const fallback = { ...ranking, source: "GeckoTerminal", pools: [] };
  deepEqual(await read(Response.json(fallback)), fallback);
  equal(await read(new Response(null, { status: 503 })), null);
  equal(await read(Response.json({ ...ranking, base: "other" })), null);
  equal(await read(Response.json({ ...ranking, source: "other" })), null);
  for (const change of [
    { providerRank: 0 },
    { providerRank: 21 },
    { volume: -1 },
  ]) {
    equal(
      await read(
        Response.json({
          ...ranking,
          pools: [{ ...ranking.pools[0], ...change }],
        })
      ),
      null
    );
  }
});
