import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

/**
 * SA-43c RESTART-NOTICE, Part 2 (the server split): the notices' store, their file layer and the approved wording moved
 * here whole from central's `packages/central/src/notices.ts`, which re-exports every name unchanged (SA-7a's
 * `gameChat.ts` precedent), so central and the host's supervisor read one source: central's `notices.json` (Part 1,
 * below) and the host's `host-notices.json` (`packages/host/src/cli/notice.ts`, written by `update-host.sh` before a
 * swap; watched by `packages/host/src/supervisor.ts`, which tells each notice down every game's pipe as `system`). Nothing
 * in them changed with the move but `watchNoticeFile`'s two optional hooks (`msg`, `told`) and its warning naming the
 * file it watches; `RESTART_NOTICE_LEAD_ADAPTATION` (central's scripts' timing) stays in central. LATER 261 (Part 2's
 * gap): a host's lead records its restart (`Notice.restartAt`), and `noticeHeldAt` is the one rule the supervisor (at a
 * process's ready) and a room (at each welcome) tell a kept notice by -- a lead's minutes as they stand.
 *
 * SA-43c RESTART-NOTICE, Part 1 (the server split, `docs/plans/2026-10-17-server-split.md`; the owner's H265: "alerts for
 * players when the server is restarting"; web research 345): central's notices -- what tells every signed-in page that
 * central is about to restart. The page draws each as the original draws the server's **system message**
 * (RT_MSG_SERVER_SYSTEM_MESSAGE, `FUN_0030dce0` D:L210355-210398; `ui/src/screens/briefingRoomChat.ts`): the OnSystemMessage
 * popup on a bound online screen, the bare text on the HUD in a round, nothing while a match loads.
 *
 * Here, all of it ours -- **product track, an adaptation** (OT.R27: modern infrastructure, the original's appearance):
 *
 * - the store (`Notices`): in memory, each notice an id above the last, a time to live, a few kept;
 * - the carrier: `/lobby/chat-lines`' optional `system` key, the live notices (`lobbyHttp.ts`; absent when none, so an
 *   older reader sees the reply it always saw) -- the page's 1 s poll stands for the console's pushed message;
 * - the operator's channel to a running central: `notices.json` in DATA_DIR (`NOTICES_FILE`), written whole by the command
 *   (`cli/noticeMain.ts`: `main.ts notice restart <minutes>|now`, as the service user) and polled by central
 *   (`watchNoticeFile`, as SA-32 polls `hosts.json`) -- no network surface, no unauthenticated path. A notice written
 *   before this central started is never told (`since`): after a restart the "now" that preceded it is moot;
 * - the wording, the severity and the timing (`RESTART_NOTICE_*_ADAPTATION`, the merge controller's approval of
 *   2026-10-21).
 */

export { NOTICES_FILE, NOTICES_FILE_POLL_MS_ADAPTATION, NOTICES_KEPT_ADAPTATION, NOTICE_LEAD_MAX_MS_ADAPTATION, NOTICE_LIVE_MS_ADAPTATION, NOTICE_NOW_KEPT_MS_ADAPTATION, NOTICE_TWIN_MS_ADAPTATION, RESTART_NOTICE_SEVERITY_ADAPTATION, RESTART_NOTICE_TEXT_ADAPTATION, nextNoticeId, noticeHeldAt, restartNoticeText } from './noticeHold';
export type { KeptNotice, Notice, SystemNotice } from './noticeHold';
export { SAY_HOLD_DEFAULT_ADAPTATION, SAY_HOLD_MAX_ADAPTATION, SAY_LIVE_MAX_ADAPTATION, SAY_TEXT_MAX_BYTES_ADAPTATION, SAY_WARN_SEVERITY_ADAPTATION, sayTextRefusal } from './noticeHold';   // OA-1
export type { Say, SayWithdrawn } from './noticeHold';   // OA-1
import { NOTICES_FILE, NOTICES_FILE_POLL_MS_ADAPTATION, NOTICES_KEPT_ADAPTATION, NOTICE_LEAD_MAX_MS_ADAPTATION, NOTICE_LIVE_MS_ADAPTATION, NOTICE_NOW_KEPT_MS_ADAPTATION, NOTICE_TWIN_MS_ADAPTATION, RESTART_NOTICE_SEVERITY_ADAPTATION, RESTART_NOTICE_TEXT_ADAPTATION, nextNoticeId, noticeHeldAt, restartNoticeText } from './noticeHold';
import { SAY_HOLD_MAX_ADAPTATION, SAY_LIVE_MAX_ADAPTATION, sayTextRefusal } from './noticeHold';
import type { KeptNotice, Notice, Say, SayWithdrawn, SystemNotice } from './noticeHold';

