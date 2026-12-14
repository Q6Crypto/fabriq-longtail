import { type Pool, supportsRanges } from "@fabriq/longtail-contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  dailyStress,
  type Recommendations,
  recommendationCutoff,
  recommendationWindow,
  recommendRanges,
} from "./range-recommendations";
import { getHistory } from "./use-pool-chart";

type Result = Recommendations | "insufficient" | "unavailable";

function useDailyLosses(address: string, base: string, entry?: number) {
  const before =
    entry === undefined ? undefined : recommendationCutoff(entry, "1d");
  const key = `${address}/${base}/${before}`;
  const [history, save] = useState<{
    key: string;
    stress: Recommendations["stress"];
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
      if (!controller.signal.aborted) {
        save({
          key,
          stress: page
            ? dailyStress(page, { address, base }, before)
            : undefined,
        });
      }
    }, 300);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [key, before, address, base, history?.key]);
  return history?.key === key ? history.stress : undefined;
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
  const stress = useDailyLosses(address, base, before);
  const book = useMemo(() => {
    if (typeof result !== "object") {
      return;
    }
    return stress && result.source === "CoinGecko"
      ? { ...result, stress }
      : result;
  }, [result, stress]);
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
