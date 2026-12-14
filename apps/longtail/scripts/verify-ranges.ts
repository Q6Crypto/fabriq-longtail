import { deepStrictEqual, strictEqual } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolCandles } from "@fabriq/longtail-contracts";
import { checkExample, defaults, recalculate } from "../app/example/day";
import {
  blockDrawdowns,
  dayBook,
  dayInputHash,
  stepCounts,
} from "../lib/day-book";
import { dayVolume } from "../lib/day-volume";
import {
  dailyStress,
  type Profile,
  profiles,
  recommendationCutoff,
  recommendRanges,
} from "../lib/range-recommendations";
import { checkWindow } from "../lib/replay-sources";
import { volumeOpportunity } from "../lib/volume-replay";

const pool = {
  address: "BofA2ViUSudPBTUms2KRuG6AHNeMawjNfwqTJDgx5BKW",
  dex: "orca_whirlpool",
  base: "pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn",
  binStep: 16,
} as const;
const url = new URL("https://longtail-api.fabriq.trade/v1/candles");
url.search = new URLSearchParams({
  pool: pool.address,
  interval: "5m",
  before: String(dayBook.asOf),
}).toString();
const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
if (!response.ok) {
  throw new Error(`CoinGecko history unavailable (HTTP ${response.status})`);
}
const page: PoolCandles = await response.json();
const from = dayBook.asOf - 86_400_000;
const bars = page.bars
  .filter((b) => b.time >= from && b.time < dayBook.asOf && b.volume > 0)
  .sort((a, b) => a.time - b.time);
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
  dayInputHash,
  "The provider history differs from the captured data. Check for revised candles."
);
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
    Math.log(Math.max(b.high / anchor, anchor / b.low)) / Math.log(1.0001 ** 16)
  );
  counts[steps] += 1;
}
deepStrictEqual(counts, stepCounts);
deepStrictEqual(drawdowns, blockDrawdowns);
const { stress, ...expected } = dayBook;
deepStrictEqual(recommendRanges(pool, page, dayBook.asOf), expected);
const daily = new URL(url);
daily.searchParams.set("interval", "1d");
daily.searchParams.set(
  "before",
  String(recommendationCutoff(dayBook.asOf, "1d"))
);
const days = await (
  await fetch(daily, { signal: AbortSignal.timeout(20_000) })
).json();
deepStrictEqual(dailyStress(days, pool, dayBook.asOf), stress);
console.log(
  "Verified 30 daily losses from consecutive pre-entry CoinGecko closes."
);

const day = await checkExample(
  JSON.parse(
    await readFile(new URL("../public/pump-day.json", import.meta.url), "utf8")
  )
);
const { original, snapshot } = day;
url.searchParams.set("before", String(original.end));
const windowPage: PoolCandles = await (
  await fetch(url, { signal: AbortSignal.timeout(20_000) })
).json();
const runs = recalculate(day, defaults);
const observed = checkWindow(
  windowPage,
  snapshot,
  { ...pool, feeBps: 16 },
  original
);
if (
  !observed ||
  observed.source !== "CoinGecko" ||
  typeof observed.fees === "string"
) {
  throw new Error("Missing traded day.");
}
const bands = {} as Record<Profile, number[]>;
for (const name of profiles) {
  const opportunity = volumeOpportunity(
    windowPage,
    snapshot,
    runs[name],
    observed
  );
  if (!opportunity) {
    throw new Error("Missing active depth.");
  }
  bands[name] = opportunity.grossBySample.map((n) => Number(n.toFixed(8)));
}
const finalBar = windowPage.bars.find((b) => b.time === original.end - 300_000);
if (!finalBar?.volume) {
  throw new Error("Missing final close.");
}
const saved = {
  bands,
  exitClose: finalBar.close,
  total: observed.expected,
  traded: observed.traded,
  volume: observed.volume,
  rate: observed.fees.feeBps,
};

deepStrictEqual(
  saved,
  dayVolume,
  "The replay-day volume or range opportunities have changed."
);
console.log(
  "Verified all 288 replay intervals and the gross fee opportunity for each preset at each sampled depth."
);
console.log(
  `Verified ${bars.length} pre-entry CoinGecko candles, coverage counts, all three bands and drawdown (${(100 * Math.max(...drawdowns)).toFixed(2)}%).\nSHA-256 ${digest}`
);
