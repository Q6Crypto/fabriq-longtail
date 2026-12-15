"use client";
import {
  type ChartInterval,
  chartIntervals,
  type PoolChart,
  type Token,
} from "@fabriq/ranchlab-contracts";
import {
  ArrowLeft,
  ArrowUpRight,
  ChartCandlestick,
  ChartLine,
  Maximize2,
  Minimize2,
  RefreshCw,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  dex,
  feeRate,
  poolSpacing,
  shortUtcTime,
  time,
  usd,
} from "../lib/data";
import {
  historyInterval,
  lookbackInterval,
  lookbackWindow,
  type ReplayWindow,
  replayInterval,
} from "../lib/replay-window";
import { usePaper } from "../lib/use-paper";
import { usePoolChart } from "../lib/use-pool-chart";
import { Brand, CopyMint, Mark, PortfolioLink, Venue } from "./common";
import { Simulator } from "./lp-simulator";
import { PaperPositions } from "./portfolio";
import { price, VelaChart } from "./vela-chart";

function PoolSymbols({ base, quote }: { base: Token; quote: Token }) {
  return (
    <div className="pool-symbols">
      <Mark size={40} token={base} />
      <Mark size={40} token={quote} />
      <h1>
        {base.symbol} <span>/</span> {quote.symbol}
      </h1>
    </div>
  );
}

function Summary({ data, last }: { data: PoolChart; last?: number }) {
  const { market, baseToken, quoteToken } = data;
  const spacing = poolSpacing(market);
  return (
    <div className="pool-summary">
      <div className="pool-pair">
        <PoolSymbols base={baseToken} quote={quoteToken} />
        <div className="pool-info">
          <span>
            <Venue name={market.dex} />
            {dex(market.dex)}
          </span>
          <span>{feeRate(market.feeBps)} fee</span>
          {spacing !== null && (
            <span>
              {spacing.label} {spacing.value}
            </span>
          )}
        </div>
      </div>
      <div className="pool-stats">
        <div>
          <small>Price (USD)</small>
          <strong>{last ? `$${price(last)}` : "—"}</strong>
        </div>
        <div>
          <small>
            {market.quoteOnlyUsd === undefined
              ? "Liquidity"
              : `${quoteToken.symbol} side only`}
          </small>
          <strong>{usd(market.quoteOnlyUsd ?? market.tvl, true)}</strong>
        </div>
        <div>
          <small>24h volume</small>
          <strong>{usd(market.volume, true)}</strong>
        </div>
        <div>
          <small>24h LP fees</small>
          <strong>{usd(market.fees, true)}</strong>
        </div>
      </div>
    </div>
  );
}

function FeedStatus({
  connected,
  swap,
}: {
  connected: boolean;
  swap?: number;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);
  const live =
    connected &&
    swap !== undefined &&
    swap <= now + 5000 &&
    now - swap < 60_000;
  let label = connected ? "Listening" : "Connecting";
  if (live) {
    label = "Live swaps";
  } else if (!connected && swap) {
    label = "Reconnecting";
  }
  return (
    <span
      className={live ? "live on" : "live"}
      title={
        swap ? `Last pool swap · ${time(swap)}` : "Waiting for live pool swaps"
      }
    >
      <i />
      {label}
    </span>
  );
}

type ChartStatus = {
  message: string;
  refresh?: () => void;
  refreshing: boolean;
};

function ChartMessage({
  message,
  refresh,
  refreshing,
  showing,
}: ChartStatus & { showing?: PoolChart }) {
  return (
    <div aria-live="polite" className={showing ? "chart-notice" : "empty"}>
      {showing ? (
        <span>
          {message} Showing {showing.interval} history as of{" "}
          {shortUtcTime(showing.fetchedAt)} UTC.
        </span>
      ) : (
        <h2>{message}</h2>
      )}
      {refresh !== undefined && (
        <button
          className={showing ? undefined : "outline"}
          disabled={refreshing}
          onClick={refresh}
          type="button"
        >
          {refreshing ? "Retrying…" : "Retry"}
        </button>
      )}
    </div>
  );
}

