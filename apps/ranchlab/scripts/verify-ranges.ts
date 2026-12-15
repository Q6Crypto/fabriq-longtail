import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  type Candle,
  type ChartInterval,
  intervalMs,
  type PoolCandles,
  type SimulationResult,
} from "@fabriq/ranchlab-contracts";
import type { ReplaySnapshot } from "@fabriq/ranchlab-contracts/replay";
import { dailyTurnover } from "../lib/daily-turnover";
import {
  blockDrawdowns,
  dayBook,
  dayInputHash,
  stepCounts,
} from "../lib/day-book";
import { dayVolume } from "../lib/day-volume";
import { horizonBook, horizonDigest } from "../lib/horizon-books";
import { hourlyCheck, savedHourly } from "../lib/hourly-check";
import { pairedMoves, SOL_MARKET } from "../lib/paired-history";
import { profileOutcomes } from "../lib/range-outcomes";
import {
  dailyStress,
  type Profile,
  type Recommendations,
  recommendationCutoff,
  recommendationWindow,
  recommendRanges,
} from "../lib/range-recommendations";
import { refits } from "../lib/refit-captures";
import { groupOpportunities } from "../lib/refit-depth";
import { fitHourly } from "../lib/refit-history";
import { refitSamples } from "../lib/refit-samples";
import { matchingPreset, readReplayEvidence } from "../lib/replay-evidence";
import { checkWindow } from "../lib/replay-sources";
import { savedMoves } from "../lib/saved-moves";
import { savedTurnover } from "../lib/saved-turnover";
import { volumeOpportunity } from "../lib/volume-replay";
import { xsolBook, xsolInputHash, xsolVolume } from "../lib/xsol-book";

type Market = {
  address: string;
  base: string;
  dex: string;
  binStep: number;
  feeBps: number;
};

async function candles(
  pool: Pick<Market, "address" | "base">,
  interval: ChartInterval,
  before: number
) {
  const url = new URL("https://ranchlab-api.fabriq.trade/v1/candles");
  url.search = new URLSearchParams({
    pool: pool.address,
    interval,
    before: String(before),
  }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) {
    throw new Error(`CoinGecko history unavailable (HTTP ${response.status})`);
  }
  const page: PoolCandles = await response.json();
  strictEqual(page.source, "CoinGecko");
  strictEqual(page.pool, pool.address);
  strictEqual(page.base, pool.base);
  strictEqual(page.interval, interval);
  strictEqual(page.fetchedAt >= before, true, "Stale candle history");
  return page;
}

// Two 400-hour pages cover both 31 complete UTC days prior to the
// example and the following replay day, even with an intraday start.
async function hours(pool: Pick<Market, "address" | "base">, until: number) {
  const first = await candles(pool, "1h", until);
  const oldest = Math.min(...first.bars.map((b) => b.time));
  strictEqual(oldest < until, true);
  const second = await candles(pool, "1h", oldest);
  return [first, second];
}

function verifyPumpDistribution(bars: Candle[], from: number) {
  const anchor = bars.at(-1)?.close;
  if (!anchor) {
    throw new Error("Missing reference close.");
  }
  let peak = 0;
  const counts = Array.from(stepCounts, () => 0);
  const drawdowns = [0, 0, 0, 0];
  for (const b of bars) {
    const block = Math.floor((b.time - from) / 21_600_000);
    peak = Math.max(peak, b.close);
    drawdowns[block] = Math.max(drawdowns[block], 1 - b.close / peak);
    const steps = Math.ceil(
      Math.log(Math.max(b.high / anchor, anchor / b.low)) /
        Math.log(1.0001 ** 16)
    );
    counts[steps] += 1;
  }
  deepStrictEqual(counts, stepCounts);
  deepStrictEqual(drawdowns, blockDrawdowns);
}

