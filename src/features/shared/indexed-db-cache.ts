/**
 * Lightweight IndexedDB wrapper for large workspace payloads (charts, setlists),
 * with an in-memory mirror for synchronous reads and graceful quota error handling.
 */

const DB_NAME = 'chordly_cache_v1';
const STORE_NAME = 'workspace_data';

const memoryMirror = new Map<string, unknown>();

export function hasIndexedDb(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function getMirrorItem<T>(key: string): T | null {
  return memoryMirror.has(key) ? (memoryMirror.get(key) as T) : null;
}

export function setMirrorItem(key: string, value: unknown): void {
  memoryMirror.set(key, value);
}

export function clearMirrorByPrefix(prefix: string): void {
  for (const key of Array.from(memoryMirror.keys())) {
    if (key.startsWith(prefix)) {
      memoryMirror.delete(key);
    }
  }
}

export async function idbSet(key: string, value: unknown): Promise<{ ok: boolean; quotaExceeded?: boolean }> {
  memoryMirror.set(key, value);
  const db = await openDb();
  if (!db) return { ok: false };

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(value, key);
      req.onerror = () => {
        const errName = req.error?.name || '';
        resolve({ ok: false, quotaExceeded: errName === 'QuotaExceededError' });
      };
      tx.oncomplete = () => resolve({ ok: true });
      tx.onerror = () => {
        const errName = tx.error?.name || '';
        resolve({ ok: false, quotaExceeded: errName === 'QuotaExceededError' });
      };
    } catch (err: any) {
      resolve({ ok: false, quotaExceeded: err?.name === 'QuotaExceededError' });
    }
  });
}

export async function idbGet<T>(key: string): Promise<T | null> {
  if (memoryMirror.has(key)) {
    return memoryMirror.get(key) as T;
  }
  const db = await openDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        if (req.result !== undefined) {
          memoryMirror.set(key, req.result);
          resolve(req.result as T);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbDeleteByPrefix(prefix: string): Promise<void> {
  clearMirrorByPrefix(prefix);
  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return;
        if (typeof cursor.key === 'string' && cursor.key.startsWith(prefix)) {
          cursor.delete();
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function idbHydrateByPrefix(prefix: string): Promise<number> {
  const db = await openDb();
  if (!db) return 0;

  return new Promise((resolve) => {
    let count = 0;
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const cursorReq = store.openCursor();
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor) return;
        if (typeof cursor.key === 'string' && cursor.key.startsWith(prefix)) {
          memoryMirror.set(cursor.key, cursor.value);
          count++;
        }
        cursor.continue();
      };
      tx.oncomplete = () => resolve(count);
      tx.onerror = () => resolve(count);
    } catch {
      resolve(count);
    }
  });
}
