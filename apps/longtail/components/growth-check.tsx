import type { SimulationResult } from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { usdAmount } from "../lib/data";
import { dayGrowth } from "../lib/day-growth";
import { dayRetention } from "../lib/day-retention";
import type { Profile } from "../lib/range-recommendations";
import { type Opportunity, volumeResult } from "../lib/volume-replay";

export function GrowthCheck({
  opportunity,
  result,
  profile,
  snapshot,
}: {
  opportunity: Opportunity;
  result: SimulationResult;
  profile: Profile;
  snapshot: ReplaySnapshot;
}) {
  const chain = dayGrowth(result);
  const { lpPercent, startSlot, endSlot } = dayRetention;
  const volume = volumeResult(result, snapshot, opportunity, {
    retention: lpPercent / 100,
  });
  if (!(chain && volume) || result.capital !== 1000) {
    return null;
  }
  return (
    <details className="growth-check">
      <summary>
        Orca fee growth · <b>{usdAmount(chain.usd)} per $1,000</b>{" "}
        <span>· Compare estimates</span>
      </summary>
      <p>
        {profile} · Fixed $1,000 benchmark for the same 24 hours, using the
        observed {lpPercent}% LP share.
      </p>
      <dl>
        <div>
          <dt>Fabriq estimate</dt>
          <dd>{usdAmount(result.fees)}</dd>
        </div>
        <div>
          <dt>CoinGecko volume</dt>
          <dd>{usdAmount(volume.fees)}</dd>
        </div>
        <div>
          <dt>Orca growth at exit</dt>
          <dd>{usdAmount(chain.usd)}</dd>
        </div>
      </dl>
      <p>
        Orca recorded fee growth inside ticks {chain.lowTick}–{chain.highTick}.
        Scaled to $1,000 of existing liquidity, that’s {chain.sol.toFixed(5)}{" "}
        SOL and {chain.pump.toFixed(2)} PUMP valued at exit. Both estimates add
        new liquidity and value fees as earned.
      </p>
      <p>
        The{" "}
        <a
          href="https://github.com/Q6Crypto/fabriq-longtail/blob/main/apps/longtail/lib/orca-day.json"
          rel="noreferrer"
          target="_blank"
        >
          pool and tick accounts
        </a>{" "}
        at slots {startSlot} and {endSlot} can’t rule out a tick reset in
        between. This comparison doesn’t establish an actual payout.
      </p>
    </details>
  );
}
