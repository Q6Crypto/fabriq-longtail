import { maxMinutes } from "@fabriq/ranchlab-contracts";
import type { ReplayData } from "@fabriq/ranchlab-contracts/replay";
import type { MarketData } from "./comparisons";
import {
  feeCutoff,
  InsufficientHistory,
  type ReplayWindow,
} from "./simulation-history";

export type HistoryRequest = {
  pair: MarketData;
  window: ReplayWindow;
  started?: Set<string>;
};

type Job = {
  key: string;
  request: HistoryRequest;
  primary: boolean;
  admitted: boolean;
  observers: Set<Set<string>>;
  expires: number;
  deadlineMs: number;
  result: PromiseWithResolvers<ReplayData | null>;
  timer?: ReturnType<typeof setTimeout>;
};

const maxRows = 16 * (maxMinutes + 1);
const workBudgetMs = 36_000; // Leave two seconds for encoding and transport.

function cacheKey({ pair: { market }, window }: HistoryRequest) {
  return `${market.address}/${market.base}/${market.quote}/${window.minutes}/${window.endMs}/${feeCutoff(window)}`;
}

// Cache only historical inputs. One short replay should not evict a month of
// observations unless either the entry limit or the shared row budget is full.
function recentHistory() {
  const entries = new Map<string, ReplayData>();
  let rows = 0;
  return {
    get(key: string) {
      const hit = entries.get(key);
      if (hit) {
        entries.delete(key);
        entries.set(key, hit);
      }
      return hit;
    },
    remember(key: string, data: ReplayData) {
      rows += data.history.points.length;
      entries.set(key, data);
      for (const [oldest, value] of entries) {
        if (rows <= maxRows && entries.size <= 64) {
          break;
        }
        entries.delete(oldest);
        rows -= value.history.points.length;
      }
    },
  };
}

export function createReplayQueue(
  load: (input: HistoryRequest, deadlineMs: number) => Promise<ReplayData>,
  waitMs = 5000
) {
  const recent = recentHistory();
  const pending = new Map<string, Job>();
  const waiting: Job[] = [];
  let running = 0;
  let runningPeers = 0;

  function hasRoom(primary: boolean) {
    const limit = primary ? 4 : 8;
    return waiting.filter((job) => job.primary === primary).length < limit;
  }

  function expire(job: Job) {
    if (job.admitted) {
      return;
    }
    const index = waiting.indexOf(job);
    if (index >= 0) {
      waiting.splice(index, 1);
    }
    pending.delete(job.key);
    job.result.resolve(null);
  }

  async function run(job: Job) {
    job.admitted = true;
    running += 1;
    runningPeers += Number(!job.primary);
    for (const started of job.observers) {
      started.add(job.request.pair.market.address);
    }
    job.observers.clear();
    try {
      const data = await load(job.request, job.deadlineMs);
      recent.remember(job.key, data);
      job.result.resolve(data);
    } catch (error) {
      job.result.reject(error);
    } finally {
      running -= 1;
      runningPeers -= Number(!job.primary);
      pending.delete(job.key);
      drain();
    }
  }

  // Oldest eligible job first. Only a primary can use the last slot when
  // two peers are running. A late timer must never start an expired job.
  function drain() {
    while (running < 3) {
      const index = waiting.findIndex(
        (candidate) => candidate.primary || runningPeers < 2
      );
      if (index === -1) {
        return;
      }
      const [job] = waiting.splice(index, 1);
      clearTimeout(job.timer);
      if (Date.now() >= job.expires) {
        expire(job);
      } else {
        run(job);
      }
    }
  }

  function join(job: Job, started?: Set<string>) {
    if (job.admitted) {
      started?.add(job.request.pair.market.address);
    } else if (started) {
      job.observers.add(started);
    } else if (!job.primary && hasRoom(true)) {
      // A visitor opened a queued peer as their main pool.
      job.primary = true;
      const { pair, window } = job.request;
      job.request = { pair, window };
      drain();
    }
    return job.result.promise;
  }

  return (request: HistoryRequest) => {
    const { started, pair } = request;
    const key = cacheKey(request);
    const data = recent.get(key);
    if (data) {
      started?.add(pair.market.address);
      return data;
    }
    const duplicate = pending.get(key);
    if (duplicate) {
      return join(duplicate, started);
    }
    if (started?.has(pair.market.address)) {
      throw new InsufficientHistory("This comparison is no longer available.");
    }
    if (!hasRoom(!started)) {
      return null;
    }
    const now = Date.now();
    const job: Job = {
      request,
      key,
      primary: !started,
      admitted: false,
      observers: new Set(started ? [started] : []),
      expires: now + waitMs,
      deadlineMs: now + workBudgetMs,
      result: Promise.withResolvers<ReplayData | null>(),
    };
    pending.set(key, job);
    waiting.push(job);
    drain();
    if (!job.admitted) {
      job.timer = setTimeout(() => expire(job), waitMs);
    }
    return job.result.promise;
  };
}
