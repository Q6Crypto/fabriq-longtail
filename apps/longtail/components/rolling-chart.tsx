import { useState } from "react";
import { rangePercent, tone, usdAmount } from "../lib/data";
import { money } from "../lib/pnl-plot";
import type { RollingReport } from "../lib/rolling-coverage";

const date = new Intl.DateTimeFormat("en-GB", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const label = (day: number) => date.format(day);

export function RollingChart({ report }: { report: RollingReport }) {
  const { days, rows, total, worstEdge } = report;
  const [cursor, setCursor] = useState<number>();
  const max = Math.max(0, ...rows.map((r) => r.edge));
  const min = Math.min(0, worstEdge);
  // High-volume days can dwarf the rest. Keep the sign and label both limits.
  const scale = 100 / (Math.sqrt(max) + Math.sqrt(-min) || 1);
  const zero = scale * Math.sqrt(max);
  const step = 1000 / total;
  const index =
    cursor === undefined
      ? rows.findIndex((r) => r.edge === worstEdge)
      : Math.min(cursor, total - 1);
  const current = rows[index];
  const first = current.day - (days - 1) * 86_400_000;
  const span =
    days > 1 ? `${label(first)} – ${label(current.day)}` : label(first);
  const display = cursor === undefined ? "Worst window" : "Selected window";
  return (
    <div className="rolling-chart">
      <div className="rolling-legend">
        <b>LP vs. holding · {days}d</b>
        <span>
          {display} · {span} UTC{" "}
          <b className={tone(current.edge)}>{money(current.edge)}</b>
        </span>
        <span>
          Net {money(current.pnl)} · Fees {usdAmount(current.fees)} ·{" "}
          {rangePercent(current.active)} in range
        </span>
      </div>
      <div className="rolling-frame">
        <div className="rolling-scale">
          <span>{money(max)}</span>
          <span>{money(min)}</span>
        </div>
        <div className="rolling-plot">
          <svg
            aria-hidden="true"
            preserveAspectRatio="none"
            viewBox="0 0 1000 100"
          >
            {rows.map((row, i) => (
              <rect
                fill={row.edge >= 0 ? "#26d9ac" : "#f37377"}
                height={Math.sqrt(Math.abs(row.edge)) * scale}
                key={row.day}
                opacity={i === index ? 1 : 0.72}
                width={step * 0.84}
                x={i * step + step * 0.08}
                y={zero - Math.sqrt(Math.max(0, row.edge)) * scale}
              />
            ))}
            <path
              d={`M0 ${zero}h1000`}
              stroke="#777886"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d={`M${(index + 0.5) * step} 0v100`}
              stroke="#fff"
              strokeDasharray="3 3"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
          <input
            aria-label="Explore rolling windows"
            aria-valuetext={`${span} UTC, ${money(current.edge)} versus holding, ${money(current.pnl)} net`}
            max={total - 1}
            min={0}
            onBlur={() => setCursor(undefined)}
            onChange={(event) => setCursor(Number(event.target.value))}
            onPointerLeave={(e) => {
              if (
                e.pointerType === "mouse" &&
                e.currentTarget !== document.activeElement
              ) {
                setCursor(undefined);
              }
            }}
            onPointerMove={(event) => {
              if (event.pointerType !== "mouse") {
                return;
              }
              const box = event.currentTarget.getBoundingClientRect();
              setCursor(
                Math.max(
                  0,
                  Math.min(
                    total - 1,
                    Math.floor(((event.clientX - box.left) * total) / box.width)
                  )
                )
              );
            }}
            step={1}
            type="range"
            value={index}
          />
        </div>
      </div>
      <div className="rolling-dates">
        <span>{label(rows[0].day)}</span>
        <span>UTC · √ scale</span>
        <span>{label(rows[total - 1].day)}</span>
      </div>
    </div>
  );
}
