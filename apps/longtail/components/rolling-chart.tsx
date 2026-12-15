import { type ReactNode, useState } from "react";
import { rangePercent, tone, usdAmount } from "../lib/data";
import { money } from "../lib/pnl-plot";
import type { RollingReport } from "../lib/rolling-coverage";
import { windowInsight } from "../lib/window-insight";

const date = new Intl.DateTimeFormat("en-GB", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const label = (day: number) => date.format(day);

function barColor(value: number, excess: boolean) {
  if (excess) {
    return "#ffb55f";
  }
  return value >= 0 ? "#26d9ac" : "#f37377";
}
export function RollingChart<T extends RollingReport["rows"][number]>({
  report,
  capital,
  detail,
}: {
  detail?: (row: T) => ReactNode;
  report: Pick<RollingReport, "days" | "total" | "worstEdge"> & { rows: T[] };
  capital: number;
}) {
  const { days, rows, total, worstEdge } = report;
  const [net, setNet] = useState(false);
  const field = net ? "pnl" : "edge";
  const [cursor, setCursor] = useState<number>();
  const max = Math.max(0, ...rows.map((r) => r[field]));
  const worst = net ? windowInsight(rows).worstNet : worstEdge;
  const min = Math.min(0, worst);
  // High-volume days can dwarf the rest. Keep the sign and label both limits.
  const scale = 100 / (Math.sqrt(max) + Math.sqrt(-min) || 1);
  const zero = scale * Math.sqrt(max);
  const step = 1000 / total;
  const index =
    cursor === undefined
      ? rows.findIndex((r) => r[field] === worst)
      : Math.min(cursor, total - 1);
  const current = rows[index];
  const first = current.day - (days - 1) * 86_400_000;
  const span =
    days > 1 ? `${label(first)} – ${label(current.day)}` : label(first);
  const worstLabel = net ? "Lowest net P&L" : "Worst vs. holding";
  const display = cursor === undefined ? worstLabel : "Selected window";
  function switchView(next: boolean) {
    setCursor(undefined);
    setNet(next);
  }
  return (
    <div className="rolling-chart">
      <div className="rolling-legend">
        <fieldset aria-label="Chart metric" className="rolling-switch">
          <button
            aria-pressed={!net}
            onClick={() => switchView(false)}
            type="button"
          >
            Vs. holding
          </button>
          <button
            aria-pressed={net}
            onClick={() => switchView(true)}
            type="button"
          >
            Net P&amp;L
          </button>
        </fieldset>
        <span>
          {display} · {span} UTC{" "}
          <b className={tone(current[field])}>{money(current[field])}</b>
        </span>
        <span>
          {net
            ? `Vs. holding ${money(current.edge)}`
            : `Net ${money(current.pnl)}`}{" "}
          · Fees {usdAmount(current.fees)} · {rangePercent(current.active)} in
          range
          {net === true && current.dailyLoss !== undefined && (
            <>
              {" "}
              · Largest loss at daily closes without LP fees{" "}
              {usdAmount(current.dailyLoss)}
            </>
          )}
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
                fill={barColor(row[field], row.fees > capital)}
                height={Math.sqrt(Math.abs(row[field])) * scale}
                key={row.day}
                opacity={i === index ? 1 : 0.72}
                width={step * 0.84}
                x={i * step + step * 0.08}
                y={zero - Math.sqrt(Math.max(0, row[field])) * scale}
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
            aria-label={
              detail ? "Explore daily entries" : "Explore rolling windows"
            }
            aria-valuetext={`${span} UTC, ${money(current.edge)} versus holding, ${money(current.pnl)} net, ${usdAmount(current.fees)} estimated fees${current.fees > capital ? ", exceeds deposit" : ""}`}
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
        <span>{days}d · UTC · √ scale</span>
        <span>{label(rows[total - 1].day)}</span>
      </div>
      {detail?.(current)}
    </div>
  );
}
