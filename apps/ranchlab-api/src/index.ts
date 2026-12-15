import { promisify } from "node:util";
import { gzip } from "node:zlib";
import type { Discovery, Tick } from "@fabriq/ranchlab-contracts";
import {
  addressPattern,
  paperQuery,
  simulationInput,
  simulationQuery,
} from "@fabriq/ranchlab-contracts";
import type { Server, ServerWebSocket } from "bun";
import {
  changesFor,
  index,
  latestMarks,
  poolBatches,
  poolChanges,
  subscription,
} from "./feed";
import {
  allowedOrigin,
  chartBefore,
  chartInterval,
  chartPool,
  clientAddress,
  comparisonQuery,
  indexedPool,
  limiter,
  publicRoute,
  topPoolsQuery,
} from "./routes";

const prod = process.env.NODE_ENV === "production";
const origins = new Set(
  (
    process.env.RANCHLAB_ORIGINS ??
    "http://127.0.0.1:3036,http://localhost:3036"
  )
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean)
);
const worker = process.env.RANCHLAB_WORKER_URL ?? "http://127.0.0.1:3038";
const secret = process.env.RANCHLAB_WORKER_TOKEN;
if (
  prod &&
  (!secret ||
    secret.length < 32 ||
    !process.env.RANCHLAB_ORIGINS ||
    !origins.size)
) {
  throw new Error("Missing API configuration");
}

type Client =
  | { pool: string; slot: number }
  | {
      pool: null;
      mints: Set<string>;
      seen: Map<string, number>;
      lastSent: number;
      pending?: ReturnType<typeof setTimeout>;
    };
type Socket = ServerWebSocket<Client>;
const clients = new Set<Socket>();
const limits = limiter();
const simulations = limiter(12);
const paperReads = limiter(60);
const positionReads = limiter(10);
setInterval(() => {
  limits.prune();
  simulations.prune();
  paperReads.prune();
  positionReads.prune();
}, 60_000);

let current:
  | {
      asOf: number;
      data: ReturnType<typeof index>;
      encoded: Uint8Array<ArrayBuffer>;
    }
  | undefined;

function read(
  path:
    | "/ticks"
    | `/track?${string}`
    | `/comparison?${string}`
    | `/top-pools?${string}`
    | `/orca-position?${string}`
    | `/paper?${string}`
    | `/simulation?${string}`
    | `/snapshot?after=${number}`
    | `/candles?${string}`
) {
  return fetch(worker + path, {
    redirect: "error",
    headers: {
      Authorization: `Bearer ${secret ?? ""}`,
    },
    signal: AbortSignal.timeout(38_000),
  });
}

function send(ws: Socket, update: unknown) {
  try {
    ws.send(JSON.stringify(update));
  } catch {
    clients.delete(ws);
    ws.terminate();
  }
}

function sendSnapshot(ws: Socket) {
  if (ws.data.pool !== null) {
    return;
  }
  clearTimeout(ws.data.pending);
  ws.data.pending = undefined;
  if (current && clients.has(ws) && ws.data.mints.size) {
    ws.data.lastSent = Date.now();
    send(ws, current.data.update(ws.data.mints));
  }
}

async function refresh() {
  try {
    const res = await read(`/snapshot?after=${current?.asOf ?? 0}`);
    if (!res.ok) {
      return;
    }
    const text = await res.text();
    const data = JSON.parse(text) as Discovery;
    current = {
      asOf: data.asOf,
      data: index(data),
      encoded: new Uint8Array(Bun.gzipSync(text)),
    };
    for (const ws of clients) {
      sendSnapshot(ws);
    }
  } catch {
    /* Serve the previous dated snapshot during an upstream outage. */
  } finally {
    setTimeout(refresh, current ? 5000 : 1500);
  }
}
refresh().catch(() => console.error("Waiting for initial snapshot"));

async function broadcast() {
  try {
    if (!(clients.size && current)) {
      return;
    }
    const response = await read("/ticks");
    if (!response.ok) {
      return;
    }
    const ticks = (await response.json()) as Tick[];
    const { asOf, data } = current;
    const marks = latestMarks(
      ticks.filter((tick) => tick.time >= asOf),
      data.byAddress
    );
    let batches: ReturnType<typeof poolBatches> | undefined;
    for (const ws of clients) {
      let selected: Tick[];
      if (ws.data.pool === null) {
        selected = changesFor(ws.data.mints, ws.data.seen, marks);
      } else {
        batches ??= poolBatches(ticks);
        selected = poolChanges(ws.data, batches);
      }
      if (selected.length) {
        send(ws, { type: "ticks", ticks: selected });
      }
    }
  } catch {
    /* Discovery refresh remains independent of the optional stream. */
  } finally {
    setTimeout(broadcast, 1000);
  }
}
broadcast().catch(() => console.error("Live stream paused"));

function publicHeaders(origin: string | null) {
  const headers = new Headers({
    Vary: "Origin, Accept-Encoding",
    "Cache-Control": "no-store",
    "Content-Type": "application/json",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "If-None-Match",
    "Access-Control-Expose-Headers": "ETag",
  });
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
  }
  return headers;
}

