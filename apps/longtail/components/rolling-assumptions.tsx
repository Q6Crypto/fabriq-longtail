import type { FeeCases } from "../app/example/fee-coverage";
import { usd, usdAmount } from "../lib/data";
import { money } from "../lib/pnl-plot";
import type { VolumeMode } from "../lib/rolling-plan";
import "./rolling-assumptions.css";

export type RollingControls = {
  setMode: (mode: VolumeMode) => void;
  setKeepRange: (keep: boolean) => void;
};

const choices = ["capped", "historical"] as const;

export function RollingAssumptions({
  current,
  setMode,
  setKeepRange,
}: RollingControls & { current: FeeCases[number] }) {
  const {
    rolling: r,
    sensitivity: s,
    plan: { fit },
    profile,
  } = current;
  if (!(r && s)) {
    return null;
  }
  const flips = s.capped.medianEdge < 0 && s.historical.medianEdge > 0;
  return (
    <>
      <div className="rolling-fit">
        <span>
          <b>
            {profile} · {usd(s.range.low)} – {usd(s.range.high)}
          </b>{" "}
          {fit
            ? `from ${fit.count} × ${fit.interval} pre-entry candles`
            : "from the 24h replay"}
        </span>
        {r.days > 1 && (
          <fieldset aria-label="Range history" className="rolling-switch">
            <button
              aria-pressed={!!fit}
              onClick={() => setKeepRange(false)}
              type="button"
            >
              {r.days}d fit
            </button>
            <button
              aria-pressed={!fit}
              onClick={() => setKeepRange(true)}
              type="button"
            >
              Keep 24h range
            </button>
          </fieldset>
        )}
      </div>
      <div className="volume-choice">
        <div>
          <h3>
            {flips
              ? "The median flips with volume."
              : "How much does volume matter?"}
          </h3>
          <span>Median vs. holding · {profile}</span>
        </div>
        {choices.map((mode) => (
          <button
            aria-pressed={s.mode === mode}
            key={mode}
            onClick={() => setMode(mode)}
            type="button"
          >
            <span>
              {mode === "capped"
                ? `Daily cap ${usd(s.capUsd, true)}`
                : "Full volume"}
            </span>
            <strong>{money(s[mode].medianEdge)}</strong>
            <small>
              {s[mode].covered}/{r.total} matched or beat holding
            </small>
          </button>
        ))}
      </div>
      <p className="volume-explain">
        Only volume up to the replay’s daily average earns fees under the cap.
        It affects {s.clippedDays} of {s.volumeDays} days. Median volume was{" "}
        {usd(s.medianVolume, true)}, peaking at {usd(s.peakVolume, true)}. Both
        estimates assume the same competition.
      </p>
    </>
  );
}

export function PeakWarning({ current }: { current: FeeCases[number] }) {
  const s = current.sensitivity;
  if (!s) {
    return null;
  }
  const { aboveDeposit, peakFees } = s[s.mode];
  if (!aboveDeposit) {
    return null;
  }
  return (
    <p className="rolling-cap">
      <b>
        Uncertain fees · {aboveDeposit} amber{" "}
        {aboveDeposit === 1 ? "bar" : "bars"}
      </b>{" "}
      · Estimated fees exceed the {usdAmount(current.capital)} deposit and reach{" "}
      {usdAmount(peakFees)}. We don’t know how much liquidity competed for these
      spikes.
    </p>
  );
}
