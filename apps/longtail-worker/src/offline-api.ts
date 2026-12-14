import { join } from "node:path";
import {
  addressPattern,
  simulationInput,
  simulationQuery,
} from "@fabriq/longtail-contracts";
import { replay, restoreReplay } from "@fabriq/longtail-contracts/replay";
import {
  type createReplayEvidence,
  evidenceCaveat,
  verifyReplayEvidence,
} from "../../longtail/lib/replay-evidence";

// Deliberately independent of the worker entry point, database and RPC clients.
const pool = "BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW";
const binPool = "HbjYfcWZBjCBYTJpZkLGxqArVmZVu3mQcRudb6Wg1sVh";
const base = "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn";
const quote = "So11111111111111111111111111111111111111112";
type Evidence = Awaited<ReturnType<typeof createReplayEvidence>>;

async function readWindow(
  file: Bun.BunFile,
  minutes: number,
  expectedPool = pool
) {
  if (!(await file.exists()) || file.size > 2 * 1024 * 1024) {
    throw new Error("Missing or oversized replay file.");
  }
  const evidence: Evidence = await file.json();
  await verifyReplayEvidence(evidence);
  const { input, snapshot, baseMint, quoteMint } = evidence.payload;
  if (
    input.pool !== expectedPool ||
    input.minutes !== minutes ||
    baseMint !== base ||
    quoteMint !== quote
  ) {
    throw new Error("Unexpected PUMP/SOL replay.");
  }
  return {
    input,
    snapshot,
    ...restoreReplay(snapshot),
    sha256: evidence.sha256,
    path: `/v1/simulation?${simulationQuery(input)}`,
  };
}
type Window = Awaited<ReturnType<typeof readWindow>>;

async function frozenWindows(root: string) {
  // The public export moves docs to the repository root.
  const publicHour = Bun.file(join(root, "docs/example-replay.json"));
  const hour = (await publicHour.exists())
    ? publicHour
    : Bun.file(join(root, "apps/longtail/docs/example-replay.json"));
  const day = Bun.file(join(root, "apps/longtail/public/pump-day.json"));
  const publicBins = Bun.file(join(root, "docs/dlmm-replay.json"));
  const bins = (await publicBins.exists())
    ? publicBins
    : Bun.file(join(root, "apps/longtail/docs/dlmm-replay.json"));
  return Promise.all([
    readWindow(hour, 60),
    readWindow(day, 1440),
    readWindow(bins, 15, binPool),
  ]);
}

function json(body: unknown, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", "X-Longtail-Mode": "offline" },
  });
}

function simulate(params: URLSearchParams, windows: Window[]) {
  const input = simulationInput(params);
  if (
    !(input && addressPattern.test(input.pool)) ||
    params.getAll("pool").length !== 1
  ) {
    return json(
      { error: "Invalid simulation parameters. See /v1/example." },
      400
    );
  }
  if (input.pool !== pool && input.pool !== binPool) {
    return json(
      { error: "Only the saved PUMP/SOL pools are available offline." },
      404
    );
  }
  const selected = windows.find(
    ({ snapshot, input: captured }) =>
      captured.pool === input.pool &&
      snapshot.end - snapshot.start === input.minutes * 60_000 &&
      (input.end === undefined || input.end === snapshot.end)
  );
  if (!selected || params.get("compare") === "1") {
    return json(
      {
        error:
          "Use a recorded pool and window from /v1/example. Peer comparisons need the live API.",
      },
      422
    );
  }
  try {
    const result = replay(input, selected.market, selected.data);
    return json({
      ...result,
      mode: "offline",
      evidenceSha256: selected.sha256,
      snapshot: params.get("replay") === "1" ? selected.snapshot : undefined,
    });
  } catch {
    return json({ error: "The requested position cannot be replayed." }, 422);
  }
}

export async function offlineHandler(root = join(import.meta.dir, "../../..")) {
  const windows = await frozenWindows(root);
  return (request: Request) => {
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    if (
      !["127.0.0.1", "localhost"].includes(url.hostname) ||
      (origin && origin !== url.origin)
    ) {
      return json({ error: "Local requests only." }, 403);
    }
    if (request.method !== "GET") {
      return json({ error: "GET requests only." }, 405);
    }
    if (url.pathname === "/health") {
      return json({ ready: true, mode: "offline", example: "/v1/example" });
    }
    if (url.pathname === "/v1/example") {
      return json({
        mode: "offline",
        pair: "PUMP/SOL",
        usage:
          "Choose a replay URL. Edit capital, costUsd, low or high in USD. Append &replay=1 to include the historical input rows. Each duration has one fixed UTC close.",
        evidenceCaveat,
        examples: windows.map(({ input, snapshot, sha256, path }) => ({
          input,
          venue: snapshot.market.dex,
          startUtc: new Date(snapshot.start).toISOString(),
          endUtc: new Date(snapshot.end).toISOString(),
          sha256,
          url: new URL(path, url.origin).href,
        })),
      });
    }
    if (url.pathname === "/v1/simulation") {
      return simulate(url.searchParams, windows);
    }
    return json({ error: "Unknown endpoint. See /v1/example." }, 404);
  };
}

if (import.meta.main) {
  try {
    const handler = await offlineHandler();
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 3042,
      fetch: handler,
    });
    const index = new URL("/v1/example", server.url);
    const { examples } = await handler(new Request(index)).json();
    console.log(`Offline PUMP/SOL replay API · ${index.href}`);
    for (const example of examples) {
      console.log(`${example.input.minutes} min · ${example.url}`);
    }
  } catch {
    console.error(
      "Could not start the offline API. Check the verified replay files and port 3042."
    );
    process.exitCode = 1;
  }
}
