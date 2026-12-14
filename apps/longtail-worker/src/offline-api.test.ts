import { expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type SimulationInput,
  simulationQuery,
} from "@fabriq/longtail-contracts";
import {
  type ReplaySnapshot,
  replay,
  restoreReplay,
} from "@fabriq/longtail-contracts/replay";
import { savedVolume } from "../../longtail/app/example/fee-coverage";
import { pairedInputs } from "../../longtail/lib/paired-evidence";
import { createReplayEvidence } from "../../longtail/lib/replay-evidence";
import { savedMoves } from "../../longtail/lib/saved-moves";
import { savedTurnover } from "../../longtail/lib/saved-turnover";
import { offlineHandler } from "./offline-api";

const base = "http://127.0.0.1:3042";
const handler = await offlineHandler();
const request = (path: string, init?: RequestInit) =>
  handler(new Request(new URL(path, base), init));
type Example = {
  pair: string;
  baseMint: string;
  quoteMint: string;
  venue: string;
  input: SimulationInput;
  url: string;
  sha256: string;
};
const { examples }: { examples: Example[] } =
  await request("/v1/example").json();

test("the offline server binds to loopback and all issued URLs reproduce the recorded markets", async () => {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: handler });
  try {
    const health = await fetch(new URL("/health", server.url));
    expect(await health.json()).toMatchObject({ mode: "offline", ready: true });
    const index = await fetch(new URL("/v1/example", server.url));
    const listing: { examples: Example[] } = await index.json();
    expect(
      listing.examples.map(({ pair, venue, input }) => [
        pair,
        venue,
        input.minutes,
      ])
    ).toEqual([
      ["PUMP/SOL", "orca_whirlpool", 60],
      ["PUMP/SOL", "orca_whirlpool", 1440],
      ["PUMP/SOL", "meteora_dlmm", 15],
      ["xSOL/SOL", "raydium_clmm", 1440],
      ["PUMP/SOL", "raydium_clmm", 1440],
      ["PUMP/SOL", "meteora_dlmm", 1440],
    ]);
    for (const { url, input, sha256 } of listing.examples) {
      expect(new URL(url).origin).toBe(server.url.origin);
      const ordinary = await fetch(url);
      expect(ordinary.headers.get("X-Longtail-Mode")).toBe("offline");
      const result = await ordinary.json();
      expect(result.snapshot).toBeUndefined();
      expect(result.evidenceSha256).toBe(sha256);
      expect(result.end).toBe(input.end);
      expect(result.end - result.start).toBe(input.minutes * 60_000);
      const detailed = await (await fetch(`${url}&replay=1`)).json();
      const { market, data } = restoreReplay(detailed.snapshot);
      expect(result).toMatchObject(replay(input, market, data));
      expect(detailed.pnl).toBe(result.pnl);
    }
  } finally {
    await server.stop(true);
  }
});

test("each 24-hour pool defaults to its own UTC close and rejects the other day's close", async () => {
  const days = examples.filter(({ input }) => input.minutes === 1440);
  const [pump, xsol] = days;
  expect(xsol.sha256).toBe(
    "ca290271f15b26a635af6f1954a8e4f8eb7fd312eca8b2d07c5051b19d46956c"
  );
  for (const target of days) {
    const other = target.pair === "PUMP/SOL" ? xsol : pump;
    const query = (end?: number) =>
      request(`/v1/simulation?${simulationQuery({ ...target.input, end })}`);
    const result = await query().json();
    expect(result.pool).toBe(target.input.pool);
    expect(result.end).toBe(target.input.end);
    expect(result.evidenceSha256).toBe(target.sha256);
    expect(query(other.input.end).status).toBe(422);
  }
});

