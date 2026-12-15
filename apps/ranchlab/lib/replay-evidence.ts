import {
  addressPattern,
  intervalMs,
  maxCapital,
  type PoolChart,
  type PriceRange,
  type SimulationResult,
  validRange,
} from "@fabriq/ranchlab-contracts";
import { legacyTickOrder } from "@fabriq/ranchlab-contracts/position";
import {
  type ReplaySnapshot,
  replay,
  restoreReplay,
} from "@fabriq/ranchlab-contracts/replay";
import { atSharedClose, type SharedClose } from "./exit-valuation";
import { previousNamespace } from "./legacy-namespace";
import { type PairedInputs, pairedReport } from "./paired-evidence";
import { SOL_MARKET } from "./paired-history";
import {
  profiles,
  type Recommendations,
  recommendationCutoff,
  recommendationWindow,
} from "./range-recommendations";

const legacyFormat = "fabriq-ranchlab-replay-v1";
const format = "fabriq-ranchlab-replay-v2";
export const evidenceCaveat =
  "The checksum detects accidental changes. Anyone can edit and rehash this unsigned file. Replaying the math cannot authenticate the original market data.";

export type ReplayExport = {
  data: Pick<PoolChart, "pool" | "source"> & {
    market: Pick<PoolChart["market"], "address" | "base" | "quote" | "dex">;
  };
  rangePool?: string;
  costs?: { fixedUsd: number; swapBps: number };
  sharedClose?: SharedClose;
  paired?: PairedInputs;
  result: SimulationResult;
  snapshot: ReplaySnapshot;
  book?: Recommendations;
};

function bounds(range: PriceRange | null) {
  return range ? { low: range.low, high: range.high } : null;
}

export function matchingPreset(
  result: SimulationResult,
  book?: Recommendations
) {
  const { interval, windowMinutes } = recommendationWindow(result.minutes);
  if (
    !book ||
    book.interval !== interval ||
    book.windowMinutes !== windowMinutes
  ) {
    return null;
  }
  const before = recommendationCutoff(result.start, book.interval);
  const maxAge = Math.max(30 * intervalMs["1m"], 2 * intervalMs[book.interval]);
  if (book.asOf > before || before - book.asOf > maxAge) {
    return null;
  }
  const match = profiles.find((name) => {
    const band = book.bands[name];
    return (
      Number(band.low) === result.range?.low &&
      Number(band.high) === result.range.high
    );
  });
  return match
    ? {
        matchingProfile: match,
        source: book.source,
        interval: book.interval,
        windowMinutes: book.windowMinutes,
        before,
        lastCloseAt: book.asOf,
        lastCloseUsd: book.anchor,
        tradedCandles: book.count,
        widthFraction: book.bands[match].width,
      }
    : null;
}

// Select the fields explicitly. Never serialize the live chart, comparison
// run token, browser storage, or any other participant's positions.
function summarize(r: SimulationResult) {
  return {
    model: r.model,
    start: r.start,
    end: r.end,
    effectiveRange: bounds(r.effectiveRange),
    entry: { base: r.entry.base, quote: r.entry.quote },
    exit: { base: r.exit.base, quote: r.exit.quote },
    entryPrice: r.entryPrice,
    exitPrice: r.exitPrice,
    entryQuoteUsd: r.entryQuoteUsd,
    exitQuoteUsd: r.exitQuoteUsd,
    poolFees: r.poolFees,
    fees: r.fees,
    impermanentLoss: r.impermanentLoss,
    holdValue: r.holdValue,
    finalValue: r.finalValue,
    pnl: r.pnl,
    versusHolding: r.finalValue - r.holdValue,
    inRange: r.inRange,
    maxDrawdown: r.maxDrawdown,
    maxDrawdownUsd: r.maxDrawdownUsd,
    breakEvenFees: r.breakEvenFees,
    coverage: {
      estimatedPriceMinutes: r.coverage.estimatedPriceMinutes,
      carriedMinutes: r.coverage.carriedMinutes ?? 0,
      hourlyFeeMinutes: r.coverage.hourlyFeeMinutes,
      tvlFeeShare: r.coverage.tvlFeeShare,
      missingFeesUsd: r.coverage.missingFeesUsd,
    },
    helius: {
      status: r.helius.status,
      requested: r.helius.requested,
      samples: r.helius.samples,
      depthSamples: r.helius.depthSamples,
      zeroDepthSamples: r.helius.zeroDepthSamples,
    },
    pnlSeries: r.pnlSeries.map(({ time, pnl }) => ({ time, pnl })),
  };
}

