import type {
  ChartInterval,
  PoolCandles,
  PoolChart,
  SimulationResult,
} from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { ChevronDown, ExternalLink } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { pct, short, shortUtcTime, time, usd } from "../lib/data";
import type { PairedMove } from "../lib/paired-history";
import { money } from "../lib/pnl-plot";
import {
  alternateMark,
  checkPrice,
  checkWindow,
  diagnosticWindow,
  endpointClose,
  type Reference,
  sampleLedger,
  type WindowCheck,
} from "../lib/replay-sources";
import type { RollingInputs } from "../lib/rolling-coverage";
import type { DailyCap } from "../lib/rolling-plan";
import { getHistory } from "../lib/use-pool-chart";
import { volumeOpportunity } from "../lib/volume-replay";
import type { RollingSizeControls } from "./rolling-size";
import { VolumeReplay } from "./volume-replay";
import "./replay-sources.css";

type Props = {
  sizing?: RollingSizeControls;
  rolling?: RollingInputs;
  paired?: readonly PairedMove[];
  result: SimulationResult;
  data: PoolChart;
  snapshot?: ReplaySnapshot;
};
type Check = {
  label: string;
  at: number;
  replay: number;
  reference?: Reference;
};

function usePage(
  pool: string,
  interval: ChartInterval,
  before: number | undefined,
  delay: number
) {
  const key = `${pool}/${interval}/${before}`;
  const [saved, save] = useState<{ key: string; page: PoolCandles | null }>();
  useEffect(() => {
    if (before === undefined) {
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(async () => {
      const page = await getHistory(pool, interval, signal, before).catch(
        () => null
      );
      if (!signal.aborted) {
        save({ key, page });
      }
    }, delay);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [pool, interval, before, delay, key]);
  return saved?.key === key ? saved.page : undefined;
}

export function useSourceChecks(
  { result, data, snapshot }: Props,
  active: boolean
) {
  const { start, end, pool } = result;
  const { base } = data;
  const { dex, feeBps } = data.market;
  const { interval, until, expected } = diagnosticWindow(start, end);
  const single = interval === "1m";
  const includesEntry = single && expected < 400;
  const last = usePage(pool, "1m", active ? end : undefined, 70);
  const first = usePage(
    pool,
    "1m",
    !active || includesEntry ? undefined : start,
    160
  );
  const wider = usePage(
    pool,
    interval,
    !active || single || !snapshot ? undefined : until,
    320
  );
  const page = single ? last : wider;
  const opening = includesEntry ? last : first;
  const entry =
    opening === undefined
      ? undefined
      : endpointClose(opening, { pool, base, at: start });
  const exit =
    last === undefined
      ? undefined
      : endpointClose(last, { pool, base, at: end });
  const audit = useMemo(() => {
    if (!snapshot) {
      return null;
    }
    if (page !== undefined) {
      return checkWindow(
        page,
        snapshot,
        { address: pool, base, dex, feeBps },
        { start, end }
      );
    }
  }, [snapshot, page, pool, base, dex, feeBps, start, end]);
  const opportunity = useMemo(
    () => volumeOpportunity(page, snapshot, result, audit),
    [page, snapshot, result, audit]
  );
  const [custom, setCustom] = useState<{
    snapshot?: ReplaySnapshot;
    percent?: number;
  }>();
  const [limit, adjust] = useState<{
    snapshot?: ReplaySnapshot;
    cap?: DailyCap;
  }>();
  const selection = {
    cap: limit?.snapshot === snapshot ? limit?.cap : undefined,
    setCap: (cap?: DailyCap) => adjust({ snapshot, cap }),
    percent: custom?.snapshot === snapshot ? custom?.percent : undefined,
    set: (percent?: number) => setCustom({ snapshot, percent }),
  };
  return { entry, exit, audit, opportunity, selection };
}

function Summary({ label, replay, reference }: Check) {
  const diff = checkPrice(replay, reference);
  const status = diff ? pct(diff.percent) : (reference?.status ?? "Checking…");
  const warning = reference !== undefined && (!diff || diff.flagged);
  return (
    <span className={warning ? "sim-warning" : ""}>
      {label} {status}
      {diff?.flagged === true && " · Review"}
    </span>
  );
}

const number = (value: number) => String(Number(value.toPrecision(9)));
function PriceRow({ label, at, replay, reference }: Check) {
  const diff = checkPrice(replay, reference);
  return (
    <tr>
      <th scope="row">
        {label}{" "}
        <time dateTime={new Date(at).toISOString()} title={time(at)}>
          {shortUtcTime(at)}
        </time>
      </th>
      <td>${number(replay)}</td>
      <td>
        {reference?.status === "Traded"
          ? `$${number(reference.close)}`
          : (reference?.status ?? "…")}
      </td>
      <td>
        {diff
          ? `${diff.delta < 0 ? "−" : "+"}$${number(Math.abs(diff.delta))} (${pct(diff.percent)})`
          : "—"}
      </td>
    </tr>
  );
}

function WindowSummary({ audit }: { audit?: WindowCheck }) {
  if (!audit) {
    return (
      <span>{audit === null ? "Window unavailable" : "Checking window…"}</span>
    );
  }
  const { largest, interval, traded, expected, flagged } = audit;
  return (
    <span className={flagged || traded < expected ? "sim-warning" : ""}>
      {traded}/{expected} {interval} closes
      {largest ? ` · Max gap ${usd(Math.abs(largest.delta))}` : ""}
    </span>
  );
}

function WindowDetails({ audit }: { audit: NonNullable<WindowCheck> }) {
  const {
    first,
    until,
    interval,
    source,
    expected,
    covered,
    flagged,
    traded,
    fees,
  } = audit;
  return (
    <div className="audit-window">
      <strong>
        Pool activity · {shortUtcTime(first)} – {shortUtcTime(until)} UTC
      </strong>
      <p>
        {traded} of {expected} full {interval} closes compared with Fabriq USD
        marks. {flagged} over 1% · {expected - covered} missing ·{" "}
        {covered - traded} without trades.
        {audit.estimated === true &&
          " Some Fabriq marks were estimated or carried forward."}
      </p>
      {typeof fees === "string" ? (
        <p>Gross fee estimate withheld · {fees}.</p>
      ) : (
        <>
          <dl>
            <div>
              <dt>{source} volume</dt>
              <dd>{usd(audit.volume)}</dd>
            </div>
            <div>
              <dt>Estimated gross fees</dt>
              <dd>{usd(fees.gross)}</dd>
            </div>
            <div>
              <dt>Fabriq pool LP fees</dt>
              <dd>{usd(fees.lpFees)}</dd>
            </div>
          </dl>
          <p>
            Gross estimate uses {source} volume × today’s{" "}
            {number(fees.feeBps / 100)}% rate, held flat before protocol cuts.{" "}
            Fabriq measures fees for all LPs over the same candles. Rates may
            have changed.
            {audit.hourly === true &&
              " Older hourly fees are allocated across minutes."}
          </p>
        </>
      )}
    </div>
  );
}

function Slot({ slot }: { slot?: number }) {
  return slot === undefined ? (
    "—"
  ) : (
    <a
      href={`https://explorer.solana.com/block/${slot}`}
      rel="noreferrer"
      target="_blank"
    >
      {slot}
    </a>
  );
}

function SolanaLedger({ snapshot, result, data }: Props) {
  const rows = sampleLedger(snapshot, result);
  return (
    <>
      <a
        href={`https://explorer.solana.com/address/${result.pool}`}
        rel="noreferrer"
        target="_blank"
        title={result.pool}
      >
        Solana pool {short(result.pool)} <ExternalLink aria-hidden size={12} />
      </a>
      {rows.length ? (
        <table aria-label="Helius account samples on Solana">
          <thead>
            <tr>
              <th scope="col">Sample (UTC)</th>
              <th scope="col">Solana slot</th>
              <th scope="col">Last write</th>
              <th scope="col">
                {data.quoteToken.symbol} per {data.baseToken.symbol}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.chainSlot}>
                <th scope="row">
                  <time dateTime={new Date(row.time).toISOString()}>
                    {shortUtcTime(row.time)}
                  </time>
                </th>
                <td>
                  <Slot slot={row.chainSlot} />
                </td>
                <td>
                  <Slot slot={row.updatedSlot} />
                </td>
                <td>{number(row.price)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>Solana slot references unavailable for this replay.</p>
      )}
    </>
  );
}

export function ReplaySources(
  props: Props & { checks: ReturnType<typeof useSourceChecks> }
) {
  const { result: r, data } = props;
  const { entry, exit, audit, opportunity, selection } = props.checks;
  const gap = audit?.largest;
  const mark = alternateMark(r, exit);
  const checks = [
    { label: "Entry", at: r.start, replay: r.entryPrice, reference: entry },
    { label: "Exit", at: r.end, replay: r.exitPrice, reference: exit },
  ];
  const source = audit?.source ?? entry?.source ?? exit?.source ?? data.source;
  const gecko = source === "CoinGecko";
  return (
    <>
      {opportunity !== undefined && props.snapshot !== undefined && (
        <VolumeReplay
          exit={exit}
          opportunity={opportunity}
          paired={props.paired}
          result={r}
          rolling={props.rolling}
          selection={selection}
          sizing={props.sizing}
          snapshot={props.snapshot}
        />
      )}
      <details className="replay-sources">
        <summary>
          <strong>{source} price check</strong>
          {checks.map((check) => (
            <Summary {...check} key={check.label} />
          ))}
          <WindowSummary audit={audit} />
          {Boolean(mark?.flips) && (
            <span className="sim-warning">Margin changes sign</span>
          )}
          <span className="audit-slots">Solana slots</span>
          <ChevronDown aria-hidden size={15} />
        </summary>
        <table aria-label="Entry, exit and largest price difference in USD">
          <thead>
            <tr>
              <th scope="col">Time (UTC)</th>
              <th scope="col">Replay / Fabriq</th>
              <th scope="col">{source} close</th>
              <th scope="col">Difference</th>
            </tr>
          </thead>
          <tbody>
            {checks.map((check) => (
              <PriceRow
                {...check}
                key={check.label}
                label={`${check.label} · 1m`}
              />
            ))}
            {gap !== undefined && (
              <PriceRow
                at={gap.at}
                label={`Max USD gap · ${audit?.interval}`}
                reference={{ status: "Traded", source, close: gap.close }}
                replay={gap.observed}
              />
            )}
          </tbody>
        </table>
        {audit ? <WindowDetails audit={audit} /> : null}
        {mark !== undefined && (
          <p>
            At the {exit?.source} exit close, estimated net P&amp;L is{" "}
            <b>{money(mark.net)}</b> and LP vs. holding is{" "}
            <b>{money(mark.versusHolding)}</b>. This revalues both sets of
            tokens with the same base price and keeps the quote, costs and fees
            fixed.
          </p>
        )}
        <p>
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
          . Entry and exit use the exact minute ending at each boundary. The
          largest absolute gap uses traded closes within the replay. The
          headline uses the original pool marks.
        </p>
        <SolanaLedger {...props} />
      </details>
    </>
  );
}
