"use client";

import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ChartCandlestick,
  HardDrive,
  Layers3,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { dex, short, time, tone, usd } from "../lib/data";
import type { PaperView } from "../lib/paper";
import {
  paperChange,
  paperFees,
  paperReturn,
  paperTime,
} from "../lib/paper-display";
import { type PaperBook, usePaper } from "../lib/use-paper";
import { Brand, Mark } from "./common";
import { PaperAlerts } from "./paper-alerts";
import "./portfolio.css";

function price(n: number) {
  return `$${n.toLocaleString("en-US", { maximumSignificantDigits: 7 })}`;
}

function Totals({ open, closed }: { open: PaperView[]; closed: PaperView[] }) {
  const value = open.reduce((sum, p) => sum + p.value, 0);
  const deposit = open.reduce((sum, p) => sum + p.capital, 0);
  const floating = open.reduce((sum, p) => sum + p.pnl, 0);
  const realized = closed.reduce((sum, p) => sum + p.pnl, 0);
  const fees = [...open, ...closed].reduce((sum, p) => sum + p.fees, 0);
  return (
    <section aria-label="Paper trading totals" className="panel paper-totals">
      <div>
        <small>Open value</small>
        <strong>{usd(value)}</strong>
        <small>{usd(deposit)} deposited</small>
      </div>
      <div>
        <small>Unrealized P&amp;L</small>
        <strong className={tone(floating)}>{paperChange(floating)}</strong>
        <small>{open.length} open</small>
      </div>
      <div>
        <small>Realized P&amp;L</small>
        <strong className={tone(realized)}>{paperChange(realized)}</strong>
        <small>{closed.length} closed</small>
      </div>
      <div>
        <small>Total P&amp;L</small>
        <strong className={tone(floating + realized)}>
          {paperChange(floating + realized)}
        </strong>
        <small>Includes {paperFees(fees)} in est. fees</small>
      </div>
    </section>
  );
}

function chartHref(p: PaperView) {
  const path = `/pool/${p.pool}?mode=paper`;
  return p.closedAt === null
    ? `${path}&position=${encodeURIComponent(p.id)}`
    : path;
}

function Pair({ p }: { p: PaperView }) {
  return (
    <Link
      className="paper-pair"
      href={chartHref(p)}
      prefetch={false}
      title={p.pool}
    >
      <span className="paper-logos">
        <Mark size={29} token={p.base} />
        <Mark size={25} token={p.quote} />
      </span>
      <span>
        <strong>
          {p.base.symbol} / {p.quote.symbol}{" "}
          <ArrowUpRight aria-hidden size={13} />
        </strong>
        <small>
          {dex(p.dex)} · <span className="paper-address">{short(p.pool)}</span>
        </small>
      </span>
    </Link>
  );
}

function Timestamp({ ms }: { ms: number }) {
  const iso = new Date(ms).toISOString();
  return (
    <time dateTime={iso}>
      {iso.slice(0, 10)}
      <small>{iso.slice(11, 19)} UTC</small>
    </time>
  );
}

function Range({ p }: { p: PaperView }) {
  const state = p.inRange ? "In range" : "Out of range";
  if (!p.range) {
    return "Full range";
  }
  return (
    <>
      <span className={p.inRange ? "gain" : "paper-warning"}>{state}</span>
      <small>
        {price(p.range.low)} – {price(p.range.high)}
      </small>
    </>
  );
}

function MarkPrice({ p }: { p: PaperView }) {
  return (
    <td
      data-label={p.closedAt === null ? "Mark price" : "Exit price"}
      title={`As of ${time(p.markedAt)}`}
    >
      {p.status === "live" && (
        <span aria-label="Live" className="paper-live" role="img" />
      )}
      {price(p.price)}
      <small>Entry {price(p.entryPrice)}</small>
      {p.status === "delayed" && (
        <small className="paper-warning">Delayed · {time(p.markedAt)}</small>
      )}
      {p.status === "syncing" && (
        <small className="paper-warning">Syncing…</small>
      )}
    </td>
  );
}

