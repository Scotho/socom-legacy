import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NodeKey } from '../keys';
import type { ResultEntry } from '../link';
import { HOST_DATA_DIR_LOCK_FILE, latestAsideLines, lockDataDir, Outbox, readAsideLines, removeAsideLines, type AsideLine } from '../outbox';

/**
 * SA-8c RESULT-RESEND (the server split, `docs/plans/2026-10-17-server-split.md`; the seat's calls of 2026-10-19): the
 * host operator's command over the results kept aside (`results.outbox.aside`, `outbox.ts`), which nothing resends by
 * itself, so a bug at central cannot loop a result -- `node --import tsx packages/host/src/main.ts results <sub>`:
 *
 *   results list               each aside line, numbered in the file's order, one JSON line each: its state, and for an
 *                              entry its game, match and key and why it was set aside (`reason`, `why`, `at`)
 *   results resend [--force] <n>...
 *                              the chosen entries moved back into the outbox (`results.outbox`) marked `resend: true`,
 *                              in the file's order, and taken out of the aside file; the next start sends them and
 *                              central judges each again (`hostResults.ts`): counted, seen, or refused (set aside again)
 *
 * The states: `resendable` -- an entry this host's node key signed; `unreadable` -- a line that does not read; `another
 * key` -- an entry of another node key (a new key is a new host: never sent); `names a guest` -- an entry seating a guest
 * (OT.R55, FG-28: central keeps it refused; the supervisor keeps none, so none is expected). Only `resendable` entries
 * are resent; a number that is not one refuses the whole command, nothing moved.
 *
 * The environment: `HOST_DATA_DIR` (the supervisor's data directory) and `NODE_KEY_FILE` (the node key: which entries are
 * this host's). `resend` takes the data directory's lock (`lockDataDir`): with a supervisor running it refuses (exit 1),
 * so the outbox has one writer. The release review's M3: `lockDataDir` judges a holder by its pid, which means nothing
 * across containers (a supervisor in another container reads as dead here, or as our own pid), so `resend` refuses
 * whenever the lock file is there at all; `--force` -- the operator has checked no supervisor runs on the directory --
 * leaves the judging to `lockDataDir` (a stale lock taken over; a live holder here still refuses). Exit 0 done; 1
 * refused (said on stderr); 2 a usage error or a missing setting.
 *
 * **Product track, an adaptation** (OT.R27): what central counts is central's to judge; this only sends again.
 */

export interface ResultsCliIo { out: (line: string) => void; err: (line: string) => void }
const CONSOLE: ResultsCliIo = { out: (l) => console.log(l), err: (l) => console.error(l) };

const USAGE = 'usage: results list | results resend [--force] <n> [<n>...]   (HOST_DATA_DIR and NODE_KEY_FILE set; the supervisor stopped for resend)';

export type AsideState = 'resendable' | 'unreadable' | 'another key' | 'names a guest';

/** Whether a signed report seats a guest (a negative account id, as central's `guestId.ts`; the supervisor's own check). */
function namesGuest(raw: string): boolean {
  try {
    const seats = (JSON.parse(raw) as { result?: { seats?: unknown } } | null)?.result?.seats;
    return Array.isArray(seats) && seats.some((s) => Number.isInteger((s as { account?: unknown } | null)?.account) && (s as { account: number }).account < 0);
  } catch {
    return false;
  }
}

/** An aside line's state for this host (`hostId`, its node key's id). */
export function asideState(l: AsideLine, hostId: string): AsideState {
  if (!l.entry) return 'unreadable';
  if (l.entry.hostId !== hostId) return 'another key';
  if (namesGuest(l.entry.raw)) return 'names a guest';
  return 'resendable';
}