test("each bundled URL scales its rate while keeping the fixed charge and reserving costs at entry", async () => {
  for (const [i, { url }] of examples.entries()) {
    const edited = new URL(url);
    expect(edited.searchParams.has("costUsd")).toBe(false);
    edited.searchParams.set("capital", "212.82");
    const result = await request(edited.href).json();
    const swapBps = [5, 16, 20, 25, 16, 16][i];
    expect(result.costs).toEqual({ fixedUsd: 0.05, swapBps });
    expect(result.costUsd).toBeCloseTo(0.05 + (212.82 * swapBps) / 10_000, 12);
    expect(result.pnlSeries[0].pnl).toBe(-result.costUsd);
    expect(result.pnlSeries.at(-1).pnl).toBe(result.pnl);
    if (i === 1) {
      expect(result.pnl).toBeCloseTo(-2.692_05, 5);
    }
    const free = await request(`${edited.href}&costUsd=0`).json();
    expect(free.pnl - result.pnl).toBeCloseTo(result.costUsd, 9);
    expect(free.fees).toBe(result.fees);
  }
});

test("the three PUMP venues replay the same day and each resolves to its own depth history", async () => {
  const days = examples.filter(
    ({ pair, input }) => pair === "PUMP/SOL" && input.minutes === 1440
  );
  expect(new Set(days.map(({ sha256 }) => sha256)).size).toBe(3);
  expect(new Set(days.map(({ input }) => input.pool)).size).toBe(3);
  const common = days[0].input;
  for (const { input, venue, sha256 } of days) {
    expect(input).toEqual({ ...common, pool: input.pool });
    expect(input.end).toBe(Date.UTC(2026, 11, 14, 20));
    const edited = { ...common, pool: input.pool, capital: 2500 };
    const result = await request(
      `/v1/simulation?${simulationQuery(edited, { replay: true })}`
    ).json();
    expect(result.evidenceSha256).toBe(sha256);
    expect(result.snapshot.market.dex).toBe(venue);
    expect(result.snapshot.samples).toHaveLength(100);
    expect(result.snapshot.start).toBe(Date.UTC(2026, 11, 13, 20));
    expect(result.snapshot.end).toBe(common.end);
    expect(result.capital).toBe(edited.capital);
    expect(result.pool).toBe(input.pool);
  }
});

test("offline changes recompute positions, respect USD costs and pin omitted closes to the frozen duration", async () => {
  const { input, url } = examples[0];
  const original = await request(url).json();
  const edited = {
    ...input,
    end: undefined,
    costUsd: 3,
    capital: 1500,
    range: { low: 0.002, high: 0.0028 },
  };
  const revised = await request(
    `/v1/simulation?${simulationQuery(edited, { replay: true })}`
  ).json();
  const { market, data } = restoreReplay(revised.snapshot);
  expect(revised).toMatchObject(replay(edited, market, data));
  expect(revised.end).toBe(input.end);
  expect(revised.effectiveRange).not.toEqual(original.effectiveRange);
  expect(revised.fees).not.toBe(original.fees);
  const free = await request(
    `/v1/simulation?${simulationQuery({ ...edited, costUsd: 0 })}`
  ).json();
  expect(free.pnl - revised.pnl).toBeCloseTo(3, 9);
  expect(free.fees).toBe(revised.fees);
});

test("unsupported windows, bad inputs, external hosts and writes fail locally", () => {
  const { input, url } = examples[1];
  const run = (values: Partial<SimulationInput>) =>
    request(`/v1/simulation?${simulationQuery({ ...input, ...values })}`)
      .status;
  expect(run({ pool: "A".repeat(44) })).toBe(404);
  expect(run({ capital: 0 })).toBe(400);
  expect(run({ costUsd: input.capital + 1 })).toBe(400);
  expect(run({ range: { low: 2, high: 1 } })).toBe(400);
  expect(run({ minutes: 61 })).toBe(422);
  // Mixing the 15-minute DLMM close with the same pool's day must fail.
  const { pool, end } = examples[2].input;
  expect(run({ pool, end })).toBe(422);
  expect(run({ pool, minutes: 15 })).toBe(422);
  const invalid = simulationQuery({ ...examples[2].input, range: null });
  expect(request(`/v1/simulation?${invalid}`).status).toBe(422);
  expect(run({ end: Number(input.end) - 60_000 })).toBe(422);
  expect(request(`${url}&pool=${input.pool}`).status).toBe(400);
  expect(request(`${url}&compare=1`).status).toBe(422);
  expect(request(url, { method: "POST" }).status).toBe(405);
  expect(request("https://example.org/health").status).toBe(403);
  expect(
    request(url, { headers: { Origin: "https://example.org" } }).status
  ).toBe(403);
  expect(request("/v1/candles").status).toBe(404);
});

