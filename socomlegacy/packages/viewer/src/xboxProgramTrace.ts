import { mapDisplayName } from '@s2u/archive/mapNames';

/**
 * Browser adaptation (FRAMES, the ten-minute console test; product track, an instrument with no original): under
 * `?xboxdiag=1` only (`./xboxDiagnostics`), what a match was doing when its page froze or died. The console's browser can
 * end a page outright, and then nothing of it is sent. So each drawing program and picture upload is written to this
 * browser's own storage BEFORE it starts; the next page shows the last run large enough to photograph. Nothing is sent
 * anywhere; no name, account or address is in it. The standard engine only: the lightweight one builds its programs past
 * the link log and doesn't say when a match ends, so the console test runs with `&lightweightmatch=0`.
 */
export const XBOX_PROGRAMS_CURRENT_KEY = 's2u.xboxDiagnostics.programs.v1';
export const XBOX_PROGRAMS_HISTORY_KEY = 's2u.xboxDiagnostics.programs.previous.v1';
/** A gap between two frames at least this long is a freeze, ms. An adaptation. */
export const XBOX_FREEZE_MS_ADAPTATION = 250;
/** The last programs and pictures kept, the longest freezes kept, and the runs shown. Adaptations. */
export const XBOX_PROGRAMS_LAST_ADAPTATION = 12;
export const XBOX_FREEZES_ADAPTATION = 6;
export const XBOX_RUNS_ADAPTATION = 3;
/** How often a running match says it is alive, ms: how closely the moment of a silent end is known. An adaptation. */
export const XBOX_ALIVE_MS_ADAPTATION = 1000;
/** The browser's long tasks kept for a freeze not yet seen: a task can be told before the frame that ends it. An adaptation. */
export const XBOX_TASKS_ADAPTATION = 24;
const NAME_CHARS = 72;

export interface ProgramStart { kind: 'link' | 'texture'; name: string; material: string; /** s into the match. */ at: number; /** null: the call has not returned. */ ms: number | null; /** The call returned, but the driver still builds it. */ waiting?: true }
/** One freeze, ms: the programs built and pictures uploaded in it, the page's other work, and time the page can't see. */
export interface Freeze { at: number; ms: number; programs: number; programMs: number; pictureMs: number; otherMs: number; unseenMs: number }
export interface ProgramRun {
  v: 1; startedAt: string; map: string | null;
  /** How the match ended, or null: the page stopped without a goodbye. */
  end: string | null;
  /** The last moment the page was seen alive, s into the match. */
  alive: number;
  /** The page was in the background when last seen: the console may end such a page at any time. */
  hidden: boolean;
  programs: number; pictures: number;
  /** Programs handed to the driver and not yet done. */
  waiting: number;
  last: ProgramStart[]; freezes: Freeze[];
}

const s1 = (ms: number): number => Math.round(ms / 100) / 10;
/** The part of a task from `start`, `duration` long, inside [from, to], ms. */
const sharedMs = (from: number, to: number, start: number, duration: number): number => Math.max(0, Math.min(to, start + duration) - Math.max(from, start));

export class XboxProgramTrace {
  private map: string | null = null;
  private startedAt = '';
  private origin: number | null = null;
  private end_: string | null = null;
  private alive = 0;
  private programs = 0;
  private pictures = 0;
  private waiting = 0;
  private hidden_ = false;
  /** The match's number on this page: a program done after its match ended counts for none. */
  private run = 0;
  private tasks: { start: number; duration: number }[] = [];
  private last: ProgramStart[] = [];
  private freezes: Freeze[] = [];
  private open: ProgramStart | null = null;
  private lastFrame: number | null = null;
  private savedAt = -Infinity;
  /** Since the last frame: the programs built, their time, the uploads' time. */
  private since = { programs: 0, programMs: 0, pictureMs: 0 };
  /** The newest freezes' own spans, for the long tasks the browser tells afterwards. */
  private spans: { freeze: Freeze; from: number; to: number; busy: number }[] = [];
  constructor(private readonly o: { startedAt(): string; save(text: string): void }) {}

