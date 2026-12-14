import type { TokenTopPools } from "@fabriq/longtail-contracts";
import { ArrowUpRight } from "lucide-react";
import { useEffect, useState } from "react";
import { shortUtcTime, time } from "../lib/data";
import { discoveryRanking } from "../lib/discovery-ranking";
import "./discovery-ranking.css";

// PoolList mounts only for the expanded mint. Keep the same lookup address
// when live volumes reorder its pools or the quote filter changes.
export function useDiscoveryRanking(
  pool: string,
  base: string,
  restored?: TokenTopPools
) {
  const [seed] = useState(pool);
  const [ranking, setRanking] = useState<TokenTopPools | null | undefined>(
    () =>
      restored?.base === base && Date.now() - restored.asOf < 300_000
        ? restored
        : undefined
  );
  useEffect(() => {
    if (ranking !== undefined) {
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const result = await discoveryRanking(
        seed,
        base,
        controller.signal
      ).catch(() => null);
      if (!controller.signal.aborted) {
        setRanking(result);
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [seed, base, ranking]);
  return { ranking, retry: () => setRanking(undefined) };
}

export function DiscoveryRanking({
  count,
  matches,
  ranking,
  ranked,
  choose,
  retry,
}: ReturnType<typeof useDiscoveryRanking> & {
  count: number;
  matches: number;
  ranked: boolean;
  choose: (value: boolean) => void;
}) {
  if (!ranking) {
    return (
      <output className="discovery-ranking">
        {ranking === null ? (
          <>
            Top pools unavailable{" "}
            <button onClick={retry} type="button">
              Retry
            </button>
          </>
        ) : (
          "Checking top pools…"
        )}
      </output>
    );
  }
  const { source, asOf } = ranking;
  const gecko = source === "CoinGecko";
  return (
    <div className="discovery-ranking">
      {matches > 0 ? (
        <fieldset aria-label="Pool ranking and market data">
          <button
            aria-pressed={!ranked}
            onClick={() => choose(false)}
            type="button"
          >
            Fabriq · {count}
          </button>
          <button
            aria-pressed={ranked}
            onClick={() => choose(true)}
            type="button"
          >
            {source} · {matches}
          </button>
        </fieldset>
      ) : (
        <span>No matching top pools</span>
      )}
      <span>
        <a
          href={
            gecko
              ? "https://www.coingecko.com/en/api"
              : "https://www.geckoterminal.com/"
          }
          rel="noopener noreferrer"
          target="_blank"
        >
          Powered by {source}
          {gecko ? " API" : ""} <ArrowUpRight aria-hidden size={12} />
        </a>{" "}
        ·{" "}
        <time dateTime={new Date(asOf).toISOString()} title={time(asOf)}>
          {shortUtcTime(asOf)} UTC
        </time>
      </span>
    </div>
  );
}
