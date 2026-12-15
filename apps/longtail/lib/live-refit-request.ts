import {
  intervalMs,
  maxReplaySnapshots,
  type Pool,
  type PoolCandles,
  type PoolChart,
  replayDelayMs,
  type SimulationResult,
  simulationQuery,
} from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { api } from "./data";
import {
  liveRefitData,
  QuoteCoverageError,
  supportsDailyStudy,
} from "./live-refit-data";
import { SOL_MARKET } from "./paired-history";
import { hourlyHistory } from "./refit-history";

type Request = (url: string, init: RequestInit) => Promise<Response>;
type Source = Pick<Pool, "address" | "base"> & { quote?: string };
type Step = "candles" | "depth";
const minutes = 30 * 1440;
const day = intervalMs["1d"];

class StudyError extends Error {}

async function read<T>(
  request: Request,
  path: string,
  signal: AbortSignal,
  timeout: number
): Promise<T> {
  signal.throwIfAborted();
  const response = await request(`${api}/v1/${path}`, {
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
  });
  if (response.status === 429) {
    throw new StudyError("The study service is busy. Try again shortly.");
  }
  if (!response.ok) {
    throw new Error("History unavailable");
  }
  return response.json();
}

function matchesMarket(page: PoolChart, source: Source) {
  return (
    page.market?.address === source.address &&
    page.market.base === source.base &&
    (source.quote === undefined || page.market.quote === source.quote)
  );
}

async function candles(
  request: Request,
  source: Source,
  end: number,
  signal: AbortSignal
) {
  const pages: PoolCandles[] = [];
  let before = end;
  for (let i = 0; i < 2; i++) {
    const query = new URLSearchParams({
      pool: source.address,
      interval: "1h",
      before: String(before),
    });
    const page = await read<PoolChart>(
      request,
      `candles?${query}`,
      signal,
      15_000
    );
    if (
      page.source !== "CoinGecko" ||
      page.interval !== "1h" ||
      page.pool !== source.address ||
      page.base !== source.base ||
      !matchesMarket(page, source) ||
      !Array.isArray(page.bars) ||
      !page.bars.length ||
      page.bars.length > 400
    ) {
      throw new Error("Invalid hourly history");
    }
    const oldest = Math.min(...page.bars.map((bar) => bar.time));
    if (
      !Number.isSafeInteger(oldest) ||
      oldest >= before ||
      oldest % intervalMs["1h"] !== 0
    ) {
      throw new Error("Invalid hourly cursor");
    }
    pages.push(page);
    before = oldest;
  }
  return { pages, bars: hourlyHistory(pages, source, end) };
}

// Complete the cheap checks before requesting any historical account reads.
async function histories(
  request: Request,
  market: Pool,
  end: number,
  signal: AbortSignal
) {
  const { pages: assetPages, bars } = await candles(
    request,
    market,
    end,
    signal
  );
  for (let i = 24; i < bars.length; i += 24) {
    if (
      !(bars[i - 1].volume && bars[i + 23].volume) ||
      bars.slice(i - 24, i).filter((bar) => bar.volume > 0).length < 12
    ) {
      throw new StudyError(
        "Too few trades at daily boundaries or during range fitting. Try a more active pool."
      );
    }
  }
  if (market.quote !== SOL_MARKET.base) {
    return { assetPages };
  }
  const sol = await candles(request, SOL_MARKET, end, signal);
  if (sol.bars.some((bar) => !bar.volume)) {
    throw new StudyError("SOL price history is incomplete. Try again later.");
  }
  return { assetPages, solPages: sol.pages };
}

async function depth(
  request: Request,
  market: Pool,
  end: number,
  signal: AbortSignal
) {
  // Only the raw history is used. A neutral full-range request keeps the
  // returned snapshot independent of edits to the user's daily positions.
  const query = simulationQuery(
    { pool: market.address, capital: 1000, range: null, minutes, end },
    { replay: true }
  );
  const replay = await read<SimulationResult & { snapshot: ReplaySnapshot }>(
    request,
    `simulation?${query}`,
    signal,
    42_000
  );
  const { snapshot } = replay;
  const start = end - 30 * day;
  if (
    replay.pool !== market.address ||
    replay.minutes !== minutes ||
    replay.start !== start ||
    replay.end !== end ||
    snapshot?.version !== 1 ||
    snapshot.start !== start ||
    snapshot.end !== end ||
    snapshot.market.dex !== market.dex ||
    snapshot.market.binStep !== market.binStep
  ) {
    throw new Error("Invalid historical depth");
  }
  if (
    snapshot.status !== "complete" ||
    snapshot.samples?.length !== maxReplaySnapshots
  ) {
    throw new StudyError(
      "The study needs all 100 historical depth samples. Try another pool or date."
    );
  }
  return snapshot;
}

export function createDailyStudyLoader(request: Request) {
  return async function load(
    market: Pool,
    end: number,
    signal: AbortSignal,
    progress: (step: Step) => void
  ): Promise<ReturnType<typeof liveRefitData>> {
    signal.throwIfAborted();
    if (!supportsDailyStudy(market)) {
      throw new StudyError(
        "Choose a supported concentrated pool with a known fee tier."
      );
    }
    if (
      !Number.isSafeInteger(end) ||
      end % day !== 0 ||
      end < 1_000_000_000_000 + 31 * day ||
      end > Date.now() - replayDelayMs
    ) {
      throw new StudyError("Use a completed UTC day for the study.");
    }
    let step: Step = "candles";
    try {
      progress(step);
      const pages = await histories(request, market, end, signal);
      signal.throwIfAborted();
      step = "depth";
      progress(step);
      const snapshot = await depth(request, market, end, signal);
      signal.throwIfAborted();
      return liveRefitData({ market, end, snapshot, ...pages });
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof StudyError || error instanceof QuoteCoverageError) {
        throw error;
      }
      throw new StudyError(
        step === "candles"
          ? "This study needs 31 complete days of CoinGecko hourly candles. Try another pool or date."
          : "Could not verify 30 days of pool depth and prices. Try again or choose a different pool."
      );
    }
  };
}

export const loadDailyStudy = createDailyStudyLoader((url, init) =>
  fetch(url, init)
);
