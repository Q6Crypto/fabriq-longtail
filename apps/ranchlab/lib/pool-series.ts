import {
  type Candle,
  type ChartInterval,
  intervalMs,
  type PoolCandles,
  type Tick,
} from "@fabriq/ranchlab-contracts";

export const candleRefreshMs = 30_000;

// Keep one unmodified provider page per resolution. Reapply live slots
// when rendering it and preserve the original refresh deadline.
export function candleCache<T extends PoolCandles>() {
  const pages = new Map<ChartInterval, T>();
  return {
    remember(page: T) {
      if (page.bars.length) {
        pages.set(page.interval, page);
      }
    },
    read(pool: string, interval: ChartInterval, now: number) {
      const page = pages.get(interval);
      if (page?.pool !== pool) {
        return;
      }
      const age = now - page.fetchedAt;
      if (age >= 0 && age < candleRefreshMs) {
        return { page, refreshIn: candleRefreshMs - age };
      }
    },
  };
}

// Match Fabriq's subscript zero count on Vela's fixed-width price scale.
// The crosshair legend and headline keep the full decimal representation.
export function axisPrice(value: number, context: { fallback: () => string }) {
  const label = context.fallback();
  if (label.length <= 8 || !Number.isFinite(value)) {
    return label;
  }
  if (value === 0) {
    return "0";
  }
  const abs = Math.abs(value);
  if (abs >= 0.001) {
    return abs < 1 ? value.toFixed(6) : value.toPrecision(6);
  }
  const [digits, exponent] = abs.toExponential(3).split("e");
  const zeros = String(-Number(exponent) - 1).replaceAll(/\d/g, (digit) =>
    String.fromCodePoint(0x20_80 + Number(digit))
  );
  return `${value < 0 ? "-" : ""}0.0${zeros}${digits.replace(".", "")}`;
}

export function appendSlots(previous: Tick[], updates: Tick[], pool: string) {
  const next = previous.slice();
  for (const tick of updates) {
    if (
      tick.pool === pool &&
      tick.slot > (next.at(-1)?.slot ?? 0) &&
      Number.isSafeInteger(tick.time) &&
      Number.isFinite(tick.price) &&
      tick.price > 0
    ) {
      next.push(tick);
    }
  }
  // Covers the worker's maximum cached history age, including reconnects.
  return next.length === previous.length ? previous : next.slice(-1024);
}

function slotCandle(tick: Tick, time: number): Candle {
  return {
    time,
    open: tick.open ?? tick.price,
    high: tick.high ?? tick.price,
    low: tick.low ?? tick.price,
    close: tick.price,
    volume: tick.volume ?? 0,
  };
}

function mergeSlot(bars: Candle[], bar: Candle, covered: boolean) {
  const last = bars.at(-1);
  if (!last || bar.time > last.time) {
    bars.push(bar);
    return;
  }
  bars[bars.length - 1] = {
    ...last,
    high: Math.max(last.high, bar.high),
    low: Math.min(last.low, bar.low),
    close: bar.close,
    volume: last.volume + (covered ? 0 : bar.volume),
  };
}

export function poolSeries(history: PoolCandles, slots: Tick[]): Candle[] {
  const bars = history.bars.slice();
  const width = intervalMs[history.interval];
  const end = history.bars.at(-1)?.time ?? -1;
  for (const tick of slots) {
    const time = Math.floor(tick.time / width) * width;
    const last = bars.at(-1);
    if (tick.pool !== history.pool || time < (last?.time ?? 0)) {
      continue;
    }
    // A provider refresh can lag behind the swaps it already counted.
    // Keep the most recent live price but never add replayed volume twice.
    const covered = time === end && tick.time <= history.fetchedAt;
    if (covered && history.fetchedAt - tick.time > 15_000) {
      continue;
    }
    mergeSlot(bars, slotCandle(tick, time), covered);
  }
  return bars.slice(-400);
}