function exportSnapshot(snapshot: ReplaySnapshot): ReplaySnapshot {
  const { market, samples } = snapshot;
  return {
    version: snapshot.version,
    start: snapshot.start,
    end: snapshot.end,
    market: {
      dex: market.dex,
      inverted: market.inverted,
      binStep: market.binStep,
      baseDecimals: market.baseDecimals,
      quoteDecimals: market.quoteDecimals,
    },
    requested: snapshot.requested,
    status: snapshot.status,
    estimatedPriceMinutes: snapshot.estimatedPriceMinutes,
    hourlyFeeMinutes: snapshot.hourlyFeeMinutes,
    carriedMinutes: snapshot.carriedMinutes,
    rows: snapshot.rows,
    samples: samples.map((sample) => ({
      slot: sample.slot,
      chainSlot: sample.chainSlot,
      updatedSlot: sample.updatedSlot,
      price: sample.price,
      liquidity: sample.liquidity,
      binValue: sample.binValue,
      binBaseFraction: sample.binBaseFraction,
      protocolFeeRate: sample.protocolFeeRate,
    })),
  };
}

function record(
  {
    data,
    result,
    snapshot,
    book,
    rangePool,
    costs,
    sharedClose,
    paired,
  }: ReplayExport,
  audience: "archive" | "app"
) {
  if (
    data.pool !== result.pool ||
    data.market.address !== result.pool ||
    data.market.dex !== snapshot.market.dex ||
    result.start !== snapshot.start ||
    result.end !== snapshot.end
  ) {
    throw new Error("Replay and pool window do not match.");
  }
  const preset = matchingPreset(result, book);
  const forApp = audience === "app";
  return {
    format,
    network: "solana-mainnet-beta",
    baseMint: data.market.base,
    quoteMint: data.market.quote,
    input: {
      pool: result.pool,
      capital: result.capital,
      costUsd: result.costUsd ?? 0,
      range: bounds(result.range),
      minutes: result.minutes,
      end: result.end,
      costs: costs && { fixedUsd: costs.fixedUsd, swapBps: costs.swapBps },
    },
    sources: {
      candles: forApp ? "Pool OHLCV" : data.source,
      rangePool,
      minuteMarksAndFees: "Fabriq",
      historicalAccounts: "Helius",
    },
    preset: forApp && preset ? { ...preset, source: "Pool OHLCV" } : preset,
    result: summarize(result),
    sharedExit: sharedClose && atSharedClose(result, sharedClose),
    pairedRisk: pairedReport(result, snapshot, paired, {
      fixedUsd: costs?.fixedUsd,
      audience,
    }),
    snapshot: exportSnapshot(snapshot),
    notes: [
      "UTC timestamps are milliseconds. Position values, bounds and fees are USD. Token balances exclude fees.",
      "Drawdown starts from the original deposit.",
      ...(paired
        ? [
            "Paired USD returns are fractions ending on the given UTC day. Loss sizing earns no fees. Fixed-fee counts hold replay fee income constant and compare the same price moves at half fees. Actual historical fee income varies.",
          ]
        : []),
      ...(!forApp && paired?.volume?.volumeUsd !== undefined
        ? [
            "The CoinGecko check replaces fees first. When a traded exit close is available, it also reprices the base tokens with the quote mark unchanged. The daily calibration compresses a 24-hour replay to its two price endpoints and assumes uniform volume between them. It can miss crossings.",
          ]
        : []),
      ...(paired?.turnover
        ? [
            "Rolling tests replay consecutive pre-entry daily returns. The pool’s gross USD fees per basis point of daily volume are stored as perBps. Assume uniform volume along each log-price segment, the replay’s time-weighted active share, one round trip and unchanged fee terms. Windows can overlap. These are modeled scenarios.",
          ]
        : []),
      ...(paired?.plan?.dailyLoss
        ? [
            "Rolling loss sizing uses the largest loss from the original deposit at entry or any daily close, after one round trip and excluding all LP fees. The 95th percentile uses nearest rank. The separate closedOver count includes modeled fees at exit. Losses between marks may be larger.",
          ]
        : []),
      ...(paired?.plan
        ? [
            "Compare full daily turnover with fees capped at the replay’s average daily volume. Both paths hold liquidity competition fixed. A rolling fit changes the scenario inventory and depth share only. Fit metadata describes a single range chosen before the replay and reused for every window.",
          ]
        : []),
      ...(sharedClose
        ? [
            "The selected venue card uses sharedExit. The result field preserves this pool’s own closing prices. Both valuations use the same balances, fees and costs.",
          ]
        : []),
      "Rows contain six numbers per minute including the opening mark. Price, low, high, quote USD, pool LP fees USD and TVL USD. Zero prices repeat the last close, zero extremes use the close and zero TVL means unknown.",
      "Sample slot is the zero-based minute index. chainSlot and updatedSlot, when available, are Solana slots.",
      "This is a historical estimate. Depth is sampled, partial range crossings are approximated, and TVL may stand in for missing depth. Preset metadata summarizes earlier candles and is not independently verified.",
      evidenceCaveat,
    ],
  };
}

