import type { SubscriptionUpdate, Tick } from "@fabriq/longtail-contracts";
import { api } from "./data";
import { appendSlots } from "./pool-series";

type Swaps = { connected: boolean; slots: Tick[] };
type Listener = (update: Swaps) => void;
const streams = new Map<string, ReturnType<typeof stream>>();
const socketUrl = `${api.replace(/^http/, "ws")}/v1/live`;

// The chart and all paper positions for a pool share a single subscription.
function stream(pool: string) {
  const listeners = new Set<Listener>();
  let data: Swaps = { connected: false, slots: [] };
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout>;
  let delay = 1000;
  function publish(next: Swaps) {
    data = next;
    for (const listener of listeners) {
      listener(data);
    }
  }
  function connect() {
    if (!listeners.size) {
      return;
    }
    const ws = new WebSocket(`${socketUrl}?pool=${pool}`);
    socket = ws;
    ws.onopen = () => {
      delay = 1000;
      publish({ ...data, connected: true });
    };
    ws.onmessage = ({ data: payload }) => {
      try {
        const update: SubscriptionUpdate = JSON.parse(payload);
        if (update.type === "ticks" && Array.isArray(update.ticks)) {
          const slots = appendSlots(data.slots, update.ticks, pool);
          if (slots !== data.slots) {
            publish({ ...data, slots });
          }
        }
      } catch {
        ws.close();
      }
    };
    ws.onclose = () => {
      if (!listeners.size) {
        return;
      }
      publish({ ...data, connected: false });
      retry = setTimeout(connect, delay);
      delay = Math.min(15_000, delay * 2);
    };
  }
  queueMicrotask(connect);
  return (listener: Listener) => {
    listeners.add(listener);
    listener(data);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) {
        streams.delete(pool);
        clearTimeout(retry);
        socket?.close();
      }
    };
  };
}
export function watchPool(pool: string, listener: Listener) {
  const subscribe = streams.get(pool) ?? stream(pool);
  streams.set(pool, subscribe);
  return subscribe(listener);
}
