import { pct, usdAmount } from "../lib/data";
import type { pairedOutcomes } from "../lib/paired-history";
import { LossCurve } from "./loss-history";

type Results = NonNullable<ReturnType<typeof pairedOutcomes>>;
export type PairedChoice = "tail" | "worst";
export function PairedSizing({
  base,
  book,
  budget,
  selected,
  choose,
}: {
  base: string;
  book: Results;
  budget: number;
  selected: PairedChoice;
  choose: (key: PairedChoice) => void;
}) {
  const { days } = book;
  const row = book[selected];
  const date = new Date(row.day).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  return (
    <div className="paired-sizing">
      <p>
        Apply {base} and SOL returns together over{" "}
        {days === 1 ? "one day" : `${days} days`} to the opening position. Both
        prices use USD closes from CoinGecko.
      </p>
      <div className="stress-shortcuts">
        <button
          aria-pressed={selected === "tail"}
          onClick={() => choose("tail")}
          type="button"
        >
          95th percentile <b>{usdAmount(book.tail.loss)}</b>
        </button>
        <button
          aria-pressed={selected === "worst"}
          onClick={() => choose("worst")}
          type="button"
        >
          Worst {days === 1 ? "day" : "window"}{" "}
          <b>{usdAmount(book.worst.loss)}</b>
        </button>
      </div>
      <div className="paired-breakdown">
        <b>
          {days > 1 && "Ending "}
          {date} UTC
        </b>
        <span>
          {base} {pct(100 * row.base)} · SOL {pct(100 * row.quote)}
        </span>
        <div className="loss-labels">
          <span>
            LP loss<b>{usdAmount(row.loss)}</b>
          </span>
          <span>
            Holding loss<b>{usdAmount(row.holdLoss)}</b>
          </span>
        </div>
        <span>Fees to match holding · {usdAmount(row.breakEvenFees)}</span>
      </div>
      {budget > 0 && (
        <div className="loss-history">
          <div className="loss-title">
            <b>
              {book.total} paired {days === 1 ? "days" : `${days}-day windows`}
            </b>
            <span>{book.exceeded} over budget</span>
          </div>
          <LossCurve
            budget={budget}
            history={{ ...book, worstLoss: book.worst.loss }}
          />
          <div className="loss-labels">
            <span>
              Median loss<b>{usdAmount(book.medianLoss)}</b>
            </span>
            <span>
              Worst loss<b>{usdAmount(book.worst.loss)}</b>
            </span>
          </div>
        </div>
      )}
      <details>
        <summary>How the {days === 1 ? "days" : "windows"} are matched</summary>
        <p>
          We compare UTC closes {days === 1 ? "a day" : `${days} days`} apart in
          this pool and Orca SOL/USDC over the 180 days before entry. Both pools
          must trade every day. The last trades can occur at different times
          within a day.
        </p>
        <p>
          Bars rank separate scenarios by LP loss. Orange marks losses over
          budget. Gains count as zero loss. The 95th percentile uses the first
          rank covering at least 95% of these scenarios.
        </p>
        <p>
          We assume no LP fees, one round trip and unchanged swap costs in basis
          points. Check impact again after resizing. Intraday and future losses
          can be larger.
        </p>
      </details>
    </div>
  );
}