/**
 * OA-1 (the operator announcement plan, OA.R1-R4; product track, an adaptation with no original): the operator's say in
 * the same file, door, id sequence and watcher as the restart notice. A file entry is one of three: a restart notice (no
 * `kind`, as every entry was before OA-1, so a file written before reads as it always did), a say (`kind: 'say'`, made at
 * `at`, in force until `until`), or a withdrawal (`kind: 'withdraw'`, of the say with id `of`, at `at`). The restart
 * notice's reader (`readNoticeFile`), its 60 s hold and its 8-kept cap are unchanged; the says keep their own cap.
 */
export interface SayEntry extends Say { at: number }
/** A say's withdrawal as `notices.json` holds it (`notice say --withdraw <id>`). An adaptation. */
export interface WithdrawEntry { kind: 'withdraw'; of: number; at: number }
/** One entry of `notices.json`: a restart notice (kind-less), a say or a withdrawal. */
export type NoticeEntry = (Notice & { kind?: undefined }) | SayEntry | WithdrawEntry;

const copySay = (s: SayEntry): SayEntry => ({ kind: 'say', id: s.id, severity: s.severity, text: s.text, ...(s.game !== undefined ? { game: s.game } : {}), at: s.at, until: s.until });

/** The notices held in memory, live ones carried by `/lobby/chat-lines`. */
export class Notices {
  private readonly held: Notice[] = [];
  /** OA-1: the says held, oldest first, at most `SAY_LIVE_MAX_ADAPTATION`; apart from `held`, so neither crowds the other out. */
  private readonly sayHeld: SayEntry[] = [];
  /**
   * OA-1: the says withdrawn, kept to their own `until` for the poll's one tell (OA-2). PR #747's P2: no count cap -- a page
   * whose polls were suspended while more says than the cap were withdrawn must still hear each one on resuming. The bound
   * is the says themselves: at most `SAY_LIVE_MAX_ADAPTATION` live at a time, each in force at most
   * `SAY_HOLD_MAX_ADAPTATION`, each written by an operator's hand -- so `gone` holds at most the says withdrawn inside one
   * day, and each leaves at its say's `until`.
   */
  private readonly gone: { id: number; at: number; until: number }[] = [];
  private last = 0;
  constructor(private readonly kept = NOTICES_KEPT_ADAPTATION) {}

  /**
   * A notice taken (the file's): only one whose id is above the last taken; the oldest dropped past `kept`. OA-1: a say
   * (`kind: 'say'`) is held apart -- the ones out of force at its `at` dropped, then the oldest past
   * `SAY_LIVE_MAX_ADAPTATION`; one id sequence for both.
   */
  put(n: Notice | SayEntry): boolean {
    if (!(n.id > this.last)) return false;
    this.last = n.id;
    if ('kind' in n && n.kind === 'say') {
      for (let i = this.sayHeld.length - 1; i >= 0; i--) if (this.sayHeld[i]!.until <= n.at) this.sayHeld.splice(i, 1);
      this.sayHeld.push(copySay(n));
      while (this.sayHeld.length > SAY_LIVE_MAX_ADAPTATION) this.sayHeld.shift();
      return true;
    }
    this.held.push({ ...n });
    while (this.held.length > this.kept) this.held.shift();
    return true;
  }

  /** OA-1: the says in force at `now` (until their `until`, not the restart notice's minute), newest last, at most `SAY_LIVE_MAX_ADAPTATION`. */
  says(now: number): Say[] {
    return this.sayHeld.filter((s) => s.until > now).slice(-SAY_LIVE_MAX_ADAPTATION)
      .map((s) => ({ kind: 'say' as const, id: s.id, severity: s.severity, text: s.text, ...(s.game !== undefined ? { game: s.game } : {}), until: s.until }));
  }