function verifyInputHash(
  page: PoolCandles,
  start: number,
  expected: string,
  days = 1
) {
  const step = intervalMs[page.interval];
  const from = start - days * intervalMs["1d"];
  const bars = page.bars
    .filter((b) => b.time >= from && b.time + step <= start && b.volume > 0)
    .sort((a, b) => a.time - b.time);
  if (days > 1) {
    strictEqual(
      bars.length,
      (start - from) / step,
      "Incomplete horizon history"
    );
    for (const [index, bar] of bars.entries()) {
      strictEqual(
        bar.time,
        from + index * step,
        "Gap or duplicate in horizon history"
      );
    }
  }
  const tuples = bars.map((b) => [
    b.time,
    b.open,
    b.high,
    b.low,
    b.close,
    b.volume,
  ]);
  const digest = createHash("sha256")
    .update(JSON.stringify(tuples))
    .digest("hex");
  strictEqual(
    digest,
    expected,
    "The provider history differs from the captured data. Check for revised candles."
  );
  if (expected === dayInputHash) {
    verifyPumpDistribution(bars, from);
  }
}

async function verifyHorizons(
  pool: Market,
  example: "pump" | "xsol",
  entry: number
) {
  for (const days of [7, 30] as const) {
    const minutes = days * 1440;
    const { interval } = recommendationWindow(minutes);
    const cutoff = recommendationCutoff(entry, interval);
    strictEqual(
      cutoff,
      entry,
      "Saved entry is not aligned to the recommendation interval."
    );
    const page = await candles(pool, interval, cutoff);
    const expected = horizonBook(example, days);
    verifyInputHash(page, cutoff, horizonDigest(example, days), days);
    strictEqual(expected.asOf, cutoff);
    strictEqual(expected.windowMinutes, minutes);
    deepStrictEqual(recommendRanges(pool, page, entry, minutes), expected);
    console.log(
      `${example}/SOL · Verified all three ${days}d ranges with ${expected.count} completed ${interval} CoinGecko candles before entry.`
    );
  }
}

type Capture = {
  name: "xSOL" | "PUMP";
  pool: Market;
  book: Recommendations;
  digest: string;
  expectedVolume: typeof dayVolume;
};

function feeOpportunity(
  page: PoolCandles,
  { pool, book }: Capture,
  snapshot: ReplaySnapshot,
  original: SimulationResult
) {
  const observed = checkWindow(page, snapshot, pool, original);
  if (!observed || typeof observed.fees === "string") {
    throw new Error("Missing traded day.");
  }
  const bands = {} as Record<Profile, number[]>;
  for (const { name, result } of profileOutcomes(snapshot, book, original)) {
    const opportunity = volumeOpportunity(page, snapshot, result, observed);
    if (!opportunity) {
      throw new Error("Missing active depth.");
    }
    bands[name] = opportunity.grossBySample.map((n) => Number(n.toFixed(8)));
  }
  const finalBar = page.bars.find((b) => b.time === original.end - 300_000);
  if (!finalBar?.volume) {
    throw new Error("Missing final close.");
  }
  return {
    bands,
    exitClose: finalBar.close,
    total: observed.expected,
    traded: observed.traded,
    volume: observed.volume,
    rate: observed.fees.feeBps,
  };
}