function fail(status: number, error: string, headers: Headers) {
  return Response.json({ error }, { status, headers });
}

function discovery(req: Request, headers: Headers) {
  if (!current) {
    return fail(503, "Waiting for a Fabriq snapshot.", headers);
  }
  headers.set("ETag", `"d${current.asOf}"`);
  if (req.headers.get("if-none-match") === headers.get("ETag")) {
    return new Response(null, { status: 304, headers });
  }
  if (req.headers.get("accept-encoding")?.includes("gzip")) {
    headers.set("Content-Encoding", "gzip");
    return new Response(current.encoded, { headers });
  }
  return new Response(new Uint8Array(Bun.gunzipSync(current.encoded)), {
    headers,
  });
}

const compress = promisify(gzip);

async function jsonResponse(
  req: Request,
  response: Response,
  headers: Headers
) {
  const { status } = response;
  if (response.ok && req.headers.get("accept-encoding")?.includes("gzip")) {
    const bytes = await compress(await response.bytes(), { level: 3 });
    headers.set("Content-Encoding", "gzip");
    return new Response(new Uint8Array(bytes), { headers, status });
  }
  return new Response(response.body, { headers, status });
}

async function candles(
  req: Request,
  params: URLSearchParams,
  headers: Headers
) {
  const target = indexedPool(params);
  if (target.error !== undefined) {
    return fail(target.status, target.error, headers);
  }
  const interval = chartInterval(params);
  if (!interval) {
    return fail(400, "Choose a supported chart interval.", headers);
  }
  const before = chartBefore(params, interval);
  if (before === null) {
    return fail(400, "Choose a valid candle start in milliseconds.", headers);
  }
  const query = new URLSearchParams({ pool: target.pool, interval });
  if (before !== undefined) {
    query.set("before", String(before));
  }
  try {
    const response = await read(`/candles?${query}`);
    if (!response.headers.get("content-type")?.includes("application/json")) {
      return fail(503, "Pool history unavailable.", headers);
    }
    return await jsonResponse(req, response, headers);
  } catch {
    return fail(503, "Pool history unavailable.", headers);
  }
}

async function simulate(
  req: Request,
  params: URLSearchParams,
  headers: Headers,
  ip: string
) {
  const target = indexedPool(params);
  if (target.error !== undefined) {
    return fail(target.status, target.error, headers);
  }
  const input = simulationInput(params);
  if (!input) {
    return fail(
      400,
      "Check the deposit, price bounds, closing minute and duration (1 to 43,200 minutes).",
      headers
    );
  }
  if (!simulations.allow(ip)) {
    return fail(
      429,
      "Simulation limit reached. Try again in a minute.",
      headers
    );
  }
  try {
    const query = simulationQuery(input, {
      replay: params.get("replay") === "1",
      compare: params.get("compare") === "1",
    });
    const res = await read(`/simulation?${query}`);
    if (!res.headers.get("content-type")?.includes("application/json")) {
      throw new Error("Unexpected worker response.");
    }
    return await jsonResponse(req, res, headers);
  } catch {
    return fail(503, "The replay took too long. Please retry.", headers);
  }
}

async function paper(
  req: Request,
  params: URLSearchParams,
  headers: Headers,
  ip: string
) {
  const input = paperQuery(params);
  if (!input) {
    return fail(400, "Invalid pool or opening minute.", headers);
  }
  if (!paperReads.allow(ip)) {
    return fail(429, "Pool history limit reached. Retry in a minute.", headers);
  }
  try {
    const response = await read(`/paper?pool=${input.pool}&from=${input.from}`);
    if (!response.headers.get("content-type")?.includes("application/json")) {
      throw new Error("Unexpected worker response.");
    }
    return await jsonResponse(req, response, headers);
  } catch {
    return fail(503, "Pool history unavailable.", headers);
  }
}

async function orcaPosition(
  req: Request,
  params: URLSearchParams,
  headers: Headers,
  ip: string
) {
  const target = chartPool(params, current?.data.byAddress);
  if (target.error !== undefined) {
    return fail(target.status, target.error, headers);
  }
  const input = params.get("address") ?? "";
  if (params.getAll("address").length !== 1 || !addressPattern.test(input)) {
    return fail(400, "Enter an Orca position address or NFT mint.", headers);
  }
  if (!positionReads.allow(ip)) {
    return fail(429, "Position limit reached. Retry in a minute.", headers);
  }
  try {
    const response = await read(
      `/orca-position?pool=${target.pool}&address=${input}`
    );
    return await jsonResponse(req, response, headers);
  } catch {
    return fail(503, "Position lookup unavailable.", headers);
  }
}
async function compare(
  req: Request,
  params: URLSearchParams,
  headers: Headers,
  endpoint: "/comparison" | "/top-pools"
) {
  const input =
    endpoint === "/top-pools"
      ? topPoolsQuery(params, current?.data.byAddress)
      : { query: comparisonQuery(params) };
  if ("error" in input && input.error) {
    return fail(input.status, input.error, headers);
  }
  if (!("query" in input && input.query)) {
    return fail(400, "Invalid comparison.", headers);
  }
  try {
    const response = await read(`${endpoint}?${input.query}`);
    if (!response.headers.get("content-type")?.includes("application/json")) {
      throw new Error("Unexpected worker response.");
    }
    return await jsonResponse(req, response, headers);
  } catch {
    return fail(503, "Comparison unavailable.", headers);
  }
}