  /** OA-1: the say `id` withdrawn at `at`: true when it was held and still in force at `at`, else false (unknown, expired or already withdrawn). The withdrawals past their say's `until` at `at` are dropped; no count cap (PR #747's P2). */
  withdraw(id: number, at: number): boolean {
    const i = this.sayHeld.findIndex((s) => s.id === id && s.until > at);
    if (i < 0) return false;
    const [s] = this.sayHeld.splice(i, 1);
    for (let j = this.gone.length - 1; j >= 0; j--) if (this.gone[j]!.until <= at) this.gone.splice(j, 1);
    this.gone.push({ id, at, until: s!.until });
    return true;
  }

  /** OA-1: the withdrawals of says whose `until` is still ahead of `now`, oldest first, with when each was withdrawn (OA-2 tells each once per page). */
  withdrawn(now: number): (SayWithdrawn & { at: number })[] {
    return this.gone.filter((g) => g.until > now).map((g) => ({ id: g.id, withdrawn: true as const, at: g.at }));
  }

  /** A notice made here at `now`, live `liveMs`. */
  add(n: { severity: number; text: string }, now: number, liveMs = NOTICE_LIVE_MS_ADAPTATION): Notice {
    const made: Notice = { id: nextNoticeId(this.last, now), severity: n.severity, text: n.text, at: now, until: now + liveMs };
    this.put(made);
    return { ...made };
  }

  /** The notices live at `now`, oldest first, as a reply carries them. */
  live(now: number): SystemNotice[] {
    return this.held.filter((n) => n.until > now).map(({ id, severity, text }) => ({ id, severity, text }));
  }
}

const isNotice = (x: unknown): x is Notice => {
  const o = x as Record<string, unknown> | null;
  return typeof o === 'object' && o !== null && Number.isSafeInteger(o['id']) && Number.isSafeInteger(o['severity']) && typeof o['text'] === 'string'
    && Number.isSafeInteger(o['at']) && Number.isSafeInteger(o['until'])
    // LATER 261: a positive safe integer, at most NOTICE_LEAD_MAX_MS_ADAPTATION past its `at` (the review's L2)
    && (o['restartAt'] === undefined || (Number.isSafeInteger(o['restartAt']) && (o['restartAt'] as number) > 0
      && (o['restartAt'] as number) - (o['at'] as number) <= NOTICE_LEAD_MAX_MS_ADAPTATION));
};

/** A notice copied with its fields only (LATER 261: `restartAt` when it has one, never an `undefined` key). */
const copyNotice = (n: Notice): Notice => ({ id: n.id, severity: n.severity, text: n.text, at: n.at, until: n.until, ...(n.restartAt !== undefined ? { restartAt: n.restartAt } : {}) });

/** OA-1: a say as memory holds it (`text`; the file's `say` read back by `sayOfFile`) -- its text one `sayTextRefusal` passes, a positive `game` when it has one, in force at most `SAY_HOLD_MAX_ADAPTATION` past its `at`. */
const isSayEntry = (o: Record<string, unknown>): boolean => Number.isSafeInteger(o['id']) && Number.isSafeInteger(o['severity'])
  && typeof o['text'] === 'string' && sayTextRefusal(o['text']) === null && Number.isSafeInteger(o['at']) && Number.isSafeInteger(o['until'])
  && (o['until'] as number) > (o['at'] as number) && (o['until'] as number) - (o['at'] as number) <= SAY_HOLD_MAX_ADAPTATION
  && (o['game'] === undefined || (Number.isSafeInteger(o['game']) && (o['game'] as number) > 0));

/**
 * OA-1 (the review's F2, rollback hardening): in the FILE a say carries its text under `say`, never `text`, so a central
 * from before OA-1 -- whose reader takes every entry as a restart notice and needs a `text` -- refuses the file rather than
 * tell a say as a restart popup (its writer starts the file over at the next restart notice). In memory a say keeps `text`.
 */
const sayOfFile = (o: Record<string, unknown>): Record<string, unknown> => {
  const { say, ...rest } = o;
  return { ...rest, text: say };
};
const sayToFile = (s: SayEntry): Record<string, unknown> => ({ kind: 'say', id: s.id, severity: s.severity, say: s.text, ...(s.game !== undefined ? { game: s.game } : {}), at: s.at, until: s.until });