  /** A match's load began. */
  match(map: string | null, now: number): void {
    this.startedAt = this.o.startedAt();
    this.map = map?.slice(0, 32) ?? null;
    this.origin = now; this.end_ = null; this.alive = 0; this.programs = 0; this.pictures = 0;
    this.waiting = 0; this.hidden_ = false; this.run++; this.tasks = [];
    this.last = []; this.freezes = []; this.spans = []; this.open = null; this.lastFrame = null;
    this.since = { programs: 0, programMs: 0, pictureMs: 0 };
    this.save(now);
  }

  begin(kind: 'link' | 'texture', name: string, material: string, now: number): void {
    if (this.origin === null || this.end_ !== null) return;
    if (kind === 'link') this.programs++; else this.pictures++;
    this.open = { kind, name: name.slice(0, NAME_CHARS), material: material.slice(0, 24), at: s1(now - this.origin), ms: null };
    this.alive = this.open.at;
    this.last.push(this.open);
    // The oldest finished one goes first: one still being built is what a photograph is for.
    if (this.last.length > XBOX_PROGRAMS_LAST_ADAPTATION) this.last.splice(Math.max(0, this.last.findIndex((p) => p.ms !== null && !p.waiting)), 1);
    this.save(now);
  }

  /** The begun one returned after `ms`, saved at once: a page that dies next must not blame it. `later`: the driver still builds it. */
  end(ms: number, later?: Promise<unknown>): void {
    const p = this.open;
    if (!p) return;
    this.open = null;
    p.ms = Math.round(ms);
    if (p.kind === 'link') { this.since.programs++; this.since.programMs += ms; } else this.since.pictureMs += ms;
    if (later) {
      const run = this.run;
      p.waiting = true; this.waiting++;
      const done = (): void => {
        if (run !== this.run) return;
        delete p.waiting; this.waiting--;
        if (this.end_ === null) this.save(this.savedAt);
      };
      void later.then(done, done);
    }
    this.save(this.savedAt);
  }

  /** An animation frame, `now` its time. */
  frame(now: number): void {
    if (this.origin === null || this.end_ !== null) return;
    const from = this.lastFrame, ms = from === null ? 0 : now - from, since = this.since;
    this.lastFrame = now;
    this.since = { programs: 0, programMs: 0, pictureMs: 0 };
    this.alive = s1(now - this.origin);
    const back = this.hidden_;
    this.hidden_ = false;
    if (from !== null && ms >= XBOX_FREEZE_MS_ADAPTATION) {
      const freeze: Freeze = { at: this.alive, ms: Math.round(ms), programs: since.programs, programMs: Math.round(since.programMs), pictureMs: Math.round(since.pictureMs), otherMs: 0, unseenMs: 0 };
      const busy = this.tasks.reduce((sum, t) => sum + sharedMs(from, now, t.start, t.duration), 0);
      this.spans.push({ freeze, from, to: now, busy });
      if (this.spans.length > XBOX_FREEZES_ADAPTATION) this.spans.shift();
      this.split(freeze, busy);
      this.freezes = [...this.freezes, freeze].sort((a, b) => b.ms - a.ms).slice(0, XBOX_FREEZES_ADAPTATION);
      this.save(now);
    } else if (back || now - this.savedAt >= XBOX_ALIVE_MS_ADAPTATION) this.save(now);
  }

  /** A long task of the page (`PerformanceObserver`), told after it ended, before or after the frame that ends the freeze: what of it was the page's own work. */
  busy(start: number, duration: number): void {
    this.tasks.push({ start, duration });
    if (this.tasks.length > XBOX_TASKS_ADAPTATION) this.tasks.shift();
    for (const s of this.spans) {
      const shared = sharedMs(s.from, s.to, start, duration);
      if (shared <= 0) continue;
      s.busy += shared;
      this.split(s.freeze, s.busy);
    }
  }

  private split(f: Freeze, busy: number): void {
    const known = f.programMs + f.pictureMs;
    f.otherMs = Math.round(Math.min(Math.max(0, f.ms - known), Math.max(0, busy - known)));
    f.unseenMs = Math.max(0, f.ms - known - f.otherMs);
  }

