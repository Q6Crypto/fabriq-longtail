"use client";
import { CirclePlay, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { marketIndex, time } from "../lib/data";
import { useMarket } from "../lib/use-market";
import { Brand, PortfolioLink } from "./common";
import { DiscoveryPanel } from "./discovery";

const bookmarks = "longtail-stars-v1";

function connectionText(delayed: boolean, connected: boolean) {
  if (delayed) {
    return "Delayed";
  }
  return connected ? "Live" : "Syncing";
}
function useStars() {
  const [stars, update] = useState<string[]>([]);
  useEffect(() => {
    try {
      const list = JSON.parse(localStorage.getItem(bookmarks) ?? "[]");
      if (Array.isArray(list)) {
        update(list);
      }
    } catch {
      update([]);
    }
  }, []);
  function favorite(mint: string) {
    const next = stars.includes(mint)
      ? stars.filter((s) => s !== mint)
      : [...stars, mint];
    update(next);
    try {
      localStorage.setItem(bookmarks, JSON.stringify(next));
    } catch {
      /* Session-only favorites. */
    }
  }
  return { stars, favorite };
}
function useDiscovery() {
  const market = useMarket();
  const { data, error, online } = market;
  const [now, clock] = useState(0);

  const stale = data !== null && now - data.asOf > 90_000;
  const delayed = Boolean(stale || error);
  useEffect(() => {
    const timer = setInterval(() => clock(Date.now()), 5000);
    clock(Date.now());
    return () => clearInterval(timer);
  }, []);
  return {
    ...market,
    delayed,
    status: connectionText(delayed, !!(online && data)),
  };
}
export function Longtail() {
  const { stars, favorite } = useStars();
  const { data, error, refresh, subscribe, delayed, status } = useDiscovery();
  const idx = useMemo(() => (data ? marketIndex(data) : null), [data]);
  return (
    <>
      <header>
        <div className="wrap nav">
          <Brand />
          <div className="connection">
            <Link
              className="portfolio-link discovery-replay"
              href="/example"
              title="Try a replay"
            >
              <CirclePlay aria-hidden size={15} />
              Try a replay
            </Link>
            <PortfolioLink />
            <span
              className={`live ${status === "Live" ? "on" : ""}`}
              title={data ? time(data.asOf) : "Connecting"}
            >
              <i />
              {status}
            </span>
            <button
              aria-label="Refresh market data"
              className="icon"
              onClick={refresh}
              type="button"
            >
              <RefreshCw size={15} />
            </button>
          </div>
        </div>
      </header>
      <main className="wrap">
        {data !== null && idx !== null ? (
          <>
            {Boolean(delayed) && (
              <p className="notice">
                Market updates are delayed. Last index snapshot at{" "}
                {time(data.asOf)}.
              </p>
            )}
            {data.warnings.map((note) => (
              <p className="notice" key={note}>
                {note}
              </p>
            ))}
            <DiscoveryPanel
              favorite={favorite}
              idx={idx}
              stars={stars}
              subscribe={subscribe}
            />
            <footer>
              <span>
                {data.source} · {time(data.asOf)}
              </span>
            </footer>
          </>
        ) : (
          <div aria-live="polite" className="empty">
            <h2>
              {error
                ? "The market index is unavailable"
                : "Loading Fabriq markets…"}
            </h2>
            {Boolean(error) && (
              <>
                <p>Check the Longtail API and its latest index snapshot.</p>
                <button className="outline" onClick={refresh} type="button">
                  Retry
                </button>
              </>
            )}
          </div>
        )}
      </main>
    </>
  );
}
