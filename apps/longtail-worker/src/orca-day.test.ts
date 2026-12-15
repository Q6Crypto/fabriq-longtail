import { test } from "bun:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  address,
  getAddressDecoder,
  getProgramDerivedAddress,
} from "@solana/addresses";
import { dayGrowth } from "../../longtail/lib/day-growth";
import {
  checkExample,
  defaults,
  recalculate,
} from "../../longtail/lib/fixtures/day";
import captures from "../../longtail/lib/orca-day.json";

// Independent of the client decoder. The two accounts at each endpoint
// measure historical fee growth per liquidity unit, not an actual deposit.
const programAddress = address("whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc");
const pool = "BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW";
const sol = "So11111111111111111111111111111111111111112";
const pump = "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn";
const decode = getAddressDecoder();
const q = 2n ** 64n;

function account(row: (typeof captures)[number], name: string, slot: number) {
  equal(row.slot, slot);
  ok(Number.isSafeInteger(row.write) && row.write > 0 && row.write <= slot);
  const data = Buffer.from(row.bytes, "base64");
  const hash = createHash("sha256").update(`account:${name}`).digest();
  ok(data.subarray(0, 8).equals(hash.subarray(0, 8)));
  return data;
}

function u128(data: Buffer, offset: number) {
  return data.readBigUInt64LE(offset) + q * data.readBigUInt64LE(offset + 8);
}

function outsideGrowth(data: Buffer, spacing: number) {
  const ticks = new Map<number, bigint[]>();
  const start = data.readInt32LE(8);
  const bitmap = u128(data, 44);
  ok(bitmap < 2n ** 88n);
  for (let i = 0; i < 88; i++) {
    // There is one enum byte per tick and 112 more bytes for each
    // initialized predecessor. Check every tag against the header bitmap.
    const offset = 60 + i + 112 * ticks.size;
    const initialized = Number((bitmap / 2n ** BigInt(i)) % 2n);
    equal(data[offset], initialized);
    if (initialized) {
      ok(u128(data, offset + 17) > 0n);
      ticks.set(start + i * spacing, [
        u128(data, offset + 33),
        u128(data, offset + 49),
      ]);
    }
  }
  equal(data.length, 60 + 88 + 112 * ticks.size);
  return ticks;
}

async function endpoint(index: 0 | 2, slot: number) {
  const market = captures[index];
  const array = captures[index + 1];
  const pair = account(market, "Whirlpool", slot);
  const ticks = account(array, "DynamicTickArray", slot);
  equal(pair.length, 653);
  const a = pair.subarray(101, 133);
  const b = pair.subarray(181, 213);
  deepEqual([decode.decode(a), decode.decode(b)], [sol, pump]);
  const [addressOfPool, bump] = await getProgramDerivedAddress({
    programAddress,
    seeds: ["whirlpool", pair.subarray(8, 40), a, b, pair.subarray(43, 45)],
  });
  equal(addressOfPool, pool);
  equal(market.addr, pool);
  equal(pair[40], bump);
  const spacing = pair.readUInt16LE(41);
  equal(spacing, 16);
  equal(pair.readUInt16LE(45), 1600);
  equal(pair.readUInt16LE(47), 1300);
  const key = ticks.subarray(12, 44);
  const start = ticks.readInt32LE(8);
  equal(start, 30_976);
  equal(decode.decode(key), pool);
  const [addressOfArray] = await getProgramDerivedAddress({
    programAddress,
    seeds: ["tick_array", key, String(start)],
  });
  equal(array.addr, addressOfArray);
  const root = u128(pair, 65);
  const tick = pair.readInt32LE(81);
  const nativePrice = (Number(root) / Number(q)) ** 2;
  ok(1.0001 ** tick <= nativePrice && nativePrice < 1.0001 ** (tick + 1));
  return {
    slot,
    write: market.write,
    root,
    tick,
    solPerPump: 0.001 / nativePrice,
    depth: u128(pair, 49),
    global: [u128(pair, 165), u128(pair, 245)],
    outside: outsideGrowth(ticks, spacing),
  };
}

type Endpoint = Awaited<ReturnType<typeof endpoint>>;
function inside(frame: Endpoint, low: number, high: number) {
  // For these three ranges both endpoints lie inside. Growth outside the
  // lower and upper ticks is therefore below and above, respectively.
  ok(low <= frame.tick && frame.tick < high);
  const below = frame.outside.get(low);
  const above = frame.outside.get(high);
  ok(below && above);
  return frame.global.map((g, i) =>
    BigInt.asUintN(128, g - below[i] - above[i])
  );
}

