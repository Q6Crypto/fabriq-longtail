import type { FeeCases } from "../app/example/fee-coverage";
import { usdAmount } from "../lib/data";
import { money } from "../lib/pnl-plot";
import type { Profile } from "../lib/range-recommendations";
import "./fee-coverage.css";

type Props = {
  rows: FeeCases;
  selected: Profile;
  choose: (profile: Profile) => void;
  swapBps: number;
};

function CoverageBar({
  row,
  half = false,
}: {
  row: FeeCases[number];
  half?: boolean;
}) {
  const amount = half ? row.fees / 2 : row.fees;
  const count = half ? row.halfCovered : row.covered;
  return (
    <span className="fee-rate-row">
      <span>
        {half ? "Half" : "Fixed"} · {usdAmount(amount)}
      </span>
      <b>
        {count} / {row.total}
      </b>
      <span className="fee-track">
        <i style={{ width: `${(100 * count) / row.total}%` }} />
      </span>
    </span>
  );
}

export function FeeCoverage({ rows, selected, choose, swapBps }: Props) {
  const current = rows.find((row) => row.profile === selected);
  if (!current) {
    return null;
  }
  const gross = current.percent === 100;
  return (
    <div className="fee-coverage">
      <h2>Would the LP still match holding at half the fees?</h2>
      <p>
        Apply {current.total} past price moves to each range’s opening balances.
        Count the scenarios where fixed fees cover impermanent loss and costs
        versus holding. Both positions can still lose money.
      </p>
      <p className="fee-context">
        <span>
          Replay day · {current.profile}{" "}
          <b>{money(current.versusHolding)} vs. holding</b> using Fabriq fees
        </span>
        {gross ? (
          <strong>
            Gross fees · Assumes LPs keep 100% with no protocol cut
          </strong>
        ) : (
          <span>Scenario · {current.percent}% of fees to LPs</span>
        )}
      </p>
      <div className="fee-cases">
        {rows.map((row) => (
          <button
            aria-pressed={row.profile === selected}
            key={row.profile}
            onClick={() => choose(row.profile)}
            type="button"
          >
            <span className="fee-case-name">
              <b>{row.profile}</b>
              {gross === true && <strong>Gross fees</strong>}
            </span>
            {row.unknownImpact === true && (
              <span className="fee-caution">
                Price impact unknown · {swapBps} bps assumed
              </span>
            )}
            <CoverageBar row={row} />
            <CoverageBar half row={row} />
            <span>
              Median required <b>{usdAmount(row.median)}</b>
            </span>
            <span>
              95th percentile <b>{usdAmount(row.tail)}</b>
            </span>
          </button>
        ))}
      </div>
      <p>
        <a
          href="https://www.coingecko.com/en/api"
          rel="noreferrer"
          target="_blank"
        >
          Powered by CoinGecko API
        </a>{" "}
        · Daily USD closes move both tokens. Fees use the replay day’s volume
        for every scenario. These counts measure sensitivity to price changes.
        Actual daily fee income varies.
      </p>
    </div>
  );
}
