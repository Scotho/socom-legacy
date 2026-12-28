import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { Readable } from 'node:stream';
import { REPLAY_EXTENSION } from './format';
import { REPLAY_READ_FLAGS, readRegularFile, readSidecar, replayId, sidecarPath, type ReplaySidecar, type SidecarFs } from './sidecar';

/**
 * The index of a replay directory's closed replays (web sprint 36, PT-26's review F2; RE-8's orphans; research 245 §4,
 * §7): `<dir>/<room>/<name>.s2r` beside its sound sidecar carrying its own path's id, read through the read-only
 * operations below and cached by each directory's mtime. Moved here from central's `replay/http.ts` by SA-9 (the server
 * split, SA.R24), unchanged, so central's listing and a host's door (`packages/host/src/replays.ts`) read one index.
 *
 * REPLAY_ADAPTATION (`./format`): a replay instrument with no original in SOCOM II; nothing here changes a game value or
 * behaviour (PT.R3). The scan's rules and the cache's are central's route's doc ("The scan", "The index is cached by
 * each directory's mtime", "The operator's orphans").
 */

/** A directory entry as `readdir(..., { withFileTypes: true })` gives it. */
export interface ReplaysDirent { name: string; isFile(): boolean; isDirectory(): boolean }

/** The read-only file operations the index and the fetch use (`NODE_REPLAYS_FS`; a test counts them). */
export interface ReplaysReadFs {
  readdir(path: string): Promise<ReplaysDirent[]>;
  readFile(path: string): Promise<Uint8Array>;
  stat(path: string): Promise<{ size: number; mtimeMs: number; isFile(): boolean; isDirectory(): boolean }>;
  createReadStream(path: string): Readable;
}
/**
 * SA-39's review B1: a sidecar is read and a replay streamed with `REPLAY_READ_FLAGS` (never through a link a game
 * planted), the sidecar from its own descriptor once fstat says a regular file (`readRegularFile`), the replay's stream
 * checked the same way at its open (`serve.ts`). `stat` stays a plain stat: it reads no byte (a directory's mtime, a
 * file's presence), and the open after it decides.
 */
export const NODE_REPLAYS_FS: ReplaysReadFs = {
  readdir: (path) => readdir(path, { withFileTypes: true }),
  readFile: readRegularFile,
  stat,
  createReadStream: (path) => createReadStream(path, numericFlags(REPLAY_READ_FLAGS)),
};

/**
 * The stream's open flags as a number (`O_RDONLY | O_NOFOLLOW | O_NONBLOCK`): node's `fs.open` takes numeric flags, and
 * `createReadStream` hands its `flags` to it unchanged, but `@types/node` declares the field a string only. An open from
 * an fd of our own would cost the stream's `'open'` event, which `serve.ts` checks the descriptor at.
 */
function numericFlags(flags: number): { flags: string } {
  return { flags } as unknown as { flags: string };
}

/** One replay the scan found: its sidecar and its closed `.s2r`. */
export interface Found { side: ReplaySidecar; file: string }
/** A closed `.s2r` with no sidecar (RE-8): the operator's listing names it. `dir` is its room's directory. */
export interface Orphan { id: string; file: string; dir: string; bytes: number; modifiedAt: string }
/** A room directory as the scan read it: its replays and its orphans. */
export interface RoomRead {
  found: Found[]; orphans: Orphan[];
  /** The reads that failed (not merely found nothing there): each may be a replay missing here that the directory holds. */
  unread?: Unread[];
}
/** A read that failed: its path under the directory (`.` the directory itself, a room, or a sidecar) and the error's code. */
export interface Unread { path: string; code: string }
/** An error that says the path is not there (any more), or is no directory: nothing to list, and no failed read. */
const GONE = new Set(['ENOENT', 'ENOTDIR']);
/** An error that refuses a sidecar for what it is (`readRegularFile`, `REPLAY_READ_FLAGS`): not a sidecar, whoever asks again. */
const NO_SIDECAR = new Set([...GONE, 'ELOOP', 'EFTYPE', 'EFBIG', 'EISDIR']);
const codeOf = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? 'unknown');
/** The failed read of `path`, or none when the error is one of `harmless`. */
const failed = (path: string, e: unknown, harmless: ReadonlySet<string>): Unread[] => (harmless.has(codeOf(e)) ? [] : [{ path, code: codeOf(e) }]);
const roomRead = (found: Found[], orphans: Orphan[], unread: Unread[]): RoomRead => (unread.length > 0 ? { found, orphans, unread } : { found, orphans });
/** The file system's own directory at a disk's root, which only root may read: no room, and never a failed read. */
const NOT_A_ROOM = 'lost+found';