/** OA-1: an entry of any kind as the file holds it; an unknown `kind` is not one (the whole file refused, as a malformed notice is). */
const isFileEntry = (x: unknown): boolean => {
  const o = x as Record<string, unknown> | null;
  if (typeof o !== 'object' || o === null) return false;
  if (o['kind'] === undefined) return isNotice(o);
  if (o['kind'] === 'say') return o['text'] === undefined && typeof o['say'] === 'string' && isSayEntry(sayOfFile(o));
  if (o['kind'] === 'withdraw') return Number.isSafeInteger(o['of']) && Number.isSafeInteger(o['at']);
  return false;
};

/** A file entry (checked by `isFileEntry`) as memory holds it: a say's `say` read back as `text`. */
const entryOfFile = (o: Record<string, unknown>): NoticeEntry => {
  if (o['kind'] === 'say') return copySay(sayOfFile(o) as unknown as SayEntry);
  if (o['kind'] === 'withdraw') return { kind: 'withdraw', of: o['of'] as number, at: o['at'] as number };
  return copyNotice(o as unknown as Notice);
};

/** An entry as the file holds it. */
const entryToFile = (e: NoticeEntry): unknown => (e.kind === 'say' ? sayToFile(e) : e.kind === 'withdraw' ? { kind: 'withdraw', of: e.of, at: e.at } : copyNotice(e));

/** OA-1: every entry in `path`, in the file's order (none when it is missing); a file that is not a list of entries is refused. */
export function readNoticeEntries(path: string): NoticeEntry[] {
  if (!existsSync(path)) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(path, 'utf8')); } catch { throw new Error('the notices file is not JSON'); }
  if (!Array.isArray(parsed) || !parsed.every(isFileEntry)) throw new Error('the notices file is not a list of notices');
  return (parsed as Record<string, unknown>[]).map(entryOfFile);
}

/** The notices in `path` (none when it is missing); a file that is not a list of notices is refused. OA-1: the restart notices only (the kind-less entries), a say or a withdrawal passed over. */
export function readNoticeFile(path: string): Notice[] {
  return readNoticeEntries(path).filter((e): e is Notice & { kind?: undefined } => e.kind === undefined).map(copyNotice);
}

/** The entries `path` holds, or none when it does not read (a writer starts it over, said by the caller). */
const heldOrNone = (path: string): NoticeEntry[] => { try { return readNoticeEntries(path); } catch { return []; } };

/** The last id the entries hold (restart notices and says share one sequence). */
const lastIdOf = (held: readonly NoticeEntry[]): number => held.reduce((m, x) => (x.kind === 'withdraw' ? m : Math.max(m, x.id)), 0);

/**
 * What a write keeps at `now`, in the file's order: the restart notices still live, at most `NOTICES_KEPT_ADAPTATION`
 * (as before OA-1); OA-1: the says still in force, at most `SAY_LIVE_MAX_ADAPTATION`, and the withdrawals of the says kept.
 */
function keptAt(all: readonly NoticeEntry[], now: number): NoticeEntry[] {
  const restarts = all.filter((e) => e.kind === undefined && e.until > now).slice(-NOTICES_KEPT_ADAPTATION);
  // the review's F1: the cap counts the says in force and NOT withdrawn; a withdrawn say and its withdrawal stay beside
  // them, outside the cap, to the say's `until` (a watcher that missed a version still sees the withdrawal).
  const withdrawnIds = new Set(all.flatMap((e) => (e.kind === 'withdraw' ? [e.of] : [])));
  const inForce = all.filter((e): e is SayEntry => e.kind === 'say' && e.until > now);
  const says = [...inForce.filter((s) => !withdrawnIds.has(s.id)).slice(-SAY_LIVE_MAX_ADAPTATION), ...inForce.filter((s) => withdrawnIds.has(s.id))];
  const sayIds = new Set(says.map((s) => s.id));
  const keep = new Set<NoticeEntry>([...restarts, ...says]);
  return all.filter((e) => keep.has(e) || (e.kind === 'withdraw' && sayIds.has(e.of)));
}

/** LATER 760: the writes this process has made, so each write's sibling is its own. */
let writesMade = 0;

/**
 * The entries written whole to a sibling and renamed over `path` (a reader never sees half a file), owner-only. LATER
 * 760: the sibling is this write's own (`<path>.<pid>.<n>.part`), so two writers in the same instant -- an operator's
 * say, a withdrawal, the deploy's notify -- never write or rename one another's; a write that fails removes its sibling.
 */