// All six native ticks are positive and even. Compute the square root
// price using exact powers of the tick ratio, then round down to Q64.64.
function atTick(tick: number) {
  const exponent = BigInt(tick / 2);
  return (q * 10_001n ** exponent) / 10_000n ** exponent;
}

function affordable(root: bigint, low: bigint, high: bigint, budget: bigint) {
  const up = (n: bigint, d: bigint) => (n + d - 1n) / d;
  let units = 0n;
  let limit = 2n ** 128n;
  while (limit - units > 1n) {
    const mid = (units + limit) / 2n;
    const lamports = up(mid * q * (high - root), high * root);
    const microPump = up(mid * (root - low), q);
    if ((budget - lamports) * root * root >= microPump * q * q) {
      units = mid;
    } else {
      limit = mid;
    }
  }
  return units;
}

const presets = [
  {
    name: "Conservative",
    ticks: [31_360, 32_048],
    growth: [500_433_505_815_757n, 12_383_610_904_284_500n],
    units: 2_469_546_439_612n,
    earned: [66_995_225n, 1_657_848_241n],
  },
  {
    name: "Balanced",
    ticks: [31_424, 31_984],
    growth: [423_182_935_173_026n, 10_598_998_305_993_635n],
    units: 3_029_244_608_356n,
    earned: [69_493_273n, 1_740_521_706n],
  },
  {
    name: "Aggressive",
    ticks: [31_584, 31_824],
    growth: [128_388_115_919_429n, 3_720_211_710_979_425n],
    units: 7_041_203_911_596n,
    earned: [49_006_312n, 1_420_021_286n],
  },
] as const;

test("Orca day links all six initialized ticks to the replay and reconciles three $1,000 growth estimates", async () => {
  equal(captures.length, 4);
  const start = await endpoint(0, 481_133_935);
  const end = await endpoint(2, 481_534_296);
  const file = new URL(
    "../../longtail/lib/fixtures/data/pump-day.json",
    import.meta.url
  );
  const day = await checkExample(JSON.parse(readFileSync(file, "utf8")));
  const { rows, samples } = day.snapshot;
  equal(day.original.pool, pool);
  equal(samples.length, 100);
  for (const [sample, minute, frame] of [
    [samples[0], 0, start],
    [samples[99], 1440, end],
  ] as const) {
    equal(sample.slot, minute);
    equal(sample.chainSlot, frame.slot);
    equal(sample.updatedSlot, frame.write);
    equal(sample.liquidity, Number(frame.depth) / Math.sqrt(1e15));
    ok(Math.abs(sample.price - frame.solPerPump) < 1e-16);
  }
  const results = recalculate(day, defaults);
  const budget = BigInt(Math.floor(1e12 / rows[3]));
  const exitUsd = rows[1440 * 6 + 3];
  for (const preset of presets) {
    const result = results[preset.name];
    equal(result.capital, 1000);
    const [low, high] = preset.ticks;
    const entry = inside(start, low, high);
    const exit = inside(end, low, high);
    const growth = exit.map((g, i) => BigInt.asUintN(128, g - entry[i]));
    deepEqual(growth, preset.growth);
    const units = affordable(start.root, atTick(low), atTick(high), budget);
    equal(units, preset.units);
    const earned = growth.map((delta) => (delta * units) / q);
    deepEqual(earned, preset.earned);
    const solFees = Number(earned[0]) / 1e9;
    const pumpFees = Number(earned[1]) / 1e6;
    const usd = (solFees + pumpFees * end.solPerPump) * exitUsd;
    const actual = dayGrowth(result);
    ok(actual);
    deepEqual([actual.lowTick, actual.highTick], preset.ticks);
    deepEqual([actual.solGrowth, actual.pumpGrowth], growth);
    // The app uses continuous scaling. Here both deposits round up and
    // accrued amounts round down to the smallest native token units.
    ok(Math.abs(actual.sol - solFees) < 1e-8);
    ok(Math.abs(actual.pump - pumpFees) < 1e-5);
    ok(Math.abs(actual.usd - usd) < 1e-6);
  }
});