function PoolFallback({
  address,
  positionId,
  ...status
}: ChartStatus & { address: string; positionId?: string }) {
  const book = usePaper();
  const saved = book.positions.find(
    (p) => p.pool === address && p.closedAt === null
  );
  return (
    <>
      {saved ? (
        <div className="pool-summary pool-fallback">
          <div className="pool-pair">
            <PoolSymbols base={saved.base} quote={saved.quote} />
            <div className="pool-info">
              <span>
                <Venue name={saved.dex} />
                {dex(saved.dex)}
              </span>
              <span>Paper trading · Saved in this browser</span>
            </div>
          </div>
          <ChartMessage {...status} />
        </div>
      ) : (
        <ChartMessage {...status} />
      )}
      {!saved && Boolean(book.error) && (
        <p className="paper-warning" role="alert">
          {book.error}
        </p>
      )}
      <PaperPositions
        book={book}
        pool={address}
        selectedId={positionId}
        showLast
      />
    </>
  );
}

function ChartAttribution({ source }: Pick<PoolChart, "source">) {
  const coinGecko = source === "CoinGecko";
  return (
    <a
      className="chart-attribution"
      href={
        coinGecko
          ? "https://www.coingecko.com/en/api"
          : "https://www.geckoterminal.com/"
      }
      rel="noopener noreferrer"
      target="_blank"
    >
      Powered by {coinGecko ? "CoinGecko API" : "GeckoTerminal"}
      <ArrowUpRight aria-hidden="true" size={13} />
    </a>
  );
}

function Source({ data, lastSwap }: { data: PoolChart; lastSwap?: number }) {
  return (
    <footer className="chart-source">
      <span>Pool data by Fabriq</span>
      <span>
        {lastSwap
          ? `Last swap ${time(lastSwap)}`
          : `History as of ${time(data.fetchedAt)}`}
      </span>
    </footer>
  );
}

function ChartTools({
  interval,
  pending,
  choose,
  expanded,
  expand,
  line,
  setLine,
}: {
  interval: ChartInterval;
  pending?: ChartInterval;
  choose: (value: ChartInterval) => void;
  expanded: boolean;
  expand: (value: boolean) => void;
  line: boolean;
  setLine: (value: boolean) => void;
}) {
  const chartLabel = line ? "Show candles" : "Show line chart";
  const expandLabel = expanded ? "Exit full screen" : "Full screen";

  return (
    <div className="chart-tools">
      <fieldset aria-label="Candle interval" className="chart-intervals">
        {chartIntervals.map((item) => (
          <button
            aria-busy={pending === item}
            aria-pressed={interval === item}
            key={item}
            onClick={() => choose(item)}
            type="button"
          >
            {item.replace("d", "D")}
          </button>
        ))}
      </fieldset>
      <div className="view-controls">
        <button
          aria-label={chartLabel}
          className="icon"
          onClick={() => setLine(!line)}
          title={chartLabel}
          type="button"
        >
          {line ? <ChartCandlestick size={17} /> : <ChartLine size={17} />}
        </button>
        <button
          aria-label={expandLabel}
          className="icon"
          onClick={() => expand(!expanded)}
          title={expandLabel}
          type="button"
        >
          {expanded ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
        </button>
      </div>
    </div>
  );
}

function useExpanded() {
  const [expanded, expand] = useState(false);
  useEffect(() => {
    if (!expanded) {
      return;
    }
    function exitOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        expand(false);
      }
    }
    document.addEventListener("keydown", exitOnEscape);
    return () => document.removeEventListener("keydown", exitOnEscape);
  }, [expanded]);

  return [expanded, expand] as const;
}
function ExpandedTitle({
  history,
  close,
}: {
  history: PoolChart;
  close?: number;
}) {
  return (
    <div className="expanded-title">
      <strong>
        {history.baseToken.symbol} / {history.quoteToken.symbol}
      </strong>{" "}
      · {dex(history.market.dex)}{" "}
      {close !== undefined && <b>${price(close)}</b>}
    </div>
  );
}

