import { deepStrictEqual, equal, ok, throws } from "node:assert/strict";
import { test } from "node:test";
import { breakEvenCompetition, type RefitRow, refitReport } from "./refit-math";

const settings = {
  capital: 1000,
  costUsd: 2,
  competitor: 18_000,
  feeBps: 20,
  lpPercent: 80,
};
function position(date: number, fields: Partial<RefitRow> = {}): RefitRow {
  return {
    day: Date.UTC(2026, 10, date),
    hold: 0.998,
    principal: 0.99,
    depth: 2,
    eligibleVolume: 62_500,
    low: 0.96,
    high: 1.04,
    active: 0.25,
    hours: 24,
    ...fields,
  };
}

test("fees use only eligible volume, carry the LP cut and cover the loss plus costs once", () => {
  const r = refitReport([position(1)], settings);
  const [row] = r.rows;
  // $100 eligible LP fees, $8 IL and $2 costs on a $1,000 position.
  equal(row.share, 0.1);
  equal(row.fees, 10);
  equal(row.pnl, -2);
  equal(row.edge, 0);
  equal(row.requiredShare, 0.1);
  equal(row.maxCompetitor, 18_000);
  equal(r.overCapacity, 1);
  equal(r.impossible, 0);
  equal(r.profitable, 0);
  equal(r.ties, 1);
  equal(r.wins, 0);
});

test("larger deposits dilute their per-dollar fees and competition changes the sign", () => {
  const rows = [position(1)];
  const run = (competitor: number, capital = 1000) =>
    refitReport(rows, { ...settings, competitor, capital });
  const more = run(38_000);
  equal(more.rows[0].fees, 5);
  equal(more.medianEdge, -5);
  equal(more.overCapacity, 0);
  equal(more.rows[0].maxCompetitor, 18_000);
  const less = run(8000);
  equal(less.wins, 1);
  equal(less.rows[0].fees, 20);
  equal(less.rows[0].maxCompetitor, 18_000);
  const bigger = run(8000, 2000);
  ok(
    bigger.medianFees > less.medianFees &&
      bigger.medianFees < 2 * less.medianFees
  );
  equal(bigger.rows[0].requiredShare, 0.18);
});

test("competition at zero distinguishes all fees needed from an impossible match", () => {
  const r = refitReport(
    [
      position(1, { eligibleVolume: 6250 }),
      position(2, { eligibleVolume: 6249 }),
    ],
    { ...settings, competitor: 0 }
  );
  equal(r.rows[0].share, 1);
  equal(r.rows[0].requiredShare, 1);
  equal(r.rows[0].maxCompetitor, 0);
  equal(r.rows[1].requiredShare, null);
  equal(r.rows[1].maxCompetitor, null);
  equal(r.impossible, 1);
  // The second day misses holding, but both are ties within one basis point.
  equal(r.ties, 2);
});

test("decimal balances cannot push a true all-fee match above 100%", () => {
  const r = refitReport(
    [position(1, { hold: 1.012, principal: 1.003, eligibleVolume: 6250 })],
    { ...settings, costUsd: 1, competitor: 0 }
  );
  equal(r.rows[0].requiredShare, 1);
  equal(r.rows[0].maxCompetitor, 0);
  equal(r.rows[0].edge, 0);
  equal(r.impossible, 0);
});

test("zero fees can leave an unlimited ceiling or make the hurdle impossible", () => {
  const inactive = position(1, { active: 0, eligibleVolume: 0, hours: 0 });
  for (const [row, options] of [
    [inactive, settings],
    [position(1), { ...settings, lpPercent: 0 }],
    [position(1), { ...settings, feeBps: 0 }],
  ] as const) {
    const r = refitReport([row], options);
    equal(r.impossible, 1);
    equal(r.medianFees, 0);
    equal(r.medianEdge, -10);
    const match = refitReport([{ ...row, hold: row.principal }], {
      ...options,
      costUsd: 0,
    });
    equal(match.impossible, 0);
    equal(match.rows[0].requiredShare, 0);
    equal(match.rows[0].maxCompetitor, null);
    equal(match.rows[0].edge, 0);
  }
});

test("wins require more than one basis point and can differ from profitable days", () => {
  const rows = [
    position(1, { hold: 0.9979 }),
    position(2, { hold: 0.9981 }),
    position(3, { hold: 0.9978 }),
    position(4, { hold: 1.1, principal: 1.04 }),
  ];
  const r = refitReport(rows, settings);
  equal(r.ties, 2);
  equal(r.wins, 1);
  equal(r.profitable, 1);
  ok(r.rows[2].pnl < 0 && r.rows[2].edge > 0);
  ok(r.rows[3].pnl > 0 && r.rows[3].edge < 0);
});