/** Runs `argv` (`['list']` or `['resend', <n>...]`) over `env`'s data directory; answers the exit code. */
export function resultsMain(argv: readonly string[], env: { HOST_DATA_DIR?: string | undefined; NODE_KEY_FILE?: string | undefined }, io: ResultsCliIo = CONSOLE): number {
  const sub = argv[0];
  if (sub !== 'list' && sub !== 'resend') { io.err(USAGE); return 2; }
  const dir = env.HOST_DATA_DIR;
  if (!dir) { io.err(`results: HOST_DATA_DIR is not set (the supervisor's data directory) -- ${USAGE}`); return 2; }
  const keyFile = env.NODE_KEY_FILE;
  if (!keyFile) { io.err(`results: NODE_KEY_FILE is not set (the node key: which entries are this host's) -- ${USAGE}`); return 2; }
  let hostId: string;
  try { hostId = NodeKey.import(readFileSync(keyFile, 'utf8').trim()).hostId; } catch { io.err('results: NODE_KEY_FILE holds no node key that reads'); return 2; }

  if (sub === 'list') {
    if (argv.length !== 1) { io.err(USAGE); return 2; }
    // SA-8e: one line a key, its last (a key set aside twice is listed once)
    for (const { line: l } of latestAsideLines(readAsideLines(dir))) {
      const state = asideState(l, hostId);
      io.out(JSON.stringify({
        n: l.n, state,
        ...(l.entry ? { game: l.entry.game, match: l.entry.match, key: l.entry.key } : {}),
        ...(l.entry ? { reason: l.aside.reason, why: l.aside.why, at: l.aside.at } : {}),
      }));
    }
    return 0;
  }

  const ns: number[] = [];
  let force = false;
  for (const a of argv.slice(1)) {
    if (a === '--force') { force = true; continue; }
    if (!/^[1-9][0-9]{0,8}$/.test(a)) { io.err(`results resend: ${a.slice(0, 24)} is not a line's number -- ${USAGE}`); return 2; }
    if (!ns.includes(Number(a))) ns.push(Number(a));
  }
  if (ns.length === 0) { io.err(USAGE); return 2; }
  // the release review's M3: a lock file at all refuses without --force -- its pid cannot tell a supervisor in another
  // container from a dead one
  const lockFile = join(dir, HOST_DATA_DIR_LOCK_FILE);
  if (!force && existsSync(lockFile)) {
    io.err(`results resend: the data directory's lock ${lockFile} is there -- a supervisor (in this container or another) may hold it, `
      + 'which this command cannot tell; stop the supervisor, then run again with --force');
    return 1;
  }
  let lock: { release(): void };
  try { lock = lockDataDir(dir); } catch (e) { io.err(`results resend: ${(e as Error).message} -- stop the supervisor first`); return 1; }
  try {
    // the outbox opened first: its open may set lines aside, appended after the ones listed (the numbers stand)
    const outbox = Outbox.open({ dir, hostId, log: (l) => io.err(JSON.stringify(l)) });
    // SA-8e: a key's lines taken together -- its last line resent once, every line of it removed (a number of an earlier
    // duplicate names the same key)
    const groups = latestAsideLines(readAsideLines(dir));
    const chosen: { line: AsideLine; entry: ResultEntry; dups: number[] }[] = [];
    for (const n of ns) {
      const group = groups.find((g) => g.line.n === n || g.dups.includes(n));
      if (!group) { io.err(`results resend: no line ${n} in the aside file (results list)`); return 1; }
      const line = group.line;
      const state = asideState(line, hostId);
      if (state !== 'resendable') { io.err(`results resend: line ${n} is ${state}, never resent`); return 1; }
      if (!chosen.some((c) => c.line.n === line.n)) chosen.push({ line, entry: line.entry!, dups: group.dups });
    }
    chosen.sort((a, b) => a.line.n - b.line.n);                   // the file's order: a match's rounds as they came
    const added: number[] = [];
    for (const c of chosen) {
      if (!outbox.add({ ...c.entry, resend: true })) {
        // the review's F5: say plainly what is where -- the ones added sit in the outbox and still in the aside file
        io.err(`results resend: line ${c.line.n} not written to the outbox (full or unwritable); the aside file not rewritten`
          + (added.length > 0
            ? ` -- already added, marked resend: line ${added.join(', line ')} (the next start sends them; they stay listed aside too, and a second resend of them is kept once)`
            : ' -- nothing added'));
        return 1;
      }
      added.push(c.line.n);
    }
    removeAsideLines(dir, new Set(chosen.flatMap((c) => [c.line.n, ...c.dups])));
    for (const c of chosen) io.out(JSON.stringify({ n: c.line.n, moved: 'to the outbox, marked resend', game: c.entry.game, match: c.entry.match, key: c.entry.key }));
    io.err(`results resend: ${chosen.length} moved -- start the supervisor: it sends them marked resend, and central judges each again (counted, seen, or refused and set aside again)`);
    return 0;
  } finally {
    lock.release();
  }
}
