import type { ChartInterval } from "@fabriq/ranchlab-contracts";
import { ArrowDown, ArrowUp, Scan } from "lucide-react";
import type { RefObject } from "react";
import { shortUtcTime } from "../lib/data";
import type { PaperView } from "../lib/paper";
import { openingCandle, paperLevels } from "../lib/paper-chart";
import { paperTime } from "../lib/paper-display";
import { axisPrice } from "../lib/pool-series";
import {
  type PoolRange,
  pricePosition,
  type RangeAxis,
} from "../lib/vela-range";
import "./paper-chart.css";

function Level({
  kind,
  price,
  at,
  label,
}: {
  kind: "Entry" | "Min" | "Max";
  price: number;
  at: number;
  label: number;
}) {
  const visible = at >= 0 && at <= 1;
  const direction = at < 0 ? <ArrowUp size={12} /> : <ArrowDown size={12} />;
  const value = axisPrice(price, {
    fallback: () => String(Number(price.toPrecision(6))),
  });
  return (
    <div className="paper-level" data-level={kind}>
      {Boolean(visible) && (
        <div className="paper-rule" style={{ top: `${at * 100}%` }} />
      )}
      <span style={{ top: `clamp(15px, ${label * 100}%, calc(100% - 15px))` }}>
        {!visible && direction}
        {kind} <b>${value}</b>
      </span>
    </div>
  );
}

function PaperBand({ axis, range }: { axis: RangeAxis; range: PoolRange }) {
  const { low, high, top, bottom } = paperLevels(axis, range);
  return (
    <>
      <div
        className="paper-band"
        style={{ top: `${top * 100}%`, bottom: `${(1 - bottom) * 100}%` }}
      />
      <Level kind="Max" price={range.high} {...high} />
      <Level kind="Min" price={range.low} {...low} />
    </>
  );
}

export function PaperChart({
  position,
  axis,
  interval,
  fit,
  ref,
}: {
  position: PaperView;
  axis?: RangeAxis;
  interval: ChartInterval;
  fit: () => void;
  ref: RefObject<HTMLDivElement | null>;
}) {
  const { openedAt, range, entryPrice, inRange } = position;
  const entry = axis ? pricePosition(axis, entryPrice) : undefined;
  const state = inRange ? "In range" : "Out of range";
  return (
    <div
      className="paper-chart"
      data-entry={openingCandle(openedAt, interval)}
      ref={ref}
    >
      <div className="paper-pane">
        {axis !== undefined && range !== null && (
          <PaperBand axis={axis} range={range} />
        )}
        <div className="paper-open-line" />
        {entry !== undefined && (
          <Level at={entry} kind="Entry" label={entry} price={entryPrice} />
        )}
      </div>
      <div className="paper-chart-time">
        <button
          aria-label="Fit chart to open position"
          onClick={fit}
          title="Fit chart to open position"
          type="button"
        >
          <Scan size={15} />
          <time
            dateTime={new Date(openedAt).toISOString()}
            title={paperTime(openedAt)}
          >
            <b>Opened</b> {shortUtcTime(openedAt)} UTC
          </time>
        </button>
        <span className={inRange ? "gain" : "paper-warning"}>
          {range ? state : "Full range"}
        </span>
      </div>
    </div>
  );
}
