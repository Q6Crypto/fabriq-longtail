import { deepStrictEqual, equal, ok, throws } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { entryCsv, sampleCsv } from "../../lib/entry-study";
import { refits } from "../../lib/refit-captures";
import { depthSchedule, sampledRows } from "../../lib/refit-depth";
import { refitRows } from "../../lib/refit-history";
import { breakEvenCompetition, refitReport } from "../../lib/refit-math";
import { refitSamples } from "../../lib/refit-samples";
import { checkExample, type Example, recalculate } from "./day";
import { dailyEntries } from "./refit";
import { restoredScenario, scenarioSearch } from "./scenario";

async function run(name: Example, params = "") {
  const day = await checkExample(
    JSON.parse(
      readFileSync(
        new URL(`../../public/${name}-day.json`, import.meta.url),
        "utf8"
      )
    ),
    name
  );
  const scenario = restoredScenario(day, params);
  const result = recalculate(day, scenario.settings)[scenario.profile];
  const report = dailyEntries(day, result, scenario);
  ok(report);
  return { day, scenario, report };
}

test("no future depth or closing sample funds an earlier hour", () => {
  for (const history of Object.values(refitSamples)) {
    const { samples } = history;
    const { intervals, longest } = depthSchedule(samples);
    equal(longest, 439);
    const used = new Set<number>();
    for (const [day, groups] of intervals.entries()) {
      let hour = 0;
      for (const group of groups) {
        equal(hour, group.from);
        used.add(group.index);
        for (let count = 0; count < group.hours; count++) {
          const now = day * 1440 + hour * 60;
          hour += 1;
          ok(samples[group.index][0] <= now);
          ok(samples[group.index + 1][0] > now);
        }
      }
      equal(hour, 24);
    }
    equal(used.size, 99);
    equal(used.has(99), false);
  }
});

test("no silent fallback for mismatched pools, timing, missing, zero or stale liquidity", () => {
  const b = refitSamples.pump;
  const [head, ...rest] = b.samples;
  const rows = refitRows(refits.pump, "Balanced");
  throws(() => sampledRows(rows, b, "other", "Balanced"));
  throws(() =>
    sampledRows(rows, { ...b, start: b.start - 1 }, b.pool, "Balanced")
  );
  throws(() => depthSchedule(rest));
  throws(() => depthSchedule([[0, head[1], head[2], 0], ...rest]));
  throws(() => depthSchedule([[0, head[1], head[1] + 1, 1], ...rest]));
  throws(() =>
    depthSchedule([head, [500, rest[0][1], rest[0][2], 1], ...rest.slice(1)])
  );
  const periods = structuredClone([...b.periods]);
  periods[0] = [[1, 8, 0, 0, 0], ...periods[0].slice(1)];
  throws(() => sampledRows(rows, { ...b, periods }, b.pool, "Balanced"));
});

test("aggregate depth limit reprices individual samples, including changes of capital", async () => {
  const { report } = await run("pump");
  const rows = report.selected.rows;
  for (const capital of [5, 1000, 50_000]) {
    const settings = {
      ...report.settings,
      capital,
      competitor: report.baseline,
    };
    const limit = breakEvenCompetition(rows, settings);
    ok(typeof limit === "number");
    const edge = (multiplier: number) =>
      refitReport(rows, { ...settings, multiplier }).totalEdge;
    ok(Math.abs(edge(limit)) < 1e-8);
    ok(edge(limit * 0.99) > 0 && edge(limit * 1.01) < 0);
  }
  const h = structuredClone(rows);
  h[0].eligibleVolume += 1;
  throws(() =>
    refitReport(h, { ...report.settings, competitor: report.baseline })
  );
});

test("21 wins can be an aggregate near tie when liquidity is sampled on the actual days", async () => {
  const { report: r } = await run("pump");
  equal(r.sampled, true);
  const s = r.selected;
  equal(s.wins, 21);
  equal(s.profitable, 13);
  equal(r.losses, 11);
  equal(s.totalEdge.toFixed(6), "0.845954");
  equal(s.totalPnl.toFixed(2), "-328.20");
  equal(s.medianEdge.toFixed(2), "2.20");
  equal(
    s.rows.reduce((sum, row) => sum + row.fees, 0).toFixed(6),
    "247.708718"
  );
  equal(s.maxShare.toFixed(7), "0.0148033");
  equal(r.alternateEdge.toFixed(2), "-51.37");
  equal(r.cases[2].totalEdge.toFixed(2), "-122.75");
  ok(typeof r.limit === "number" && Math.abs(r.limit - 1.003_440_88) < 1e-8);
  equal(
    (await run("pump", "?bps=18")).report.selected.totalEdge.toFixed(2),
    "-5.15"
  );
  equal(
    (
      await run("pump", "?range=Conservative")
    ).report.selected.totalEdge.toFixed(2),
    "-3.79"
  );
  equal(
    (await run("pump", "?range=Aggressive")).report.selected.totalEdge.toFixed(
      2
    ),
    "-4.43"
  );
});

