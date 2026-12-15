import { deepEqual, equal, ok } from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

// Both pools put WSOL (mint prefix 0x069b, 9 decimals) first, then PUMP
// (0x0c45) on Orca or xSOL (0x3983) on Raydium, both with 6 decimals.
// Native price is microtokens per lamport, the inverse of the displayed
// SOL per token after decimal scaling. The exported marks are floats,
// so we reconstruct Q64.64, not original bytes.
// Reference: https://github.com/orca-so/whirlpools/tree/main/rust-sdk/core/src/math
// tick.rs (initializable ticks) and token.rs (try_get_amount_delta_a/b).
const q = 2n ** 64n;
const sqrtPrice = (solPerToken: number) =>
  BigInt(Math.round(Math.sqrt(0.001 / solPerToken) * Number(q)));
const solPrice = (p: bigint) => (0.001 * Number(q * q)) / Number(p * p);

// Walk the grid at Q128 precision. The square root multiplier is
// (10001/10000)^8 for 16 ticks and (10001/10000)^30 for 60 ticks.
function bracket(usd: number, solUsd: number, step: 16 | 60 = 16) {
  const exponent = BigInt(step / 2);
  const numerator = 10_001n ** exponent;
  const denominator = 10_000n ** exponent;
  let x = q * q;
  for (let tick = 0; tick < 443_636; tick += step) {
    const next = (x * numerator) / denominator;
    if (solPrice(next / q) * solUsd <= usd) {
      return { tick, lower: x / q, upper: next / q };
    }
    x = next;
  }
  throw new Error("Expected positive native ticks.");
}

function position(
  lower: bigint,
  upper: bigint,
  initial: bigint,
  budget: bigint
) {
  function inventory(units: bigint, p: bigint, deposit = false) {
    const bounded = limitPrice(p, lower, upper);
    const divide = (n: bigint, d: bigint) =>
      deposit ? (n + d - 1n) / d : n / d;
    return {
      lamports: divide(units * (upper - bounded) * q, upper * bounded),
      microTokens: divide(units * (bounded - lower), q),
    };
  }
  // Find the maximum integer liquidity affordable after rounding both
  // deposit legs up to native units. Withdrawals round down.
  let liquidity = 0n;
  let limit = 2n ** 128n;
  while (limit - liquidity > 1n) {
    const mid = (liquidity + limit) / 2n;
    const { lamports, microTokens } = inventory(mid, initial, true);
    if ((budget - lamports) * initial * initial >= microTokens * q * q) {
      liquidity = mid;
    } else {
      limit = mid;
    }
  }
  return {
    liquidity,
    entry: inventory(liquidity, initial, true),
    withdraw: (p: bigint) => inventory(liquidity, p),
  };
}

function near(actual: number, expected: number, tolerance = 2e-7) {
  ok(Math.abs(actual - expected) <= tolerance, `${actual} vs ${expected}`);
}

