import type { HostTier } from './community';

/**
 * DD-1 "door down = not placeable" (product track, an adaptation: a host's own guard with no original; nothing the game
 * does changes). The scope and the main controller's rulings of 2026-11-11 (the Forge lane's record of them): while a
 * community host's tunnel (cloudflared, its door) is not up, the host refuses NEW placements (`supervisor.ts`
 * `TUNNEL_DOWN_REFUSAL`), never draining and never touching a running match or a standing room.
 *
 * The probe reads cloudflared's readiness page, `TUNNEL_READY_URL` -- the `--metrics` address the community startup
 * script and compose give cloudflared (`deploy/host/community/s2u-community-host`, `deploy/host/compose.yaml`; pinned
 * equal by `test/tunnelContract.test.ts`) -- once every `TUNNEL_PROBE_INTERVAL_MS_ADAPTATION`, each try bounded by
 * `TUNNEL_PROBE_TIMEOUT_MS_ADAPTATION`. One probe's answer: HTTP 200 `ready`; any other status, answered, `not-ready`
 * (cloudflared's 503 with no edge connection); no answer at all (a refused connection, a timeout, any error) `absent`.
 * The body never decides (its shape on the pinned cloudflared is unverified), and nothing of it leaves the probe by
 * default (the fresh review's F1, as the main controller ruled it): it may carry the tunnel's connector id, and the
 * door's `/health` answers anyone who reaches the door. `/health` carries our own state and the HTTP status only; the
 * decision-change log line carries the status and the body's length. `DOOR_TUNNEL_DEBUG_BODY=on` adds the body's first
 * `TUNNEL_BODY_KEPT_ADAPTATION` characters to that log line only (the host's log stays on the host), never to `/health`.
 *
 * The guard holds a state, not events, and decides by the controller's three cases:
 * 1. never answered (no HTTP status this lifetime) and the start bound not passed: not placeable;
 * 2. never answered by the start bound (`TUNNEL_START_BOUND_MS_ADAPTATION`): no cloudflared metrics to ask -- open for the
 *    lifetime, one line (`TUNNEL_LOG.open`) and `/health`'s `noMetrics`; a later answer turns case 3 on (`backOn`);
 * 3. answered at least once: a tunnel host -- the last answer decides (200 placeable, a non-200 not, at once), and no
 *    answer refuses after `TUNNEL_MISSES_TO_REFUSE_ADAPTATION` misses in a row.
 * Rule (b): answered but no 200 by the start bound, one line (`notUp`) and `/health`'s `notUpAtStart`; at the first 200
 * after it, one line (`cameUp`). Otherwise a line at each change of the decision only, never one a probe.
 * The fetch, the timers and the clock are parameters (the tests drive them); the guard never throws; `stop` ends it.
 */

/** cloudflared's readiness page on the loopback: the script's and compose's `--metrics 127.0.0.1:20241`, with `/ready`. */
export const TUNNEL_READY_URL = 'http://127.0.0.1:20241/ready';

/** An adaptation: one probe a second -- a loopback GET, so a door that goes down is seen within about a second. */
export const TUNNEL_PROBE_INTERVAL_MS_ADAPTATION = 1_000;

/**
 * An adaptation: one probe's bound, under the interval so probes never overlap. A loopback answer takes milliseconds; half a
 * second rides a busy event loop. Past it the probe is a miss (no answer).
 */
export const TUNNEL_PROBE_TIMEOUT_MS_ADAPTATION = 500;

/**
 * An adaptation: the start bound (case 1 to case 2, and rule (b)'s line). It must outlast the community startup script's
 * whole cloudflared boot retry, read from the script itself: `CLOUDFLARED_BOOT_STARTS` (4) starts, each living at most just
 * under `CLOUDFLARED_UP_POLLS` (10) one-second polls (a start that reaches the count is up, not retried), with the waits of
 * 2, 4 and 8 seconds between them: 4 x 10 + 14 = 54 seconds at the slow end (the review's "about 52-55"). The constant is
 * 75 seconds, 21 above that slow end, for the last start's own connection to Cloudflare's edge (a few seconds, unverified
 * on the pinned cloudflared), the script's one-second detection of each death, and the time node spends starting after
 * cloudflared (it starts the bound later than the script's first start). `test/tunnelContract.test.ts` computes the slow
 * end from the script's numbers and holds the bound at least 10 seconds above it (not 21: that is the choice, not the pin).
 */
