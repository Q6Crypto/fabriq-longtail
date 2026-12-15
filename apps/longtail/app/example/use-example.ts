import { useEffect, useState } from "react";
import { type Capture, captures, checkExample, type Day } from "./day";

export function useExample(example: Capture) {
  const [day, load] = useState<Day>();
  const [retry, request] = useState(0);
  const [error, fail] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      const response = await fetch(captures[example].file, {
        signal: controller.signal,
        mode: "same-origin",
        cache: retry ? "reload" : "default",
      });
      if (!response.ok) {
        throw new Error("Snapshot unavailable");
      }
      const verified = await checkExample(await response.json(), example);
      if (!controller.signal.aborted) {
        load(verified);
      }
    }
    read().catch(() => {
      if (!controller.signal.aborted) {
        fail(true);
      }
    });
    return () => controller.abort();
  }, [retry, example]);
  return {
    day,
    error,
    repeat: () => {
      fail(false);
      request((value) => value + 1);
    },
  };
}
