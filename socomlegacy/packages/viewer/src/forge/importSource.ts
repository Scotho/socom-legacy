import { sha256Hex, type ForgeAssetSource } from '@s2u/creator-contracts';

/**
 * The files the project's assets were imported from, remembered so a re-import reads them again (a browser adaptation
 * with no original). The Forge's owner (crispy, OT.R112), 2026-12-19: imported assets are kept only as `.forgeasset`s,
 * never as the file ("The user already has them in their own folders"), and "re-importing should still work".
 *
 * Where the browser gives a file handle (Chromium's file picker and a dropped file's `getAsFileSystemHandle`), it is kept
 * in this browser's IndexedDB by the SHA-256 of the file's bytes as imported -- the digest the asset's `.forgeasset`
 * names (`source.sha256`) -- so any asset made from that file, in any project, finds it. A re-import reads the file as it
 * is now (the maker may have edited it); when none is remembered, it has moved, or reading it is not allowed, the maker is
 * asked for one, and that one is remembered in turn. Nothing of the file's is kept but its handle: never its bytes.
 */

/** The part of a browser file handle (`FileSystemFileHandle`) used here. */
export interface ImportFileHandle {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<File>;
  queryPermission?(o: { mode: 'read' }): Promise<PermissionState>;
  requestPermission?(o: { mode: 'read' }): Promise<PermissionState>;
}

/** Handles by their file's SHA-256. */
export interface ImportSourceStore {
  get(sha256: string): Promise<ImportFileHandle | null>;
  put(sha256: string, handle: ImportFileHandle): Promise<void>;
}

const DB = 'forge-import-files', STORE = 'handles';

/** The store in this browser's IndexedDB (`forge-import-files`); a store that keeps nothing where there is none. */
export function importSourceStore(idb: IDBFactory | null = typeof indexedDB === 'undefined' ? null : indexedDB): ImportSourceStore {
  if (!idb) return { get: async () => null, put: async () => {} };
  let db: Promise<IDBDatabase> | null = null;
  const open = (): Promise<IDBDatabase> => db ??= new Promise((resolve, reject) => {
    const r = idb.open(DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => { db = null; reject(r.error); };
  });
  const run = <T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest): Promise<T> => open().then((d) => new Promise<T>((resolve, reject) => {
    const q = act(d.transaction(STORE, mode).objectStore(STORE));
    q.onsuccess = () => resolve(q.result as T);
    q.onerror = () => reject(q.error);
  }));
  return {
    get: async (sha) => (await run<ImportFileHandle | undefined>('readonly', (s) => s.get(sha)).catch(() => undefined)) ?? null,
    put: async (sha, handle) => { await run('readwrite', (s) => s.put(handle, sha)); },
  };
}

/** Imported files' handles remembered by their bytes' SHA-256 (a file with no handle, none). Never throws: remembering is a help. */
export async function rememberImportFiles(store: ImportSourceStore, files: readonly { bytes: Uint8Array; handle: ImportFileHandle | null }[]): Promise<void> {
  for (const f of files) {
    if (!f.handle) continue;
    try { await store.put(await sha256Hex(f.bytes), f.handle); } catch { /* not kept: a re-import asks for the file */ }
  }
}

const TYPE_OF: Readonly<Record<string, string>> = {
  '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.json': 'application/json', '.zip': 'application/zip',
};
/** A file chooser's `accept` (`.glb,model/gltf-binary`) as the browser's file picker takes it: its extensions under their types. */
export function pickerAcceptOf(accept: string): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const part of accept.split(',').map((p) => p.trim().toLowerCase())) {
    if (!part.startsWith('.')) continue;
    (out[TYPE_OF[part] ?? 'application/octet-stream'] ??= []).push(part);
  }
  return out;
}

/** A file to re-import: its bytes, where it came from, whether it differs from the one imported, and why a file was asked for. */
export interface ReimportFile {
  file: File;
  bytes: Uint8Array;
  handle: ImportFileHandle | null;
  from: 'remembered' | 'picked';
  changed: boolean;
  /** Why the maker was asked for a file: none remembered, it is gone, or reading it was not allowed; `null` when it was read. */
  missed: 'unknown' | 'missing' | 'denied' | null;
}

/** Whether a handle may be read, asking the maker when the browser has not kept the permission. */
async function readable(h: ImportFileHandle): Promise<boolean> {
  try {
    if (!h.queryPermission) return true;
    if (await h.queryPermission({ mode: 'read' }) === 'granted') return true;
    return (await h.requestPermission?.({ mode: 'read' })) === 'granted';
  } catch { return false; }
}

/**
 * The file an asset re-imports from: the one remembered for its `source` read as it is now, else the one `pick` gives
 * (the page's file picker; null when none is chosen). The file read is remembered by its digest.
 */
export async function readReimportFile(o: {
  source: ForgeAssetSource | null;
  store: ImportSourceStore;
  pick: () => Promise<{ file: File; handle: ImportFileHandle | null } | null>;
}): Promise<ReimportFile | null> {
  const was = o.source?.sha256 ?? null;
  let missed: ReimportFile['missed'] = 'unknown';
  const handle = was ? await o.store.get(was).catch(() => null) : null;
  if (handle) {
    if (!(await readable(handle))) missed = 'denied';
    else {
      try {
        const file = await handle.getFile();
        const bytes = new Uint8Array(await file.arrayBuffer());
        const sha = await sha256Hex(bytes);
        if (sha !== was) await rememberImportFiles(o.store, [{ bytes, handle }]);
        return { file, bytes, handle, from: 'remembered', changed: sha !== was, missed: null };
      } catch { missed = 'missing'; }
    }
  }
  const picked = await o.pick();
  if (!picked) return null;
  const bytes = new Uint8Array(await picked.file.arrayBuffer());
  await rememberImportFiles(o.store, [{ bytes, handle: picked.handle }]);
  return { file: picked.file, bytes, handle: picked.handle, from: 'picked', changed: (await sha256Hex(bytes)) !== was, missed };
}
