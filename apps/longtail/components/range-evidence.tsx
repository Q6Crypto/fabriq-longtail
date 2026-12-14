import { dayBook, rangeRanks } from "../lib/day-book";
import { profiles } from "../lib/range-recommendations";
import "./range-evidence.css";

export function RangeEvidence() {
  return (
    <details className="range-evidence">
      <summary>How CoinGecko set the ranges</summary>
      <p>
        Before entry, PUMP last closed at ${dayBook.anchor.toFixed(8)}. We
        measured how many 16-tick steps each five-minute high and low needed on
        either side of that close. {dayBook.count} of 288 candles traded.
      </p>
      <div className="range-coverage">
        {profiles.map((name) => {
          const { count, target, steps } = rangeRanks[name];
          return (
            <div key={name}>
              <b>
                {name} · {target}% target
              </b>
              <span>
                {steps} steps each way · {count} bars fit
              </span>
              <meter
                aria-label={`Pre-entry candles covered by ${name}`}
                max={dayBook.count}
                min="0"
                value={count}
              />
            </div>
          );
        })}
      </div>
      <p>
        These counts describe the prior day. Time in range measures the next day
        using the pool’s actual tick grid and the changing SOL price.
      </p>
    </details>
  );
}
