import {
  type PeerResult,
  type PriceRange,
  type RankedPool,
  supportsRanges,
} from "@fabriq/ranchlab-contracts";
import {
  type ReplaySnapshot,
  replay,
  restoreReplay,
} from "@fabriq/ranchlab-contracts/replay";

type History = ReturnType<typeof restoreReplay>;
type Unavailable = "insufficient" | "retryable" | "expired";
export type PeerOutcome =
  | PeerResult
  | Unavailable
  | "range-required"
  | "missing-bin-step"
  | null;
export type ComparisonWindow = {
  api: string;
  run: string;
  pools: RankedPool[];
  pairPools?: RankedPool[];
  start: number;
  end: number;
};
export type PositionEdit = {
  capital: number;
  range: PriceRange | null;
  costUsd?: number;
  pairOnly?: boolean;
  providerPools?: RankedPool[];
};
export type PeerUpdate = PositionEdit & {
  peers: Map<string, PeerOutcome>;
};
export type ComparisonMessage =
  | (PositionEdit & { window?: ComparisonWindow })
  | { retry: string };

async function readPeer(
  window: ComparisonWindow,
  pool: RankedPool,
  signal: AbortSignal
): Promise<History | Unavailable> {
  const query = new URLSearchParams({ run: window.run, pool: pool.address });
  const url = `${window.api}/v1/comparison?${query}`;
  const response = await fetchPeer(url, signal);
  if (typeof response === "string") {
    return response;
  }
  if (response.status === 422) {
    return "insufficient";
  }
  if (!response.ok) {
    throw new Error("Invalid pool history.");
  }
  const row: { pool: string; snapshot: ReplaySnapshot } = await response.json();
  const { snapshot } = row;
  if (
    row.pool !== pool.address ||
    snapshot.start !== window.start ||
    snapshot.end !== window.end ||
    snapshot.market.dex !== pool.dex
  ) {
    throw new Error("Invalid pool history.");
  }
  return restoreReplay(snapshot);
}
async function fetchPeer(
  url: string,
  signal: AbortSignal
): Promise<Response | Unavailable> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const response = await fetch(url, {
      cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(40_000)]),
    }).catch(() => null);
    if (!response || response.status >= 500) {
      return "retryable";
    }
    if (response.status === 404 || response.status === 410) {
      return "expired";
    }
    if (response.status === 429) {
      if (attempt === 4) {
        return "retryable";
      }
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
      continue;
    }
    return response;
  }
  return "retryable";
}
export function pricePeer(
  pool: string,
  history: History,
  edit: PositionEdit
): PeerOutcome {
  const { data, market } = history;
  const minutes = (data.history.end - data.history.start) / 60_000;
  // Bounds are USD per base token. Each replay converts them at that pool's
  // opening quote price, then snaps to the venue's own grid.
  const range = supportsRanges(market) ? edit.range : null;
  // A full-range source provides no bounds to translate. Never let a
  // concentrated market fall through to constant-product reserve math.
  if (!range && supportsRanges(market)) {
    return "range-required";
  }
  if (market.dex === "meteora_dlmm" && !market.binStep) {
    return "missing-bin-step";
  }
  try {
    const result = replay(
      { pool, minutes, range, capital: edit.capital, costUsd: edit.costUsd },
      market,
      data
    );
    return {
      fees: result.fees,
      poolFees: result.poolFees,
      pnl: result.pnl,
      maxDrawdown: result.maxDrawdown,
      holdValue: result.holdValue,
      impermanentLoss: result.impermanentLoss,
      inRange: result.inRange,
      effectiveRange: result.effectiveRange,
      coverage: result.coverage,
      helius: result.helius,
    };
  } catch {
    return null;
  }
}

// Load two pools at a time, independently of the selected pool's replay.
// Retain their decoded history so price and capital edits never read it again.
export function peerReplay(
  window: ComparisonWindow,
  initial: PositionEdit,
  publish: (update: PeerUpdate) => void,
  read = readPeer
) {
  const controller = new AbortController();
  const { signal } = controller;
  const started = new Set<string>();
  const histories = new Map<string, History>();
  const results = new Map<string, PeerOutcome>();
  let latest = initial;
  let inFlight = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function send() {
    publish({
      capital: latest.capital,
      range: latest.range,
      costUsd: latest.costUsd,
      pairOnly: latest.pairOnly,
      peers: new Map(results),
    });
  }
  function recalculate() {
    timer = undefined;
    for (const [address, history] of histories) {
      results.set(address, pricePeer(address, history, latest));
    }
    send();
  }
  async function load(pool: RankedPool) {
    const history = await read(window, pool, signal).catch(() => null);
    inFlight -= 1;
    if (signal.aborted) {
      return;
    }
    if (history === null || typeof history === "string") {
      results.set(pool.address, history);
    } else {
      histories.set(pool.address, history);
      results.set(pool.address, pricePeer(pool.address, history, latest));
    }
    loadVisible();
    if (!timer) {
      send();
    }
  }
  function startPeer(pool: RankedPool) {
    if (started.has(pool.address)) {
      return;
    }
    if (!latest.range && supportsRanges(pool)) {
      results.set(pool.address, "range-required");
      return;
    }
    results.delete(pool.address);
    if (inFlight < 2) {
      started.add(pool.address);
      inFlight += 1;
      load(pool);
    }
  }
  // Finish in-flight requests after a scope change but only start new reads
  // for the visible ranking. Overlapping pools share one history per replay.
  function loadVisible() {
    if (signal.aborted) {
      return;
    }
    const visible =
      latest.providerPools ??
      (latest.pairOnly && window.pairPools ? window.pairPools : window.pools);
    for (const pool of visible) {
      startPeer(pool);
    }
  }
  queueMicrotask(() => {
    loadVisible();
    if (!signal.aborted && results.size > 0) {
      send();
    }
  });
  return {
    retry(address: string) {
      if (signal.aborted || results.get(address) !== "retryable") {
        return;
      }
      started.delete(address);
      results.delete(address);
      loadVisible();
      send();
    },
    update(edit: PositionEdit) {
      const changed =
        latest.pairOnly !== edit.pairOnly ||
        Boolean(latest.range) !== Boolean(edit.range) ||
        latest.providerPools !== edit.providerPools;
      latest = edit;
      if (changed) {
        loadVisible();
      }
      timer ??= setTimeout(recalculate, 0);
    },
    dispose() {
      controller.abort();
      clearTimeout(timer);
    },
  };
}
