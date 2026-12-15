import {
  intervalMs,
  type PoolCandles,
  type SimulationResult,
} from "@fabriq/longtail-contracts";
import { openPosition, overlap } from "@fabriq/longtail-contracts/position";
import {
  type ReplaySnapshot,
  restoreReplay,
} from "@fabriq/longtail-contracts/replay";
import { type FeeSchedule, feeSchedule } from "./lp-retention";
import {
  alternateMark,
  type Reference,
  type WindowCheck,
} from "./replay-sources";

// Store aggregate fee opportunity by sampled active depth. No pool OHLCV
// array is required to change the capital or retention assumption offline.
export type Opportunity = {
  lpPercent?: number;
  schedule?: FeeSchedule;
  grossBySample: readonly number[];
  volume: number;
  rate: number;
  interval: PoolCandles["interval"];
  source: PoolCandles["source"];
  traded: number;
  total: number;
  omittedMinutes: number;
};

export function sampledLpPercent(snapshot: ReplaySnapshot) {
  const first = snapshot.samples[0]?.protocolFeeRate;
  if (
    snapshot.market.dex !== "orca_whirlpool" ||
    first === undefined ||
    !Number.isInteger(first) ||
    first < 0 ||
    first > 10_000 ||
    !snapshot.samples.every((s) => s.protocolFeeRate === first)
  ) {
    return;
  }
  return (10_000 - first) / 100;
}
function opportunitiesByDepth(
  page: PoolCandles,
  snapshot: ReplaySnapshot,
  r: SimulationResult,
  audit: NonNullable<WindowCheck> & { fees: { feeBps: number } }
) {
  const { samples } = snapshot;
  const { first, until, width } = audit;
  const { points } = restoreReplay(snapshot).data.history;
  const candles = new Map(page.bars.map((bar) => [bar.time, bar]));
  const grossBySample = Array.from(samples, () => 0);
  const { effectiveRange, entryQuoteUsd } = r;
  const bounds = effectiveRange
    ? {
        low: effectiveRange.low / entryQuoteUsd,
        high: effectiveRange.high / entryQuoteUsd,
      }
    : null;
  let cursor = -1;
  for (let at = first; at < until; at += width) {
    const bar = candles.get(at);
    if (!(bar && validBar(bar))) {
      return;
    }
    const offset = (at - r.start) / intervalMs["1m"];
    const quote = points[offset]?.quoteUsd;
    while (cursor + 1 < samples.length && samples[cursor + 1].slot <= offset) {
      cursor += 1;
    }
    const depth = samples[cursor]?.liquidity;
    if (bar.volume === 0 || depth === 0) {
      continue;
    }
    if (!validDepth(depth, quote)) {
      return;
    }
    const active = bounds
      ? overlap(
          bounds,
          bar.low / quote,
          bar.high / quote,
          snapshot.market.inverted
        )
      : 1;
    grossBySample[cursor] +=
      ((bar.volume * audit.fees.feeBps) / 10_000) * active;
  }
  return grossBySample;
}
function validBar(bar: PoolCandles["bars"][number]) {
  return (
    bar.high >= bar.low &&
    bar.low > 0 &&
    Number.isFinite(bar.high) &&
    Number.isFinite(bar.volume) &&
    bar.volume >= 0
  );
}
// Never infer a pool's depth from a future slot, or substitute TVL.
function validDepth(depth: number | null | undefined, quote: number) {
  return (
    typeof depth === "number" &&
    Number.isFinite(depth) &&
    depth > 0 &&
    quote > 0 &&
    Number.isFinite(quote)
  );
}

export function volumeOpportunity(
  page: PoolCandles | null | undefined,
  snapshot: ReplaySnapshot | undefined,
  r: SimulationResult,
  audit: WindowCheck | undefined
): Opportunity | undefined {
  if (
    !(page && snapshot && audit) ||
    typeof audit.fees === "string" ||
    audit.source !== page.source ||
    page.pool !== r.pool ||
    page.interval !== audit.interval ||
    snapshot.start !== r.start ||
    snapshot.end !== r.end ||
    r.model === "bins" ||
    !snapshot.samples.length
  ) {
    return;
  }
  const { first, until } = audit;
  const grossBySample = opportunitiesByDepth(page, snapshot, r, {
    ...audit,
    fees: audit.fees,
  });
  if (!grossBySample) {
    return;
  }
  const schedule = feeSchedule(snapshot.market.dex, snapshot.start);
  return {
    grossBySample,
    schedule,
    lpPercent: sampledLpPercent(snapshot) ?? schedule?.percent,
    volume: audit.volume,
    rate: audit.fees.feeBps,
    interval: page.interval,
    source: page.source,
    traded: audit.traded,
    total: audit.expected,
    omittedMinutes: r.minutes - (until - first) / intervalMs["1m"],
  };
}

export function volumeResult(
  r: SimulationResult,
  snapshot: ReplaySnapshot,
  opportunity: Pick<Opportunity, "grossBySample">,
  scenario: { retention: number; exit?: Reference }
) {
  const { retention, exit } = scenario;
  if (
    !(retention >= 0 && retention <= 1) ||
    snapshot.start !== r.start ||
    snapshot.end !== r.end ||
    r.model === "bins" ||
    snapshot.samples.length !== opportunity.grossBySample.length
  ) {
    return;
  }
  const quote = r.entryQuoteUsd;
  const position = openPosition({
    market: snapshot.market,
    price: r.entryPrice / quote,
    capital: r.capital / quote,
    range: r.range
      ? { low: r.range.low / quote, high: r.range.high / quote }
      : null,
  });
  let grossShare = 0;
  for (const [i, gross] of opportunity.grossBySample.entries()) {
    if (gross === 0) {
      continue;
    }
    const depth = snapshot.samples[i].liquidity;
    if (
      !(
        depth &&
        depth > 0 &&
        Number.isFinite(depth) &&
        Number.isFinite(gross) &&
        gross > 0
      )
    ) {
      return;
    }
    grossShare += (gross * position.depth) / (position.depth + depth);
  }
  const fees = grossShare * retention;
  const mark = alternateMark(r, exit);
  const netBefore = (mark?.net ?? r.pnl) - r.fees;
  const indexed = r.finalValue - r.holdValue;
  const feesOnly = indexed - r.fees;
  const vsBefore = (mark?.versusHolding ?? indexed) - r.fees;
  return {
    fees,
    net: netBefore + fees,
    vsHold: vsBefore + fees,
    feesOnly: feesOnly + fees,
    priceEffect: vsBefore - feesOnly,
    feesRequired: feesOnly >= 0 ? 0 : -feesOnly / grossShare,
    independentExit: !!mark,
    required: vsBefore >= 0 ? 0 : -vsBefore / grossShare,
  };
}
