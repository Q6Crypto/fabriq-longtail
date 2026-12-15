import type { PoolCandles } from "@fabriq/ranchlab-contracts";
import { stressWindows } from "./range-recommendations";

/** Gross USD fees per basis point of pool volume on a complete UTC day. */
export type DailyTurnover = { day: number; perBps: number };

export function dailyTurnover(
  page: PoolCandles,
  market: { address: string; base: string },
  entry: number
): DailyTurnover[] {
  // Reuse the price window checks so a missing prior close, conflicting
  // duplicate or partial day cannot contribute fees to a price scenario.
  const windows = stressWindows(page, market, entry, 1440);
  if (!windows.length) {
    return [];
  }
  const volumeByDay = new Map(page.bars.map((bar) => [bar.time, bar.volume]));
  const rows: DailyTurnover[] = [];
  for (const { end, change } of windows) {
    const volume = volumeByDay.get(end);
    if (Number.isFinite(change) && volume !== undefined) {
      rows.push({ day: end, perBps: Number((volume / 10_000).toFixed(8)) });
    }
  }
  return rows;
}
