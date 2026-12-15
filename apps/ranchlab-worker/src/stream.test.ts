import { describe, expect, test } from "bun:test";
import type { Discovery } from "@fabriq/ranchlab-contracts";
import { createSlotReader, type StreamTick } from "./stream";

const NOW = 1_800_000_000;
const snapshot: Discovery = {
  asOf: (NOW - 5) * 1000,
  source: "test",
  warnings: [],
  tokens: ["a", "b"].map((mint) => ({
    mint,
    symbol: mint,
    name: mint,
    decimals: mint === "a" ? 9 : 6,
    categories: [],
    logo: null,
    price: null,
    change24h: null,
  })),
  categories: [],
  pools: [
    {
      address: "pool",
      dex: "meteora_dlmm",
      base: "a",
      quote: "b",
      categories: [],
      fees: null,
      feeBps: null,
      volume: null,
      tvl: null,
    },
  ],
};
const swap = {
  pool_id: "pool",
  token_x_id: "b",
  token_y_id: "a",
  token_x_post_price_usd: 0.99,
  token_y_post_price_usd: 30,
  token_y_post_price_tier: 1,
};

function block(slot: number, prev: number | null, swaps: unknown[] = [swap]) {
  return JSON.stringify({ v: 1, slot, prev, block_time: NOW, swaps });
}

function setup() {
  let current: Discovery | null = snapshot;
  const ticks: StreamTick[] = [];
  const read = createSlotReader(
    () => current,
    (tick) => ticks.push(tick)
  );
  return {
    ticks,
    send: (message: string) => read(message, NOW * 1000),
    refresh: (value: Discovery | null) => {
      current = value;
    },
  };
}

