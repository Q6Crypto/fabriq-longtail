import { equal, ok } from "node:assert/strict";
import { describe, test } from "node:test";

function close(value: number, expected: number, precision: number) {
  ok(
    Math.abs(value - expected) < 0.5 * 10 ** -precision,
    `${value} should round to ${expected}`
  );
}

import { intervalMs, replayDelayMs } from "@fabriq/longtail-contracts";
import { entryCsv, sampleCsv } from "./entry-study";
import type { LiveRefitData } from "./live-refit-data";
import { poolStudy, studyWindow } from "./pool-study";
import { refits } from "./refit-captures";
import { refitSamples } from "./refit-samples";
import { splitLookback } from "./simulation";

const data: LiveRefitData = {
  days: [...refits.pump],
  book: refitSamples.pump,
  lpPercent: 87,
  feeBps: 16,
  quoteSource: "CoinGecko",
  carriedMinutes: 0,
  estimatedPriceMinutes: 0,
  audit: {
    market: {
      dex: "orca_whirlpool",
      binStep: 16,
      baseDecimals: 6,
      quoteDecimals: 9,
      inverted: true,
    },
    rows: [],
  },
};
const fields = {
  low: "",
  high: "",
  capital: "1000",
  lookback: splitLookback(60),
};
const balanced = { profile: "Balanced" } as const;
function calculate(terms = fields, source = data) {
  const result = poolStudy(source, balanced, terms);
  ok(result);
  return result;
}
describe("Pool daily studies", () => {
  test("end at the last complete UTC midnight before both the close and settlement", () => {
    const t = Date.UTC(2026, 11, 14);
    equal(studyWindow(t + replayDelayMs - 1), t - intervalMs["1d"]);
    equal(studyWindow(t + replayDelayMs), t);
    equal(studyWindow(t + intervalMs["1h"], t - 1), t - intervalMs["1d"]);
    equal(studyWindow(t + intervalMs["1h"], t + intervalMs["1d"]), t);
  });
  test("uses principal and LP fees for every entry and the fee stress test", () => {
    const s = calculate();
    close(s.selected.totalEdge, 50.35, 2);
    close(s.stress.low, 37.96, 2);
    close(s.stress.high, 62.73, 2);
    for (const row of s.selected.rows) {
      const exit = row.principal * s.settings.capital + row.fees;
      close(row.pnl, exit - s.settings.capital, 8);
      close(row.edge, exit - row.hold * s.settings.capital, 8);
    }
    equal(s.baseline, data.book.samples[0][3]);
    equal(s.slot, data.book.samples[0][1]);
    const [header, ...lines] = entryCsv(s).split("\r\n");
    const columns = header.split(",");
    ok(!columns.includes("round_trip_usd"));
    ok(!columns.includes("fixed_usd"));
    equal(lines.length, 30);
    for (const [i, line] of lines.entries()) {
      const cells = line.split(",");
      equal(cells.length, columns.length);
      equal(
        Number(cells[columns.indexOf("fees_usd_est")]),
        s.selected.rows[i].fees
      );
    }
    equal(sampleCsv(s).split("\r\n").length, 125);
  });
  test("validates the deposit and adjusts the LP share independently of chart bounds", () => {
    const original = calculate();
    const half = calculate({ ...fields, capital: "500", low: "2", high: "1" });
    ok(half.selected.rows[0].share < original.selected.rows[0].share);
    equal(poolStudy(data, balanced, { ...fields, capital: "" }), undefined);
    equal(
      poolStudy(data, balanced, { ...fields, capital: "0.001" }),
      undefined
    );
  });
  test("marks missing retention as an assumption and allows zero LP income", () => {
    const unknown = { ...data, lpPercent: undefined };
    equal(calculate(fields, unknown).defaultPercent, undefined);
    equal(calculate(fields, unknown).settings.lpPercent, 0);
    const none = poolStudy(unknown, { ...balanced, retention: 0 }, fields);
    ok(none?.selected.rows.every((r) => r.fees === 0));
  });
});
