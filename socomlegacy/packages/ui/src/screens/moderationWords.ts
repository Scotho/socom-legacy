import { BAN_CONTACT_ADAPTATION, banReasonLine, banWhen, type ZoneOffset } from './banWords';

/**
 * MODERATION-CORE (W10 phase 1, LATER 1682; the owner's requirement of 2026-11-28 ~14:45Z: warn / kick / timeout / ban /
 * mute each shown to the player live AND once at the next login, with the reason and the time; the owner's to reword;
 * product track, a browser adaptation -- the original's servers are gone and no capture shows a moderation act). The
 * words a player reads of a moderation act, in this one place beside the ban's (`./banWords`), so a rewording is one edit.
 *
 * What central sends (central `moderation.ts` `MessageShown`): `{ id, kind, at, until, reason? }` -- `kind` one of
 * warn, kick, timeout, mute, ban; `at` when it was done and `until` its end (ms since the epoch; null: none or
 * permanent); `reason` only when the operator marked it public (H464). Carried by the signed-in page's poll
 * (`/lobby/chat-lines`' `modMessages`) once, and by the next sign-in's answer (`/account/login`'s `messages`) once.
 *
 * Shown as TEXT: the reason is the operator's words, never markup. Pure: no DOM; the zone is handed in.
 *
 * LATER 2042, THE STAFF PASSWORD RESET (the owner's word R543; the design taken by R545; product track): one more kind,
 * `password`, carried by a sign-in's `messages` only -- the sign-in that set a cleared account's password (central
 * `accounts.ts` `PasswordSetShown`: `{ id, kind: 'password', at, until: null }`). It is shown through the same toast as the
 * others, with no page change; an older page drops it as an unknown kind.
 */

export type ModerationKind = 'warn' | 'kick' | 'timeout' | 'mute' | 'ban' | 'password';
const KINDS: readonly ModerationKind[] = ['warn', 'kick', 'timeout', 'mute', 'ban', 'password'];

/** One moderation message as central sends it. */
export interface ModerationMessage { id: number; kind: ModerationKind; at: number; until: number | null; reason?: string }

/**
 * MODERATION_WORDS_ADAPTATION: each act's sentence; `<until>` the end as `banWhen` says it (H503, the owner's to reword).
 * LATER 2042: `password` is the design's draft (R545, "his to change"), said without a time (`untimed`): it is told at the
 * very sign-in that set it.
 */
export const MODERATION_WORDS_ADAPTATION: Readonly<Record<ModerationKind, { plain: string; until?: string; untimed?: true }>> = {
  warn: { plain: 'You have been warned by the staff' },
  kick: { plain: 'You were kicked by the staff' },
  timeout: { plain: 'You have been timed out by the staff: no chat and no games for a while', until: 'You have been timed out by the staff until <until>: no chat and no games until then' },
  mute: { plain: 'You have been muted by the staff: your chat and voice are not sent', until: 'You have been muted by the staff until <until>: your chat and voice are not sent' },
  ban: { plain: 'This account has been banned by the staff', until: 'This account has been banned by the staff until <until>' },
  password: { plain: "The password you just typed is now this account's password", untimed: true },
};

/** KICKED_LINE_ADAPTATION: the page's line for a session a kick ended (its 401 carries no time or reason; the next sign-in tells them). */
export const KICKED_LINE_ADAPTATION = `You were kicked by the staff. ${BAN_CONTACT_ADAPTATION}`;

/** The largest time `Date` holds (ECMA-262's time value range), in ms. */
const MAX_TIME = 8.64e15;
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= MAX_TIME;

/** One entry read field by field: unknown fields dropped, a reason kept only as a string; null when not of the shape. */
export function moderationMessageOf(v: unknown): ModerationMessage | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const id = o['id'], kind = o['kind'], at = o['at'], until = o['until'], reason = o['reason'];
  if (!Number.isSafeInteger(id) || (id as number) < 1) return null;
  if (typeof kind !== 'string' || !(KINDS as readonly string[]).includes(kind)) return null;
  if (!isTime(at) || (until !== null && !isTime(until))) return null;
  return { id: id as number, kind: kind as ModerationKind, at, until, ...(typeof reason === 'string' ? { reason } : {}) };
}

/** A list read: each entry `moderationMessageOf`, the ones not of the shape dropped; anything but an array none. */
export function moderationMessagesOf(v: unknown): ModerationMessage[] {
  if (!Array.isArray(v)) return [];
  const out: ModerationMessage[] = [];
  for (const x of v) { const m = moderationMessageOf(x); if (m) out.push(m); }
  return out;
}

/**
 * The message's words: the act's sentence with its time in brackets, then the public reason on its own line (`banReasonLine`:
 * its whitespace folded, cut), then where to ask (`BAN_CONTACT_ADAPTATION`, H464). The zone is asked at each instant.
 */
export function moderationWords(m: ModerationMessage, zone: ZoneOffset): string {
  const w = MODERATION_WORDS_ADAPTATION[m.kind];
  const until = m.until;
  const sentence = until !== null && w.until !== undefined ? w.until.replace('<until>', () => banWhen(until, zone(until))) : w.plain;
  const reason = banReasonLine(m.reason !== undefined ? { until: null, reason: m.reason } : null);
  const head = w.untimed === true ? `${sentence}.` : `${sentence} (${banWhen(m.at, zone(m.at))}).`;
  return [head, ...(reason !== null ? [reason] : []), BAN_CONTACT_ADAPTATION].join('\n');
}