async function verifyDay(capture: Capture) {
  const { name, pool, book, digest, expectedVolume } = capture;
  const file = JSON.parse(
    await readFile(
      new URL(
        `../lib/fixtures/data/${name.toLowerCase()}-day.json`,
        import.meta.url
      ),
      "utf8"
    )
  );
  const { original, snapshot } = await readReplayEvidence(file);
  strictEqual(original.start, book.asOf);
  strictEqual(original.minutes, 1440);
  strictEqual(original.pool, pool.address);
  strictEqual(file.payload.baseMint, pool.base);
  strictEqual(snapshot.market.dex, pool.dex);
  strictEqual(snapshot.market.binStep, pool.binStep);
  strictEqual(matchingPreset(original, book)?.matchingProfile, "Balanced");
  const prior = await candles(pool, "5m", original.start);
  verifyInputHash(prior, original.start, digest);
  const { stress, ...expected } = book;
  deepStrictEqual(recommendRanges(pool, prior, original.start), expected);
  const days = await candles(
    pool,
    "1d",
    recommendationCutoff(original.start, "1d")
  );
  deepStrictEqual(dailyStress(days, pool, original.start), stress);
  const reference = await candles(
    SOL_MARKET,
    "1d",
    recommendationCutoff(original.start, "1d")
  );
  const moves = pairedMoves(
    days,
    reference,
    { ...pool, quote: file.payload.quoteMint },
    original.start
  );
  const risk = file.payload.pairedRisk;
  const example = name === "PUMP" ? "pump" : "xsol";
  await verifyHorizons(pool, example, original.start);
  const assetPages = await hours(pool, original.end);
  const solPages = await hours(SOL_MARKET, original.end);
  deepStrictEqual(
    hourlyCheck(snapshot, profileOutcomes(snapshot, book, original), {
      assetPages,
      solPages,
      pool,
    }),
    savedHourly[example],
    "Replay-day hourly volume or active fraction changed"
  );
  console.log(
    `${name}/SOL · Verified hourly overlap and eligible volume on the replay day.`
  );
  const derived = fitHourly({
    assetPages,
    solPages,
    entry: original.start,
    pool,
    market: snapshot.market,
  });
  deepStrictEqual(
    derived.map((r) => r.factors),
    refits[example],
    "Daily refits no longer match provider data"
  );
  const observations = refitSamples[example];
  strictEqual(observations.pool, pool.address);
  strictEqual(observations.start, derived[0].factors[0]);
  deepStrictEqual(
    groupOpportunities(derived, observations.samples),
    observations.periods,
    "Eligible volume per Solana depth interval changed"
  );
  console.log(
    "Verified hourly allocation across " +
      observations.periods.flat().length +
      " intervals against saved depth timestamps."
  );
  console.log(
    `${name}/SOL · Rebuilt 30 daily entries for all three ranges from 744 hourly pairs.`
  );
  const turnover = dailyTurnover(days, pool, original.start);
  deepStrictEqual(
    turnover,
    savedTurnover(example),
    "Historical pool volume changed."
  );
  deepStrictEqual(
    turnover.map(({ day }) => day),
    moves.map(({ day }) => day),
    "Volume and paired closing prices cover different days."
  );
  deepStrictEqual(
    risk.input.turnover,
    turnover,
    "Daily volume inputs in the download changed."
  );
  strictEqual(risk.rolling.total, turnover.length);
  deepStrictEqual(
    risk.input.moves,
    moves,
    "Paired moves in the download changed."
  );
  deepStrictEqual(
    risk.input.volume.grossBySample,
    expectedVolume.bands.Balanced,
    "Saved fee weights changed."
  );
  strictEqual(risk.input.volume.feeBps, expectedVolume.rate);
  strictEqual(risk.input.volume.exitClose, expectedVolume.exitClose);
  strictEqual(risk.input.volume.volumeUsd, expectedVolume.volume);
  deepStrictEqual(
    moves,
    savedMoves(example),
    "Historical paired USD moves changed."
  );
  console.log(
    `${name}/SOL · Verified ${moves.length} paired daily moves and matching pool volumes from CoinGecko.`
  );
  const during = await candles(pool, "5m", original.end);
  deepStrictEqual(
    feeOpportunity(during, capture, snapshot, original),
    expectedVolume,
    "The replay-day volume or range opportunities have changed."
  );
  console.log(
    `${name}/SOL · Verified ${book.count} pre-entry CoinGecko candles, all three bands, drawdown (${(100 * book.closeDrawdown).toFixed(2)}%), ${stress?.intraday.length} open-to-low and ${stress?.closes?.length} close-to-close losses.\nVerified all ${expectedVolume.total} replay intervals (${expectedVolume.traded} traded), the final close and fee opportunities at each depth sample.\nSHA-256 ${digest}`
  );
}

await verifyDay({
  name: "PUMP",
  pool: {
    address: "BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW",
    dex: "orca_whirlpool",
    base: "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn",
    binStep: 16,
    feeBps: 16,
  },
  book: dayBook,
  digest: dayInputHash,
  expectedVolume: dayVolume,
});
await verifyDay({
  name: "xSOL",
  pool: {
    address: "Gc7JmCgTDyE54ux1GnchJtgLMHyQfgcEMFqwiittVdXS",
    dex: "raydium_clmm",
    base: "4sWNB8zGWHkh6UnmwiEtzNxL4XrN7uK9tosbESbJFfVs",
    binStep: 60,
    feeBps: 25,
  },
  book: xsolBook,
  digest: xsolInputHash,
  expectedVolume: xsolVolume,
});
