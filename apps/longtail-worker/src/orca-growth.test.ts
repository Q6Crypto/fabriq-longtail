import { test } from "bun:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import {
  type ReplaySnapshot,
  replay,
  restoreReplay,
} from "@fabriq/longtail-contracts/replay";
import {
  address,
  getAddressDecoder,
  getProgramDerivedAddress,
} from "@solana/addresses";

// Independent account and Q64.64 calculation. The production replay is
// invoked only for the final hypothetical additional deposit.
// https://github.com/orca-so/whirlpools/tree/main/programs/whirlpool/src
// state/{whirlpool,position,dynamic_tick_array}.rs and
// manager/{tick_manager::next_fee_growths_inside,position_manager::next_owed_delta_and_checkpoint}.
const programAddress = address("whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc");
const pool = "BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW";
const position = "8LNUpzu56S6Z1HDzUTBiNSbTHp9m5xY4EvKXoiR8uGax";
const pump = "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn";
const sol = "So11111111111111111111111111111111111111112";
const decode = getAddressDecoder();
const q = 2n ** 64n;
const minutes = 43;
type Row = { addr: string; slot: number; write: number; bytes: string };

function fixture(name: string) {
  const local = new URL(`../../longtail/docs/${name}`, import.meta.url);
  const exported = new URL(`../../../docs/${name}`, import.meta.url);
  return JSON.parse(readFileSync(existsSync(local) ? local : exported, "utf8"));
}

function account(row: Row, type: string, slot: number) {
  equal(row.slot, slot);
  ok(Number.isSafeInteger(row.write) && row.write > 0 && row.write <= slot);
  const data = Buffer.from(row.bytes, "base64");
  const digest = createHash("sha256").update(`account:${type}`).digest();
  ok(data.subarray(0, 8).equals(digest.subarray(0, 8)));
  return data;
}

function u128(data: Buffer, at: number) {
  return data.readBigUInt64LE(at) + q * data.readBigUInt64LE(at + 8);
}

async function boundary(
  row: Row,
  tick: number,
  { slot, step, liquidity }: { slot: number; step: number; liquidity: bigint }
) {
  const data = account(row, "DynamicTickArray", slot);
  const start = data.readInt32LE(8);
  equal(start, Math.floor(tick / (88 * step)) * 88 * step);
  const key = data.subarray(12, 44);
  equal(decode.decode(key), pool);
  const [pda] = await getProgramDerivedAddress({
    programAddress,
    seeds: ["tick_array", key, String(start)],
  });
  equal(row.addr, pda);
  // Verify each enum variant against the bitmap, walking the variable
  // length records so a fixed offset cannot accidentally select another tick.
  let mask = u128(data, 44);
  let cursor = 60;
  let found = 0;
  for (let i = 0; i < 88; i++) {
    const initialized = data[cursor];
    equal(initialized, Number(mask % 2n));
    if (start + i * step === tick) {
      equal(initialized, 1);
      ok(u128(data, cursor + 17) >= liquidity);
      found = cursor;
    }
    cursor += initialized ? 113 : 1;
    mask /= 2n;
  }
  equal(mask, 0n);
  equal(cursor, data.length);
  equal(found, tick === 30_896 ? 8207 : 6277);
  return [u128(data, found + 33), u128(data, found + 49)];
}

