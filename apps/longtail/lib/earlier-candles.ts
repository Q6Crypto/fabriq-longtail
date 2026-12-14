import {
  type Candle,
  type ChartInterval,
  intervalMs,
} from "@fabriq/longtail-contracts";
import type { Vela } from "@luxalgo/vela";
import { getHistory } from "./use-pool-chart";

export type CandlePages = { bars: Candle[]; older: Candle[] };
export type PageState = "idle" | "loading" | "error";
type WindowRange = { from: number; to: number };

// WebSocket and REST updates replace only the moving tail. Keep candles
// displaced by a newly opened bar even while a previous page is in flight.
export function replaceTail(feed: CandlePages, next: Candle[]) {
  const first = next[0]?.time;
  if (first === undefined) {
    return;
  }
  if (first !== feed.bars[0]?.time) {
    feed.older = feed.older.concat(feed.bars).filter((bar) => bar.time < first);
  }
  feed.bars = next;
}
export function pageBars(
  feed: CandlePages,
  range: { from?: number; to?: number; limit?: number }
) {
  const all = feed.older.concat(feed.bars);
  const bars = all.filter(
    (bar) =>
      bar.time >= (range.from ?? 0) &&
      bar.time <= (range.to ?? Number.POSITIVE_INFINITY)
  );
  return bars.slice(-(range.limit ?? bars.length)).map((bar) => ({ ...bar }));
}

export function nearStart(
  view: WindowRange,
  oldest: number,
  interval: ChartInterval
) {
  const buffer = Math.max(110 * intervalMs[interval], view.to - view.from);
  return view.from - oldest <= buffer;
}

type Options = {
  chart: Pick<Vela, "on" | "getVisibleRange" | "setMarket" | "historyComplete">;
  feed: CandlePages;
  address: string;
  interval: ChartInterval;
  status: (state: PageState) => void;
  read?: typeof getHistory;
};
export function followHistory({
  chart,
  feed,
  address,
  interval,
  status,
  read = getHistory,
}: Options) {
  const controller = new AbortController();
  const { signal } = controller;
  let state: PageState = "idle";
  let exhausted = false;
  let pendingPage = false;
  function update(next: PageState) {
    state = next;
    status(next);
  }
  async function fetchEarlier(before: number) {
    const page = await read(address, interval, signal, before);
    signal.throwIfAborted();
    if (!page) {
      throw new Error("Unknown pool");
    }
    const preceding = page.bars.filter((bar) => bar.time < before);
    if (!preceding.length) {
      exhausted = true;
      return;
    }
    // A refresh can move the tail while the older page is being fetched.
    const first = feed.older[0] ?? feed.bars[0];
    feed.older = preceding
      .filter((bar) => bar.time < first.time)
      .concat(feed.older);
    pendingPage = true;
  }
  async function renderPage(retry: boolean) {
    // Changing only the depth prepends bars and keeps any pans made during the
    // request. If that update failed, reload the cached series at the same zoom.
    const bars = feed.older.length + feed.bars.length;
    await chart.setMarket(
      retry
        ? {
            bars,
            force: true,
            visibleRange: chart.getVisibleRange() ?? undefined,
          }
        : { bars }
    );
    signal.throwIfAborted();
    await chart.historyComplete();
    pendingPage = false;
  }
  async function load(before: number) {
    update("loading");
    try {
      const retryRender = pendingPage;
      if (!retryRender) {
        await fetchEarlier(before);
      }
      if (pendingPage) {
        await renderPage(retryRender);
      }
      if (!signal.aborted) {
        update("idle");
        check(chart.getVisibleRange());
      }
    } catch {
      if (!signal.aborted) {
        update("error");
      }
    }
  }
  function check(view: WindowRange | null) {
    const oldest = feed.older[0] ?? feed.bars[0];
    if (
      view &&
      oldest &&
      !exhausted &&
      state === "idle" &&
      (pendingPage || nearStart(view, oldest.time, interval))
    ) {
      load(oldest.time);
    }
  }
  const stop = chart.on("viewport:changed", check);
  check(chart.getVisibleRange());
  return {
    retry() {
      if (state === "error") {
        update("idle");
        check(chart.getVisibleRange());
      }
    },
    destroy() {
      controller.abort();
      stop();
    },
  };
}
