import { describe, expect, it } from 'vitest';
import type { ServerEvent } from '../../viewer/src/sim';
import type { ScoreRow } from '../../viewer/src/net/protocol';
import { matchRecording, type RoomStreamSource } from '../src/stats/matchRecord';

/**
 * LATER 1974 ASSIST-SCORE-PLUS-ONE (the owner's intentional divergence, R427 / MISSION OT.R186; simulation track): the room
 * pays an assist's +1 to the seats the match record credits at that death, read through `assistersAt(victim, killer)` --
 * ONE decision (`MatchRecorder.died`), never a second rule: every seat `assistersAt` names for a death is a seat whose
 * `assistsOf` count that death raised, and no other. The answer is for the death the record handled last (the room asks
 * right after its `kill` broadcast, which the record observes synchronously: `Room.broadcast` -> `opts.recorder.event`);
 * another death's pair, or one never handled, answers none. A seat is answered by its room id NOW (a takeover's new id),
 * a seat gone answers nothing. Before the record is live (SA-7a: no record kept or sent) it answers none, as `assistsOf`
 * answers null. Seats and accounts invented; no game data.
 */

const row = (id: number, team: 'seal' | 'terrorist'): ScoreRow => ({
  id, name: `n${id}`, team, kills: 0, deaths: 0, score: 0, alive: true, ping: 0, roundKills: 0, roundDeaths: 0, roundScore: 0,
});
const score = (rows: ScoreRow[]): ServerEvent => ({ type: 'score', rows, timeLeft: null, spectators: [], wins: { seal: 0, terrorist: 0 } });
const roundStart = (round: number): ServerEvent => ({ type: 'roundStart', round, seconds: 60, wins: { seal: 0, terrorist: 0 }, rounds: 3, epoch: 0, startTick: 0 });
const kill = (killer: number | null, victim: number): ServerEvent => ({ type: 'kill', killer, victim, weapon: 'm4a1', how: 'weapon', clip: null, cause: 5 });
const spawn = (id: number): ServerEvent => ({ type: 'spawn', id, at: [0, 0, 0], yaw: 0, after: 0 } as ServerEvent);

type Seat = { id: number; name: string; team: 'seal' | 'terrorist'; bot?: boolean };
/** Seats 1, 3 (SEALs: A and B) and 2, 4 (Terrorists: V and his mate T); accounts 101-104 unless `alias` says otherwise. */
const SEATS: Seat[] = [
  { id: 1, name: 'A', team: 'seal' }, { id: 2, name: 'V', team: 'terrorist' }, { id: 3, name: 'B', team: 'seal' }, { id: 4, name: 'T', team: 'terrorist' },
];

/** `trap`: armed, the next `accountOf` throws once (the review's F3: a decision that fails). */
function fake(o: { live?: boolean; gone?: Set<number>; alias?: Map<number, string>; seats?: Seat[]; trap?: { armed: boolean } } = {}) {
  const gone = o.gone ?? new Set<number>(), alias = o.alias ?? new Map<number, string>();
  let seats = o.seats ?? SEATS;
  const source: RoomStreamSource = {
    game: 7, match: () => ({ serial: 1, startedAt: 1_000 }), map: () => 'MP72', gameType: () => 2,
    settings: () => ({ roundSeconds: 60, maxRounds: 3, friendlyFire: true, maxPlayers: 8, teamSize: 8, eqLimit: 0 }),
    lobbyName: () => 'Lobby', host: () => '101',
    accountOf: (id) => {
      if (o.trap?.armed) { o.trap.armed = false; throw new Error("the source's own trouble"); }
      return gone.has(id) ? null : alias.get(id) ?? String(100 + id);
    },
    seats: () => seats, now: () => 9_000,
  };
  const rec = matchRecording(source, () => undefined, () => o.live ?? true);
  const ev = (tick: number, e: ServerEvent): void => rec.stream.event(tick, e);
  ev(1_000, roundStart(1)); rec.onRoundStart(1); ev(1_000, score(SEATS.map((s) => row(s.id, s.team))));
  /** The match count of each seat id's assists now. */
  const counts = (ids: readonly number[]): number[] => ids.map((id) => rec.assistsOf(id)?.match ?? -1);
  return { rec, ev, counts, setSeats: (s: Seat[]) => { seats = s; } };
}