const SIDECAR_SUFFIX = sidecarPath(REPLAY_EXTENSION);            // '.s2r.json'
/** `readSidecar` reads only; the writes it never makes refuse. */
const READ_ONLY = (fs: ReplaysReadFs): SidecarFs => ({
  readFile: (p) => fs.readFile(p),
  writeFile: () => Promise.reject(new Error('read only')),
  rename: () => Promise.reject(new Error('read only')),
  unlink: () => Promise.reject(new Error('read only')),
});

/**
 * How long after a directory's mtime its read is trusted (ms): a read made sooner is made again at the next request.
 * Not a chosen value but the coarsest mtime resolution among the file systems a box may hold `REPLAYS_DIR` on (FAT's
 * 2 s; ext4, XFS, NTFS and APFS are finer), so a change in the same mtime tick as a read always shows a moved mtime or
 * falls inside this window.
 */
export const REPLAYS_INDEX_RACY_MS = 2000;

/** A directory as last read: its mtime then, when the read began, and what it held. */
interface Read<T> { mtimeMs: number; readAt: number; value: T }
/** Whether `entry` still holds for a directory whose mtime is now `mtimeMs`. */
const holds = <T>(entry: Read<T> | undefined, mtimeMs: number): entry is Read<T> =>
  entry !== undefined && entry.mtimeMs === mtimeMs && entry.readAt - entry.mtimeMs > REPLAYS_INDEX_RACY_MS;

/**
 * The closed replays under `REPLAYS_DIR` with a sound sidecar of their own, cached per directory by its mtime (central's
 * route's doc). `all` never throws: a directory that cannot be read lists nothing and is forgotten, and the answer says so
 * (`RoomRead.unread`) unless the directory is not there.
 */
export class SidecarIndex {
  private top: Read<string[]> | undefined;
  private readonly rooms = new Map<string, Read<RoomRead>>();
  private readonly sidecars: SidecarFs;
  constructor(private readonly fs: ReplaysReadFs, private readonly dir: string, private readonly now: () => number = Date.now) {
    this.sidecars = READ_ONLY(fs);
  }

  /** The walk in flight, which every request arriving meanwhile shares (single-flight). */
  private inflight: Promise<RoomRead> | null = null;

  /**
   * The replays now. Requests that arrive while a walk runs share it, so however many come at once, the listings hold
   * at most one of libuv's threads; such a request's answer is at most that walk's duration old.
   */
  all(): Promise<RoomRead> {
    if (!this.inflight) this.inflight = this.walk().finally(() => { this.inflight = null; });
    return this.inflight;
  }

  /**
   * SA-9 (the re-check's low): the replays from a walk that begins after this call -- the walk in flight, if any, is
   * waited out and not joined (it may predate a sidecar landed since), then `all` (a walk begun by another caller after
   * this one is as fresh, and is shared). A host's inventory reads this way.
   */
  async fresh(): Promise<RoomRead> {
    const running = this.inflight;
    if (running) await running;
    return this.all();
  }

