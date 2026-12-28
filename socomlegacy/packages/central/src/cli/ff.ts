import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { BOT_MAPS } from '../../../match/src/botGates';
import { DirectoryRefusal } from '../directory';
import { FF_LOBBIES_DEFAULT_ADAPTATION, FF_LOBBY_POLL_MS_ADAPTATION, FF_LOBBY_ROOM_DEFAULT_ADAPTATION, FF_PIN_WAIT_MS_ADAPTATION, ffLobbyMaps, ffLobbyMapsError, ffLobbyNameMax, type FfLobbyConfig, type FfLobbyEnd, type FfLobbyLive } from '../ffLobby';
import { withLock } from '../hostStore';
import type { BriefingRoomName } from '../rooms';

/**
 * FF-6 (`docs/plans/2026-10-27-ff-respawn-247-lobby.md`, FF.R7): central's `ff list | open | close | move`, the operator's
 * controls of the FF lobbies, in the `host` command's shape (`./hosts.ts`): an argv parser, and the edits of DATA_DIR's
 * `ff-lobbies.json` (`FF_LOBBIES_FILE`, `splitEnv.ts`), each written whole to a sibling and renamed over it under the
 * hosts file's lock (`hostStore.ts` `withLock`, on this file's own `.lock`) -- the CLI and a running central both write it
 * (central clears an end it carried out, `endDone`). A running central polls the file (`ffLobbiesFile`'s `watch`, as
 * hosts.json is, SA-32) and its seeder reads it at each poll (`ffLobby.ts`); no HTTP path, no bearer, no restart. With no
 * file the configuration is the code's default, empty (`FF_LOBBIES_DEFAULT_ADAPTATION`, FF.R12).
 *
 * `ff list`'s live columns -- where a lobby runs now, its humans and CPUs -- are the running central's: this process
 * sees nothing of it but what central writes to `ff-lobbies.state.json` (`FF_LOBBIES_STATE_FILE`, `ffStateWriter`), so
 * `list` prints the file's lobbies and that view with its age, and says so when there is none. **Product track, an
 * adaptation** (OT.R53, OT.R27): the original had no server-hosted game and no operator; nothing a round does changes.
 *
 * `close` and `move` end the lobby's game once the lobby is **human-free** (FF.R7 amended): no match plays (world status
 * not Active) and no human is seated in staging -- or at once with `--now` (`ffLobby.ts` `ends`).
 *
 * ROT-247 (Scotho, 2026-10-31; the 24/7 lobby's adaptation): `open --maps MP2,MP51` writes the lobby's play list
 * (`FfLobbyConfig.maps`, checked by `ffLobbyMapsError`); `list` shows each lobby's maps (an entry with none: MP2). A lobby
 * already open keeps its game's play list until it is closed and opened again.
 */

/**
 * FF-6 (an adaptation): the longest FF lobby name -- the game name's field (`LOBBY_WIDTHS.gameName`, 64 bytes with its
 * NUL) less the room's separator `$~` and the briefing room's name `US CENTRAL` (FF.R4's room), so the name central
 * makes (`<name>$~US CENTRAL`, `ffLobby.ts`) always fits: 51. WM-3: the default room's (`ffLobbyNameMax`), and the one
 * limit whatever room is set (`CENTRAL_FF_LOBBY_ROOM`): US CENTRAL is the longest drawn name of the eight, so 51 fits every
 * room, a name written under one room still fits after a move to another, and the command's write is always one its reader
 * (`isEntry`, the same check) takes back. The room changes only the usage's words (`ffUsage`).
 */
export const FF_LOBBY_NAME_MAX_ADAPTATION = ffLobbyNameMax(FF_LOBBY_ROOM_DEFAULT_ADAPTATION);

/**
 * FF-6 (an adaptation): how often a running central looks at `ff-lobbies.json` for an edit (its size and times) -- a
 * poll, as hosts.json's (`HOSTS_FILE_POLL_MS_ADAPTATION`, 2 s), the same two seconds. The seeder then acts within its
 * own poll (`FF_LOBBY_POLL_MS_ADAPTATION`, 5 s); an end within the second (central's sweep).
 */
export const FF_LOBBIES_FILE_POLL_MS_ADAPTATION = 2_000;

