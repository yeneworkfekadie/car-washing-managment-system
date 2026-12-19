import { openDB, type IDBPDatabase } from 'idb';

/**
 * Offline action queue backed by IndexedDB.
 * Attendant POS mutations are enqueued when the API is unreachable and
 * flushed FIFO when connectivity returns.
 */

const DB_NAME = 'cwms-offline';
const STORE = 'action-queue';

export interface QueuedAction {
  id?: number;
  path: string;
  method: string;
  body?: unknown;
  enqueuedAt: string;
  attempts: number;
}

let dbPromise: Promise<IDBPDatabase> | null = null;

function db() {
  dbPromise ??= openDB(DB_NAME, 1, {
    upgrade(d) {
      if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { autoIncrement: true });
    },
  });
  return dbPromise;
}

export async function enqueueAction(path: string, method: string, body?: unknown) {
  const d = await db();
  await d.add(STORE, {
    path, method, body,
    enqueuedAt: new Date().toISOString(),
    attempts: 0,
  } satisfies QueuedAction);
}

export async function pendingCount(): Promise<number> {
  const d = await db();
  return d.count(STORE);
}

export async function listPending(): Promise<QueuedAction[]> {
  const d = await db();
  return (await d.getAll(STORE)) as QueuedAction[];
}

/** Flush queued actions in FIFO order. Returns count of remaining items. */
export async function flushQueue(
  send: (a: QueuedAction) => Promise<boolean>
): Promise<number> {
  const d = await db();
  const items = (await d.getAll(STORE)) as QueuedAction[];
  let remaining = items.length;
  for (const item of items) {
    const ok = await send(item);
    if (ok) {
      await d.delete(STORE, item.id!);
      remaining--;
    } else {
      await d.put(STORE, { ...item, attempts: item.attempts + 1 }, item.id!);
      break; // preserve order — retry the rest later
    }
  }
  return remaining;
}

export async function clearQueue() {
  const d = await db();
  await d.clear(STORE);
}
