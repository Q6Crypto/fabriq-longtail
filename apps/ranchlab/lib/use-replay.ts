import {
  type ComparisonRun,
  intervalMs,
  type SimulationInput,
  type SimulationResult,
  simulationQuery,
} from "@fabriq/ranchlab-contracts";
import type { ReplaySnapshot } from "@fabriq/ranchlab-contracts/replay";
import { useEffect, useRef, useState } from "react";
import { api } from "./data";
import { positionReplay } from "./position-replay";

type RunResponse = SimulationResult & {
  snapshot?: ReplaySnapshot;
  comparison?: ComparisonRun;
};
type Session = {
  initial: SimulationResult;
  result: SimulationResult;
  snapshot?: ReplaySnapshot;
  comparison?: ComparisonRun;
  interactive: boolean;
};
class ReplayError extends Error {}

function replayError(reason: unknown) {
  return reason instanceof ReplayError
    ? reason.message
    : "The replay service is unavailable. Please retry.";
}

async function requestReplay(
  input: SimulationInput,
  signal: AbortSignal
): Promise<RunResponse> {
  const query = simulationQuery(input, { replay: true, compare: true });
  const response = await fetch(`${api}/v1/simulation?${query}`, {
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(42_000)]),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new ReplayError(
      data.error ?? "No replay available. Try a shorter lookback."
    );
  }
  if (
    data.pool !== input.pool ||
    data.minutes !== input.minutes ||
    (input.end !== undefined && data.end !== input.end) ||
    data.start !== data.end - input.minutes * intervalMs["1m"] ||
    !Number.isFinite(data.pnl)
  ) {
    throw new ReplayError("Unexpected simulation result. Please retry.");
  }
  return data;
}

export function useReplay(onReplay: (run: SimulationResult) => void) {
  const [session, setSession] = useState<Session>();
  const [request, setRequest] = useState<SimulationInput>();
  const [error, setError] = useState("");
  const active = useRef<AbortController | undefined>(undefined);
  const queued = useRef<SimulationInput | undefined>(undefined);
  const edits = useRef<ReturnType<typeof positionReplay> | undefined>(
    undefined
  );

  useEffect(
    () => () => {
      active.current?.abort();
      edits.current?.dispose();
    },
    []
  );

  function stop() {
    active.current?.abort();
    active.current = undefined;
    queued.current = undefined;
    edits.current?.dispose();
    edits.current = undefined;
    setRequest(undefined);
    setError("");
  }

  function clear() {
    stop();
    setSession(undefined);
  }

  function revise(input: SimulationInput | string) {
    if (active.current) {
      // While a new period is loading, keep only the latest deposit/range.
      // The previous snapshot belongs to a different time window.
      queued.current = typeof input === "string" ? undefined : input;
      return;
    }
    if (!edits.current) {
      clear();
      return;
    }
    setError("");
    edits.current.update(typeof input === "string" ? undefined : input);
  }

  function begin(
    { snapshot, comparison, ...initial }: RunResponse,
    fit: boolean
  ) {
    if (
      snapshot?.version === 1 &&
      snapshot.start === initial.start &&
      snapshot.end === initial.end
    ) {
      edits.current = positionReplay(snapshot, (result) => {
        if (result) {
          setSession({
            initial,
            result,
            comparison,
            snapshot,
            interactive: true,
          });
          setError("");
        } else {
          setError(
            "Couldn’t update the simulation. Showing the last valid result."
          );
        }
      });
    }
    // The chart receives the initial result only. Repricing must not refit
    // its viewport or replace the original entry and close marks.
    setSession({
      initial,
      comparison,
      result: initial,
      snapshot: edits.current ? snapshot : undefined,
      interactive: !!edits.current,
    });
    if (fit) {
      onReplay(initial);
    }
    if (queued.current) {
      edits.current?.update(queued.current);
      queued.current = undefined;
    }
  }

  async function run(input: SimulationInput, fit = input.end === undefined) {
    // Keep the last result mounted during a historical refresh. Aborting
    // also prevents a slower, older response from undoing a second drag.
    stop();
    if (fit) {
      setSession(undefined);
    }
    const controller = new AbortController();
    active.current = controller;
    setRequest(input);
    try {
      const response = await requestReplay(input, controller.signal);
      if (!controller.signal.aborted) {
        begin(response, fit);
      }
    } catch (reason) {
      if (!controller.signal.aborted) {
        setSession(undefined);
        setError(replayError(reason));
      }
    } finally {
      if (!controller.signal.aborted) {
        active.current = undefined;
        setRequest(undefined);
      }
    }
  }

  return { clear, stop, run, revise, request, session, error };
}