test("Orca PUMP/SOL native inventory and opening-depth fees reconcile the saved hour", () => {
  const local = new URL("../docs/example-replay.json", import.meta.url);
  const standalone = new URL(
    "../../../docs/example-replay.json",
    import.meta.url
  );
  const { input, snapshot, result } = JSON.parse(
    readFileSync(existsSync(local) ? local : standalone, "utf8")
  ).payload;
  const { market, rows, samples } = snapshot;
  equal(input.pool, "BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW");
  deepEqual(market, {
    dex: "orca_whirlpool",
    binStep: 16,
    baseDecimals: 6,
    quoteDecimals: 9,
  });
  equal(samples.length, 61);
  equal(rows.length, 6 * samples.length);
  const low = bracket(input.range.high, rows[3]);
  const high = bracket(input.range.low, rows[3]);
  deepEqual([low.tick, high.tick + 16], [31_472, 32_064]);
  near(solPrice(low.lower) * rows[3], result.effectiveRange.high, 1e-15);
  near(solPrice(high.upper) * rows[3], result.effectiveRange.low, 1e-15);
  const lp = position(
    low.lower,
    high.upper,
    sqrtPrice(samples[0].price),
    BigInt(Math.floor((input.capital * 1e9) / rows[3]))
  );
  equal(lp.liquidity, 2_920_094_820_850n);
  let solUsd = rows[3];
  let price = rows[0];
  let fees = 0n;
  let poolFees = 0;
  let changedDepth = 0;
  equal(result.pnlSeries[0].pnl, -input.costUsd);
  for (let i = 1; i <= 60; i++) {
    const offset = i * 6;
    price = rows[offset] || price;
    solUsd = rows[offset + 3] || solUsd;
    // All minute extremes are eligible, so no interpolation or TVL fallback.
    ok(sqrtPrice(rows[offset + 1] || price) < high.upper);
    ok(sqrtPrice(rows[offset + 2] || price) >= low.lower);
    const prior = samples[i - 1];
    const end = samples[i];
    equal(prior.slot, i - 1);
    equal(end.slot, i);
    ok(end.updatedSlot <= end.chainSlot);
    ok(prior.updatedSlot <= prior.chainSlot && prior.chainSlot < end.chainSlot);
    if (prior.liquidity !== end.liquidity) {
      changedDepth += 1;
    }
    // Only depth already observed at the start can earn this minute's
    // Fabriq LP fees. Accumulate in trillionths of a dollar.
    const depth = BigInt(Math.round(prior.liquidity * Math.sqrt(1e15)));
    ok(depth > 0n);
    poolFees += rows[offset + 4];
    const gross = BigInt(Math.round(rows[offset + 4] * 1e12));
    fees += (gross * lp.liquidity) / (depth + lp.liquidity);
    const exit = lp.withdraw(sqrtPrice(end.price));
    const mark = (tokens: typeof exit) =>
      solUsd *
      (Number(tokens.lamports) / 1e9 +
        (Number(tokens.microTokens) / 1e6) * end.price);
    const value = mark(exit) + Number(fees) / 1e12 - input.costUsd;
    near(value - input.capital, result.pnlSeries[i].pnl);
    if (i === 60) {
      // Continuous replay balances can differ by a few native units.
      near(Number(lp.entry.microTokens), result.entry.base * 1e6, 20);
      near(Number(lp.entry.lamports), result.entry.quote * 1e9, 2);
      near(Number(exit.microTokens), result.exit.base * 1e6, 20);
      near(Number(exit.lamports), result.exit.quote * 1e9, 2);
      near(mark(lp.entry), result.holdValue);
      near(mark(exit) - mark(lp.entry), result.impermanentLoss);
      near(value, result.finalValue);
      near(value - mark(lp.entry), result.versusHolding);
      near(value - input.capital, result.pnl);
    }
  }
  equal(changedDepth, 15);
  equal(result.inRange, 1);
  near(poolFees, result.poolFees);
  near(Number(fees) / 1e12, result.fees, 1e-9);
});

function limitPrice(p: bigint, lower: bigint, upper: bigint) {
  if (p < lower) {
    return lower;
  }
  return p > upper ? upper : p;
}

// Native Q64 sqrt prices go the other way to the displayed token price.
// Measure eligible log distance using clipped endpoints on this axis.
function eligible(a: bigint, b: bigint, lower: bigint, upper: bigint) {
  if (a === b) {
    return Number(a > lower && a <= upper);
  }
  const span = (first: bigint, last: bigint) =>
    Math.log(Number(last) / Number(first));
  return (
    span(limitPrice(a, lower, upper), limitPrice(b, lower, upper)) / span(a, b)
  );
}

type Depth = { slot: number; price: number; liquidity: number };
function accrue(fee: number, portion: number, prior: Depth, units: bigint) {
  const depth = BigInt(Math.round(prior.liquidity * Math.sqrt(1e15)));
  ok(depth > 0n);
  return (BigInt(Math.round(fee * portion * 1e12)) * units) / (depth + units);
}

