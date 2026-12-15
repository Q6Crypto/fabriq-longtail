import {
  addressPattern,
  type Discovery,
  type SimulationInput,
  simulationInput,
  supportsRanges,
} from "@fabriq/ranchlab-contracts";
import { fullRangeOnly } from "@fabriq/ranchlab-contracts/position";
import {
  captureReplay,
  type ReplayData,
  replay,
} from "@fabriq/ranchlab-contracts/replay";
import {
  comparisonPeer,
  type MarketData,
  registerComparison,
} from "./comparisons";
import { readHeliusHistory } from "./helius-history";
import { preEntryRanking } from "./pre-entry";
import { createReplayQueue, type HistoryRequest } from "./replay-queue";
import {
  InsufficientHistory,
  loadSimulationHistory,
  replayClock,
} from "./simulation-history";
import { trackedPools } from "./tracked-pools";

async function load(
  { pair, window }: HistoryRequest,
  deadlineMs: number
): Promise<ReplayData> {
  const { market, base, quote } = pair;
  const history = await loadSimulationHistory(market, base, quote, window);
  const slots = history.points.map((point) => point.slot);
  const helius = await readHeliusHistory(
    market,
    history.baseDecimals,
    history.quoteDecimals,
    { slots, deadlineMs }
  );
  return { history, helius };
}

const cachedHistory = createReplayQueue(load);

function fail(error: string, status: number) {
  return Response.json({ error }, { status });
}

function venueFor({ market }: MarketData, { history }: ReplayData) {
  return {
    inverted: history.inverted ?? market.inverted,
    dex: market.dex,
    binStep: market.binStep,
    baseDecimals: history.baseDecimals,
    quoteDecimals: history.quoteDecimals,
  };
}

export async function comparisonResponse(params: URLSearchParams) {
  const peer = comparisonPeer(params);
  if (!peer) {
    return fail("Pool unavailable for this replay.", 404);
  }
  try {
    const history = await cachedHistory(peer);
    if (!history) {
      return fail("Comparison busy. Retry shortly.", 429);
    }
    const venue = venueFor(peer.pair, history);
    return Response.json({
      pool: peer.pair.market.address,
      snapshot: captureReplay(venue, history),
    });
  } catch (error) {
    if (error instanceof InsufficientHistory) {
      return fail(error.message, 422);
    }
    return fail("Peer history is unavailable.", 503);
  }
}

export async function simulationResponse(
  params: URLSearchParams,
  snapshot: Discovery | null
) {
  const input = simulationInput(params);
  if (
    !(input && addressPattern.test(input.pool)) ||
    params.getAll("pool").length !== 1
  ) {
    return fail("Invalid simulation parameters.", 400);
  }
  if (!snapshot) {
    return fail("The pool index is starting. Please retry.", 503);
  }
  let pair: MarketData | undefined;
  try {
    pair = await trackedPools.resolve(snapshot, input.pool);
  } catch {
    return fail("Pool index temporarily unavailable.", 503);
  }
  if (!pair) {
    return fail("Pool not found in the index.", 404);
  }
  const { market } = pair;
  if (input.range && !supportsRanges(market)) {
    return fail(fullRangeOnly, 400);
  }
  if (market.dex === "meteora_dlmm" && !(market.binStep && input.range)) {
    return fail(
      "DLMM positions require a bin step and explicit price bounds.",
      400
    );
  }
  return runSimulation(pair, input, params, snapshot);
}

async function runSimulation(
  pair: MarketData,
  input: SimulationInput,
  params: URLSearchParams,
  snapshot: Discovery
) {
  try {
    const settled = Math.floor(replayClock() / 60_000) * 60_000;
    const window = {
      minutes: input.minutes,
      endMs: input.end ?? settled,
      feesAsOfMs: settled,
    };
    const compare =
      params.get("compare") === "1" && params.get("replay") === "1";
    const listing = compare
      ? preEntryRanking(snapshot, pair, window)
      : undefined;
    const history = await cachedHistory({ pair, window });
    if (!history) {
      return fail("The replay service is busy. Try again shortly.", 429);
    }
    const venue = venueFor(pair, history);
    const result = replay(input, venue, history);
    if (params.get("replay") === "1") {
      return Response.json({
        ...result,
        comparison: compare
          ? registerComparison(snapshot, pair.market, window, await listing)
          : undefined,
        snapshot: captureReplay(venue, history),
      });
    }
    return Response.json(result);
  } catch (error) {
    if (error instanceof InsufficientHistory) {
      return fail(error.message, 422);
    }
    console.error(
      "Pool simulation failed",
      error instanceof Error ? error.name : "Unavailable"
    );
    return fail("Pool history is temporarily unavailable. Please retry.", 503);
  }
}
