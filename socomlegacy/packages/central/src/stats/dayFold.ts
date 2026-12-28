/**
 * MS-2 (the match stats plan, 2026-11-07; sprint 43's SL-03, W43.R2, W43.R6; product track, OT.R53): the day fold -- the
 * UTC day's top accounts by kills over the counted games, for `GET /api/stats/today` and the Discord channels. **No
 * original**: the console has no "today" board; the whole of this file is a server's reading of its own ledger, an
 * adaptation (`DAY_FOLD_UTC_ADAPTATION`, `STATS_API_CACHE_ADAPTATION`), and it changes nothing the game does. It writes
 * nothing.
 *
 * - **What counts** (W43.R2; sprint 43 decision 4: respawn off, four or more at the start, the password rule as ruled):
 *   a counted match is a kind `match` `AuditEntry` of `results.audit` (`stats/results.ts`, the worker's fold). The rules
 *   are not derived again here: a result the limits excluded (`excludedBy`: respawn, players, password) writes an
 *   `ExcludedLine` with no top-level `account` or `mark`, and a kind `round` entry is a rating, not a match -- both are
 *   passed by, as every reader of the ledger passes them by. The kills an entry adds are `counters.kills.added` (the
 *   record's change, the match block's kills as `applyMatch` summed them).
 * - **Read as `readLedger` reads it** (`stats/void.ts`, W43.R2): each entry once by `account:mark.seq` (a duplicated line
 *   counts once); each account's history a chain, and a kind `restore` line (`RestoreLine`) followed -- it sets each
 *   account's last entry to the one at its restored mark, so the abandoned history's matches leave the fold; the store's
 *   owed markers (`pending`) read after the ledger's lines unless the ledger holds them; a `void` line's match (by room,
 *   serial and start) out of every day. The step over a line is `readLedger`'s, kept in memory, so the fold equals
 *   `readLedger`'s entries (the test holds both over the same lines).
 * - **The day** (`DAY_FOLD_UTC_ADAPTATION`): the UTC calendar day of the entry's `at` -- central's apply time
 *   (`results.ts`, the `at` of the worker's change), not the host's clock: a match played at 23:58 UTC and applied at
 *   00:01 counts on the next day, and a journal replayed at open counts on the day it applied.
 * - **Built once, advanced** (W43.R6): the open reads the whole ledger once (no row index on `at`: a linear scan); after
 *   it, `advance()` reads only the rows whose id is above the last one read -- appended `match` lines through the same
 *   dedupe, a `void` line taken out at once, and a `restore` line (rare: a void's partial restore) re-deriving the folded
 *   set from the chains, as `readLedger` would read the whole ledger again. While the store owes restore markers the
 *   advance reads the whole ledger again, so the owed markers stay after every line, as `readLedger` reads them. No
 *   request scans the store: the mount (SL-05) calls `advance()` when the store's revision moves and caches the answer
 *   for `STATS_API_CACHE_ADAPTATION`. Only today and yesterday's folded matches are kept (`DAY_FOLD_DAYS_KEPT_ADAPTATION`,
 *   by the fold's clock); the chains stay whole for the restore rule.
 * - **A week's window** (LCM-11a; LCM.R12, the leaderboard's "This week" and "Today", folded "as the today channel's
 *   DayFold does"): `daysKept` widens the days kept (`DAY_FOLD_WEEK_DAYS_KEPT_ADAPTATION`), and `window(fromMs)` answers
 *   every folded entry from a mark -- rated rounds too, kept apart so `top`, `since`, `days` and `keys` read the
 *   counted matches alone, as before -- each with the counters the boards read (`FoldedEntry`). The today route reads
 *   only today, so one fold built with the week's days serves both (`main.ts`).
 */
import { isRestoreLine, type RestoreLine } from '../serviceStore';
import { matchHitPercent } from '../../../match/src/stats/accountStats';

/**
 * STATS_API_CACHE_ADAPTATION (W43.R6; sprint 43 section 4): how long the live stats routes' answers are cached, ms -- 10 s.
 * An adaptation with no original (the console had no public API); it bounds how often the day fold is asked to advance.
 */
export const STATS_API_CACHE_ADAPTATION = 10_000;

/**
 * DAY_FOLD_UTC_ADAPTATION (W43.R2; sprint 43 decision 4): "today" is the UTC calendar day of the ledger entry's `at`,
 * central's apply time. An adaptation with no original (the console has no daily board).
 */
export const DAY_FOLD_UTC_ADAPTATION = "the UTC day of the ledger entry's at (central's apply time), not the host's clock" as const;