function checkDay(expected: {
  file: string;
  dex: string;
  step: 16 | 60;
  pool: string;
  base: string;
  ticks: [number, number];
  liquidity: bigint;
}) {
  const path = new URL(expected.file, import.meta.url);
  const { input, result, snapshot, baseMint, quoteMint } = JSON.parse(
    readFileSync(path, "utf8")
  ).payload;
  equal(input.pool, expected.pool);
  equal(baseMint, expected.base);
  equal(quoteMint, "So11111111111111111111111111111111111111112");
  deepEqual(snapshot.market, {
    dex: expected.dex,
    binStep: expected.step,
    baseDecimals: 6,
    quoteDecimals: 9,
  });
  const rows: number[] = snapshot.rows;
  const points: Depth[] = snapshot.samples;
  equal(rows.length, 1441 * 6);
  equal(points.length, 100);
  const prices = new Map(points.map((sample) => [sample.slot, sample.price]));
  const { lower, tick: first } = bracket(
    input.range.high,
    rows[3],
    expected.step
  );
  const { upper, tick: last } = bracket(
    input.range.low,
    rows[3],
    expected.step
  );
  deepEqual([first, last + expected.step], expected.ticks);
  near(solPrice(lower) * rows[3], result.effectiveRange.high, 1e-15);
  near(solPrice(upper) * rows[3], result.effectiveRange.low, 1e-15);
  const lp = position(
    lower,
    upper,
    sqrtPrice(points[0].price),
    BigInt(Math.floor((input.capital * 1e9) / rows[3]))
  );
  equal(lp.liquidity, expected.liquidity);
  near(Number(lp.entry.microTokens), result.entry.base * 1e6, 20);
  near(Number(lp.entry.lamports), result.entry.quote * 1e9, 2);
  let price = rows[0];
  let sol = rows[3];
  let earned = 0n;
  let peak = input.capital;
  let worst = input.costUsd / input.capital;
  let timeInRange = 0;
  let partial = 0;
  let total = 0;
  const values = [-input.costUsd];
  for (let t = 1; t <= 1440; t++) {
    const i = t * 6;
    price = rows[i] || price;
    sol = rows[i + 3] || sol;
    const portion = eligible(
      sqrtPrice(rows[i + 2] || price),
      sqrtPrice(rows[i + 1] || price),
      lower,
      upper
    );
    partial += Number(portion > 0 && portion < 1);
    timeInRange += portion;
    const prior = points.findLast((p) => p.slot < t);
    ok(prior);
    earned += accrue(rows[i + 4], portion, prior, lp.liquidity);
    const mark = prices.get(t) ?? price;
    const { lamports, microTokens } = lp.withdraw(sqrtPrice(mark));
    const principal =
      (Number(lamports) / 1e9 + (mark * Number(microTokens)) / 1e6) * sol;
    total = principal + Number(earned) / 1e12 - input.costUsd;
    peak = Math.max(total, peak);
    worst = Math.max(worst, 1 - total / peak);
    values.push(total - input.capital);
    if (t === 1440) {
      near(Number(microTokens), result.exit.base * 1e6, 20);
      near(Number(lamports), result.exit.quote * 1e9, 2);
      const held =
        (Number(lp.entry.lamports) / 1e9 +
          (mark * Number(lp.entry.microTokens)) / 1e6) *
        sol;
      near(held, result.holdValue);
      near(principal - held, result.impermanentLoss);
      near(total - held, result.versusHolding);
      near(total - input.capital, result.pnl);
    }
  }
  near(timeInRange / 1440, result.inRange, 1e-9);
  near(worst, result.maxDrawdown, 1e-9);
  near(Number(earned) / 1e12, result.fees, 1e-8);
  near(total, result.finalValue);
  for (const point of result.pnlSeries) {
    near(values[(point.time - snapshot.start) / 60_000], point.pnl);
  }
  return { partial, timeInRange };
}

test("Orca PUMP/SOL native-unit replay of all 1440 minutes reconciles partial crossings and drawdown", () => {
  const { partial } = checkDay({
    file: "./fixtures/data/pump-day.json",
    dex: "orca_whirlpool",
    step: 16,
    pool: "BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW",
    base: "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn",
    ticks: [31_424, 31_984],
    liquidity: 3_029_244_608_356n,
  });
  ok(partial > 0);
});

test("Raydium CLMM xSOL/SOL native-unit replay reconciles all 1440 minutes on the 60-tick grid", () => {
  const { partial, timeInRange } = checkDay({
    file: "./fixtures/data/xsol-day.json",
    dex: "raydium_clmm",
    step: 60,
    pool: "Gc7JmCgTDyE54ux1GnchJtgLMHyQfgcEMFqwiittVdXS",
    base: "4sWNB8zGWHkh6UnmwiEtzNxL4XrN7uK9tosbESbJFfVs",
    ticks: [17_460, 19_440],
    liquidity: 433_509_781_114n,
  });
  equal(partial, 0);
  equal(timeInRange, 1440);
});
