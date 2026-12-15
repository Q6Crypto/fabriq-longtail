import { useEffect, useState } from "react";
import { previewClock } from "./replay-window";

export function useSettledMinute(follow: boolean) {
  const [end, setEnd] = useState(() => previewClock(Date.now()).end);
  useEffect(() => {
    if (!follow) {
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    function sync() {
      clearTimeout(timer);
      if (document.hidden) {
        return;
      }
      const now = Date.now();
      const clock = previewClock(now);
      setEnd(clock.end);
      timer = setTimeout(sync, clock.next - now);
    }
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [follow]);
  return end;
}
