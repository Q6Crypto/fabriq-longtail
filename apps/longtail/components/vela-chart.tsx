import type {
  Candle,
  ChartInterval,
  SimulationResult,
} from "@fabriq/longtail-contracts";
import type { Vela } from "@luxalgo/vela";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { time, usd } from "../lib/data";
import {
  type CandlePages,
  followHistory,
  type PageState,
  pageBars,
  replaceTail,
} from "../lib/earlier-candles";
import { effectiveBounds, replayQuotes } from "../lib/effective-bounds";
import { paperWindow } from "../lib/paper-chart";
import { paperTime } from "../lib/paper-display";
import { axisPrice } from "../lib/pool-series";
import {
  type ChartTiming,
  lookbackWindow,
  previewClock,
  type ReplayWindow,
  replayCandles,
  replayView,
} from "../lib/replay-window";
import { useSettledMinute } from "../lib/use-settled-minute";
import { PaperChart } from "./paper-chart";
import { mountChart, PositionAxis } from "./position-axis";
import { createBoundsLayer } from "./vela-bounds";
import { type RangeControls, useRangeAxis, VelaRange } from "./vela-range";

const theme = {
  background: "#101013",
  textColor: "#b0b0bf",
  gridColor: "#202025",
  borderColor: "#2b2b32",
  upColor: "#53dfae",
  downColor: "#fb777b",
  fontFamily: "Inter Variable, Arial, sans-serif",
};

export function price(value: number) {
  return value.toLocaleString("en-US", {
    minimumSignificantDigits: 5,
    maximumSignificantDigits: 6,
  });
}

function Legend({ bar }: { bar: Candle }) {
  return (
    <div className={`bar-legend ${bar.close >= bar.open ? "gain" : "loss"}`}>
      <time dateTime={new Date(bar.time).toISOString()}>{time(bar.time)}</time>
      <span>
        O <b>{price(bar.open)}</b>
      </span>
      <span>
        H <b>{price(bar.high)}</b>
      </span>
      <span>
        L <b>{price(bar.low)}</b>
      </span>
      <span>
        C <b>{price(bar.close)}</b>
      </span>
      <span>
        Vol <b>{usd(bar.volume, true)}</b>
      </span>
    </div>
  );
}

type Props = RangeControls & {
  canFit: boolean;
  timing: ChartTiming;
  onFit: (run: ReplayWindow, oldest?: number) => void;
  bars: Candle[];
  interval: ChartInterval;
  address: string;
  style: "candles" | "line";
};
type Feed = CandlePages & {
  interval: ChartInterval;
  emit?: (bar: Candle) => void;
  chart?: Vela;
};

function usePositionWindow({
  paper,
  minutes,
  simulation,
  draft,
  end: pinned,
}: ChartTiming) {
  const preview =
    !(paper || simulation) && pinned === undefined && minutes !== undefined;
  const end = useSettledMinute(preview);
  return useMemo(() => {
    if (paper || minutes === undefined) {
      return;
    }
    return draft ?? simulation ?? lookbackWindow(minutes, pinned ?? end);
  }, [paper, minutes, end, pinned, draft, simulation]);
}

type PositionMarks = ReplayWindow &
  Partial<Pick<SimulationResult, "entryPrice" | "exitPrice">>;