async function digest(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (n) =>
    n.toString(16).padStart(2, "0")
  ).join("");
}

export async function createReplayEvidence(
  props: ReplayExport,
  audience: "archive" | "app" = "archive"
) {
  const payload = record(props, audience);
  return { sha256: await digest(payload), payload };
}

type Evidence = Awaited<ReturnType<typeof createReplayEvidence>>;

function checkCosts({ input }: Evidence["payload"]) {
  if (input.costs === undefined) {
    return;
  }
  const { fixedUsd, swapBps } = input.costs;
  if (
    !(
      [fixedUsd, swapBps].every(
        (value) => Number.isFinite(value) && value >= 0
      ) && close(input.costUsd, fixedUsd + input.capital * (swapBps / 10_000))
    )
  ) {
    throw new Error("Round-trip costs do not match the saved setup.");
  }
}

function checkInputs({
  baseMint,
  quoteMint,
  input,
  snapshot,
}: Evidence["payload"]) {
  if (
    ![baseMint, quoteMint, input.pool].every(
      (id) => typeof id === "string" && addressPattern.test(id)
    ) ||
    baseMint === quoteMint ||
    !Number.isFinite(input.capital) ||
    input.capital < 0.01 ||
    input.capital > maxCapital ||
    !Number.isFinite(input.costUsd) ||
    input.costUsd < 0 ||
    input.costUsd > input.capital ||
    (input.range !== null && !validRange(input.range)) ||
    input.end !== snapshot.end ||
    input.end % intervalMs["1m"] !== 0 ||
    input.minutes !== (snapshot.end - snapshot.start) / intervalMs["1m"]
  ) {
    throw new Error("Invalid replay inputs.");
  }
}

function checkSnapshot(
  { rows, samples, requested }: ReplaySnapshot,
  minutes: number
) {
  if (
    !(
      Array.isArray(rows) &&
      rows.every((n) => Number.isFinite(n) && n >= 0) &&
      Array.isArray(samples)
    ) ||
    samples.length > requested ||
    rows[4] !== 0
  ) {
    throw new Error("Malformed replay history.");
  }
  let prior = -1;
  for (const { slot, chainSlot, updatedSlot, price } of samples) {
    if (
      !Number.isSafeInteger(slot) ||
      slot <= prior ||
      slot > minutes ||
      !Number.isFinite(price) ||
      price <= 0 ||
      (chainSlot !== undefined &&
        updatedSlot !== undefined &&
        updatedSlot > chainSlot)
    ) {
      throw new Error("Malformed account sample.");
    }
    prior = slot;
  }
}

// Allow floating-point differences between the browser and Bun.
function close(actual: number, expected: number) {
  return (
    Number.isFinite(actual) &&
    Number.isFinite(expected) &&
    Math.abs(actual - expected) <= Math.max(1e-8, 1e-10 * Math.abs(expected))
  );
}

// Traverse only the known shape produced by the local model.
function matches(actual: unknown, expected: unknown): boolean {
  if (typeof expected === "number") {
    return typeof actual === "number" && close(actual, expected);
  }
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      expected.length === actual.length &&
      expected.every((item, i) => matches(actual[i], item))
    );
  }
  if (expected !== null && typeof expected === "object") {
    return (
      actual !== null &&
      typeof actual === "object" &&
      Object.entries(expected).every(([key, value]) => {
        const stored = Reflect.get(actual, key);
        return key === "time" ||
          key === "start" ||
          key === "end" ||
          key === "day"
          ? stored === value
          : matches(stored, value);
      })
    );
  }
  return actual === expected;
}

