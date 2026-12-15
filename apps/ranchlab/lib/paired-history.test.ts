import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import {
  type Candle,
  intervalMs,
  type PoolCandles,
} from "@fabriq/ranchlab-contracts";
import {
  type ReplaySnapshot,
  replay,
  restoreReplay,
} from "@fabriq/ranchlab-contracts/replay";
import {
  coverageAtFees,
  type PairedMove,
  pairedMoves,
  pairedOutcomes,
  SOL_MARKET,
} from "./paired-history";

const market = { address: "token-pool", base: "mint", quote: SOL_MARKET.base };
const midnight = Date.UTC(2026, 11, 13);
const start = midnight + 20 * intervalMs["1h"];
const ago = (days: number) => midnight - days * intervalMs["1d"];

function traded(days: number, close: number): Candle {
  return {
    time: ago(days),
    open: close,
    high: close,
    low: close,
    close,
    volume: 1,
  };
}
function feed(bars: Candle[], sol = false): PoolCandles {
  const { address, base } = sol ? SOL_MARKET : market;
  return {
    pool: address,
    base,
    bars,
    interval: "1d",
    source: "CoinGecko",
    fetchedAt: midnight,
  };
}

test("paired closes align by UTC day across independent pages and round signed returns to eight places", () => {
  const page = feed([traded(1, 2), traded(2, 3), traded(3, 2), traded(0, 99)]);
  const sol = feed(
    [traded(3, 30), traded(2, 20), traded(1, 21), traded(0, 11)],
    true
  );
  const expected = [
    { day: ago(2), base: 0.5, quote: -0.333_333_33 },
    { day: ago(1), base: -0.333_333_33, quote: 0.05 },
  ];
  deepEqual(pairedMoves(page, sol, market, start), expected);
  deepEqual(pairedMoves(page, sol, market, midnight), expected);
});

test("only returns on the prior 180 complete days qualify, with one earlier denominator", () => {
  const bars = Array.from({ length: 186 }, (_, i) => traded(i - 1, 2));
  const moves = pairedMoves(feed(bars), feed(bars, true), market, start);
  equal(moves.length, 180);
  deepEqual(moves[0], { day: ago(180), base: 0, quote: 0 });
  equal(moves.at(-1)?.day, ago(1));
});

test("paired horizon returns compare simultaneous closes N traded days apart and skip interim gaps", () => {
  const bars = Array.from({ length: 182 }, (_, i) => traded(i, 100));
  const token = feed(bars);
  const sol = feed(
    bars.map((bar) => ({ ...bar })),
    true
  );
  bars[0] = traded(0, 1);
  bars[8] = traded(8, 200);
  sol.bars[8] = traded(8, 80);
  const week = pairedMoves(token, sol, market, {
    entry: start,
    minutes: 10_080,
  });
  equal(week.length, 174);
  deepEqual(week.at(-1), { day: ago(1), days: 7, base: -0.5, quote: 0.25 });
  deepEqual(
    week,
    pairedMoves(token, sol, market, { entry: start, minutes: 8641 })
  );
  const month = pairedMoves(token, sol, market, {
    entry: start,
    minutes: 43_200,
  });
  equal(month.length, 151);
  equal(month[0].day, ago(151));
  equal(month.at(-1)?.day, ago(1));
  sol.bars[60].volume = 0;
  const missing = pairedMoves(token, sol, market, {
    entry: start,
    minutes: 43_200,
  });
  equal(missing.length, 120);
  ok(!missing.some((row) => row.day >= ago(60) && row.day <= ago(30)));
});

