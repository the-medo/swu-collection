import type { Draft } from './session.ts';

export type Session = {
  owner: string;
  draft: Draft;
  pending: boolean;
  resultsOnly?: boolean;
  resultSaved?: boolean;
  rejected?: boolean;
  sessionOnly?: boolean;
  checked: number;
  resultId?: string;
};

// Only the extension worker uses this database. Never send local drafts to
// page storage. Keep development and production builds separate on reload.
declare const SWUBASE_ORIGIN: string;
const name = 'companion-uploads:' + SWUBASE_ORIGIN;
const table = 'completed';
let connection: Promise<IDBDatabase> | undefined;
function database() {
  return (connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(name, 1);
    open.onupgradeneeded = () => {
      open.result.createObjectStore(table).createIndex('automatic', 'retryOwner');
    };
    open.onerror = () => {
      connection = undefined;
      reject(open.error);
    };
    open.onsuccess = () => {
      const db = open.result;
      db.onversionchange = db.onclose = () => {
        connection = undefined;
        db.close();
      };
      resolve(db);
    };
  }));
}

// Wait for the transaction to commit before attempting the network request.
async function run<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
) {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(table, mode);
    const request = operation(tx.objectStore(table));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error ?? new Error('Upload queue unavailable'));
  });
}
const range = (owner: string) => IDBKeyRange.bound([owner], [owner, []]);
// A failed delete must never make an obsolete score or discarded recording
// eligible for upload. Store only cleanup instructions outside IndexedDB.
export const cleanupKey = (owner: string) => name + ':cleanup:' + owner;
async function cleanup(owner: string) {
  const key = cleanupKey(owner);
  const pending = (await chrome.storage.local.get(key))[key] as 'all' | string[] | undefined;
  if (!pending) return;
  if (pending === 'all') await run('readwrite', store => store.delete(range(owner)));
  else for (const id of pending) await run('readwrite', store => store.delete([owner, id]));
  await chrome.storage.local.remove(key);
}
export const outbox = {
  cleanup,
  async games(owner: string, automatic = false) {
    await cleanup(owner);
    const keys = await run('readonly', store =>
      automatic ? store.index('automatic').getAllKeys(owner) : store.getAllKeys(range(owner)),
    );
    return keys.map(key => (key as string[])[1]);
  },
  async get(owner: string, gameId: string): Promise<Session | undefined> {
    await cleanup(owner);
    return run('readonly', store => store.get([owner, gameId]));
  },
  async put(session: Session, automatic = true) {
    await cleanup(session.owner);
    if (!session.pending || !session.draft.outcome) throw Error('Expected a completed game.');
    return run('readwrite', store =>
      store.put({ ...session, retryOwner: automatic ? session.owner : undefined }, [
        session.owner,
        session.draft.gameId,
      ]),
    );
  },
  async remove({ owner, draft }: Session) {
    try {
      await run('readwrite', store => store.delete([owner, draft.gameId]));
    } catch {
      const key = cleanupKey(owner);
      const pending = (await chrome.storage.local.get(key))[key] as 'all' | string[] | undefined;
      if (pending !== 'all')
        await chrome.storage.local.set({ [key]: [...new Set([...(pending ?? []), draft.gameId])] });
    }
  },
};