function checkBalances({ input, result, snapshot }: Evidence["payload"]) {
  const { entry, exit, exitPrice, exitQuoteUsd, fees } = result;
  const held = entry.base * exitPrice + entry.quote * exitQuoteUsd;
  const principal = exit.base * exitPrice + exit.quote * exitQuoteUsd;
  let poolFees = 0;
  for (let i = 10; i < snapshot.rows.length; i += 6) {
    poolFees += snapshot.rows[i];
  }
  if (
    !(
      close(result.poolFees, poolFees) &&
      close(result.holdValue, held) &&
      close(result.impermanentLoss, principal - held) &&
      close(result.finalValue, principal + fees - input.costUsd) &&
      close(result.pnl, result.finalValue - input.capital) &&
      close(result.versusHolding, fees + result.impermanentLoss - input.costUsd)
    )
  ) {
    throw new Error("Replay balances do not reconcile.");
  }
}

function replayVersion(name: unknown) {
  // Validate the checksum against the untouched download, including its original identifier.
  switch (name) {
    case legacyFormat:
    case `fabriq-${previousNamespace}-replay-v1`:
      return 1;
    case format:
    case `fabriq-${previousNamespace}-replay-v2`:
      return 2;
    default:
      return;
  }
}

export async function readReplayEvidence(value: unknown) {
  const file = value as Evidence;
  const version = replayVersion(file?.payload?.format);
  if (!version || file.sha256 !== (await digest(file.payload))) {
    throw new Error("Invalid replay format or SHA-256 mismatch.");
  }
  const legacyCloseCosts = version === 1;
  checkInputs(file.payload);
  checkCosts(file.payload);
  const { input, snapshot: stored, baseMint, quoteMint, result } = file.payload;
  checkSnapshot(stored, input.minutes);
  // Verify the original bytes before deriving missing orientation from
  // the recorded mint pair. Never rewrite a user's saved export.
  const { market: venue } = stored;
  const inverted =
    venue.inverted === undefined
      ? legacyTickOrder(venue.dex, baseMint, quoteMint)
      : venue.inverted;
  const snapshot = { ...stored, market: { ...venue, inverted } };
  const { market, data } = restoreReplay(snapshot);
  const calculated = replay(input, market, data, { legacyCloseCosts });
  // Old exports can select a different minute from an effectively flat
  // chart bucket. Still require an exact timestamp match to one full run.
  if (
    !(
      matches(result, summarize(calculated)) ||
      (legacyCloseCosts &&
        matches(
          result,
          summarize(
            replay(input, market, data, { legacyPlot: true, legacyCloseCosts })
          )
        ))
    )
  ) {
    throw new Error("Recorded results differ from the offline calculation.");
  }
  checkBalances(file.payload);
  const shared = file.payload.sharedExit;
  const sharedExit =
    shared === undefined ? undefined : atSharedClose(calculated, shared.mark);
  if (!matches(shared, sharedExit)) {
    throw new Error(
      "Shared exit prices do not reconcile with the saved position."
    );
  }
  // Verify v1 against its actual closing-only costs before returning the
  // consistent net curve used by the current UI. Final balances are identical.
  const original = legacyCloseCosts ? replay(input, market, data) : calculated;
  const pairedRisk = checkPaired(file.payload, original, snapshot);
  return { original, snapshot, baseMint, quoteMint, sharedExit, pairedRisk };
}

function checkPaired(
  payload: Evidence["payload"],
  result: SimulationResult,
  snapshot: ReplaySnapshot
) {
  const { pairedRisk, quoteMint, baseMint, sources, input } = payload;
  if (pairedRisk === undefined) {
    return;
  }
  const assumptions = pairedRisk.input;
  if (
    quoteMint !== SOL_MARKET.base ||
    baseMint === SOL_MARKET.base ||
    assumptions.basePool !== (sources.rangePool ?? result.pool)
  ) {
    throw new Error("Paired history does not match the token pair.");
  }
  const checked = pairedReport(result, snapshot, assumptions, {
    fixedUsd: input.costs?.fixedUsd,
    audience: sources.candles === "Pool OHLCV" ? "app" : "archive",
  });
  if (!matches(pairedRisk, checked)) {
    throw new Error(
      "Recorded risk results differ from the paired price scenarios."
    );
  }
  return checked;
}

export async function verifyReplayEvidence(value: unknown) {
  return (await readReplayEvidence(value)).original;
}
