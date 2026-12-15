import {
  addressPattern,
  type Discovery,
  type Pool,
  type SubscriptionUpdate,
  type Tick,
  type Token,
} from "@fabriq/ranchlab-contracts";

export function subscription(input: unknown) {
  if (
    !Array.isArray(input) ||
    input.length > 60 ||
    input.some((mint) => typeof mint !== "string" || !addressPattern.test(mint))
  ) {
    return null;
  }
  return new Set<string>(input);
}

export function index(data: Discovery) {
  const tokens = new Map(data.tokens.map((t) => [t.mint, t]));
  const pools = new Map<string, Pool[]>();
  for (const pool of data.pools) {
    const entries = pools.get(pool.base) ?? [];
    entries.push(pool);
    pools.set(pool.base, entries);
  }
  const byAddress = new Map(data.pools.map((p) => [p.address, p.base]));
  return {
    byAddress,
    update(mints: Set<string>): SubscriptionUpdate {
      const venues: Pool[] = [];
      const metadata = new Set(mints);
      for (const mint of mints) {
        for (const pool of pools.get(mint) ?? []) {
          venues.push(pool);
          metadata.add(pool.quote);
        }
      }
      const rows: Token[] = [];
      for (const mint of metadata) {
        const token = tokens.get(mint);
        if (token) {
          rows.push(token);
        }
      }
      return {
        type: "prices",
        asOf: data.asOf,
        mints: [...mints],
        tokens: rows,
        pools: venues,
      };
    },
  };
}

// Ticks are USD marks for a base mint. Two pools of one mint can update in
// one poll. Keep the newest mark independently of the worker Map's order.
export function latestMarks(ticks: Tick[], byAddress: Map<string, string>) {
  const marks = new Map<string, Tick>();
  for (const tick of ticks) {
    const mint = byAddress.get(tick.pool);
    if (mint && tick.slot > (marks.get(mint)?.slot ?? 0)) {
      marks.set(mint, tick);
    }
  }
  return marks;
}

// Each socket has its own cursor so a new subscription also sees recent
// marks. A slow or disconnected peer cannot consume another peer's update.
export function changesFor(
  mints: Set<string>,
  seen: Map<string, number>,
  marks: Map<string, Tick>
) {
  const selected: Tick[] = [];
  for (const mint of mints) {
    const mark = marks.get(mint);
    if (mark && mark.slot > (seen.get(mint) ?? 0)) {
      seen.set(mint, mark.slot);
      selected.push(mark);
    }
  }
  return selected;
}

// A pool's slot candles must never be collapsed to a single mint price.
// Build the batches only once for all connected viewers of each pool.
export function poolBatches(ticks: Tick[]) {
  const batches = new Map<string, Tick[]>();
  for (const tick of ticks) {
    const batch = batches.get(tick.pool);
    if (batch) {
      batch.push(tick);
    } else {
      batches.set(tick.pool, [tick]);
    }
  }
  for (const batch of batches.values()) {
    batch.sort((a, b) => a.slot - b.slot);
  }
  return batches;
}

export function poolChanges(
  cursor: { pool: string; slot: number },
  batches: ReadonlyMap<string, Tick[]>
) {
  const changes: Tick[] = [];
  for (const tick of batches.get(cursor.pool) ?? []) {
    if (tick.slot > cursor.slot) {
      changes.push(tick);
      cursor.slot = tick.slot;
    }
  }
  return changes;
}
