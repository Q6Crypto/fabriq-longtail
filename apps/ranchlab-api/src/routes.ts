import { isIP } from "node:net";
import {
  addressPattern,
  type ChartInterval,
  chartIntervals,
  intervalMs,
} from "@fabriq/ranchlab-contracts";

const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function allowedOrigin(
  req: Request,
  origins: Set<string>,
  production: boolean
) {
  if (!(production || localHosts.has(new URL(req.url).hostname))) {
    return false;
  }
  const origin = req.headers.get("origin");
  return origin === null || origins.has(origin);
}

export function clientAddress(
  peer: string,
  headers: Headers,
  trustProxy: boolean
) {
  if (trustProxy) {
    // The trusted proxy appends the connecting peer last.
    const forwarded = headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
    if (forwarded && isIP(forwarded)) {
      return forwarded;
    }
  }
  return peer;
}

export function publicRoute(path: string, method: string) {
  if (method !== "GET" && method !== "OPTIONS") {
    return null;
  }
  if (
    path === "/health" ||
    path === "/v1/live" ||
    path === "/v1/discovery" ||
    path === "/v1/candles" ||
    path === "/v1/comparison" ||
    path === "/v1/top-pools" ||
    path === "/v1/orca-position" ||
    path === "/v1/paper" ||
    path === "/v1/simulation"
  ) {
    return path;
  }
  return null;
}

// Individual pool routes are validated against the full index by the worker.
// Discovery-only operations still require membership in the current catalog.
export function indexedPool(params: URLSearchParams) {
  const pools = params.getAll("pool");
  if (pools.length !== 1 || !addressPattern.test(pools[0])) {
    return { status: 400, error: "Choose a valid pool address." } as const;
  }
  return { pool: pools[0] } as const;
}

export function chartPool(
  params: URLSearchParams,
  catalog: ReadonlyMap<string, string> | undefined
) {
  const target = indexedPool(params);
  if (target.error !== undefined) {
    return target;
  }
  if (!catalog) {
    return { status: 503, error: "Waiting for a Fabriq snapshot." } as const;
  }
  if (!catalog.has(target.pool)) {
    return { status: 404, error: "Pool unavailable in Discovery." } as const;
  }
  return target;
}

export function chartInterval(params: URLSearchParams) {
  const values = params.getAll("interval");
  if (values.length === 1) {
    return chartIntervals.find((interval) => interval === values[0]);
  }
}

const runPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/;
export function comparisonQuery(params: URLSearchParams) {
  const runs = params.getAll("run");
  const pools = params.getAll("pool");
  if (
    runs.length !== 1 ||
    pools.length !== 1 ||
    !runPattern.test(runs[0]) ||
    !addressPattern.test(pools[0])
  ) {
    return null;
  }
  return new URLSearchParams({ run: runs[0], pool: pools[0] });
}

export function topPoolsQuery(
  params: URLSearchParams,
  catalog: ReadonlyMap<string, string> | undefined
) {
  const target = chartPool(params, catalog);
  if ("error" in target) {
    return target;
  }
  const query = params.has("run")
    ? comparisonQuery(params)
    : new URLSearchParams({ pool: target.pool });
  return query
    ? { query }
    : ({ status: 400, error: "Invalid comparison." } as const);
}

const milliseconds = /^[1-9]\d{12}$/;

// Absent means the live page; null rejects an invalid or duplicate cursor.
export function chartBefore(params: URLSearchParams, interval: ChartInterval) {
  const values = params.getAll("before");
  if (!values.length) {
    return;
  }
  const before = Number(values[0]);
  if (
    values.length !== 1 ||
    !milliseconds.test(values[0]) ||
    before > Date.now() ||
    before % intervalMs[interval] !== 0
  ) {
    return null;
  }
  return before;
}

export function limiter(perMinute = 180) {
  const limits = new Map<string, { count: number; until: number }>();
  return {
    allow(ip: string, now = Date.now()) {
      const prior = limits.get(ip);
      const row =
        prior && prior.until > now ? prior : { count: 0, until: now + 60_000 };
      row.count += 1;
      limits.set(ip, row);
      return row.count <= perMinute;
    },
    prune(now = Date.now()) {
      for (const [ip, row] of limits) {
        if (row.until <= now) {
          limits.delete(ip);
        }
      }
    },
  };
}
