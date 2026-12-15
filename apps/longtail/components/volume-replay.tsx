import type { SimulationResult } from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { ChevronDown } from "lucide-react";
import {
  feeRate,
  holdingTone,
  nearHold,
  rangePercent,
  tone,
  usd,
  usdAmount,
} from "../lib/data";
import { coverageAtFees, type PairedMove } from "../lib/paired-history";
import { money } from "../lib/pnl-plot";
import { quoteCost } from "../lib/quote-cost";
import type { Reference } from "../lib/replay-sources";
import { dailyCalibration, type RollingInputs } from "../lib/rolling-coverage";
import { compareVolume } from "../lib/rolling-plan";
import { type Opportunity, volumeResult } from "../lib/volume-replay";
import { windowInsight } from "../lib/window-insight";
import { type CapControl, DailyCapInput } from "./daily-cap";
import { RollingSize, type RollingSizeControls } from "./rolling-size";
import "./volume-replay.css";

type Props = {
  sizing?: RollingSizeControls;
  rolling?: RollingInputs;
  paired?: readonly PairedMove[];
  selection: Partial<CapControl> & {
    percent?: number;
    set: (next?: number) => void;
  };
  result: SimulationResult;
  snapshot: ReplaySnapshot;
  exit?: Reference;
  opportunity: Opportunity;
  observations?: { startSlot: number; endSlot: number };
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
type PreviewProps = {
  estimate: NonNullable<ReturnType<typeof volumeResult>>;
  source: string;
  capital: number;
  percent: number;
  tied: boolean;
  reversed: boolean;
  modeled: boolean;
};
function VolumePreview({
  estimate,
  source,
  capital,
  percent,
  tied,
  reversed,
  modeled,
}: PreviewProps) {
  let caption = "See calculation";
  if (tied) {
    caption = "Near tie";
  } else if (reversed) {
    caption = "Verdict differs";
  }
  return (
    <summary aria-live="polite" className="volume-preview">
      <span className="volume-origin">
        <b>{source} check</b>
        <span>
          {estimate.independentExit ? "Volume + exit" : "Volume only"} ·{" "}
          {percent}% LP share{modeled === true && " assumed"}
        </span>
      </span>
      <span>
        LP fees<b>{usdAmount(estimate.fees)}</b>
      </span>
      <span>
        Net P&amp;L<b className={tone(estimate.net)}>{money(estimate.net)}</b>
      </span>
      <span>
        Vs. holding
        <b className={holdingTone(estimate.vsHold, capital)}>
          {money(estimate.vsHold)}
        </b>
      </span>
      <span className="volume-toggle">
        {caption}
        <ChevronDown aria-hidden size={14} />
      </span>
    </summary>
  );
}
function RollingComparison({
  comparison,
}: {
  comparison: NonNullable<ReturnType<typeof compareVolume>>;
}) {
  const { rolling, sensitivity } = comparison;
  const { capUsd, historical, medianActive } = sensitivity;
  return (
    <span className="volume-daily">
      <b>CoinGecko · {rolling.days}-day scenarios</b> · Median time in range{" "}
      {rangePercent(medianActive)}. Both estimates spread volume evenly between
      daily closes using the replay’s average liquidity share.
      <br />
      <b>Capped at {usd(capUsd, true)}/day</b> · {rolling.covered} of{" "}
      {rolling.total} matched or beat holding after costs ({rolling.halfCovered}{" "}
      at half fees). Median vs. holding <b>{money(rolling.medianEdge)}</b>.{" "}
      {windowInsight(rolling.rows).profitable} made money. Median net{" "}
      {money(rolling.medianPnl)}.{" "}
      {rolling.limited !== undefined && (
        <span className="sim-warning">
          At {rolling.limited.percent}% active share, {rolling.limited.covered}{" "}
          of {rolling.total} match or beat holding.
        </span>
      )}
      <br />
      <b>Full daily volume</b> · {historical.covered} of {rolling.total} matched
      or beat holding. Median vs. holding <b>{money(historical.medianEdge)}</b>.{" "}
      {historical.aboveDeposit > 0 && (
        <span className="sim-warning">
          Estimated fees exceed the deposit in {historical.aboveDeposit} of{" "}
          {rolling.total} windows. Actual competition during spikes is unknown.
        </span>
      )}
    </span>
  );
}

function Coverage({
  selection,
  rolling,
  sizing,
  result,
  snapshot,
  paired,
  opportunity,
  percent,
  fees,
}: Pick<
  Props,
  | "result"
  | "snapshot"
  | "paired"
  | "opportunity"
  | "rolling"
  | "sizing"
  | "selection"
> & {
  percent: number;
  fees: number;
}) {
  const coverage =
    paired && opportunity.source === "CoinGecko"
      ? coverageAtFees(result, snapshot, paired, fees)
      : undefined;
  if (!coverage) {
    return null;
  }
  const unknown =
    quoteCost(result, snapshot, opportunity.rate)?.impactUsd === undefined;
  const comparison =
    rolling && opportunity.omittedMinutes === 0
      ? compareVolume(result, snapshot, rolling, {
          volumeUsd: opportunity.volume,
          feeBps: opportunity.rate,
          lpPercent: percent,
          plan: { mode: "capped", dailyLoss: true, cap: selection.cap },
        })
      : undefined;
  const calibration =
    opportunity.omittedMinutes === 0 &&
    dailyCalibration(result, snapshot, {
      volumeUsd: opportunity.volume,
      feeBps: opportunity.rate,
      lpPercent: percent,
    });
  return (
    <>
      {comparison !== undefined && selection.setCap !== undefined && (
        <DailyCapInput
          cap={selection.cap}
          setCap={selection.setCap}
          summary={comparison.sensitivity}
        />
      )}
      <p className="volume-match">
        {calibration !== undefined && calibration !== false && (
          <span className="volume-daily">
            <b>24h model check</b> · Daily closes imply{" "}
            {rangePercent(calibration.active)} in range and{" "}
            {usdAmount(calibration.fees)} in fees. The minute replay gives{" "}
            {rangePercent(result.inRange)} and {usdAmount(result.fees)}.
            Intraday crossings can change the ranking.{" "}
          </span>
        )}
        {comparison !== undefined && (
          <RollingComparison comparison={comparison} />
        )}
        <b>Fixed-fee stress test</b> · Fees and range stay fixed across{" "}
        {coverage.total} earlier {coverage.days}-day CoinGecko price moves. The
        LP matches holding after costs in <b>{coverage.covered}</b> scenarios at{" "}
        {usdAmount(fees)}, and <b>{coverage.halfCovered}</b> at half fees (
        {usdAmount(fees / 2)}). Median fees needed ·{" "}
        <b>{usdAmount(coverage.median)}</b>.
        {coverage.days > 1 && " Windows overlap."}
        {percent === 100 && (
          <span className="sim-warning">
            {" "}
            Gross fees assume no protocol cut.
          </span>
        )}
        {unknown === true && (
          <span className="sim-warning"> Price impact unknown.</span>
        )}
      </p>
      {comparison !== undefined && sizing !== undefined && (
        <RollingSize
          capital={result.capital}
          controls={sizing}
          costUsd={result.costUsd ?? 0}
          report={comparison.rolling}
        />
      )}
    </>
  );
}

export function VolumeReplay({
  rolling,
  sizing,
  selection,
  paired,
  result,
  snapshot,
  opportunity,
  exit,
  observations,
}: Props) {
  const percent = selection.percent ?? opportunity.lpPercent ?? 100;
  const change = selection.set;
  const estimate = volumeResult(result, snapshot, opportunity, {
    retention: percent / 100,
    exit,
  });
  if (!estimate) {
    return null;
  }
  const { source, volume, rate, interval, traded, total, omittedMinutes } =
    opportunity;
  const indexed = result.finalValue - result.holdValue;
  const reversed = indexed * estimate.vsHold < 0;
  const observed = opportunity.lpPercent;
  const tied = nearHold(estimate.vsHold, result.capital);
  return (
    <details aria-label={`${source} volume scenario`} className="volume-replay">
      <VolumePreview
        capital={result.capital}
        estimate={estimate}
        modeled={
          percent !== observed ||
          observations !== undefined ||
          opportunity.schedule !== undefined
        }
        percent={percent}
        reversed={reversed === true && !nearHold(indexed, result.capital)}
        source={source}
        tied={tied}
      />
      <div className="volume-body">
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
        </div>
        <RetentionNote
          fees={estimate.fees}
          indexed={result.fees}
          observations={observations}
          observed={observed}
          percent={percent}
          reset={() => change(undefined)}
          schedule={opportunity.schedule}
        />
        <Coverage
          fees={estimate.fees}
          opportunity={opportunity}
          paired={paired}
          percent={percent}
          result={result}
          rolling={rolling}
          selection={selection}
          sizing={sizing}
          snapshot={snapshot}
        />
        <div className="volume-effects">
          <div>
            <span>Change fees only</span>
            <b className={holdingTone(estimate.feesOnly, result.capital)}>
              {money(estimate.feesOnly)} vs. holding
            </b>
            <span>Break-even share · {threshold(estimate.feesRequired)}</span>
          </div>
          {estimate.independentExit === true && (
            <div>
              <span>Also use {source}’s exit price</span>
              <b className={holdingTone(estimate.vsHold, result.capital)}>
                {money(estimate.vsHold)} vs. holding
              </b>
              <span>Break-even share · {threshold(estimate.required)}</span>
            </div>
          )}
        </div>
        {tied === true && (
          <p className="sim-warning">
            Near tie · This estimate is within 1 bp of holding.
          </p>
        )}
        {reversed === true && (
          <p className="sim-warning">
            {estimate.feesOnly * estimate.vsHold < 0
              ? "The exit price changes the sign of the margin."
              : "The fee assumption changes the sign of the margin."}{" "}
            {estimate.independentExit === true &&
              `The price change contributes ${money(estimate.priceEffect)} vs. holding.`}
          </p>
        )}
        <details>
          <summary>How this estimate differs from indexed fees</summary>
          <p>
            We use {traded} traded candles across {total} complete {interval}{" "}
            intervals. Each candle’s USD volume earns the current fee tier,
            weighted by overlap with the range at the opening quote price and
            your share of the last sampled active liquidity. We assume uniform
            movement in log price. The slider sets the portion available to LPs
            before your individual share. 100% excludes any protocol cut.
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
      </div>
    </details>
  );
}

function RetentionNote({
  schedule,
  observations,
  observed,
  percent,
  fees,
  indexed,
  reset,
}: {
  observations?: Props["observations"];
  schedule?: Opportunity["schedule"];
  observed?: number;
  percent: number;
  fees: number;
  indexed: number;
  reset: () => void;
}) {
  return (
    <>
      {" "}
      <p className="volume-match">
        {observed === undefined ? (
          "Protocol share unknown. 100% assumes no protocol cut."
        ) : (
          <>
            {schedule ? (
              <a href={schedule.href} rel="noreferrer" target="_blank">
                {schedule.venue} assumption ↗
              </a>
            ) : (
              "Orca samples"
            )}{" "}
            · <b>{observed}% to LPs</b>{" "}
            {percent === 100 &&
              observed !== 100 &&
              "Gross fees before the protocol cut. "}
            {percent !== observed && (
              <button onClick={reset} type="button">
                Restore {observed}%
              </button>
            )}{" "}
            ·
          </>
        )}{" "}
        Your fees at {percent}% · {usdAmount(fees)} modeled vs.{" "}
        {usdAmount(indexed)} indexed estimate.
      </p>
      {observations !== undefined && (
        <p>
          Orca recorded {observed}% for LPs at slots {observations.startSlot}{" "}
          and {observations.endSlot}, the start and end of this day. We assume
          the same split between those observations unless you change it.
        </p>
      )}
    </>
  );
}