async function state(rows: Row[], slot: number) {
  const [market, positionRow, lower, upper] = rows;
  const pair = account(market, "Whirlpool", slot);
  const data = account(positionRow, "Position", slot);
  equal(pair.length, 653);
  equal(data.length, 216);
  const a = pair.subarray(101, 133);
  const b = pair.subarray(181, 213);
  deepEqual([decode.decode(a), decode.decode(b)], [sol, pump]);
  const [pairAddress, bump] = await getProgramDerivedAddress({
    programAddress,
    seeds: ["whirlpool", pair.subarray(8, 40), a, b, pair.subarray(43, 45)],
  });
  equal(pairAddress, pool);
  equal(pair[40], bump);
  equal(market.addr, pool);
  equal(decode.decode(data.subarray(8, 40)), pool);
  const mint = data.subarray(40, 72);
  equal(decode.decode(mint), "GrzmGV6wP3G7dqFfNwZFQiVemvcJNaA6kLNA96HGJ2ib");
  const [positionAddress] = await getProgramDerivedAddress({
    programAddress,
    seeds: ["position", mint],
  });
  equal(positionAddress, position);
  equal(positionRow.addr, position);
  equal(positionRow.write, 481_411_903);
  const liquidity = u128(data, 72);
  equal(liquidity, 1_558_212_872_506n);
  const lo = data.readInt32LE(88);
  const hi = data.readInt32LE(92);
  const step = pair.readUInt16LE(41);
  deepEqual([lo, hi, step], [30_896, 31_888, 16]);
  const tick = pair.readInt32LE(81);
  ok(lo <= tick && tick < hi);
  const root = Number(u128(pair, 65)) / Number(q);
  ok(1.0001 ** tick <= root ** 2 && root ** 2 < 1.0001 ** (tick + 1));
  const context = { slot, step, liquidity };
  const below = await boundary(lower, lo, context);
  const above = await boundary(upper, hi, context);
  // Both endpoints are inside. The lower outside growth is below the
  // position and upper outside growth is above it, for SOL and PUMP.
  const inside = [165, 245].map((offset, i) =>
    BigInt.asUintN(128, u128(pair, offset) - below[i] - above[i])
  );
  const claimable = inside.map((growth, i) => {
    const checkpoint = u128(data, 96 + 24 * i);
    const owed = data.readBigUInt64LE(112 + 24 * i);
    return owed + (BigInt.asUintN(128, growth - checkpoint) * liquidity) / q;
  });
  return {
    data,
    slot,
    write: market.write,
    depth: u128(pair, 49),
    root,
    lo,
    hi,
    liquidity,
    inside,
    below,
    above,
    claimable,
  };
}

function near(value: number, expected: number, tolerance = 1e-12) {
  ok(Math.abs(value - expected) <= tolerance, `${value} vs ${expected}`);
}

function compare(
  snapshot: ReplaySnapshot,
  initial: Awaited<ReturnType<typeof state>>
) {
  const { samples, rows } = snapshot;
  const units = Number(initial.liquidity);
  const lower = 1.0001 ** (initial.lo / 2);
  const upper = 1.0001 ** (initial.hi / 2);
  const solPerPump = (sqrt: number) => 0.001 / sqrt ** 2;
  const low = solPerPump(upper);
  const high = solPerPump(lower);
  const openingSol = (units * (1 / initial.root - 1 / upper)) / 1e9;
  const openingPump = (units * (initial.root - lower)) / 1e6;
  const capital =
    (openingSol + openingPump * solPerPump(initial.root)) * rows[3];
  near(capital, 884.360_422_994_444_1, 1e-8);
  let close = rows[0];
  let solUsd = rows[3];
  let additional = 0;
  for (let t = 1; t <= minutes; t++) {
    const i = t * 6;
    close = rows[i] || close;
    solUsd = rows[i + 3] || solUsd;
    ok((rows[i + 1] || close) > low && (rows[i + 2] || close) < high);
    const current = samples[t];
    ok(current.price > low && current.price < high);
    const prior = samples[t - 1];
    equal(prior.slot, t - 1);
    ok(prior.liquidity && prior.chainSlot && current.chainSlot);
    ok(prior.updatedSlot && prior.updatedSlot <= prior.chainSlot);
    ok(prior.chainSlot < current.chainSlot);
    const active = prior.liquidity * Math.sqrt(1e15);
    ok(active >= units);
    // The indexed LP fee pool is already net of protocol fees. The observed
    // position is part of the depth. Only a new deposit adds more liquidity.
    additional += (rows[i + 4] * units) / (active + units);
  }
  const { market, data } = restoreReplay({
    ...snapshot,
    end: snapshot.start + minutes * 60_000,
    rows: rows.slice(0, (minutes + 1) * 6),
    samples: samples.slice(0, minutes + 1),
    requested: minutes + 1,
  });
  const range = { low: low * rows[3], high: high * rows[3] };
  const simulated = replay({ pool, minutes, capital, range }, market, data);
  equal(simulated.inRange, 1);
  near(simulated.fees, additional);
  near(additional, 0.386_851_189_799_307_55);
  return solUsd;
}

