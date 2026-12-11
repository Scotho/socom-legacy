import { describe, expect, it } from 'vitest';
import type { ServerEvent } from '../src/net/protocol';
import { gameValves } from '../src/gameValves';

describe('the game valves fed from the room', () => {
  // The bug of 2026-11-13: `RoomEvents.reset` (a match's close) emits a welcome that carries nothing; the feed threw on
  // it, and the close, whose reset it was, stopped part way (its sound left running).
  it("takes a reset's bare welcome without throwing: back to no room", () => {
    const set = new Map<string, number>();
    const feed = gameValves((n, v) => { set.set(n, v); });
    expect(() => feed({ type: 'welcome' } as Extract<ServerEvent, { type: 'welcome' }>)).not.toThrow();
    expect(set.get('player_team')).toBe(16);
    expect(set.get('mp_round_count')).toBe(0);
    expect(set.get('killcount')).toBe(0);
  });

  it("writes the round's clock, the wins and the winner under the game's own names and numbers", () => {
    const set = new Map<string, number>();
    const feed = gameValves((n, v) => { set.set(n, v); });
    feed({ type: 'roundStart', round: 3, seconds: 300, wins: { seal: 1, terrorist: 1 }, rounds: 11, epoch: 0, startTick: 0 });
    expect(set.get('mp_timer')).toBe(1);
    expect(set.get('mp_round_count')).toBe(2);
    expect(set.get('mp_max_rounds')).toBe(11);
    expect(set.get('mp_score00')).toBe(1);
    feed({ type: 'timeExpired' });
    expect(set.get('mp_timer')).toBe(0);
    feed({ type: 'eliminated', winner: 'terrorist' } as Extract<ServerEvent, { type: 'eliminated' }>);
    expect(set.get('mp_winner')).toBe(8);
  });

  // LATER 1772 (MP-WINNER-ROUND-RESET): StartMultiplayerRound sets `mp_winner` = 64 at each round's start in both builds
  // (r0001 `FUN_002a6c50` D:L149141-149145; r0004 0x2a8390 D4:L157421-157425), so no round's script reads the last
  // round's winner.
  it("a round's start writes mp_winner 64: round 2's script never sees round 1's winner", () => {
    const set = new Map<string, number>();
    const feed = gameValves((n, v) => { set.set(n, v); });
    feed({ type: 'roundStart', round: 1, seconds: 300, wins: { seal: 0, terrorist: 0 }, rounds: 11, epoch: 0, startTick: 0 });
    expect(set.get('mp_winner')).toBe(64);
    feed({ type: 'eliminated', winner: 'seal' } as Extract<ServerEvent, { type: 'eliminated' }>);
    feed({ type: 'roundOver', winner: 'seal', wins: { seal: 1, terrorist: 0 }, round: 1 } as unknown as Extract<ServerEvent, { type: 'roundOver' }>);
    expect(set.get('mp_winner')).toBe(0);
    feed({ type: 'roundStart', round: 2, seconds: 300, wins: { seal: 1, terrorist: 0 }, rounds: 11, epoch: 1, startTick: 0 });
    expect(set.get('mp_winner')).toBe(64);
  });

  // LATER 1772, the controller's second read: a joiner's welcome sets it too -- 64 in a round not yet decided (an unset
  // valve reads 0, the SEALs: `WorldState.valve`), the decided winner in a decided round's hold.
  it("a welcome writes mp_winner 64 in a round not decided, the winner's number in a decided one", () => {
    for (const [decided, want] of [[undefined, 64], [{ winner: 'seal', reason: 'rescue' }, 0], [{ winner: 'terrorist', reason: 'elimination' }, 8]] as const) {
      const set = new Map<string, number>();
      const feed = gameValves((n, v) => { set.set(n, v); });
      feed({ type: 'welcome', id: 1, team: 'seal', players: [], round: 2, rounds: 11, rules: 'classic', ...(decided ? { decided } : {}) } as unknown as Extract<ServerEvent, { type: 'welcome' }>);
      expect(set.get('mp_winner'), JSON.stringify(decided ?? null)).toBe(want);
    }
  });
});
