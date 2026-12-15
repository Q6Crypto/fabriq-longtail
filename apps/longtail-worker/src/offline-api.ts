import { stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  addressPattern,
  simulationInput,
  simulationQuery,
} from "@fabriq/longtail-contracts";
import { replay, restoreReplay } from "@fabriq/longtail-contracts/replay";
import { atSharedClose } from "../../longtail/lib/exit-valuation";
import {
  pairedReport,
  withoutFeeInputs,
} from "../../longtail/lib/paired-evidence";
import {
  type createReplayEvidence,
  evidenceCaveat,
  readReplayEvidence,
} from "../../longtail/lib/replay-evidence";

// Deliberately independent of the worker entry point, database and RPC clients.
const pump = {
  pair: "PUMP/SOL",
  base: "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn",
  pool: "BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW",
  venue: "orca_whirlpool",
};
const dlmm = {
  ...pump,
  pool: "HbjYfcWZBjCBYTJpZkLGxqArVmZVu3mQcRudb6Wg1sVh",
  venue: "meteora_dlmm",
};
const raydium = {
  ...pump,
  pool: "45ssPkUQs1ssbeDqxD2mZrMdJYAXF7GyQyhS5xDXuWC5",
  venue: "raydium_clmm",
};
const xsol = {
  pair: "xSOL/SOL",
  base: "4sWNB8zGWHkh6UnmwiEtzNxL4XrN7uK9tosbESbJFfVs",
  pool: "Gc7JmCgTDyE54ux1GnchJtgLMHyQfgcEMFqwiittVdXS",
  venue: "raydium_clmm",
};
const quote = "So11111111111111111111111111111111111111112";
type Evidence = Awaited<ReturnType<typeof createReplayEvidence>>;
const dexName = /^[a-z0-9_]{1,64}$/;
const checksum = /^[a-f0-9]{64}$/;

async function readCapture(path: string) {
  const info = await stat(path);
  if (!info.isFile() || info.size > 16 * 1024 * 1024) {
    throw new Error("Missing or oversized replay file.");
  }
  const evidence: Evidence = await Bun.file(path).json();
  const { snapshot, baseMint, quoteMint, sharedExit, pairedRisk } =
    await readReplayEvidence(evidence);
  const query = new URLSearchParams(simulationQuery(evidence.payload.input));
  const input = simulationInput(query);
  const dex = snapshot.market.dex;
  if (
    !input ||
    evidence.payload.network !== "solana-mainnet-beta" ||
    typeof dex !== "string" ||
    !dexName.test(dex)
  ) {
    throw new Error("Unsupported replay.");
  }
  // Only accept a path at startup. A URL selects an already verified capture
  // by checksum, even when multiple setups share the same pool and window.
  query.set("capture", evidence.sha256);
  const split = evidence.payload.input.costs;
  // First verify the untouched capture, then use today's fixed-only pricing.
  const costs = split && { fixedUsd: split.fixedUsd, swapBps: 0 };
  if (costs) {
    input.costUsd = costs.fixedUsd;
    query.delete("costUsd");
  }
  return {
    pair: `${baseMint}/${quoteMint}`,
    baseMint,
    quoteMint,
    input,
    costs,
    paired: pairedRisk?.input,
    appDownload: pairedRisk?.source === "Pool OHLCV",
    sharedClose: sharedExit?.mark,
    snapshot,
    ...restoreReplay(snapshot),
    sha256: evidence.sha256,
    path: `/v1/simulation?${query}`,
  };
}

async function readWindow(
  file: string,
  minutes: number,
  expected: typeof pump,
  close?: number
) {
  const capture = await readCapture(file);
  const { input, snapshot, baseMint, quoteMint } = capture;
  if (
    input.pool !== expected.pool ||
    snapshot.market.dex !== expected.venue ||
    input.minutes !== minutes ||
    (close !== undefined && snapshot.end !== close) ||
    baseMint !== expected.base ||
    quoteMint !== quote
  ) {
    throw new Error(`Unexpected ${expected.pair} replay.`);
  }
  return { ...capture, pair: expected.pair };
}
type Window = Awaited<ReturnType<typeof readWindow>>;

