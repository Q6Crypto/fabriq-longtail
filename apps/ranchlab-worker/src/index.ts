import {
  addressPattern,
  chartIntervals,
  type PoolChart,
  type Tick,
} from "@fabriq/ranchlab-contracts";
import { poolCandles, validBefore } from "./candles";
import { hasClickhouse } from "./clickhouse";
import { loadDiscovery, normalizeDiscovery } from "./discovery";
import { orcaPositionResponse } from "./orca-position";
import { paperResponse } from "./paper";
import { comparisonResponse, simulationResponse } from "./simulation";
import { migrate, persist, restore } from "./storage";
import { startStream } from "./stream";
import { topPoolsResponse } from "./top-pools";
import { trackedPools } from "./tracked-pools";

const production = process.env.NODE_ENV === "production";
const secret = process.env.RANCHLAB_WORKER_TOKEN;
if (production && (!secret || secret.length < 32 || !hasClickhouse())) {
  throw new Error("Missing worker credentials");
}
await migrate();
const restored = await restore();
let snapshot = restored ? normalizeDiscovery(restored) : null;
let lastSaved = snapshot?.asOf ?? 0;
const ticks: Tick[] = [];
startStream(
  () => snapshot,
  (tick) => {
    ticks.push(tick);
    if (ticks.length > 8192) {
      ticks.splice(0, 2048);
    }
  },
  trackedPools.watched
);

async function refresh() {
  try {
    if (hasClickhouse()) {
      const next = await loadDiscovery();
      if (!snapshot || next.asOf > snapshot.asOf) {
        snapshot = next;
        if (next.asOf - lastSaved > 60_000) {
          await persist(next);
          lastSaved = next.asOf;
        }
      }
    }
  } catch (error) {
    console.error(
      "Discovery refresh failed",
      error instanceof Error ? error.name : "Unavailable"
    );
  } finally {
    if (hasClickhouse()) {
      setTimeout(refresh, production ? 10_000 : 30_000);
    }
  }
}
refresh().catch(() => console.error("Snapshot unavailable"));

function fail(error: string, status: number) {
  return Response.json({ error }, { status });
}
const localHosts = new Set(["127.0.0.1", "localhost", "[::1]"]);

function pendingTicks() {
  // Keep intermediate slots across discovery refreshes for chart subscribers.
  const since = Date.now() - 15_000;
  return Response.json(ticks.filter((tick) => tick.time >= since));
}

async function handleCandles(params: URLSearchParams) {
  const address = params.get("pool") ?? "";
  const interval = chartIntervals.find(
    (item) => item === params.get("interval")
  );
  if (!(addressPattern.test(address) && interval)) {
    return fail("Invalid pool or interval.", 400);
  }
  const cursors = params.getAll("before");
  const before = cursors.length ? Number(cursors[0]) : undefined;
  if (
    cursors.length > 1 ||
    (before !== undefined && !validBefore(before, interval, Date.now()))
  ) {
    return fail("Invalid candle cursor.", 400);
  }
  if (!snapshot) {
    return fail("Waiting for a Fabriq snapshot.", 503);
  }
  try {
    const pair = await trackedPools.resolve(snapshot, address);
    if (!pair) {
      return fail("Pool not found in the index.", 404);
    }
    const { market, base: baseToken, quote: quoteToken } = pair;
    const history = await poolCandles(market, interval, before);
    return Response.json({
      ...history,
      market,
      baseToken,
      quoteToken,
    } satisfies PoolChart);
  } catch {
    return fail("Pool history is temporarily unavailable.", 503);
  }
}

async function trackPool(params: URLSearchParams) {
  if (!snapshot) {
    return fail("Pool index is starting.", 503);
  }
  const addresses = params.getAll("pool");
  if (addresses.length !== 1 || !addressPattern.test(addresses[0])) {
    return fail("Invalid pool address.", 400);
  }
  try {
    const pair = await trackedPools.resolve(snapshot, addresses[0]);
    return pair
      ? new Response(null, { status: 204 })
      : fail("Pool not found in the index.", 404);
  } catch {
    return fail("Pool index unavailable.", 503);
  }
}

function serveSnapshot(params: URLSearchParams) {
  if (!snapshot) {
    return fail("Waiting for a Fabriq snapshot.", 503);
  }
  if (params.get("after") === String(snapshot.asOf)) {
    return new Response(null, { status: 304 });
  }
  return Response.json(snapshot);
}

function handleRequest(req: Request) {
  const { hostname, pathname, searchParams } = new URL(req.url);
  if (
    req.headers.has("origin") ||
    !(production || localHosts.has(hostname)) ||
    (secret && req.headers.get("Authorization") !== `Bearer ${secret}`)
  ) {
    return fail("Forbidden", 403);
  }
  if (req.method !== "GET") {
    return fail("Method not allowed", 405);
  }
  if (pathname === "/snapshot") {
    return serveSnapshot(searchParams);
  }
  if (pathname === "/ticks") {
    return pendingTicks();
  }
  if (pathname === "/track") {
    return trackPool(searchParams);
  }
  if (pathname === "/candles") {
    return handleCandles(searchParams);
  }
  if (pathname === "/simulation") {
    return simulationResponse(searchParams, snapshot);
  }
  if (pathname === "/paper") {
    return paperResponse(searchParams, snapshot);
  }
  if (pathname === "/comparison") {
    return comparisonResponse(searchParams);
  }
  if (pathname === "/top-pools") {
    return topPoolsResponse(searchParams, snapshot);
  }
  if (pathname === "/orca-position") {
    return orcaPositionResponse(searchParams, snapshot);
  }
  return fail("Unknown request", 404);
}
Bun.serve({
  hostname: production ? "0.0.0.0" : "127.0.0.1",
  port: Number(process.env.WORKER_PORT ?? 3038),
  idleTimeout: 55,
  fetch: handleRequest,
});
