/**
 * SA-7c2 (the server split, `docs/plans/2026-10-17-server-split.md`; SA.R12, SA-4's key document): the supervisor's copy
 * of central's game-token key document (`GET /.well-known/s2u-keys`), handed to each match process at its `boot` and again
 * as `keys` when it changes. Fetched at each welcome and on a process's `keysWanted` (an unknown `kid`: central rotated),
 * one fetch at a time and at most once a `KEYS_REFETCH_MIN_MS_ADAPTATION`; a document that does not read, or a failed
 * fetch, leaves the old one. **Product track, an adaptation.**
 */

/** The key document's path on central (as central's `gameToken.ts` `KEYS_DOCUMENT_PATH`). */
export const KEYS_DOCUMENT_PATH = '/.well-known/s2u-keys';

/**
 * An adaptation: the least time between two fetches of the key document, host-wide -- as each match process's own
 * `KEYS_WANTED_MIN_MS` (10 s): a host's processes all asking at a rotation cost central one request, and a token that
 * names a key no document holds (a forged one) cannot make a host hammer central.
 */
export const KEYS_REFETCH_MIN_MS_ADAPTATION = 10_000;

/** An adaptation: how long one fetch of the document may take before it is given up (the next ask may try again). */
export const KEYS_FETCH_TIMEOUT_MS_ADAPTATION = 10_000;

/**
 * The document's URL from the control link's: `ws` becomes `http`, `wss` `https`, the path the document's. SA-51: on a
 * released host it is `https` only, since `main.ts` `hostEnv` refuses a `ws://` control link under `RELEASE_NAME`.
 */
export function keysUrl(controlUrl: string): string {
  const u = new URL(controlUrl);
  u.protocol = u.protocol === 'wss:' ? 'https:' : 'http:';
  u.pathname = KEYS_DOCUMENT_PATH;
  u.search = '';
  u.hash = '';
  return u.toString();
}

/** A fetcher of the document over HTTP: no redirect followed, bounded by `KEYS_FETCH_TIMEOUT_MS_ADAPTATION`. */
export function httpKeysFetcher(url: string): () => Promise<unknown> {
  return async () => {
    const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(KEYS_FETCH_TIMEOUT_MS_ADAPTATION) });
    if (!res.ok) throw new Error(`the key document answered ${res.status}`);
    return res.json() as Promise<unknown>;
  };
}

const readable = (doc: unknown): boolean =>
  typeof doc === 'object' && doc !== null && Array.isArray((doc as { keys?: unknown }).keys) && (doc as { keys: unknown[] }).keys.length > 0;

export class KeysDocument {
  private doc: unknown | null = null;
  private lastAt = -Infinity;
  private inflight: Promise<unknown | null> | null = null;

  constructor(private readonly o: { fetch: () => Promise<unknown>; now?: () => number; log?: (line: Record<string, unknown>) => void }) {}

  /** The document held now, or null before the first that read. */
  current(): unknown | null { return this.doc; }

  /**
   * Fetches again unless one is under way (its answer shared) or the last began inside the window (the held one answered).
   * SA-29's review F1, `force` (central's `keysChanged`: it rotated; and, its re-check L1, each welcome, since a
   * `keysChanged` is lost with the link): the window does not apply, and a fetch under way -- begun before the rotation,
   * perhaps -- is followed by a fresh one. Central's own word or its welcome over the validated link, so no page's token
   * can force it.
   */
  refresh(force = false): Promise<unknown | null> {
    if (this.inflight) return force ? this.inflight.then(() => this.refresh(true)) : this.inflight;
    const now = (this.o.now ?? Date.now)();
    if (!force && now - this.lastAt < KEYS_REFETCH_MIN_MS_ADAPTATION) return Promise.resolve(this.doc);
    this.lastAt = now;
    this.inflight = this.o.fetch().then(
      (doc) => {
        if (readable(doc)) this.doc = doc;
        else this.o.log?.({ level: 'warn', msg: 'a key document that does not read: kept the old' });
        return this.doc;
      },
      (e: unknown) => {
        this.o.log?.({ level: 'warn', msg: 'the key document did not come', error: e instanceof Error ? e.message : String(e) });
        return this.doc;
      },
    ).finally(() => { this.inflight = null; });
    return this.inflight;
  }
}