test("each metric has its own median and preserves the original daily order", () => {
  const rows = [
    position(1, { eligibleVolume: 125_000, active: 0.25 }),
    position(2, { eligibleVolume: 0, active: 0, principal: 1.02, hold: 1.03 }),
    position(3, { eligibleVolume: 31_250, active: 0.75, hold: 0.991 }),
    position(4, { active: 1 }),
  ];
  const original = structuredClone(rows);
  const even = refitReport(rows, settings);
  deepStrictEqual(
    even.rows.map((r) => r.edge),
    [10, -12, 2, 0]
  );
  equal(even.medianEdge, 1);
  equal(even.totalEdge, 0);
  equal(even.meanEdge, 0);
  ok(Math.abs(even.totalPnl - even.totalHold) < 1e-10);
  equal(even.medianPnl, 3);
  equal(even.medianFees, 7.5);
  equal(even.medianActive, 0.5);
  const odd = refitReport(rows.slice(0, 3), settings);
  equal(odd.medianActive, 0.25);
  equal(odd.medianEdge, 2);
  equal(odd.medianPnl, 8);
  equal(odd.medianFees, 5);
  deepStrictEqual(rows, original);
});

test("wins and a positive median can coexist with a negative total including near ties", () => {
  const rows = [
    position(1, { eligibleVolume: 68_750 }),
    position(2, { eligibleVolume: 0 }),
    position(3, { eligibleVolume: 68_750 }),
    position(4, { eligibleVolume: 62_750 }),
    position(5, { eligibleVolume: 68_750 }),
  ];
  const report = refitReport(rows, settings);
  equal(report.wins, 3);
  equal(report.ties, 1);
  equal(report.medianEdge, 1);
  ok(Math.abs(report.totalEdge + 6.96) < 1e-10);
  ok(Math.abs(report.meanEdge + 1.392) < 1e-10);
  ok(Math.abs(report.totalHold + 10) < 1e-10);
  ok(Math.abs(report.totalPnl + 16.96) < 1e-10);
});

test("invalid numbers, duplicated dates and inconsistent activity never become reports", () => {
  throws(() => refitReport([], settings));
  throws(() => refitReport([position(1), position(1)], settings));
  throws(() => refitReport([position(2), position(1)], settings));
  for (const fields of [
    { capital: 0 },
    { costUsd: -1 },
    { costUsd: 1001 },
    { feeBps: 10_000 },
    { competitor: -1 },
    { competitor: Number.NaN },
    { lpPercent: 101 },
    { lpPercent: -1 },
    { lpPercent: Number.POSITIVE_INFINITY },
  ]) {
    throws(() => refitReport([position(1)], { ...settings, ...fields }));
  }
  for (const fields of [
    { day: 1 },
    { hold: Number.NaN },
    { principal: -1 },
    { depth: 0 },
    { depth: Number.MAX_VALUE },
    { high: 0.9 },
    { low: 0 },
    { eligibleVolume: -0.1 },
    { active: 0 },
    { active: 1.01 },
    { hours: 5 },
    { hours: 24.5 },
  ]) {
    throws(() => refitReport([position(1, fields)], settings));
  }
});

test("the break-even depth reprices each entry, independent of win counts", () => {
  const rows = [
    position(1),
    position(2, { depth: 7, eligibleVolume: 24_000 }),
    position(3, { depth: 1, eligibleVolume: 225_000 }),
  ];
  const factor = breakEvenCompetition(rows, settings);
  ok(typeof factor === "number");
  const at = (m: number) =>
    refitReport(rows, { ...settings, competitor: settings.competitor * m })
      .totalEdge;
  ok(Math.abs(at(factor)) < 1e-9);
  ok(at(factor * 0.999) > 0 && at(factor * 1.001) < 0);
  equal(breakEvenCompetition(rows, { ...settings, lpPercent: 0 }), undefined);
  equal(
    breakEvenCompetition([position(1, { principal: 1, hold: 1 })], {
      ...settings,
      costUsd: 0,
    }),
    "unlimited"
  );
  const exact = breakEvenCompetition([position(1)], settings);
  ok(typeof exact === "number" && Math.abs(exact - 1) < 1e-12);
});
