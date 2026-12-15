import type {
  ChartInterval,
  PoolCandles,
  PoolChart,
  SimulationResult,
} from "@fabriq/longtail-contracts";
import type { ReplaySnapshot } from "@fabriq/longtail-contracts/replay";
import { ChevronDown, ExternalLink } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { short, shortUtcTime } from "../lib/data";
import type { PairedMove } from "../lib/paired-history";
import {
  checkWindow,
  diagnosticWindow,
  sampleLedger,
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
  const { interval, until } = diagnosticWindow(start, end);
  const page = usePage(
    pool,
    interval,
    active && snapshot ? until : undefined,
    interval === "1m" ? 70 : 320
  );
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
  return { opportunity, selection };
}

const number = (value: number) => String(Number(value.toPrecision(9)));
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
  const { result: r } = props;
  const { opportunity, selection } = props.checks;
  return (
    <>
      {opportunity !== undefined && props.snapshot !== undefined && (
        <VolumeReplay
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
          <strong>Solana account history</strong>
          <span className="audit-slots">
            {props.result.helius.samples} snapshots
          </span>
          <ChevronDown aria-hidden size={15} />
        </summary>
        <SolanaLedger {...props} />
      </details>
    </>
  );
}
