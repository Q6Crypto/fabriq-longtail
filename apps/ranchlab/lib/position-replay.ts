import type {
  SimulationInput,
  SimulationResult,
} from "@fabriq/ranchlab-contracts";
import {
  type ReplaySnapshot,
  replay,
  restoreReplay,
} from "@fabriq/ranchlab-contracts/replay";

type Result = SimulationResult | null;

// Keep at most one calculation running and the latest pending input. This
// avoids a backlog of keystrokes or pointer moves on a 43,200-minute window.
export function positionReplay(
  snapshot: ReplaySnapshot,
  publish: (result: Result) => void,
  clock: Pick<Window, "requestAnimationFrame" | "cancelAnimationFrame"> = window
) {
  let worker: Worker | undefined;
  let local: ReturnType<typeof restoreReplay> | undefined;
  let current: SimulationInput | undefined;
  let pending: SimulationInput | undefined;
  let frame = 0;
  let discard = false;
  let closed = false;

  function schedule() {
    if (pending && !current && !frame && !closed) {
      frame = clock.requestAnimationFrame(calculate);
    }
  }

  function finish(result: Result) {
    current = undefined;
    if (!(closed || discard) && (result || !pending)) {
      publish(result);
    }
    schedule();
  }

  function calculate() {
    frame = 0;
    if (!pending || closed) {
      return;
    }
    current = pending;
    pending = undefined;
    discard = false;
    if (worker) {
      worker.postMessage({ input: current });
      return;
    }
    // Same math in browsers where a worker cannot be started.
    try {
      local ??= restoreReplay(snapshot);
      finish(replay(current, local.market, local.data));
    } catch {
      finish(null);
    }
  }

  function fallback() {
    worker?.terminate();
    worker = undefined;
    if (!discard) {
      pending ??= current;
    }
    current = undefined;
    schedule();
  }

  try {
    worker = new Worker(new URL("./replay-worker.ts", import.meta.url), {
      type: "module",
      name: "ranchlab-replay",
    });
    worker.onmessage = (event: MessageEvent<Result>) => finish(event.data);
    worker.onerror = (event) => {
      event.preventDefault();
      fallback();
    };
    worker.onmessageerror = fallback;
    worker.postMessage({ snapshot });
  } catch {
    fallback();
  }

  return {
    update(input?: SimulationInput) {
      if (!input) {
        discard = true;
      }
      pending = input;
      schedule();
    },
    dispose() {
      closed = true;
      clock.cancelAnimationFrame(frame);
      worker?.terminate();
    },
  };
}