  private async walk(): Promise<RoomRead> {
    let mtimeMs: number;
    try {
      const st = await this.fs.stat(this.dir);
      if (!st.isDirectory()) throw Object.assign(new Error('not a directory'), { code: 'ENOTDIR' });
      mtimeMs = st.mtimeMs;
    } catch (e) { return this.nothing(e); }
    if (!holds(this.top, mtimeMs)) {
      const readAt = this.now();
      try {
        const names = (await this.fs.readdir(this.dir)).filter((e) => e.isDirectory() && e.name !== NOT_A_ROOM).map((e) => e.name);
        this.top = { mtimeMs, readAt, value: names };
        const now = new Set(names);
        for (const name of [...this.rooms.keys()]) if (!now.has(name)) this.rooms.delete(name);
      } catch (e) { return this.nothing(e); }
    }
    const names = this.top.value;
    const out: Found[] = [], orphans: Orphan[] = [], unread: Unread[] = [];
    for (const name of names) {
      const path = join(this.dir, name);
      let roomMtime: number;
      try {
        const st = await this.fs.stat(path);
        if (!st.isDirectory()) throw Object.assign(new Error('not a directory'), { code: 'ENOTDIR' });
        roomMtime = st.mtimeMs;
      } catch (e) {
        unread.push(...failed(name, e, GONE));
        this.rooms.delete(name);                                 // gone since the top was read, or not read
        continue;
      }
      let entry = this.rooms.get(name);
      if (!holds(entry, roomMtime)) {
        const readAt = this.now();
        const found = await this.readRoom(name);
        entry = { mtimeMs: roomMtime, readAt, value: found };
        if (found.unread) { unread.push(...found.unread); this.rooms.delete(name); } else this.rooms.set(name, entry);   // a failed read is not kept: read again at the next walk
      }
      out.push(...entry.value.found);
      orphans.push(...entry.value.orphans);
    }
    return roomRead(out, orphans, unread);
  }

  /** The directory not read (`e`): all of it forgotten, nothing listed. */
  private nothing(e: unknown): RoomRead {
    this.top = undefined;
    this.rooms.clear();
    return roomRead([], [], failed('.', e, GONE));
  }

  /**
   * A room directory's replays: each `<stem>.s2r.json` beside its `<stem>.s2r`, sound and carrying its own path's id;
   * and its orphans (RE-8): each `<stem>.s2r` with no sidecar, none mid-rename and no `.part` beside it.
   */
  private async readRoom(room: string): Promise<RoomRead> {
    let entries: ReplaysDirent[];
    try { entries = await this.fs.readdir(join(this.dir, room)); } catch (e) { return roomRead([], [], failed(room, e, GONE)); }
    const unread: Unread[] = [];
    const sidecars: SidecarFs = {
      ...this.sidecars,
      readFile: async (p) => { try { return await this.sidecars.readFile(p); } catch (e) { unread.push(...failed(`${room}/${basename(p)}`, e, NO_SIDECAR)); throw e; } },
    };
    const files = new Set(entries.filter((e) => e.isFile()).map((e) => e.name));
    const out: Found[] = [], orphans: Orphan[] = [];
    for (const name of files) {
      if (name.endsWith(REPLAY_EXTENSION) && !files.has(sidecarPath(name)) && !files.has(`${sidecarPath(name)}.tmp`) && !files.has(`${name}.part`)) {
        const rel = `${room}/${name}`;
        try {
          const st = await this.fs.stat(join(this.dir, room, name));
          if (st.isFile()) orphans.push({ id: replayId(rel), file: rel, dir: room, bytes: st.size, modifiedAt: new Date(st.mtimeMs).toISOString() });
        } catch { /* gone since the listing */ }
        continue;
      }
      if (!name.endsWith(SIDECAR_SUFFIX)) continue;
      const replay = name.slice(0, -'.json'.length);             // '<stem>.s2r'
      if (!files.has(replay)) continue;                          // the file gone (or never closed): nothing to list
      const file = join(this.dir, room, replay);
      const side = await readSidecar(file, sidecars);
      if (side && side.id === replayId(`${room}/${replay}`)) out.push({ side, file });
    }
    return roomRead(out, orphans, unread);
  }
}
