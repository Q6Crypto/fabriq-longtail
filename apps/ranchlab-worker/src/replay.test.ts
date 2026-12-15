import { expect, test } from "bun:test";
import type { PriceRange, SimulationInput } from "@fabriq/ranchlab-contracts";
import { openPosition, overlap } from "@fabriq/ranchlab-contracts/position";
import {
  type PositionMarket,
  type ReplayData,
  replay,
} from "@fabriq/ranchlab-contracts/replay";
import type { AccountSample } from "./helius-history";
import type { SimulationPoint } from "./simulation-history";

const orca: PositionMarket = {
  dex: "orca_whirlpool",
  baseDecimals: 6,
  quoteDecimals: 6,
};
const full: PositionMarket = { ...orca, dex: "raydium_cpmm" };
const range = { low: 0.25, high: 4 };
const start = Date.UTC(2026, 11, 10);

function mark(
  minute: number,
  price: number,
  changes: Partial<SimulationPoint> = {}
): SimulationPoint {
  return {
    time: start + minute * 60_000,
    slot: 480_000_000 + minute * 150,
    price,
    low: price,
    high: price,
    quoteUsd: 1,
    fees: 0,
    volume: 0,
    tvl: 9000,
    ...changes,
  };
}
function sample(
  minute: number,
  liquidity: number | null,
  price = 1
): AccountSample {
  const { slot } = mark(minute, price);
  return { slot, updatedSlot: slot - 1, liquidity, price };
}
function fixture(
  points: SimulationPoint[],
  samples: AccountSample[] = []
): ReplayData {
  const minutes = points.length - 1;
  return {
    history: {
      points,
      start,
      end: start + minutes * 60_000,
      feeResolutionMinutes: 1,
      estimatedPriceMinutes: 0,
      hourlyFeeMinutes: 0,
      baseDecimals: 6,
      quoteDecimals: 6,
    },
    helius: {
      requested: samples.length,
      reads: samples.length,
      samples,
      status: samples.length ? "complete" : "unsupported",
    },
  };
}
function input(
  bounds: PriceRange | null,
  minutes = 1,
  capital = 1000
): SimulationInput {
  return { pool: "test-pool", range: bounds, minutes, capital };
}

test("flat minute fees follow native [lower,upper) ticks through inversion and USD round trips", () => {
  for (const inverted of [false, true]) {
    const market = {
      ...orca,
      baseDecimals: inverted ? 6 : 9,
      quoteDecimals: inverted ? 9 : 6,
      binStep: 16,
      inverted,
    };
    const quoteUsd = 57.91;
    const native = (tick: number) => 1000 * 1.0001 ** tick;
    const price = (tick: number) =>
      inverted ? 1 / native(tick) : native(tick);
    const endpoints = [price(31_424), price(31_984)];
    const bounds = {
      low: Math.min(...endpoints) * quoteUsd,
      high: Math.max(...endpoints) * quoteUsd,
    };
    for (const [tick, expected] of [
      [31_423, 0],
      [31_424, 1],
      [31_425, 1],
      [31_983, 1],
      [31_984, 0],
      [31_985, 0],
    ] as const) {
      const data = fixture([
        mark(0, price(31_704), { quoteUsd }),
        mark(1, price(tick), { quoteUsd, fees: 10 }),
      ]);
      const result = replay(input(bounds), market, data);
      expect(result.inRange).toBe(expected);
      expect(result.fees > 0).toBe(expected === 1);
    }
  }
  expect(overlap({ low: 1, high: 4 }, 0.5, 8, true)).toBeCloseTo(0.5, 10);
});

test("verified zero active liquidity excludes fees even with TVL", () => {
  const data = fixture(
    [mark(0, 1), mark(1, 1, { fees: 10 })],
    [sample(0, 0), sample(1, 0)]
  );
  const result = replay(input(range), orca, data);
  expect(result.fees).toBe(0);
  expect(result.coverage.tvlFeeShare).toBe(0);
  expect(result.coverage.missingFeesUsd).toBe(10);
});

test("drawdown uses each minute's net equity before the curve is downsampled", () => {
  const points = Array.from({ length: 1441 }, (_, i) =>
    mark(i, i === 2 ? 4 : 1)
  );
  const result = replay(
    { ...input(null, 1440), costUsd: 3.25 },
    full,
    fixture(points)
  );
  expect(result.finalValue).toBe(996.75);
  expect(result.breakEvenFees).toBe(3.25);
  expect(result.maxDrawdownUsd).toBe(1000);
  expect(result.maxDrawdown).toBeCloseTo(1000 / 1996.75, 10);
  expect(result.pnlSeries[0].pnl).toBe(-3.25);
  expect(result.pnlSeries[1].pnl).toBe(-3.25);
  expect(result.pnlSeries[2].pnl).toBe(996.75);
  expect(result.pnlSeries.at(-1)?.pnl).toBe(-3.25);
});