/**
 * DAY_FOLD_DAYS_KEPT_ADAPTATION (the MS-2 review, F1): how many UTC days of folded matches the fold keeps -- today and
 * yesterday, by the fold's clock (`now`). The routes ask for today only; yesterday is kept so a day's close (a message
 * rendered just after midnight UTC) still reads the day that ended. Older days are dropped at every advance; the
 * per-account chains stay whole, since a restore may name an older entry. An adaptation with no original.
 */
export const DAY_FOLD_DAYS_KEPT_ADAPTATION = 2;

/**
 * DAY_FOLD_WEEK_DAYS_KEPT_ADAPTATION (LCM-11a; LCM.R12's "This week"): the days a fold built with `daysKept` for the
 * leaderboard's period boards keeps -- seven UTC days, today and the six before (`BOARD_WEEK_ADAPTATION`, `boards.ts`).
 * The today route reads only today of such a fold, so it may share it. An adaptation with no original.
 */
export const DAY_FOLD_WEEK_DAYS_KEPT_ADAPTATION = 7;

const DAY_MS = 86_400_000;

/** One row of `results.audit` as the store holds it (`ServiceStore.resultsRows`): its id, ascending, and its line. */
export interface LedgerRow { id: number; line: string }

export interface DayFoldOptions {
  /** The ledger's rows whose id is above `afterId`, in id order (`results.audit`'s; 0 at open). */
  rows: (afterId: number) => Iterable<LedgerRow>;
  /** The store's owed restore markers (`ServiceStore.pendingRestores`), read after the ledger's lines, as `readLedger`'s `pending`. */
  pending?: () => readonly RestoreLine[];
  /** The fold's clock, ms (absent: `Date.now`): which days are kept (`DAY_FOLD_DAYS_KEPT_ADAPTATION`). */
  now?: () => number;
  /** LCM-11a: the UTC days kept (absent: `DAY_FOLD_DAYS_KEPT_ADAPTATION`; the leaderboard's `DAY_FOLD_WEEK_DAYS_KEPT_ADAPTATION`). */
  daysKept?: number;
}

/** One account's line of a day's board. */
export interface DayTop { account: number; kills: number; matches: number }

/** One folded counted match of one account: its counter, its match, its kills, when central applied it. */
export interface DayEntry { account: number; seq: number; match: { room: number; serial: number; startedAt: number }; kills: number; at: number }

/**
 * LCM-11a: one folded entry of either kind with the counters the leaderboard's period boards read -- a `match` entry's
 * record changes (`counters.<k>.added`, `results.ts`' `SUMS`) and its own hit percentage (`matchHitPercent` of the
 * seat's block hits and shots, the figure `applyMatch` folds into the running mean; null on a round or a line without
 * them); a `round` entry's rating move (`rating.after - rating.before` when its result is above 0 -- the only rating the
 * record takes, `results.ts`' `ratedAbove0` -- else 0).
 */
export interface FoldedEntry extends DayEntry {
  kind: 'round' | 'match';
  deaths: number; headShots: number; bombsPlanted: number; bombsDefused: number; hostagesRescued: number; vipsRescued: number; secondsPlayed: number;
  hitPercent: number | null;
  rating: number;
}

/** The `counters` keys a `FoldedEntry` carries besides `kills`. */
const FOLDED_SUMS = ['deaths', 'headShots', 'bombsPlanted', 'bombsDefused', 'hostagesRescued', 'vipsRescued', 'secondsPlayed'] as const;

/** An entry as the chain keeps it: what the fold needs of a `round` or `match` line. */
type Kept = FoldedEntry;
type Link = { e: Kept; prev: Link | null };

