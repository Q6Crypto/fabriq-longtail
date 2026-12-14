import { equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dayVolume } from "../../lib/day-volume";
import { rollingCoverage } from "../../lib/rolling-coverage";
import { savedMoves } from "../../lib/saved-moves";
import { savedTurnover } from "../../lib/saved-turnover";
import { xsolVolume } from "../../lib/xsol-book";
import {
  checkExample,
  type Day,
  type Example,
  initialSetup,
  recalculate,
} from "./day";

function near(actual: number, expected: number) {
  ok(Math.abs(actual - expected) < 1e-7, `${actual} differs from ${expected}`);
}

async function fixture(example: Example) {
  const file = new URL(`../../public/${example}-day.json`, import.meta.url);
  return await checkExample(JSON.parse(readFileSync(file, "utf8")), example);
}

function terms(example: Example) {
  const volume = example === "pump" ? dayVolume : xsolVolume;
  return {
    cap: volume.volume,
    rates: { feeBps: volume.rate, lpPercent: example === "pump" ? 87 : 100 },
  };
}

function run(day: Day, days: number, capUsd?: number) {
  const { example } = day;
  const inputs = {
    daily: savedMoves(example),
    turnover: savedTurnover(example),
    days,
    capUsd,
  };
  const report = rollingCoverage(
    day.original,
    day.snapshot,
    inputs,
    terms(example).rates
  );
  ok(report);
  return report;
}

// Both saved Balanced positions start within their effective bounds. Recover
// liquidity from deposited quote units, then sample competition each minute.
function position({ original: r, snapshot }: Day) {
  ok(r.effectiveRange);
  const low = r.effectiveRange.low / r.entryQuoteUsd;
  const high = r.effectiveRange.high / r.entryQuoteUsd;
  const spot = r.entryPrice / r.entryQuoteUsd;
  ok(low < spot && spot < high);
  const units = r.entry.quote / (Math.sqrt(spot) - Math.sqrt(low));
  let sum = 0;
  for (let minute = 0; minute < r.minutes; minute++) {
    const sample = snapshot.samples.findLast((s) => s.slot <= minute);
    ok(sample && sample.liquidity !== null && sample.liquidity > 0);
    sum += units / (units + sample.liquidity);
  }
  return { low, high, spot, units, share: sum / r.minutes };
}

// Both return series in these fixtures are contiguous. Intersect each
// log-price segment with the range, then weight that day's capped volume.
function reference(day: Day, days: number) {
  const { original: r, example } = day;
  const { low, high, spot, units, share } = position(day);
  const { cap, rates } = terms(example);
  const rate = (rates.feeBps * rates.lpPercent * share) / 1_000_000;
  const moves = savedMoves(example);
  const volume = savedTurnover(example);
  equal(moves.length, volume.length);
  const bottom = Math.log(low / spot);
  const top = Math.log(high / spot);
  return moves.slice(days - 1).map(({ day: end }, start) => {
    let from = 0;
    let quote = r.entryQuoteUsd;
    let capped = 0;
    let raw = 0;
    for (let i = start; i < start + days; i++) {
      const step = moves[i];
      equal(step.day, volume[i].day);
      equal(end - step.day, (start + days - 1 - i) * 86_400_000);
      const to = from + Math.log1p(step.base) - Math.log1p(step.quote);
      const clamp = (n: number) => Math.min(top, Math.max(bottom, n));
      const active =
        from === to
          ? Number(from > bottom && from < top)
          : (clamp(to) - clamp(from)) / (to - from);
      const usd = volume[i].perBps * 10_000;
      capped += Math.min(cap, usd) * active * rate;
      raw += usd * active * rate;
      quote *= 1 + step.quote;
      from = to;
    }
    const price = spot * Math.exp(from);
    const root = Math.sqrt(Math.min(high, Math.max(low, price)));
    const baseChange = units * (1 / root - 1 / Math.sqrt(spot));
    const quoteChange = units * (root - Math.sqrt(spot));
    const before =
      (price * baseChange + quoteChange) * quote - (r.costUsd ?? 0);
    return { end, capped, raw, before };
  });
}

const cappedOutcomes = {
  pump: {
    1: [82, "-1.78"],
    7: [66, "-11.18"],
    30: [45, "-56.54"],
  },
  xsol: {
    1: [55, "2.27"],
    7: [45, "13.04"],
    30: [14, "-112.31"],
  },
} as const;

for (const example of ["pump", "xsol"] as const) {
  for (const days of [1, 7, 30] as const) {
    test(`${example} Balanced · ${days}d limits gross volume separately on each active day`, async () => {
      const day = await fixture(example);
      const capped = run(day, days, terms(example).cap);
      const raw = run(day, days);
      const expected = reference(day, days);
      equal(capped.total, expected.length);
      equal(raw.total, expected.length);
      for (const [i, window] of expected.entries()) {
        const actual = capped.rows[i];
        const full = raw.rows[i];
        equal(actual.day, window.end);
        equal(full.day, window.end);
        near(actual.fees, window.capped);
        near(full.fees, window.raw);
        near(actual.edge, window.before + window.capped);
        near(full.edge, window.before + window.raw);
        near(full.pnl - actual.pnl, window.raw - window.capped);
        equal(actual.active, full.active);
      }
      const [matched, median] = cappedOutcomes[example][days];
      equal(capped.covered, matched);
      equal(capped.medianEdge.toFixed(2), median);
      const edges = expected
        .map((v) => v.before + v.capped)
        .sort((a, b) => a - b);
      const mid = (edges.length - 1) / 2;
      near(
        capped.medianEdge,
        (edges[Math.floor(mid)] + edges[Math.ceil(mid)]) / 2
      );
    });
  }
}

test("a zero ceiling removes fees and an upper ceiling leaves every day unchanged", async () => {
  const day = await fixture("xsol");
  const peak = Math.max(...savedTurnover("xsol").map((d) => d.perBps)) * 10_000;
  const raw = run(day, 1);
  const none = run(day, 1, 0);
  const above = run(day, 1, peak + 1);
  equal(none.covered, 0);
  for (const [i, row] of raw.rows.entries()) {
    equal(none.rows[i].fees, 0);
    near(none.rows[i].edge, row.edge - row.fees);
    near(above.rows[i].fees, row.fees);
  }
});

test("a malformed turnover cap cannot silently switch back to uncapped volume", async () => {
  const { original, snapshot } = await fixture("pump");
  const daily = savedMoves("pump");
  const turnover = savedTurnover("pump");
  for (const capUsd of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    equal(
      rollingCoverage(
        original,
        snapshot,
        { daily, turnover, days: 1, capUsd },
        terms("pump").rates
      ),
      undefined
    );
  }
});

test("raising the round-trip cost affects each capped window only once", async () => {
  const day = await fixture("pump");
  const adjusted = recalculate(day, {
    ...initialSetup("pump"),
    overhead: "3.05",
  }).Balanced;
  const original = run(day, 30, dayVolume.volume);
  const changed = run({ ...day, original: adjusted }, 30, dayVolume.volume);
  for (const [i, row] of original.rows.entries()) {
    equal(changed.rows[i].fees, row.fees);
    near(changed.rows[i].edge, row.edge - 3);
    near(changed.rows[i].pnl, row.pnl - 3);
  }
});