describe('LATER 1974: assistersAt is the match record\'s own assist decision, for the death just handled', () => {
  it('A and B hit V, B kills: assistersAt(V, B) is [A] -- exactly the seat whose assist count the death raised', () => {
    const f = fake();
    f.rec.combatApplied(1, 2, 30);
    f.rec.combatApplied(3, 2, 70);
    const before = f.counts([1, 2, 3, 4]);
    f.ev(1_100, kill(3, 2));
    const after = f.counts([1, 2, 3, 4]);
    expect(f.rec.assistersAt(2, 3)).toEqual([1]);
    expect(after.map((n, i) => n - before[i]!)).toEqual([1, 0, 0, 0]);   // the one count raised is A's
  });

  it('two assisters, one death: both named once each, and the killer never; their counts each +1', () => {
    const f = fake({ seats: [...SEATS, { id: 5, name: 'C', team: 'seal' }] });
    f.ev(1_000, score([...SEATS, { id: 5, name: 'C', team: 'seal' as const }].map((s) => row(s.id, s.team))));
    f.rec.combatApplied(1, 2, 10); f.rec.combatApplied(5, 2, 10); f.rec.combatApplied(3, 2, 80); f.rec.combatApplied(1, 2, 5);
    f.ev(1_100, kill(3, 2));
    expect([...f.rec.assistersAt(2, 3)].sort((a, b) => a - b)).toEqual([1, 5]);
    expect(f.counts([1, 3, 5])).toEqual([1, 0, 1]);
  });

  it('no assister (only the killer hit him): none; a death never handled, or another pair, answers none', () => {
    const f = fake();
    f.rec.combatApplied(3, 2, 100);
    f.ev(1_100, kill(3, 2));
    expect(f.rec.assistersAt(2, 3)).toEqual([]);
    expect(f.rec.assistersAt(4, 3)).toEqual([]);                        // V's mate never died
    expect(f.counts([1, 3])).toEqual([0, 0]);
  });

  it('the answer is the LAST death\'s: a second death answers its own, never the first\'s; the first pair asked after it answers none', () => {
    const f = fake();
    f.rec.combatApplied(1, 2, 30);
    f.ev(1_100, kill(3, 2));                                             // A assists V's death
    expect(f.rec.assistersAt(2, 3)).toEqual([1]);
    f.rec.combatApplied(3, 4, 30);
    f.ev(1_200, kill(1, 4));                                             // B assists T's death
    expect(f.rec.assistersAt(4, 1)).toEqual([3]);
    expect(f.rec.assistersAt(2, 3)).toEqual([]);
    expect(f.counts([1, 3])).toEqual([1, 1]);
  });

  it('the life ends at the death: V respawned and killed again with no new hit from A answers none', () => {
    const f = fake();
    f.rec.combatApplied(1, 2, 30);
    f.ev(1_100, kill(3, 2));
    f.ev(1_150, spawn(2));
    f.rec.combatApplied(3, 2, 100);
    f.ev(1_200, kill(3, 2));
    expect(f.rec.assistersAt(2, 3)).toEqual([]);
    expect(f.counts([1])).toEqual([1]);
  });

  it('a fall or a teamkill credits the count as before (the record\'s rule is untouched); assistersAt names the same seats', () => {
    const f = fake();
    f.rec.combatApplied(1, 2, 30);
    f.ev(1_100, kill(null, 2));                                          // a fall: every enemy who hurt him
    expect(f.rec.assistersAt(2, 2)).toEqual([]);                         // the room never asks for a fall; a wrong pair is none
    expect(f.counts([1])).toEqual([1]);
    f.rec.combatApplied(1, 4, 30);
    f.ev(1_200, kill(2, 4));                                             // V kills his own mate T: A's hit counts (no side check at the death)
    expect(f.rec.assistersAt(4, 2)).toEqual([1]);                        // the room asks only at an ENEMY kill (Room.kill): no +1 here
    expect(f.counts([1])).toEqual([2]);
  });

  it('a takeover: A hit under room id 1, then sat again as id 5 (one account) -- answered by id 5, the seat\'s id now', () => {
    const gone = new Set<number>(), alias = new Map<number, string>();
    const f = fake({ gone, alias });
    f.rec.combatApplied(1, 2, 30);
    gone.add(1); alias.set(5, '101');
    f.setSeats([{ id: 5, name: 'A', team: 'seal' }, ...SEATS.filter((s) => s.id !== 1)]);
    f.ev(1_100, kill(3, 2));
    expect(f.rec.assistersAt(2, 3)).toEqual([5]);
    expect(f.rec.assistsOf(5)?.match).toBe(1);
  });

  it('an assister gone from the room (no seat now, his id not his any more): his count is kept, but no room id is answered', () => {
    const gone = new Set<number>();
    const f = fake({ gone });
    f.rec.combatApplied(1, 2, 30);
    gone.add(1);
    f.setSeats(SEATS.filter((s) => s.id !== 1));
    f.ev(1_100, kill(3, 2));
    expect(f.rec.assistersAt(2, 3)).toEqual([]);
  });

  it('SA-7a: before the record is live (neither kept nor sent) the wrapper answers none, as assistsOf answers null', () => {
    const f = fake({ live: false });
    f.rec.combatApplied(1, 2, 30);
    f.ev(1_100, kill(3, 2));
    expect(f.rec.assistsOf(1)).toBeNull();
    expect(f.rec.assistersAt(2, 3)).toEqual([]);
  });

  it('over a run of deaths the count each seat gained equals the times assistersAt named it (one count, one answer)', () => {
    const f = fake();
    const named = new Map<number, number>();
    const deaths: [number, number, [number, number][]][] = [
      [2, 3, [[1, 20], [3, 80]]], [4, 1, [[3, 10], [1, 90]]], [2, 1, [[3, 5], [1, 95]]], [4, 3, [[3, 100]]],
    ];
    let tick = 1_100;
    for (const [victim, killer, hits] of deaths) {
      f.ev(tick++, spawn(victim));
      for (const [a, h] of hits) f.rec.combatApplied(a, victim, h);
      f.ev(tick++, kill(killer, victim));
      for (const id of f.rec.assistersAt(victim, killer)) named.set(id, (named.get(id) ?? 0) + 1);
    }
    expect(f.counts([1, 2, 3, 4])).toEqual([1, 2, 3, 4].map((id) => named.get(id) ?? 0));
    expect(f.counts([1, 3])).toEqual([1, 2]);
  });
});

