import { nearHold } from "../../lib/data";
import { type Day, defaults } from "../example/day";
import { type DailyEntries, dailyEntries } from "../example/refit";
import { freshScenario } from "../example/scenario";

export const baseRate = Number(defaults.swapBps);
export const minRate = 10;
export const maxRate = 24;

export function guideStudy(day: Day) {
  if (day.example !== "pump") {
    return;
  }
  return dailyEntries(day, day.original, freshScenario("pump"));
}

// All positions reset to the same deposit. Changing only swap costs
// shifts every net result by the same USD amount and leaves fees unchanged.
export function compareCosts(study: DailyEntries, bps: number) {
  const { selected, settings, costs, stress } = study;
  const delta = ((bps - costs.current) * settings.capital) / 10_000;
  const change = delta * selected.rows.length;
  const edge = selected.totalEdge - change;
  const tie = nearHold(edge, selected.rows.length * settings.capital);
  return {
    pnl: selected.totalPnl - change,
    edge,
    tie,
    low: stress.low - change,
    high: stress.high - change,
    perEntry: settings.costUsd + delta,
    link: `/example?bps=${bps}#daily`,
  };
}