function checkDepthSampling(
  snapshot: ReplaySnapshot,
  positionUnits: bigint,
  accruedUsd: number
) {
  // Same position and indexed minute fees throughout. The minute beginning
  // at t earns the fees in row t + 1, using the last available depth at t.
  // A 15-minute cadence reads only minutes 0, 15 and 30. Entry only reads 0.
  for (const [cadence, expectedUsd, signedErrorPercent] of [
    [1, 0.387_807_067_849_459_4, 0.004_535_086_878_41],
    [15, 0.385_440_454_705_372_86, -0.605_747_878_095_142],
    [minutes, 0.378_801_656_065_002_2, -2.317_707_320_318_063],
  ]) {
    let estimate = 0;
    for (let t = 0; t < minutes; t++) {
      const sample = snapshot.samples[t - (t % cadence)];
      ok(sample.slot <= t && t - sample.slot < cadence && sample.liquidity);
      const depth = sample.liquidity * Math.sqrt(1e15);
      const poolFees = snapshot.rows[(t + 1) * 6 + 4];
      estimate += (poolFees * Number(positionUnits)) / depth;
    }
    near(estimate, expectedUsd);
    // The index values fees when earned. Account growth is marked at exit.
    // Absolute errors include that difference, so only the change between
    // estimates isolates depth sampling for this one in-range interval.
    near((estimate / accruedUsd - 1) * 100, signedErrorPercent);
  }
}

test("Orca PUMP/SOL unchanged position reconciles 43 minutes of growth with observed active-depth fees", async () => {
  const rows: Row[] = fixture("orca-growth.json");
  equal(rows.length, 8);
  const { payload } = fixture("example-replay.json");
  equal(payload.input.pool, pool);
  deepEqual([payload.baseMint, payload.quoteMint], [pump, sol]);
  const snapshot: ReplaySnapshot = payload.snapshot;
  const start = await state(rows.slice(0, 4), 481_522_403);
  const end = await state(rows.slice(4), 481_534_296);
  for (const [time, frame] of [
    [0, start],
    [minutes, end],
  ] as const) {
    const sample = snapshot.samples[time];
    equal(sample.slot, time);
    equal(sample.chainSlot, frame.slot);
    equal(sample.updatedSlot, frame.write);
    equal(sample.liquidity, Number(frame.depth) / Math.sqrt(1e15));
    near(sample.price, 0.001 / frame.root ** 2, 1e-16);
  }
  ok(start.data.equals(end.data));
  // Check absolute growth too. An identical outside offset at both
  // ends would otherwise cancel out of the interval delta.
  deepEqual(start.inside, [
    92_942_011_330_613_239n,
    2_287_835_930_590_552_578n,
  ]);
  deepEqual(end.inside, [92_978_158_012_010_874n, 2_288_898_467_007_532_215n]);
  deepEqual(start.below, end.below);
  deepEqual(start.above, end.above);
  const earned = end.inside.map(
    (growth, i) =>
      (BigInt.asUintN(128, growth - start.inside[i]) * start.liquidity) / q
  );
  deepEqual(earned, [3_053_342n, 89_753_395n]);
  // Rounding the two checkpoint-based claims separately retains a fraction
  // already present at open. This carries one additional micro-PUMP.
  const claims = end.claimable.map((amount, i) => amount - start.claimable[i]);
  deepEqual(claims, [3_053_342n, 89_753_396n]);
  const solUsd = compare(snapshot, start);
  const asUsd = ([lamports, microPump]: bigint[]) =>
    (Number(lamports) / 1e9 +
      (Number(microPump) / 1e6) * (0.001 / end.root ** 2)) *
    solUsd;
  near(asUsd(earned), 0.387_789_481_259_578_9);
  near(asUsd(claims), 0.387_789_483_639_143_1);
  checkDepthSampling(snapshot, start.liquidity, asUsd(earned));
});