export const TUNNEL_START_BOUND_MS_ADAPTATION = 75_000;

/**
 * An adaptation: in case 3, how many probes in a row with no answer make the host not placeable (a non-200 answer needs
 * none: it acts at once). Two: one lost poll (a probe late on a busy loop) rides, so a host is not flapped out of a
 * rotation by one miss; two in a row is one to two seconds of silence (a probe each second, plus up to the timeout). What it
 * catches: every boot-retry gap, whose shortest is the 2-second wait plus the script's up-to-1-second detection plus
 * cloudflared's own start before its metrics listen, so at least about 2 seconds of silence holding two probes; the host
 * is still placeable during the first one to two seconds of a gap. What it does not: a silence shorter than about two
 * seconds (one probe falls in it). A cloudflared that dies after it counted as up ends the host anyway (the script stops
 * node, which drains: `draining`).
 */
export const TUNNEL_MISSES_TO_REFUSE_ADAPTATION = 2;

/** An adaptation: the characters of an answer's body in the decision-change log line, with the debug switch on only. */
export const TUNNEL_BODY_KEPT_ADAPTATION = 200;

/**
 * Rule (a), as the owner chose it for #785 (2026-11-12: "Land it switched off"): the guard's switch. Unset or empty:
 * OFF, on every tier -- it ships switched off, with no live check of cloudflared's `/ready` behind a default-on yet.
 * `on` turns it on and `off` keeps it off, on either tier. Anything else refuses the start (exit 2), named.
 */
export const TUNNEL_GUARD_ENV = 'DOOR_TUNNEL_GUARD';

/**
 * The review's F1 as ruled: the debug switch for the body. Unset, empty or `off`: the body's text goes nowhere (its
 * length only, in the log). `on`: its first `TUNNEL_BODY_KEPT_ADAPTATION` characters go in the decision-change log line,
 * never on `/health`. Off by default because the body may carry the tunnel's connector id. Anything else refuses the
 * start (exit 2), named, as `DOOR_TUNNEL_GUARD`.
 */
export const TUNNEL_DEBUG_BODY_ENV = 'DOOR_TUNNEL_DEBUG_BODY';

/** The guard's log lines, one each as the header says (the operator's guide quotes them). */
export const TUNNEL_LOG = {
  start: 'tunnel guard on: no new games until the tunnel answers ready',
  open: 'the tunnel guard is off for this lifetime: nothing answers at the tunnel metrics address',
  backOn: 'the tunnel metrics address answered: the tunnel guard is back on',
  notUp: 'the host takes no games: its tunnel has not come up',
  cameUp: 'the tunnel came up: the host takes games',
  ready: 'tunnel ready: the host takes games',
  notReady: 'tunnel not ready: new games refused (tunnel down)',
  noAnswer: 'tunnel metrics not answering: new games refused (tunnel down)',
} as const;

export type TunnelState = 'ready' | 'not-ready' | 'absent';
export interface TunnelResponse { status: number; text(): Promise<string> }
export type TunnelFetch = (url: string, init: { signal: AbortSignal }) => Promise<TunnelResponse>;
export interface TunnelTimers { setTimeout(f: () => void, ms: number): unknown; clearTimeout(handle: unknown): void }
/** One probe's answer: the body's length always (0 with none), its text only when the probe was asked to keep it. */
export interface TunnelProbe { state: TunnelState; status: number | null; bodyLength: number; body?: string }

/**
 * What `/health`'s `tunnel` shows (a type, so the door takes it as a plain record): the last probe's state (`starting`
 * before one has ended) and since when; whether placements are refused for it; the misses in a row; rule (b)'s flag;
 * case 2's flag; the last answer's HTTP status. Nothing of the body (the review's F1: `/health` is public).
 */
export type TunnelHealth = {
  state: TunnelState | 'starting'; since: string; refuses: boolean; misses: number;
  notUpAtStart: boolean; noMetrics: boolean; status: number | null;
};

export interface TunnelGuard {
  /** Whether a new placement is refused now (`tunnel down`). */
  refusing(): boolean;
  health(): TunnelHealth;
  /** No probe after it; a probe under way is ignored when it ends. A second call does nothing. */
  stop(): void;
}