test("a profitable exit cannot hide the initial drawdown from round-trip costs", () => {
  const data = fixture([
    mark(0, 1),
    mark(1, 1, { fees: 100 }),
    mark(2, 1, { fees: 100 }),
    mark(3, 1),
  ]);
  const order = { ...input(null, 3), costUsd: 7.15 };
  const result = replay(order, full, data);
  expect(result.fees).toBe(20);
  expect(result.pnlSeries[0].pnl).toBe(-7.15);
  expect(result.pnlSeries[1].pnl).toBeCloseTo(2.85, 10);
  expect(result.pnlSeries[2].pnl).toBeCloseTo(12.85, 10);
  expect(result.pnlSeries[3].pnl).toBe(result.pnlSeries[2].pnl);
  expect(result.pnlSeries[3].pnl).toBe(result.pnl);
  expect(result.maxDrawdownUsd).toBeCloseTo(7.15, 10);
  expect(result.maxDrawdown).toBeCloseTo(7.15 / 1000, 10);

  // Previously downloaded files mixed gross interim and net close marks.
  const old = replay(order, full, data, { legacyCloseCosts: true });
  expect(old.pnlSeries.map((p) => p.pnl)).toEqual([0, 10, 20, result.pnl]);
  expect(old.maxDrawdown).toBeCloseTo(7.15 / 1020, 10);
});

test("a flat replay reserves one round trip even when costs consume the deposit", () => {
  const result = replay(
    { ...input(null, 2), costUsd: 1000 },
    full,
    fixture([mark(0, 1), mark(1, 1), mark(2, 1)])
  );
  expect(result.pnlSeries.map((p) => p.pnl)).toEqual([-1000, -1000, -1000]);
  expect(result.maxDrawdown).toBe(1);
  expect(result.maxDrawdownUsd).toBe(1000);
  expect(result.finalValue).toBe(0);
});

test("full-range LP keeps the product constant and loses 20% against holding on either fourfold move", () => {
  for (const [price, base, quote, hold, final] of [
    [4, 250, 1000, 2500, 2000],
    [0.25, 1000, 250, 625, 500],
  ]) {
    const result = replay(
      input(null),
      full,
      fixture([mark(0, 1), mark(1, price)])
    );
    expect(result.entry).toEqual({ base: 500, quote: 500 });
    expect(result.exit).toEqual({ base, quote });
    expect(result.holdValue).toBe(hold);
    expect(result.finalValue).toBe(final);
    expect(result.pnl).toBe(final - 1000);
    expect(result.pnlSeries).toEqual([
      { time: start, pnl: 0 },
      { time: result.end, pnl: result.pnl },
    ]);
    expect(result.impermanentLoss / hold).toBeCloseTo(-0.2, 10);
  }
});

test("a concentrated position becomes single-sided at either boundary and stays inactive beyond it", () => {
  for (const [price, base, quote, hold, principal] of [
    [9, 0, 1500, 5000, 1500],
    [0.0625, 1500, 0, 531.25, 93.75],
  ]) {
    const result = replay(
      input(range),
      orca,
      fixture([mark(0, 1), mark(1, price, { fees: 100 })])
    );
    expect(result.entry).toEqual({ base: 500, quote: 500 });
    expect(result.exit).toEqual({ base, quote });
    expect(result.impermanentLoss).toBe(principal - hold);
    expect(result.pnl).toBe(principal - 1000);
    expect(result.inRange).toBe(0);
    expect(result.fees).toBe(0);
  }
});

test("USD bounds use entry quote USD, while both LP and hold baskets use exit quote USD", () => {
  const data = fixture(
    [mark(0, 1.1, { quoteUsd: 2 }), mark(1, 3.9, { quoteUsd: 3 })],
    [sample(0, 1000, 1), sample(1, 1000, 4)]
  );
  const result = replay(input({ low: 0.5, high: 8 }), orca, data);
  expect(result.entryPrice).toBe(2);
  expect(result.exitPrice).toBe(12);
  expect(result.entry).toEqual({ base: 250, quote: 250 });
  expect(result.exit).toEqual({ base: 0, quote: 750 });
  expect(result.finalValue).toBe(2250);
  expect(result.holdValue).toBe(3750);
  expect(result.impermanentLoss).toBe(-1500);
});

