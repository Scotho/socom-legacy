import { describe, expect, it } from 'vitest';
import {
  CHAT_PRINTABLE_ADAPTATION, ChatRateLimit, ROUND_CHAT_RATE_ADAPTATION, chatCut, gameChatReaches, gameChatScope, roundChatReaches, type GameChatSide, type RoundChatSeat,
} from '../src/gameChat';
import * as central from '../../central/src/chat';

/**
 * ROUND-CHAT (V21.R15a; plan `docs/plans/2026-11-13-round-chat.md`, RC.R1; product track, a browser adaptation beside
 * OT.R48 with no original): the round's rule for a line, decided by the server from the sender's and each receiver's side
 * and life and the `/team` flag, and the per-seat rate limit every relay applies. Outside a round the original's scope
 * (`gameChatScope` / `gameChatReaches`, research 266 §3.1) is untouched; the relays' own tests hold that.
 */

type Kind = 'living' | 'dead' | 'spectator';
type Receiver = 'livingSame' | 'livingEnemy' | 'deadSame' | 'deadEnemy' | 'spectator';
const RECEIVERS: readonly Receiver[] = ['livingSame', 'livingEnemy', 'deadSame', 'deadEnemy', 'spectator'];

const other = (side: 'seal' | 'terrorist'): 'seal' | 'terrorist' => (side === 'seal' ? 'terrorist' : 'seal');
const senderOf = (kind: Kind, side: 'seal' | 'terrorist'): RoundChatSeat =>
  kind === 'spectator' ? { side: null, alive: false } : { side, alive: kind === 'living' };
const receiverOf = (r: Receiver, side: 'seal' | 'terrorist'): RoundChatSeat => {
  switch (r) {
    case 'livingSame': return { side, alive: true };
    case 'livingEnemy': return { side: other(side), alive: true };
    case 'deadSame': return { side, alive: false };
    case 'deadEnemy': return { side: other(side), alive: false };
    case 'spectator': return { side: null, alive: false };
  }
};

/**
 * V21.R15a's table, row by row. For a spectator sender "same" and "enemy" are the side the row is run under and the
 * other: a spectator has none, so its two columns read alike.
 */
const TABLE: Record<Kind, Record<'plain' | 'team', readonly boolean[]>> = {
  //                 livingSame livingEnemy deadSame deadEnemy spectator
  living:    { plain: [true,  false, true,  true,  true],  team: [true,  false, true,  false, false] },
  dead:      { plain: [false, false, true,  true,  true],  team: [false, false, true,  false, false] },
  spectator: { plain: [false, false, true,  true,  true],  team: [false, false, false, false, true] },
};

describe('ROUND-CHAT: roundChatReaches, the round\'s rule (V21.R15a)', () => {
  for (const side of ['seal', 'terrorist'] as const) {
    for (const kind of ['living', 'dead', 'spectator'] as const) {
      for (const flag of ['plain', 'team'] as const) {
        it(`a ${kind} sender (${side})'s ${flag} line: ${RECEIVERS.filter((_, i) => TABLE[kind][flag][i]).join(', ') || 'nobody'}`, () => {
          const got = RECEIVERS.map((r) => roundChatReaches(senderOf(kind, side), flag === 'team', receiverOf(r, side)));
          expect(got).toEqual(TABLE[kind][flag]);
        });
      }
    }
  }

  it('a spectator counts as dead whatever its body says: the same answers with alive true', () => {
    for (const team of [false, true]) {
      for (const r of RECEIVERS) {
        expect(roundChatReaches({ side: null, alive: true }, team, receiverOf(r, 'seal'))).toBe(roundChatReaches({ side: null, alive: false }, team, receiverOf(r, 'seal')));
        expect(roundChatReaches(senderOf('living', 'seal'), team, { side: null, alive: true })).toBe(roundChatReaches(senderOf('living', 'seal'), team, { side: null, alive: false }));
      }
    }
  });

  it('over every pair: nothing a dead player or a spectator sends reaches the living; no line from the living to a living enemy', () => {
    const sides: GameChatSide[] = ['seal', 'terrorist', null];
    const seats: RoundChatSeat[] = sides.flatMap((side) => [{ side, alive: true }, { side, alive: false }]);
    const dead = (s: RoundChatSeat): boolean => s.side === null || !s.alive;
    for (const s of seats) for (const r of seats) for (const team of [false, true]) {
      const reaches = roundChatReaches(s, team, r);
      if (dead(s) && !dead(r)) expect(reaches).toBe(false);
      if (!dead(s) && !dead(r) && r.side !== s.side) expect(reaches).toBe(false);
    }
  });

  it('the original\'s rule is untouched: an ALL line reaches everyone, a TEAM line its side or the spectators', () => {
    expect(gameChatReaches(gameChatScope(false, 'seal'), 'terrorist')).toBe(true);
    expect(gameChatReaches(gameChatScope(true, 'seal'), 'terrorist')).toBe(false);
    expect(gameChatReaches(gameChatScope(true, null), null)).toBe(true);
  });

  it('central re-exports the round\'s names from the one shared place', () => {
    expect(central.roundChatReaches).toBe(roundChatReaches);
    expect(central.ChatRateLimit).toBe(ChatRateLimit);
    expect(central.ROUND_CHAT_RATE_ADAPTATION).toBe(ROUND_CHAT_RATE_ADAPTATION);
  });
});