/**
 * FF-6 (an adaptation): a running central rewrites its view (`ff-lobbies.state.json`) at each change and at least this
 * often, so `ff list` can tell a stale view (older than twice this: central not running, or not writing) from a quiet one.
 */
export const FF_STATE_WRITE_MS_ADAPTATION = 30_000;

/**
 * FF-6's review F2 (an adaptation): how long a running central waits for `ff-lobbies.json`'s lock to clear an end it carried
 * out (`endDone`). The wait blocks central's loop (`withLock` waits synchronously), so it is not the CLI's 2 s
 * (`HOSTS_LOCK_WAIT_MS_ADAPTATION`) but 250 ms -- a write holds the lock for milliseconds. A refusal after it is tried again
 * at each later poll (`FfLobbies.ends` tells `ended` again until the file is cleared), so a move is not re-applied after a
 * restart except in the rare window of a held lock that outlasts the polls before it.
 */
export const FF_END_LOCK_WAIT_MS_ADAPTATION = 250;

/** The `ff` file's refusal names it (`withLock`'s `what`). */
const FILE_WORDS = 'the FF lobbies file';

const APPLIED = `a running central reads it within ${FF_LOBBIES_FILE_POLL_MS_ADAPTATION / 1_000} s (it polls ff-lobbies.json) and acts within ${FF_LOBBY_POLL_MS_ADAPTATION / 1_000} s, no restart`;

/** WM-3: the command's usage, its fallback's words naming the FF lobby's room (`CENTRAL_FF_LOBBY_ROOM`; US CENTRAL by default). */
export const ffUsage = (room: BriefingRoomName): string => [
  'usage:',
  '  ff list     (each lobby of ff-lobbies.json: its name, open or closed, its pin, an end not yet carried out; where it runs now, its humans and CPUs as the running central last wrote them to ff-lobbies.state.json -- this process sees no running central otherwise, and says so)',
  '  ff open <name> [--host <NAME | hostId>] [--maps <MAP,MAP,...>]     (a lobby added, or a closed one re-opened -- seeded again; --host its pin, a host of hosts.json; --maps its play list, rotated after each match: ' + BOT_MAPS.join(', ') + ', the maps with CPUs, at most 32; default MP2)',
  '  ff close <name> [--now]     (its game ended once no match plays and no human is seated -- the lobby human-free -- or at once with --now; not seeded again until ff open)',
  '  ff move <name> --host <NAME | hostId> [--now]     (its pin changed; its game ended as close ends it, then seeded again: a match does not migrate, its players see the game end)',
  `  (open, close and move edit ff-lobbies.json; ${APPLIED}. A pinned lobby is placed on its pin; its pin not placeable, it waits ${FF_PIN_WAIT_MS_ADAPTATION / 1_000} s, then goes to another ${room} host, and back to the pin once no human is in it. An FF lobby goes only to a host at central's release)`,
].join('\n');

export const FF_USAGE = ffUsage(FF_LOBBY_ROOM_DEFAULT_ADAPTATION);

export type FfCommand =
  | { cmd: 'list' }
  | { cmd: 'open'; name: string; host?: string; maps?: string[] }
  | { cmd: 'close'; name: string; now?: true }
  | { cmd: 'move'; name: string; host: string; now?: true };

/** A name the configuration may hold, or why not. */
function nameError(name: string): string | null {
  if (name.trim() !== name || name === '') return 'an FF lobby\'s name has no leading or trailing space and is not empty';
  if (!/^[\x20-\x7e]+$/.test(name)) return 'an FF lobby\'s name is printable ASCII';
  if (name.includes('$~')) return 'an FF lobby\'s name holds no "$~" (the room\'s separator)';
  if (name.length > FF_LOBBY_NAME_MAX_ADAPTATION) return `an FF lobby's name is at most ${FF_LOBBY_NAME_MAX_ADAPTATION} characters`;
  return null;
}

/** A pin the configuration may hold (a host's NAME or hostId, as the operator named it). */
const isPin = (p: unknown): p is string => typeof p === 'string' && p.length > 0 && p.length <= 64 && /^[\x21-\x7e]+$/.test(p);