test("missing or invalid marks on either asset remove both affected returns", () => {
  const missing = [traded(4, 10), traded(3, 11), traded(1, 12)];
  const good = [...missing, traded(2, 8)];
  const expected = [{ day: ago(3), base: 0.1, quote: 0.1 }];
  for (const problem of [
    missing,
    [...missing, { ...traded(2, 8), volume: 0 }],
    [...missing, { ...traded(2, 8), time: ago(2) + 1 }],
    [...missing, { ...traded(2, 8), high: 7 }],
    [...missing, traded(2, Number.NaN)],
    [...good, traded(2, 9)],
    [traded(2, 9), ...good],
  ]) {
    deepEqual(
      pairedMoves(feed(problem), feed(good, true), market, start),
      expected
    );
    deepEqual(
      pairedMoves(feed(good), feed(problem, true), market, start),
      expected
    );
  }
});

test("both sources must match the market, SOL mint, daily resolution and entry cutoff", () => {
  const bars = [traded(2, 1), traded(1, 2)];
  const token = feed(bars);
  const sol = feed(bars, true);
  for (const bad of [
    { source: "GeckoTerminal" as const },
    { interval: "1h" as const },
    { pool: "elsewhere" },
    { base: "elsewhere" },
    { fetchedAt: midnight - 1 },
    { fetchedAt: Number.NaN },
  ]) {
    deepEqual(pairedMoves({ ...token, ...bad }, sol, market, start), []);
    deepEqual(pairedMoves(token, { ...sol, ...bad }, market, start), []);
  }
  deepEqual(pairedMoves(token, sol, { ...market, quote: "USDC" }, start), []);
  deepEqual(
    pairedMoves(sol, sol, { ...SOL_MARKET, quote: SOL_MARKET.base }, start),
    []
  );
  deepEqual(pairedMoves(token, sol, market, Number.NaN), []);
});

function fixture(bins = false) {
  const snapshot: ReplaySnapshot = {
    version: 1,
    start,
    end: start + 60_000,
    market: {
      dex: bins ? "meteora_dlmm" : "orca_whirlpool",
      baseDecimals: 6,
      quoteDecimals: 6,
      binStep: bins ? 10 : undefined,
    },
    rows: [1, 0, 0, 100, 0, 90_000, 1, 0, 0, 100, 100, 90_000],
    samples: [
      { slot: 0, price: 1, liquidity: 80, binValue: 1, binBaseFraction: 0.8 },
    ],
    estimatedPriceMinutes: 0,
    hourlyFeeMinutes: 0,
    requested: 1,
    status: "complete",
  };
  const source = restoreReplay(snapshot);
  const result = replay(
    {
      pool: market.address,
      capital: 1000,
      costUsd: 1.65,
      minutes: 1,
      range: { low: 25, high: 400 },
    },
    source.market,
    source.data
  );
  return { result, snapshot };
}

function move(base: number, quote: number, days = 1): PairedMove {
  return { base, quote, day: ago(days) };
}

test("the new native ratio sets inventory, then both sides use their simultaneous USD closes", () => {
  const { result, snapshot } = fixture();
  deepEqual(result.entry, { base: 5, quote: 5 });
  ok(result.fees > 0);
  // At $80 / $125 the ratio is 0.64. With roots 0.5 to 2 and L=10,
  // the LP holds 7.5 base and 3 SOL, worth $975. Holding is worth $1,025.
  const down = move(-0.2, 0.25);
  const inside = pairedOutcomes(result, snapshot, [down], 26.65);
  ok(inside);
  const { breakEvenFees, ...observation } = inside.tail;
  deepEqual(observation, { ...down, loss: 26.65, holdLoss: 0 });
  ok(Math.abs(breakEvenFees - 51.65) < 1e-10);
  equal(inside?.exceeded, 0);
  // The price ratio exceeds 4, leaving only 15 SOL at $30 per SOL.
  const crossing = move(0.3, -0.7);
  const outside = pairedOutcomes(result, snapshot, [crossing], 100);
  equal(outside?.worst.loss, 551.65);
  equal(outside?.worst.holdLoss, 200);
  equal(outside?.exceeded, 1);
  const hurdles = pairedOutcomes(
    result,
    snapshot,
    [crossing, { ...down, day: ago(2) }, move(0.5, 0.5, 3)],
    100
  );
  deepEqual(
    hurdles?.feeHurdles.map((n) => n.toFixed(2)),
    ["1.65", "51.65", "351.65"]
  );
});

