import type { SimulationResult } from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { useState } from "react";
import { feeRate, tone, usd, usdAmount } from "../lib/data";
import { money } from "../lib/pnl-plot";
import type { Reference } from "../lib/replay-sources";
import { type Opportunity, volumeResult } from "../lib/volume-replay";
import "./volume-replay.css";

type Props = {
  result: SimulationResult;
  snapshot: ReplaySnapshot;
  exit?: Reference;
  opportunity: Opportunity;
};

function threshold(required: number) {
  if (required > 1) {
    return "unreachable";
  }
  if (required === 0) {
    return "0%";
  }
  return `${(Math.ceil(required * 1000) / 10).toFixed(1)}%`;
}
export function VolumeReplay({ result, snapshot, opportunity, exit }: Props) {
  const [custom, change] = useState<number>();
  const percent = custom ?? opportunity.lpPercent ?? 100;
  const estimate = volumeResult(result, snapshot, opportunity, {
    retention: percent / 100,
    exit,
  });
  if (!estimate) {
    return null;
  }
  const { source, volume, rate, interval, traded, total, omittedMinutes } =
    opportunity;
  const reversed = (result.finalValue - result.holdValue) * estimate.vsHold < 0;
  const observed = opportunity.lpPercent;
  return (
    <section aria-label={`${source} volume scenario`} className="volume-replay">
      <div className="volume-head">
        <h3>{source} volume scenario</h3>
        <span>
          {usd(volume, true)} traded · {feeRate(rate)} fee tier
        </span>
      </div>
      <p>
        What share of gross fees would LPs need to keep to match holding?
        {omittedMinutes > 0 &&
          ` Excludes fees from ${omittedMinutes} minutes in partial candles.`}
      </p>
      <div className="volume-scenario">
        <label>
          Share kept by LPs <strong>{percent}%</strong>
          <input
            aria-label="Share of gross fees kept by LPs"
            aria-valuetext={`${percent} percent`}
            max={100}
            min={0}
            onChange={(event) => change(event.currentTarget.valueAsNumber)}
            step={
              observed !== undefined && !Number.isInteger(observed) ? 0.01 : 1
            }
            type="range"
            value={percent}
          />
        </label>
        <div aria-live="polite" className="volume-result">
          <span>
            Your fees<b>{money(estimate.fees)}</b>
          </span>
          <span>
            Net P&amp;L
            <b className={tone(estimate.net)}>{money(estimate.net)}</b>
          </span>
          <span>
            Vs. holding
            <b className={tone(estimate.vsHold)}>{money(estimate.vsHold)}</b>
          </span>
        </div>
      </div>
      <p className="volume-match">
        {observed === undefined ? (
          "Protocol share unknown. 100% assumes no protocol cut."
        ) : (
          <>
            Orca samples · <b>{observed}% to LPs</b>{" "}
            {custom !== undefined && custom !== observed && (
              <button onClick={() => change(undefined)} type="button">
                Restore {observed}%
              </button>
            )}{" "}
            ·
          </>
        )}{" "}
        Your fees at {percent}% · {usdAmount(estimate.fees)} modeled vs.{" "}
        {usdAmount(result.fees)} indexed estimate.
      </p>
      <div className="volume-effects">
        <div>
          <span>Change fees only</span>
          <b className={tone(estimate.feesOnly)}>
            {money(estimate.feesOnly)} vs. holding
          </b>
          <span>Break-even share · {threshold(estimate.feesRequired)}</span>
        </div>
        {estimate.independentExit === true && (
          <div>
            <span>Also use {source}’s exit price</span>
            <b className={tone(estimate.vsHold)}>
              {money(estimate.vsHold)} vs. holding
            </b>
            <span>Break-even share · {threshold(estimate.required)}</span>
          </div>
        )}
      </div>
      {reversed === true && (
        <p className="sim-warning">
          {estimate.feesOnly * estimate.vsHold < 0
            ? "The exit price flips the result."
            : "The fee assumption flips the result."}{" "}
          {estimate.independentExit === true &&
            `The price change contributes ${money(estimate.priceEffect)} vs. holding.`}
        </p>
      )}
      <details>
        <summary>How this estimate differs from indexed fees</summary>
        <p>
          We use {traded} traded candles across {total} complete {interval}{" "}
          intervals. Each candle’s USD volume earns the current fee tier,
          weighted by overlap with the range at the opening quote price and your
          share of the last sampled active liquidity. We assume uniform movement
          in log price. The slider sets the portion available to LPs before your
          individual share. 100% excludes any protocol cut.
        </p>
        <p>
          {estimate.independentExit
            ? `The ${source} closing price revalues both sets of exit tokens.`
            : "No traded closing mark was available, so the replay exit price stays fixed."}{" "}
          Token quantities, quote prices and round-trip costs stay fixed.{" "}
          {omittedMinutes > 0 &&
            `Partial edge intervals exclude ${omittedMinutes} minutes of fees.`}
        </p>
      </details>
    </section>
  );
}