/** Reads `argv` (`['ff', <sub>, ...]`); answers the command or an error naming what is wrong (a name to the one limit, 51, whatever the room). */
export function parseFfArgs(argv: readonly string[]): FfCommand | { error: string } {
  if (argv[0] !== 'ff') return { error: 'expected the command "ff"' };
  const sub = argv[1];
  const rest = argv.slice(2);
  if (sub === 'list') return rest.length === 0 ? { cmd: 'list' } : { error: 'ff list takes no arguments' };
  if (sub !== 'open' && sub !== 'close' && sub !== 'move') {
    return { error: sub === undefined ? 'ff needs list, open, close or move' : `ff has no command ${sub.slice(0, 24)}` };
  }
  let name: string | null = null;
  let host: string | null = null;
  let now = false;
  let maps: string[] | null = null;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (a === '--maps' && sub === 'open') {                              // ROT-247: the play list
      const value = rest[i + 1];
      if (maps !== null) return { error: '--maps is given twice' };
      if (value === undefined || value.startsWith('--')) return { error: '--maps needs a value: the maps, comma-separated (MP2,MP51)' };
      const list = value.split(',').map((m) => m.toUpperCase());
      const bad = ffLobbyMapsError(list);
      if (bad) return { error: bad };
      maps = list;
      i += 1;
    } else if (a === '--host' && sub !== 'close') {
      const value = rest[i + 1];
      if (host !== null) return { error: '--host is given twice' };
      if (value === undefined || value.startsWith('--')) return { error: '--host needs a value: the host\'s name or its id' };
      if (!isPin(value)) return { error: '--host takes a host\'s name or its id' };
      host = value;
      i += 1;
    } else if (a === '--now' && sub !== 'open') {
      if (now) return { error: '--now is given twice' };
      now = true;
    } else if (a.startsWith('--')) {
      return { error: `ff ${sub} does not take ${a.slice(0, 24)}` };
    } else {
      if (name !== null) return { error: `ff ${sub} takes one name` };
      name = a;
    }
  }
  if (name === null) return { error: `ff ${sub} needs the lobby's name` };
  const bad = nameError(name);
  if (bad) return { error: bad };
  if (sub === 'open') return { cmd: 'open', name, ...(host !== null ? { host } : {}), ...(maps !== null ? { maps } : {}) };
  if (sub === 'close') return { cmd: 'close', name, ...(now ? { now: true as const } : {}) };
  if (host === null) return { error: 'ff move needs --host <NAME | hostId>' };
  return { cmd: 'move', name, host, ...(now ? { now: true as const } : {}) };
}

const unreadable = (why: string): Error => new Error(`${FILE_WORDS} ${why}`);

const isEnd = (e: unknown): e is FfLobbyEnd => {
  const o = e as Record<string, unknown> | null;
  return typeof o === 'object' && o !== null && Object.keys(o).every((k) => k === 'id' || k === 'now')
    && typeof o['id'] === 'string' && o['id'].length > 0 && o['id'].length <= 64 && typeof o['now'] === 'boolean';
};

const isEntry = (x: unknown): x is FfLobbyConfig => {
  const o = x as Record<string, unknown> | null;
  if (typeof o !== 'object' || o === null || Array.isArray(o)) return false;
  if (!Object.keys(o).every((k) => k === 'name' || k === 'pin' || k === 'closed' || k === 'end' || k === 'maps')) return false;
  return typeof o['name'] === 'string' && nameError(o['name']) === null && (o['pin'] === undefined || isPin(o['pin']))
    && (o['closed'] === undefined || o['closed'] === true) && (o['end'] === undefined || isEnd(o['end']))
    && (o['maps'] === undefined || ffLobbyMapsError(o['maps']) === null);   // ROT-247: absent in every entry written before it
};

/** An entry with only its own fields, in one order (the file's form). */
const tidy = (e: FfLobbyConfig): FfLobbyConfig => ({
  name: e.name, ...(e.pin !== undefined ? { pin: e.pin } : {}), ...(e.closed ? { closed: true as const } : {}),
  ...(e.end ? { end: { id: e.end.id, now: e.end.now } } : {}), ...(e.maps ? { maps: [...e.maps] } : {}),
});

