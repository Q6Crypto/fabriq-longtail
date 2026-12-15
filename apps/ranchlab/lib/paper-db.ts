import { previousNamespace } from "./legacy-namespace";
import type { PaperRecord } from "./paper";

const database = "fabriq-ranchlab-paper";
const positions = "positions";
const migrated = `${database}:migrated`;

function openDatabase(name: string, seed?: PaperRecord[]) {
  return new Promise<IDBDatabase | null>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    let missing = false;
    request.onupgradeneeded = () => {
      if (!seed) {
        // A lookup must never create an empty database.
        missing = true;
        request.transaction?.abort();
        return;
      }
      // Creation and import commit together. Even simultaneous tabs can
      // only seed once, and later opens never overwrite updated positions.
      const store = request.result.createObjectStore(positions, {
        keyPath: "id",
      });
      for (const record of seed) {
        store.add(record);
      }
    };
    request.onerror = () => (missing ? resolve(null) : reject(request.error));
    request.onsuccess = () => resolve(request.result);
    request.onblocked = () => {
      // IndexedDB can still finish opening after a blocking tab goes away.
      request.onsuccess = () => request.result.close();
      reject(new Error("Another tab is blocking paper trading storage."));
    };
  });
}

async function initialPositions() {
  try {
    if (localStorage.getItem(migrated)) {
      return [];
    }
  } catch {
    // IndexedDB may be available independently of local storage.
  }
  const previous = await openDatabase(`fabriq-${previousNamespace}-paper`);
  return previous ? readPositions(previous) : [];
}

async function openPaper() {
  const existing = await openDatabase(database);
  if (existing) {
    return existing;
  }
  const seed = await initialPositions();
  const db = await openDatabase(database, seed);
  if (!db) {
    throw new Error("Paper storage unavailable.");
  }
  if (seed.length) {
    try {
      // Deleting the new database should not restore the old snapshot.
      localStorage.setItem(migrated, "1");
    } catch {
      // An existing database, even an empty one, always wins.
    }
  }
  return db;
}

async function transact<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => () => T
) {
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(positions, mode);
      transaction.onabort = () =>
        reject(transaction.error ?? new Error("Paper storage unavailable."));
      const result = run(transaction.objectStore(positions));
      transaction.oncomplete = () => resolve(result());
    });
  } finally {
    db.close();
  }
}

function readPositions(db: IDBDatabase) {
  return transact<PaperRecord[]>(db, "readonly", (store) => {
    const request = store.getAll();
    return () => request.result;
  });
}

export async function readPaper() {
  return readPositions(await openPaper());
}

function accepts(previous: PaperRecord | undefined, next: PaperRecord) {
  if (!previous) {
    return next.version === 0 && next.closedAt === null;
  }
  return (
    previous.closedAt === null &&
    previous.pool === next.pool &&
    next.version === previous.version + 1
  );
}

// The version check and put share one transaction so a late fee update
// from another tab cannot undo a close or overwrite a newer checkpoint.
export async function writePaper(next: PaperRecord) {
  const saved = await transact(await openPaper(), "readwrite", (store) => {
    const request = store.get(next.id);
    let accepted = false;
    request.onsuccess = () => {
      accepted = accepts(request.result, next);
      if (accepted) {
        try {
          store.put(next);
        } catch {
          store.transaction.abort();
        }
      }
    };
    return () => accepted;
  });
  if (saved) {
    notify();
  }
  return saved;
}

// Share one channel per tab. A sender never receives its own messages.
let channel: BroadcastChannel | null = null;
let watchers = 0;
function openChannel() {
  try {
    return new BroadcastChannel(database);
  } catch {
    return null;
  }
}

function notify() {
  const sender = channel ?? openChannel();
  try {
    if (sender) {
      sender.postMessage("changed");
    } else {
      localStorage.setItem(database, "changed");
      localStorage.removeItem(database);
    }
  } catch {
    // The commit succeeded. Other tabs can refresh when visible.
  } finally {
    if (sender !== channel) {
      sender?.close();
    }
  }
}

export function watchPaper(onChange: () => void) {
  channel ??= openChannel();
  watchers += 1;
  const storage = (event: StorageEvent) => {
    if (event.key === database && event.newValue === "changed") {
      onChange();
    }
  };
  const visible = () => {
    if (!document.hidden) {
      onChange();
    }
  };
  channel?.addEventListener("message", onChange);
  window.addEventListener("storage", storage);
  document.addEventListener("visibilitychange", visible);
  return () => {
    document.removeEventListener("visibilitychange", visible);
    window.removeEventListener("storage", storage);
    channel?.removeEventListener("message", onChange);
    watchers -= 1;
    if (!watchers) {
      channel?.close();
      channel = null;
    }
  };
}