describe("Indexer provisional swap stream", () => {
  test("an open position keeps native swap pricing after the pool drops off the list", () => {
    let data = snapshot;
    const ticks: StreamTick[] = [];
    const pair = {
      market: snapshot.pools[0],
      base: snapshot.tokens[0],
      quote: snapshot.tokens[1],
    };
    const read = createSlotReader(
      () => data,
      (tick) => ticks.push(tick),
      (address) => (address === "pool" ? pair : undefined)
    );
    const live = { ...swap, token_x_price_usd: 1, price_per_token: 32 };
    read(block(1, null, [live]), NOW * 1000);
    data = { ...snapshot, pools: [], tokens: [] };
    read(block(2, 1, [live, { ...live, pool_id: "other" }]), NOW * 1000);
    expect(ticks.map((t) => [t.pool, t.price])).toEqual([
      ["pool", 31.25],
      ["pool", 31.25],
    ]);
  });

  test("base orientation, per-slot coalescing, duplicate and reordered slots", () => {
    const { ticks, send, refresh } = setup();
    send(
      block(42, null, [
        swap,
        { ...swap, token_y_post_price_usd: 31 },
        { ...swap, pool_id: "unknown" },
      ])
    );
    send(block(42, null));
    send(block(41, 40));
    expect(ticks).toEqual([
      {
        pool: "pool",
        time: NOW * 1000,
        slot: 42,
        open: 30,
        high: 31,
        low: 30,
        price: 31,
        marketPrice: 31,
        volume: null,
      },
    ]);
    refresh({
      ...snapshot,
      pools: [{ ...snapshot.pools[0], base: "b", quote: "a" }],
    });
    send(block(43, 42));
    expect(ticks[1].price).toBe(0.99);
  });

  test("keeps ordered pool OHLC and USD volume independent of the market mark", () => {
    const { ticks, send, refresh } = setup();
    refresh({
      ...snapshot,
      pools: [...snapshot.pools, { ...snapshot.pools[0], address: "other" }],
    });
    const trade = {
      ...swap,
      token_x_id: "a",
      token_y_id: "b",
      token_x_post_price_usd: 32.5,
      token_y_price_usd: 1,
      price_per_token: 0.031,
      value_usd: 2.5,
    };
    send(
      block(1, null, [
        trade,
        { ...trade, price_per_token: 0.035 },
        { ...trade, pool_id: "other", price_per_token: 0.04 },
        { ...trade, price_per_token: 0.028 },
        { ...trade, price_per_token: 0.032, token_x_post_price_usd: 33 },
      ])
    );
    expect(ticks).toHaveLength(2);
    expect(ticks[0]).toMatchObject({
      pool: "pool",
      open: 31,
      high: 35,
      low: 28,
      price: 32,
      quoteUsd: 1,
      marketPrice: 33,
      volume: 10,
    });
    expect(ticks[1]).toMatchObject({
      pool: "other",
      open: 40,
      price: 40,
      volume: 2.5,
    });
    send(block(2, 1, [trade]));
    expect(ticks[2]).toMatchObject({
      open: 31,
      high: 31,
      low: 31,
      price: 31,
      volume: 2.5,
    });
  });

  test("inverts raw quotes for base Y and honors the DLMM active bin", () => {
    const { ticks, send } = setup();
    const trade = {
      ...swap,
      dex_id: 2,
      bin_step: 20,
      token_x_price_usd: 1.5,
      price_per_token: 40,
    };
    send(block(1, null, [{ ...trade, data: '{"end_bin_id":1958}' }]));
    send(block(2, 1, [{ ...trade, data: "invalid" }]));
    send(block(3, 2, [{ ...trade, dex_id: 4, data: { end_bin_id: 0 } }]));
    expect(ticks[0].price).toBeCloseTo(1500 / 1.002 ** 1958, 8);
    expect(ticks[0].quoteUsd).toBe(1.5);
    expect(ticks[1].price).toBeCloseTo(37.5);
    expect(ticks[2].price).toBeCloseTo(37.5);
  });

  test("falls back to the post-swap mark when pool USD conversion is unavailable", () => {
    const { ticks, send, refresh } = setup();
    const trade = { ...swap, token_x_price_usd: 1, price_per_token: 40 };
    send(block(1, null, [{ ...trade, token_x_price_error: 9.99 }]));
    send(block(2, 1, [{ ...trade, price_per_token: 0 }]));
    send(block(3, 2, [{ ...trade, token_x_price_usd: null }]));
    refresh({ ...snapshot, tokens: [] });
    send(block(4, 3, [trade]));
    expect(ticks.map((tick) => tick.price)).toEqual([30, 30, 30, 30]);
    expect(ticks.every((tick) => tick.quoteUsd === undefined)).toBeTrue();
  });

  test("uses the final trade's quote in each slot and drops untrusted quotes", () => {
    const { ticks, send } = setup();
    const trade = { ...swap, token_x_price_usd: 1.1, price_per_token: 40 };
    send(block(1, null, [trade, { ...trade, token_x_price_usd: 1.2 }]));
    send(block(2, 1, [trade, { ...trade, token_x_price_usd: -1 }]));
    expect(ticks[0].quoteUsd).toBe(1.2);
    expect(ticks[1].quoteUsd).toBeUndefined();
  });

  test("never reports partial slot volume or mistakes an unavailable volume for zero", () => {
    const { ticks, send } = setup();
    const trade = { ...swap, value_usd: 5 };
    send(block(1, null, [trade, swap, trade]));
    send(block(2, 1, [{ ...trade, value_usd: null }, trade]));
    send(block(3, 2, [trade, { ...trade, value_usd: -2 }]));
    send(block(4, 3, [{ ...trade, value_usd: 0 }]));
    send(block(5, 4, [trade, { ...trade, valuation_status: 5 }]));
    expect(ticks.map((tick) => tick.volume)).toEqual([
      null,
      null,
      null,
      0,
      null,
    ]);
  });

  test("empty slots advance prev and legitimate chain skips do not imply gaps", () => {
    const { ticks, send } = setup();
    send(block(11, null, []));
    send(block(16, 11, [{ ...swap, pool_id: "unknown" }]));
    send(block(22, 16));
    expect(ticks.map((tick) => tick.slot)).toEqual([22]);
  });

  test("suspends provisional prices across a missed message until snapshot recovery", () => {
    const { ticks, send, refresh } = setup();
    send(block(1, null));
    send("invalid");
    send(block(3, 2));
    send(block(4, 3));
    expect(ticks).toHaveLength(1);
    refresh({ ...snapshot, asOf: NOW * 1000 });
    send(block(5, 4));
    expect(ticks.map((tick) => tick.slot)).toEqual([1, 5]);
  });

  test("rejects unsupported versions, wrong pairs, bad prices and lagged messages", () => {
    const { ticks, send, refresh } = setup();
    send(JSON.stringify({ ...JSON.parse(block(2, 1)), v: 2 }));
    send(
      block(1, null, [
        null,
        { ...swap, token_x_id: "wrong" },
        { ...swap, token_y_post_price_tier: 4 },
        { ...swap, valuation_status: 5 },
        { ...swap, token_y_post_price_usd: -2 },
        { ...swap, token_y_post_price_usd: null },
      ])
    );
    send(JSON.stringify({ ...JSON.parse(block(2, 1)), block_time: NOW - 75 }));
    refresh(null);
    send(block(3, 2));
    expect(ticks).toHaveLength(0);
  });
});