/** The lobbies in `path`, or null when it is missing; a file that is not a list of lobbies (or repeats a name) is refused. */
export function readFfLobbiesFile(path: string): FfLobbyConfig[] | null {
  if (!existsSync(path)) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(path, 'utf8')); } catch { throw unreadable('is not JSON'); }
  if (!Array.isArray(parsed) || !parsed.every(isEntry)) throw unreadable('is not a list of FF lobbies');
  if (new Set(parsed.map((e) => e.name)).size !== parsed.length) throw unreadable('repeats a name');
  return parsed.map(tidy);
}

/** `entries` written whole to a sibling and renamed over `path` (a reader never sees half a file), owner-only. */
function writeEntries(path: string, entries: readonly FfLobbyConfig[]): void {
  mkdirSync(dirname(path), { recursive: true });
  const part = `${path}.part`;
  writeFileSync(part, `${JSON.stringify(entries.map(tidy), null, 1)}\n`, { mode: 0o600 });
  renameSync(part, path);
}

/** What tells one version of the file from another -- its size, its times and its inode (as `hostStore.ts`'s stamp). */
function stampOf(path: string): string | null {
  const s = statSync(path, { throwIfNoEntry: false });
  return s ? `${s.size}:${s.mtimeMs}:${s.ctimeMs}:${s.ino}` : null;
}

/** A running central's hold of the file: its lobbies as last read, re-read at a change, and an end it carried out cleared. */
export interface FfLobbiesFile {
  /** The configuration as last read (a missing file: the code's default; one that does not read: the last kept). */
  lobbies(): readonly FfLobbyConfig[];
  /** The file looked at now: re-read when it changed since it was last read or written here. Answers whether it changed. */
  check(): boolean;
  /** `check` every `intervalMs` (`FF_LOBBIES_FILE_POLL_MS_ADAPTATION`), at once first; the poll keeps no process alive. */
  watch(intervalMs?: number): { close(): void };
  /** The end `id` of lobby `name` carried out: cleared from the file under its lock (waiting `FF_END_LOCK_WAIT_MS_ADAPTATION` for it; tried again at the next poll). Answers whether written. */
  endDone(name: string, id: string): boolean;
}

/** `path`'s lobbies for a running central (read at once); `log` says a file that does not read, or a write that failed. */
export function ffLobbiesFile(path: string, opts: { lockWaitMs?: number; log?: (line: Record<string, unknown>) => void } = {}): FfLobbiesFile {
  const log = opts.log ?? (() => undefined);
  let seen: string | null = null;
  let list: readonly FfLobbyConfig[] = FF_LOBBIES_DEFAULT_ADAPTATION;
  const check = (): boolean => {
    const now = stampOf(path);
    if (now === seen) return false;
    seen = now;                                                          // before the read: one that does not read waits for a change
    try {
      const read = readFfLobbiesFile(path);
      list = read ?? FF_LOBBIES_DEFAULT_ADAPTATION;
      log({ level: 'info', msg: 'ff-lobbies.json read', lobbies: list.map((l) => l.name) });
    } catch (e) {
      log({ level: 'warn', msg: 'ff-lobbies.json does not read: ignored, the list kept', error: e instanceof Error ? e.message : String(e) });
    }
    return true;
  };
  check();
  return {
    lobbies: () => list,
    check,
    watch: (intervalMs = FF_LOBBIES_FILE_POLL_MS_ADAPTATION) => {
      check();
      const timer = setInterval(check, intervalMs);
      timer.unref();
      return { close: () => clearInterval(timer) };
    },
    endDone: (name, id) => {
      try {
        return withLock(path, opts.lockWaitMs ?? FF_END_LOCK_WAIT_MS_ADAPTATION, () => {
          const now = readFfLobbiesFile(path) ?? [];
          const entry = now.find((l) => l.name === name);
          if (!entry || entry.end?.id !== id) return false;              // replaced or withdrawn meanwhile: the file's word stands
          delete entry.end;
          writeEntries(path, now);
          seen = stampOf(path);                                          // under the lock: no other write since
          list = now;
          return true;
        }, undefined, FILE_WORDS);
      } catch (e) {
        log({ level: 'warn', msg: 'ff-lobbies.json: an end carried out not cleared (tried again at the next poll)', name, error: e instanceof Error ? e.message : String(e) });
        return false;
      }
    },
  };
}