async function verifyStream(pool: string, headers: Headers) {
  if (current?.data.byAddress.has(pool)) {
    return;
  }
  try {
    const response = await read(`/track?pool=${pool}`);
    if (!response.ok) {
      await response.body?.cancel();
      return fail(response.status, "Pool subscription unavailable.", headers);
    }
  } catch {
    return fail(503, "Pool index temporarily unavailable.", headers);
  }
}

async function live(
  req: Request,
  server: Server<Client>,
  params: URLSearchParams,
  headers: Headers
) {
  if (!req.headers.get("origin") || clients.size >= 500) {
    return fail(403, "Subscription unavailable.", headers);
  }
  let data: Client;
  if (params.has("pool")) {
    const target = indexedPool(params);
    if (target.error !== undefined) {
      return fail(target.status, target.error, headers);
    }
    const error = await verifyStream(target.pool, headers);
    if (error) {
      return error;
    }
    if (req.signal.aborted || clients.size >= 500) {
      return fail(503, "Subscription unavailable.", headers);
    }
    data = { pool: target.pool, slot: 0 };
  } else {
    data = {
      pool: null,
      mints: new Set<string>(),
      seen: new Map<string, number>(),
      lastSent: 0,
    };
  }
  if (!server.upgrade(req, { data })) {
    return fail(400, "Expected a WebSocket upgrade.", headers);
  }
}

Bun.serve<Client>({
  hostname: prod ? "0.0.0.0" : "127.0.0.1",
  port: Number(process.env.PORT ?? 3037),
  maxRequestBodySize: 4096,
  idleTimeout: 80,
  fetch(req, server) {
    if (!allowedOrigin(req, origins, prod)) {
      return new Response("Forbidden", { status: 403 });
    }
    const origin = req.headers.get("origin");
    const headers = publicHeaders(origin);
    const url = new URL(req.url);
    const pathname = publicRoute(url.pathname, req.method);
    if (!pathname) {
      return fail(404, "Unknown endpoint.", headers);
    }
    if (req.method === "OPTIONS") {
      return new Response(null, { headers, status: 204 });
    }
    if (pathname === "/health") {
      return Response.json(
        { ready: !!current, asOf: current?.asOf ?? null },
        { headers }
      );
    }
    const ip = clientAddress(
      server.requestIP(req)?.address ?? "unknown",
      req.headers,
      process.env.RANCHLAB_TRUST_PROXY === "1"
    );
    if (!limits.allow(ip)) {
      return fail(429, "Rate limit reached. Retry in a minute.", headers);
    }
    if (pathname === "/v1/live") {
      return live(req, server, url.searchParams, headers);
    }
    if (pathname === "/v1/candles") {
      return candles(req, url.searchParams, headers);
    }
    if (pathname === "/v1/simulation") {
      return simulate(req, url.searchParams, headers, ip);
    }
    if (pathname === "/v1/comparison") {
      return compare(req, url.searchParams, headers, "/comparison");
    }
    if (pathname === "/v1/top-pools") {
      return compare(req, url.searchParams, headers, "/top-pools");
    }
    if (pathname === "/v1/orca-position") {
      return orcaPosition(req, url.searchParams, headers, ip);
    }
    if (pathname === "/v1/paper") {
      return paper(req, url.searchParams, headers, ip);
    }
    return discovery(req, headers);
  },
  websocket: {
    maxPayloadLength: 4096,
    backpressureLimit: 2_000_000,
    closeOnBackpressureLimit: true,
    open(ws) {
      clients.add(ws);
    },
    close(ws) {
      if (ws.data.pool === null) {
        clearTimeout(ws.data.pending);
      }
      clients.delete(ws);
    },
    message(ws, raw) {
      if (ws.data.pool !== null) {
        ws.close(1008);
        return;
      }
      try {
        const mints = subscription(JSON.parse(raw.toString()));
        if (!mints) {
          ws.close(1008);
          return;
        }
        ws.data.mints = mints;
        ws.data.seen.clear();
        // Coalesce bursts of filter/pagination changes, always answering the
        // final selection even when the upstream snapshot hasn't changed.
        const wait = ws.data.lastSent + 500 - Date.now();
        if (wait <= 0) {
          sendSnapshot(ws);
        } else {
          ws.data.pending ??= setTimeout(() => sendSnapshot(ws), wait);
        }
      } catch {
        ws.close(1008);
      }
    },
  },
});
