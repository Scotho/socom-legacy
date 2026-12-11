import { describe, expect, it } from 'vitest';
import { BAN_CONTACT_ADAPTATION, banWords, classicBanText, type ShownBan } from '../../src/screens/banWords';
import { KICKED_LINE_ADAPTATION, moderationWords, type ModerationMessage } from '../../src/screens/moderationWords';

/**
 * LATER 2017 (the owner, 2026-12-04T00:28:03Z: "yes on ban message. same for mute"; product track, a browser adaptation
 * -- no original): the ban's and the mute's messages close on the warning's line, `BAN_CONTACT_ADAPTATION` (LATER 1996),
 * once, on every surface the page shows them: the moderation message (live and at the next sign-in, `moderationWords`),
 * the modern and console sign-in (`banWords`) and the classic dialog (`classicBanText`). A unit test of the words, not a
 * rendered fit: the classic dialog's fit is measured on the disc's popup by `lobbyClientBan.test.ts`; the page's toast
 * (viewer `operatorToast`) wraps and scrolls past `SAY_TOAST_LINES_ADAPTATION` lines, so it sets no character limit.
 * Every reason invented.
 */

const T = Date.UTC(2026, 10, 28, 16, 5);
const zones = [(): null => null, (): number => -300];
const reasons = [undefined, 'invented reason', 'spam\n\nand more', 'z'.repeat(600)];

/** Ends with the contact line, on a line of its own or after the sentence, and holds it exactly once. */
function closesOnContact(words: string): void {
  expect(words.endsWith(BAN_CONTACT_ADAPTATION)).toBe(true);
  expect(words.split(BAN_CONTACT_ADAPTATION).length - 1).toBe(1);
}

describe('LATER 2017: the ban and the mute messages close on the ticket line', () => {
  it('the moderation message: a ban and a mute, timed and permanent, with and without a public reason, in either zone', () => {
    for (const kind of ['ban', 'mute'] as const) {
      for (const until of [null, T + 60 * 60_000]) {
        for (const reason of reasons) {
          for (const zone of zones) {
            const m: ModerationMessage = { id: 1, kind, at: T, until, ...(reason !== undefined ? { reason } : {}) };
            closesOnContact(moderationWords(m, zone));
          }
        }
      }
    }
  });

  it("the sign-in's ban (modern, console, overlay): timed and permanent, with and without a public reason -- the reason before the line", () => {
    for (const until of [null, T]) {
      for (const reason of reasons) {
        for (const zone of zones) {
          const ban: ShownBan = reason !== undefined ? { until, reason } : { until };
          closesOnContact(banWords(ban, zone));
          closesOnContact(classicBanText(ban, zone));
        }
      }
    }
    closesOnContact(banWords(null, zones[0]!));
    expect(banWords({ until: null, reason: 'invented reason' }, zones[0]!)).toBe(`This account is banned.\nReason: invented reason\n${BAN_CONTACT_ADAPTATION}`);
  });

  it('the warning and the kick close on the same line (the line the ban and the mute follow)', () => {
    closesOnContact(moderationWords({ id: 1, kind: 'warn', at: T, until: null, reason: 'invented reason' }, zones[0]!));
    closesOnContact(KICKED_LINE_ADAPTATION);
  });
});