describe('ROUND-CHAT: the per-seat rate limit (ROUND_CHAT_RATE_ADAPTATION, an adaptation)', () => {
  it('is 5 lines in any 10 s', () => {
    expect(ROUND_CHAT_RATE_ADAPTATION).toEqual({ lines: 5, perMs: 10_000 });
  });

  it('drops the lines over the limit; a refused line is not counted; the window slides', () => {
    const limit = new ChatRateLimit<number>();
    expect([0, 1, 2, 3, 4].map((t) => limit.take(7, t))).toEqual([true, true, true, true, true]);
    expect(limit.take(7, 5)).toBe(false);                     // the sixth in the window
    expect(limit.take(7, 9_999)).toBe(false);                 // the first (t 0) still inside
    expect(limit.take(7, 10_000)).toBe(true);                 // t 0 has left the window: one place
    expect(limit.take(7, 10_000)).toBe(false);                // 1, 2, 3, 4 and 10 000 fill it again
    expect(limit.take(7, 10_004)).toBe(true);                 // 1..4 gone: four places
    expect(limit.take(7, 10_004)).toBe(true);
  });

  it('is per seat: one seat\'s flood leaves another\'s lines alone; a forgotten seat starts afresh', () => {
    const limit = new ChatRateLimit<number>({ lines: 2, perMs: 1_000 });
    expect([limit.take(1, 0), limit.take(1, 0), limit.take(1, 0)]).toEqual([true, true, false]);
    expect([limit.take(2, 0), limit.take(2, 0)]).toEqual([true, true]);
    limit.forget(1);
    expect(limit.take(1, 1)).toBe(true);
  });
});

/**
 * R4P-324 (web research 263 §3a): the one cut every relay applies -- central's chat service and bridge, the match
 * process's game (`game.ts`) and the Forge's (`forgeGame.ts`) -- admits r0004 Censor's 0xb2 (`#` + 0xb2 for a typed
 * `#C`, 0x00311fc0) and nothing else past printable ASCII.
 */
describe('R4P-324: chatCut, the match process\'s and central\'s one cut, admits U+00B2 alone', () => {
  it('keeps 0xb2 in a round\'s line; 0xb3, 0xe9, DEL and a surrogate pair still "?"; central re-exports the same function', () => {
    expect(chatCut('#\u00b2abc push')).toBe('#\u00b2abc push');
    expect(chatCut('\u00b3\u00e9\x7f\u{1f600}')).toBe('?????');
    expect(CHAT_PRINTABLE_ADAPTATION).toBe('outside 0x20-0x7e becomes ?, but 0xb2, which r0004 Censor writes for a typed #C');
    expect(central.chatCut).toBe(chatCut);
  });
});
