import { replayQueryPairs } from './query';

/**
 * REPLAY-LINK-TIME (the owner's ask: "add the feature to play a replay at the given time, and ensure there's a human
 * readable one too instead of just ticks"; a browser adaptation, product track, OT.R53: SOCOM II shares no replay and
 * opens none at a time, and nothing of the game is read or changed here -- what a replay records and how it plays stay
 * as they are). A replay link's start, read from its query:
 * - `tick=<n>`: the test room's own rule (`./embed` `startTick`): a non-negative whole number written as one, a safe
 *   integer, else ignored; the replay client's tick, as the test room seeks it.
 * - `t=<time>`: the match clock from the replay's start -- the clock the viewer's seek toast and its time readout print
 *   (`../modern/replays/transport` `clockText`: ticks from the span's start over the recording's own `tickHz`) -- in
 *   any of `14m16s`, `1h02m03s`, `2m`, `90s` (the units h, m, s in that order, at least one; the first any whole number,
 *   each after it one or two digits under 60), `14:16` and `1:02:03` (the first part any whole number, each after it two
 *   digits under 60), or plain seconds `856`. Anything else -- empty, negative, fractional, another letter, a part out of
 *   range, a total past a safe integer -- is ignored, never an error.
 * `tick` wins when both are good; a bad `tick` leaves a good `t`. Read by hand (`./query` `replayQueryPairs`, the page's
 * `?match=`'s reader, REPLAY_QUERY_BY_HAND_ADAPTATION): these are no launch parameters. The first of a repeated key is
 * read, as `URLSearchParams.get` reads it; a query that does not decode gives no start.
 */
export const REPLAY_LINK_TIME_ADAPTATION = 'a replay link opens at its tick= or its readable t= (14m16s, 14:16, 856), the viewer\'s own match clock; a bad value is ignored' as const;

/** A link's start: the client's tick, or seconds of the match clock from the replay's start; empty for none. */
export interface ReplayStart {
  tick?: number;
  seconds?: number;
  /** Browser adaptation. Absolute, exclusive Out tick and an optional recorded seat at In. */
  out?: number;
  follow?: number;
}

const TICK = /^(0|[1-9][0-9]*)$/;                                      // `./embed` `startTick`'s rule, the same text
const PLAIN = /^([0-9]+)$/;
const UNITS = /^(?:([0-9]+)h)?(?:([0-9]+)m)?(?:([0-9]+)s)?$/;
const COLON = /^([0-9]+)((?::[0-5][0-9]){1,2})$/;

const safe = (n: number): number | null => (Number.isSafeInteger(n) && n >= 0 ? n : null);

/** The `t=` value as whole seconds, or null for a value of none of the forms. */
function secondsOf(raw: string): number | null {
  let m = PLAIN.exec(raw);
  if (m) return safe(Number(m[1]));
  m = COLON.exec(raw);
  if (m) {
    const rest = m[2]!.slice(1).split(':').map(Number);
    let total = Number(m[1]);
    for (const part of rest) total = total * 60 + part;
    return safe(total);
  }
  m = UNITS.exec(raw);
  if (!m) return null;
  const parts = [m[1], m[2], m[3]];
  const first = parts.findIndex((p) => p !== undefined);
  if (first < 0) return null;                                           // `t=` with no unit at all
  let total = 0;
  for (let i = 0; i < 3; i++) {
    const p = parts[i];
    if (p === undefined) continue;
    if (i > first && (p.length > 2 || Number(p) >= 60)) return null;    // after the first unit: under 60
    total += Number(p) * [3600, 60, 1][i]!;
  }
  return safe(total);
}

/** A link's start from its query (`search`, with or without its `?`): the module's doc. */
export function parseReplayStart(search: string): ReplayStart {
  const pairs = replayQueryPairs(search);
  if (!pairs) return {};
  const first = (name: string): string | null => pairs.find(([k]) => k === name)?.[1] ?? null;
  const whole = (name: string): number | null => {
    const raw = first(name);
    return raw !== null && TICK.test(raw) ? safe(Number(raw)) : null;
  };
  const tick = whole('tick');
  const tRaw = first('t');
  const seconds = tRaw === null ? null : secondsOf(tRaw);
  const start: ReplayStart = tick !== null ? { tick } : seconds !== null ? { seconds } : {};
  if (!hasReplayStart(start)) return {};
  const out = whole('out'), follow = whole('follow');
  if (out !== null && out > (tick ?? 0)) start.out = out;
  if (follow !== null) start.follow = follow;
  return start;
}

/** Whether a start names anything. */
export function hasReplayStart(start: ReplayStart | null | undefined): boolean {
  return start !== null && start !== undefined && (start.tick !== undefined || start.seconds !== undefined);
}

/**
 * Seconds of the match clock in the readable form a link carries: `14m16s`, `1h02m03s`, `45s` -- whole seconds, floored
 * as the toast's clock floors them; a negative or non-finite value is `0s`. `parseReplayStart` reads it back.
 */
export function formatReplayTime(seconds: number): string {
  const s = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const two = (n: number): string => String(n).padStart(2, '0');
  if (h > 0) return `${h}h${two(m)}m${two(r)}s`;
  if (m > 0) return `${m}m${two(r)}s`;
  return `${r}s`;
}

/**
 * The client tick a start names, on an open recording of `span` at `tickHz` (its header's): a tick as given; seconds from
 * the span's start at the recording's own rate (a rate of none or less read as 1, as `clockText` reads it); null for no
 * start. Not clamped here: the client's seek clamps it to the recording, as every seek of the viewer's is.
 */
export function replayStartTick(start: ReplayStart, span: { start: number; end: number }, tickHz: number): number | null {
  if (start.tick !== undefined) return start.tick;
  if (start.seconds === undefined) return null;
  const hz = tickHz > 0 ? tickHz : 1;
  return span.start + Math.round(start.seconds * hz);
}

/** Validate the half-open clip only once the recording's own span and tick rate are known. */
export function replayLinkRange(start: ReplayStart, span: { start: number; end: number }, tickHz: number): { start: number; end: number } | null {
  const tick = replayStartTick(start, span, tickHz), end = start.out;
  return tick !== null && Number.isSafeInteger(tick) && tick >= span.start && end !== undefined &&
    Number.isSafeInteger(end) && tick < end && end <= span.end ? { start: tick, end } : null;
}
