import { expect, test } from "bun:test";
import {
  type SimulationInput,
  simulationQuery,
} from "@fabriq/longtail-contracts";
import { replay, restoreReplay } from "@fabriq/longtail-contracts/replay";
import { offlineHandler } from "./offline-api";

const base = "http://127.0.0.1:3042";
const handler = await offlineHandler();
const request = (path: string, init?: RequestInit) =>
  handler(new Request(new URL(path, base), init));
type Example = {
  pair: string;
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
  const [pump, xsol] = examples.filter(({ input }) => input.minutes === 1440);
  expect(xsol.sha256).toBe(
    "c489039dec45124833b1e250803bf8dcabff25f06ef52c175f4446d0914e76f1"
  );
  for (const [target, other] of [
    [pump, xsol],
    [xsol, pump],
  ]) {
    const query = (end?: number) =>
      request(`/v1/simulation?${simulationQuery({ ...target.input, end })}`);
    const result = await query().json();
    expect(result.pool).toBe(target.input.pool);
    expect(result.end).toBe(target.input.end);
    expect(result.evidenceSha256).toBe(target.sha256);
    expect(query(other.input.end).status).toBe(422);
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
  expect(run({ pool: examples[2].input.pool })).toBe(422);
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
