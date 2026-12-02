import { aiQueueMaxAge } from "../../../../../../packages/shared/aiDiagnostics.mjs";
import type { AiDiagnosticEvent } from "./aiDiagnostics";

type QueueItem = { actor: string; event: AiDiagnosticEvent };
let database: Promise<IDBDatabase> | undefined;

function openDatabase() {
  const opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("liteasy-ai-diagnostics", 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore("events", { keyPath: ["actor", "event.id"] });
      store.createIndex("actor", "actor");
      store.createIndex("age", "event.occurredAt");
    };
    request.onsuccess = () => {
      const connection = request.result;
      connection.onversionchange = () => { connection.close(); database = undefined; };
      resolve(connection);
    };
    request.onerror = () => reject(request.error);
  });
  return opening.catch((error: unknown) => { database = undefined; throw error; });
}

async function transact<T>(run: (store: IDBObjectStore, result: (value: T) => void) => void): Promise<T> {
  const db = await (database ??= openDatabase());
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction("events", "readwrite");
    let value: T;
    transaction.oncomplete = () => resolve(value);
    transaction.onabort = () => reject(transaction.error);
    run(transaction.objectStore("events"), (result) => { value = result; });
  });
}

function prune(store: IDBObjectStore) {
  const oldestAllowed = new Date(Date.now() - aiQueueMaxAge).toISOString();
  const request = store.index("age").openCursor(IDBKeyRange.upperBound(oldestAllowed, true));
  request.onsuccess = () => {
    const cursor = request.result;
    if (cursor) { cursor.delete(); cursor.continue(); }
  };
}

export function enqueueAiDiagnostic(actor: string, event: AiDiagnosticEvent, current: () => boolean) {
  return transact<void>((store) => {
    if (!current()) return;
    prune(store);
    store.put({ actor, event } satisfies QueueItem);
    const request = store.index("actor").getAll(actor);
    request.onsuccess = () => {
      const items = (request.result as QueueItem[]).sort((a, b) => b.event.occurredAt.localeCompare(a.event.occurredAt));
      for (const item of items.slice(200)) store.delete([actor, item.event.id]);
    };
  });
}

export function readAiDiagnostics(actor: string) {
  return transact<AiDiagnosticEvent[]>((store, result) => {
    prune(store);
    const request = store.index("actor").getAll(actor);
    request.onsuccess = () => result((request.result as QueueItem[]).map(({ event }) => event)
      .filter((event) => Date.parse(event.occurredAt) >= Date.now() - aiQueueMaxAge)
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt)).slice(0, 25));
  });
}

export function removeAiDiagnostics(actor: string, ids?: Set<string>) {
  return transact<void>((store) => {
    const request = store.index("actor").openKeyCursor(actor);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const [, id] = cursor.primaryKey as [string, string];
      if (!ids || ids.has(id)) store.delete(cursor.primaryKey);
      cursor.continue();
    };
  });
}