  /** The page was hidden: the pause that follows is no freeze, and an end in it no crash of the match. */
  hidden(): void {
    this.lastFrame = null;
    if (this.origin === null || this.end_ !== null) return;
    this.hidden_ = true;
    this.save(this.savedAt);
  }

  /** How the match ended (the first word stands). */
  ended(how: string, now?: number): void {
    if (this.origin === null || this.end_ !== null) return;
    this.end_ = how;
    this.save(now ?? this.savedAt);
  }

  report(): ProgramRun {
    return { v: 1, startedAt: this.startedAt, map: this.map, end: this.end_, alive: this.alive, hidden: this.hidden_, programs: this.programs, pictures: this.pictures, waiting: this.waiting,
      last: this.last.map((p) => ({ ...p })), freezes: this.freezes.map((f) => ({ ...f })) };
  }

  private save(now: number): void {
    this.savedAt = now;
    try { this.o.save(JSON.stringify(this.report())); } catch { /* storage refused: the run is only in this page */ }
  }
}

const seconds = (ms: number): string => (ms / 1000).toFixed(1);
const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** One run in plain lines, short enough to photograph: the programs first, those not finished before the rest. */
export function programRunLines(r: ProgramRun): string[] {
  const open = r.last.filter((p) => p.ms === null || p.waiting), done = r.last.filter((p) => p.ms !== null && !p.waiting);
  const shown = [...open.slice(-6), ...done.slice(-Math.max(1, 6 - open.length))];
  const lines = [
    `${mapDisplayName(r.map ?? '')}, load began ${r.startedAt.slice(11, 16)} UTC`,
    r.end === null ? `The page stopped without a goodbye${r.hidden ? ' in the background' : ''}, last alive ${clock(r.alive)} after the load began` : `Ended: ${r.end}, ${clock(r.alive)} after the load began`,
    r.programs + r.pictures ? `${r.programs} programs${r.waiting ? ` (${r.waiting} NOT FINISHED by the driver)` : ''}, ${r.pictures} pictures`
      : 'No program seen: it died before the first one, or the lightweight engine ran, which this page cannot follow',
    'Last programs and pictures:',
    ...shown.map((p) => `  ${clock(p.at)} ${p.name}: ${p.ms === null || p.waiting ? 'NOT FINISHED' : `${p.ms} ms`}`),
    r.freezes.length ? 'Longest freezes (seconds: programs, pictures, other work, unseen):' : 'No freeze',
    ...r.freezes.map((f) => `  ${seconds(f.ms)} s at ${clock(f.at)}: ${seconds(f.programMs)} (${f.programs}), ${seconds(f.pictureMs)}, ${seconds(f.otherMs)}, ${seconds(f.unseenMs)}`),
  ];
  return lines;
}

/** A stored text as runs that had a match, newest first; anything else is dropped. */
export function storedRuns(...texts: (string | null)[]): ProgramRun[] {
  const out: ProgramRun[] = [];
  for (const text of texts) {
    if (!text || text.length > 32_768) continue;
    try {
      const v = JSON.parse(text) as ProgramRun | ProgramRun[];
      for (const r of Array.isArray(v) ? v : [v]) if (r?.v === 1 && r.map !== null && Array.isArray(r.last) && Array.isArray(r.freezes)) out.push(r);
    } catch { /* not ours */ }
  }
  return out.filter((r, i) => out.findIndex((q) => q.startedAt === r.startedAt && q.map === r.map) === i).slice(0, XBOX_RUNS_ADAPTATION);
}

/** Several lists of runs as one, newest first: of two copies of a match the one that got further, then the one that ended. */
export function furthestRuns(...lists: readonly ProgramRun[][]): ProgramRun[] {
  const out = new Map<string, ProgramRun>();
  for (const r of lists.flat()) {
    const key = `${r.startedAt}|${r.map}`, had = out.get(key);
    if (!had || r.alive > had.alive || (r.alive === had.alive && had.end === null && r.end !== null)) out.set(key, r);
  }
  return [...out.values()].sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0)).slice(0, XBOX_RUNS_ADAPTATION);
}
