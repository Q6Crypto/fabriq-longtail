import type { SimulationInput } from "@fabriq/ranchlab-contracts";
import {
  type ReplaySnapshot,
  replay,
  restoreReplay,
} from "@fabriq/ranchlab-contracts/replay";

type Message = { snapshot: ReplaySnapshot } | { input: SimulationInput };

let windowData: ReturnType<typeof restoreReplay>;

self.onmessage = ({ data }: MessageEvent<Message>) => {
  if ("snapshot" in data) {
    windowData = restoreReplay(data.snapshot);
    return;
  }
  try {
    self.postMessage(replay(data.input, windowData.market, windowData.data));
  } catch {
    self.postMessage(null);
  }
};
