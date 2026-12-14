import type { PaperRecord } from "./paper";

const database = "fabriq-longtail-paper";
const positions = "positions";

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(positions, { keyPath: "id" });
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    request.onblocked = () => {
      // IndexedDB can still finish opening after a blocking tab goes away.
      request.onsuccess = () => request.result.close();
      reject(new Error("Another tab is blocking paper trading storage."));
    };
  });
}

async function transact<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => () => T
) {
  const db = await openDatabase();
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

export function readPaper() {
  return transact<PaperRecord[]>("readonly", (store) => {
    const request = store.getAll();
    return () => request.result;
  });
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
  const saved = await transact("readwrite", (store) => {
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
