import type { ProjectFileHandle } from './project';

/**
 * The browser's copy of each project (the owner, 2026-11-27: the autosave and the browser's saves merged into projects --
 * "how can we merge these two things together so that it makes sense"; a browser adaptation, no original). The project's
 * `.forgeproj` is the one save; this store keeps, per project id (`project.json`'s `id`):
 * - its bytes as they stand -- the same zip Save writes -- written a moment after each edit (the recovery copy);
 * - whether that copy holds changes its file does not (`unsaved`): the empty start offers Restore or Discard;
 * - where the browser lets a page keep it, its file (Chromium's handle), so a recent project reopens the file itself.
 * The recent list is these entries, newest first, at most `RECENT_PROJECTS_MAX` kept.
 */

export interface RecentProject {
  /** The project's id (`project.json`'s `id`). */
  id: string;
  /** Its name (its file's, as the toolbar shows it). */
  name: string;
  /** When it was last edited (ms since 1970). */
  editedAt: number;
  /** When its file was last written (ms since 1970), or null: never saved. */
  savedAt: number | null;
  /** Whether `bytes` holds changes its file does not (unsaved work). */
  unsaved: boolean;
  /** The project as it stands: the `.forgeproj` zip's bytes. */
  bytes: Uint8Array;
  /** The project as its file last held it (its last save, or its open from that file), or null: never saved. Discard goes back to it. */
  savedBytes: Uint8Array | null;
  /** Its file, where the browser keeps one for a page (Chromium); null elsewhere, or before its first save. */
  handle: ProjectFileHandle | null;
  /**
   * A disc map's geometry edits, by their name in this browser's geometry store (`./geometryStore`, `geometry:<sha>`), or
   * null: none. Its file never carries them -- they hold the disc's own mesh -- so the browser keeps them for the project
   * (the owner, 2026-11-27: "do 1"): Restore opens them with its copy. Absent on an entry written before.
   */
  geometry?: string | null;
  /** The geometry edits as its last save (or open from its file) had them: opening its file, and Discard, take these. */
  savedGeometry?: string | null;
}

/** The most projects the browser keeps a copy of (the projects carry their assets: a few megabytes each). */
export const RECENT_PROJECTS_MAX = 10;

/** The entries newest first (`editedAt`), then which to keep and which to let go past `max`. Never drops one with unsaved work. */
export function recentOrder(list: readonly Pick<RecentProject, 'id' | 'editedAt' | 'unsaved'>[], max = RECENT_PROJECTS_MAX): { keep: string[]; drop: string[] } {
  const sorted = [...list].sort((a, b) => b.editedAt - a.editedAt || a.id.localeCompare(b.id));
  const keep: string[] = [], drop: string[] = [];
  for (const p of sorted) (keep.length < max || p.unsaved ? keep : drop).push(p.id);
  return { keep, drop };
}

/** The empty start's offer for one entry: Restore its unsaved work, or open it (its file where there is one, else its copy). */
export function recentOffer(p: Pick<RecentProject, 'unsaved' | 'handle'>): 'restore' | 'file' | 'copy' {
  return p.unsaved ? 'restore' : p.handle ? 'file' : 'copy';
}

const DB_NAME = 'forge-projects';
const STORE = 'projects';
let opening: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('this browser has no IndexedDB')); return; }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('the projects store would not open'));
  });
  opening.catch(() => { opening = null; });
  return opening;
}
const done = <T>(req: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error ?? new Error('the projects store refused'));
});
const store = async (mode: IDBTransactionMode): Promise<IDBObjectStore> => (await db()).transaction(STORE, mode).objectStore(STORE);

/** Every project the browser keeps, newest first. Empty where the store will not open. */
export async function recentProjects(): Promise<RecentProject[]> {
  try {
    const all = await done((await store('readonly')).getAll()) as RecentProject[];
    return all.sort((a, b) => b.editedAt - a.editedAt);
  } catch { return []; }
}

/** One project's entry, or null. */
export async function recentProject(id: string): Promise<RecentProject | null> {
  try { return (await done((await store('readonly')).get(id)) as RecentProject | undefined) ?? null; } catch { return null; }
}

/**
 * A project's entry written (its copy, its state), then the list cut to `RECENT_PROJECTS_MAX` (`recentOrder`). A handle
 * the browser will not store (a page's own stand-in, a browser that cannot clone one) is left out, the rest kept.
 */
export async function putRecentProject(p: RecentProject): Promise<void> {
  const s = await store('readwrite');
  try { await done(s.put(p)); }
  catch { await done((await store('readwrite')).put({ ...p, handle: null })); }
  const all = await recentProjects();
  const { drop } = recentOrder(all);
  for (const id of drop) await forgetRecentProject(id);
}

/**
 * Discard: a project's unsaved work let go -- back to what its file last held (`savedBytes`), or, never saved, the entry
 * itself let go. The entry it leaves, or null.
 */
export function discarded(p: RecentProject): RecentProject | null {
  return p.savedBytes ? { ...p, bytes: p.savedBytes, unsaved: false, ...(p.savedGeometry !== undefined ? { geometry: p.savedGeometry } : {}) } : null;
}

/** Every geometry name the projects hold (theirs and their saves'): the startup sweep keeps each (`sweepGeometry`). */
export function geometryRefsOf(list: readonly Pick<RecentProject, 'geometry' | 'savedGeometry'>[]): string[] {
  const out = new Set<string>();
  for (const p of list) for (const g of [p.geometry, p.savedGeometry]) if (g) out.add(g);
  return [...out];
}

/** The browser's storage manager, as far as keeping a site's data goes (`navigator.storage`). */
export interface KeptStorage { persisted(): Promise<boolean>; persist(): Promise<boolean> }

/**
 * The browser asked to keep the copies through its own clean-ups (the owner, 2026-11-27: "do 2"; a browser adaptation):
 * Safari drops a site's storage after 7 days unvisited, and any browser may drop it short of disk, unless the site's
 * storage is persistent (`navigator.storage.persist()`; Firefox asks the player, Chromium decides by itself). Asked once
 * where not kept already. True: kept; false: the browser said no; null: it cannot say.
 */
export async function keepBrowserCopies(storage: KeptStorage | undefined = globalThis.navigator?.storage): Promise<boolean | null> {
  if (!storage?.persisted || !storage.persist) return null;
  try { return (await storage.persisted()) || (await storage.persist()); } catch { return null; }
}

/** A project's entry let go (past the list's length, or a never-saved project discarded). */
export async function forgetRecentProject(id: string): Promise<void> {
  try { await done((await store('readwrite')).delete(id)); } catch { /* nothing kept */ }
}