function Confirm({
  p,
  book,
  cancel,
}: {
  p: PaperView;
  book: PaperBook;
  cancel: () => void;
}) {
  return (
    <div className="paper-confirm">
      <div>
        <b>
          Close {p.base.symbol} / {p.quote.symbol}?
        </b>
        {p.status === "delayed" ? (
          <small className="paper-warning">
            Price delayed. Closing uses the last mark of {price(p.price)} from{" "}
            {time(p.markedAt)}.
          </small>
        ) : (
          <small>This locks in the paper P&amp;L at the latest mark.</small>
        )}
        {p.provisionalFees > 0 && (
          <small className="paper-warning">
            Closing now keeps {paperFees(p.provisionalFees)} in provisional fees
            from the pool’s TVL and 24h fee rate. Later fee updates won’t revise
            this amount.
          </small>
        )}
        {Boolean(p.incomplete) && (
          <small className="paper-warning">Fee history is incomplete.</small>
        )}
      </div>
      <button
        className="outline"
        disabled={book.busy}
        onClick={cancel}
        type="button"
      >
        Cancel
      </button>
      <button
        className="primary"
        disabled={book.busy || p.status === "syncing"}
        onClick={() => book.close(p.id)}
        type="button"
      >
        Confirm close
      </button>
    </div>
  );
}

type ChartSelection = {
  onChart: (id: string) => void;
  selectedId?: string;
};

function ChartAction({ p, chart }: { p: PaperView; chart?: ChartSelection }) {
  const label = `Chart for ${p.base.symbol} / ${p.quote.symbol} position opened ${paperTime(p.openedAt)}`;
  const content = (
    <>
      <ChartCandlestick aria-hidden size={14} /> Chart
    </>
  );
  if (!chart) {
    return (
      <Link
        aria-label={label}
        className="paper-chart-action outline"
        href={chartHref(p)}
        prefetch={false}
        title="View position on chart"
      >
        {content}
      </Link>
    );
  }
  const selected = chart.selectedId === p.id;
  return (
    <button
      aria-label={label}
      aria-pressed={selected}
      className="paper-chart-action outline"
      onClick={() => chart.onChart(p.id)}
      title={selected ? "Hide position from chart" : "Show position on chart"}
      type="button"
    >
      {content}
    </button>
  );
}

function PositionRow({
  p,
  book,
  chart,
}: {
  p: PaperView;
  book: PaperBook;
  chart?: ChartSelection;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <tr data-on-chart={chart?.selectedId === p.id}>
        {!chart && (
          <th scope="row">
            <Pair p={p} />
          </th>
        )}
        <td data-label="Opened">
          <Timestamp ms={p.openedAt} />
        </td>
        {p.closedAt !== null && (
          <td data-label="Closed">
            <Timestamp ms={p.closedAt} />
          </td>
        )}
        <td data-label="Price range">
          <Range p={p} />
        </td>
        <MarkPrice p={p} />
        <td data-label="Position value">
          {usd(p.value)}
          <small>From {usd(p.capital)}</small>
          <small>{usd(p.costUsd ?? 0)} costs</small>
        </td>
        <td data-label="Est. LP fees">
          {paperFees(p.fees)}
          {p.provisionalFees > 0 && (
            <small className="paper-warning">
              {paperFees(p.provisionalFees)} provisional
            </small>
          )}
          {Boolean(p.incomplete) && (
            <small className="paper-warning">Partial fees</small>
          )}
        </td>
        <td className={tone(p.impermanentLoss)} data-label="Impermanent loss">
          {paperChange(p.impermanentLoss)}
        </td>
        <td className={`paper-pnl ${tone(p.pnl)}`} data-label="Net P&L">
          <strong>{paperChange(p.pnl)}</strong>
          <small>{paperReturn(p.pnl, p.capital)}</small>
        </td>
        {p.closedAt === null && (
          <td className="paper-action">
            <div className="paper-actions">
              <ChartAction chart={chart} p={p} />
              <button
                aria-expanded={confirming}
                className="outline"
                disabled={book.busy || p.status === "syncing"}
                onClick={() => setConfirming(!confirming)}
                type="button"
              >
                Close
              </button>
            </div>
          </td>
        )}
      </tr>
      {Boolean(confirming) && p.closedAt === null && (
        <tr className="paper-confirm-row">
          <td colSpan={chart ? 8 : 9}>
            <Confirm book={book} cancel={() => setConfirming(false)} p={p} />
          </td>
        </tr>
      )}
    </>
  );
}

