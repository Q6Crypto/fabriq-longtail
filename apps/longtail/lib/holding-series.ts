import {
  intervalMs,
  maxMinutes,
  maxReplaySnapshots,
  type SimulationResult,
} from "@fabriq/longtail-contracts";
import { value } from "@fabriq/longtail-contracts/position";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";

const minute = intervalMs["1m"];
const stride = 6;

function positive(n: number) {
  return Number.isFinite(n) && n > 0;
}

// Version 1 stores native price and quote USD at offsets 0 and 3. Zero
// repeats the preceding observation, independently for each column.
// Read chart marks backwards so each run of zeros is traversed at most once.
function observation(rows: number[], offset: number, previous: number) {
  if (previous <= offset) {
    return previous;
  }
  let index = offset;
  while (index >= stride && rows[index] === 0) {
    index -= stride;
  }
  return index;
}

function overrides(samples: ReplaySnapshot["samples"], minutes: number) {
  const prices = new Map<number, number>();
  for (const { slot, price } of samples) {
    if (
      !Number.isInteger(slot) ||
      slot < 0 ||
      slot > minutes ||
      !positive(price) ||
      prices.has(slot)
    ) {
      return;
    }
    prices.set(slot, price);
  }
  return prices;
}

function matches(result: SimulationResult, snapshot: ReplaySnapshot) {
  const { start, end, minutes, pnlSeries, capital, entry, holdValue } = result;
  const { rows, samples } = snapshot;
  return (
    snapshot.version === 1 &&
    snapshot.start === start &&
    snapshot.end === end &&
    Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    Number.isInteger(minutes) &&
    minutes >= 1 &&
    minutes <= maxMinutes &&
    end - start === minutes * minute &&
    rows.length === (minutes + 1) * stride &&
    positive(rows[0]) &&
    positive(rows[3]) &&
    samples.length <= maxReplaySnapshots &&
    samples.length === result.helius.samples &&
    positive(capital) &&
    positive(holdValue) &&
    entry.base >= 0 &&
    entry.quote >= 0 &&
    pnlSeries.length <= minutes + 1 &&
    pnlSeries[0]?.time === start &&
    pnlSeries.at(-1)?.time === end
  );
}

function markValue(
  result: SimulationResult,
  slot: number,
  price: number,
  quote: number
) {
  const balance = value(result.entry, price) * quote;
  if (!(positive(price) && positive(quote) && positive(balance))) {
    return;
  }
  if (slot > 0 && slot < result.minutes) {
    return balance;
  }
  const opening = slot === 0;
  const expected = opening ? result.capital : result.holdValue;
  if (
    quote === (opening ? result.entryQuoteUsd : result.exitQuoteUsd) &&
    price * quote === (opening ? result.entryPrice : result.exitPrice) &&
    Math.abs(balance - expected) <= 1e-10 * expected
  ) {
    return expected;
  }
}

// Revalue the untouched entry inventory at the LP chart's selected minute
// marks. LP costs and fees never apply to holding the original tokens.
export function holdingSeries(
  result: SimulationResult,
  snapshot: ReplaySnapshot
): number[] | undefined {
  if (!matches(result, snapshot)) {
    return;
  }
  const { start, minutes, pnlSeries, capital } = result;
  const { rows, samples } = snapshot;
  const prices = overrides(samples, minutes);
  if (!prices) {
    return;
  }
  const held = new Array<number>(pnlSeries.length);
  let priceIndex = rows.length;
  let quoteIndex = rows.length;
  let nextSlot = minutes + 1;
  for (let i = pnlSeries.length - 1; i >= 0; i--) {
    const mark = pnlSeries[i];
    if (!Number.isFinite(mark?.pnl)) {
      return;
    }
    const slot = (mark.time - start) / minute;
    if (!Number.isInteger(slot) || slot < 0 || slot >= nextSlot) {
      return;
    }
    nextSlot = slot;
    const offset = slot * stride;
    priceIndex = observation(rows, offset, priceIndex);
    quoteIndex = observation(rows, offset + 3, quoteIndex);
    // A Helius mark applies only to this slot. Never carry it forward
    // through a run of unchanged indexed prices.
    const price = prices.get(slot) ?? rows[priceIndex];
    const balance = markValue(result, slot, price, rows[quoteIndex]);
    if (balance === undefined) {
      return;
    }
    held[i] = balance - capital;
  }
  return held;
}
