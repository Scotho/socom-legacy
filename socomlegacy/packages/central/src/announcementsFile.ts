import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ServiceStore } from './serviceStore';

/**
 * SA-43c Part 3 (the server split, `docs/plans/2026-10-17-server-split.md`; the owner's H265: "alerts for players when the
 * server is restarting"): the operator's channel for the **announcements** -- so a restart planned well ahead can be posted.
 * What the player sees is the original's and unchanged: SOCOM II ONLINE's `GetMediusAnnouncements` asks once at its entry
 * (Lobby 0x4b, `FUN_002f7710`), and the reply's text heads MEDIUS_MOTD, which SERVER NEWS and MESSAGES show
 * (`FUN_002f77a0` D:L196542-196627; research 133 R133.3; `ui/src/screens/worldOfSocomCommands.ts`); central answers the
 * latest announcement in force (`serverTexts.ts` `announcement()`, the window [from, to)).
 *
 * Here, all of it ours -- **product track, an adaptation** (OT.R27), in Part 1's shape (`./notices.ts`):
 *
 * - `announcements.json` in DATA_DIR (`ANNOUNCEMENTS_FILE`) is **the store's whole set of announcements**: written whole by
 *   the command (`cli/announceMain.ts`: `main.ts notice announce|announcements|withdraw`, as the service user) to a
 *   sibling and renamed over it, owner-only; polled by a running central (`watchAnnouncementsFile`), which reconciles
 *   SVC-04's store to it (`reconcileAnnouncements`: what the file adds, added; what it no longer names, removed). No
 *   network surface, no unauthenticated path.
 * - A missing file leaves the store untouched (the channel unused); one that does not read is logged and ignored until it
 *   changes. Unlike a restart notice, an entry written while central is down applies at its next start (the watch's
 *   first look): a planned announcement outlives restarts.
 * - The merge controller's guard (2026-10-21): a store announcement the file never named -- one made before the channel,
 *   or by another way -- is logged (its id, its start, the text's first 40 characters) before it is removed.
 * - The text is the owner's (research 133 §4, HUMAN_TASKS H72), free; the store's field bounds it (999 bytes).
 */

/** An announcement as the file holds it: `key` the command's handle (above every key the file holds), `from` / `until` ms since the epoch. */
export interface AnnouncementEntry { key: number; text: string; from: number; until: number | null }

/** The file in DATA_DIR the command writes and a running central polls. */
export const ANNOUNCEMENTS_FILE = 'announcements.json';

/**
 * ANNOUNCEMENTS_FILE_POLL_MS_ADAPTATION: how often a running central looks at `announcements.json` -- a poll, as Part 1's
 * `NOTICES_FILE_POLL_MS_ADAPTATION` and SA-32's `hosts.json`. One second: a page entering SOCOM II ONLINE after the
 * command sees the new text.
 */
export const ANNOUNCEMENTS_FILE_POLL_MS_ADAPTATION = 1_000;

/** The guard's text prefix: how much of a removed announcement's text the log keeps. */
const LOGGED_PREFIX = 40;

const isEntry = (x: unknown): x is AnnouncementEntry => {
  const o = x as Record<string, unknown> | null;
  if (typeof o !== 'object' || o === null) return false;
  const key = o['key'], text = o['text'], from = o['from'], until = o['until'];
  return Number.isSafeInteger(key) && (key as number) >= 1 && typeof text === 'string' && text.length > 0 && Number.isSafeInteger(from)
    && (from as number) >= 0                                     // the review's F1: the store refuses a start before the epoch
    && (until === null || (Number.isSafeInteger(until) && (until as number) > (from as number)));
};

/** The entries in `path`, or null when it is missing; a file that is not a list of entries (or repeats a key) is refused. */
export function readAnnouncementsFile(path: string): AnnouncementEntry[] | null {
  if (!existsSync(path)) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(path, 'utf8')); } catch { throw new Error('the announcements file is not JSON'); }
  if (!Array.isArray(parsed) || !parsed.every(isEntry)) throw new Error('the announcements file is not a list of announcements');
  if (new Set(parsed.map((e) => e.key)).size !== parsed.length) throw new Error('the announcements file repeats a key');
  return parsed.map((e) => ({ key: e.key, text: e.text, from: e.from, until: e.until }));
}

/** `entries` written whole to a sibling and renamed over `path` (a reader never sees half a file), owner-only. */
function writeEntries(path: string, entries: readonly AnnouncementEntry[]): void {
  mkdirSync(dirname(path), { recursive: true });
  const part = `${path}.part`;
  writeFileSync(part, `${JSON.stringify(entries, null, 1)}
`, { mode: 0o600 });
  renameSync(part, path);
}