function writeEntries(path: string, entries: readonly NoticeEntry[]): void {
  mkdirSync(dirname(path), { recursive: true });
  writesMade += 1;
  const part = `${path}.${process.pid}.${writesMade}.part`;
  try {
    writeFileSync(part, `${JSON.stringify(entries.map(entryToFile), null, 1)}\n`, { mode: 0o600 });
    renameSync(part, path);
  } catch (e) {
    rmSync(part, { force: true });
    throw e;
  }
}

/**
 * One notice appended to `path` at `now` (the command's write): its id above the file's last, the dead ones dropped, at
 * most `NOTICES_KEPT_ADAPTATION` kept; written whole to a sibling and renamed over it (a reader never sees half a file),
 * owner-only. A file that does not read is started over (said by the caller). Answers the notice written. OA-1: the says
 * in force and their withdrawals are kept beside it (`keptAt`).
 */
export function writeNotice(path: string, n: { severity: number; text: string; restartAt?: number }, now: number, liveMs = NOTICE_LIVE_MS_ADAPTATION): Notice {
  const held = heldOrNone(path);
  const made: Notice = {
    id: nextNoticeId(lastIdOf(held), now), severity: n.severity, text: n.text, at: now, until: now + liveMs, ...(n.restartAt !== undefined ? { restartAt: n.restartAt } : {}),   // LATER 261
  };
  writeEntries(path, keptAt([...held, made], now));
  return made;
}

/** OA-1: whether the say `id` is in `held`, in force at `at` and not withdrawn. */
const sayLiveIn = (held: readonly NoticeEntry[], id: number, at: number): SayEntry | null => {
  const s = held.find((e): e is SayEntry => e.kind === 'say' && e.id === id && e.until > at);
  return s && !held.some((e) => e.kind === 'withdraw' && e.of === id) ? s : null;
};

/** OA-1: the says in force at `now` in DATA_DIR `dir`'s `notices.json` and not withdrawn, oldest first (`notice say --list`). */
export function liveSaysIn(dir: string, now: number): SayEntry[] {
  const held = readNoticeEntries(join(dir, NOTICES_FILE));
  return held.filter((e): e is SayEntry => e.kind === 'say' && sayLiveIn(held, e.id, now) !== null).slice(-SAY_LIVE_MAX_ADAPTATION);
}

/**
 * OA-1: one say appended to DATA_DIR `dir`'s `notices.json` (the command's write, through `writeNoticeOnce`'s door: the
 * same file, id sequence, whole-file rename and twin rule): made at `say.at`, in force until `say.until`. When the file
 * already holds a say in force, not withdrawn, of the same severity, text and game written within
 * `NOTICE_TWIN_MS_ADAPTATION` before `say.at`, nothing is written and that one is answered (`written: false`), as a restart
 * notice's retry is. A say the file's reader would refuse (its text, its game, its hold) throws, so it never makes the
 * whole file unreadable.
 */
export function writeSay(dir: string, say: { severity: number; text: string; game?: number; at: number; until: number }): { say: SayEntry; written: boolean } {
  const path = join(dir, NOTICES_FILE);
  const made: SayEntry = { kind: 'say', id: 0, severity: say.severity, text: say.text, ...(say.game !== undefined ? { game: say.game } : {}), at: say.at, until: say.until };
  if (!isSayEntry(made as unknown as Record<string, unknown>)) throw new Error('not a say the notices file can hold (its text, its game or its hold)');
  const held = heldOrNone(path);
  const twin = held.find((x): x is SayEntry => x.kind === 'say' && x.until > say.at && say.at - x.at < NOTICE_TWIN_MS_ADAPTATION && x.severity === say.severity
    && x.text === say.text && x.game === say.game && sayLiveIn(held, x.id, say.at) !== null);
  if (twin) return { say: twin, written: false };
  made.id = nextNoticeId(lastIdOf(held), say.at);
  writeEntries(path, keptAt([...held, made], say.at));
  return { say: copySay(made), written: true };
}

/**
 * OA-1: the say `id` withdrawn at `at` in DATA_DIR `dir`'s `notices.json` (`{ kind: 'withdraw', of, at }` appended, the
 * same door): true when the file holds it in force and not yet withdrawn; else false and nothing written. A file that does
 * not read throws (nothing in it can be withdrawn; the command says why).
 */
