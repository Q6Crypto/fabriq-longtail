import { createHash } from "node:crypto";
import {
  type Discovery,
  type ImportedPosition,
  supportsRanges,
  validRange,
} from "@fabriq/ranchlab-contracts";
import { tickPrice } from "@fabriq/ranchlab-contracts/position";
import {
  address,
  getAddressDecoder,
  getAddressEncoder,
  getProgramDerivedAddress,
  isAddress,
} from "@solana/addresses";
import { getMarket, type MarketData } from "./comparisons";

const program = address("whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc");
const encoder = getAddressEncoder();
const decoder = getAddressDecoder();

type Account = { owner: string; data: [string, string] } | null;
function verified(account: Account, name: string, size: number) {
  if (!account || account.owner !== program || account.data[1] !== "base64") {
    return;
  }
  const bytes = Buffer.from(account.data[0], "base64");
  const discriminator = createHash("sha256")
    .update(`account:${name}`)
    .digest()
    .subarray(0, 8);
  if (bytes.length >= size && bytes.subarray(0, 8).equals(discriminator)) {
    return bytes;
  }
}
function mint(data: Buffer, start: number) {
  return decoder.decode(data.subarray(start, start + 32));
}
function liquidity(data: Buffer, offset: number) {
  return Number(
    data.readBigUInt64LE(offset) + data.readBigUInt64LE(offset + 8) * 2n ** 64n
  );
}
function positionAddress(asset: string) {
  return getProgramDerivedAddress({
    programAddress: program,
    seeds: ["position", encoder.encode(address(asset))],
  });
}

// Native Whirlpool prices are token B atoms per token A atom. Fabriq's
// selected base can be either mint. Inverting reverses both endpoints.
function priceScale(pair: MarketData, state: Buffer) {
  const { market, base, quote } = pair;
  if (base.decimals === null || quote.decimals === null) {
    return;
  }
  const a = mint(state, 101);
  const b = mint(state, 181);
  const forward = a === market.base && b === market.quote;
  if (!(forward || (a === market.quote && b === market.base))) {
    return;
  }
  const scale = 10 ** (base.decimals - quote.decimals);
  return (lower: number, upper: number) => ({
    low: tickPrice(forward ? lower : -upper, scale),
    high: tickPrice(forward ? upper : -lower, scale),
  });
}
type ChainResponse = {
  context: { slot: number };
  value: [Account, Account, Account];
};
export async function decodeOrcaPosition(
  pair: MarketData,
  input: string,
  response: ChainResponse
): Promise<ImportedPosition | undefined> {
  const [pool, direct, derived] = response.value;
  const state = verified(pool, "Whirlpool", 213);
  if (!(state && Number.isSafeInteger(response.context.slot))) {
    return;
  }
  const convert = priceScale(pair, state);
  const step = state.readUInt16LE(41);
  const directBytes = verified(direct, "Position", 216);
  const bytes = directBytes ?? verified(derived, "Position", 216);
  if (
    !(bytes && convert) ||
    step !== pair.market.binStep ||
    mint(bytes, 8) !== pair.market.address
  ) {
    return;
  }
  const asset = mint(bytes, 40);
  const [position] = await positionAddress(asset);
  if ((directBytes ? position : asset) !== input) {
    return;
  }
  const lower = bytes.readInt32LE(88);
  const upper = bytes.readInt32LE(92);
  if (
    lower >= upper ||
    lower < -443_636 ||
    upper > 443_636 ||
    lower % step !== 0 ||
    upper % step !== 0 ||
    !(liquidity(bytes, 72) > 0)
  ) {
    return;
  }
  const nativeRange = convert(lower, upper);
  if (!validRange(nativeRange)) {
    return;
  }
  return {
    position,
    asset,
    slot: response.context.slot,
    pool: pair.market.address,
    nativeRange,
    lower,
    upper,
  };
}

async function requestAccounts(pool: string, input: string, apiKey: string) {
  const [derived] = await positionAddress(input);
  const endpoint = new URL("https://mainnet.helius-rpc.com/");
  endpoint.searchParams.set("api-key", apiKey);
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(5500),
    redirect: "error",
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getMultipleAccounts",
      params: [
        [pool, input, derived],
        {
          encoding: "base64",
          commitment: "confirmed",
          dataSlice: { offset: 0, length: 216 },
        },
      ],
    }),
  });
  if (!response.ok) {
    throw new Error("RPC unavailable");
  }
  const payload = await response.json();
  if (!payload.result?.value) {
    throw new Error("Account unavailable");
  }
  return payload.result as ChainResponse;
}
function fail(error: string, status: number) {
  return Response.json({ error }, { status });
}
let inFlight = 0;
export async function orcaPositionResponse(
  params: URLSearchParams,
  snapshot: Discovery | null
) {
  const input = params.get("address") ?? "";
  const pair = snapshot && getMarket(snapshot, params.get("pool") ?? "");
  if (
    !pair ||
    pair.market.dex !== "orca_whirlpool" ||
    !supportsRanges(pair.market) ||
    !isAddress(input)
  ) {
    return fail(
      "Use a valid Orca position account or NFT mint on this pool.",
      400
    );
  }
  const key = process.env.HELIUS_API_KEY;
  if (!key || inFlight >= 4) {
    return fail("Position lookup is busy. Try again shortly.", 503);
  }
  inFlight += 1;
  try {
    const accounts = await requestAccounts(pair.market.address, input, key);
    const result = await decodeOrcaPosition(pair, input, accounts);
    return result
      ? Response.json(result)
      : fail(
          "No active standalone Orca position found for this pool and address.",
          404
        );
  } catch {
    return fail("Unable to read this position. Please retry.", 503);
  } finally {
    inFlight -= 1;
  }
}
