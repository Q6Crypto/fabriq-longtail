import type { SimulationResult } from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { feeRate, usdAmount } from "../lib/data";
import { quoteCost } from "../lib/quote-cost";
import type { FormValues } from "../lib/simulation";
import "./swap-check.css";

type SwapFields = Pick<FormValues, "swapBps" | "overhead" | "swapOrigin">;
type Props = {
  quote: string;
  fields: SwapFields;
  feeBps: number | null;
  snapshot?: ReplaySnapshot;
  result: SimulationResult;
  edit: (
    patch: Partial<Pick<FormValues, "capital" | "swapBps" | "swapOrigin">>
  ) => void;
};
function limitedLeg(entry: boolean, exit: boolean) {
  if (entry && exit) {
    return "Both swaps reach";
  }
  return entry ? "The entry swap reaches" : "The exit swap reaches";
}

function outdated(origin: SwapFields["swapOrigin"], result: SimulationResult) {
  if (
    origin &&
    (origin.start !== result.start ||
      origin.end !== result.end ||
      origin.low !== result.range?.low ||
      origin.high !== result.range?.high ||
      origin.capital !== result.capital)
  ) {
    return origin;
  }
}
function budgetRate(swapUsd: number | undefined, capital: number) {
  return swapUsd === undefined
    ? undefined
    : Math.ceil((swapUsd / capital) * 1_000_000) / 100;
}
export function SwapCheck({
  quote,
  fields,
  feeBps,
  snapshot,
  result,
  edit,
}: Props) {
  if (!snapshot || feeBps === null || result.model !== "concentrated") {
    return null;
  }
  const cost = quoteCost(result, snapshot, feeBps);
  const current = Number(fields.swapBps || 0);
  const stale = outdated(fields.swapOrigin, result);
  if (!cost) {
    return (
      <p className="swap-unavailable">
        Price impact unavailable. The replay assumes {current} bps.
        {stale !== undefined && " That estimate came from a different setup."}
      </p>
    );
  }
  const { entryLimited, exitLimited, limitUsd, swapUsd, impactUsd } = cost;
  const fixed = Number(fields.overhead || 0);
  const rate = budgetRate(swapUsd, result.capital);
  const canResize =
    limitUsd >= 0.01 && fixed + (limitUsd * current) / 10_000 <= limitUsd;
  return (
    <div className="swap-check">
      {stale !== undefined && rate !== current && (
        <output className="swap-limited">
          <b>
            Previous estimate · {current} bps for {usdAmount(stale.capital)}.
            Review the swap cost.
          </b>
        </output>
      )}
      {rate === undefined ||
      impactUsd === undefined ||
      swapUsd === undefined ? (
        <div className="swap-limited">
          <span>
            <b>Price impact unknown.</b> {limitedLeg(entryLimited, exitLimited)}{" "}
            the next tick on the {quote} route. Results assume {current} bps.
          </span>
          {canResize === true && (
            <button
              onClick={() => edit({ capital: limitUsd.toFixed(2) })}
              type="button"
            >
              Try {usdAmount(limitUsd)}
            </button>
          )}
        </div>
      ) : (
        <div>
          <span>
            Swap via {quote} · <b>{usdAmount(swapUsd)}</b> including{" "}
            {usdAmount(impactUsd)} in price impact
          </span>
          <button
            disabled={
              current === rate ||
              fixed + (result.capital * rate) / 10_000 > result.capital
            }
            onClick={() =>
              edit({
                swapBps: String(rate),
                swapOrigin: {
                  capital: result.capital,
                  low: result.range?.low,
                  high: result.range?.high,
                  start: result.start,
                  end: result.end,
                },
              })
            }
            type="button"
          >
            {current === rate ? "Using" : "Use"} {rate} bps
          </button>
        </div>
      )}
      <details>
        <summary>How the swap estimate works</summary>
        <p>
          Start and finish in {quote}. Buy the required base tokens at entry and
          sell the withdrawn base tokens at close in this pool. The estimate
          uses the {feeRate(feeBps)} fee tier and sampled active liquidity at
          both ends.
        </p>
        <p>
          We stop at the first possible change in liquidity.{" "}
          {limitUsd >= 0.01
            ? `For this range, deposits up to ${usdAmount(limitUsd)} stay inside both tick intervals.`
            : "Even the minimum deposit reaches a tick."}{" "}
          Other routes may cost less. Swaps are priced separately from the
          historical path.
        </p>
        <p>
          Applying the rate replaces your swap budget, rounded up to 0.01 bp.
          The fixed cost stays separate. All comparisons use the same budget and
          holding assumes no swaps. Recheck the rate after edits.
        </p>
      </details>
    </div>
  );
}
