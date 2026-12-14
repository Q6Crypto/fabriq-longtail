import { type ComparisonMessage, peerReplay } from "./peer-replay";

let active: ReturnType<typeof peerReplay> | undefined;
self.onmessage = ({ data }: MessageEvent<ComparisonMessage>) => {
  if (data.window) {
    active?.dispose();
    active = peerReplay(data.window, data, (update) =>
      self.postMessage(update)
    );
  } else {
    active?.update(data);
  }
};