/** A running central's view of its FF lobbies (`ff-lobbies.state.json`): when written, and each lobby's live row. */
export interface FfState { at: number; lobbies: readonly FfLobbyLive[] }

/** The view in `path`, or null when it is missing or does not read. */
export function readFfState(path: string): FfState | null {
  if (!existsSync(path)) return null;
  try {
    const o = JSON.parse(readFileSync(path, 'utf8')) as Partial<FfState> | null;
    return o && Number.isSafeInteger(o.at) && Array.isArray(o.lobbies) ? { at: o.at!, lobbies: o.lobbies } : null;
  } catch {
    return null;
  }
}

/**
 * Central's writer of its view (`main.ts`, after each poll): written whole (a sibling renamed over it) when the rows
 * changed or `FF_STATE_WRITE_MS_ADAPTATION` has passed since the last write. Answers whether it wrote; a failure throws.
 */
export function ffStateWriter(path: string): (rows: readonly FfLobbyLive[], now: number) => boolean {
  let last: string | null = null;
  let lastAt = -Infinity;
  return (rows, now) => {
    const json = JSON.stringify(rows);
    if (json === last && now - lastAt < FF_STATE_WRITE_MS_ADAPTATION) return false;
    mkdirSync(dirname(path), { recursive: true });
    const part = `${path}.part`;
    writeFileSync(part, `${JSON.stringify({ at: now, lobbies: rows } satisfies FfState, null, 1)}\n`, { mode: 0o600 });
    renameSync(part, path);
    last = json;
    lastAt = now;
    return true;
  };
}

/** What the CLI needs beside the file: the time, the hosts' list (`--host` resolved as `host` resolves its targets), the lock's wait. */
export interface FfCliContext {
  now: number;
  resolveHost: (target: string) => { name: string; hostId: string; revoked: boolean } | null;
  lockWaitMs?: number;
  /** A new end's id (`randomUUID` unless a test gives one). */
  newId?: () => string;
  /** WM-3: the FF lobby's room, named in the usage's words (`ffMain`: `CENTRAL_FF_LOBBY_ROOM`). Absent: US CENTRAL. */
  room?: BriefingRoomName;
}

const iso = (t: number): string => new Date(t).toISOString();

/** `ff list`'s lines: the file's lobbies, with the running central's view where it has one. */
function listLines(entries: readonly FfLobbyConfig[], state: FfState | null, now: number): string[] {
  if (entries.length === 0) return ['no FF lobby (ff-lobbies.json names none: the code\'s default, FF.R12)'];
  const lines: string[] = [];
  if (state === null) {
    lines.push('central\'s view: not written (no running central with the split has written ff-lobbies.state.json): where each runs is not known here');
  } else {
    const age = Math.max(0, Math.round((now - state.at) / 1_000));
    const stale = now - state.at > 2 * FF_STATE_WRITE_MS_ADAPTATION ? ' -- older than central writes it: central may not be running' : '';
    lines.push(`central's view at ${iso(state.at)} (${age} s ago)${stale}`);
  }
  for (const e of entries) {
    const end = e.end ? `\tending ${e.end.now ? 'at once' : 'when the lobby is human-free'} (not yet carried out)` : '';
    const row = state?.lobbies.find((l) => l.name === e.name);
    let live = '';
    if (state !== null) {
      live = !row || row.game === null ? '\tnot running'
        : `\tgame ${row.game} on ${row.host ?? 'a host'}${row.hostId ? ` (${row.hostId})` : ' (placing)'}\thumans ${row.humans ?? '?'}\tCPUs ${row.cpus ?? '?'}\t${row.inMatch === null ? 'match unknown' : row.inMatch ? 'in a match' : 'in its lobby'}`;
    }
    lines.push(`${e.name}\t${e.closed ? 'closed' : 'open'}\tpin ${e.pin ?? 'none'}\tmaps ${ffLobbyMaps(e).join(',')}${end}${live}`);
  }
  return lines;
}