export const realTunnelTimers: TunnelTimers = {
  setTimeout: (f, ms) => { const t = setTimeout(f, ms); t.unref?.(); return t; },
  clearTimeout: (handle) => { clearTimeout(handle as ReturnType<typeof setTimeout>); },
};
const realFetch: TunnelFetch = (url, init) => fetch(url, { signal: init.signal });

/**
 * Rule (a): whether the guard runs, from `DOOR_TUNNEL_GUARD`, or the variable named. The tier is taken and not read:
 * the default is off on every tier, and a default by tier, if one is ever ruled, is this one line.
 */
export function tunnelGuardOn(text: string | undefined, _tier: HostTier): { on: boolean } | { error: string } {
  if (text === undefined || text === '') return { on: false };
  if (text === 'on') return { on: true };
  if (text === 'off') return { on: false };
  return { error: `${TUNNEL_GUARD_ENV} must be unset, on or off (got '${text.slice(0, 32)}')` };
}

/** The review's F1: whether the decision-change log line carries the body's text, from `DOOR_TUNNEL_DEBUG_BODY`, or the variable named. */
export function tunnelDebugBodyOn(text: string | undefined): { on: boolean } | { error: string } {
  if (text === undefined || text === '' || text === 'off') return { on: false };
  if (text === 'on') return { on: true };
  return { error: `${TUNNEL_DEBUG_BODY_ENV} must be unset, on or off (got '${text.slice(0, 32)}')` };
}

/** The timeout's mark in a probe's race (never a body's text). */
const LATE: unique symbol = Symbol('late');

/**
 * One probe of the readiness page. Never throws: no answer within `timeoutMs` (or any error) is `absent`. An answer's
 * status decides; its body is read within the same timeout for its length (and its text with `keepBody`), and a body that
 * does not arrive in time is length 0, the status still deciding.
 */
export async function probeTunnel(o: { fetch: TunnelFetch; url: string; timeoutMs: number; timers: TunnelTimers; keepBody?: boolean }): Promise<TunnelProbe> {
  const ctl = new AbortController();
  let timer: unknown = null;
  const late = new Promise<typeof LATE>((ok) => { timer = o.timers.setTimeout(() => ok(LATE), o.timeoutMs); });
  try {
    const answer = await Promise.race([Promise.resolve().then(() => o.fetch(o.url, { signal: ctl.signal })), late]);
    if (answer === LATE) return { state: 'absent', status: null, bodyLength: 0 };
    let text = '';
    try {
      const read = await Promise.race([Promise.resolve().then(() => answer.text()), late]);
      if (typeof read === 'string') text = read;
    } catch { /* the body decides nothing */ }
    return {
      state: answer.status === 200 ? 'ready' : 'not-ready', status: answer.status, bodyLength: text.length,
      ...(o.keepBody === true ? { body: text.slice(0, TUNNEL_BODY_KEPT_ADAPTATION) } : {}),
    };
  } catch {
    return { state: 'absent', status: null, bodyLength: 0 };
  } finally {
    try { o.timers.clearTimeout(timer); } catch { /* never throws */ }
    ctl.abort();
  }
}

export interface TunnelGuardOptions {
  log: (line: Record<string, unknown>) => void;
  fetch?: TunnelFetch;
  timers?: TunnelTimers;
  now?: () => number;
  url?: string;
  /** `DOOR_TUNNEL_DEBUG_BODY` on: the decision-change log line carries the body's first characters (never `/health`). */
  logBody?: boolean;
}

