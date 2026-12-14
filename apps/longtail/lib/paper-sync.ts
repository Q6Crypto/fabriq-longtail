import type { PaperHistory } from "@fabriq/longtail-contracts";
import { api } from "./data";
import {
  minute,
  type PaperFeed,
  type PaperRecord,
  settlePaper,
  startMinute,
} from "./paper";
import { readPaper, writePaper } from "./paper-db";

export function groupOpen(records: PaperRecord[]) {
  const groups = new Map<string, PaperRecord[]>();
  for (const record of records) {
    if (record.closedAt === null) {
      const group = groups.get(record.pool) ?? [];
      group.push(record);
      groups.set(record.pool, group);
    }
  }
  return groups;
}

async function history(pool: string, from: number, signal: AbortSignal) {
  const query = new URLSearchParams({ pool, from: String(from) });
  const response = await fetch(`${api}/v1/paper?${query}`, {
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(40_000)]),
  });
  if (!response.ok) {
    throw new Error("History unavailable");
  }
  const page: PaperHistory = await response.json();
  if (
    page.start !== from ||
    !Number.isSafeInteger(page.end) ||
    page.end < from ||
    page.end > startMinute(Date.now() + minute) ||
    !Array.isArray(page.rows) ||
    page.rows.length * minute !== page.end - from
  ) {
    throw new Error("Invalid history page");
  }
  return page;
}

type Sync = {
  signal: AbortSignal;
  update: (pool: string, feed: PaperFeed) => void;
  reload: () => Promise<void>;
  storageError: () => void;
};

async function checkpoint(
  records: PaperRecord[],
  page: PaperHistory,
  sync: Sync
) {
  const next = records.map((record) => settlePaper(record, page));
  let conflict = false;
  for (const [index, record] of next.entries()) {
    if (record === records[index] || sync.signal.aborted) {
      continue;
    }
    try {
      if (!(await writePaper(record))) {
        conflict = true;
      }
    } catch (error) {
      sync.storageError();
      throw error;
    }
  }
  await sync.reload();
  if (conflict) {
    return groupOpen(await readPaper()).get(records[0].pool) ?? [];
  }
  return next;
}

async function catchUp(pool: string, group: PaperRecord[], sync: Sync) {
  const target = startMinute(Date.now() - 12_000);
  let records = group;
  let from = Math.min(...records.map((p) => p.through));
  if (from < target) {
    sync.update(pool, { state: "syncing" });
  }
  while (!sync.signal.aborted && records.length) {
    const page = await history(pool, from, sync.signal);
    if (page.end > from && !sync.signal.aborted) {
      records = await checkpoint(records, page, sync);
    }
    if (page.end >= target || page.end === from) {
      sync.update(pool, { state: "ready", latest: page.latest });
      return;
    }
    from = page.end;
  }
}

export function schedulePaper(sync: Sync) {
  let timer: ReturnType<typeof setTimeout>;
  async function refresh() {
    if (sync.signal.aborted) {
      return;
    }
    try {
      const groups = groupOpen(await readPaper());
      const queue = groups.entries();
      async function consume() {
        for (const [pool, group] of queue) {
          if (sync.signal.aborted) {
            return;
          }
          try {
            await catchUp(pool, group, sync);
          } catch {
            sync.update(pool, { state: "delayed" });
          }
        }
      }
      // Pool histories are independent. Keep the total number of simultaneous
      // requests bounded even when returning to many positions after weeks.
      await Promise.all([consume(), consume()]);
    } catch {
      sync.storageError();
    }
    if (!sync.signal.aborted) {
      // Give the indexer time to finalize the last full UTC minute.
      const delay = minute - ((Date.now() - 18_000) % minute);
      timer = setTimeout(refresh, delay);
    }
  }
  refresh();
  return () => clearTimeout(timer);
}
