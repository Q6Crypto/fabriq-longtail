import type { FeeCases } from "../app/example/fee-coverage";
import { nearHold } from "../lib/data";
import { money } from "../lib/pnl-plot";
import type { RollingReport } from "../lib/rolling-coverage";
import { windowInsight } from "../lib/window-insight";

const date = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

export function WindowSummary({
  report: r,
  current,
}: {
  report: RollingReport;
  current: FeeCases[number];
}) {
  const { cluster, halfMedian, coveredLosses, profitable, meanEdge } =
    windowInsight(r.rows);
  const { capital } = current;
  const flips =
    r.medianEdge > 0 &&
    halfMedian < 0 &&
    !nearHold(r.medianEdge, capital) &&
    !nearHold(halfMedian, capital);
  return (
    <div aria-live="polite" className="rolling-verdict">
      <p>
        <b>
          {flips
            ? "The advantage depends on fees."
            : `${profitable} of ${r.total} windows made money.`}
        </b>{" "}
        {flips === true && (
          <>
            {profitable} of {r.total} windows made money.{" "}
          </>
        )}
        {coveredLosses > 0 && (
          <>{coveredLosses} lost money despite matching or beating holding. </>
        )}
        {cluster !== undefined && (
          <>
            All {cluster.count} matches ended between{" "}
            {date.format(cluster.first)} and {date.format(cluster.last)}.{" "}
          </>
        )}
      </p>
      <p>
        Avg. vs. holding <b>{money(meanEdge)}</b> · Median vs. holding{" "}
        <b>{money(r.medianEdge)}</b> · At half fees <b>{money(halfMedian)}</b>
      </p>
    </div>
  );
}
