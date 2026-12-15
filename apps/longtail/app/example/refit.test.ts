import { deepStrictEqual, equal, ok, throws } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { intervalMs, type PoolCandles } from "@fabriq/longtail-contracts";
import { entryCsv } from "../../lib/entry-study";
import { SOL_MARKET } from "../../lib/paired-history";
import { profiles } from "../../lib/range-recommendations";
import { refits } from "../../lib/refit-captures";
import { fitHistory, refitRows } from "../../lib/refit-history";
import { checkExample, type Example, examples } from "./day";
import { dailyEntries } from "./refit";
import {
  freshScenario,
  launchScenario,
  restoredScenario,
  scenarioSearch,
} from "./scenario";

const hour = intervalMs["1h"];
const entry = Date.UTC(2026, 11, 1);
const pool = { address: examples.pump.pool, base: examples.pump.base };
function page(
  source: { address: string; base: string },
  close: number
): PoolCandles {
  return {
    pool: source.address,
    base: source.base,
    interval: "1h",
    source: "CoinGecko",
    fetchedAt: entry,
    bars: Array.from({ length: 744 }, (_, i) => ({
      time: entry + (i - 744) * hour,
      high: close * 1.02,
      low: close * 0.98,
      open: close,
      close,
      volume: 1000,
    })),
  };
}
function mock() {
  return {
    pool,
    entry,
    market: {
      dex: "orca_whirlpool",
      binStep: 16,
      baseDecimals: 6,
      quoteDecimals: 9,
      inverted: true,
    },
    assetPages: [page(pool, 0.0024)],
    solPages: [page(SOL_MARKET, 60)],
  };
}
test("a price shock changes eligible fees immediately and the next day's fit, never today's bounds", () => {
  const params = mock();
  const before = refitRows(fitHistory(params), "Balanced");
  for (const bar of params.assetPages[0].bars.slice(24, 48)) {
    bar.high *= 2;
  }
  const after = refitRows(fitHistory(params), "Balanced");
  equal(after.length, 30);
  equal(after[0].low, before[0].low);
  equal(after[0].high, before[0].high);
  equal(after[0].depth, before[0].depth);
  ok(after[0].eligibleVolume < before[0].eligibleVolume);
  ok(after[1].high > before[1].high);
  deepStrictEqual(after.slice(2), before.slice(2));
});
test("both tokens reprice at exit and the next quote cannot affect hourly fee overlap", () => {
  const params = mock();
  const prior = refitRows(fitHistory(params), "Balanced")[0];
  const last = params.solPages[0].bars[47];
  last.high = 120;
  last.close = 120;
  const after = refitRows(fitHistory(params), "Balanced")[0];
  equal(prior.eligibleVolume, after.eligibleVolume);
  ok(after.hold > 1 && after.hold < 2);
  ok(after.principal < after.hold);
});
const untraded = /traded/;
const repeated = /repeated/;
const incomplete = /31 complete/;
const wrongSource = /source/;