function Positions({
  book,
  positions,
  title,
  chart,
  history = false,
}: {
  book: PaperBook;
  positions: PaperView[];
  title: string;
  chart?: ChartSelection;
  history?: boolean;
}) {
  const [limit, setLimit] = useState(25);
  const local = chart !== undefined;
  const visible = history ? positions.slice(0, limit) : positions;
  return (
    <section aria-label={title} className="panel paper-list">
      <div className="paper-heading">
        <h2>
          {title} <span>{positions.length}</span>
        </h2>
        {!(local || history) && positions.some((p) => p.nativeRange) && (
          <PaperAlerts positions={positions} />
        )}
        {Boolean(local) && (
          <Link className="text-link" href="/portfolio">
            Portfolio <ArrowRight size={14} />
          </Link>
        )}
      </div>
      {Boolean(local) && Boolean(book.error) && (
        <p className="paper-warning" role="alert">
          {book.error}
        </p>
      )}
      {positions.length === 0 ? (
        <p>
          {history
            ? "Closed positions will appear here."
            : "No open positions."}
        </p>
      ) : (
        <table aria-label={title} data-history={history} data-local={local}>
          <thead>
            <tr>
              {!local && (
                <th className="paper-pool" scope="col">
                  Pool
                </th>
              )}
              <th scope="col">Opened</th>
              {Boolean(history) && <th scope="col">Closed</th>}
              <th className="paper-range" scope="col">
                Price range
              </th>
              <th scope="col">{history ? "Exit price" : "Mark price"}</th>
              <th scope="col">Position value</th>
              <th scope="col">Est. LP fees</th>
              <th scope="col">
                <abbr title="Impermanent loss">IL</abbr>
              </th>
              <th scope="col">Net P&amp;L</th>
              {!history && (
                <th className="paper-action" scope="col">
                  Actions
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {visible.map((p) => (
              <PositionRow book={book} chart={chart} key={p.id} p={p} />
            ))}
          </tbody>
        </table>
      )}
      {visible.length < positions.length && (
        <button
          className="paper-more outline"
          onClick={() => setLimit(limit + 25)}
          type="button"
        >
          Show more
        </button>
      )}
    </section>
  );
}

function newest(a: PaperView, b: PaperView) {
  return (b.closedAt ?? b.openedAt) - (a.closedAt ?? a.openedAt);
}

export function PaperPositions({
  book,
  pool,
  showLast,
  onChart,
  selectedId,
}: ChartSelection & {
  book: PaperBook;
  pool: string;
  showLast: boolean;
}) {
  const here = book.positions.filter((p) => p.pool === pool).sort(newest);
  const positions = here.filter((p) => p.closedAt === null);
  if (!positions.length) {
    const last = here[0];
    if (!(showLast && last?.closedAt)) {
      return null;
    }
    return (
      <div aria-live="polite" className="panel paper-heading paper-last">
        <div>
          Last closed position{" "}
          <strong className={tone(last.pnl)}>{paperChange(last.pnl)}</strong>
          <small>{time(last.closedAt)}</small>
        </div>
        <Link className="text-link" href="/portfolio">
          View history <ArrowRight size={14} />
        </Link>
      </div>
    );
  }
  return (
    <Positions
      book={book}
      chart={{ onChart, selectedId }}
      positions={positions}
      title="Open paper positions"
    />
  );
}

function Holdings({ book }: { book: PaperBook }) {
  if (!book.ready) {
    return book.error ? null : <p aria-live="polite">Loading positions…</p>;
  }
  if (!book.positions.length) {
    if (book.error) {
      return null;
    }
    return (
      <section className="panel empty paper-empty">
        <Layers3 aria-hidden size={32} />
        <h2>No paper positions yet</h2>
        <p>
          Choose a pool in Discovery and select Paper trading to open a
          simulated position.
        </p>
        <Link className="primary" href="/">
          Explore pools <ArrowRight size={15} />
        </Link>
      </section>
    );
  }
  const open = book.positions.filter((p) => p.closedAt === null).sort(newest);
  const closed = book.positions.filter((p) => p.closedAt !== null).sort(newest);
  return (
    <>
      <Totals closed={closed} open={open} />
      <Positions book={book} positions={open} title="Open positions" />
      <Positions book={book} history positions={closed} title="History" />
      <footer>
        Settled fees use sampled active liquidity, with TVL estimates when depth
        is missing. Unsettled fees use TVL and the pool’s 24h fee rate. Paper
        P&amp;L deducts the cost saved at entry once. USD ranges follow the
        quote token.
      </footer>
    </>
  );
}

export function Portfolio() {
  const book = usePaper();
  return (
    <>
      <header>
        <div className="wrap nav">
          <Brand />
          <div className="connection">
            <Link className="text-link" href="/">
              <ArrowLeft size={15} /> Discovery
            </Link>
          </div>
        </div>
      </header>
      <main className="wrap portfolio-page">
        <div className="headline">
          <h1>Portfolio</h1>
          <small className="paper-storage">
            <HardDrive aria-hidden size={15} /> Paper trading · Saved in this
            browser only
          </small>
        </div>
        {Boolean(book.error) && (
          <p className="paper-warning" role="alert">
            {book.error}
          </p>
        )}
        <Holdings book={book} />
      </main>
    </>
  );
}