export function PoolPage({
  setup,
  address,
  paper,
  positionId,
}: {
  address: string;
  paper: boolean;
  positionId?: string;
  setup: string;
}) {
  const panel = useRef<HTMLElement>(null);
  const [interval, choose] = useState<ChartInterval>("15m");
  const [lookback, setLookback] = useState<number>();
  const fitLookback = useCallback((minutes: number, end?: number) => {
    const now = Date.now();
    const preview = lookbackWindow(minutes, end ?? now);
    setLookback(minutes);
    const next = lookbackInterval(preview, panel.current?.clientWidth ?? 390);
    choose(historyInterval(next, preview, now));
  }, []);
  function fitReplay(run: ReplayWindow, oldest?: number) {
    const width = panel.current?.clientWidth ?? 390;
    const now = Date.now();
    choose((current) => {
      const next = replayInterval(current, run, width);
      if (oldest !== undefined && oldest <= run.start && next === current) {
        return current;
      }
      return historyInterval(next, run, now);
    });
  }
  const [line, setLine] = useState(false);
  const [expanded, expand] = useExpanded();
  const {
    history,
    bars,
    error,
    refresh,
    refreshing,
    connected,
    lastSwap,
    tick,
  } = usePoolChart(address, interval);
  const close = bars.at(-1)?.close ?? history?.bars.at(-1)?.close;
  const retry = error ? refresh : undefined;
  const switching = history?.interval !== interval;
  const warning = switching ? `${interval} candles unavailable.` : error;
  const pending = switching && !error ? interval : undefined;
  const style = line ? "line" : "candles";
  return (
    <>
      <header inert={expanded}>
        <div className="wrap nav">
          <Brand />
          <div className="connection">
            <PortfolioLink />
            {history !== null && (
              <FeedStatus connected={connected} swap={lastSwap} />
            )}
            <button
              aria-label="Refresh pool data"
              className="icon"
              disabled={refreshing}
              onClick={refresh}
              type="button"
            >
              <RefreshCw size={15} />
            </button>
          </div>
        </div>
      </header>
      <main className="wrap pool-page">
        <div className="pool-nav" inert={expanded}>
          <Link className="text-link" href="/">
            <ArrowLeft size={16} /> Discovery
          </Link>
          <CopyMint value={address} />
        </div>
        {history ? (
          <>
            {!expanded && <Summary data={history} last={close} />}
            {!expanded && history.market.quoteOnlyUsd !== undefined && (
              <p className="reserve-note">
                Imbalanced reserves. {history.quoteToken.symbol} represents less
                than 1% of the reported pool value. Only the quote reserve is
                shown. Available trading depth can be smaller.
              </p>
            )}
            <Simulator
              bars={bars}
              chart={(range, onRangeChange, timing, summary) => (
                <section
                  aria-label="Pool price chart"
                  className={expanded ? "chart-panel expanded" : "chart-panel"}
                  ref={panel}
                >
                  {Boolean(expanded) && (
                    <ExpandedTitle close={close} history={history} />
                  )}
                  <ChartTools
                    choose={choose}
                    expand={expand}
                    expanded={expanded}
                    interval={history.interval}
                    line={line}
                    pending={pending}
                    setLine={setLine}
                  />
                  {summary}
                  {bars.length > 0 ? (
                    <>
                      <VelaChart
                        address={address}
                        bars={bars}
                        canFit={
                          !switching &&
                          (timing.paper ||
                            timing.manual ||
                            timing.simulation !== undefined ||
                            timing.minutes === lookback)
                        }
                        interval={history.interval}
                        onFit={fitReplay}
                        onRangeChange={onRangeChange}
                        range={range}
                        style={style}
                        timing={timing}
                      />
                      <ChartAttribution source={history.source} />
                      {Boolean(error) && (
                        <ChartMessage
                          message={warning}
                          refresh={retry}
                          refreshing={refreshing}
                          showing={history}
                        />
                      )}
                    </>
                  ) : (
                    <ChartMessage
                      message={error || "No trades for this interval yet."}
                      refresh={retry}
                      refreshing={refreshing}
                    />
                  )}
                </section>
              )}
              data={history}
              expanded={expanded}
              initialPaper={paper}
              initialPosition={positionId}
              key={history.pool}
              last={close}
              onLookback={fitLookback}
              onReplay={fitReplay}
              setup={setup}
              tick={tick}
            />
            {!expanded && <Source data={history} lastSwap={lastSwap} />}
          </>
        ) : (
          <PoolFallback
            address={address}
            message={error || "Loading chart…"}
            positionId={positionId}
            refresh={retry}
            refreshing={refreshing}
          />
        )}
      </main>
    </>
  );
}
