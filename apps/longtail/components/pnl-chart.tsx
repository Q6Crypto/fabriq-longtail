import type { PnlPoint } from "@fabriq/longtail-contracts";
import { memo, type PointerEvent, useId, useMemo, useState } from "react";
import { time, tone } from "../lib/data";
import { money, nearestPoint, pnlPlot, scaleLabel } from "../lib/pnl-plot";
import "./pnl-chart.css";

type Plot = NonNullable<ReturnType<typeof pnlPlot>>;

function PnlLine({ plot }: { plot: Plot }) {
  const id = useId();
  const zero = plot.zero / 100;
  return (
    <svg
      aria-hidden="true"
      className="pnl-line"
      preserveAspectRatio="none"
      viewBox="0 0 100 100"
    >
      <defs>
        <linearGradient
          gradientUnits="userSpaceOnUse"
          id={`line${id}`}
          x1="0"
          x2="0"
          y1="0"
          y2="100"
        >
          <stop offset={zero} stopColor="var(--green)" />
          <stop offset={zero} stopColor="var(--red)" />
        </linearGradient>
        <linearGradient
          gradientUnits="userSpaceOnUse"
          id={`area${id}`}
          x1="0"
          x2="0"
          y1="0"
          y2="100"
        >
          <stop offset="0" stopColor="var(--green)" stopOpacity=".22" />
          <stop offset={zero} stopColor="var(--green)" stopOpacity=".018" />
          <stop offset={zero} stopColor="var(--red)" stopOpacity=".018" />
          <stop offset="1" stopColor="var(--red)" stopOpacity=".22" />
        </linearGradient>
      </defs>
      <polygon
        fill={`url(#area${id})`}
        points={`0,${plot.zero} ${plot.path} 100,${plot.zero}`}
      />
      <polyline
        fill="none"
        points={plot.path}
        stroke={`url(#line${id})`}
        strokeLinejoin="round"
        strokeWidth="1.85"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

const calendarDay = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

function timeAxis(plot: Plot) {
  const minutes = plot.span / 60_000;
  const count = Math.min(minutes, 4);
  return Array.from({ length: count + 1 }, (_, i) => {
    const at = plot.first.time + Math.round((i * minutes) / count) * 60_000;
    const label = [
      minutes >= 1440 && calendarDay.format(at),
      minutes < 5760 && new Date(at).toISOString().slice(11, 16),
    ]
      .filter(Boolean)
      .join(" ");
    return { at, label, left: plot.x(at) };
  });
}

const Grid = memo(function PnlGrid({ plot }: { plot: Plot }) {
  return (
    <>
      {plot.ticks.map((n) => (
        <div
          className={n === 0 ? "pnl-rule zero" : "pnl-rule"}
          key={n}
          style={{ top: `${plot.y(n)}%` }}
        >
          <span>{scaleLabel(n)}</span>
        </div>
      ))}
      <div>
        {timeAxis(plot).map((tick) => (
          <span
            className="pnl-hour"
            key={tick.at}
            style={{ left: `${tick.left}%` }}
          >
            {tick.at === plot.first.time && <b>Entry </b>}
            {tick.at === plot.last.time && <b>Close </b>}
            {tick.label}
          </span>
        ))}
      </div>
      <PnlLine plot={plot} />
      <span
        className="pnl-dot entry"
        style={{ left: 0, top: `${plot.y(plot.first.pnl)}%` }}
      />
      <span
        className="pnl-dot exit"
        style={{ left: "100%", top: `${plot.y(plot.last.pnl)}%` }}
      />
    </>
  );
});

export function PnlChart({ points }: { points: PnlPoint[] }) {
  const [cursor, seek] = useState<number>();
  const plot = useMemo(
    () => (points?.length ? pnlPlot(points) : null),
    [points]
  );
  if (!plot) {
    return null;
  }
  const { first, span } = plot;
  const index = Math.min(cursor ?? points.length - 1, points.length - 1);
  const point = points[index];
  const readout = `${time(point.time)} · ${money(point.pnl)}`;
  function inspect(event: PointerEvent<HTMLInputElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const fraction = Math.max(
      0,
      Math.min(1, (event.clientX - rect.left) / rect.width)
    );
    seek(nearestPoint(points, first.time + fraction * span));
  }
  return (
    <div className="pnl-chart">
      <div className="pnl-heading">
        <h3>
          {first.pnl < 0 ? "P&L after round-trip costs" : "Net P&L over time"}
        </h3>
        <div aria-live="off">
          <time dateTime={new Date(point.time).toISOString()}>
            {time(point.time)}
          </time>
          <b className={tone(point.pnl)}>{money(point.pnl)}</b>
        </div>
      </div>
      <div className="pnl-plot">
        <Grid plot={plot} />
        {cursor !== undefined && (
          <div
            className="pnl-cursor"
            style={{ left: `${plot.x(point.time)}%` }}
          >
            <span
              className={`pnl-dot ${tone(point.pnl)}`}
              style={{ top: `${plot.y(point.pnl)}%` }}
            />
          </div>
        )}
        <input
          aria-label="Inspect simulated P&L"
          aria-valuetext={readout}
          max={points.length - 1}
          min={0}
          onBlur={() => seek(undefined)}
          onChange={(event) => seek(event.target.valueAsNumber)}
          onPointerDown={(event) => {
            event.preventDefault();
            event.currentTarget.focus({ preventScroll: true });
            inspect(event);
          }}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse") {
              seek(undefined);
            }
          }}
          onPointerMove={inspect}
          step={1}
          type="range"
          value={index}
        />
      </div>
    </div>
  );
}