test("thin-pool historical depth exposes peaks and edited URLs preserve the source", async () => {
  const { report } = await run("xsol");
  equal(report.selected.totalEdge.toFixed(2), "-285.09");
  equal(report.selected.overCapacity, 30);
  equal(report.selected.maxShare.toFixed(6), "0.590795");
  const small = await run("xsol", "?pool=xsol&size=priced");
  equal(small.report.selected.totalEdge.toFixed(2), "-13.32");
  equal(small.report.selected.overCapacity, 0);
  const fixed = await run("xsol", "?pool=xsol&liquidity=fixed&depth=2");
  equal(fixed.report.sampled, false);
  equal(fixed.report.selected.totalEdge.toFixed(2), "-439.28");
  const restored = restoredScenario(
    fixed.day,
    scenarioSearch("xsol", fixed.scenario)
  );
  deepStrictEqual(restored, fixed.scenario);
  equal(fixed.report.alternateEdge, report.cases[2].totalEdge);
});

test("Raydium's fee cut reprices fees once while explicit gross links keep the priced deposit", async () => {
  const priced = "?pool=xsol&size=priced";
  const { report } = await run("xsol", priced);
  const gross = await run("xsol", `${priced}&share=100`);
  equal(report.defaultPercent, 84);
  equal(report.schedule?.venue, "Raydium");
  equal(report.indexedPercent?.toFixed(2), "84.08");
  equal(gross.report.selected.totalEdge.toFixed(2), "-9.36");
  equal(gross.report.settings.capital, 50);
  equal(gross.report.settings.costUsd, report.settings.costUsd);
  equal(gross.report.calibration.minute, report.calibration.minute);
  equal(report.calibration.fiveMinute?.toFixed(3), "0.837");
  for (const [i, row] of gross.report.selected.rows.entries()) {
    const net = report.selected.rows[i];
    ok(Math.abs(net.fees - row.fees * 0.84) < 1e-10);
    ok(Math.abs(net.edge - (row.edge - row.fees * 0.16)) < 1e-10);
  }
  const restored = restoredScenario(
    gross.day,
    scenarioSearch("xsol", gross.scenario)
  );
  equal(restored.retention, 100);
  deepStrictEqual(restored.settings, gross.scenario.settings);
});

function parse(text: string) {
  const [header, ...rows] = text.split("\r\n");
  const names = header.split(",");
  return rows.map((line) =>
    Object.fromEntries(line.split(",").map((v, i) => [names[i], v]))
  );
}
test("CSV depth intervals reproduce all daily fees and the total after changing competition", async () => {
  for (const name of ["pump", "xsol"] as const) {
    const { report } = await run(
      name,
      "?range=Aggressive&share=57&depth=2&capital=324"
    );
    const rows = parse(entryCsv(report));
    const periods = parse(sampleCsv(report));
    equal(periods.length, 124);
    equal(rows.length, 30);
    let total = 0;
    for (const day of rows) {
      const hours = periods.filter((p) => p.entry_utc === day.entry_utc);
      equal(
        hours.reduce((n, p) => n + Number(p.hours), 0),
        24
      );
      let fees = 0;
      for (const p of hours) {
        ok(p.sample_utc <= p.first_hour_utc);
        ok(Number(p.last_write_slot) <= Number(p.chain_slot));
        const share =
          Number(p.position_liquidity) /
          (Number(p.position_liquidity) +
            Number(p.active_liquidity) * Number(p.depth_multiplier));
        const income =
          (share *
            Number(p.eligible_volume_usd_est) *
            Number(p.fee_bps) *
            Number(p.lp_retention_pct)) /
          1e6;
        ok(Math.abs(income - Number(p.fees_usd_est)) < 1e-9);
        fees += income;
      }
      ok(Math.abs(fees - Number(day.fees_usd_est)) < 1e-9);
      total +=
        Number(day.lp_principal_usd) +
        fees -
        Number(day.round_trip_usd) -
        Number(day.hold_exit_usd);
    }
    ok(Math.abs(total - report.selected.totalEdge) < 1e-8);
  }
});
test("the sampled replay swap rate reprices every entry once and reconciles with an edited link", async () => {
  const { report: r } = await run("pump");
  const { estimate, limit } = r.costs;
  ok(estimate);
  equal(estimate.rate, 17.49);
  equal(estimate.totalEdge.toFixed(2), "-3.62");
  equal(limit.toFixed(3), "16.282");
  const edited = await run("pump", "?bps=17.49");
  ok(Math.abs(edited.report.selected.totalEdge - estimate.totalEdge) < 1e-10);
  ok(Math.abs(limit - edited.report.costs.limit) < 1e-10);
  const at = await run("pump", `?bps=${limit}`);
  ok(Math.abs(at.report.selected.totalEdge) < 1e-9);
  const biggerCost = await run("pump", "?fixed=1.05");
  ok(biggerCost.report.costs.estimate);
  ok(
    Math.abs(
      biggerCost.report.costs.estimate.totalEdge - estimate.totalEdge + 30
    ) < 1e-10
  );
  equal((await run("xsol")).report.costs.estimate, undefined);
  const priced = await run("xsol", "?pool=xsol&size=priced");
  equal(
    priced.report.costs.estimate?.totalEdge,
    priced.report.selected.totalEdge
  );
  equal(priced.report.costs.estimate?.rate, 50.59);
});
