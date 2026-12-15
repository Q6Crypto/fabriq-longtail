import { feeTest } from "../../lib/entry-study";
import type { Day } from "../example/day";
import { type DailyEntries, dailyEntries } from "../example/refit";
import { freshScenario } from "../example/scenario";

export const minShare = 50;
export const maxShare = 100;

export function guideStudy(day: Day) {
  if (day.example !== "pump") {
    return;
  }
  return dailyEntries(day, day.original, freshScenario("pump"));
}

// With volume, liquidity and ranges fixed, income scales linearly with
// the percentage of pool fees distributed to liquidity providers.
export function compareFees(study: DailyEntries, percent: number) {
  const { selected, settings } = study;
  const baseline = selected.rows.reduce((sum, row) => sum + row.fees, 0);
  const fees = (baseline * percent) / settings.lpPercent;
  const change = fees - baseline;
  const edge = selected.totalEdge + change;
  return {
    percent,
    fees,
    pnl: selected.totalPnl + change,
    edge,
    breakEven: settings.lpPercent * (1 - selected.totalEdge / baseline),
    ...feeTest(
      edge,
      selected.rows.length * settings.capital,
      edge - fees * 0.05,
      edge + fees * 0.05
    ),
    link: `/example?share=${percent}#daily`,
  };
}