export function writeWithdraw(dir: string, id: number, at: number): boolean {
  const path = join(dir, NOTICES_FILE);
  const held = readNoticeEntries(path);
  if (!sayLiveIn(held, id, at)) return false;
  writeEntries(path, keptAt([...held, { kind: 'withdraw', of: id, at }], at));
  return true;
}

/**
 * The command's write, idempotent (SA-43c; the fold of the fresh review's P2: box.sh's `notify` falls through to the next
 * bundle when a run fails, and a run that timed out after its write would otherwise tell the pages twice): when `path`
 * already holds a notice with the same severity and text written within `NOTICE_TWIN_MS_ADAPTATION` before `now` (and
 * still live), nothing is written and that one is answered (`written: false`); else `writeNotice`'s. Narrowed from the
 * whole live window by the combined review's F4: a second restart's "now" past the twin window is written, so the
 * central started by the first restart tells it. LATER 261: a lead's `restartAt` written with it; the twin is judged on
 * severity and text alone, so a retried lead keeps the first's.
 */
export function writeNoticeOnce(path: string, n: { severity: number; text: string; restartAt?: number }, now: number, liveMs = NOTICE_LIVE_MS_ADAPTATION): { notice: Notice; written: boolean } {
  let held: Notice[] = [];
  try { held = readNoticeFile(path); } catch { held = []; }
  const twin = held.find((x) => x.until > now && now - x.at < NOTICE_TWIN_MS_ADAPTATION && x.severity === n.severity && x.text === n.text);
  if (twin) return { notice: twin, written: false };
  return { notice: writeNotice(path, n, now, liveMs), written: true };
}

const stampOf = (path: string): string | null => {
  const s = statSync(path, { throwIfNoEntry: false });
  return s ? `${s.size}:${s.mtimeMs}:${s.ctimeMs}:${s.ino}` : null;
};

/**
 * A running central's watch of `path` (every `intervalMs`, unref'd): on each change the file read and every notice made
 * since `since` (this central's start) and still live put into `store` -- each once (`Notices.put`), each logged. A file
 * that does not read is logged once a version and ignored; the store keeps what it holds. SA-43c Part 2, the host's
 * watch: `msg`, the line logged for each notice taken (central's by default), and `told`, called with each after it is
 * put (the supervisor sends it down its games' pipes there); both optional, central's watch unchanged without them.
 */
export function watchNoticeFile(path: string, store: Notices, o: {
  since: number; log: (e: Record<string, unknown>) => void; now?: () => number; intervalMs?: number; msg?: string; told?: (n: Notice) => void;
}): { close(): void } {
  const now = o.now ?? Date.now;
  let seen: string | null = null;
  const check = (): void => {
    const stamp = stampOf(path);
    if (stamp === seen) return;
    seen = stamp;
    if (stamp === null) return;
    let held: NoticeEntry[];
    try { held = readNoticeEntries(path); } catch (e) {
      o.log({ level: 'warn', msg: `${basename(path)} not read: ignored until it changes`, error: e instanceof Error ? e.message : String(e) });
      return;
    }
    const t = now();
    for (const n of held) {
      // OA-1: a say is taken while in force, whenever it was written -- one written before this central's start (a deploy
      // mid-say) still holds to its `until`, and a page that closed it remembers its id; never told down a pipe (`told`).
      if (n.kind === 'say') {
        if (n.until > t && store.put(n)) o.log({ level: 'info', msg: 'say told to the signed-in pages', id: n.id, severity: n.severity, game: n.game ?? 'all', until: new Date(n.until).toISOString(), text: n.text });
        continue;
      }
      if (n.kind === 'withdraw') {
        if (store.withdraw(n.of, n.at)) o.log({ level: 'info', msg: 'say withdrawn', id: n.of });
        continue;
      }
      if (n.at < o.since || n.until <= t) continue;
      if (store.put(n)) {
        o.log({ level: 'info', msg: o.msg ?? 'notice told to the signed-in pages', id: n.id, severity: n.severity, text: n.text });
        o.told?.({ ...n });
      }
    }
  };
  check();
  const timer = setInterval(check, o.intervalMs ?? NOTICES_FILE_POLL_MS_ADAPTATION);
  timer.unref();
  return { close: () => clearInterval(timer) };
}
