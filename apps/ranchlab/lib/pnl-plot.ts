import type { PnlPoint } from "@fabriq/ranchlab-contracts";
import { usd } from "./data";

export function money(n: number) {
  if (Math.abs(n) < 1e-9) {
    return "$0.00";
  }
  const magnitude = Math.abs(n);
  if (magnitude < 0.01) {
    return n > 0 ? "+<1¢" : "−<1¢";
  }
  const display =
    magnitude < 1
      ? `$${magnitude.toFixed(2)}`
      : usd(magnitude, magnitude >= 100_000);
  return (n > 0 ? "+" : "−") + display;
}

export function nearestPoint(points: PnlPoint[], time: number) {
  let left = 0;
  let right = points.length - 1;
  while (left < right) {
    const mid = Math.floor((left + right) / 2);
    if (points[mid].time < time) {
      left = mid + 1;
    } else {
      right = mid;
    }
  }
  return left > 0 && time - points[left - 1].time < points[left].time - time
    ? left - 1
    : left;
}

function scale(points: PnlPoint[], benchmark?: number[]) {
  const values = points.map((p) => p.pnl).concat(benchmark ?? []);
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const raw = (high - low) / 4 || 0.5;
  const unit = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].find((n) => n * unit >= raw) ?? 10) * unit;
  const first = low === high ? -2 : Math.ceil(low / step);
  const last = low === high ? 2 : Math.floor(high / step);
  const ticks = Array.from(
    { length: last - first + 1 },
    (_, i) => (first + i) * step
  );
  const top = high === low ? 1 : high;
  const spread = high === low ? 2 : high - low;
  // Leave enough headroom that an endpoint or tick label is never clipped.
  const y = (pnl: number) => 6 + ((top - pnl) / spread) * 88;
  return { ticks, y };
}

export function pnlPlot(
  input: PnlPoint[],
  holding?: number[],
  difference = false
) {
  const hold =
    holding?.length === input.length && holding.every(Number.isFinite)
      ? holding
      : undefined;
  const relative = difference && hold !== undefined;
  const points = relative
    ? input.map(({ time, pnl }, i) => ({ time, pnl: pnl - hold[i] }))
    : input;
  const first = points[0];
  const last = points.at(-1);
  if (!last || last.time <= first.time) {
    return null;
  }
  const { ticks, y } = scale(points, relative ? undefined : hold);
  const span = last.time - first.time;
  const x = (time: number) => ((time - first.time) / span) * 100;
  const path = points.map((p) => `${x(p.time)},${y(p.pnl)}`).join(" ");
  const zero = y(0);
  const benchmark = relative
    ? undefined
    : hold?.map((p, i) => `${x(points[i].time)},${y(p)}`).join(" ");
  return {
    path,
    zero,
    ticks,
    x,
    y,
    first,
    last,
    span,
    points,
    hold,
    relative,
    benchmark,
  };
}

export function scaleLabel(value: number) {
  if (value === 0) {
    return "$0";
  }
  const abs = Math.abs(value);
  const label =
    abs < 0.0001
      ? abs.toExponential(1)
      : abs.toLocaleString("en-US", {
          notation: abs >= 10_000 ? "compact" : "standard",
          maximumSignificantDigits: 4,
        });
  return `${value < 0 ? "−" : ""}$${label}`;
}