/** Starts the guard: the first probe at once, then one each interval after the last ended; the start bound from now. */
export function startTunnelGuard(o: TunnelGuardOptions): TunnelGuard {
  const url = o.url ?? TUNNEL_READY_URL;
  const fetcher = o.fetch ?? realFetch;
  const timers = o.timers ?? realTunnelTimers;
  const now = o.now ?? Date.now;
  const say = (line: Record<string, unknown>): void => { try { o.log(line); } catch { /* never throws */ } };
  let state: TunnelState | 'starting' = 'starting';
  let since = now();
  /** The last HTTP answer's decision (null: never answered this lifetime, cases 1 and 2). */
  let lastAnswer: 'ready' | 'not-ready' | null = null;
  let misses = 0;
  let status: number | null = null;
  /** The last answer's body: its length, and its text only with `logBody` (for the log line alone). */
  let bodyLength = 0;
  let body: string | undefined;
  const logBody = o.logBody === true;
  /** What a decision-change line says of the answer: the status and the body's length; its text only with the switch on. */
  const answered = (): Record<string, unknown> => ({ status, bodyLength, ...(logBody && body !== undefined ? { body } : {}) });
  let readySeen = false;
  let boundPassed = false;
  let notUpSaid = false;
  let openSaid = false;
  let stopped = false;
  let next: unknown = null;
  let bound: unknown = null;

  /** Case 3's decision, or null before any answer. */
  const view = (): 'ready' | 'not-ready' | 'no-answer' | null =>
    lastAnswer === null ? null : misses >= TUNNEL_MISSES_TO_REFUSE_ADAPTATION ? 'no-answer' : lastAnswer;
  const refusing = (): boolean => {
    const v = view();
    if (v === null) return !boundPassed;                                   // case 1 refuses; case 2 is open
    return v !== 'ready';                                                  // case 3
  };
  /** Rule (b): answered, never 200, the bound passed -- said once. */
  const notUp = (): void => {
    if (!boundPassed || lastAnswer === null || readySeen || notUpSaid) return;
    notUpSaid = true;
    say({ level: 'warn', msg: TUNNEL_LOG.notUp, url, boundMs: TUNNEL_START_BOUND_MS_ADAPTATION, status });
  };
  const apply = (p: TunnelProbe): void => {
    const before = view();
    if (p.state !== state) { state = p.state; since = now(); }
    if (p.state === 'absent') misses += 1;
    else { misses = 0; lastAnswer = p.state; status = p.status; bodyLength = p.bodyLength; body = p.body; }
    const after = view();
    if (after !== null && after !== before) {
      if (before === null && openSaid) {
        // case 3 supersedes case 2: one line; rule (b)'s flag stands until a 200 (its own line then, not a second)
        if (after !== 'ready') notUpSaid = true;
        say({ level: 'warn', msg: TUNNEL_LOG.backOn, url, state: after, ...answered() });
      } else if (after === 'ready' && !readySeen && notUpSaid) say({ level: 'info', msg: TUNNEL_LOG.cameUp, url, ...answered() });
      else if (after === 'ready') say({ level: 'info', msg: TUNNEL_LOG.ready, ...answered() });
      else if (after === 'not-ready') say({ level: 'warn', msg: TUNNEL_LOG.notReady, ...answered() });
      else say({ level: 'warn', msg: TUNNEL_LOG.noAnswer, url, misses });
    }
    if (after === 'ready') readySeen = true;
    notUp();
  };
  const tick = (): void => {
    next = null;
    if (stopped) return;
    const ended = (p: TunnelProbe): void => {
      if (stopped) return;
      try { apply(p); } catch { /* never throws */ }
      try { next = timers.setTimeout(tick, TUNNEL_PROBE_INTERVAL_MS_ADAPTATION); } catch { /* never throws */ }
    };
    void probeTunnel({ fetch: fetcher, url, timeoutMs: TUNNEL_PROBE_TIMEOUT_MS_ADAPTATION, timers, keepBody: logBody })
      .then(ended, () => ended({ state: 'absent', status: null, bodyLength: 0 }));
  };
  const onBound = (): void => {
    bound = null;
    if (stopped) return;
    boundPassed = true;
    if (lastAnswer === null) {
      openSaid = true;
      say({ level: 'warn', msg: TUNNEL_LOG.open, url, boundMs: TUNNEL_START_BOUND_MS_ADAPTATION });
    }
    notUp();
  };

  say({ level: 'info', msg: TUNNEL_LOG.start, url, boundMs: TUNNEL_START_BOUND_MS_ADAPTATION });
  bound = timers.setTimeout(onBound, TUNNEL_START_BOUND_MS_ADAPTATION);
  tick();

  return {
    refusing,
    health: () => ({
      state, since: new Date(since).toISOString(), refuses: refusing(), misses,
      notUpAtStart: notUpSaid && !readySeen, noMetrics: boundPassed && lastAnswer === null, status,
    }),
    stop: () => {
      if (stopped) return;
      stopped = true;
      if (next !== null) timers.clearTimeout(next);
      if (bound !== null) timers.clearTimeout(bound);
      next = null;
      bound = null;
    },
  };
}
