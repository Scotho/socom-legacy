import { randomUUID } from 'node:crypto';
import { existsSync, linkSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { DirectoryRefusal, isHostCap, isHostPriority, parsePublicKey, type HostRecord, type HostStore } from './directory';
import { parseHostAddress } from './hostAddresses';

/**
 * SA-7c (the server split, `docs/plans/2026-10-17-server-split.md`; the seat's answer 6 of 2026-10-18): the validated
 * list's home on central's data directory -- one JSON file (`hosts.json`, `splitEnv.ts`), the records in a list, written
 * whole to a sibling and renamed over it. It holds public keys only (central holds no host secret, SA-5); the SQLite
 * store may take it later. `host add | set-cap | set-priority | revoke` (`cli/hostMain.ts`) writes it beside a running central, which
 * SA-32 (the release review's B1) watches it (`watch`, every `HOSTS_FILE_POLL_MS_ADAPTATION`) and re-reads it on a change
 * (`Directory.reload`) -- a change since the store last read it, so an edit made while central starts is not missed
 * (the fresh review's F1). Each record's key is its host id's (the fresh review's L2). SA-28: a running central writes
 * it too (a revoke's drain completed, `Directory.sweep`). SA-32 (the release review's M14): every write is one `update`
 * under the file's lock (`hosts.json.lock`, made exclusive), the file re-read under it and only that host's record
 * changed from the file's own -- so neither writer loses the other's update, and central's stale copy of a record (a
 * cap or an address the CLI changed behind it) is never written over the file's.
 * SA-7f: a record may list its host's own addresses (`addresses`, each a range `parseHostAddress` takes). **Product
 * track, an adaptation.**
 */

/**
 * SA-32 (the release review's B1), an adaptation: how often a running central looks at `hosts.json`'s size and time for
 * an edit of the CLI's -- a poll (`fs.watchFile`), not a signal, so it holds on Windows too, and no new network surface.
 */
export const HOSTS_FILE_POLL_MS_ADAPTATION = 2_000;
/**
 * SA-32 (the release review's M14), an adaptation: the longest the CLI waits for the file's lock before it is refused (its
 * line says so). A write holds it for milliseconds. The fresh review's L1: central's own writes wait not at all (its loop
 * is never held; its sweep tries again a second later) -- `hostFileStore`'s `lockWaitMs`, 0 unless the CLI gives this.
 */
export const HOSTS_LOCK_WAIT_MS_ADAPTATION = 2_000;
/**
 * SA-32 (M14), an adaptation: a lock older than this is a writer's that died mid-write (a write holds it for
 * milliseconds), broken by the next writer, so a crash never leaves the list unwritable.
 */
export const HOSTS_LOCK_STALE_MS_ADAPTATION = 30_000;
/** SA-32: the step of the lock's wait. */
const LOCK_STEP_MS = 10;

const unreadable = (why: string): Error => new Error(`hostStore: the hosts file ${why}`);

/**
 * SA-7f: a record's listed address is one `host add --address` would take (`parseHostAddress`): its width checked; a
 * private range allowed, as `host add` judged it (`--allow-private`).
 */
const isHostAddress = (a: unknown): boolean => {
  if (typeof a !== 'string') return false;
  try { parseHostAddress(a, { allowPrivate: true }); return true; } catch { return false; }
};

function readRecords(path: string): HostRecord[] {
  if (!existsSync(path)) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(path, 'utf8')); } catch { throw unreadable('is not JSON'); }
  if (!Array.isArray(parsed)) throw unreadable('is not a list of hosts');
  for (const r of parsed as unknown[]) {
    const o = r as Record<string, unknown> | null;
    if (typeof o !== 'object' || o === null || typeof o.hostId !== 'string' || typeof o.name !== 'string' || typeof o.operator !== 'string'
      || typeof o.region !== 'string' || typeof o.publicKey !== 'string' || !Number.isSafeInteger(o.created)
      || (o.revoked !== undefined && !Number.isSafeInteger(o.revoked)) || (o.draining !== undefined && !Number.isSafeInteger(o.draining))   // SA-28
      || (o.addresses !== undefined && !(Array.isArray(o.addresses) && o.addresses.every(isHostAddress)))
      || (o.cap !== undefined && !isHostCap(o.cap))                     // SA-22: cap optional (old files load)
      || (o.priority !== undefined && !isHostPriority(o.priority))   // LATER 465: optional too
      || (o.tier !== undefined && typeof o.tier !== 'string')   // CHT-2: optional; absent is trusted. CMV-1: any string -- one not known is that host's alone (`hostTierOf`: unknown, placed nothing), never the whole file's
      || (o.updateDrainOff !== undefined && !Number.isSafeInteger(o.updateDrainOff))) throw unreadable('holds a record that is not a host');   // RELEASE-DRAIN: the operator's clear, optional
    // SA-32 (the fresh review's L2): the key a node public key whose thumbprint is the record's host id -- a hand edit never
    // swaps a host's key under its id, and no key that does not parse reaches the hello's or the results' checks
    let id: string;
    try { id = parsePublicKey(o.publicKey).hostId; } catch { throw unreadable('holds a record whose publicKey is not a node public key'); }
    if (id !== o.hostId) throw unreadable('holds a record whose publicKey is not its hostId\'s (the id is the key\'s thumbprint)');
  }
  return parsed as HostRecord[];
}