/** One entry appended to `path` (the command's `announce`): its key above every key the file holds. Answers the entry. */
export function addAnnouncementEntry(path: string, a: { text: string; from: number; until: number | null }): AnnouncementEntry {
  const held = readAnnouncementsFile(path) ?? [];
  const entry: AnnouncementEntry = { key: held.reduce((m, e) => Math.max(m, e.key), 0) + 1, text: a.text, from: a.from, until: a.until };
  writeEntries(path, [...held, entry]);
  return entry;
}

/** The entry of `key` removed from `path` (the command's `withdraw`); false, nothing written, when there is none. */
export function withdrawAnnouncementEntry(path: string, key: number): boolean {
  const held = readAnnouncementsFile(path) ?? [];
  if (!held.some((e) => e.key === key)) return false;
  writeEntries(path, held.filter((e) => e.key !== key));
  return true;
}

const matchKey = (text: string, from: number, until: number | null): string => `${from}\u0000${until ?? ''}\u0000${text}`;

/**
 * The store made to hold exactly `entries` (matched on text, start and end): each one missing added, each store
 * announcement not among them removed -- logged first, at warn when no file seen by this watch (`named`) ever held it
 * (the merge controller's guard). A write the store refuses -- a text wider than its field, or (the review's F1) a full
 * disk, the store busy or stale -- is logged and skipped, never thrown: this runs from a poll, where a throw would end
 * central (`accounts.ts` `flushSessions`' rule). Answers whether every write went through (the watch retries when not).
 */
export function reconcileAnnouncements(store: ServiceStore, entries: readonly AnnouncementEntry[], log: (e: Record<string, unknown>) => void,
  named: Set<string> = new Set()): boolean {
  let ok = true;
  const wanted = new Map(entries.map((e) => [matchKey(e.text, e.from, e.until), e]));
  for (const k of wanted.keys()) named.add(k);
  const have = new Set<string>();
  for (const a of store.announcements()) {
    const k = matchKey(a.body, a.from, a.to);
    if (wanted.has(k) && !have.has(k)) { have.add(k); continue; }
    const never = !named.has(k);
    log({
      level: never ? 'warn' : 'info',
      msg: never ? 'announcement removed: announcements.json never named it (the file is the store\'s whole set)' : 'announcement withdrawn',
      id: a.id, from: a.from, text: a.body.slice(0, LOGGED_PREFIX),
    });
    try { store.removeAnnouncement(a.id); } catch (err) {
      ok = false;
      log({ level: 'error', msg: 'announcement not removed: tried again at the next look', id: a.id, error: err instanceof Error ? err.message : String(err) });
    }
  }
  for (const [k, e] of wanted) {
    if (have.has(k)) continue;
    try {
      const made = store.addAnnouncement(e.text, e.from, e.until);
      log({ level: 'info', msg: 'announcement posted', key: e.key, id: made.id, from: e.from, until: e.until });
    } catch (err) {
      ok = false;
      log({ level: 'error', msg: 'announcement not posted: tried again at the next look', key: e.key, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return ok;
}

const stampOf = (path: string): string | null => {
  const s = statSync(path, { throwIfNoEntry: false });
  return s ? `${s.size}:${s.mtimeMs}:${s.ctimeMs}:${s.ino}` : null;
};

/**
 * A running central's watch of `path` (every `intervalMs`, unref'd; a first look at once, so an entry written while
 * central was down applies at its start): on each change the file read and reconciled into `store`. A missing file
 * leaves the store untouched; one that does not read is logged once a version and ignored. A reconcile with a write the
 * store refused is looked at again at the next poll, the file unchanged (the review's F1) -- a text that can never fit
 * is logged at each, which the command's own bound keeps from happening.
 */
export function watchAnnouncementsFile(path: string, store: ServiceStore, o: { log: (e: Record<string, unknown>) => void; intervalMs?: number }): { close(): void } {
  let seen: string | null = null;
  const named = new Set<string>();
  const check = (): void => {
    const stamp = stampOf(path);
    if (stamp === seen) return;
    seen = stamp;
    if (stamp === null) return;
    let entries: AnnouncementEntry[] | null;
    try { entries = readAnnouncementsFile(path); } catch (e) {
      o.log({ level: 'warn', msg: 'announcements.json not read: ignored until it changes', error: e instanceof Error ? e.message : String(e) });
      return;
    }
    if (entries !== null && !reconcileAnnouncements(store, entries, o.log, named)) seen = null;   // the review's F1: again next poll
  };
  check();
  const timer = setInterval(check, o.intervalMs ?? ANNOUNCEMENTS_FILE_POLL_MS_ADAPTATION);
  timer.unref();
  return { close: () => clearInterval(timer) };
}
