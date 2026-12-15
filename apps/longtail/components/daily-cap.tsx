import { useState } from "react";
import { usdAmount } from "../lib/data";
import {
  type DailyCap,
  maxDailyCap,
  type Sensitivity,
  validCap,
} from "../lib/rolling-plan";
import "./daily-cap.css";

export type CapControl = { cap?: DailyCap; setCap: (cap?: DailyCap) => void };

function CapNumber({
  amount,
  setCap,
}: {
  amount?: number;
  setCap: CapControl["setCap"];
}) {
  const [draft, edit] = useState<string>();
  const invalid =
    draft !== undefined && (draft === "" || !validCap(Number(draft)));
  return (
    <label className="cap-amount">
      Daily cap ($)
      <input
        aria-invalid={invalid}
        aria-label="Daily volume cap (USD)"
        inputMode="decimal"
        max={maxDailyCap}
        min={0}
        onBlur={() => edit(undefined)}
        onChange={(e) => {
          edit(e.currentTarget.value);
          const n = e.currentTarget.valueAsNumber;
          if (validCap(n)) {
            setCap(n);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.currentTarget.blur();
          }
        }}
        placeholder="No cap"
        step="0.01"
        type="number"
        value={draft ?? (amount === undefined ? "" : Number(amount.toFixed(2)))}
      />
    </label>
  );
}

// Concentrate slider travel near the ordinary daily turnover of thin pools,
// where a single launch day can dwarf the rest of the volume history.
export function DailyCapInput({
  cap,
  setCap,
  summary,
}: { summary: Sensitivity } & CapControl) {
  const { capUsd, peakVolume, mode } = summary;
  const max = Math.min(maxDailyCap, Math.max(1, Math.ceil(peakVolume)));
  const historical = mode === "historical";
  const amount = historical ? undefined : capUsd;
  const current = historical ? max : Math.min(max, capUsd);
  return (
    <div className="cap-control">
      <div className="cap-settings">
        <CapNumber amount={amount} setCap={setCap} />
        <input
          aria-label="Adjust daily volume cap"
          aria-valuetext={historical ? "Full volume" : usdAmount(capUsd)}
          max="1000"
          min="0"
          onChange={(e) =>
            setCap(
              Number(
                (max * (e.currentTarget.valueAsNumber / 1000) ** 3).toFixed(2)
              )
            )
          }
          step="1"
          type="range"
          value={Math.round(Math.cbrt(current / max) * 1000)}
        />
        <div className="cap-options">
          <button
            aria-pressed={!historical && cap === undefined}
            onClick={() => setCap(undefined)}
            type="button"
          >
            Replay average
          </button>
          <button
            aria-pressed={!historical && cap === "median"}
            onClick={() => setCap("median")}
            type="button"
          >
            Median day
          </button>
        </div>
      </div>
      <p>
        {historical
          ? "Full volume uses every day’s turnover. Edit the cap to limit it."
          : `The cap limits fees on ${summary.clippedDays} of ${summary.volumeDays} days.`}{" "}
        {!historical &&
          cap === undefined &&
          " The replay average is an assumption."}{" "}
        Both use the same competing liquidity.
      </p>
    </div>
  );
}