test("only the opening slot's depth earns each minute's fees, including partially in-range minutes", () => {
  const bounds = { low: 1, high: 4 };
  expect(overlap(bounds, 1, 1)).toBe(1);
  expect(overlap(bounds, 4, 4)).toBe(0);
  expect(overlap(bounds, 0.5, 8)).toBeCloseTo(0.5, 10);
  // A $1,000 one-sided deposit at 1 has L = 2,000. Half of the first
  // minute crosses the range with 50% share. The second has 25% share.
  const data = fixture(
    [
      mark(0, 1),
      mark(1, 1, { low: 0.5, high: 8, fees: 60 }),
      mark(2, 1, { fees: 60 }),
    ],
    [sample(2, 1), sample(0, 2000), sample(1, 6000)]
  );
  const result = replay(input(bounds, 2), orca, data);
  expect(result.inRange).toBeCloseTo(0.75, 10);
  expect(result.poolFees).toBe(120);
  expect(result.fees).toBeCloseTo(30, 10);
  expect(result.pnl).toBeCloseTo(30, 10);
  expect(result.helius.depthSamples).toBe(3);
  expect(result.coverage.tvlFeeShare).toBe(0);
  expect(result.pnlSeries.map((p) => p.pnl)).toEqual([0, 15, 30]);
});

test("the position engine rejects custom bounds for full-range and unknown pools", () => {
  for (const dex of ["raydium_cpmm", "pumpswap", "dex_999"]) {
    const market = { ...full, dex, binStep: 1 };
    expect(() =>
      openPosition({ market, range, price: 1, capital: 1000 })
    ).toThrow(RangeError);
  }
});

test("full-range-only Orca pools accept unbounded positions and reject a custom range", () => {
  const market = { ...orca, binStep: 32_896 };
  const args = { market, price: 1, capital: 1000 };
  expect(openPosition({ ...args, range: null }).model).toBe("full");
  expect(() => openPosition({ ...args, range })).toThrow(RangeError);
});

test("unsupported accounts fall back to recorded TVL and disclose missing depth", () => {
  const data = fixture([
    mark(0, 1),
    mark(1, 1, { fees: 100 }),
    mark(2, 1, { fees: 50, tvl: null }),
  ]);
  const result = replay(input(null, 2), { ...full, dex: "heaven" }, data);
  expect(result.model).toBe("full");
  expect(result.effectiveRange).toBeNull();
  expect(result.helius.status).toBe("unsupported");
  expect(result.fees).toBe(10);
  expect(result.coverage.tvlFeeShare).toBeCloseTo(2 / 3, 10);
  expect(result.coverage.missingFeesUsd).toBe(50);
  expect(result.pnlSeries.map((p) => p.pnl)).toEqual([0, 10, 10]);
});

test("a future sample cannot replace a missing starting observation", () => {
  const data = fixture([mark(0, 1), mark(1, 1, { fees: 100 })], [sample(1, 1)]);
  const result = replay(input(null), full, data);
  expect(result.coverage.tvlFeeShare).toBe(1);
  expect(result.fees).toBe(10);
});

test("ticks snap outward in raw token units with unequal decimals and conserve the deposit", () => {
  const next = openPosition({
    market: { ...orca, baseDecimals: 9, binStep: 4 },
    price: 1000,
    capital: 1000,
    range: { low: 1000 * 1.0001 ** -3, high: 1000 * 1.0001 ** 5 },
  });
  expect(next.bounds.low).toBeCloseTo(1000 * 1.0001 ** -4, 9);
  expect(next.bounds.high).toBeCloseTo(1000 * 1.0001 ** 8, 9);
  expect(next.entry.base * 1000 + next.entry.quote).toBeCloseTo(1000, 8);
});

test("a narrow range straddling a widely spaced tick never collapses to zero width", () => {
  const next = openPosition({
    market: { ...orca, binStep: 16_384 },
    price: 1,
    capital: 1000,
    range: { low: 0.999_999_999_9, high: 1.000_000_000_1 },
  });
  expect(next.bounds.low).toBeLessThan(1);
  expect(next.bounds.high).toBeGreaterThan(1);
  expect(next.entry.base + next.entry.quote).toBeCloseTo(1000, 8);
});

test("tiny token prices retain the original investment and do not accrue IL at unchanged prices", () => {
  const price = 1.2e-14;
  const result = replay(
    input({ low: 1e-14, high: 1.4e-14 }),
    { ...orca, binStep: 8 },
    fixture([mark(0, price), mark(1, price)])
  );
  expect(result.entry.base * price + result.entry.quote).toBeCloseTo(1000, 8);
  expect(result.impermanentLoss).toBeCloseTo(0, 8);
  expect(result.pnl).toBeCloseTo(0, 8);
});

