import { moderationWords, type ModerationMessage, type ZoneOffset } from '@s2u/ui';
import type { Say } from '../../match/src/noticeHold';
import type { BriefingRoomTransport, ChatLinesReplyWithSays } from './briefingRoomHost';

/**
 * MODERATION-CORE (W10 phase 1, LATER 1682; the owner's requirement of 2026-11-28: each act shown to the player live AND
 * once at the next login, "like the server release messages", with the reason and the time; product track, a browser
 * adaptation -- no original): the page's side of a moderation message. Both carriers -- the signed-in poll's `modMessages`
 * (`withModMessages`) and a sign-in's `messages` (`connectHost`'s `AccountRequestOptions.modMessages`) -- end in the page's
 * one toast for an operator's say (`./operatorToast`, OA-3), as a say of its own (`modMessageSay`): central tells each
 * message once on each carrier, and the toast remembers each id it closed for the tab.
 */

/** Which carrier told the message: the signed-in poll (`live`) or a sign-in's answer (`login`). */
export type ModMessageCarrier = 'live' | 'login';

/**
 * The toast's say for a message: a negative id, so it never meets an operator say's (central's say ids are positive),
 * and one of its own per carrier -- `-2 * id` live, `-2 * id - 1` at a sign-in (the review's F2: the toast remembers each
 * id it closed for the tab, so one id for both would hide the sign-in's copy the owner asked for once the live one was
 * closed); the warn accent (severity 1); the words `@s2u/ui`'s `moderationWords`; no end of its own (central tells it once).
 */
export function modMessageSay(m: ModerationMessage, zone: ZoneOffset, carrier: ModMessageCarrier): Say {
  return { kind: 'say', id: carrier === 'live' ? -2 * m.id : -2 * m.id - 1, severity: 1, text: moderationWords(m, zone), until: Number.MAX_SAFE_INTEGER };
}

/** The transport with its poll's reply passed on unchanged and its `modMessages` handed to `told` first (as `withSays`). */
export function withModMessages(t: BriefingRoomTransport, told: (list: readonly ModerationMessage[], ticket: string) => void): BriefingRoomTransport {
  const poll = t.chatLines;
  if (!poll) return t;
  return {
    ...t,
    chatLines: (ticket) => poll.call(t, ticket).then((r) => {
      if (r !== null && typeof r === 'object' && !Array.isArray(r)) {
        const list = (r as ChatLinesReplyWithSays).modMessages;
        if (list && list.length > 0) told(list, ticket);
      }
      return r;
    }),
  };
}
