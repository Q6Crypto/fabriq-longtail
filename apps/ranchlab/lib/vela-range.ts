import type { PriceAxisTickContext } from "@luxalgo/vela";

export type PoolRange = { low: number; high: number };
export type RangeAxis = {
  min: number;
  max: number;
  height: number;
  log: boolean;
  inverted: boolean;
};

// Capture the actual price pane at paint time. Vela can reuse and mutate the
// objects behind priceToY between frames, especially during eased pan/zoom.
export function priceScale(ctx: PriceAxisTickContext): RangeAxis | undefined {
  const { min, max, height, log } = ctx;
  if (ctx.pane.kind !== "price" || !(height > 0 && max > min)) {
    return;
  }
  return {
    min,
    max,
    height,
    log: log && min > 0,
    inverted: ctx.priceToY(max) > ctx.priceToY(min),
  };
}

// Fraction of the pane from the top edge. Values outside [0, 1] are
// retained so that handles can indicate when a bound is off screen.
export function pricePosition(axis: RangeAxis, value: number) {
  const { min, max, log, inverted } = axis;
  const portion = log
    ? (Math.log(value) - Math.log(min)) / (Math.log(max) - Math.log(min))
    : (value - min) / (max - min);
  return inverted ? portion : 1 - portion;
}

export function priceAt(axis: RangeAxis, y: number) {
  const { min, max, log, inverted } = axis;
  const portion = inverted ? y : 1 - y;
  return log
    ? Math.exp(Math.log(min) + portion * (Math.log(max) - Math.log(min)))
    : min + portion * (max - min);
}

export function moveBound(
  range: PoolRange,
  bound: keyof PoolRange,
  price: number
) {
  const value = Number(price.toPrecision(9));
  if (!(Number.isFinite(value) && value > 0) || value === range[bound]) {
    return range;
  }
  const next = { ...range, [bound]: value };
  return next.low < next.high ? next : range;
}