const pause = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** SA-32's review L3 (SA-42): a test's seam -- called once a stale lock is judged, before it is moved aside. */
export type HostsLockRace = (point: 'before the move') => void;

/**
 * SA-32 (M14): `fn` run holding `path`'s lock (`<path>.lock`, made exclusive): waited for at most `waitMs` (the CLI's
 * `HOSTS_LOCK_WAIT_MS_ADAPTATION`; central's 0, L1), then refused; one older than `HOSTS_LOCK_STALE_MS_ADAPTATION`
 * broken. Released however `fn` ends. SA-32's review L3 (SA-42): a stale lock is broken as the host's outbox breaks its
 * own (`host/src/outbox.ts` `lockDataDir`), never stat-then-unlink -- two writers that both judged it stale could each
 * unlink, the second removing the first's fresh lock -- but moved aside to a name of its own (`rename`: only one move of
 * it succeeds), checked to be the very lock judged (its text, unique to its maker), a fresh one moved by mistake put back
 * (an exclusive link: a lock made again meanwhile stands), and the aside removed. Each lock holds its maker's own text.
 * SA-42's batch review (finding 2): the lock is made with that text in it from the start -- written to a file of its own
 * (`<lock>.<pid>.<unique>`), then linked onto the lock's name (`link` is exclusive: it fails when a lock is there) and the
 * temporary name removed -- so no lock is ever seen empty (an empty stale lock, an older build's or a crash's, is never
 * confused with a fresh one), and a write that fails leaves no lock at all (an empty one refused central's writes for
 * `HOSTS_LOCK_STALE_MS_ADAPTATION`).
 * FF-6 (FF.R7): exported for `ff-lobbies.json` (`cli/ff.ts`), the same lock on its own file; `what` names the file in
 * the refusal (the hosts file's words unchanged).
 */
export function withLock<T>(path: string, waitMs: number, fn: () => T, race?: HostsLockRace, what = 'the hosts file'): T {
  const lock = `${path}.lock`;
  const end = Date.now() + waitMs;
  const mine = `${process.pid} ${randomUUID()}\n`;
  const text = `${lock}.${process.pid}.${randomUUID()}`;
  try {
    writeFileSync(text, mine, { mode: 0o600, flag: 'wx' });
  } catch (e) {
    try { unlinkSync(text); } catch { /* never made */ }
    throw e;
  }
  try {
    lockWith(lock, text, end, race, what);
  } finally {
    try { unlinkSync(text); } catch { /* gone already */ }                // the lock keeps its own link to the text
  }
  try {
    return fn();
  } finally {
    // L3: released only if still ours (broken as stale by another writer: its lock is not this one's to remove)
    try { if (readFileSync(lock, 'utf8') === mine) unlinkSync(lock); } catch { /* gone: nothing to release */ }
  }
}