test("DLMM values each bin at its own price and shares fees only with its active bin", () => {
  const market = { ...orca, dex: "meteora_dlmm", binStep: 100 };
  const bounds = { low: 1 / 1.01, high: 1.01 };
  // Each bin gets 100 quote. The lower bin is all quote, the middle is
  // 25% base, and the upper bin is base bought at 1.01 per token.
  const base = 25 + 100 / 1.01;
  const capital = base + 175;
  const data = fixture(
    [mark(0, 1), mark(1, 1, { fees: 40 }), mark(2, 1.01)],
    [
      { ...sample(0, null), binValue: 300, binBaseFraction: 0.25 },
      { ...sample(2, null, 1.01), binValue: 500, binBaseFraction: 0.5 },
    ]
  );
  const result = replay(input(bounds, 2, capital), market, data);
  expect(result.model).toBe("bins");
  expect(result.entry.base).toBeCloseTo(base, 8);
  expect(result.entry.quote).toBeCloseTo(175, 8);
  expect(result.exit.base).toBeCloseTo(50 / 1.01, 8);
  expect(result.exit.quote).toBeCloseTo(250, 8);
  expect(result.fees).toBeCloseTo(10, 8);
  expect(result.impermanentLoss).toBeCloseTo(-0.25, 8);
  expect(result.finalValue).toBeCloseTo(310, 8);
  expect(result.pnlSeries[1].pnl).toBeCloseTo(10, 8);
  expect(result.pnlSeries.at(-1)?.pnl).toBe(result.pnl);
  expect(result.pnl).toBeCloseTo(
    result.holdValue - capital + result.impermanentLoss + result.fees,
    8
  );
});

test("the curve marks LP inventory, including IL, at each minute's own pool and quote prices", () => {
  // The opening inventory is 500 of each token. At P=4 the LP is entirely
  // quote (1,500), while holding those same tokens would be worth 2,500.
  const data = fixture([
    mark(0, 1),
    mark(1, 4),
    mark(2, 0.25, { quoteUsd: 2 }),
    mark(3, 1),
  ]);
  const result = replay(input(range, 3), orca, data);
  expect(result.pnlSeries).toEqual([
    { time: start, pnl: 0 },
    { time: start + 60_000, pnl: 500 },
    { time: start + 120_000, pnl: -250 },
    { time: result.end, pnl: 0 },
  ]);
});

test("sample prices apply at matching slots only, fees accrue through flat and inactive minutes", () => {
  const data = fixture(
    [
      mark(0, 1),
      mark(1, 1, { fees: 10 }),
      mark(2, 1),
      mark(3, 1),
      mark(4, 9, { fees: 100 }),
      mark(5, 1, { fees: 5 }),
    ],
    [sample(0, 1000), sample(2, 4000, 4)]
  );
  const result = replay(input(range, 5), orca, data);
  expect(result.pnlSeries.map((p) => p.pnl)).toEqual([0, 5, 505, 5, 505, 6]);
  expect(result.pnlSeries.at(-1)?.pnl).toBe(result.pnl);
});

test("rounding noise cannot move the extrema of a flat chart bucket", () => {
  const minutes = 1440;
  const data = fixture(
    Array.from({ length: minutes + 1 }, (_, i) =>
      mark(i, 1, { quoteUsd: i === 2 ? 1 - Number.EPSILON : 1 })
    )
  );
  const order = input(null, minutes);
  const stable = replay(order, full, data);
  expect(stable.pnlSeries.slice(1, 3).map((p) => p.time)).toEqual([
    mark(1, 1).time,
    mark(6, 1).time,
  ]);
  expect(stable.maxDrawdown).toBeGreaterThan(0);
  const old = replay(order, full, data, { legacyPlot: true });
  expect(old.pnlSeries[1].time).toBe(mark(2, 1).time);
  expect(stable.maxDrawdown).toBe(old.maxDrawdown);
});

test("30 days retain brief highs and lows in order, including the final partial bucket", () => {
  const minutes = 43_200;
  const prices = new Map([
    [4, 4],
    [5, 0.25],
    [minutes - 2, 0.0625],
    [minutes - 1, 9],
    [minutes, 4],
  ]);
  const data = fixture(
    Array.from({ length: minutes + 1 }, (_, i) => mark(i, prices.get(i) ?? 1))
  );
  const result = replay(input(null, minutes), full, data);
  const series = result.pnlSeries;
  expect(series.length).toBeLessThanOrEqual(500);
  expect(series[0]).toEqual({ time: result.start, pnl: 0 });
  expect(series.at(-1)).toEqual({ time: result.end, pnl: result.pnl });
  expect(series.every((p, i) => !i || p.time > series[i - 1].time)).toBeTrue();
  expect(series.filter((p) => p.pnl !== 0).map((p) => p.pnl)).toEqual([
    1000, -500, -750, 2000, 1000,
  ]);
});