/** `YYYY-MM-DD`, the UTC day of `ms` (`DAY_FOLD_UTC_ADAPTATION`). */
export function utcDayOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** The first ms of the UTC day of `ms` (the API's `since`). */
export function utcDayStart(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

const matchKey = (m: { room: number; serial: number; startedAt: number }): string => `${m.room}:${m.serial}:${m.startedAt}`;
const entryKey = (e: { account: number; seq: number }): string => `${e.account}:${e.seq}`;

export class DayFold {
  private seen = new Map<string, Link>();
  private last = new Map<number, Link | null>();
  private restores = new Set<string>();
  private voided = new Set<string>();
  /** The folded `match` entries, by UTC day, then by `account:seq`. */
  private dayMap = new Map<string, Map<string, Kept>>();
  /** LCM-11a: the folded `round` entries, kept as the `match` ones are but apart, so the today route's reads never see them. */
  private roundMap = new Map<string, Map<string, Kept>>();
  private lastId = 0;
  private pendingRead = false;
  /** The oldest UTC day kept (`YYYY-MM-DD`), set at each open and advance. */
  private oldestKept = '';

  constructor(private readonly o: DayFoldOptions) {
    this.open();
  }

  /** Reads the rows appended since the last read (W43.R6); answers how many rows it read. */
  advance(): number {
    if (this.pendingRead) {
      if ((this.o.pending?.() ?? []).length > 0) {
        const before = this.lastId;
        this.open();
        return Math.max(0, this.lastId - before);
      }
      this.pendingRead = false;                                  // settled: the markers are ledger lines now, read in place
    }
    this.prune();
    let n = 0;
    let restored = false;
    for (const r of this.o.rows(this.lastId)) {
      if (r.id <= this.lastId) continue;
      this.lastId = r.id;
      n++;
      if (this.step(r.line) === 'restore') restored = true;
    }
    if (restored) this.refold();
    return n;
  }

  /** The UTC day of `nowMs`: its top `n` accounts by kills, descending, a tie by the account id ascending; none that `skip` names (asked down the list, only as far as it is read). */
  top(n: number, nowMs: number, skip: (account: number) => boolean = () => false): DayTop[] {
    const by = new Map<number, DayTop>();
    for (const e of this.dayMap.get(utcDayOf(nowMs))?.values() ?? []) {
      if (this.voided.has(matchKey(e.match))) continue;
      const t = by.get(e.account) ?? { account: e.account, kills: 0, matches: 0 };
      t.kills += e.kills;
      t.matches += 1;
      by.set(e.account, t);
    }
    const out: DayTop[] = [];
    for (const t of [...by.values()].sort((a, b) => b.kills - a.kills || a.account - b.account)) {
      if (out.length >= n) break;
      if (!skip(t.account)) out.push(t);
    }
    return out;
  }

  /** The folded counted matches applied at or after `atMs` (central's `at`), in the ledger's order (counter, then account). */
  since(atMs: number): DayEntry[] {
    const out: DayEntry[] = [];
    for (const day of this.dayMap.values()) {
      for (const e of day.values()) {
        if (e.at < atMs || this.voided.has(matchKey(e.match))) continue;
        out.push({ account: e.account, seq: e.seq, match: e.match, kills: e.kills, at: e.at });
      }
    }
    return out.sort((a, b) => a.seq - b.seq || a.account - b.account);
  }

  /**
   * LCM-11a: every folded entry, `round` and `match`, applied at or after `fromMs` (central's `at`) in the kept days, its
   * match not voided, in the ledger's order (counter, then account) -- the leaderboard's week and day.
   */
  window(fromMs: number): FoldedEntry[] {
    const out: FoldedEntry[] = [];
    for (const map of [this.dayMap, this.roundMap]) {
      for (const day of map.values()) {
        for (const e of day.values()) if (e.at >= fromMs && !this.voided.has(matchKey(e.match))) out.push({ ...e });
      }
    }
    return out.sort((a, b) => a.seq - b.seq || a.account - b.account || (a.kind === b.kind ? 0 : a.kind === 'round' ? -1 : 1));
  }

  /**
   * V21-W (`TODAY_DAY_ROUTE_ADAPTATION`, `statsApiHttp.ts`): whether `day` (`YYYY-MM-DD`, a real calendar day) is one the
   * fold keeps -- from its oldest kept day through today, by the fold's clock (`DAY_FOLD_DAYS_KEPT_ADAPTATION`, or
   * `daysKept`). A day in range with no counted match is kept: its board is empty, not unknown.
   */
  keeps(day: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
    const at = Date.parse(`${day}T00:00:00Z`);
    if (!Number.isFinite(at) || utcDayOf(at) !== day) return false;   // 2026-02-30 and the like
    const now = (this.o.now ?? Date.now)();
    const oldest = utcDayOf(utcDayStart(now) - ((this.o.daysKept ?? DAY_FOLD_DAYS_KEPT_ADAPTATION) - 1) * DAY_MS);
    return day >= oldest && day <= utcDayOf(now);
  }

  /** The UTC days the fold keeps, ascending (`DAY_FOLD_DAYS_KEPT_ADAPTATION`). */
  days(): string[] {
    return [...this.dayMap.keys()].sort();
  }

  /** Every folded counted match's `account:seq` in the kept days, sorted: the set `readLedger`'s unvoided `match` entries name there. */
  keys(): string[] {
    return this.since(-Infinity).map(entryKey).sort();
  }

  /** The open-time scan: the whole ledger, then the owed markers (W43.R6). */
  private open(): void {
    this.seen = new Map();
    this.last = new Map();
    this.restores = new Set();
    this.voided = new Set();
    this.lastId = 0;
    for (const r of this.o.rows(0)) {
      if (r.id <= this.lastId) continue;
      this.lastId = r.id;
      this.step(r.line);
    }
    const pending = this.o.pending?.() ?? [];
    for (const r of pending) if (!this.restores.has(r.instance)) this.restore(r);
    this.pendingRead = pending.length > 0;
    this.prune();
    this.refold();
  }

  /** `readLedger`'s step over one line (`stats/void.ts`); a new `match` entry folded into its day at once. */
  private step(line: string): 'restore' | 'void' | 'entry' | 'passed' {
    if (line.trim() === '') return 'passed';
    let x: Record<string, unknown>;
    try { x = JSON.parse(line) as Record<string, unknown>; } catch { return 'passed'; }
    if (x.kind === 'void' && typeof x.match === 'object' && x.match !== null) {
      this.voided.add(matchKey(x.match as Kept['match']));
      return 'void';
    }
    if (x.kind === 'restore') {
      if (!isRestoreLine(x)) return 'passed';
      this.restore(x);
      return 'restore';
    }
    const mark = x.mark as { seq?: unknown; match?: Kept['match'] } | null | undefined;
    if (typeof x.account !== 'number' || typeof mark !== 'object' || mark === null || (x.kind !== 'round' && x.kind !== 'match')) return 'passed';
    const seq = mark.seq as number;
    const k = `${x.account}:${seq}`;
    if (this.seen.has(k)) return 'passed';
    const counters = (x.counters ?? {}) as Record<string, { added?: unknown } | undefined>;
    const added = (key: string): number => { const v = counters[key]?.added; return typeof v === 'number' ? v : 0; };
    const block = ((x.input as { seat?: { block?: { hits?: unknown; shots?: unknown } } } | undefined)?.seat?.block) ?? {};
    const rating = x.rating as { before?: unknown; after?: unknown; result?: unknown } | undefined;
    const e: Kept = {
      account: x.account, seq, kind: x.kind, match: mark.match ?? { room: 0, serial: 0, startedAt: 0 },
      kills: added('kills'), at: typeof x.at === 'number' ? x.at : 0,
      deaths: 0, headShots: 0, bombsPlanted: 0, bombsDefused: 0, hostagesRescued: 0, vipsRescued: 0, secondsPlayed: 0,
      hitPercent: x.kind === 'match' && typeof block.hits === 'number' && typeof block.shots === 'number' ? matchHitPercent(block.hits, block.shots) : null,
      rating: x.kind === 'round' && typeof rating?.result === 'number' && rating.result > 0 && typeof rating.after === 'number' && typeof rating.before === 'number'
        ? rating.after - rating.before : 0,
    };
    for (const key of FOLDED_SUMS) e[key] = added(key);
    const link: Link = { e, prev: this.last.get(e.account) ?? null };
    this.seen.set(k, link);
    this.last.set(e.account, link);
    this.fold(e);                                                // the account's new head: in `readLedger`'s entries
    return 'entry';
  }

  /** `readLedger`'s restore: each account's last set to its restored mark's entry (or cut back to it); unnamed, none. */
  private restore(r: RestoreLine): void {
    this.restores.add(r.instance);
    const marks = new Map(r.marks.map((m) => [m.account, m.seq]));
    for (const id of new Set([...this.last.keys(), ...marks.keys()])) {
      const seq = marks.get(id);
      if (seq === undefined) { this.last.set(id, null); continue; }
      let at = this.seen.get(`${id}:${seq}`) ?? null;
      if (at === null) {
        at = this.last.get(id) ?? null;
        while (at !== null && at.e.seq > seq) at = at.prev;
      }
      this.last.set(id, at);
    }
  }

  /** The folded set again from the chains' heads: `readLedger`'s entries, its `match` ones by day. */
  private refold(): void {
    this.dayMap = new Map();
    this.roundMap = new Map();
    for (const head of this.last.values()) for (let at = head; at !== null; at = at.prev) this.fold(at.e);
  }

  /** The days older than `DAY_FOLD_DAYS_KEPT_ADAPTATION` by the fold's clock, dropped. */
  private prune(): void {
    const now = (this.o.now ?? Date.now)();
    this.oldestKept = utcDayOf(utcDayStart(now) - ((this.o.daysKept ?? DAY_FOLD_DAYS_KEPT_ADAPTATION) - 1) * DAY_MS);
    for (const map of [this.dayMap, this.roundMap]) for (const day of [...map.keys()]) if (day < this.oldestKept) map.delete(day);
  }

  private fold(e: Kept): void {
    const day = utcDayOf(e.at);
    if (day < this.oldestKept) return;
    const map = e.kind === 'match' ? this.dayMap : this.roundMap;   // LCM-11a: a round apart, for `window` alone
    let d = map.get(day);
    if (!d) map.set(day, (d = new Map()));
    d.set(entryKey(e), e);
  }
}
