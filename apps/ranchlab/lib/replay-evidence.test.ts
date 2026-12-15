import {
  deepEqual,
  equal,
  match,
  ok,
  rejects,
  throws,
} from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { PoolChart } from "@fabriq/ranchlab-contracts";
import { legacyTickOrder } from "@fabriq/ranchlab-contracts/position";
import {
  captureReplay,
  type ReplaySnapshot,
  replay,
  restoreReplay,
} from "@fabriq/ranchlab-contracts/replay";
import { previousNamespace } from "./legacy-namespace";
import { edgeScenario, profileOutcomes, stressSize } from "./range-outcomes";
import type { Recommendations } from "./range-recommendations";
import { createReplayEvidence, verifyReplayEvidence } from "./replay-evidence";
import { readSetup, setupPath } from "./shared-setup";
import { parseSimulation, splitLookback } from "./simulation";

const pool = "Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE";
const base = "So11111111111111111111111111111111111111112";
const quote = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const dex = "orca_whirlpool";
const start = 1_800_000_000_000;
const hashPattern = /^[0-9a-f]{64}$/;
const checksumError = /SHA-256/;
const resultError = /differ/;
const rateError = /Invalid Orca protocol fee rate/;
const windowError = /do not match/;
const book: Recommendations = {
  closeDrawdown: 0.12,
  source: "CoinGecko",
  interval: "1m",
  windowMinutes: 180,
  asOf: start,
  anchor: 100,
  count: 155,
  bands: {
    Conservative: { low: "90", high: "110", width: 0.2 },
    Balanced: { low: "95", high: "105", width: 0.1 },
    Aggressive: { low: "99", high: "101", width: 0.02 },
  },
};

function fixture(full = false) {
  const market = {
    dex: full ? "raydium_amm_v4" : dex,
    binStep: full ? undefined : 4,
    baseDecimals: 9,
    quoteDecimals: 6,
  };
  const snapshot: ReplaySnapshot = {
    version: 1,
    market,
    start,
    end: start + 120_000,
    rows: [
      100, 0, 0, 1, 0, 8000, 102, 98, 103, 1, 9, 8600, 103, 102, 105, 1.002, 11,
      8800,
    ],
    estimatedPriceMinutes: 0,
    hourlyFeeMinutes: 0,
    carriedMinutes: 0,
    requested: 2,
    status: full ? "unavailable" : "complete",
    samples: full
      ? []
      : [
          {
            slot: 0,
            chainSlot: 470_000_000,
            updatedSlot: 469_999_996,
            price: 100,
            liquidity: 1900,
          },
          {
            slot: 2,
            chainSlot: 470_000_297,
            updatedSlot: 470_000_290,
            price: 103,
            liquidity: 2000,
          },
        ],
  };
  const restored = restoreReplay(snapshot);
  const result = replay(
    {
      pool,
      minutes: 2,
      capital: 1000,
      costUsd: 1.25,
      range: full ? null : { low: 95, high: 105 },
    },
    restored.market,
    restored.data
  );
  const data = {
    pool,
    source: "CoinGecko",
    market: { address: pool, base, quote, dex: market.dex },
  } as PoolChart;
  return { result, snapshot, data, book };
}

test("compare pre-entry profiles on the same snapshot and stress each effective boundary", () => {
  const { snapshot, result } = fixture();
  const rows = profileOutcomes(snapshot, book, result);
  equal(rows.length, 3);
  deepEqual(rows[1].result, result);
  const edges = edgeScenario(result, snapshot);
  ok(edges && edges.low < 0 && edges.high > 0);
  const free = edgeScenario({ ...result, costUsd: 0 }, snapshot);
  ok(free && Math.abs(free.low - edges.low - 1.25) < 1e-8);
  equal(
    profileOutcomes(snapshot, { ...book, asOf: start + 1 }, result).length,
    0
  );
  equal(edgeScenario(fixture(true).result, snapshot), undefined);
});

