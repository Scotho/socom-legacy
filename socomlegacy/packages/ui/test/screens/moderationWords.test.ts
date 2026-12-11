import { describe, expect, it } from 'vitest';
import { BAN_CONTACT_ADAPTATION } from '../../src/screens/banWords';
import { moderationMessageOf, moderationMessagesOf, moderationWords } from '../../src/screens/moderationWords';

/**
 * MODERATION-CORE (W10 phase 1, LATER 1682; the owner's requirement of 2026-11-28: each act shown to the player with the
 * reason and the time; product track, a browser adaptation -- no original): the words a player reads of a moderation
 * act, live (the poll's `modMessages`) and at the next sign-in (the login's `messages`). The time is UTC (`banStamp`'s
 * fixed form, `banWhen` with no zone), the reason only when central sent one (H464), the contact line H464's.
 */

const T = Date.UTC(2026, 10, 28, 16, 5);
const UTC = (): null => null;

describe('MODERATION-CORE: moderationWords', () => {
  it('a warn: the act, its time and its public reason, then where to ask', () => {
    expect(moderationWords({ id: 1, kind: 'warn', at: T, until: null, reason: 'mind  your\nlanguage' }, UTC)).toBe(
      `You have been warned by the staff (28 Nov 2026 16:05 UTC).\nReason: mind your language\n${BAN_CONTACT_ADAPTATION}`);
  });

  it('a kick, a timeout, a mute timed and permanent, a ban', () => {
    expect(moderationWords({ id: 2, kind: 'kick', at: T, until: null }, UTC)).toBe(`You were kicked by the staff (28 Nov 2026 16:05 UTC).\n${BAN_CONTACT_ADAPTATION}`);
    expect(moderationWords({ id: 3, kind: 'timeout', at: T, until: T + 30 * 60_000 }, UTC).split('\n')[0])
      .toBe('You have been timed out by the staff until 28 Nov 2026 16:35 UTC: no chat and no games until then (28 Nov 2026 16:05 UTC).');
    expect(moderationWords({ id: 4, kind: 'mute', at: T, until: T + 60 * 60_000 }, UTC).split('\n')[0])
      .toBe('You have been muted by the staff until 28 Nov 2026 17:05 UTC: your chat and voice are not sent (28 Nov 2026 16:05 UTC).');
    expect(moderationWords({ id: 5, kind: 'mute', at: T, until: null }, UTC).split('\n')[0])
      .toBe('You have been muted by the staff: your chat and voice are not sent (28 Nov 2026 16:05 UTC).');
    expect(moderationWords({ id: 6, kind: 'ban', at: T, until: null }, UTC).split('\n')[0]).toBe('This account has been banned by the staff (28 Nov 2026 16:05 UTC).');
  });

  it('the local zone first, UTC beside it, where the zone is known', () => {
    expect(moderationWords({ id: 7, kind: 'kick', at: T, until: null }, () => -300).split('\n')[0]).toBe('You were kicked by the staff (28 Nov 2026 11:05 (28 Nov 2026 16:05 UTC)).');
  });

  it('reads central\'s entries field by field; one not of the shape is dropped', () => {
    expect(moderationMessageOf({ id: 1, kind: 'warn', at: T, until: null, reason: 'x', extra: 1 })).toEqual({ id: 1, kind: 'warn', at: T, until: null, reason: 'x' });
    expect(moderationMessageOf({ id: 1, kind: 'warn', at: T, until: null, reason: 5 })).toEqual({ id: 1, kind: 'warn', at: T, until: null });
    for (const bad of [null, [], { id: 0, kind: 'warn', at: T, until: null }, { id: 1, kind: 'slap', at: T, until: null }, { id: 1, kind: 'warn', at: 'x', until: null }, { id: 1, kind: 'mute', at: T }]) {
      expect(moderationMessageOf(bad)).toBeNull();
    }
    expect(moderationMessagesOf([{ id: 1, kind: 'kick', at: T, until: null }, { nope: true }])).toEqual([{ id: 1, kind: 'kick', at: T, until: null }]);
    expect(moderationMessagesOf('x')).toEqual([]);
  });
});

/**
 * LATER 2042, THE STAFF PASSWORD RESET (the owner's word R543; the design taken by R545; product track): the sign-in
 * answer's `messages` carries one more kind, `password`, when that sign-in set a cleared account's password. Its words
 * are the design's draft, the owner's to change; no time and no reason, then the usual where-to-ask line.
 */
describe('LATER 2042: the `password` message kind', () => {
  it('is read from central\'s entry as any kind is', () => {
    expect(moderationMessageOf({ id: T, kind: 'password', at: T, until: null })).toEqual({ id: T, kind: 'password', at: T, until: null });
    expect(moderationMessagesOf([{ id: T, kind: 'password', at: T, until: null }, { id: 2, kind: 'warn', at: T, until: null }]).map((m) => m.kind)).toEqual(['password', 'warn']);
  });

  it("says the typed password is now the account's, then where to ask", () => {
    expect(moderationWords({ id: T, kind: 'password', at: T, until: null }, UTC))
      .toBe(`The password you just typed is now this account's password.\n${BAN_CONTACT_ADAPTATION}`);
  });
});