function setPositionMarks(
  chart: Vela,
  interval: ChartInterval,
  run?: PositionMarks
) {
  if (!run) {
    chart.marks.clear();
    return;
  }
  // Vela stacks separate groups on one bar, hiding the second glyph.
  // A shared group shows both initials and keeps both events in the popup.
  const { entry, close } = replayCandles(run, interval);
  const together = entry === close;
  const mark = (
    title: string,
    at: number,
    value: number | undefined,
    glyph: { letter: string; color: string }
  ) => {
    const text =
      value === undefined ? time(at) : `${time(at)} · $${price(value)}`;
    return {
      id: title,
      group: together ? "Entry and close" : title,
      time: at,
      title,
      tooltip: `${title} · ${text}`,
      glyph: together ? { letter: "EX", color: "#b7a8ff" } : glyph,
      content: { text },
    };
  };
  chart.marks.set([
    mark(
      run.entryPrice === undefined ? "Backtest entry" : "Position opened",
      run.start,
      run.entryPrice,
      {
        letter: "E",
        color: "#497fda",
      }
    ),
    mark(
      run.exitPrice === undefined ? "Backtest close" : "Position closed",
      run.end,
      run.exitPrice,
      {
        letter: "X",
        color: "#d65923",
      }
    ),
  ]);
}

function initialRange(bars: Candle[], width: number) {
  const count = Math.max(36, Math.min(150, Math.floor(width / 9)));
  const last = bars.at(-1);
  const previous = bars.at(-2);
  if (!(last && previous)) {
    return;
  }
  return {
    from: bars[Math.max(0, bars.length - count)].time,
    to: last.time + (last.time - previous.time) * Math.ceil(count * 0.055),
  };
}

function windowRange(
  {
    simulation,
    minutes,
    paper,
    end,
    openedAt,
  }: Pick<ChartTiming, "simulation" | "minutes" | "paper" | "end"> & {
    openedAt?: number;
  },
  interval: ChartInterval,
  width: number,
  oldest?: number
) {
  if (minutes === undefined) {
    return;
  }
  const now = Date.now();
  if (paper) {
    return replayView(paperWindow(openedAt, now), interval, width);
  }
  const run =
    simulation ?? lookbackWindow(minutes, end ?? previewClock(now).end);
  if (oldest !== undefined && run.end < oldest) {
    return;
  }
  return replayView(run, interval, width);
}

function changed(a: Candle, b: Candle) {
  return (
    a.open !== b.open ||
    a.close !== b.close ||
    a.high !== b.high ||
    a.low !== b.low ||
    a.volume !== b.volume
  );
}

function updateFeed(feed: Feed, bars: Candle[]) {
  const last = feed.bars.at(-1);
  const closed = feed.bars.at(-2);
  replaceTail(feed, bars);
  if (!(last && feed.chart && feed.emit)) {
    return;
  }
  const corrected = closed && bars.find((bar) => bar.time === closed.time);
  if (corrected && changed(closed, corrected)) {
    // Vela revises closed candles by time, preserving the padding past Close.
    feed.emit({ ...corrected });
  }
  for (const bar of bars) {
    if (
      bar.time > last.time ||
      (bar.time === last.time && changed(last, bar))
    ) {
      feed.emit({ ...bar });
    }
  }
}

function register(chart: Vela, feed: Feed) {
  chart.data.registerProvider("fabriq", {
    getBars(_ticker, _tf, range) {
      return Promise.resolve(pageBars(feed, range));
    },
    getSymbolInfo(ticker) {
      const value = feed.bars.at(-1)?.close ?? 1;
      return Promise.resolve({
        ticker,
        mintick: 10 ** (Math.floor(Math.log10(value)) - 5),
        timezone: "Etc/UTC",
        volume: true,
        ohlc: true,
      });
    },
    subscribe(_ticker, _tf, onBar) {
      feed.emit = onBar;
      return () => {
        if (feed.emit === onBar) {
          feed.emit = undefined;
        }
      };
    },
  });
}

