import type { FeeCases } from "../app/example/fee-coverage";
import { rangePercent, usdAmount } from "../lib/data";
import { money } from "../lib/pnl-plot";
import type { RollingReport } from "../lib/rolling-coverage";
import { windowInsight } from "../lib/window-insight";

const date = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

export function WindowSummary({ report: r }: { report: RollingReport }) {
  const { cluster, halfMedian, coveredLosses, profitable } = windowInsight(
    r.rows
  );
  const flips = r.medianEdge > 0 && halfMedian < 0;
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
        Median vs. holding <b>{money(r.medianEdge)}</b> · At half fees{" "}
        <b>{money(halfMedian)}</b>
      </p>
    </div>
  );
}

function checkRank(rows: FeeCases) {
  if (rows.some((x) => !x.calibration)) {
    return;
  }
  const bestDaily = rows.reduce((a, b) =>
    (a.calibration?.edge ?? 0) >= (b.calibration?.edge ?? 0) ? a : b
  );
  const bestMinute = rows.reduce((a, b) =>
    a.versusHolding >= b.versusHolding ? a : b
  );
  if (bestDaily.profile !== bestMinute.profile) {
    return (
      <span className="rolling-reversal">
        Daily closes favor <b>{bestDaily.profile}</b> vs. holding. The minute
        replay favors <b>{bestMinute.profile}</b>.
      </span>
    );
  }
}

export function ModelCheck({
  rows,
  current,
}: {
  rows: FeeCases;
  current: FeeCases[number];
}) {
  const check = current.calibration;
  if (!check) {
    return null;
  }
  return (
    <section
      aria-label="Daily model compared with the detailed replay"
      className="model-check"
    >
      <div>
        <h3>Daily model check · {current.profile} · 24h replay</h3>
        {checkRank(rows)}
        <p>
          Daily closes · <b>{rangePercent(check.active)}</b> in range,{" "}
          <b>{money(check.edge)}</b> vs. holding
          <br />
          Minute replay · <b>{rangePercent(current.active)}</b> in range,{" "}
          <b>{money(current.versusHolding)}</b> vs. holding
        </p>
        <small>
          Daily closes can miss range crossings. Both CoinGecko estimates use
          the same volume and LP cut. Fabriq uses indexed fees and sampled
          depth.
        </small>
      </div>
      <table aria-label="Estimated fees for the same 24 hours">
        <thead>
          <tr>
            <th scope="col">LP fees</th>
            <th scope="col">
              Daily
              <br />
              model
            </th>
            <th scope="col">
              5m
              <br />
              CoinGecko
            </th>
            <th scope="col">
              1m
              <br />
              Fabriq
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              data-selected={row.profile === current.profile}
              key={row.profile}
            >
              <th scope="row">{row.profile}</th>
              <td>{row.calibration ? usdAmount(row.calibration.fees) : "—"}</td>
              <td>{usdAmount(row.fees)}</td>
              <td>{usdAmount(row.indexedFees)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
