import { intervalMs } from "@fabriq/longtail-contracts";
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

export function windowInsight(rows: RollingReport["rows"]) {
  // Reprice before taking the median. Fee income and edge can rank
  // the same windows in different orders.
  const reduced = rows.map(({ edge, fees }) => edge - fees / 2);
  reduced.sort((a, b) => a - b);
  const middle = (reduced.length - 1) / 2;
  return {
    profitable: rows.filter(({ pnl }) => pnl > 0).length,
    coveredLosses: rows.filter(({ edge, pnl }) => edge >= 0 && pnl < 0).length,
    halfMedian: (reduced[Math.floor(middle)] + reduced[Math.ceil(middle)]) / 2,
    worstNet: Math.min(...rows.map(({ pnl }) => pnl)),
    cluster: singleCluster(rows),
  };
}
