import {
  intervalMs,
  type PoolCandles,
  type SimulationResult,
} from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";

type Source = PoolCandles["source"];
type Endpoint = { pool: string; base: string; at: number };
export type Reference =
  | { status: "Traded"; source: Source; close: number }
  | {
      status: "No trade" | "Missing" | "Stale" | "Unavailable";
      source?: Source;
    };

const minute = intervalMs["1m"];
// A replay endpoint is an exclusive boundary. Never substitute a prior
// trade or a zero-volume carry for a print in that precise minute.
export function endpointClose(
  page: PoolCandles | null,
  { pool, base, at }: Endpoint
): Reference {
  if (
    !page ||
    page.pool !== pool ||
    page.base !== base ||
    page.interval !== "1m" ||
    at % minute !== 0
  ) {
    return { status: "Unavailable" };
  }
  const { source, bars } = page;
  if (!(page.fetchedAt >= at)) {
    return { source, status: "Stale" };
  }
  const bar = bars.find((candle) => candle.time === at - minute);
  if (!bar) {
    return {
      source,
      status: bars.some((candle) => candle.time < at - minute)
        ? "Stale"
        : "Missing",
    };
  }
  if (
    !Number.isFinite(bar.close) ||
    bar.close <= 0 ||
    !Number.isFinite(bar.volume) ||
    bar.volume < 0
  ) {
    return { source, status: "Missing" };
  }
  if (bar.volume === 0) {
    return { source, status: "No trade" };
  }
  return { source, status: "Traded", close: bar.close };
}

export function checkPrice(replay: number, reference?: Reference) {
  if (
    reference?.status !== "Traded" ||
    !Number.isFinite(replay) ||
    replay <= 0
  ) {
    return;
  }
  const delta = replay - reference.close;
  const percent = (delta / reference.close) * 100;
  // Compare price levels directly so exactly ±1% lies inside tolerance.
  const flagged =
    replay > reference.close * 1.01 || replay < reference.close * 0.99;
  return { delta, percent, flagged };
}

function isSlot(n?: number): n is number {
  return n !== undefined && Number.isSafeInteger(n) && n > 0;
}

export function sampleLedger(
  snapshot: ReplaySnapshot | undefined,
  { start, end }: Pick<SimulationResult, "start" | "end">
) {
  if (!snapshot || snapshot.start !== start || snapshot.end !== end) {
    return [];
  }
  const rows = snapshot.samples.flatMap(
    ({ slot, chainSlot, updatedSlot, price }) => {
      const time = start + slot * minute;
      if (
        !(isSlot(chainSlot) && Number.isSafeInteger(slot)) ||
        time < start ||
        time > end
      ) {
        return [];
      }
      return [
        {
          time,
          chainSlot,
          price,
          updatedSlot:
            isSlot(updatedSlot) && updatedSlot <= chainSlot
              ? updatedSlot
              : undefined,
        },
      ];
    }
  );
  return rows.filter(
    (_, index) =>
      index === 0 ||
      index === Math.floor(rows.length / 2) ||
      index === rows.length - 1
  );
}
