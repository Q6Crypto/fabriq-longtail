import type { Discovery, SubscriptionUpdate } from "@fabriq/ranchlab-contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./data";

const socketUrl = `${api.replace(/^http/, "ws")}/v1/live`;
export function applyChanges(data: Discovery, msg: SubscriptionUpdate) {
  if (msg.type === "ticks") {
    const ticks = new Map(msg.ticks.map((t) => [t.pool, t]));
    const prices = new Map<string, number>();
    for (const pool of data.pools) {
      const tick = ticks.get(pool.address);
      if (tick && tick.time >= data.asOf) {
        prices.set(pool.base, tick.marketPrice ?? tick.price);
      }
    }
    return {
      ...data,
      tokens: data.tokens.map((t) =>
        prices.has(t.mint) ? { ...t, price: prices.get(t.mint) ?? null } : t
      ),
    };
  }
  if (msg.asOf < data.asOf) {
    return data;
  }
  // Each subscribed mint is a full replacement, even if it just lost its last pool.
  const covered = new Set(msg.mints);
  const tokens = new Map(data.tokens.map((t) => [t.mint, t]));
  for (const token of msg.tokens) {
    tokens.set(token.mint, token);
  }
  const changed = new Set(msg.pools.map((p) => p.address));
  return {
    ...data,
    asOf: msg.asOf,
    tokens: [...tokens.values()],
    pools: [
      ...data.pools.filter(
        (p) => !(covered.has(p.base) || changed.has(p.address))
      ),
      ...msg.pools,
    ],
  };
}

export function useMarket() {
  const [data, set] = useState<Discovery | null>(null);
  const [online, setOnline] = useState(false);
  const [error, setError] = useState(false);
  const socket = useRef<WebSocket | null>(null);
  const selected = useRef("[]");
  const subscribe = useCallback((ids: string[]) => {
    const next = JSON.stringify(ids);
    if (next === selected.current) {
      return;
    }
    selected.current = next;
    if (socket.current?.readyState === 1) {
      socket.current.send(next);
    }
  }, []);
  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`${api}/v1/discovery`, {
        cache: "no-store",
      });
      if (!response.ok) {
        throw new Error("Discovery unavailable");
      }
      const next: Discovery = await response.json();
      set((previous) =>
        previous && previous.asOf > next.asOf ? previous : next
      );
      setError(false);
    } catch {
      setError(true);
    }
  }, []);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const connect = () => {
      const ws = new WebSocket(socketUrl);
      socket.current = ws;
      ws.onopen = () => {
        setOnline(true);
        ws.send(selected.current);
      };
      ws.onmessage = (event) => {
        const update = JSON.parse(event.data) as SubscriptionUpdate;
        set((current) => (current ? applyChanges(current, update) : current));
      };
      ws.onclose = () => {
        if (stopped) {
          return;
        }
        setOnline(false);
        timer = setTimeout(connect, 5000);
      };
    };
    timer = setTimeout(() => {
      refresh();
      connect();
    }, 0);
    return () => {
      stopped = true;
      socket.current?.close();
      clearTimeout(timer);
    };
  }, [refresh]);
  useEffect(() => {
    const interval = online ? 120_000 : 20_000;
    const timer = setInterval(refresh, error ? 7000 : interval);
    return () => clearInterval(timer);
  }, [error, online, refresh]);
  return { data, online, error, refresh, subscribe };
}
