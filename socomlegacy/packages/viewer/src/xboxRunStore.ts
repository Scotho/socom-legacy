import { XBOX_RUNS_ADAPTATION } from './xboxProgramTrace';

/**
 * Browser adaptation (FRAMES, the ten-minute console test; an instrument with no original, only under `?xboxdiag=1`): the
 * match's record (`./xboxProgramTrace`) in this browser's own database, beside the page storage. Edge takes page storage
 * to the disk only now and then: ended whole on PC 4 (2026-12-23, `6e34b59ee5`), it lost the last 49 seconds of a match,
 * and a loading match altogether. A database write is one transaction, committed in the call itself (`commit()`), so it
 * is on its way out of the page before the page starts what may kill it -- once the database is open, which takes the page
 * a few turns of its own when it starts. One entry a match, keyed by its start.
 * Nothing is sent anywhere. Where there is no database the page storage alone stands, as before.
 */
export const XBOX_RUNS_DB = 's2u.xboxDiagnostics';
const STORE = 'runs';

export interface XboxRunStore { save(key: string, text: string): void; close(): void }

/** `loaded`: the texts kept from earlier pages, newest first, told once before anything of this page is written. */
export function openXboxRunStore(factory: IDBFactory | null, loaded: (texts: string[]) => void): XboxRunStore {
  let db: IDBDatabase | null = null, over = factory === null;
  /** What was saved before the database was open, the last of each match. */
  const early = new Map<string, string>();
  const put = (key: string, text: string): void => {
    if (!db) return;
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(text, key);
      tx.commit?.();
    } catch { /* closed, full or refused: the page storage has its copy */ }
  };
  const close = (): void => { over = true; early.clear(); db?.close(); db = null; };
  try {
    const open = factory?.open(XBOX_RUNS_DB, 1);
    if (open) {
      open.onupgradeneeded = () => { open.result.createObjectStore(STORE); };
      open.onerror = open.onblocked = () => { over = true; early.clear(); };
      open.onsuccess = () => {
        if (over) { open.result.close(); return; }
        db = open.result;
        db.onversionchange = close;
        try {
          // Asked and committed at once, so that no write of this page waits for the page to read the answer.
          const tx = db.transaction(STORE, 'readonly'), store = tx.objectStore(STORE), keys = store.getAllKeys(), all = store.getAll();
          tx.commit?.();
          tx.oncomplete = () => {
            const old = keys.result.slice(0, -XBOX_RUNS_ADAPTATION);
            try {
              if (old.length && db) { const drop = db.transaction(STORE, 'readwrite'); for (const k of old) drop.objectStore(STORE).delete(k); drop.commit?.(); }
            } catch { /* closed meanwhile: the next page lets them go */ }
            try { loaded((all.result as unknown[]).filter((t): t is string => typeof t === 'string').slice(-XBOX_RUNS_ADAPTATION).reverse()); } catch { /* an instrument never stops the page */ }
          };
        } catch { /* unreadable: this page still writes its own */ }
        for (const [key, text] of early) put(key, text);
        early.clear();
      };
    }
  } catch { over = true; }
  return { save: (key, text) => { if (db) put(key, text); else if (!over) early.set(key, text); }, close };
}