test("risk budget reprices with fixed costs and variable friction and floors to a cent", () => {
  const { result, snapshot } = fixture();
  const shock = 0.12;
  const adverse = edgeScenario(result, snapshot, shock)?.adverse;
  ok(adverse !== undefined);
  const spec = {
    budget: 27.5,
    capital: 1000,
    fixed: 0.25,
    costUsd: 1.25,
    adverse,
  };
  const size = stressSize(spec);
  ok(size);
  const loss = (capital: number) =>
    -(
      edgeScenario(
        { ...result, capital, costUsd: 0.25 + capital * 0.001 },
        snapshot,
        shock
      )?.adverse ?? 0
    );
  ok(loss(size) <= spec.budget);
  ok(loss(size + 0.01) > spec.budget);
  equal(stressSize({ ...spec, budget: 0.25 }), undefined);
  equal(stressSize({ ...spec, adverse: -0.25 }), undefined);
});

test("shared setups retain timestamps and range rules without archived costs", () => {
  const { result, data } = fixture();
  const fields = {
    low: "95",
    high: "105",
    capital: "1000",
    lookback: splitLookback(2),
  };
  const path = setupPath(result, fields);
  const query = path.split("?")[1];
  const now = result.end + 60_000;
  const shared = readSetup(query, data.market, now);
  deepEqual(shared, { end: result.end, fields });
  ok(shared);
  const input = parseSimulation(data.market, shared.fields, shared.end);
  ok(typeof input !== "string");
  deepEqual(input, {
    pool,
    capital: result.capital,
    minutes: result.minutes,
    range: result.range,
    end: result.end,
  });
  equal(readSetup(query, fixture(true).data.market, now), undefined);
  equal(readSetup(query, data.market, result.start), undefined);
});

test("portable replay verifies all balances offline and omits unrelated live data", async () => {
  const props = fixture();
  const extra = { sessionToken: "exclude-me" };
  const file = await createReplayEvidence({
    ...props,
    result: Object.assign(props.result, extra),
    snapshot: Object.assign(props.snapshot, extra),
    data: Object.assign(props.data, extra),
  });
  const encoded = JSON.stringify(file);
  ok(!encoded.includes(extra.sessionToken));
  ok(!encoded.includes("protocolFeeRate"));
  match(file.sha256, hashPattern);
  equal(file.payload.format, "fabriq-ranchlab-replay-v2");
  equal(file.payload.preset?.matchingProfile, "Balanced");
  equal(file.payload.preset?.interval, "1m");
  equal(file.payload.preset?.windowMinutes, 180);
  equal(file.payload.baseMint, base);
  equal(file.payload.quoteMint, quote);
  equal(file.payload.snapshot.samples[1].chainSlot, 470_000_297);
  equal(file.payload.snapshot.samples[1].updatedSlot, 470_000_290);
  const verified = await verifyReplayEvidence(JSON.parse(encoded));
  equal(verified.poolFees, 20);
  equal(verified.costUsd, 1.25);
  equal(verified.pnl, props.result.pnl);
  deepEqual(verified.pnlSeries, props.result.pnlSeries);
});

test("pre-orientation exports resolve byte order from mints only for known sorted tick venues", () => {
  const xsol = "4sWNB8zGWHkh6UnmwiEtzNxL4XrN7uK9tosbESbJFfVs";
  equal(legacyTickOrder("raydium_clmm", xsol, base), true);
  equal(legacyTickOrder("orca_whirlpool", base, quote), false);
  equal(legacyTickOrder("orca_whirlpool", quote, base), true);
  equal(legacyTickOrder("orca_whirlpool", "1".repeat(32), base), false);
  equal(legacyTickOrder("meteora_dlmm", quote, base), undefined);
});
test("Orca protocol rates and orientation survive capture, export and offline verification", async () => {
  const props = fixture();
  const { market, data } = restoreReplay(props.snapshot);
  market.inverted = false;
  data.helius.samples[0].protocolFeeRate = 1300;
  data.helius.samples[1].protocolFeeRate = 0;
  const snapshot = captureReplay(market, data);
  const file = await createReplayEvidence({ ...props, snapshot });
  const parsed = JSON.parse(JSON.stringify(file));
  const restored = restoreReplay(parsed.payload.snapshot);
  equal(restored.market.inverted, false);
  equal(restored.data.history.inverted, false);
  deepEqual(
    restored.data.helius.samples.map((s) => s.protocolFeeRate),
    [1300, 0]
  );
  equal((await verifyReplayEvidence(parsed)).fees, props.result.fees);
});

