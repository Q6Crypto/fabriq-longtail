import { type ComparisonMessage, peerReplay } from "./peer-replay";

let active: ReturnType<typeof peerReplay> | undefined;
self.onmessage = ({ data }: MessageEvent<ComparisonMessage>) => {
  if ("retry" in data) {
    active?.retry(data.retry);
    return;
  }
  if (data.window) {
    active?.dispose();
    active = peerReplay(data.window, data, (update) =>
      self.postMessage(update)
    );
  } else {
    active?.update(data);
  }
};
