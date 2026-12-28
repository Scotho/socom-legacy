import { describe, expect, it } from 'vitest';
import { Lobby } from '../src/net/lobby';
import type { Team } from '../src/net/protocol';

/**
 * HS-033 (product track, SEAT_CLAIM_ADAPTATION): the roster's part of the waiting line -- the places owed to players on
 * their way back, the ranks kept over a map change (`enter`), a member held with no page (`away`), and the line served
 * when what held it back is gone (`serve`).
 */
describe('Lobby: the waiting line and the places owed', () => {
  const NONE = { seal: 0, terrorist: 0 };
  function lobby(players: number, watchers: number, maxPlayers = 4) {
    const line = { due: { ...NONE } as Record<Team, number>, back: new Set<number>(), gone: new Set<number>(), cpus: 0 };
    const l = new Lobby({ maxPlayers, line: { owed: () => line.due, ahead: (rank) => [...line.back].filter((r) => r < rank).length, away: (id) => line.gone.has(id), yielding: () => line.cpus } });
    for (let i = 1; i <= players; i++) l.join(i, `p${i}`);
    for (let i = 0; i < watchers; i++) l.join(101 + i, `w${i}`, Math.random, true);
    return { l, line };
  }

  it('an owed place is no open seat and no claim\'s; `serve` gives it once it is owed no more', () => {
    const { l, line } = lobby(3, 1);
    line.due = { seal: 0, terrorist: 1 };
    expect(l.openSeats()).toBe(0);
    expect(l.enlist(101)).toEqual([{ kind: 'queue', id: 101, position: 1 }]);
    expect(l.serve()).toEqual([]);
    line.due = { ...NONE };
    expect(l.serve()).toEqual([{ kind: 'reserved', id: 101, team: expect.any(String) }]);
  });

  it('an owed place counts on its side: the claim is given the other', () => {
    const { l, line } = lobby(0, 1, 16);
    for (let i = 1; i <= 14; i++) l.join(i, `p${i}`);
    expect(l.teamCounts()).toEqual({ seal: 7, terrorist: 7 });
    line.due = { seal: 0, terrorist: 1 };
    expect(l.enlist(101)).toEqual([{ kind: 'reserved', id: 101, team: 'seal' }]);
  });

  it('`enter` stands each by his rank, before a claim made since; the rank follows a takeover and ends with a withdraw', () => {
    const { l } = lobby(4, 4);
    l.enlist(104);
    expect(l.enter(102, 1)).toEqual([{ kind: 'queue', id: 102, position: 1 }, { kind: 'queue', id: 104, position: 2 }]);
    l.rekey(102, 112);
    l.enter(101, 0);
    l.enter(103, 2);
    expect([101, 112, 103, 104].map((id) => l.queuePosition(id))).toEqual([1, 2, 3, 4]);
    expect(l.enlisted(101)).toBe(true);
    l.withdraw(101);
    l.enlist(101);
    expect(l.queuePosition(101)).toBe(4);
    expect(l.enter(1, 0)).toEqual([]);                                   // a player: nothing
  });

  it('a playing joiner queued at the back is moved to his rank', () => {
    const { l } = lobby(4, 1);
    l.enlist(101);
    l.join(5, 'p5');
    l.enter(5, 0);
    expect([l.queuePosition(5), l.queuePosition(101), l.enlisted(5)]).toEqual([1, 2, false]);
  });

  it('one ranked ahead still on his way: the free place waits for him, and no seat is open', () => {
    const { l, line } = lobby(3, 2);
    line.back.add(0);
    l.enter(102, 1);
    expect(l.serve()).toEqual([]);
    expect(l.openSeats()).toBe(0);
    line.back.clear();
    l.enter(101, 0);
    expect(l.serve()).toEqual([{ kind: 'reserved', id: 101, team: expect.any(String) }, { kind: 'queue', id: 102, position: 1 }]);
  });

  it('more places free than those on their way back ahead of him need: he has one at once, theirs are kept', () => {
    const { l, line } = lobby(2, 3);
    line.back.add(0);
    l.enter(102, 1);
    l.enter(103, 2);
    expect(l.serve()).toEqual([{ kind: 'reserved', id: 102, team: expect.any(String) }, { kind: 'queue', id: 103, position: 1 }]);
    expect(l.serve()).toEqual([]);                                       // the place left is the first's
    line.back.clear();
    l.enter(101, 0);
    expect(l.serve()).toEqual([{ kind: 'reserved', id: 101, team: expect.any(String) }, { kind: 'queue', id: 103, position: 1 }]);
  });

  it('a place owed to a lost player is none of those free', () => {
    const { l, line } = lobby(2, 2);
    line.back.add(0);
    line.due = { seal: 1, terrorist: 0 };
    l.enter(102, 1);
    expect(l.serve()).toEqual([]);
  });

  it('CPUs\' places count as free ones: of a full lobby\'s line as many may have one as are left beyond those ahead', () => {
    const { l, line } = lobby(4, 3);
    line.back.add(0);
    l.enter(102, 1);
    l.enter(103, 2);
    line.cpus = 1;
    expect([l.mayTake(102), l.mayTake(103)]).toEqual([false, false]);
    line.cpus = 2;
    expect([l.mayTake(102), l.mayTake(103)]).toEqual([true, false]);
    line.cpus = 3;
    expect([l.mayTake(102), l.mayTake(103)]).toEqual([true, true]);
  });

  it('a member held with no page is passed over and keeps his place', () => {
    const { l, line } = lobby(4, 1);
    l.join(5, 'p5');
    l.enlist(101);
    line.gone.add(5);
    expect(l.leave(1)).toContainEqual({ kind: 'reserved', id: 101, team: expect.any(String) });
    expect([l.queuePosition(5), l.member(5)?.role]).toEqual([1, 'spectator']);
    l.leave(2);
    expect(l.openSeats()).toBe(1);
    line.gone.clear();
    expect(l.serve()).toEqual([{ kind: 'promoted', id: 5, team: expect.any(String) }]);
  });

  it('a player back on his kept side behind the CPUs is seated past a line that must wait', () => {
    const { l, line } = lobby(4, 1);
    l.enlist(101);
    line.due = { seal: 1, terrorist: 1 };
    l.join(5, 'p5', Math.random, false, undefined, 'seal', { seal: 2, terrorist: 2 });
    expect(l.queuedSide(5)).toBe('seal');
    expect(l.leave(1)).toContainEqual({ kind: 'promoted', id: 5, team: 'seal' });
    expect(l.queuePosition(101)).toBe(1);
  });
});
