import {
  chartIntervals,
  intervalMs,
  type Pool,
  type PoolCandles,
  type SimulationResult,
} from "@fabriq/longtail-contracts";
import {
  type ReplaySnapshot,
  restoreReplay,
} from "@fabriq/longtail-contracts/replay";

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

// Mark both sets of actual exit balances at the same independent USD
// close. No inventory reshuffle or second round of trading fees.
export function alternateMark(
  r: Pick<
    SimulationResult,
    "pnl" | "finalValue" | "holdValue" | "entry" | "exit" | "exitPrice"
  >,
  reference?: Reference
) {
  if (
    reference?.status !== "Traded" ||
    !(Number.isFinite(reference.close) && reference.close > 0)
  ) {
    return;
  }
  const priceChange = reference.close - r.exitPrice;
  const gap = r.finalValue - r.holdValue;
  const versusHolding = gap + (r.exit.base - r.entry.base) * priceChange;
  return {
    net: r.pnl + r.exit.base * priceChange,
    versusHolding,
    flips: gap * versusHolding < 0,
  };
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

// The candles route returns at most 400 bars. Snap inwards so neither an
// entry nor an exit inside a candle contributes pre/post-position volume.
export function diagnosticWindow(start: number, end: number) {
  const interval =
    chartIntervals.find((key) => end - start <= 400 * intervalMs[key]) ?? "1d";
  const width = intervalMs[interval];
  const first = Math.ceil(start / width) * width;
  const until = Math.floor(end / width) * width;
  return { interval, width, first, until, expected: (until - first) / width };
}
type Window = ReturnType<typeof diagnosticWindow>;
type Market = Pick<Pool, "address" | "base" | "dex" | "feeBps">;
type SnapshotPoint = ReturnType<
  typeof restoreReplay
>["data"]["history"]["points"][number];
type Gap = {
  at: number;
  observed: number;
  close: number;
  delta: number;
  percent: number;
};

function compareCloses(
  page: PoolCandles,
  bounds: Window,
  points: SnapshotPoint[]
) {
  const { first, until, width } = bounds;
  const candles = new Map(page.bars.map((bar) => [bar.time, bar]));
  let covered = 0;
  let traded = 0;
  let flagged = 0;
  let volume = 0;
  let largest: Gap | undefined;
  for (let at = first + width; at <= until; at += width) {
    const bar = candles.get(at - width);
    if (
      !(bar && Number.isFinite(bar.volume)) ||
      bar.volume < 0 ||
      !Number.isFinite(bar.close) ||
      bar.close <= 0
    ) {
      continue;
    }
    covered += 1;
    volume += bar.volume;
    if (bar.volume === 0) {
      continue;
    }
    // Fabriq's raw USD minute mark, before any Helius entry/exit override.
    const point = points[(at - points[0].time) / minute];
    const observed = point.price * point.quoteUsd;
    const diff = checkPrice(observed, {
      status: "Traded",
      source: page.source,
      close: bar.close,
    });
    if (!diff) {
      continue;
    }
    traded += 1;
    flagged += Number(diff.flagged);
    if (!largest || Math.abs(diff.delta) > Math.abs(largest.delta)) {
      largest = {
        at,
        close: bar.close,
        observed,
        delta: diff.delta,
        percent: diff.percent,
      };
    }
  }
  return { covered, traded, volume, flagged, largest };
}

// Discovery supplies the current quoted rate, not its historical schedule.
// Only apply the flat-rate scenario to supported venues. Don't equate an
// effective dynamic fee (e.g. a DLMM's variable fee) with a fixed base fee.
const rateScenarioVenues = new Set([
  "raydium_amm_v4",
  "raydium_cpmm",
  "raydium_clmm",
  "orca_whirlpool",
  "pancakeswap_clmm",
  "byreal_clmm",
]);

function feeScenario(
  { dex, feeBps }: Market,
  bounds: Window,
  checks: ReturnType<typeof compareCloses>,
  points: SnapshotPoint[]
) {
  if (checks.covered !== bounds.expected || !checks.traded) {
    return "Incomplete volume or no traded candles";
  }
  if (
    !(feeBps && feeBps > 0 && feeBps < 10_000 && rateScenarioVenues.has(dex))
  ) {
    return "Variable or unverified fee schedule";
  }
  let lpFees = 0;
  for (const mark of points) {
    // Each fee observation belongs to the minute ending at its timestamp.
    if (mark.time > bounds.first && mark.time <= bounds.until) {
      lpFees += mark.fees;
    }
  }
  const gross = (checks.volume * feeBps) / 10_000;
  if (!(Number.isFinite(gross) && Number.isFinite(lpFees) && lpFees >= 0)) {
    return "Invalid volume or indexed fees";
  }
  return { gross, lpFees, feeBps };
}

export function checkWindow(
  page: PoolCandles | null,
  snapshot: ReplaySnapshot | undefined,
  market: Market,
  { start, end }: Pick<SimulationResult, "start" | "end">
) {
  const bounds = diagnosticWindow(start, end);
  if (
    !(page && snapshot) ||
    snapshot.market.dex !== market.dex ||
    snapshot.start !== start ||
    snapshot.end !== end ||
    page.pool !== market.address ||
    page.base !== market.base ||
    page.interval !== bounds.interval ||
    !(page.fetchedAt >= bounds.until)
  ) {
    return null;
  }
  try {
    const { points } = restoreReplay(snapshot).data.history;
    const checks = compareCloses(page, bounds, points);
    return {
      ...bounds,
      ...checks,
      source: page.source,
      fees: feeScenario(market, bounds, checks, points),
      hourly: (snapshot.hourlyFeeMinutes ?? 0) > 0,
      estimated:
        (snapshot.carriedMinutes ?? 0) > 0 ||
        snapshot.estimatedPriceMinutes > 0,
    };
  } catch {
    return null;
  }
}

export type WindowCheck = ReturnType<typeof checkWindow>;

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
