import type { FeeCases } from "../app/example/fee-coverage";
import { usdAmount } from "../lib/data";
import type { Profile } from "../lib/range-recommendations";
import "./fee-coverage.css";

type Props = {
  rows: FeeCases;
  selected: Profile;
  choose: (profile: Profile) => void;
};

export function FeeCoverage({ rows, selected, choose }: Props) {
  const current = rows.find((row) => row.profile === selected);
  if (!current) {
    return null;
  }
  return (
    <div className="fee-coverage">
      <h2>Would those fees cover other days’ price moves?</h2>
      <p>
        Test the opening position against {current.total} earlier daily moves in
        both tokens. Each range keeps its estimated fees from the replay day.
        Actual fees on those days could differ.
      </p>
      <div className="fee-cases">
        {rows.map(({ profile, fees, covered, total, median, tail }) => (
          <button
            aria-pressed={profile === selected}
            key={profile}
            onClick={() => choose(profile)}
            type="button"
          >
            <span>
              <b>{profile}</b>
              <strong>
                {covered} / {total} covered
              </strong>
            </span>
            <span className="fee-track">
              <i style={{ width: `${(100 * covered) / total}%` }} />
            </span>
            <span>
              Replay fees <b>{usdAmount(fees)}</b>
            </span>
            <span>
              Median required <b>{usdAmount(median)}</b>
            </span>
            <span>
              95th percentile <b>{usdAmount(tail)}</b>
            </span>
          </button>
        ))}
      </div>
      <p>
        A covered scenario matches or beats holding after costs, even when both
        positions lose money. The 95th percentile shows the fees needed to match
        holding in at least 95% of these scenarios.
      </p>
      <p>
        <a
          href="https://www.coingecko.com/en/api"
          rel="noreferrer"
          target="_blank"
        >
          Powered by CoinGecko API
        </a>{" "}
        · Daily closes and replay volume · {current.percent}% to LPs assumed
      </p>
    </div>
  );
}
