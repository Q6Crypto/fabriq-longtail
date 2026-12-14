import type {
  ComparisonRun,
  RankedPool,
  SimulationResult,
  TokenTopPools,
} from "@fabriq/longtail-contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./data";
import {
  type ComparisonWindow,
  type PeerUpdate,
  type PositionEdit,
  peerReplay,
} from "./peer-replay";

function startComparison(
  window: ComparisonWindow,
  initial: PositionEdit,
  publish: (value: PeerUpdate) => void
) {
  let worker: Worker | undefined;
  let local: ReturnType<typeof peerReplay> | undefined;
  let latest = initial;
  let closed = false;
  function fallback() {
    worker?.terminate();
    worker = undefined;
    if (!closed) {
      local ??= peerReplay(window, latest, publish);
    }
  }
  try {
    worker = new Worker(new URL("./comparison-worker.ts", import.meta.url), {
      type: "module",
      name: "longtail-comparison",
    });
    worker.onmessage = ({ data }: MessageEvent<PeerUpdate>) => {
      if (!closed) {
        publish(data);
      }
    };
    worker.onerror = (event) => {
      event.preventDefault();
      fallback();
    };
    worker.onmessageerror = fallback;
    worker.postMessage({ window, ...initial });
  } catch {
    fallback();
  }
  return {
    retry(address: string) {
      worker?.postMessage({ retry: address });
      local?.retry(address);
    },
    update(edit: PositionEdit) {
      latest = edit;
      worker?.postMessage(edit);
      local?.update(edit);
    },
    dispose() {
      closed = true;
      worker?.terminate();
      local?.dispose();
    },
  };
}

const pending: PeerUpdate["peers"] = new Map();

function validateRanking(ranking: TokenTopPools, base: string) {
  if (
    ranking.base !== base ||
    !Number.isFinite(ranking.asOf) ||
    !Array.isArray(ranking.pools) ||
    ranking.pools.length > 10 ||
    ranking.pools.some((row) => row.base !== base)
  ) {
    throw new Error("Invalid provider ranking.");
  }
  return ranking;
}

// The comparison component is keyed by run. A switch away and back shares
// both the in-flight provider request and its pinned response for that run.
export function useTokenTopPools(run: string, pool: string, base: string) {
  const active = useRef<AbortController | undefined>(undefined);
  const [data, setData] = useState<TokenTopPools>();
  const [error, setError] = useState<"expired" | "offline">();
  useEffect(() => () => active.current?.abort(), []);
  async function load() {
    if (data || active.current) {
      return;
    }
    setError(undefined);
    const controller = new AbortController();
    active.current = controller;
    try {
      const query = new URLSearchParams({ run, pool });
      const response = await fetch(`${api}/v1/top-pools?${query}`, {
        cache: "no-store",
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(12_000),
        ]),
      });
      if (response.status === 410) {
        setError("expired");
        return;
      }
      if (!response.ok) {
        throw new Error("Top pools unavailable.");
      }
      setData(validateRanking(await response.json(), base));
    } catch {
      if (!controller.signal.aborted) {
        setError("offline");
      }
    } finally {
      active.current = undefined;
    }
  }
  return { data, error, load };
}

export function useComparison(
  comparison: ComparisonRun,
  initial: SimulationResult,
  result: SimulationResult,
  { pairOnly, provider }: { pairOnly: boolean; provider?: RankedPool[] }
) {
  const active = useRef<ReturnType<typeof startComparison> | undefined>(
    undefined
  );
  const latest = useRef(initial);
  const providerPools = useMemo(
    () => provider?.filter((pool) => pool.address !== initial.pool),
    [provider, initial.pool]
  );
  const [table, setTable] = useState<{
    result: SimulationResult;
    peers: PeerUpdate["peers"];
  }>();
  useEffect(() => {
    const pools = comparison.pools.filter((p) => p.address !== initial.pool);
    const pairPools = comparison.pairPools?.filter(
      (p) => p.address !== initial.pool
    );
    const session = startComparison(
      {
        api,
        pools,
        pairPools,
        run: comparison.run,
        start: initial.start,
        end: initial.end,
      },
      {
        capital: initial.capital,
        range: initial.range,
        costUsd: initial.costUsd,
        pairOnly: pairPools !== undefined,
      },
      (update) => {
        const position = latest.current;
        // Commit the selected and peer results together. While dragging, rows
        // keep their previous values and height until the new batch is ready.
        if (
          update.capital === position.capital &&
          update.costUsd === position.costUsd &&
          update.range?.low === position.range?.low &&
          update.range?.high === position.range?.high
        ) {
          setTable({ result: position, peers: update.peers });
        }
      }
    );
    active.current = session;
    return () => {
      session.dispose();
      active.current = undefined;
    };
  }, [comparison, initial]);
  useEffect(() => {
    latest.current = result;
    active.current?.update({
      capital: result.capital,
      range: result.range,
      costUsd: result.costUsd,
      pairOnly,
      providerPools,
    });
  }, [pairOnly, providerPools, result]);
  return {
    ...(table ?? { result, peers: pending }),
    retry: (address: string) => active.current?.retry(address),
  };
}