/** Parses and runs `argv` over the file `file` (and, for `list`, central's view `stateFile`): the lines to print and the exit code. */
export function ffCli(file: string, stateFile: string, argv: readonly string[], ctx: FfCliContext): { code: 0 | 1; lines: string[] } {
  const room = ctx.room ?? FF_LOBBY_ROOM_DEFAULT_ADAPTATION;      // WM-3: the usage's words only
  const cmd = parseFfArgs(argv);
  if ('error' in cmd) return { code: 1, lines: [cmd.error, ffUsage(room)] };
  try {
    if (cmd.cmd === 'list') return { code: 0, lines: listLines(readFfLobbiesFile(file) ?? FF_LOBBIES_DEFAULT_ADAPTATION, readFfState(stateFile), ctx.now) };
    if (cmd.cmd !== 'close' && cmd.host !== undefined) {         // the pin resolved as `host` resolves its targets
      const h = ctx.resolveHost(cmd.host);
      if (!h) return { code: 1, lines: [`refused: no host ${cmd.host} in hosts.json (host list names them)`] };
      if (h.revoked) return { code: 1, lines: [`refused: ${h.name} is revoked`] };
    }
    const newId = ctx.newId ?? randomUUID;
    return withLock(file, ctx.lockWaitMs ?? 0, () => {
      const entries = readFfLobbiesFile(file) ?? [];
      const entry = entries.find((l) => l.name === cmd.name);
      switch (cmd.cmd) {
        case 'open': {
          if (entry && !entry.closed) return { code: 1 as const, lines: [`refused: ${cmd.name} is open already (ff move changes its host)`] };
          if (entry) {
            delete entry.closed;
            delete entry.end;                                            // a close not yet carried out is called off
            if (cmd.host !== undefined) entry.pin = cmd.host;
            if (cmd.maps !== undefined) entry.maps = cmd.maps;           // ROT-247: a new play list; none given, the last kept
          } else {
            entries.push({ name: cmd.name, ...(cmd.host !== undefined ? { pin: cmd.host } : {}), ...(cmd.maps !== undefined ? { maps: cmd.maps } : {}) });
          }
          writeEntries(file, entries);
          const pin = entry?.pin ?? cmd.host;
          const maps = ffLobbyMaps(entry ?? { name: cmd.name, ...(cmd.maps !== undefined ? { maps: cmd.maps } : {}) }).join(',');
          return { code: 0 as const, lines: [`${entry ? 're-opened' : 'opened'} ${cmd.name}${pin ? `, pinned to ${pin}` : ''}, maps ${maps}: ${APPLIED} -- seeded then`] };
        }
        case 'close': {
          if (!entry) return { code: 1 as const, lines: [`refused: no FF lobby ${cmd.name} (ff list names them)`] };
          if (entry.closed && !cmd.now) return { code: 1 as const, lines: [`refused: ${cmd.name} is closed already (--now ends its game at once)`] };
          entry.closed = true;
          entry.end = { id: newId(), now: cmd.now === true };
          writeEntries(file, entries);
          return { code: 0 as const, lines: [`closed ${cmd.name}: its game ended ${cmd.now ? 'at once' : 'once the lobby is human-free (no match plays, no human is seated)'}, not seeded again until ff open (${APPLIED})`] };
        }
        case 'move': {
          if (!entry) return { code: 1 as const, lines: [`refused: no FF lobby ${cmd.name} (ff list names them)`] };
          if (entry.closed) return { code: 1 as const, lines: [`refused: ${cmd.name} is closed: ff open ${cmd.name} --host ${cmd.host} re-opens it there`] };
          entry.pin = cmd.host;
          entry.end = { id: newId(), now: cmd.now === true };
          writeEntries(file, entries);
          return { code: 0 as const, lines: [`moved ${cmd.name} to ${cmd.host}: its game ended ${cmd.now ? 'at once' : 'once the lobby is human-free (no match plays, no human is seated)'}, then seeded again (${APPLIED})`] };
        }
      }
    }, undefined, FILE_WORDS);
  } catch (e) {
    if (e instanceof DirectoryRefusal || (e instanceof Error && e.message.startsWith(FILE_WORDS))) return { code: 1, lines: [`refused: ${e.message}`] };
    throw e;
  }
}
