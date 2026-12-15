import { expect, spyOn, test } from "bun:test";
import type { Discovery } from "@fabriq/ranchlab-contracts";
import { replay, restoreReplay } from "@fabriq/ranchlab-contracts/replay";
import { simulationResponse } from "./simulation";

const address = "A".repeat(44);
function snapshot(dex: string, binStep?: number): Discovery {
  return {
    asOf: Date.now(),
    source: "test",
    warnings: [],
    categories: [],
    tokens: ["SOL", "USDC"].map((mint) => ({
      mint,
      symbol: mint,
      name: mint,
      decimals: 6,
      logo: null,
      categories: [],
      price: null,
      change24h: null,
    })),
    pools: [
      {
        address,
        dex,
        binStep,
        base: "SOL",
        quote: "USDC",
        tvl: null,
        fees: null,
        volume: null,
        feeBps: null,
        categories: [],
      },
    ],
  };
}

test("a custom range on a full-range pool is rejected before any history reads", async () => {
  const history = await import("./simulation-history");
  const accounts = await import("./helius-history");
  using fab = spyOn(history, "loadSimulationHistory").mockRejectedValue(
    new history.InsufficientHistory("Test history unavailable.")
  );
  using helius = spyOn(accounts, "readHeliusHistory").mockRejectedValue(
    new Error("Unexpected account request")
  );
  const params = new URLSearchParams({
    pool: address,
    minutes: "60",
    capital: "1000",
    low: "50",
    high: "65",
    dex: "orca_whirlpool",
  });
  for (const dex of [
    "raydium_cpmm",
    "raydium_amm_v4",
    "pumpswap",
    "meteora_damm_v2",
    "heaven",
    "dex_999",
  ]) {
    const response = await simulationResponse(params, snapshot(dex));
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("full-range liquidity");
  }
  const orca = await simulationResponse(
    params,
    snapshot("orca_whirlpool", 32_896)
  );
  expect(orca.status).toBe(400);
  expect(
    (await simulationResponse(params, snapshot("meteora_dlmm"))).status
  ).toBe(400);
  const unbounded = new URLSearchParams({
    pool: address,
    minutes: "60",
    capital: "1000",
  });
  expect(
    (await simulationResponse(unbounded, snapshot("meteora_dlmm", 10))).status
  ).toBe(400);
  expect(fab).not.toHaveBeenCalled();
  expect(helius).not.toHaveBeenCalled();

  // Valid custom ranges and unbounded CPMM requests reach the history loader.
  expect(
    (await simulationResponse(params, snapshot("orca_whirlpool", 4))).status
  ).toBe(422);
  params.delete("low");
  params.delete("high");
  expect(
    (await simulationResponse(params, snapshot("raydium_cpmm"))).status
  ).toBe(422);
  expect(fab).toHaveBeenCalledTimes(2);
});

test("range and deposit edits reuse history while default API responses stay small", async () => {
  const history = await import("./simulation-history");
  const accounts = await import("./helius-history");
  const start = Date.UTC(2026, 11, 13, 8);
  const points = [101, 99, 105].map((price, i) => ({
    time: start + 60_000 * i,
    slot: 488_000_000 + 150 * i,
    price,
    low: price - 1,
    high: price + 1,
    volume: 400,
    fees: 40,
    tvl: 150_000,
    quoteUsd: 1,
  }));
  using fab = spyOn(history, "loadSimulationHistory").mockResolvedValue({
    start,
    end: points[2].time,
    points,
    inverted: true,
    baseDecimals: 9,
    quoteDecimals: 6,
    feeResolutionMinutes: 1,
    estimatedPriceMinutes: 0,
    hourlyFeeMinutes: 0,
  });
  using helius = spyOn(accounts, "readHeliusHistory").mockResolvedValue({
    requested: 1,
    reads: 1,
    status: "complete",
    samples: [
      {
        slot: points[0].slot,
        updatedSlot: points[0].slot - 3,
        price: 101,
        liquidity: 3000,
      },
    ],
  });
  const pool = snapshot("orca_whirlpool", 4);
  const params = new URLSearchParams({
    pool: address,
    minutes: "2",
    capital: "1000",
    low: "97",
    high: "110",
    replay: "1",
  });
  const response = await simulationResponse(params, pool);
  expect(response.status).toBe(200);
  const initial = await response.json();
  const { market, data } = restoreReplay(initial.snapshot);
  expect(market.inverted).toBe(true);
  const input = {
    pool: address,
    minutes: 2,
    capital: 1000,
    range: { low: 100, high: 102 },
  };
  const changed = replay(input, market, data);
  expect(changed.start).toBe(initial.start);
  expect(changed.end).toBe(initial.end);
  expect(changed.pnlSeries).not.toEqual(initial.pnlSeries);
  params.delete("replay");
  params.set("low", "100");
  params.set("high", "102");
  expect(await (await simulationResponse(params, pool)).json()).toEqual(
    changed
  );
  params.delete("low");
  params.delete("high");
  params.set("replay", "1");
  const fullPool = snapshot("raydium_amm_v4");
  const full = await (await simulationResponse(params, fullPool)).json();
  const restored = restoreReplay(full.snapshot);
  const deposit = replay(
    { ...input, capital: 2500.75, range: null },
    restored.market,
    restored.data
  );
  expect(deposit.range).toBeNull();
  expect(deposit.start).toBe(full.start);
  expect(deposit.end).toBe(full.end);
  expect(deposit.pnlSeries).not.toEqual(full.pnlSeries);
  params.delete("replay");
  params.set("capital", "2500.75");
  expect(await (await simulationResponse(params, fullPool)).json()).toEqual(
    deposit
  );
  expect(fab).toHaveBeenCalledTimes(1);
  expect(helius).toHaveBeenCalledTimes(1);
});