export function VelaChart({
  bars,
  canFit,
  address,
  interval,
  style,
  range,
  onRangeChange,
  timing,
  onFit,
}: Props) {
  const target = useRef<HTMLDivElement>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const feed = useRef<Feed>({ bars, interval, older: [] });
  const [page, setPage] = useState<PageState>("idle");
  const paging = useRef<ReturnType<typeof followHistory>>(undefined);
  const { axis, readAxis } = useRangeAxis();
  const [cursor, seek] = useState<Candle | null>(null);
  const [status, setStatus] = useState<"loading" | ChartInterval | "failed">(
    "loading"
  );
  const failed = status === "failed";
  const mounted = !failed && status !== "loading";
  const ready = status === interval;
  const [layer] = useState(createBoundsLayer);
  const quotes = useMemo(
    () => replayQuotes(timing.snapshot),
    [timing.snapshot]
  );
  const outcome =
    ready &&
    !timing.paper &&
    !timing.draft &&
    range &&
    onRangeChange &&
    timing.overlayResult?.pool === address
      ? timing.overlayResult
      : undefined;
  useLayoutEffect(() => {
    layer.update(effectiveBounds(quotes, outcome));
  }, [layer, quotes, outcome]);
  const { paperPosition } = timing;
  const openedAt = paperPosition?.openedAt;
  const paperPrice = paperPosition?.entryPrice;
  const nextSeries = useEffectEvent((width: number) => ({
    candles: bars,
    visibleRange:
      windowRange({ ...timing, openedAt }, interval, width, bars[0]?.time) ??
      initialRange(bars, width),
  }));
  useEffect(() => {
    const series = feed.current;
    const chart = series.chart;
    if (!(mounted && chart) || series.interval === interval) {
      return;
    }
    let disposed = false;
    const { candles, visibleRange } = nextSeries(
      target.current?.clientWidth ?? 390
    );
    // The replacement is already in memory. Never feed these candles to the
    // outgoing subscription or prepend pages from the previous resolution.
    series.emit = undefined;
    series.interval = interval;
    series.older = [];
    series.bars = candles;
    seek(null);
    setPage("idle");
    chart
      .setMarket({ timeframe: interval, bars: candles.length, visibleRange })
      .then(() => {
        if (!disposed) {
          setStatus(interval);
        }
      })
      .catch(() => {
        if (!disposed) {
          setStatus("failed");
        }
      });
    return () => {
      disposed = true;
    };
  }, [interval, mounted]);
  useEffect(() => {
    const chart = feed.current.chart;
    if (ready && chart) {
      chart.renderer.set("priceStyle", style);
    }
  }, [style, ready]);
  useEffect(() => {
    const chart = feed.current.chart;
    if (!(ready && chart)) {
      return;
    }
    const subscription = followHistory({
      chart,
      feed: feed.current,
      address,
      interval,
      status: setPage,
    });
    paging.current = subscription;
    return () => subscription.destroy();
  }, [ready, address, interval]);
  const { simulation, minutes, paper, end, manual } = timing;
  const position = usePositionWindow(timing);
  useEffect(() => {
    const chart = feed.current.chart;
    if (!(ready && chart)) {
      return;
    }
    if (openedAt !== undefined && paperPrice !== undefined) {
      const text = `${paperTime(openedAt)} · $${price(paperPrice)}`;
      chart.marks.set([
        {
          id: "paper-entry",
          group: "Paper trading",
          title: "Paper position opened",
          tooltip: `Paper entry · ${text}`,
          time: openedAt,
          glyph: { letter: "E", color: "#497fda" },
          content: { text },
        },
      ]);
      return;
    }
    setPositionMarks(chart, interval, position);
  }, [ready, interval, position, openedAt, paperPrice]);
  // Roll the markers independently of fitting. A clock tick or swap must
  // never reset a manually panned chart or reselect its candle interval.
  const fitWindow = useCallback(() => {
    const container = target.current;
    if (!(container && canFit)) {
      return;
    }
    const view = windowRange(
      { simulation, minutes, paper, end, openedAt },
      interval,
      container.clientWidth,
      (feed.current.older[0] ?? feed.current.bars[0])?.time
    );
    if (view) {
      feed.current.chart?.setVisibleRange(view);
    }
  }, [simulation, minutes, paper, end, openedAt, interval, canFit]);
  useEffect(() => {
    const chart = feed.current.chart;
    const container = target.current;
    if (!(ready && chart && container)) {
      return;
    }
    if (!manual) {
      fitWindow();
    }
    let width = container.clientWidth;
    const resize = new ResizeObserver(() => {
      chart.resize();
      if (width !== container.clientWidth) {
        width = container.clientWidth;
        fitWindow();
      }
    });
    resize.observe(container);
    return () => resize.disconnect();
  }, [ready, fitWindow, manual]);
  useEffect(() => {
    if (feed.current.interval === interval) {
      updateFeed(feed.current, bars);
    }
  }, [bars, interval]);

  useEffect(() => {
    const element = target.current;
    if (!element || failed) {
      return;
    }
    const series = feed.current;
    let disposed = false;
    let removeListener: (() => void) | undefined;
    async function mount(container: HTMLDivElement) {
      const vela = await import("@luxalgo/vela");
      if (disposed) {
        return;
      }
      const chart = mountChart(
        vela,
        container,
        {
          symbol: `fabriq:${address}`,
          timeframe: series.interval,
          height: "100%",
          bars: series.older.length + series.bars.length,
          theme,
          formatters: { price: axisPrice },
          live: true,
          volume: true,
          priceAxis: { ticks: readAxis },
          visibleRange: initialRange(series.bars, container.clientWidth),
          animations: window.matchMedia("(prefers-reduced-motion: reduce)")
            .matches
            ? false
            : { intro: false, liveBar: true },
        },
        { axis: timeline, layer }
      );
      series.chart = chart;
      chart.renderer.set("countdown", false);
      register(chart, series);
      await chart.ready();
      if (disposed) {
        return;
      }
      removeListener = chart.renderer.onCrosshairMove(({ ohlc }) =>
        seek(ohlc ? { ...ohlc, volume: ohlc.volume ?? 0 } : null)
      );
      setStatus(series.interval);
    }
    mount(element).catch(() => {
      if (!disposed) {
        setStatus("failed");
      }
    });
    return () => {
      disposed = true;
      removeListener?.();
      series.chart?.destroy();
      series.chart = undefined;
      series.emit = undefined;
    };
  }, [address, failed, readAxis, layer]);
  function fit() {
    const window = paper ? paperWindow(openedAt, Date.now()) : position;
    if (!window) {
      return;
    }
    onFit(window, (feed.current.older[0] ?? feed.current.bars[0])?.time);
    fitWindow();
  }
  const selected = cursor ?? bars.at(-1);
  return (
    <>
      {selected !== undefined && <Legend bar={selected} />}
      <div className="plot">
        <div className="vela-host" ref={target}>
          {paperPosition !== undefined && mounted && (
            <PaperChart
              axis={axis}
              fit={fit}
              interval={interval}
              position={paperPosition}
              ref={timeline}
            />
          )}
          {position !== undefined && mounted && (
            <PositionAxis
              earliest={timing.earliest}
              edit={timing.edit}
              fit={fit}
              interval={interval}
              ref={timeline}
              run={position}
            />
          )}
          {Boolean(mounted) &&
            axis !== undefined &&
            range !== undefined &&
            onRangeChange !== undefined && (
              <VelaRange
                axis={axis}
                effective={outcome?.effectiveRange ?? undefined}
                onRangeChange={onRangeChange}
                range={range}
              />
            )}
        </div>
        {page === "loading" && (
          <output className="history-progress">Loading earlier candles…</output>
        )}
        {page === "error" && (
          <button
            className="history-progress"
            onClick={() => paging.current?.retry()}
            type="button"
          >
            Retry earlier candles
          </button>
        )}
        {status === "loading" && (
          <div className="plot-state">Loading chart…</div>
        )}
        {status === "failed" && (
          <div className="plot-state">
            Chart unavailable
            <button
              className="outline"
              onClick={() => {
                setStatus("loading");
              }}
              type="button"
            >
              Retry
            </button>
          </div>
        )}
      </div>
    </>
  );
}
