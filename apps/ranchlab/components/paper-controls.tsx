import type {
  PoolChart,
  SimulationInput,
  Tick,
} from "@fabriq/ranchlab-contracts";
import { Plus } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { shortUtcTime, tone, usd } from "../lib/data";
import {
  freshPrice,
  type PaperDraft,
  type PaperView,
  paperDraft,
} from "../lib/paper";
import {
  paperChange,
  paperFees,
  paperReturn,
  paperTime,
} from "../lib/paper-display";
import { usePaper } from "../lib/use-paper";
import { price } from "./vela-chart";

export function PaperSummary({
  positions: open,
  selected,
}: {
  positions: PaperView[];
  selected?: PaperView;
}) {
  const positions = selected ? [selected] : open;
  if (!positions.length) {
    return null;
  }
  const pnl = positions.reduce((sum, p) => sum + p.pnl, 0);
  const fees = positions.reduce((sum, p) => sum + p.fees, 0);
  const total = positions.reduce((sum, p) => sum + p.value, 0);
  const syncing = positions.some((p) => p.status === "syncing");
  return (
    <div className="replay-summary paper-summary">
      <div>
        <small>{selected ? "Position P&L" : "Paper P&L"}</small>
        <strong className={tone(pnl)}>{paperChange(pnl)}</strong>
      </div>
      <div>
        <small>Value</small>
        <strong>{usd(total)}</strong>
      </div>
      <div>
        <small>Est. fees</small>
        <strong>{paperFees(fees)}</strong>
      </div>
      {selected ? (
        <div>
          <small>IL</small>
          <strong className={tone(selected.impermanentLoss)}>
            {paperChange(selected.impermanentLoss)}
          </strong>
        </div>
      ) : (
        <div>
          <small>{syncing ? "Updating" : "Open"}</small>
          <strong>{positions.length}</strong>
        </div>
      )}
    </div>
  );
}

export function OpenPaperDetails({
  positions,
  position: p,
  select,
}: {
  positions: PaperView[];
  position: PaperView;
  select: (id: string | null) => void;
}) {
  const delayed = p.status === "delayed" ? "Updates delayed" : "Syncing…";
  return (
    <>
      <div className="paper-view">
        <div className="sim-label">
          <label htmlFor="shown-position">Open position</label>
          {p.status === "live" ? (
            <span className="gain">Live</span>
          ) : (
            <span className="paper-warning">{delayed}</span>
          )}
        </div>
        <select
          id="shown-position"
          onChange={(event) => select(event.target.value)}
          value={p.id}
        >
          {positions.map((item, i) => (
            <option key={item.id} value={item.id}>
              #{positions.length - i} · {usd(item.capital)} ·{" "}
              {shortUtcTime(item.openedAt)} UTC
            </option>
          ))}
        </select>
      </div>
      <div className="paper-view-pnl">
        <small>Unrealized P&amp;L</small>
        <strong className={tone(p.pnl)}>
          {paperChange(p.pnl)} <span>{paperReturn(p.pnl, p.capital)}</span>
        </strong>
      </div>
      <dl className="paper-view-details">
        <div>
          <dt>Opened</dt>
          <dd>
            <time dateTime={new Date(p.openedAt).toISOString()}>
              {paperTime(p.openedAt)}
            </time>
          </dd>
        </div>
        <div>
          <dt>Entry price</dt>
          <dd>${price(p.entryPrice)}</dd>
        </div>
        <div>
          <dt>{p.status === "live" ? "Mark price" : "Last mark"}</dt>
          <dd title={paperTime(p.markedAt)}>
            ${price(p.price)}
            {p.status !== "live" && (
              <small>{shortUtcTime(p.markedAt)} UTC</small>
            )}
          </dd>
        </div>
        <div>
          <dt>Range · USD</dt>
          <dd>
            {p.range
              ? `$${price(p.range.low)} – $${price(p.range.high)}`
              : "Full range"}
          </dd>
        </div>
        {p.nativeRange !== undefined && p.nativeRange !== null && (
          <div>
            <dt>
              {p.quote.symbol} per {p.base.symbol}
            </dt>
            <dd>
              {price(p.nativeRange.low)} – {price(p.nativeRange.high)}
            </dd>
          </div>
        )}
        <div>
          <dt>Est. LP fees</dt>
          <dd>
            {paperFees(p.fees)}
            {p.incomplete ? " · Partial" : ""}
            {p.usedTvl ? " · TVL fallback" : ""}
          </dd>
        </div>
        <div>
          <dt>Impermanent loss</dt>
          <dd className={tone(p.impermanentLoss)}>
            {paperChange(p.impermanentLoss)}
          </dd>
        </div>
      </dl>
      <div className="sim-run">
        <button className="primary" onClick={() => select(null)} type="button">
          <Plus size={16} /> New position
        </button>
        <p className="sim-help">
          Manage open positions in{" "}
          <Link className="paper-shortcut" href="/portfolio">
            Portfolio
          </Link>
        </p>
      </div>
    </>
  );
}

function amount(n: number) {
  return n.toLocaleString("en-US", { maximumSignificantDigits: 6 });
}

function Allocation({ draft }: { draft: PaperDraft }) {
  const { terms, amounts } = draft;
  const total = terms.capital;
  const split = Math.min(
    100,
    Math.max(0, (amounts.base * terms.entry.price * 100) / total)
  );
  return (
    <div className="paper-allocation">
      <div>
        <span>New position · Entry price</span>
        <b>${price(terms.entry.price)}</b>
      </div>
      <div className="allocation-track">
        <span style={{ width: `${split}%` }} />
      </div>
      <div className="paper-tokens">
        <span>
          {amount(amounts.base)} {terms.base.symbol}
        </span>
        <span>
          {amount(amounts.quote)} {terms.quote.symbol}
        </span>
      </div>
    </div>
  );
}

export function PaperControls({
  data,
  input,
  tick,
  onOpened,
}: {
  data: PoolChart;
  input: string | SimulationInput;
  tick?: Tick;
  onOpened: (id: string) => void;
}) {
  const book = usePaper();
  const active = book.positions.some(
    (p) => p.pool === data.pool && p.closedAt === null
  );
  const [now, clock] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => clock(Date.now()), 2500);
    return () => clearInterval(timer);
  }, []);
  const draft = paperDraft(data, input, tick);
  const stale =
    typeof draft !== "string" && !freshPrice(draft.terms.entry, now);
  const unavailable = stale ? "Waiting for a fresh pool price." : book.error;
  const problem = typeof draft === "string" ? draft : unavailable;
  async function open() {
    if (typeof draft === "string") {
      return;
    }
    const id = await book.open(draft);
    if (id) {
      onOpened(id);
    }
  }
  return (
    <>
      {typeof draft !== "string" && <Allocation draft={draft} />}
      <div className="sim-run">
        {Boolean(problem) && <p role="alert">{problem}</p>}
        <button
          className="primary"
          disabled={
            !book.ready || book.busy || stale || typeof draft === "string"
          }
          onClick={open}
          type="button"
        >
          <Plus size={16} /> Open paper position
        </button>
        <p className="sim-help">
          {active
            ? "Edits only apply to new positions"
            : "Simulated funds · Saved in this browser"}
          <br />
          Manage positions in{" "}
          <Link className="paper-shortcut" href="/portfolio">
            Portfolio
          </Link>
        </p>
      </div>
    </>
  );
}
