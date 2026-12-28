/**
 * The edited geometry's assets in this browser (the Forge geometry audit's bug 1, the Forge's owner (crispy, OT.R112), 2026-11-16: "Edits aren't
 * saved"; a browser adaptation, FG.R2): each a `./geometry/geometryFile` file, gzipped, named by the SHA-256 of its
 * bytes (`Layout.geometry`'s `geometry:<hex>`, `@s2u/creator-contracts` `GEOMETRY_REF`) -- so the same edits are one
 * asset however many saves name them, and an asset never changes once written. The layouts (the autosave, the named
 * saves) carry only the name; `sweep` drops the assets none of them names any more.
 *
 * IndexedDB, its own database (the layouts' store is `./saves`'): a geometry is megabytes, a layout's record is not.
 */
import { pageIndexedDb } from '../pageStore';
const DB_NAME = 's2u-forge-geometry';
const STORE = 'geometry';
/** An asset written or kept (`keepGeometry`) this recently is never swept: a tab may be about to name it in a save. */
const SWEEP_GRACE_MS = 10 * 60 * 1000;
/** An asset's row, by its id; any other row is not this version's to drop. */
const ASSET_ID = /^geometry:[0-9a-f]{64}$/;
/** Each asset's time as this page last wrote it: within half the grace of it, a save need not write it again. */
const keptAt = new Map<string, number>();

interface Row { id: string; bytes: ArrayBuffer; at: number }
/**
 * A pin (LATER 3152 N3; the main controller, 2026-12-22): the page could not read the asset it names (`pinGeometry`). A
 * pinned asset is never swept, whatever names it or does not: a geometry that would not open is still here for a later
 * build. A row of its own in the same store, `pin:` and the asset's name, holding nothing else (reader 3's third reread,
 * P1): the asset itself is not written again -- that was megabytes, which a full store refuses.
 */
interface PinRow { id: string; at: number }
const PIN = 'pin:';

let opening: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const idb = pageIndexedDb();
    if (!idb) { reject(new Error('this browser has no IndexedDB')); return; }
    const req = idb.open(DB_NAME, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('the geometry store would not open'));
  });
  opening.catch(() => { opening = null; });
  return opening;
}

const done = <T>(req: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error ?? new Error('the geometry store refused'));
});

/** `tx` truly in the store: a full disk can still drop a write whose request succeeded, and then this rejects. */
const committed = (tx: IDBTransaction): Promise<void> => {
  const p = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('the geometry store refused'));
  });
  p.catch(() => undefined);                                    // a request's own refusal may be answered first
  return p;
};

/** The asset's name for `bytes`: `geometry:` and their SHA-256 in hex. */
export async function geometryRefOf(bytes: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
  return `geometry:${Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** `bytes` kept (once: an asset of that name is these bytes already); its name. */
export async function putGeometry(bytes: Uint8Array): Promise<string> {
  const id = await geometryRefOf(bytes);
  // Written again when it is there, to move its time on (a sweep's grace counts from the latest naming).
  // A pin is a row of its own (`pinGeometry`), so the same bytes written again over a pinned asset stay pinned.
  const row: Row = { id, bytes: bytes.slice().buffer, at: Date.now() };
  const tx = (await db()).transaction(STORE, 'readwrite'), kept = committed(tx);
  await done(tx.objectStore(STORE).put(row));
  await kept;
  keptAt.set(id, row.at);
  return id;
}

/**
 * The asset `id` about to be named by a save, its time moved on; false when it is not here (another tab's sweep let it
 * go), so the save writes it again. A sweep's transaction runs before this one (then this answers false) or after it (then
 * the grace holds the asset), so no save names an asset that a sweep running beside it takes away.
 */
export async function keepGeometry(id: string): Promise<boolean> {
  if (Math.abs(Date.now() - (keptAt.get(id) ?? -Infinity)) < SWEEP_GRACE_MS / 2) return true;
  const tx = (await db()).transaction(STORE, 'readwrite'), kept = committed(tx);
  const store = tx.objectStore(STORE);
  const row = await done(store.get(id)) as Row | undefined;
  if (!row) return false;
  const at = Date.now();
  await done(store.put({ ...row, at } satisfies Row));
  await kept;
  keptAt.set(id, at);
  return true;
}

/** The asset named `id`, or null when this browser has none (another browser's layout, or swept). */
export async function getGeometry(id: string): Promise<Uint8Array | null> {
  const row = await done((await db()).transaction(STORE, 'readonly').objectStore(STORE).get(id)) as Row | undefined;
  return row?.bytes ? new Uint8Array(row.bytes) : null;        // a pin is no asset
}

/**
 * N3: the asset named `id` pinned -- the page could not read it, so it is kept as it is and never swept. True once the
 * pin is kept (the transaction done); false when this browser has not got the asset (nothing is made). REJECTS when the
 * store refuses the pin (full, closed), so the caller says so and never calls kept what it could not mark (P1).
 */
export async function pinGeometry(id: string): Promise<boolean> {
  const tx = (await db()).transaction(STORE, 'readwrite'), kept = committed(tx);   // read below, or not at all when the asset is not here
  const store = tx.objectStore(STORE);
  if ((await done(store.getKey(id))) === undefined) return false;
  store.put({ id: PIN + id, at: Date.now() } satisfies PinRow);
  await kept;
  return true;
}

/**
 * Drops every asset past the grace that no text in `texts` names. `texts`: the full text of every list the layouts are
 * kept in (`ForgeSaves.everyText`); null, some list was not truly read, and nothing is dropped: an asset is the only copy.
 * `readAt`: the time before they were read; the grace counts from it, so an asset named since is held however late this runs.
 * A row that is no asset (a later version's mark on one) stays, and an asset its id names with it.
 */
export async function sweepGeometry(texts: readonly string[] | null, readAt: number): Promise<number> {
  if (texts === null) return 0;
  const keep = new Set<string>();
  const note = (t: string): void => { for (const m of t.matchAll(/geometry:[0-9a-f]{64}/g)) keep.add(m[0]); };
  texts.forEach(note);
  const store = (await db()).transaction(STORE, 'readwrite').objectStore(STORE);
  const rows = await done(store.getAll()) as (Row | PinRow)[];
  // Joined with LATER 3152's pins (the merge of #1190, whose rules decide what may be deleted): only a row whose id is
  // exactly an asset's is ever dropped; every other row stays, and the asset its id names is held with it -- which is how
  // a pin (`pin:` and the asset's name, `pinGeometry`) keeps its asset, whatever names it or does not.
  for (const r of rows) if (!ASSET_ID.test(r.id)) note(r.id);
  let n = 0;
  for (const r of rows) if (ASSET_ID.test(r.id) && !keep.has(r.id) && readAt - r.at > SWEEP_GRACE_MS) { store.delete(r.id); keptAt.delete(r.id); n++; }
  return n;
}
