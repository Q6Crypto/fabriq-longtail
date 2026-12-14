import type { PoolChart, SimulationResult } from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { ChevronDown, ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { pct, short, shortUtcTime, time } from "../lib/data";
import {
  checkPrice,
  endpointClose,
  type Reference,
  sampleLedger,
} from "../lib/replay-sources";
import { getHistory } from "../lib/use-pool-chart";
import "./replay-sources.css";

type Props = {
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

function useReference(pool: string, base: string, at: number) {
  const key = `${pool}/${base}/${at}`;
  const [saved, save] = useState<{ key: string; reference: Reference }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    queueMicrotask(async () => {
      if (signal.aborted) {
        return;
      }
      const page = await getHistory(pool, "1m", signal, at).catch(() => null);
      if (!signal.aborted) {
        save({ key, reference: endpointClose(page, { pool, base, at }) });
      }
    });
    return () => controller.abort();
  }, [pool, base, at, key]);
  return saved?.key === key ? saved.reference : undefined;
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

export function ReplaySources(props: Props) {
  const { result: r, data } = props;
  const entry = useReference(r.pool, data.base, r.start);
  const exit = useReference(r.pool, data.base, r.end);
  const checks = [
    { label: "Entry", at: r.start, replay: r.entryPrice, reference: entry },
    { label: "Exit", at: r.end, replay: r.exitPrice, reference: exit },
  ];
  const source = entry?.source ?? exit?.source ?? data.source;
  const gecko = source === "CoinGecko";
  return (
    <details className="replay-sources">
      <summary>
        <strong>{source} price check</strong>
        {checks.map((check) => (
          <Summary {...check} key={check.label} />
        ))}
        <span className="audit-slots">Solana slots</span>
        <ChevronDown aria-hidden size={15} />
      </summary>
      <table aria-label="Entry and exit price checks in USD">
        <thead>
          <tr>
            <th scope="col">Time (UTC)</th>
            <th scope="col">Replay</th>
            <th scope="col">1m close</th>
            <th scope="col">Difference</th>
          </tr>
        </thead>
        <tbody>
          {checks.map((check) => (
            <PriceRow {...check} key={check.label} />
          ))}
        </tbody>
      </table>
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
        . We flag differences above 1% of the traded USD close for the exact
        minute ending at each boundary. This check leaves P&amp;L unchanged.
      </p>
      <SolanaLedger {...props} />
    </details>
  );
}
