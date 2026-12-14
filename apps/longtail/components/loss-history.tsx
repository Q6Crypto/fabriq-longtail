import { usdAmount } from "../lib/data";
import type { stressDistribution } from "../lib/stress-distribution";

type History = NonNullable<ReturnType<typeof stressDistribution>>;

export function LossCurve({
  history,
  budget,
}: {
  history: Pick<History, "total" | "exceeded" | "losses" | "worstLoss">;
  budget: number;
}) {
  const sorted = [...history.losses].sort((a, b) => a - b);
  const { worstLoss, total, exceeded } = history;
  const top = Math.max(0.01, worstLoss);
  const y = (value: number) => 60 - (58 * value) / top;
  const bars = sorted.map(
    (loss, i) =>
      `M${(i * 300) / total},60V${y(loss).toFixed(2)}h${300 / total}V60Z`
  );
  const within = total - exceeded;
  return (
    <svg aria-hidden="true" preserveAspectRatio="none" viewBox="0 0 300 64">
      <path d={bars.slice(0, within).join("")} fill="#3ebca5" />
      <path d={bars.slice(within).join("")} fill="#ff9557" />
      {budget < top && (
        <line
          stroke="#fff"
          strokeDasharray="4 3"
          x1={0}
          x2={300}
          y1={y(budget)}
          y2={y(budget)}
        />
      )}
    </svg>
  );
}

export function LossHistory({
  history,
  budget,
  base,
  select,
  selected,
}: {
  history: History;
  budget: number;
  base: string;
  select: () => void;
  selected: boolean;
}) {
  const {
    medianLoss,
    tailLoss,
    tailDrop,
    tailHoldLoss,
    worstLoss,
    total,
    days,
    exceeded,
  } = history;
  return (
    <div className="loss-history">
      <div className="loss-title">
        <b>
          CoinGecko · {total}{" "}
          {days === 1 ? "daily moves" : `${days}-day windows`}
        </b>
        <span>{exceeded} over budget</span>
      </div>
      <LossCurve budget={budget} history={history} />
      <div className="loss-labels">
        <span>
          Median<b>{usdAmount(medianLoss)}</b>
        </span>
        <span>
          95th percentile<b>{usdAmount(tailLoss)}</b>
        </span>
        <span>
          Worst<b>{usdAmount(worstLoss)}</b>
        </span>
      </div>
      <p>
        At the 95th percentile, {base} fell {(tailDrop * 100).toFixed(2)}%.
        Holding lost {usdAmount(tailHoldLoss)} in that scenario.
      </p>
      <button aria-pressed={selected} onClick={select} type="button">
        {selected ? "Sizing at" : "Size for"} the 95th percentile
      </button>
      <details>
        <summary>How to read these losses</summary>
        <p>
          Each bar applies the drop from the opening price to the lowest price
          over {days === 1 ? "a traded day" : `${days} traded days`} to the same
          deposit. We order bars from smallest to largest loss. Orange bars
          exceed {usdAmount(budget)}. We keep your quote-token shock fixed,
          count costs once and assume no fees. Gains count as zero loss. These
          scenarios cannot predict future odds.
        </p>
      </details>
    </div>
  );
}
