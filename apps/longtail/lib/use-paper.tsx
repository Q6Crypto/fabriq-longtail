"use client";
import { usePathname } from "next/navigation";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  closePaper,
  freshPrice,
  type PaperDraft,
  type PaperFeed,
  type PaperRecord,
  type PaperView,
  paperView,
  startPaper,
} from "./paper";
import { readPaper, watchPaper, writePaper } from "./paper-db";
import { groupOpen, schedulePaper } from "./paper-sync";
import { watchPool } from "./pool-stream";

export type PaperBook = {
  ready: boolean;
  busy: boolean;
  error: string;
  positions: PaperView[];
  open: (draft: PaperDraft) => Promise<string | undefined>;
  close: (id: string) => Promise<void>;
};
const Book = createContext<PaperBook | null>(null);
const storageMessage =
  "Browser storage is unavailable. Enable site data to use paper trading.";
type Refresh = { reload: () => Promise<void>; storageError: () => void };

function useRecords() {
  const [records, set] = useState<PaperRecord[]>();
  const [error, report] = useState("");
  const sequence = useRef(0);
  const storageError = useCallback(() => report(storageMessage), []);
  const reload = useCallback(async () => {
    sequence.current += 1;
    const attempt = sequence.current;
    try {
      const data = await readPaper();
      if (attempt === sequence.current) {
        set(data);
      }
    } catch {
      storageError();
    }
  }, [storageError]);
  useEffect(() => {
    const stop = watchPaper(reload);
    reload();
    return stop;
  }, [reload]);
  return { records, error, reload, report, storageError };
}

function useFeeds(keys: string, { reload, storageError }: Refresh) {
  const [feeds, set] = useState<Record<string, PaperFeed>>({});
  const [now, clock] = useState(Date.now);
  const [visible, show] = useState(true);
  useEffect(() => {
    const toggle = () => show(!document.hidden);
    toggle();
    document.addEventListener("visibilitychange", toggle);
    return () => document.removeEventListener("visibilitychange", toggle);
  }, []);
  useEffect(() => {
    if (!(keys && visible)) {
      set({});
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const update = (pool: string, feed: PaperFeed) => {
      if (!signal.aborted) {
        set((prev) => ({ ...prev, [pool]: { ...prev[pool], ...feed } }));
        clock(Date.now());
      }
    };
    const pools = keys.split(",");
    const stops = pools.map((pool) =>
      watchPool(pool, ({ slots }) => update(pool, { tick: slots.at(-1) }))
    );
    const timer = setInterval(() => clock(Date.now()), 1000);
    const stop = schedulePaper({ signal, update, reload, storageError });
    return () => {
      controller.abort();
      clearInterval(timer);
      stop();
      for (const unsubscribe of stops) {
        unsubscribe();
      }
    };
  }, [keys, visible, storageError, reload]);
  return { feeds, now };
}

function useBook(): PaperBook {
  const { records, error, reload, report, storageError } = useRecords();
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const keys = useMemo(
    () => [...groupOpen(records ?? []).keys()].sort().join(","),
    [records]
  );
  const path = usePathname();
  const { feeds, now } = useFeeds(path === "/example" ? "" : keys, {
    reload,
    storageError,
  });
  const history = useMemo(
    () =>
      (records ?? [])
        .filter((r) => r.closedAt !== null)
        .map((r) => paperView(r, {}, 0)),
    [records]
  );
  const open = (records ?? [])
    .filter((r) => r.closedAt === null)
    .map((r) => paperView(r, { state: "syncing", ...feeds[r.pool] }, now));
  async function save(record: PaperRecord) {
    if (saving.current) {
      return false;
    }
    saving.current = true;
    setBusy(true);
    report("");
    try {
      const stored = await writePaper(record);
      if (!stored) {
        report(
          "This position changed in another tab. Check its latest value and try again."
        );
      }
      await reload();
      return stored;
    } catch {
      storageError();
      return false;
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return {
    ready: records !== undefined,
    busy,
    error,
    positions: [...open, ...history],
    async open(draft) {
      const at = Date.now();
      if (!freshPrice(draft.terms.entry, at)) {
        report("Waiting for a fresh pool price.");
        return;
      }
      const record = startPaper(draft, at, crypto.randomUUID());
      return (await save(record)) ? record.id : undefined;
    },
    async close(id) {
      const record = records?.find((p) => p.id === id);
      const view = open.find((p) => p.id === id);
      if (
        record &&
        view &&
        view.status !== "syncing" &&
        Date.now() >= record.openedAt
      ) {
        await save(closePaper(record, view, Date.now()));
      }
    },
  };
}

export function PaperProvider({ children }: { children: ReactNode }) {
  const book = useBook();
  return <Book value={book}>{children}</Book>;
}
export function usePaper() {
  const book = useContext(Book);
  if (!book) {
    throw new Error("Missing paper provider");
  }
  return book;
}
