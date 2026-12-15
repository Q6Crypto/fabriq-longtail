import type { SimulationResult } from "@fabriq/ranchlab-contracts";
import { dayBook } from "./day-book";
import { accountBytes } from "./day-retention";
import accounts from "./orca-day.json";

// Fixed PUMP/SOL evidence only. The addresses, grid, mints,
// byte layout and the replay slots are checked in orca-day.test.ts.
const q64 = 2 ** 64;
function u128(view: DataView, at: number) {
  return (
    view.getBigUint64(at, true) + view.getBigUint64(at + 8, true) * 2n ** 64n
  );
}
function endpoint(index: number) {
  const pool = accountBytes(accounts[index].bytes);
  const ticks = accountBytes(accounts[index + 1].bytes);
  const first = ticks.getInt32(8, true);
  const step = pool.getUint16(41, true);
  const outside = new Map<number, [bigint, bigint]>();
  let offset = 60;
  for (let i = 0; i < 88; i++) {
    if (ticks.getUint8(offset) === 1) {
      outside.set(first + step * i, [
        u128(ticks, offset + 33),
        u128(ticks, offset + 49),
      ]);
      offset += 113;
    } else {
      offset += 1;
    }
  }
  return {
    outside,
    pool,
    tick: pool.getInt32(81, true),
    sqrtPrice: Number(u128(pool, 65)) / q64,
  };
}
const open = endpoint(0);
const close = endpoint(2);

function inside(frame: typeof open, lowTick: number, highTick: number) {
  const below = frame.outside.get(lowTick);
  const above = frame.outside.get(highTick);
  // At these two slots every preset is in range. Subtracting outside
  // growth counts the fees only while active, including after re-entry.
  if (!(below && above) || frame.tick < lowTick || frame.tick >= highTick) {
    return;
  }
  return [165, 245].map(
    (offset, i) => u128(frame.pool, offset) - below[i] - above[i]
  );
}

// SOL is token A and PUMP is token B. Convert the snapped USD bounds
// back to the native grid, refusing unsupported prices and windows.
function tick(usd: number, quote: number) {
  const raw = Math.log((quote * 0.001) / usd) / Math.log1p(0.0001);
  const rounded = Math.round(raw);
  return Math.abs(raw - rounded) < 1e-6 ? rounded : Number.NaN;
}

export function dayGrowth(result: SimulationResult) {
  if (
    result.pool !== accounts[0].addr ||
    result.start !== dayBook.asOf ||
    result.end !== dayBook.asOf + 86_400_000 ||
    !result.effectiveRange
  ) {
    return;
  }
  const lowTick = tick(result.effectiveRange.high, result.entryQuoteUsd);
  const highTick = tick(result.effectiveRange.low, result.entryQuoteUsd);
  const start = inside(open, lowTick, highTick);
  const end = inside(close, lowTick, highTick);
  if (!(start && end)) {
    return;
  }
  const solGrowth = BigInt.asUintN(128, end[0] - start[0]);
  const pumpGrowth = BigInt.asUintN(128, end[1] - start[1]);
  const lower = Math.exp((lowTick / 2) * Math.log1p(0.0001));
  const upper = Math.exp((highTick / 2) * Math.log1p(0.0001));
  const openingSol = (1 / open.sqrtPrice - 1 / upper) / 1e9;
  const openingPump = (open.sqrtPrice - lower) / 1e6;
  // Historical growth is per unit of existing liquidity. Normalize to a
  // fixed $1,000 of entry value without simulating a new deposit.
  const units =
    1000 /
    (openingSol * result.entryQuoteUsd + openingPump * result.entryPrice);
  const sol = ((Number(solGrowth) / q64) * units) / 1e9;
  const pump = ((Number(pumpGrowth) / q64) * units) / 1e6;
  const usd = sol * result.exitQuoteUsd + pump * result.exitPrice;
  return { lowTick, highTick, solGrowth, pumpGrowth, sol, pump, usd };
}
