import type {
  ChartInterval,
  PoolChart,
  Tick,
} from "@fabriq/ranchlab-contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./data";
import { candleCache, candleRefreshMs, poolSeries } from "./pool-series";
import { watchPool } from "./pool-stream";

function usePoolSwaps(pool: string) {
  const [swaps, set] = useState<{ connected: boolean; slots: Tick[] }>({
    connected: false,
    slots: [],
  });
  useEffect(() => watchPool(pool, set), [pool]);
  return swaps;
}

export async function getHistory(
  pool: string,
  interval: ChartInterval,
  signal: AbortSignal,
  before?: number
) {
  const query = new URLSearchParams({ pool, interval });
  if (before !== undefined) {
    query.set("before", String(before));
  }
  const response = await fetch(`${api}/v1/candles?${query}`, {
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error("History unavailable");
  }
  const next: PoolChart = await response.json();
  if (
    next.pool !== pool ||
    next.interval !== interval ||
    next.base !== next.market.base ||
    !Array.isArray(next.bars)
  ) {
    throw new Error("Unexpected pool history");
  }
  return next;
}

function useHistory(pool: string, interval: ChartInterval) {
  const [history, setHistory] = useState<PoolChart | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [recent] = useState(candleCache<PoolChart>);
  const request = useRef<() => void>(undefined);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let busy = false;
    setError("");
    setRefreshing(false);
    function apply(next: PoolChart | null) {
      if (!next) {
        setError("Chart history is unavailable for this pool.");
        return;
      }
      if (!next.bars.length) {
        setHistory((current) =>
          current?.pool === pool && current.bars.length ? current : next
        );
        setError(`No ${interval} candles available yet.`);
        return;
      }
      recent.remember(next);
      setHistory(next);
      setError(
        Date.now() - next.fetchedAt > 90_000 ? "Candle history is delayed." : ""
      );
    }
    async function refresh() {
      if (busy || document.hidden || controller.signal.aborted) {
        return;
      }
      clearTimeout(timer);
      busy = true;
      // Keep the last known state visible until the retry actually succeeds.
      setRefreshing(true);
      const next = await getHistory(pool, interval, controller.signal).catch(
        () => "unavailable" as const
      );
      busy = false;
      if (controller.signal.aborted) {
        return;
      }
      setRefreshing(false);
      if (next === "unavailable") {
        setError("Couldn’t load chart history.");
      } else {
        apply(next);
      }
      timer = setTimeout(
        refresh,
        next === "unavailable" ? 12_000 : candleRefreshMs
      );
    }
    request.current = refresh;
    const cached = recent.read(pool, interval, Date.now());
    if (cached) {
      setHistory(cached.page);
      timer = setTimeout(refresh, cached.refreshIn);
    } else {
      queueMicrotask(refresh);
    }
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [pool, interval, recent]);
  return {
    history: history?.pool === pool ? history : null,
    error,
    refreshing,
    refresh: () => request.current?.(),
  };
}

export function usePoolChart(pool: string, interval: ChartInterval) {
  const { slots, connected } = usePoolSwaps(pool);
  const { history, error, refresh, refreshing } = useHistory(pool, interval);
  const bars = useMemo(
    () => (history ? poolSeries(history, slots) : []),
    [history, slots]
  );
  return {
    history,
    bars,
    connected,
    lastSwap: slots.at(-1)?.time,
    tick: slots.at(-1),
    error,
    refresh,
    refreshing,
  };
}
