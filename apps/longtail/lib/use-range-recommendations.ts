import {
  type Pool,
  type PoolChart,
  supportsRanges,
} from "@fabriq/longtail-contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { pairedMoves, SOL_MARKET } from "./paired-history";
import {
  dailyStress,
  type Recommendations,
  recommendationCutoff,
  recommendationWindow,
  recommendRanges,
} from "./range-recommendations";
import { getHistory } from "./use-pool-chart";

type Result = Recommendations | "insufficient" | "unavailable";

function usePairedHistory(page?: PoolChart, before?: number) {
  const [state, set] = useState<{
    page: PoolChart;
    before: number;
    paired: Recommendations["paired"];
  }>();
  useEffect(() => {
    if (!page || before === undefined) {
      return;
    }
    const controller = new AbortController();
    async function loadReference(token: PoolChart, cutoff: number) {
      const sol = await getHistory(
        SOL_MARKET.address,
        "1d",
        controller.signal,
        cutoff
      ).catch(() => null);
      if (sol && !controller.signal.aborted) {
        set({
          page: token,
          before: cutoff,
          paired: pairedMoves(token, sol, token.market, cutoff),
        });
      }
    }
    loadReference(page, before);
    return () => controller.abort();
  }, [page, before]);
  return state && state.page === page && state.before === before
    ? state.paired
    : undefined;
}
function useDailyLosses({ address, base, quote }: Pool, entry?: number) {
  const before =
    entry === undefined ? undefined : recommendationCutoff(entry, "1d");
  const key = `${address}/${base}/${quote}/${before}`;
  const [history, save] = useState<{
    key: string;
    stress: Recommendations["stress"];
    page?: PoolChart;
  }>();
  useEffect(() => {
    if (before === undefined || history?.key === key) {
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const page = await getHistory(
        address,
        "1d",
        controller.signal,
        before
      ).catch(() => null);
      if (controller.signal.aborted) {
        return;
      }
      const stress = page
        ? dailyStress(page, { address, base }, before)
        : undefined;
      if (
        !(page && stress) ||
        quote !== SOL_MARKET.base ||
        page.market.quote !== quote
      ) {
        save({ key, stress });
        return;
      }
      save({ key, stress, page });
    }, 300);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [key, before, address, base, quote, history?.key]);
  const current = history?.key === key ? history : undefined;
  const paired = usePairedHistory(current?.page, before);
  return { stress: current?.stress, paired };
}

function remember(
  cache: Map<string, Recommendations>,
  key: string,
  result: Recommendations
) {
  const oldest = cache.keys().next().value;
  if (cache.size >= 12 && oldest) {
    cache.delete(oldest);
  }
  cache.set(key, result);
}

async function load(
  market: Parameters<typeof recommendRanges>[0],
  before: number,
  minutes: number,
  signal: AbortSignal
): Promise<Result> {
  try {
    const page = await getHistory(
      market.address,
      recommendationWindow(minutes).interval,
      signal,
      before
    );
    if (!page) {
      return "unavailable";
    }
    return recommendRanges(market, page, before, minutes) ?? "insufficient";
  } catch {
    return "unavailable";
  }
}

export function useRangeRecommendations(
  pool: Pool,
  entry?: number,
  minutes = 1440
) {
  const { address, base, dex, binStep } = pool;
  const { interval, windowMinutes } = recommendationWindow(minutes);
  const before =
    entry !== undefined && supportsRanges(pool)
      ? recommendationCutoff(entry, interval)
      : undefined;
  const key = `${address}/${base}/${dex}/${binStep}/${before}/${windowMinutes}`;
  const [response, setResponse] = useState<{ key: string; result: Result }>();
  const cache = useRef(new Map<string, Recommendations>());
  useEffect(() => {
    if (before === undefined || response?.key === key) {
      return;
    }
    const previous = cache.current.get(key);
    if (previous) {
      setResponse({ key, result: previous });
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    // A single cursor supplies all three profiles. Debounce typed durations.
    const timer = setTimeout(async () => {
      const result = await load(
        { address, base, dex, binStep },
        before,
        windowMinutes,
        signal
      );
      if (signal.aborted) {
        return;
      }
      if (typeof result === "object") {
        remember(cache.current, key, result);
      }
      setResponse({ key, result });
    }, 220);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [address, base, dex, binStep, before, windowMinutes, key, response?.key]);
  const result = response?.key === key ? response.result : undefined;
  const { stress, paired } = useDailyLosses(pool, before);
  const book = useMemo(() => {
    if (typeof result !== "object") {
      return;
    }
    return stress && result.source === "CoinGecko"
      ? { ...result, stress, paired }
      : result;
  }, [result, stress, paired]);
  function retry() {
    setResponse(undefined);
  }
  return {
    book,
    status:
      typeof result === "object"
        ? "ready"
        : (result ?? (before === undefined ? "idle" : "loading")),
    retry,
  } as const;
}