async function editedFile(full = false) {
  const { input, baseMint, quoteMint, url } = examples[0];
  const { snapshot }: { snapshot: ReplaySnapshot } = await request(
    `${url}&replay=1`
  ).json();
  const pool = full ? "A".repeat(44) : input.pool;
  if (full) {
    snapshot.market = {
      dex: "raydium_cpmm",
      baseDecimals: 6,
      quoteDecimals: 9,
    };
    snapshot.samples = [];
    snapshot.status = "unavailable";
  } else {
    // Simulate a legacy export that omitted its native tick orientation.
    snapshot.market.inverted = undefined;
  }
  const { market, data } = restoreReplay(snapshot);
  const result = replay(
    {
      ...input,
      pool,
      costUsd: 3.75,
      range: full ? null : input.range,
    },
    market,
    data
  );
  return createReplayEvidence({
    result,
    snapshot,
    data: {
      pool,
      source: "CoinGecko",
      market: {
        address: pool,
        dex: market.dex,
        base: baseMint,
        quote: quoteMint,
      },
    },
    costs: { fixedUsd: 0.05, swapBps: 37 },
    sharedClose: {
      pool: input.pool,
      end: snapshot.end,
      baseSource: "CoinGecko",
      baseUsd: result.exitPrice * 1.05,
      quoteUsd: result.exitQuoteUsd,
    },
  });
}

async function withFile(data: unknown, run: (path: string) => Promise<void>) {
  const path = join(tmpdir(), `Longtail test ${crypto.randomUUID()}.json`);
  await Bun.write(path, JSON.stringify(data));
  try {
    await run(path);
  } finally {
    await Bun.file(path).delete();
  }
}

test("offline repricing reuses paired returns but discards range-specific fee weights on a bounds edit", async () => {
  const { input, baseMint, quoteMint, url } = examples[1];
  const { snapshot }: { snapshot: ReplaySnapshot } = await request(
    `${url}&replay=1`
  ).json();
  const { market, data } = restoreReplay(snapshot);
  const file = await createReplayEvidence({
    result: replay(input, market, data),
    snapshot,
    data: {
      pool: input.pool,
      source: "CoinGecko",
      market: {
        address: input.pool,
        dex: market.dex,
        base: baseMint,
        quote: quoteMint,
      },
    },
    costs: { fixedUsd: 0.05, swapBps: 16 },
    paired: pairedInputs({
      pool: input.pool,
      budget: "25",
      moves: savedMoves("pump"),
      rolling: {
        daily: savedMoves("pump"),
        turnover: savedTurnover("pump"),
        days: 7,
      },
      opportunity: savedVolume("pump", "Balanced").opportunity,
    }),
  });
  await withFile(file, async (path) => {
    const api = await offlineHandler(undefined, {
      files: [path],
      filesOnly: true,
    });
    const index = await api(new Request(`${base}/v1/example`)).json();
    const edited = new URL(index.examples[0].url);
    const read = async () => (await api(new Request(edited)).json()).pairedRisk;
    const first = await read();
    expect(first.fixedFees.covered).toBe(79);
    expect(first.rolling.total).toBe(174);
    edited.searchParams.set("capital", "243.37");
    const resized = await read();
    expect(resized.noFees.exceeded).toBe(9);
    expect(resized.fixedFees.fees).toBeLessThan(first.fixedFees.fees);
    expect(resized.rolling.medianFees).toBeLessThan(first.rolling.medianFees);
    edited.searchParams.set("low", "0.002");
    const moved = await read();
    expect(moved.total).toBe(180);
    expect(moved.fixedFees).toBeUndefined();
    expect(moved.input.volume).toBeUndefined();
    expect(moved.rolling).toBeUndefined();
    expect(moved.input.turnover).toBeUndefined();
    expect(moved.noFees.tail.loss).not.toBe(resized.noFees.tail.loss);
  });
});

