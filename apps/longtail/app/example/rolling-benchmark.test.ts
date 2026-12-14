import { equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { rollingCoverage } from "../../lib/rolling-coverage";
import { savedMoves } from "../../lib/saved-moves";
import { savedTurnover } from "../../lib/saved-turnover";
import { checkExample, type Day } from "./day";

function close(actual: number, expected: number, label: string) {
  ok(
    Math.abs(actual - expected) < 1e-7,
    `${label} expected ${expected}, received ${actual}`
  );
}

async function pumpFixture() {
  const file = new URL("../../public/pump-day.json", import.meta.url);
  return await checkExample(JSON.parse(readFileSync(file, "utf8")), "pump");
}

test("rolling windows skip missing turnover and reject duplicates and incomplete days", async () => {
  const { original, snapshot } = await pumpFixture();
  const daily = savedMoves("pump");
  const turnover = savedTurnover("pump");
  const rates = { feeBps: 16, lpPercent: 87 };
  const calculate = (rows: typeof turnover) =>
    rollingCoverage(
      original,
      snapshot,
      { daily, turnover: rows, days: 7 },
      rates
    );
  const missing = turnover.filter((_, index) => index !== 40);
  equal(calculate(missing)?.total, 174 - 7);
  equal(calculate([...missing, missing[0]]), undefined);
  equal(
    calculate([
      ...missing,
      {
        ...missing[0],
        day: Math.floor(original.start / 86_400_000) * 86_400_000,
      },
    ]),
    undefined
  );
  equal(calculate(turnover.slice(0, 25)), undefined);
  equal(calculate(turnover.slice(0, 26))?.total, 20);
  equal(
    calculate([{ ...turnover[0], perBps: -1 }, ...turnover.slice(1)]),
    undefined
  );
});

test("zero competing liquidity earns zero and missing depth withholds the rolling estimate", async () => {
  const { original, snapshot } = await pumpFixture();
  const inputs = {
    daily: savedMoves("pump"),
    turnover: savedTurnover("pump"),
    days: 1,
  };
  const run = (liquidity: number | null) =>
    rollingCoverage(
      original,
      {
        ...snapshot,
        samples: snapshot.samples.map((row) => ({ ...row, liquidity })),
      },
      inputs,
      { feeBps: 16, lpPercent: 87 }
    );
  equal(run(0)?.medianFees, 0);
  equal(run(0)?.covered, 0);
  equal(run(null), undefined);
});

// Derive liquidity from the USD deposit, tick grid and opening marks alone.
// The two Balanced captures both open inside their snapped ranges.
function openingPosition({ original: r, snapshot }: Day) {
  const { binStep, baseDecimals, quoteDecimals } = snapshot.market;
  ok(binStep && r.range && r.effectiveRange);
  const scale = 10 ** (baseDecimals - quoteDecimals);
  const step = 1.0001 ** binStep;
  const index = (usd: number) =>
    Math.log(usd / r.entryQuoteUsd / scale) / Math.log(step);
  const low = scale * step ** Math.floor(index(r.range.low));
  const high = scale * step ** Math.ceil(index(r.range.high));
  close(low * r.entryQuoteUsd, r.effectiveRange.low, "lower bound");
  close(high * r.entryQuoteUsd, r.effectiveRange.high, "upper bound");
  const price = r.entryPrice / r.entryQuoteUsd;
  ok(low < price && price < high);
  const unitValue =
    2 * Math.sqrt(price) - Math.sqrt(low) - price / Math.sqrt(high);
  const liquidity = r.capital / (unitValue * r.entryQuoteUsd);

  // Expand samples to individual minutes to check interval weighting,
  // including the zero-duration sample at the closing mark.
  let sum = 0;
  for (let minute = 0; minute < r.minutes; minute++) {
    const point = snapshot.samples.findLast((s) => s.slot <= minute);
    ok(point && point.liquidity !== null);
    if (point.liquidity > 0) {
      sum += liquidity / (point.liquidity + liquidity);
    }
  }
  const baseUnits = liquidity * (1 / Math.sqrt(price) - 1 / Math.sqrt(high));
  const quoteUnits = liquidity * (Math.sqrt(price) - Math.sqrt(low));
  return {
    low,
    high,
    price,
    liquidity,
    share: sum / r.minutes,
    baseUnits,
    quoteUnits,
  };
}

// Solve for the times within a day when the log-linear path reaches each
// boundary, then clip those crossing times to the day.
function activeTime(start: number, end: number, low: number, high: number) {
  if (start === end) {
    return start > low && start < high ? 1 : 0;
  }
  const crossing = (p: number) => Math.log(p / start) / Math.log(end / start);
  const a = crossing(low);
  const b = crossing(high);
  return Math.max(0, Math.min(1, Math.max(a, b)) - Math.max(0, Math.min(a, b)));
}

type Mark = {
  day: number;
  fees: number;
  edge: number;
  active: number;
  pnl: number;
};

function benchmark(day: Day, days: number, feeBps: number, lpPercent: number) {
  const r = day.original;
  const { price, low, high, liquidity, share, baseUnits, quoteUnits } =
    openingPosition(day);
  const turns = new Map(
    savedTurnover(day.example).map((item) => [item.day, item.perBps])
  );
  const moves = savedMoves(day.example);
  const rows: Mark[] = [];
  for (let i = 0; i + days <= moves.length; i++) {
    const slice = moves.slice(i, i + days);
    const last = slice[days - 1].day;
    if (last - slice[0].day !== (days - 1) * 86_400_000) {
      continue;
    }
    let quote = r.entryQuoteUsd;
    let base = r.entryPrice;
    let fees = 0;
    let active = 0;
    for (const move of slice) {
      const turnover = turns.get(move.day);
      ok(turnover !== undefined);
      const before = base / quote;
      quote *= 1 + move.quote;
      base *= 1 + move.base;
      const time = activeTime(before, base / quote, low, high);
      active += time / days;
      fees += (turnover * feeBps * lpPercent * time * share) / 100;
    }

    // Subtract opening token units at the exit mark algebraically. The
    // upper and lower tick terms cancel between the LP and holding.
    const spot = base / quote;
    const root = Math.sqrt(Math.min(high, Math.max(low, spot)));
    const initial = Math.sqrt(price);
    const delta = (root - initial) * (1 - spot / (root * initial));
    const edge = liquidity * quote * delta + fees - (r.costUsd ?? 0);
    const pnl = edge + baseUnits * base + quoteUnits * quote - r.capital;
    rows.push({ day: last, fees, edge, active, pnl });
  }
  return { rows, share };
}

function median(values: number[]) {
  values.sort((a, b) => a - b);
  const mid = (values.length - 1) / 2;
  return (values[Math.floor(mid)] + values[Math.ceil(mid)]) / 2;
}

for (const example of ["pump", "xsol"] as const) {
  const feeBps = example === "pump" ? 16 : 25;
  const lpPercent = example === "pump" ? 87 : 100;
  for (const days of [1, 7, 30] as const) {
    test(`${example} Balanced · ${days}-day rolling LP fees and edge reconcile to tick math`, async () => {
      const file = new URL(`../../public/${example}-day.json`, import.meta.url);
      const day = await checkExample(
        JSON.parse(readFileSync(file, "utf8")),
        example
      );
      const { rows: expected, share } = benchmark(day, days, feeBps, lpPercent);
      const actual = rollingCoverage(
        day.original,
        day.snapshot,
        { daily: savedMoves(example), turnover: savedTurnover(example), days },
        { feeBps, lpPercent }
      );
      ok(actual && expected.length > 0);
      equal(actual.days, days);
      close(actual.share, share, "time-weighted liquidity share");
      equal(actual.total, expected.length);
      equal(actual.rows.length, expected.length);
      const byDate = new Map(actual.rows.map((row) => [row.day, row]));
      for (const row of expected) {
        const got = byDate.get(row.day);
        ok(got, `Missing window ending ${row.day}`);
        close(got.fees, row.fees, `Fees for ${row.day}`);
        close(got.edge, row.edge, `LP versus holding for ${row.day}`);
        close(got.pnl, row.pnl, `Net P&L for ${row.day}`);
        close(got.active, row.active, `Time in range for ${row.day}`);
        equal(Math.sign(got.edge), Math.sign(row.edge));
      }
      equal(actual.covered, expected.filter((r) => r.edge >= 0).length);
      equal(
        actual.halfCovered,
        expected.filter((r) => r.edge >= r.fees / 2).length
      );
      if (share > 0.05) {
        const limited = expected.map(
          (row) => row.edge - row.fees + (row.fees * 0.05) / share
        );
        ok(actual.limited);
        equal(actual.limited.covered, limited.filter((x) => x >= 0).length);
        close(
          actual.limited.median,
          median(limited),
          "sensitivity at 5% active share"
        );
      }
      const edges = expected.map((row) => row.edge);
      close(
        actual.medianFees,
        median(expected.map((row) => row.fees)),
        "median fees"
      );
      close(
        actual.medianPnl,
        median(expected.map((row) => row.pnl)),
        "median P&L"
      );
      close(actual.medianEdge, median(edges), "median edge");
      close(actual.worstEdge, Math.min(...edges), "worst edge");
      if (days === 1) {
        const r = day.original;
        const hurdle = (r.costUsd ?? 0) - r.impermanentLoss;
        ok(actual.hurdle !== undefined);
        close(actual.hurdle, hurdle, "replay fee hurdle");
        equal(
          actual.atOrBelow,
          expected.filter((row) => row.fees - row.edge <= hurdle).length
        );
      } else {
        equal(actual.hurdle, undefined);
        equal(actual.atOrBelow, undefined);
      }
    });
  }
}
