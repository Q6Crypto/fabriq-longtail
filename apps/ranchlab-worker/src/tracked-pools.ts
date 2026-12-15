import { addressPattern, type Discovery } from "@fabriq/ranchlab-contracts";
import { getMarket, type MarketData } from "./comparisons";
import { loadIndexedPool } from "./discovery";

// A chart refreshes every 30 seconds and an open position every minute.
// Keep token orientation for live swaps across refreshes. Price marks have
// a much shorter lifetime and always carry their original observation time.
const watchMs = 180_000;
const refreshMs = 15_000;
type Entry = { pair?: MarketData; refreshAt: number; expires: number };

export function createTrackedPools(
  load: (address: string) => Promise<MarketData | undefined> = loadIndexedPool,
  now = Date.now
) {
  const entries = new Map<string, Entry>();
  const pending = new Map<string, Promise<MarketData | undefined>>();

  function remember(address: string, pair?: MarketData) {
    const at = now();
    entries.delete(address);
    while (entries.size >= 2048) {
      const first = entries.keys().next().value;
      if (!first) {
        break;
      }
      entries.delete(first);
    }
    entries.set(address, {
      pair,
      refreshAt: at + refreshMs,
      expires: at + watchMs,
    });
    return pair;
  }

  function watched(address: string) {
    const entry = entries.get(address);
    return entry && entry.expires > now() ? entry.pair : undefined;
  }

  async function resolve(snapshot: Discovery, address: string) {
    if (!addressPattern.test(address)) {
      return;
    }
    const listed = getMarket(snapshot, address);
    if (listed) {
      return remember(address, listed);
    }
    const entry = entries.get(address);
    if (entry && entry.refreshAt > now()) {
      return entry.pair;
    }
    const inFlight = pending.get(address);
    if (inFlight) {
      return inFlight;
    }
    if (pending.size >= 8) {
      throw new Error("Pool lookup busy");
    }
    const request = load(address).then((pair) => remember(address, pair));
    pending.set(address, request);
    try {
      return await request;
    } finally {
      pending.delete(address);
    }
  }

  return { resolve, watched };
}

export const trackedPools = createTrackedPools();
