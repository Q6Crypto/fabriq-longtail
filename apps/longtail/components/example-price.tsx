import type { SimulationResult } from "@fabriq/longtail-contracts";
import {
  type ReplaySnapshot,
  restoreReplay,
} from "@fabriq/longtail-contracts/replay";
import { useId, useMemo } from "react";
import { rangePercent } from "../lib/data";

const calendar = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "short",
  day: "numeric",
});

function PriceTimes({ start, end }: Pick<ReplaySnapshot, "start" | "end">) {
  return (
    <div className="example-times">
      {[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
        const at = start + (end - start) * fraction;
        const iso = new Date(at).toISOString();
        return (
          <time dateTime={iso} key={at} style={{ left: `${fraction * 100}%` }}>
            {(at === start || at === end) && (
              <span>{calendar.format(at)} </span>
            )}
            {iso.slice(11, 16)}
          </time>
        );
      })}
      <b>UTC</b>
    </div>
  );
}

// The snapshot's prices are already SOL per base token. Keep the same time and
// price axes across all three choices so only the active region changes.
function priceLine(snapshot: ReplaySnapshot, low: number, high: number) {
  const { points } = restoreReplay(snapshot).data.history;
  const prices = points.map((point) => point.price);
  const top = Math.max(high, ...prices);
  const bottom = Math.min(low, ...prices);
  const y = (p: number) => 9 + (82 * (top - p)) / (top - bottom);
  const path = prices
    .map(
      (p, i) =>
        `${((100 * i) / (prices.length - 1)).toFixed(3)},${y(p).toFixed(3)}`
    )
    .join(" ");
  return { y, path };
}

export function ExamplePrice({
  symbol,
  snapshot,
  result,
  widest,
}: {
  symbol: string;
  snapshot: ReplaySnapshot;
  result: SimulationResult;
  widest: SimulationResult;
}) {
  const id = useId();
  const floor = (widest.effectiveRange?.low ?? 0) / widest.entryQuoteUsd;
  const ceiling = (widest.effectiveRange?.high ?? 0) / widest.entryQuoteUsd;
  const line = useMemo(
    () => priceLine(snapshot, floor, ceiling),
    [snapshot, floor, ceiling]
  );
  if (!result.effectiveRange) {
    return null;
  }
  const high = result.effectiveRange.high / result.entryQuoteUsd;
  const low = result.effectiveRange.low / result.entryQuoteUsd;
  const top = line.y(high);
  const bottom = line.y(low);
  return (
    <div className="example-native">
      <div className="example-price-head">
        <h3>SOL per {symbol}</h3>
        <span>In range</span>
        <span>Out of range</span>
      </div>
      <div className="example-strip">
        <svg
          aria-label={`Minute prices from entry to close. In range ${rangePercent(result.inRange)} of the time, between ${low.toFixed(8)} and ${high.toFixed(8)} SOL per ${symbol}.`}
          preserveAspectRatio="none"
          role="img"
          viewBox="0 0 100 100"
        >
          <defs>
            <linearGradient
              gradientUnits="userSpaceOnUse"
              id={id}
              x1="0"
              x2="0"
              y1="0"
              y2="100"
            >
              <stop offset={top / 100} stopColor="var(--orange)" />
              <stop offset={top / 100} stopColor="var(--green)" />
              <stop offset={bottom / 100} stopColor="var(--green)" />
              <stop offset={bottom / 100} stopColor="var(--orange)" />
            </linearGradient>
          </defs>
          <rect fill="#55e4bc0c" height={bottom - top} width="100" y={top} />
          <path
            d={`M 0 ${top} H 100 M 0 ${bottom} H 100`}
            stroke="#acb0c58f"
            strokeDasharray="3 3"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
          <polyline
            fill="none"
            points={line.path}
            stroke={`url(#${id})`}
            strokeLinejoin="round"
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span style={{ top: `${top}%` }}>{high.toFixed(7)}</span>
        <span style={{ top: `${bottom}%` }}>{low.toFixed(7)}</span>
      </div>
      <PriceTimes end={snapshot.end} start={snapshot.start} />
    </div>
  );
}
