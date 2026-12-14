import type { PoolCandles } from "@fabriq/longtail-contracts";
import { CircleHelp } from "lucide-react";
import { useId, useState } from "react";
import { shortUtcTime, usd } from "../lib/data";
import {
  type Profile,
  profiles,
  type Recommendations,
} from "../lib/range-recommendations";
import { duration } from "../lib/simulation";
import type { useRangeRecommendations } from "../lib/use-range-recommendations";

type Props = ReturnType<typeof useRangeRecommendations> & {
  choose: (profile?: Profile) => void;
  profile?: Profile;
  source: PoolCandles["source"];
  paper: boolean;
};

function Widths({
  book,
  profile,
  choose,
}: Pick<Props, "book" | "profile" | "choose">) {
  return (
    <div className="range-options">
      {profiles.map((name) => {
        const band = book?.bands[name];
        const active = profile === name;
        return (
          <button
            aria-pressed={active}
            disabled={!band}
            key={name}
            onClick={() => choose(name)}
            title={band ? `$${band.low} – $${band.high}` : ""}
            type="button"
          >
            {name}
            <span>{band ? `${(100 * band.width).toFixed(2)}% wide` : "—"}</span>
          </button>
        );
      })}
    </div>
  );
}

function Method({ book, paper }: { book?: Recommendations; paper: boolean }) {
  return (
    <div className="range-method">
      {book !== undefined && (
        <strong>
          {book.count} traded candles · {shortUtcTime(book.asOf)} UTC
        </strong>
      )}
      <p>
        {paper
          ? "We use the previous day of completed candles."
          : "We match the backtest length with completed candles before entry, using at least three hours."}{" "}
        Width is the gap between bounds as a percentage of the last traded close
        {book ? ` ($${book.anchor.toPrecision(6)})` : ""}.
      </p>
      <p>
        Conservative, Balanced and Aggressive aim to cover 90%, 70% and 40% of
        those candles, including wicks. Tighter ranges concentrate liquidity but
        can stop earning fees sooner. Past coverage cannot predict returns.
      </p>
    </div>
  );
}

export function RangePresets(props: Props) {
  const { profile, book, paper, choose, retry, status } = props;
  const [explain, toggle] = useState(false);
  const id = useId();
  const gecko = (book?.source ?? props.source) === "CoinGecko";
  return (
    <fieldset aria-label="Range presets" className="range-presets">
      <div className="sim-label">
        <button
          aria-controls={id}
          aria-expanded={explain}
          onClick={() => toggle(!explain)}
          type="button"
        >
          Range presets <CircleHelp aria-hidden size={13} />
        </button>
        <span>
          Powered by{" "}
          <a
            href={
              gecko
                ? "https://www.coingecko.com/en/api"
                : "https://www.geckoterminal.com"
            }
            rel="noreferrer"
            target="_blank"
          >
            {gecko ? "CoinGecko API" : "GeckoTerminal"}
          </a>
        </span>
      </div>
      <div hidden={!explain} id={id}>
        <Method book={book} paper={paper} />
      </div>
      <Widths book={book} choose={choose} profile={profile} />
      <div aria-live="polite" className="range-note">
        {status === "loading" && "Reading pre-entry candles…"}
        {status === "idle" && "Choose a valid lookback."}
        {status === "unavailable" && (
          <>
            Candle history unavailable.{" "}
            <button onClick={retry} type="button">
              Retry
            </button>
          </>
        )}
        {status === "insufficient" && "Too little recent trading before entry."}
        {book !== undefined && (
          <span>
            {book.count} × {book.interval} ·{" "}
            {paper ? "Last 24h" : `${duration(book.windowMinutes)} prior`}
            {profile !== undefined && ` · Ref ${usd(book.anchor)}`}
          </span>
        )}
        {profile !== undefined && !book && (
          <button onClick={() => choose()} type="button">
            Use custom
          </button>
        )}
      </div>
    </fieldset>
  );
}