describe('LATER 1974 review: assistersAt answers no stale death and no reused CPU id', () => {
  it('F3: a decision that throws at the second death answers none -- never the death before it, the same pair', () => {
    const trap = { armed: false };
    const f = fake({ trap });
    f.rec.combatApplied(1, 2, 30);
    f.ev(1_100, kill(3, 2));
    expect(f.rec.assistersAt(2, 3)).toEqual([1]);
    f.ev(1_150, spawn(2));
    f.rec.combatApplied(1, 2, 30);
    trap.armed = true;
    f.ev(1_200, kill(3, 2));                                             // the decision's seatOf throws (the stream contains it)
    expect(trap.armed, 'the decision met the trap').toBe(false);
    expect(f.rec.assistersAt(2, 3)).toEqual([]);
  });

  it("F2: a CPU's assist is answered by its id while a CPU sits there, never by a human later seated at that reused id", () => {
    const withCpu: Seat[] = [...SEATS, { id: 5, name: 'CPU', team: 'seal', bot: true }];
    const f = fake({ seats: withCpu });
    f.ev(1_000, score([...SEATS.map((s) => row(s.id, s.team)), { ...row(5, 'seal'), bot: true }]));
    f.rec.combatApplied(5, 2, 30);
    f.ev(1_100, kill(3, 2));
    expect(f.rec.assistersAt(2, 3)).toEqual([5]);                        // the CPU still seated: its id
    f.rec.combatApplied(5, 4, 30);                                       // the CPU hurts T, then leaves
    f.setSeats([...SEATS, { id: 5, name: 'H', team: 'seal' }]);          // a human (account 105) handed the free id 5
    f.ev(1_200, kill(3, 4));
    expect(f.rec.assistersAt(4, 3)).toEqual([]);                         // the CPU's assist pays nobody now
  });
});