test("an empty hour earns no fees and missing, conflicting or stale observations fail closed", () => {
  const params = mock();
  const bars = params.assetPages[0].bars;
  bars[25].volume = 0;
  const [first] = refitRows(fitHistory(params), "Balanced");
  equal(first.hours, 23);
  equal(first.eligibleVolume, 23_000);
  bars[47].volume = 0;
  throws(() => fitHistory(params), untraded);
  bars[47].volume = 100;
  bars[2].time = bars[1].time;
  throws(() => fitHistory(params), repeated);
  bars.splice(2, 1);
  throws(() => fitHistory(params), incomplete);
  params.assetPages[0].fetchedAt = entry - hour;
  throws(() => fitHistory(params), wrongSource);
});
test("captured hourly factors span 30 nonoverlapping days and every profile", () => {
  for (const name of ["pump", "xsol"] as const) {
    for (const profile of profiles) {
      const rows = refitRows(refits[name], profile);
      equal(rows.length, 30);
      for (const [i, row] of rows.entries()) {
        equal(row.day, rows[0].day + i * intervalMs["1d"]);
        ok(row.principal <= row.hold + 1e-10);
        ok(row.low < 1 && row.high > 1);
      }
    }
  }
});
async function studyFor(name: Example) {
  const day = await checkExample(
    JSON.parse(
      readFileSync(
        new URL(`../../public/${name}-day.json`, import.meta.url),
        "utf8"
      )
    ),
    name
  );
  const study = dailyEntries(day, day.original, {
    ...freshScenario(name),
    fixedDepth: true,
  });
  ok(study);
  return study;
}
test("the PUMP hourly benchmark breaks even just below the opening liquidity", async () => {
  const s = await studyFor("pump");
  equal(s.losses, 11);
  ok(typeof s.limit === "number" && Math.abs(s.limit - 0.983_024_529_5) < 1e-8);
  equal(s.calibration.replayShare.toFixed(6), "0.004630");
  equal(s.calibration.sampleShare?.toFixed(6), "0.005149");
  equal(s.calibration.hourlyFees.toFixed(2), "7.09");
  equal(s.calibration.fiveMinute?.toFixed(2), "8.10");
  equal(s.calibration.minute.toFixed(2), "8.18");
  equal(s.selected.totalEdge.toFixed(2), "-3.37");
  equal(s.selected.totalPnl.toFixed(2), "-332.42");
  equal(s.selected.totalHold.toFixed(2), "-329.05");
  equal(s.selected.meanEdge.toFixed(2), "-0.11");
  equal(s.cases[0].totalEdge.toFixed(2), "190.98");
  equal(s.cases[2].totalEdge.toFixed(2), "-100.97");
  equal(s.selected.profitable, 13);
  deepStrictEqual(
    s.cases
      .slice(0, 3)
      .map((c) => [c.wins, c.medianEdge.toFixed(2), c.medianPnl.toFixed(2)]),
    [
      [25, "6.83", "-2.55"],
      [21, "2.89", "-7.64"],
      [16, "0.84", "-9.41"],
    ]
  );
  const best = s.selected.rows.reduce((a, b) => (a.edge > b.edge ? a : b));
  equal(best.day, Date.UTC(2026, 11, 4));
  equal(best.edge.toFixed(2), "12.79");
  equal(best.pnl.toFixed(2), "-144.74");
});
test("thin-pool evidence preserves fee shortfalls and distinguishes absolute losses", async () => {
  const s = await studyFor("xsol");
  equal(s.selected.overCapacity, 28);
  equal(s.selected.totalEdge.toFixed(2), "-258.72");
  equal(s.selected.meanEdge.toFixed(2), "-8.62");
  equal((s.selected.maxShare * 100).toFixed(2), "47.75");
  equal(s.selected.impossible, 6);
  equal(s.selected.wins, 18);
  equal(s.selected.medianPnl.toFixed(2), "-2.65");
  equal(s.cases[2].wins, 14);
  const [header, ...lines] = entryCsv(s).split("\r\n");
  ok(!header.includes("swap"));
  equal(lines.length, 30);
  let pnl = 0;
  let holding = 0;
  for (const line of lines) {
    const cells = line.split(",");
    equal(cells.length, header.split(",").length);
    const v = (key: string) => Number(cells[header.split(",").indexOf(key)]);
    equal(v("round_trip_usd"), 0.05);
    equal(v("fixed_usd"), 0.05);
    const share =
      v("position_liquidity") /
      (v("position_liquidity") +
        v("reference_liquidity") * v("depth_multiplier"));
    const fees =
      (v("eligible_volume_usd_est") *
        v("fee_bps") *
        v("lp_retention_pct") *
        share) /
      1e6;
    const exit = v("lp_principal_usd") + fees - v("round_trip_usd");
    pnl += exit - v("usd");
    holding += v("hold_exit_usd") - v("usd");
    ok(Math.abs(exit - v("usd") - v("net_pnl_usd")) < 1e-8);
    ok(Math.abs(exit - v("hold_exit_usd") - v("vs_holding_usd")) < 1e-8);
  }
  ok(Math.abs(s.selected.totalPnl - pnl) < 1e-8);
  ok(Math.abs(s.selected.totalHold - holding) < 1e-8);
  ok(Math.abs(s.selected.totalEdge - (pnl - holding)) < 1e-8);
});
test("xSOL opens at $50 and the original $1,000 stress link remains reproducible", async () => {
  const day = await checkExample(
    JSON.parse(
      readFileSync(
        new URL("../../public/xsol-day.json", import.meta.url),
        "utf8"
      )
    ),
    "xsol"
  );
  const fresh = launchScenario(day);
  equal(fresh.settings.capital, "50");
  equal(fresh.settings.overhead, "0.05");
  deepStrictEqual(restoredScenario(day, "?pool=xsol&size=priced"), fresh);
  const link = scenarioSearch("xsol", fresh);
  deepStrictEqual(restoredScenario(day, link).settings, fresh.settings);
  equal(restoredScenario(day, "?pool=xsol").settings.capital, "1000");
  equal(
    restoredScenario(day, "?pool=xsol&capital=45&size=priced").settings.capital,
    "45"
  );
});
