import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  address,
  getAddressEncoder,
  getProgramDerivedAddress,
} from "@solana/addresses";
import { orcaExample } from "../../longtail/lib/orca-example";
import type { MarketData } from "./comparisons";
import { createHeliusHistory } from "./helius-history";
import { decodeOrcaPosition } from "./orca-position";

const owner = address("whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc");
const pool = address("BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW");
const base = address("pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn");
const quote = address("So11111111111111111111111111111111111111112");
const asset = address("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");
const encode = getAddressEncoder();
const traits = { categories: [], logo: null, price: null, change24h: null };
const market: MarketData = {
  market: {
    address: pool,
    base,
    quote,
    dex: "orca_whirlpool",
    binStep: 16,
    volume: null,
    fees: null,
    tvl: null,
    feeBps: 16,
    categories: [],
  },
  base: { ...traits, symbol: "PUMP", name: "Pump", mint: base, decimals: 6 },
  quote: {
    ...traits,
    mint: quote,
    symbol: "SOL",
    name: "Wrapped SOL",
    decimals: 9,
  },
};
function state(name: string) {
  const bytes = Buffer.alloc(216);
  createHash("sha256").update(`account:${name}`).digest().copy(bytes, 0, 0, 8);
  return bytes;
}
function account(bytes: Buffer) {
  const data: [string, string] = [bytes.toString("base64"), "base64"];
  return { owner, data };
}

// Solana mainnet getMultipleAccounts([pool, position]) at confirmed
// commitment, base64 dataSlice { offset: 0, length: 216 }. Future reads
// can have different liquidity or report that the position has closed.
const capturedContext = { slot: 481_547_184 };
const capturedWhirlpool = account(
  Buffer.from(
    "P5XRDOGAYwkT5EH4ORPKaLBjT7Al/eqohzfoQRDRJV41ezN33e4czf8QABAAQAYUBZqF1j6PJQIAAAAAAAAAAADHFvknIGHj7QQAAAAAAAAAoXwAAEAoVwAAAAAAHxLh1AAAAAAGm4hX/quBhPtof2NGGMA12sQ53BrrO1WYoPAAAAAAAZ+1u17SW3D3Q654wskUF32lQYPjFlNz2gT/dOBWPBoGVbEdbnitYwYAAAAAAAAAAAxF99+NnnKVYoSTP22Yt1cDLoPfhGBPteEX//YdWxL5HNkA",
    "base64"
  )
);
test("the captured PUMP/SOL Whirlpool retains 87% of swap fees for LPs at slot 481547184", async () => {
  // Reuse the captured bytes inside a synthetic historical RPC envelope.
  const read = createHeliusHistory({
    key: "fixture",
    send: () =>
      Promise.resolve(
        Response.json({
          result: {
            context: capturedContext,
            value: { ...capturedWhirlpool, lastUpdatedAt: capturedContext },
          },
        })
      ),
  });
  const history = await read(market.market, 6, 9, {
    slots: [capturedContext.slot],
  });
  expect(history.status).toBe("complete");
  const rate = history.samples[0].protocolFeeRate;
  expect(rate).toBe(1300);
  expect(rate !== undefined && 1 - rate / 10_000).toBe(0.87);
});

test("the PUMP/SOL example reproduces the public mainnet Whirlpool and position at slot 481547184", async () => {
  const position = account(
    Buffer.from(
      "qryP5HpA99CgiLqrLe0uP/OPax1CHnJdDCxAWO8Yb0V1+iIh9IY5ieuuE5214PimI0j2tWl7VWq0ftof69oC1ZIFpR1tRoNoTYGei2sBAAAAAAAAAAAAALB4AACQfAAA6sWEKtJTSgEAAAAAAAAAAEVVAAAAAAAAGO30U8R5xB8AAAAAAAAAAG18RQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      "base64"
    )
  );
  expect(
    await decodeOrcaPosition(market, orcaExample.position, {
      context: capturedContext,
      value: [capturedWhirlpool, position, null],
    })
  ).toEqual(orcaExample);
  expect(
    await decodeOrcaPosition(market, orcaExample.asset, {
      context: capturedContext,
      value: [capturedWhirlpool, null, position],
    })
  ).toEqual(orcaExample);
});
async function fixture() {
  const [id] = await getProgramDerivedAddress({
    programAddress: owner,
    seeds: ["position", encode.encode(asset)],
  });
  const whirlpool = state("Whirlpool");
  whirlpool.writeUInt16LE(16, 41);
  whirlpool.set(encode.encode(quote), 101);
  whirlpool.set(encode.encode(base), 181);
  const bytes = state("Position");
  bytes.set(encode.encode(pool), 8);
  bytes.set(encode.encode(asset), 40);
  bytes.writeBigUInt64LE(3000n, 72);
  bytes.writeInt32LE(31_472, 88);
  bytes.writeInt32LE(32_064, 92);
  return { id, whirlpool, bytes };
}
test("Orca imports by verified PDA or mint and reverses tick bounds on a SOL-first pool", async () => {
  const { id, whirlpool, bytes } = await fixture();
  const context = { slot: 481_522_403 };
  const pos = account(bytes);
  const poolAccount = account(whirlpool);
  const direct = await decodeOrcaPosition(market, id, {
    context,
    value: [poolAccount, pos, null],
  });
  expect(direct?.nativeRange.low).toBeCloseTo(0.000_040_508_65, 10);
  expect(direct?.nativeRange.high).toBeCloseTo(0.000_042_979_04, 10);
  expect(
    await decodeOrcaPosition(market, asset, {
      context,
      value: [poolAccount, null, pos],
    })
  ).toEqual(direct);
  expect(
    await decodeOrcaPosition(market, pool, {
      context,
      value: [poolAccount, pos, null],
    })
  ).toBeUndefined();
});
test("Orca ignores invalid program, pool, mint, state, empty and noninitializable positions", async () => {
  const { id, whirlpool, bytes } = await fixture();
  const read = (copy: Buffer, authority: string = owner) =>
    decodeOrcaPosition(market, id, {
      context: { slot: 100 },
      value: [account(whirlpool), { ...account(copy), owner: authority }, null],
    });
  expect(await read(bytes, base)).toBeUndefined();
  for (const at of [0, 8, 40, 88, 92]) {
    const copy = Buffer.from(bytes);
    copy[at] = (copy[at] + 1) % 256;
    expect(await read(copy)).toBeUndefined();
  }
  expect(await read(bytes.subarray(0, 80))).toBeUndefined();
  bytes.writeBigUInt64LE(0n, 72);
  expect(await read(bytes)).toBeUndefined();
});