/** `withLock`'s wait: `text` (the maker's file) linked onto `lock`, a stale lock broken, refused past `end`. */
function lockWith(lock: string, text: string, end: number, race: HostsLockRace | undefined, what: string): void {
  for (;;) {
    try { linkSync(text, lock); return; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
    let age = 0;
    let seen: string;
    try { seen = readFileSync(lock, 'utf8'); age = Date.now() - statSync(lock).mtimeMs; } catch { continue; }   // gone meanwhile: take it
    if (age > HOSTS_LOCK_STALE_MS_ADAPTATION) {
      race?.('before the move');
      const aside = `${lock}.stale.${process.pid}.${randomUUID()}`;
      try { renameSync(lock, aside); } catch { continue; }               // another writer moved it first: try again
      let moved: string | null = null;
      try { moved = readFileSync(aside, 'utf8'); } catch { /* read as not the one judged */ }
      if (moved !== seen) { try { linkSync(aside, lock); } catch { /* a lock is there again: it stands */ } }   // a fresh one: put back
      try { unlinkSync(aside); } catch { /* gone already */ }
      continue;
    }
    if (Date.now() >= end) throw new DirectoryRefusal(`${what} is being written by another process (${lock} held): try again`);
    pause(LOCK_STEP_MS);
  }
}

/** SA-32: what tells one version of the file from another -- its size, its times and its inode (a read changes none). */
type Stamp = string | null;
function stampOf(path: string): Stamp {
  const s = statSync(path, { throwIfNoEntry: false });
  return s ? `${s.size}:${s.mtimeMs}:${s.ctimeMs}:${s.ino}` : null;
}

/**
 * The validated list in `path` (read at once; a missing file is an empty list), each write one locked `update` --
 * waiting `lockWaitMs` for the lock (0, central's, unless given: the fresh review's L1). `race`: a test's seam (L3).
 */
export function hostFileStore(path: string, opts: { lockWaitMs?: number; race?: HostsLockRace } = {}): HostStore {
  const lockWaitMs = opts.lockWaitMs ?? 0;
  // SA-32 (the fresh review's F1): the version of the file last read or written here, stamped before each read (an edit
  // landing during the read then shows as a change), so the watch compares with what the store holds, not its own start
  let seen = stampOf(path);
  const rows = new Map<string, HostRecord>(readRecords(path).map((r) => [r.hostId, { ...r }]));
  const update: NonNullable<HostStore['update']> = (hostId, apply) => withLock(path, lockWaitMs, () => {
    const before = stampOf(path);                                       // under the lock: no other write until this one is made
    // SA-28's review 1, SA-32 (M14): the file as it is now (another process may have written it), under its lock; this
    // host's record made from the file's own, every other record as the file holds it
    const now = readRecords(path);
    rows.clear();
    for (const r of now) rows.set(r.hostId, { ...r });
    const record = { ...apply(rows.has(hostId) ? { ...rows.get(hostId)! } : null), hostId };
    rows.set(hostId, { ...record });
    const part = `${path}.part`;
    writeFileSync(part, `${JSON.stringify([...rows.values()], null, 1)}\n`, { mode: 0o600 });
    renameSync(part, path);
    // the caller applies `hostId`'s record alone: another host's edit the watch has not taken yet stays for its next poll
    if (before === seen) seen = stampOf(path);
    return { ...record };
  }, opts.race);
  return {
    all: () => [...rows.values()].map((r) => ({ ...r })),
    put: (record) => { update(record.hostId, () => ({ ...record })); },
    update,
    // SA-32 (B1): the file re-read (a missing one refused: a deleted list is never taken for an empty one while running)
    reload: () => {
      if (!existsSync(path)) throw unreadable('is missing');
      seen = stampOf(path);                                             // F1: before the read; one unreadable is not re-read until it changes
      const now = readRecords(path);
      rows.clear();
      for (const r of now) rows.set(r.hostId, { ...r });
      return now.map((r) => ({ ...r }));
    },
    // SA-32 (B1): polled every `intervalMs` against the version last read or written here, so an edit made between the
    // store's read and this start (central starting: the fresh review's F1) is taken at once; the poll keeps no process alive
    watch: (onChange, intervalMs = HOSTS_FILE_POLL_MS_ADAPTATION) => {
      const check = (): void => {
        const now = stampOf(path);
        if (now === seen) return;
        seen = now;
        onChange();
      };
      check();
      const timer = setInterval(check, intervalMs);
      timer.unref();
      return { close: () => clearInterval(timer) };
    },
  };
}
