import {
  addressPattern,
  type Discovery,
  type SimulationInput,
  simulationInput,
  supportsRanges,
} from "@fabriq/longtail-contracts";
import { fullRangeOnly } from "@fabriq/longtail-contracts/position";
import {
  captureReplay,
  type ReplayData,
  replay,
} from "@fabriq/longtail-contracts/replay";
import {
  comparisonPeer,
  getMarket,
  type MarketData,
  registerComparison,
} from "./comparisons";
import { readHeliusHistory } from "./helius-history";
import {
  feeCutoff,
  InsufficientHistory,
  loadSimulationHistory,
  type ReplayWindow,
  replayClock,
} from "./simulation-history";

type HistoryRequest = {
  pair: MarketData;
  window: ReplayWindow;
  started?: Set<string>;
};

async function load({ pair, window }: HistoryRequest): Promise<ReplayData> {
  const { market, base, quote } = pair;
  const history = await loadSimulationHistory(market, base, quote, window);
  const slots = history.points.map((point) => point.slot);
  const helius = await readHeliusHistory(
    market,
    history.baseDecimals,
    history.quoteDecimals,
    { slots }
  );
  return { history, helius };
}

// Cache the historical inputs, not a user's range or investment. Changing only
// the position reuses the same minute window and never replays a paid read.
const pending = new Map<string, Promise<ReplayData>>();
const recent = new Map<string, ReplayData>();
function cachedHistory(request: HistoryRequest) {
  const { pair, window, started } = request;
  const key = `${pair.market.address}/${pair.market.base}/${window.minutes}/${window.endMs}/${feeCutoff(window)}`;
  const current = recent.get(key) ?? pending.get(key);
  if (current) {
    started?.add(pair.market.address);
    return current;
  }
  if (started?.has(pair.market.address)) {
    throw new InsufficientHistory("This comparison is no longer available.");
  }
  // Leave a slot free for main simulations even when clients compare pools.
  if (pending.size >= (started ? 2 : 3)) {
    return null;
  }
  started?.add(pair.market.address);
  const task = load(request)
    .then((data) => {
      if (recent.size >= 16) {
        const oldest = recent.keys().next().value;
        if (oldest) {
          recent.delete(oldest);
        }
      }
      recent.set(key, data);
      return data;
    })
    .finally(() => pending.delete(key));
  pending.set(key, task);
  return task;
}

function fail(error: string, status: number) {
  return Response.json({ error }, { status });
}

function venueFor({ market }: MarketData, { history }: ReplayData) {
  return {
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

export function simulationResponse(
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
  const pair = getMarket(snapshot, input.pool);
  if (!pair) {
    return fail("This pool is no longer in Discovery.", 404);
  }
  const { market } = pair;
  if (input.range && !supportsRanges(market)) {
    return fail(fullRangeOnly, 400);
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
    const history = await cachedHistory({ pair, window });
    if (!history) {
      return fail("The replay service is busy. Try again shortly.", 429);
    }
    const venue = venueFor(pair, history);
    const result = replay(input, venue, history);
    if (params.get("replay") === "1") {
      return Response.json({
        ...result,
        comparison:
          params.get("compare") === "1"
            ? registerComparison(snapshot, pair.market, window)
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
