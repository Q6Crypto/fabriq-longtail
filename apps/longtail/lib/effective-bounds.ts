import {
  intervalMs,
  type SimulationResult,
  validRange,
} from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import type { ReplayWindow } from "./replay-window";

const minute = intervalMs["1m"];
type Quotes = ReplayWindow & { usd: Float64Array };
type Outcome = Pick<
  SimulationResult,
  "effectiveRange" | "entryQuoteUsd" | "start" | "end"
>;

// The fourth field of each six-number row is the quote's USD mark. Decode
// once per frozen replay, including the opening mark and all carried prices.
export function replayQuotes(
  snapshot?: Pick<ReplaySnapshot, "start" | "end" | "rows">
): Quotes | undefined {
  if (!snapshot) {
    return;
  }
  const { start, end, rows } = snapshot;
  const count = (end - start) / minute + 1;
  if (!Number.isInteger(count) || count < 2 || rows.length !== count * 6) {
    return;
  }
  const usd = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const mark = rows[6 * i + 3];
    usd[i] = mark === 0 ? usd[i - 1] : mark;
    if (!(usd[i] > 0 && Number.isFinite(usd[i]))) {
      return;
    }
  }
  return { start, end, usd };
}

export function effectiveBounds(quotes?: Quotes, result?: Outcome) {
  const range = result?.effectiveRange;
  if (
    !(quotes && result && range && validRange(range)) ||
    result.start !== quotes.start ||
    result.end !== quotes.end ||
    result.entryQuoteUsd !== quotes.usd[0]
  ) {
    return;
  }
  return {
    ...quotes,
    low: range.low / result.entryQuoteUsd,
    high: range.high / result.entryQuoteUsd,
  };
}

export type EffectiveBounds = NonNullable<ReturnType<typeof effectiveBounds>>;

// Include the points just outside the viewport for continuity. Preserve
// both extremes in time order in each bucket, even for a 30-day replay.
export function visibleQuoteIndices(
  { start, end, usd }: Quotes,
  { from, to }: { from: number; to: number },
  width: number
) {
  if (!(width > 0 && to >= start && from <= end && to > from)) {
    return [];
  }
  const first = Math.max(0, Math.floor((from - start) / minute));
  const last = Math.min(usd.length - 1, Math.ceil((to - start) / minute));
  const stride = Math.max(1, Math.ceil((last - first) / width));
  const indices = [first];
  for (let i = first + 1; i < last; i += stride) {
    const limit = Math.min(last, i + stride);
    let min = i;
    let max = i;
    for (let j = i + 1; j < limit; j++) {
      if (usd[j] < usd[min]) {
        min = j;
      }
      if (usd[j] > usd[max]) {
        max = j;
      }
    }
    indices.push(Math.min(min, max));
    if (min !== max) {
      indices.push(Math.max(min, max));
    }
  }
  if (last > first) {
    indices.push(last);
  }
  return indices;
}
