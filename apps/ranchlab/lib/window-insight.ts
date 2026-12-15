import { intervalMs } from "@fabriq/ranchlab-contracts";
import type { RollingReport } from "./rolling-coverage";

// Window end dates are UTC midnights. Gaps in the input cannot be
// counted as consecutive days, even if neighboring rows both beat holding.
function singleCluster(rows: RollingReport["rows"]) {
  const covered = rows.filter(({ edge }) => edge >= 0);
  if (covered.length < 2 || covered.length === rows.length) {
    return;
  }
  const first = covered[0].day;
  const dayMs = intervalMs["1d"];
  if (covered.every(({ day }, index) => day === first + index * dayMs)) {
    return {
      first,
      last: first + (covered.length - 1) * dayMs,
      count: covered.length,
    };
  }
}

function feeSensitivity(rows: RollingReport["rows"], fraction: number) {
  // Reprice before taking the median. Fee income and edge can rank
  // the same windows in different orders.
  const reduced = rows.map(({ edge, fees }) => edge - fees * (1 - fraction));
  reduced.sort((a, b) => a - b);
  const middle = (reduced.length - 1) / 2;
  return {
    median: (reduced[Math.floor(middle)] + reduced[Math.ceil(middle)]) / 2,
    covered: reduced.filter((v) => v >= 0).length,
  };
}

// An observed fee gap is a stress scenario, never an inferred historical fill.
// Only compare a 24h replay with other one-day paths under the same range.
export function replayFeeStress(
  report: Pick<RollingReport, "rows" | "days">,
  daily: number,
  intraday: number
) {
  if (
    report.days !== 1 ||
    !report.rows.length ||
    !(Number.isFinite(daily) && intraday >= 0 && daily > intraday)
  ) {
    return;
  }
  const fraction = intraday / daily;
  return { fraction, ...feeSensitivity(report.rows, fraction) };
}

export function windowInsight(rows: RollingReport["rows"]) {
  return {
    meanEdge: rows.reduce((sum, row) => sum + row.edge, 0) / rows.length,
    profitable: rows.filter(({ pnl }) => pnl > 0).length,
    coveredLosses: rows.filter(({ edge, pnl }) => edge >= 0 && pnl < 0).length,
    halfMedian: feeSensitivity(rows, 0.5).median,
    worstNet: Math.min(...rows.map(({ pnl }) => pnl)),
    cluster: singleCluster(rows),
  };
}