test("an unsplit capture keeps its original charge and needs a total when resizing", async () => {
  const file = await editedFile();
  file.payload.input.costs = undefined;
  file.sha256 = new Bun.CryptoHasher("sha256")
    .update(JSON.stringify(file.payload))
    .digest("hex");
  await withFile(file, async (path) => {
    const api = await offlineHandler(undefined, {
      files: [path],
      filesOnly: true,
    });
    const index = await api(new Request(`${base}/v1/example`)).json();
    const url = new URL(index.examples[0].url);
    url.searchParams.delete("costUsd");
    expect((await api(new Request(url)).json()).costUsd).toBe(3.75);
    url.searchParams.set("capital", "250");
    expect(api(new Request(url)).status).toBe(422);
    url.searchParams.set("costUsd", "0.91");
    expect((await api(new Request(url)).json()).costUsd).toBe(0.91);
  });
});

test("an imported edit and its bundled original stay distinct and identical files deduplicate", async () => {
  const edit = await editedFile();
  await withFile(edit, async (path) => {
    const api = await offlineHandler(undefined, { files: [path, path] });
    const index = await api(new Request(`${base}/v1/example`)).json();
    expect(index.examples).toHaveLength(examples.length + 1);
    expect(JSON.stringify(index)).not.toContain("Longtail test");
    const added = index.examples.at(-1);
    expect(added.sha256).toBe(edit.sha256);
    expect(added.costs).toEqual(edit.payload.input.costs);
    expect(added.sharedClose).toEqual(edit.payload.sharedExit?.mark);
    const url = new URL(added.url);
    const result = await api(new Request(`${url}&replay=1`)).json();
    expect(result.costUsd).toBe(3.75);
    expect(result.snapshot.market.inverted).toBe(true);
    expect(result.sharedExit).toEqual(edit.payload.sharedExit);
    const first = await api(new Request(index.examples[0].url)).json();
    expect(first.costUsd).toBe(0.55);
    expect(first.sharedExit).toBeUndefined();
    expect(api(new Request(`${url}&capture=${edit.sha256}`)).status).toBe(400);
    url.searchParams.set("capture", examples[2].sha256);
    expect(api(new Request(url)).status).toBe(422);
    url.searchParams.delete("capture");
    expect(api(new Request(url)).status).toBe(409);
  });
});

test("files-only mode runs an arbitrary full-range pool, reprices shared marks and scales split costs", async () => {
  const full = await editedFile(true);
  await withFile(full, async (path) => {
    const api = await offlineHandler("no fixture directory", {
      filesOnly: true,
      files: [path],
    });
    const index = await api(new Request(`${base}/v1/example`)).json();
    expect(index.examples).toHaveLength(1);
    expect(api(new Request(examples[0].url)).status).toBe(404);
    const url = new URL(index.examples[0].url);
    expect(api(new Request(`${url}&low=1&high=2`)).status).toBe(422);
    url.searchParams.set("capital", "0.02");
    expect(api(new Request(url)).status).toBe(400);
    url.searchParams.set("capital", "2000");
    const result = await api(new Request(url)).json();
    expect(result.pool).toBe(full.payload.input.pool);
    expect(result.model).toBe("full");
    expect(result.effectiveRange).toBeNull();
    expect(result.costUsd).toBeCloseTo(7.45, 10);
    const mark = result.sharedExit.mark;
    expect(result.sharedExit.pnl).toBeCloseTo(
      result.exit.base * mark.baseUsd +
        result.exit.quote * mark.quoteUsd +
        result.fees -
        7.45 -
        2000,
      10
    );
    url.searchParams.set("costUsd", "1");
    const override = await api(new Request(url)).json();
    expect(override.costs).toBeUndefined();
    expect(override.sharedExit.pnl - result.sharedExit.pnl).toBeCloseTo(
      6.45,
      10
    );
    expect(override.pnl - result.pnl).toBeCloseTo(6.45, 10);
  });
});

test("startup rejects empty selections, checksum failures and rehashed invalid results", async () => {
  await expect(
    offlineHandler(undefined, { filesOnly: true })
  ).rejects.toThrow();
  const file = await editedFile();
  file.payload.result.pnl += 10;
  async function invalid(path: string) {
    await expect(
      offlineHandler(undefined, { filesOnly: true, files: [path] })
    ).rejects.toThrow();
  }
  await withFile(file, invalid);
  file.sha256 = new Bun.CryptoHasher("sha256")
    .update(JSON.stringify(file.payload))
    .digest("hex");
  await withFile(file, invalid);
});