async function frozenWindows(root: string) {
  // The public export moves docs to the repository root.
  const doc = async (name: string) => {
    const path = join(root, "docs", name);
    return (await Bun.file(path).exists())
      ? path
      : join(root, "apps/longtail/docs", name);
  };
  const saved = (name: string) => join(root, "apps/longtail/public", name);
  const pumpClose = Date.UTC(2026, 11, 14, 20);
  return Promise.all([
    readWindow(await doc("example-replay.json"), 60, pump),
    readWindow(saved("pump-day.json"), 1440, pump, pumpClose),
    readWindow(await doc("dlmm-replay.json"), 15, dlmm),
    readWindow(saved("xsol-day.json"), 1440, xsol),
    readWindow(saved("pump-raydium.json"), 1440, raydium, pumpClose),
    readWindow(saved("pump-meteora.json"), 1440, dlmm, pumpClose),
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
  const id = params.get("capture");
  if (
    !(input && addressPattern.test(input.pool)) ||
    params.getAll("pool").length !== 1 ||
    (id !== null && (!checksum.test(id) || params.getAll("capture").length > 1))
  ) {
    return json(
      { error: "Invalid simulation parameters. See /v1/example." },
      400
    );
  }
  if (!windows.some((row) => row.input.pool === input.pool)) {
    return json(
      { error: "Only the pools listed at /v1/example are available offline." },
      404
    );
  }
  const matches = windows.filter(
    ({ snapshot, input: captured, sha256 }) =>
      (id === null || id === sha256) &&
      captured.pool === input.pool &&
      snapshot.end - snapshot.start === input.minutes * 60_000 &&
      (input.end === undefined || input.end === snapshot.end)
  );
  if (matches.length > 1) {
    return json(
      { error: "Multiple replays match. Use a capture URL from /v1/example." },
      409
    );
  }
  const [selected] = matches;
  if (!selected || params.get("compare") === "1") {
    return json(
      {
        error:
          "Use a recorded pool and window from /v1/example. Peer comparisons need the live API.",
      },
      422
    );
  }
  return reprice(input, selected, params.get("replay") === "1");
}

function reprice(input: Window["input"], selected: Window, detailed: boolean) {
  const costs = input.costUsd === undefined ? selected.costs : undefined;
  if (costs) {
    input.costUsd = costs.fixedUsd;
  } else if (input.costUsd === undefined) {
    // Legacy downloads may only have the total. Do not invent a rate or
    // silently drop a nonzero cost when using a custom request URL.
    if (selected.input.costUsd && input.capital !== selected.input.capital) {
      return json(
        {
          error:
            "This capture has no cost breakdown. Set costUsd for the new deposit.",
        },
        422
      );
    }
    input.costUsd = selected.input.costUsd ?? 0;
  }
  if (input.costUsd > input.capital) {
    return json({ error: "Saved costs exceed the deposit." }, 400);
  }
  try {
    const result = replay(input, selected.market, selected.data);
    // Gross fee weights depend on the original range. A new range can reuse
    // the token returns but cannot reuse the in-range volume fractions.
    const sameRange =
      input.range?.low === selected.input.range?.low &&
      input.range?.high === selected.input.range?.high;
    const paired =
      selected.paired && !sameRange
        ? withoutFeeInputs(selected.paired)
        : selected.paired;
    return json({
      ...result,
      mode: "offline",
      costs,
      pairedRisk: pairedReport(result, selected.snapshot, paired, {
        fixedUsd: costs?.fixedUsd,
        audience: selected.appDownload ? "app" : "archive",
      }),
      sharedExit:
        selected.sharedClose && atSharedClose(result, selected.sharedClose),
      evidenceSha256: selected.sha256,
      snapshot: detailed ? selected.snapshot : undefined,
    });
  } catch {
    return json({ error: "The requested position cannot be replayed." }, 422);
  }
}

type Options = { files?: string[]; filesOnly?: boolean };

async function readWindows(root: string, { files = [], filesOnly }: Options) {
  const windows: Window[] = filesOnly ? [] : await frozenWindows(root);
  const seen = new Set(windows.map((row) => row.sha256));
  for (const path of files) {
    const capture = await readCapture(resolve(path));
    if (!seen.has(capture.sha256)) {
      windows.push(capture);
      seen.add(capture.sha256);
    }
  }
  if (!windows.length) {
    throw new Error("Supply at least one replay file.");
  }
  return windows;
}

export async function offlineHandler(
  root = join(import.meta.dir, "../../.."),
  options: Options = {}
) {
  const windows = await readWindows(root, options);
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
        usage:
          "Edit capital or USD bounds in a capture URL. Only the fixed cost applies. An explicit costUsd overrides it. For older imports without a breakdown, review the recorded total when resizing. Shared closing prices appear under sharedExit. Append &replay=1 for historical input rows.",
        evidenceCaveat,
        examples: windows.map(
          ({
            pair,
            baseMint,
            quoteMint,
            input,
            costs,
            sharedClose,
            snapshot,
            sha256,
            path,
          }) => ({
            pair,
            baseMint,
            quoteMint,
            input,
            costs,
            sharedClose,
            venue: snapshot.market.dex,
            startUtc: new Date(snapshot.start).toISOString(),
            endUtc: new Date(snapshot.end).toISOString(),
            sha256,
            url: new URL(path, url.origin).href,
          })
        ),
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
    const args = process.argv.slice(2);
    const files = args.filter((arg) => arg !== "--files-only" && arg !== "--");
    const handler = await offlineHandler(undefined, {
      files,
      filesOnly: args.includes("--files-only"),
    });
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 3042,
      fetch: handler,
    });
    const index = new URL("/v1/example", server.url);
    const { examples } = await handler(new Request(index)).json();
    console.log(`Offline replay API · ${index.href}`);
    for (const example of examples) {
      console.log(
        `${example.pair} · ${example.venue} · ${example.input.minutes} min · ${example.url}`
      );
    }
  } catch {
    console.error(
      "Could not start the offline API. Check replay JSON files and port 3042. Usage: bun run dev:replay [--files-only] [file.json ...]"
    );
    process.exitCode = 1;
  }
}