test("invalid or non-Orca protocol shares fail even with a matching checksum", async () => {
  const props = fixture();
  const { market, data } = restoreReplay(props.snapshot);
  for (const rate of [-1, 1.5, 10_001]) {
    data.helius.samples[0].protocolFeeRate = rate;
    throws(() => captureReplay(market, data), rateError);
    props.snapshot.samples[0].protocolFeeRate = rate;
    await rejects(
      verifyReplayEvidence(await createReplayEvidence(props)),
      rateError
    );
  }
  const other = fixture(true);
  other.snapshot.samples = [
    { ...props.snapshot.samples[0], protocolFeeRate: 1300 },
  ];
  await rejects(
    verifyReplayEvidence(await createReplayEvidence(other)),
    rateError
  );
});

test("legacy closing-only curves verify on their original basis and reopen with net marks", async () => {
  const props = fixture();
  const { market, data } = restoreReplay(props.snapshot);
  const legacy = replay(props.result, market, data, { legacyCloseCosts: true });
  const file = await createReplayEvidence({ ...props, result: legacy });
  // A v2 file must never accept a mix of gross and net marks.
  await rejects(verifyReplayEvidence(file), resultError);
  file.payload.format = "fabriq-ranchlab-replay-v1";
  const read = () => {
    file.sha256 = createHash("sha256")
      .update(JSON.stringify(file.payload))
      .digest("hex");
    return verifyReplayEvidence(file);
  };
  equal(legacy.pnlSeries[0].pnl, 0);
  const verified = await read();
  deepEqual(verified.pnlSeries, props.result.pnlSeries);
  equal(verified.maxDrawdown, props.result.maxDrawdown);
  equal(verified.pnl, legacy.pnl);
  file.payload.format = `fabriq-${previousNamespace}-replay-v1`;
  deepEqual(await read(), verified);
  file.payload.result.pnlSeries[1].pnl += 0.01;
  await rejects(read(), resultError);
});

test("previously downloaded v2 replays verify against their original checksums", async () => {
  const file = await createReplayEvidence(fixture());
  const current = await verifyReplayEvidence(file);
  file.payload.format = `fabriq-${previousNamespace}-replay-v2`;
  await rejects(verifyReplayEvidence(file), checksumError);
  file.sha256 = createHash("sha256")
    .update(JSON.stringify(file.payload))
    .digest("hex");
  deepEqual(await verifyReplayEvidence(file), current);
});

test("unknown replay identifiers fail even with a matching checksum", async () => {
  const file = await createReplayEvidence(fixture());
  for (const name of ["fabriq-other-replay-v2", "fabriq-ranchlab-replay-v3"]) {
    file.payload.format = name;
    file.sha256 = createHash("sha256")
      .update(JSON.stringify(file.payload))
      .digest("hex");
    await rejects(verifyReplayEvidence(file), checksumError);
  }
});

test("a checksum alone cannot make altered fee or P&L numbers verify", async () => {
  const file = await createReplayEvidence(fixture());
  file.payload.result.fees += 10;
  await rejects(verifyReplayEvidence(file), checksumError);
  file.sha256 = createHash("sha256")
    .update(JSON.stringify(file.payload))
    .digest("hex");
  await rejects(verifyReplayEvidence(file), resultError);
});

test("full range, missing samples and fallback coverage survive JSON export", async () => {
  const file = await createReplayEvidence(fixture(true));
  equal(file.payload.preset, null);
  const result = await verifyReplayEvidence(JSON.parse(JSON.stringify(file)));
  equal(result.range, null);
  equal(result.coverage.tvlFeeShare, 1);
  equal(result.helius.status, "unavailable");
});

test("rejects a mismatched window and omits unrelated pre-entry presets", async () => {
  const props = fixture();
  const file = await createReplayEvidence({
    ...props,
    book: { ...book, asOf: start + 300_000 },
  });
  equal(file.payload.preset, null);
  const otherHorizon = await createReplayEvidence({
    ...props,
    book: { ...book, interval: "5m", windowMinutes: 1440 },
  });
  equal(otherHorizon.payload.preset, null);
  props.snapshot.start -= 60_000;
  await rejects(createReplayEvidence(props), windowError);
});
