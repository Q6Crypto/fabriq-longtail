import { deepEqual, equal, ok } from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";

// Independent PUMP/SOL fixture benchmark. Orca's native order is WSOL (mint
// prefix 0x069b), PUMP (0x0c45), the inverse of the displayed price. The
// exported marks are floats, so we reconstruct Q64.64, not original bytes.
// Reference: https://github.com/orca-so/whirlpools/tree/main/rust-sdk/core/src/math
// tick.rs (initializable ticks) and token.rs (try_get_amount_delta_a/b).
const q = 2n ** 64n;
const sqrtPrice = (solPerPump: number) =>
  BigInt(Math.round(Math.sqrt(0.001 / solPerPump) * Number(q)));
const solPrice = (p: bigint) => (0.001 * Number(q * q)) / Number(p * p);

// Walk the grid at Q128 precision. A 16-tick step multiplies the square
// root by (10001/10000)^8. USD per PUMP decreases as native ticks rise.
function bracket(usd: number, solUsd: number) {
  let x = q * q;
  for (let tick = 0; tick < 443_636; tick += 16) {
    const next = (x * 10_001n ** 8n) / 10_000n ** 8n;
    if (solPrice(next / q) * solUsd <= usd) {
      return { tick, lower: x / q, upper: next / q };
    }
    x = next;
  }
  throw new Error("Expected positive PUMP/SOL ticks.");
}

function position(
  lower: bigint,
  upper: bigint,
  initial: bigint,
  budget: bigint
) {
  function inventory(units: bigint, p: bigint, deposit = false) {
    ok(lower <= p && p < upper);
    const divide = (n: bigint, d: bigint) =>
      deposit ? (n + d - 1n) / d : n / d;
    return {
      lamports: divide(units * (upper - p) * q, upper * p),
      microPump: divide(units * (p - lower), q),
    };
  }
  // Find the maximum integer liquidity affordable after rounding both
  // deposit legs up to native units. Withdrawals round down.
  let liquidity = 0n;
  let limit = 2n ** 128n;
  while (limit - liquidity > 1n) {
    const mid = (liquidity + limit) / 2n;
    const { lamports, microPump } = inventory(mid, initial, true);
    if ((budget - lamports) * initial * initial >= microPump * q * q) {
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
        (Number(tokens.microPump) / 1e6) * end.price);
    const value =
      mark(exit) + Number(fees) / 1e12 - (i === 60 ? input.costUsd : 0);
    near(value - input.capital, result.pnlSeries[i].pnl);
    if (i === 60) {
      // Continuous replay balances can differ by a few native units.
      near(Number(lp.entry.microPump), result.entry.base * 1e6, 20);
      near(Number(lp.entry.lamports), result.entry.quote * 1e9, 2);
      near(Number(exit.microPump), result.exit.base * 1e6, 20);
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
