import { expect, test } from "bun:test";
import type { Pool } from "@fabriq/longtail-contracts";
import { address, getAddressEncoder } from "@solana/addresses";
import { createHeliusHistory } from "./helius-history";

const sol = "So11111111111111111111111111111111111111112";
const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const pool: Pool = {
  dex: "orca_whirlpool",
  address: "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE",
  base: sol,
  quote: usdc,
  categories: [],
  volume: null,
  tvl: null,
  fees: null,
  feeBps: null,
};
const slot = 481_117_883;
const orca = "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc";
const dlmm = "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo";
const pump = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";
const spl = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const a = "5rCf1DM8LjKTw4YqhnoLcngyZYeNnQqztScTogYHAS6";
const b = "3ucNos4NbumPLZNWztqGHNFFgkHeRMBQAVemeeomsUxv";
const many = Array.from({ length: 501 }, (_, i) => slot + i);
test("an expired replay deadline leaves the requested coverage visible without making RPC reads", async () => {
  const { calls, history } = mock((_id, when) =>
    response(orca, whirlpool(), when)
  );
  const expired = await history(pool, 9, 6, {
    slots: many,
    deadlineMs: Date.now() - 1,
  });
  expect(expired.requested).toBe(100);
  expect(expired.reads).toBe(0);
  expect(expired.samples).toHaveLength(0);
  expect(calls).toHaveLength(0);
});
test("a shorter replay deadline stops waiting without cancelling a shared account lookup", async () => {
  const ready = Promise.withResolvers<void>();
  const rpc = Promise.withResolvers<Response>();
  const history = createHeliusHistory({
    key: "test",
    send() {
      ready.resolve();
      return rpc.promise;
    },
  });
  const owner = history(pool, 9, 6, { slots: [slot] });
  await ready.promise;
  const follower = await history(pool, 9, 6, {
    slots: [slot],
    deadlineMs: Date.now() + 20,
  });
  expect(follower.samples).toHaveLength(0);
  expect(follower.reads).toBe(0);
  rpc.resolve(response(orca, whirlpool(), slot));
  const completed = await owner;
  expect(completed.samples).toHaveLength(1);
  expect(completed.reads).toBe(1);
});
function write(data: Buffer, offset: number, key: string) {
  data.set(getAddressEncoder().encode(address(key)), offset);
}

