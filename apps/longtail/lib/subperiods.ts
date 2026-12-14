import {
  intervalMs,
  type SimulationResult,
  supportsRanges,
  validRange,
} from "@fabriq/longtail-contracts";
import {
  type ReplayData,
  type ReplaySnapshot,
  replay,
  restoreReplay,
} from "@fabriq/longtail-contracts/replay";

// Carried/estimated minute counts and requested account reads are known only
// for the original run. Do not distribute them across the four windows.
export type Subperiod = Omit<SimulationResult, "helius" | "coverage"> & {
  coverage: Pick<
    SimulationResult["coverage"],
    "hourlyFeeMinutes" | "missingFeesUsd" | "tvlFeeShare"
  >;
};

function compatible(snapshot: ReplaySnapshot, result: SimulationResult) {
  const { market, start, end } = snapshot;
  if (
    result.start !== start ||
    result.end !== end ||
    end - start !== result.minutes * intervalMs["1m"] ||
    !(result.minutes >= 4 && result.entryQuoteUsd > 0)
  ) {
    return false;
  }
  if (!supportsRanges(market)) {
    return result.model === "full" && !result.range && !result.effectiveRange;
  }
  if (!(result.range && result.effectiveRange && validRange(result.range))) {
    return false;
  }
  if (market.dex === "meteora_dlmm") {
    return result.model === "bins" && Boolean(market.binStep);
  }
  return result.model === "concentrated";
}

function sliceReplay(
  { history, helius }: ReplayData,
  from: number,
  until: number
): ReplayData {
  const points = history.points.slice(from, until + 1);
  const samples = helius.samples.filter(
    ({ slot }) => slot >= from && slot <= until
  );
  // Keep original slot indices. A preceding depth can price the first fee,
  // but must never replace this period's entry price or bin inventory.
  if (samples[0]?.slot !== from) {
    const prior = helius.samples.findLast(({ slot }) => slot < from);
    if (prior) {
      samples.unshift(prior);
    }
  }
  return {
    history: {
      ...history,
      start: points[0].time,
      end: points[until - from].time,
      points,
      hourlyFeeMinutes: Math.max(
        0,
        Math.min(history.hourlyFeeMinutes, until) - from
      ),
    },
    helius: { ...helius, samples },
  };
}

function summarize({
  coverage,
  helius: _helius,
  ...result
}: SimulationResult): Subperiod {
  const { hourlyFeeMinutes, tvlFeeShare, missingFeesUsd } = coverage;
  return {
    ...result,
    coverage: { hourlyFeeMinutes, tvlFeeShare, missingFeesUsd },
  };
}

/** Four independent LPs, each with fresh capital and its own round trip.
 * Ignore up to three trailing minutes to keep all holding periods equal. */
export function subperiods(
  snapshot: ReplaySnapshot | undefined,
  result: SimulationResult
): Subperiod[] {
  if (!(snapshot && compatible(snapshot, result))) {
    return [];
  }
  try {
    const { market, data } = restoreReplay(snapshot);
    if (data.history.points[0].quoteUsd !== result.entryQuoteUsd) {
      return [];
    }
    data.helius.samples = [...data.helius.samples].sort(
      (a, b) => a.slot - b.slot
    );
    const minutes = Math.floor(result.minutes / 4);
    return Array.from({ length: 4 }, (_, index) => {
      const period = sliceReplay(data, index * minutes, (index + 1) * minutes);
      // The replay engine converts USD bounds into pool units at entry.
      // Scale the original bounds at this entry, preserving the tick/bin IDs.
      const factor = period.history.points[0].quoteUsd / result.entryQuoteUsd;
      const range = result.range
        ? { low: result.range.low * factor, high: result.range.high * factor }
        : null;
      const row = replay(
        {
          pool: result.pool,
          capital: result.capital,
          costUsd: result.costUsd,
          minutes,
          range,
        },
        market,
        period
      );
      return summarize(row);
    });
  } catch {
    // Keep a partial or malformed capture from showing a biased subset.
    return [];
  }
}