test("equal token moves preserve the opening mix even for a nonuniform active bin", () => {
  for (const bins of [false, true]) {
    const { result, snapshot } = fixture(bins);
    const moves = [move(-0.1, -0.1), move(0.2, 0.2, 2), move(0, 0, 3)];
    const outcomes = pairedOutcomes(result, snapshot, moves, 1.65);
    deepEqual(outcomes?.losses, [0, 1.65, 101.65]);
    equal(outcomes?.worst.holdLoss, 100);
    equal(outcomes?.exceeded, 1);
  }
});

test("a multi-day paired loss charges the round trip once and refuses a daily return", () => {
  const { result, snapshot } = fixture();
  const minutes = 10_080;
  const end = start + minutes * 60_000;
  const hold = { ...result, minutes, end };
  const capture = { ...snapshot, end };
  const down = move(-0.2, 0.25);
  const weekly = pairedOutcomes(hold, capture, [{ ...down, days: 7 }], 25);
  equal(weekly?.days, 7);
  equal(weekly?.worst.loss, 26.65);
  const series = Array.from({ length: 20 }, (_, index) => ({
    ...move(index < 10 ? -0.2 : 0.25, 0.25, index + 1),
    days: 7,
  }));
  const scenario = coverageAtFees(hold, capture, series, 50);
  equal(scenario?.covered, 10);
  equal(scenario?.tail.toFixed(2), "51.65");
  equal(scenario?.median.toFixed(2), "26.65");
  equal(coverageAtFees(hold, capture, series.slice(1), 50), undefined);
  equal(
    coverageAtFees(
      { ...hold, minutes: minutes - 1 },
      { ...capture, end: end - 60_000 },
      series,
      50
    ),
    undefined
  );
  equal(coverageAtFees(hold, capture, series, Number.NaN), undefined);
  equal(pairedOutcomes(hold, capture, [down], 25), undefined);
  equal(
    pairedOutcomes(hold, capture, [{ ...down, days: 7, day: ago(175) }], 25),
    undefined
  );
});

test("loss ranks preserve paired dates and benchmark values without sorting the caller's moves", () => {
  const { result, snapshot } = fixture();
  const moves = Array.from({ length: 20 }, (_, i) =>
    move(-i / 100, -i / 100, i + 1)
  ).reverse();
  const outcomes = pairedOutcomes(result, snapshot, moves, 101.65);
  equal(outcomes?.total, 20);
  equal(outcomes?.medianLoss, 96.65);
  equal(outcomes?.exceeded, 9);
  deepEqual(outcomes?.tail, {
    ...move(-0.18, -0.18, 19),
    loss: 181.65,
    holdLoss: 180,
    breakEvenFees: 1.65,
  });
  equal(outcomes?.worst.day, ago(20));
  equal(moves[0].day, ago(20));
});

test("inconsistent captures, post-entry returns, invalid ratios and duplicate dates are rejected", () => {
  const { result, snapshot } = fixture();
  const one = move(-0.05, 0.05);
  for (const bad of [
    [],
    [one, one],
    [move(0, 0, 0)],
    [move(0, 0, 181)],
    [move(0, 0, 1.2)],
    [move(-1, 0)],
    [move(0, -1)],
    [move(Number.NaN, 0)],
  ]) {
    equal(pairedOutcomes(result, snapshot, bad, 25), undefined);
  }
  equal(pairedOutcomes(result, snapshot, [one], -1), undefined);
  equal(
    pairedOutcomes(result, { ...snapshot, start: 0 }, [one], 25),
    undefined
  );
  equal(
    pairedOutcomes({ ...result, entryPrice: 112 }, snapshot, [one], 25),
    undefined
  );
  equal(
    pairedOutcomes({ ...result, costUsd: 1100 }, snapshot, [one], 25),
    undefined
  );
  equal(pairedOutcomes(result, fixture(true).snapshot, [one], 25), undefined);
});
