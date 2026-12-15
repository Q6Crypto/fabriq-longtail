import type {
  ComparisonRun,
  RankedPool,
  SimulationResult,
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

export function useComparison(
  comparison: ComparisonRun,
  initial: SimulationResult,
  result: SimulationResult,
  { pairOnly, beforeEntry }: { pairOnly: boolean; beforeEntry?: RankedPool[] }
) {
  const active = useRef<ReturnType<typeof startComparison> | undefined>(
    undefined
  );
  const latest = useRef(initial);
  const beforeEntryPools = useMemo(
    () => beforeEntry?.filter((pool) => pool.address !== initial.pool),
    [beforeEntry, initial.pool]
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
      providerPools: beforeEntryPools,
    });
  }, [pairOnly, beforeEntryPools, result]);
  return {
    ...(table ?? { result, peers: pending }),
    retry: (address: string) => active.current?.retry(address),
  };
}