function response(owner: string, data: Buffer, when: number, updated = when) {
  return Response.json({
    result: {
      context: { slot: when + 500 },
      value: {
        owner,
        data: [data.toString("base64"), "base64"],
        lastUpdatedAt: { slot: updated },
      },
    },
  });
}
function mock(handle: (id: string, when: number) => Response) {
  const calls: { id: string; when: number }[] = [];
  const history = createHeliusHistory({
    key: "test",
    wait: () => Promise.resolve(),
    send: (url, options) => {
      if (
        url.origin !== "https://mainnet.helius-rpc.com" ||
        options.method !== "POST" ||
        !options.signal
      ) {
        throw new Error("Unexpected endpoint");
      }
      const {
        method,
        params: [id, { slot: when }, config],
      } = JSON.parse(String(options.body));
      if (
        method !== "getHistoricalAccountInfo" ||
        config.encoding !== "base64" ||
        config.commitment !== "confirmed"
      ) {
        throw new Error("Unexpected RPC request");
      }
      calls.push({ id, when });
      return Promise.resolve(handle(id, when));
    },
  });
  return { calls, history };
}
function whirlpool() {
  const data = Buffer.alloc(653);
  data.write("3f95d10ce1806309", 0, "hex");
  write(data, 101, sol);
  write(data, 181, usdc);
  data.writeBigUInt64LE(10_000_000_000n, 49);
  data.writeBigUInt64LE(2n ** 62n, 65);
  return data;
}
test("reads Heaven reserves only when the embedded pool address matches", async () => {
  const data = Buffer.alloc(2304);
  data.write("be9edc820fa284fc", 0, "hex");
  write(data, 760, pool.address);
  write(data, 792, sol);
  write(data, 857, usdc);
  data.writeBigUInt64LE(4_000_000_000n, 456);
  data.writeBigUInt64LE(36_000_000n, 464);
  const { history } = mock((_, when) =>
    response("HEAVENoP2qxoeuF8Dj2oT1GHEnu49U5mJYkdeC8BAX2o", data, when)
  );
  const result = await history({ ...pool, dex: "heaven" }, 9, 6, {
    slots: [slot],
  });
  expect(result.samples[0].price).toBeCloseTo(9);
  expect(result.samples[0].liquidity).toBeCloseTo(12);
  expect(result.reads).toBe(1);
  const wrong = await history({ ...pool, address: a, dex: "heaven" }, 9, 6, {
    slots: [slot],
  });
  expect(wrong.samples).toHaveLength(0);
});
test("decodes Q64 price and active liquidity in both directions, reuses the same account read", async () => {
  const { history, calls } = mock((_, when) =>
    response(orca, whirlpool(), when, when - 8)
  );
  const result = await history(pool, 9, 6, { slots: [slot] });
  expect(result.status).toBe("complete");
  expect(result.samples[0]).toEqual({
    slot,
    updatedSlot: slot - 8,
    price: 62.5,
    liquidity: 10 ** 10 / 10 ** 7.5,
    protocolFeeRate: 0,
  });
  const flipped = await history({ ...pool, base: usdc, quote: sol }, 6, 9, {
    slots: [slot],
  });
  expect(flipped.samples[0].price).toBeCloseTo(1 / 62.5, 10);
  expect(flipped.reads).toBe(0);
  expect(calls.length).toBe(1);
});
test("preserves each Whirlpool protocol rate by slot and rejects invalid basis points", async () => {
  const { history, calls } = mock((_, when) => {
    const state = whirlpool();
    state.writeUInt16LE(1600, 45);
    state.writeUInt16LE([0, 1300, 10_000, 10_001][when - slot], 47);
    return response(orca, state, when);
  });
  const slots = many.slice(0, 4);
  const direct = await history(pool, 9, 6, { slots });
  const flipped = await history({ ...pool, base: usdc, quote: sol }, 6, 9, {
    slots,
  });
  expect(direct.status).toBe("partial");
  for (const { samples } of [direct, flipped]) {
    expect(samples.map((s) => s.protocolFeeRate)).toEqual([0, 1300, 10_000]);
  }
  expect(calls).toHaveLength(slots.length);
});
test("caps historical reads at 100 and coalesces concurrent calls", async () => {
  const { history, calls } = mock((_, when) =>
    response(orca, whirlpool(), when)
  );
  const slots = [...many, slot, slot - 1, 444_959_998, Number.NaN].reverse();
  const [first, second] = await Promise.all([
    history(pool, 9, 6, { slots }),
    history(pool, 9, 6, { slots }),
  ]);
  expect(first.samples.length).toBe(100);
  expect(first.samples[0].slot).toBe(slot - 1);
  expect(first.samples.at(-1)?.slot).toBe(slot + 500);
  expect(first.samples[50].slot).toBe(slot + 252);
  expect(first.samples).toEqual(second.samples);
  expect(first.reads + second.reads).toBe(100);
  expect(calls.length).toBe(100);
});
test("a custom read limit still samples the entire interval", async () => {
  const { history, calls } = mock((_, when) =>
    response(orca, whirlpool(), when)
  );
  const result = await history(pool, 9, 6, { slots: many, accountBudget: 10 });
  expect(result.requested).toBe(10);
  expect(result.reads).toBe(10);
  expect(calls).toHaveLength(10);
  expect(result.samples.map((sample) => sample.slot)).toEqual(
    Array.from({ length: 10 }, (_, i) => slot + Math.round((500 * i) / 9))
  );
});
test("small or oversized budgets never bypass the per-run cap", async () => {
  const { history, calls } = mock((_, when) =>
    response(orca, whirlpool(), when)
  );
  for (const accountBudget of [-1, 0, Number.NaN, Number.POSITIVE_INFINITY]) {
    const limited = await history(pool, 9, 6, { slots: many, accountBudget });
    expect(limited.requested).toBe(0);
  }
  expect(calls).toHaveLength(0);
  const opening = await history(pool, 9, 6, { slots: many, accountBudget: 1 });
  expect(opening.samples.map((sample) => sample.slot)).toEqual([slot]);
  const capped = await history(pool, 9, 6, { slots: many, accountBudget: 101 });
  expect(capped.requested).toBe(100);
  expect(calls).toHaveLength(100);
});
test("rejects unverified owners, mints, discriminators, truncated data, and future writes", async () => {
  const slots = many.slice(0, 6);
  const { history } = mock((_, when) => {
    const data = whirlpool();
    if (when === slot + 1) {
      write(data, 101, a);
    }
    if (when === slot + 2) {
      data[0] = 0;
    }
    return response(
      when === slot ? dlmm : orca,
      when === slot + 3 ? data.subarray(0, 12) : data,
      when,
      when === slot + 4 ? when + 1 : when
    );
  });
  const result = await history(pool, 9, 6, { slots });
  expect(result.status).toBe("partial");
  expect(result.samples.map((s) => s.slot)).toEqual([slot + 5]);
});
test("decodes Raydium CLMM bigint sqrt price and liquidity", async () => {
  const data = Buffer.alloc(1544);
  data.write("f7ede3f5d7c3de46", 0, "hex");
  data.writeUInt16LE(1300, 47);
  write(data, 73, sol);
  write(data, 105, usdc);
  data.writeBigUInt64LE(5n, 245);
  data.writeBigUInt64LE(2n, 261);
  const { history } = mock((_, when) =>
    response("CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK", data, when)
  );
  const result = await history({ ...pool, dex: "raydium_clmm" }, 9, 6, {
    slots: [slot],
  });
  expect(result.samples[0].price).toBe(4000);
  expect(result.samples[0].protocolFeeRate).toBeUndefined();
  expect(result.samples[0].liquidity).toBe((5 * 2 ** 64) / 10 ** 7.5);
});
test("Meteora DLMM PRO zero active liquidity is a verified observation, not missing history", async () => {
  const data = Buffer.alloc(776);
  data.write("f19a6d0411b16dbc", 0, "hex");
  write(data, 8, sol);
  write(data, 40, usdc);
  data.writeBigUInt64LE(2n ** 62n, 360);
  const { history } = mock((_, when) =>
    response("dPro1D5wiqnGMH8vMDG23jh35btTHoWdyqXjqkqxe8n", data, when)
  );
  const result = await history({ ...pool, dex: "meteora_dlmm_pro" }, 9, 6, {
    slots: many,
  });
  expect(result.status).toBe("complete");
  expect(result.samples).toHaveLength(100);
  expect(
    result.samples.every((s) => s.price === 62.5 && s.liquidity === 0)
  ).toBe(true);
});
function lbPair() {
  const data = Buffer.alloc(904);
  data.write("210b3162b565b10d", 0, "hex");
  write(data, 88, sol);
  write(data, 120, usdc);
  data.writeInt32LE(-7130, 76);
  data.writeUInt16LE(4, 80);
  return data;
}
const pair = { ...pool, address: a, dex: "meteora_dlmm", binStep: 4 };
test("samples the Meteora pair and signed bin PDA together at 100 distinct slots", async () => {
  const bins = Buffer.alloc(10_136);
  bins.write("5c8e5cdc059446b5", 0, "hex");
  bins.writeBigInt64LE(-102n, 8);
  write(bins, 24, a);
  bins.writeBigUInt64LE(1_000_000_000n, 56 + 10 * 144);
  bins.writeBigUInt64LE(2_000_000n, 64 + 10 * 144);
  const { history, calls } = mock((id, when) =>
    response(dlmm, id === a ? lbPair() : bins, when)
  );
  const result = await history(pair, 9, 6, { slots: many });
  expect(result.reads).toBe(200);
  expect(result.requested).toBe(100);
  expect(result.status).toBe("complete");
  expect(new Set(result.samples.map((s) => s.slot)).size).toBe(100);
  expect(result.samples.at(-1)?.slot).toBe(slot + 500);
  const pda = "G5NjnfYb8NV1FYbdKW4KEQ4MnX7kX6cFqf1VWmfryokf";
  expect(
    calls
      .filter((c) => c.id === pda)
      .map((c) => c.when)
      .sort()
  ).toEqual(
    calls
      .filter((c) => c.id === a)
      .map((c) => c.when)
      .sort()
  );
  const sample = result.samples[0];
  expect(sample.price).toBeCloseTo(57.761_676_932, 7);
  expect(sample.binValue).toBeCloseTo(sample.price + 2, 8);
  expect(sample.binBaseFraction).toBeCloseTo(
    sample.price / (sample.price + 2),
    9
  );
  const reverse = await history({ ...pair, base: usdc, quote: sol }, 6, 9, {
    slots: [slot],
  });
  expect(reverse.samples[0].binValue).toBeCloseTo(1 + 2 / sample.price, 8);
  const peer = await history(pair, 9, 6, {
    slots: many.map((s) => s + 1000),
    accountBudget: 10,
  });
  expect(peer.reads).toBe(10);
  expect(peer.samples.map((point) => point.slot)).toEqual(
    [1000, 1125, 1250, 1375, 1500].map((offset) => slot + offset)
  );
});
test("missing DLMM bin keeps verified price only, with partial status", async () => {
  const { history } = mock((id, when) =>
    id === a
      ? response(dlmm, lbPair(), when)
      : Response.json({ result: { value: null } })
  );
  const result = await history(pair, 9, 6, { slots: [slot] });
  expect(result.status).toBe("partial");
  expect(result.samples[0].binValue).toBeUndefined();
  expect(result.samples[0].price).toBeGreaterThan(0);
});
test("samples PumpSwap and its two vaults at 100 slots and nets the signed virtual quote adjustment", async () => {
  const data = Buffer.alloc(301);
  data.write("f19a6d0411b16dbc", 0, "hex");
  write(data, 43, sol);
  write(data, 75, usdc);
  write(data, 139, a);
  write(data, 171, b);
  data.writeBigInt64LE(-2_000_000n, 245);
  data.writeBigInt64LE(-1n, 253);
  const { history } = mock((id, when) => {
    if (id === pool.address) {
      return response(pump, data, when);
    }
    const vault = Buffer.alloc(165);
    write(vault, 0, id === a ? sol : usdc);
    vault.writeBigUInt64LE(id === a ? 1_000_000_000n : 66_000_000n, 64);
    vault[108] = 1;
    return response(spl, vault, when);
  });
  const result = await history({ ...pool, dex: "pumpswap" }, 9, 6, {
    slots: many,
  });
  expect(result.requested).toBe(100);
  expect(result.reads).toBe(300);
  expect(result.status).toBe("complete");
  expect(new Set(result.samples.map((s) => s.slot)).size).toBe(100);
  expect(result.samples.at(-1)?.slot).toBe(slot + 500);
  expect(result.samples[0].price).toBe(64);
  expect(result.samples[0].liquidity).toBeCloseTo(8);
  const peer = await history({ ...pool, dex: "pumpswap" }, 9, 6, {
    slots: many.map((s) => s + 1000),
    accountBudget: 10,
  });
  expect(peer.reads).toBe(9);
  expect(peer.samples.map((sample) => sample.slot)).toEqual([
    slot + 1000,
    slot + 1250,
    slot + 1500,
  ]);
});
test("three concurrent Raydium AMM v4 runs can read both vaults at every sampled slot", async () => {
  const amm = Buffer.alloc(752);
  write(amm, 336, a);
  write(amm, 368, b);
  write(amm, 400, sol);
  write(amm, 432, usdc);
  amm.writeBigUInt64LE(1_000_000n, 200);
  const owner = "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8";
  const market = { ...pool, dex: "raydium_amm_v4" };
  let time = 0;
  const history = createHeliusHistory({
    key: "test",
    now: () => time,
    wait: (ms) => {
      time += ms;
      return Promise.resolve();
    },
    send: (_url, options) => {
      const [id, { slot: when }] = JSON.parse(String(options.body)).params;
      if (id === market.address) {
        return Promise.resolve(response(owner, amm, when));
      }
      const vault = Buffer.alloc(165);
      write(vault, 0, id === a ? sol : usdc);
      vault.writeBigUInt64LE(id === a ? 1_000_000_000n : 65_000_000n, 64);
      vault[108] = 1;
      return Promise.resolve(response(spl, vault, when));
    },
  });
  const runs = await Promise.all(
    [0, 1000, 2000].map((offset) =>
      history(market, 9, 6, { slots: many.map((s) => s + offset) })
    )
  );
  for (const run of runs) {
    expect(run.reads).toBe(300);
    expect(run.samples).toHaveLength(100);
    expect(run.status).toBe("complete");
    expect(run.samples[0].price).toBe(64);
  }
});
test("a short Helius cooldown does not discard the remaining slots", async () => {
  let time = 0;
  let requests = 0;
  const history = createHeliusHistory({
    key: "test",
    now: () => time,
    wait: (ms) => {
      time += ms;
      return Promise.resolve();
    },
    send: (_url, options) => {
      requests += 1;
      const when = JSON.parse(String(options.body)).params[1].slot;
      return Promise.resolve(
        requests === 1
          ? new Response(null, { status: 429 })
          : response(orca, whirlpool(), when)
      );
    },
  });
  const result = await history(pool, 9, 6, { slots: many });
  expect(time).toBeGreaterThanOrEqual(2000);
  expect(result.reads).toBe(100);
  expect(result.samples).toHaveLength(99);
  expect(result.status).toBe("partial");
});
test("no request on missing configuration, unsupported DEX, or unindexed slots", async () => {
  const { history, calls } = mock(() => new Response(null, { status: 403 }));
  expect(
    (await createHeliusHistory({})(pool, 9, 6, { slots: [slot] })).status
  ).toBe("unconfigured");
  expect(
    (await history({ ...pool, dex: "other" }, 9, 6, { slots: [slot] })).status
  ).toBe("unsupported");
  expect((await history(pool, 9, 6, { slots: [400_000_000] })).status).toBe(
    "unavailable"
  );
  expect(calls.length).toBe(0);
  expect((await history(pool, 9, 6, { slots: [slot] })).status).toBe(
    "unavailable"
  );
  expect((await history(pool, 9, 6, { slots: many })).reads).toBe(0);
  expect(calls.length).toBe(1);
});
