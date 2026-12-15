import {
  addressPattern,
  type ImportedPosition,
  type PoolChart,
} from "@fabriq/ranchlab-contracts";
import { useState } from "react";
import { api, short } from "../lib/data";
import { orcaExample } from "../lib/orca-example";
import type { FormValues } from "../lib/simulation";
import "./orca-import.css";

type Props = {
  data: PoolChart;
  quote: number;
  change: (patch: Partial<FormValues>) => void;
  paper: boolean;
};
export function OrcaImport({ data, quote, change, paper }: Props) {
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [match, setMatch] = useState<ImportedPosition>();
  const [problem, setProblem] = useState("");
  const saved = match === orcaExample;
  if (data.market.dex !== "orca_whirlpool" || !(quote > 0)) {
    return null;
  }
  async function read() {
    setBusy(true);
    setProblem("");
    setMatch(undefined);
    try {
      const query = new URLSearchParams({
        pool: data.pool,
        address: address.trim(),
      });
      const response = await fetch(`${api}/v1/orca-position?${query}`, {
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
      const result = await response.json();
      if (response.ok && result.pool === data.pool) {
        setMatch(result);
      } else {
        setProblem(result.error ?? "No position found.");
      }
    } catch {
      setProblem("Position lookup unavailable. Please retry.");
    } finally {
      setBusy(false);
    }
  }
  function apply(position: ImportedPosition) {
    const { low, high } = position.nativeRange;
    change({ low: String(low * quote), high: String(high * quote) });
  }
  return (
    <details className="orca-import">
      <summary>Import an Orca range</summary>
      <p>
        Paste a public position address or its NFT mint from this pool.
        Read-only · no wallet connection.
      </p>
      <div>
        <input
          aria-label="Orca position address or NFT mint"
          autoComplete="off"
          disabled={busy}
          onChange={(event) => {
            setAddress(event.target.value);
            setMatch(undefined);
            setProblem("");
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              if (addressPattern.test(address.trim())) {
                read();
              }
            }
          }}
          placeholder="Public address"
          type="text"
          value={address}
        />
        <button
          disabled={busy || !addressPattern.test(address.trim())}
          onClick={read}
          type="button"
        >
          {busy ? "Reading…" : "Look up"}
        </button>
      </div>
      {data.pool === orcaExample.pool && !saved && (
        <button
          className="orca-example"
          disabled={busy}
          onClick={() => {
            setAddress(orcaExample.position);
            setProblem("");
            setMatch(orcaExample);
          }}
          type="button"
        >
          Try a mainnet example
        </button>
      )}
      {Boolean(problem) && <p role="alert">{problem}</p>}
      {match?.pool === data.pool && (
        <>
          <p aria-live="polite">
            {saved ? "Saved example" : "Confirmed on Solana"} ·{" "}
            <a
              href={`https://explorer.solana.com/address/${match.position}`}
              rel="noreferrer"
              target="_blank"
            >
              {short(match.position)} ↗
            </a>{" "}
            ·{" "}
            <a
              href={`https://explorer.solana.com/block/${match.slot}`}
              rel="noreferrer"
              target="_blank"
            >
              slot {match.slot}
            </a>
            <br />
            Ticks {match.lower} to {match.upper}
            <br />
            {Number(match.nativeRange.low.toPrecision(7))} –{" "}
            {Number(match.nativeRange.high.toPrecision(7))}{" "}
            {data.quoteToken.symbol} per {data.baseToken.symbol}
          </p>
          {saved ? (
            <p>
              This position may have changed or closed. Select Look up to check
              its current state.
            </p>
          ) : null}
          <p>
            Copy these ticks using your deposit and{" "}
            {paper ? "current" : "entry"} quote price. The owner’s balances and
            returns stay separate.
          </p>
          <button onClick={() => apply(match)} type="button">
            Apply range to {paper ? "paper trade" : "backtest"}
          </button>
        </>
      )}
    </details>
  );
}
