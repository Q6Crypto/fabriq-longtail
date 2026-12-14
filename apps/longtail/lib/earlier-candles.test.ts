import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { intervalMs, type PoolChart } from "@fabriq/longtail-contracts";
import {
  type CandlePages,
  followHistory,
  nearStart,
  type PageState,
  pageBars,
  replaceTail,
} from "./earlier-candles";

const time = (i: number) => Date.UTC(2026, 11, 13) + i * intervalMs["5m"];
const view = (from: number, width = 60) => ({
  from: time(from),
  to: time(from + width),
});
function bars(start: number, count: number) {
  return Array.from({ length: count }, (_, i) => ({
    time: time(start + i),
    open: 1,
    high: 1,
    low: 1,
    close: 1,
    volume: 1,
  }));
}

test("prefetch uses a full viewport with a minimum buffer for narrow views", () => {
  equal(nearStart(view(111), time(0), "5m"), false);
  equal(nearStart(view(110), time(0), "5m"), true);
  equal(nearStart(view(200, 200), time(0), "5m"), true);
  equal(nearStart(view(201, 200), time(0), "5m"), false);
});

test("Vela receives the most recent matching bars, including the boundary candle", () => {
  const feed = { older: bars(-4, 4), bars: bars(0, 4) };
  const page = pageBars(feed, { from: time(-3), to: time(0), limit: 3 });
  deepEqual(page, bars(-2, 3));
  page[2].volume = 25;
  equal(feed.bars[0].volume, 1);
  replaceTail(feed, bars(-1, 5));
  deepEqual(pageBars(feed, {}), bars(-4, 8));
});

function watch(rejectFirstUpdate = false) {
  const feed: CandlePages = { older: [], bars: bars(0, 400) };
  const states: PageState[] = [];
  const depths: number[] = [];
  const requests: {
    signal: AbortSignal;
    before?: number;
    result: PromiseWithResolvers<PoolChart["bars"]>;
  }[] = [];
  let current = view(300);
  let listener: ((range: typeof current) => void) | undefined;
  const subscription = followHistory({
    feed,
    address: "A",
    interval: "5m",
    status: (state) => states.push(state),
    read(_pool, _interval, signal, before) {
      const result = Promise.withResolvers<PoolChart["bars"]>();
      requests.push({ signal, before, result });
      return result.promise.then((candles) => ({ bars: candles }) as PoolChart);
    },
    chart: {
      on(event, handler) {
        equal(event, "viewport:changed");
        listener = handler as typeof listener;
        return () => {
          listener = undefined;
        };
      },
      getVisibleRange: () => current,
      setMarket(next) {
        depths.push(Number(next.bars));
        if (rejectFirstUpdate && depths.length === 1) {
          return Promise.reject(new Error("Chart busy"));
        }
        return Promise.resolve();
      },
      historyComplete: () => Promise.resolve(),
    },
  });
  function pan(from: number) {
    current = view(from);
    listener?.(current);
  }
  return { ...subscription, feed, pan, states, depths, requests };
}

test("panning starts one request before the edge and keeps live candles while it loads", async () => {
  const { feed, pan, depths, requests, states } = watch();
  equal(requests.length, 0);
  pan(90);
  pan(50);
  equal(requests.length, 1);
  equal(requests[0].before, time(0));
  replaceTail(feed, bars(1, 400));
  requests[0].result.resolve(bars(-400, 401));
  await setImmediate();
  deepEqual(pageBars(feed, {}), bars(-400, 801));
  deepEqual(depths, [801]);
  deepEqual(states, ["loading", "idle"]);
  pan(-310);
  equal(requests[1].before, time(-400));
  requests[1].result.resolve([]);
  await setImmediate();
  pan(-400);
  equal(requests.length, 2);
  deepEqual(depths, [801]);
});

test("a failed page retries at the same boundary without a request loop", async () => {
  const { pan, retry, requests, states } = watch();
  pan(60);
  requests[0].result.reject(new Error("Temporary outage"));
  await setImmediate();
  pan(40);
  equal(states.at(-1), "error");
  equal(requests.length, 1);
  retry();
  equal(requests[1].before, time(0));
  requests[1].result.resolve(bars(-400, 400));
  await setImmediate();
  equal(states.at(-1), "idle");
});

test("a rendering retry uses the page already downloaded and keeps the live tail", async () => {
  const { pan, retry, requests, states, feed, depths } = watch(true);
  pan(70);
  requests[0].result.resolve(bars(-400, 400));
  await setImmediate();
  equal(states.at(-1), "error");
  replaceTail(feed, bars(1, 400));
  retry();
  await setImmediate();
  equal(requests.length, 1);
  deepEqual(depths, [800, 801]);
  equal(states.at(-1), "idle");
});

test("destroying a chart aborts the request and ignores a late response", async () => {
  const { feed, pan, destroy, requests, states, depths } = watch();
  pan(30);
  destroy();
  equal(requests[0].signal.aborted, true);
  requests[0].result.resolve(bars(-400, 400));
  await setImmediate();
  deepEqual(feed.older, []);
  deepEqual(depths, []);
  deepEqual(states, ["loading"]);
});
