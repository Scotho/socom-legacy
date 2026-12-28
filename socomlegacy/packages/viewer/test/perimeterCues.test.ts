// @vitest-environment node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { parseAnimSets, type EffectProgram } from '@s2u/scene';
import type { StreamPlay } from '../src/audio';
import { perimeterCues, perimeterCuesFromArchive, stopAfter, stopOf, type PerimeterCue } from '../src/perimeterCues';
import { RoundAudio } from '../src/roundAudio';
import type { RoundCues } from '../src/roundCues';

/**
 * LATER 2303 (LANE SUJO-FINISH item (c); SIMULATION track, what the page posts and plays; a reading off the disc,
 * pending review): the breach maps' 'PERIMETER BREACHED' watchers. Read off the disc's `objectives` (MZANIM.ZAR, through
 * `parseAnimSets` and `decodeEffectProgram`): MP61's `music1`..`music6`, MP62's and MP73's `music1`..`music3` -- each a
 * sequence started with the animation (activation 1) that loops while its `set_accessN` is 0, then plays a voice, a
 * music cue and the line PERIMETER BREACHED (scale 0.7), and stops itself: once a round, on every console. `start`,
 * `bomb_timer` and `breach_success` stop them -- every path that decides a breach round -- so none sounds once the round
 * is decided. Pinned: the shape rule on a hand-built program, `RoundAudio`'s once-a-round, never-decided play, and the
 * twelve watchers of the 22 maps (the dev disc; skipped without it).
 */

type Op = Record<string, unknown> & { op: string };
const program = (sequences: { name: string; activation?: number; ops: Op[] }[]): EffectProgram =>
  ({ name: 'objectives', sequences: sequences.map((s) => ({ name: s.name, activation: s.activation ?? 1, ops: s.ops })) }) as unknown as EffectProgram;
const watcher = (n: number, voice: string, music: string): { name: string; ops: Op[] } => ({
  name: `music${n}`,
  ops: [
    { op: 'while', forever: false, conditions: [{ kind: 'valve', valve: `set_access${n}`, operation: 2, operand: 0 }] },
    { op: 'endWhile' },
    { op: 'sound', sound: voice, node: 0, volume: 1, flags: 128, newPlay: true },
    { op: 'sound', sound: music, node: 0, volume: 1, flags: 2176, newPlay: false },
    { op: 'message', text: 'PERIMETER BREACHED', locId: null, scale: 0.7 },
    { op: 'stopSequence', sequence: `music${n}` },
  ],
});

describe('perimeterCues: the valve watchers of a map\'s objectives (the shape rule)', () => {
  it('a watcher: its valve, its voice and music (the slot by the sound flags) and its line; the sequences that stop it', () => {
    const p = program([
      watcher(1, '^PH_0031', 'MUS_MP_BREACH_1'),
      { name: 'breach_success', ops: [{ op: 'while', forever: false, conditions: [{ kind: 'valve', valve: 'mp_winner', operation: 1, operand: 8 }] }, { op: 'endWhile' }, { op: 'stopSequence', sequence: 'music1' }, { op: 'wait', seconds: 2, frames: null }] },
    ]);
    expect(perimeterCues(p).map(({ afterBomb: _, afterDecision: __, ...c }) => c)).toEqual<PerimeterCue[]>([{
      sequence: 'music1', valve: 'set_access1', stoppedBy: ['breach_success'],
      steps: [{ sound: '^PH_0031', slot: false }, { sound: 'MUS_MP_BREACH_1', slot: true }, { message: 'PERIMETER BREACHED', locId: null, scale: 0.7 }],
    }]);
  });

  it('not a watcher: a body that waits, sets a valve or calls (escort_success\'s shape), a forever loop, a two-condition loop, a sequence not started with the animation', () => {
    const body = watcher(2, '^PH_0032', 'MUS_MP_BREACH_2').ops;
    expect(perimeterCues(program([
      { name: 'escort_success', ops: [body[0]!, body[1]!, { op: 'message', text: 'SEALS VICTORIOUS!', locId: null, scale: 0.9 }, { op: 'wait', seconds: 2, frames: null }] },
      { name: 'forever', ops: [{ op: 'while', forever: true, conditions: [] }, { op: 'endWhile' }, body[4]!] },
      { name: 'two', ops: [{ op: 'while', forever: false, conditions: [{ kind: 'valve', valve: 'a', operation: 2, operand: 0 }, { kind: 'valve', valve: 'b', operation: 2, operand: 0 }] }, { op: 'endWhile' }, body[4]!] },
      { ...watcher(3, '^PH_0033', 'MUS_MP_BREACH_3'), activation: 2 },
    ]))).toEqual([]);
  });
});

function recorder() {
  const now = { t: 0 }, calls: string[] = [], posted: string[] = [];
  return {
    now, calls, posted,
    out: {
      music: (n: string): StreamPlay => { calls.push(`${now.t} music ${n}`); return 'played'; },
      voice: (n: string): StreamPlay => { calls.push(`${now.t} voice ${n}`); return 'played'; },
      stopMusic: (): void => undefined,
    },
    post: (text: string, scale: number): void => { posted.push(`${now.t} ${text} ${scale}`); },
  };
}

describe('RoundAudio.perimeter: a breach\'s watcher, once a round, never in a decided round', () => {
  const cues = perimeterCues(program([watcher(1, '^PH_0031', 'MUS_MP_BREACH_1'), watcher(2, '^PH_0032', 'MUS_MP_BREACH_2')]));

  it('the valve\'s watcher plays its voice and music and posts its line at once; a second breach of the same valve plays nothing; another valve plays its own', () => {
    const r = recorder(), a = new RoundAudio(r.out);
    a.setPerimeter(cues);
    a.roundStart('seal', false, 0);
    r.calls.length = 0;
    r.now.t = 40;
    a.perimeter('set_access1', 40, r.post);
    expect(r.calls).toEqual(['40 voice ^PH_0031', '40 music MUS_MP_BREACH_1']);
    expect(r.posted).toEqual(['40 PERIMETER BREACHED 0.7']);
    r.now.t = 41;
    a.perimeter('set_access1', 41, r.post);
    a.perimeter('set_access9', 41, r.post);                 // no watcher of that valve
    expect(r.calls).toHaveLength(2);
    a.perimeter('set_access2', 41, r.post);
    expect(r.calls.slice(2)).toEqual(['41 voice ^PH_0032', '41 music MUS_MP_BREACH_2']);
  });

  it('a decided round plays none (start, bomb_timer and breach_success stop them); the next round plays again', () => {
    const r = recorder(), a = new RoundAudio(r.out);
    a.setPerimeter(cues);
    a.roundStart('terrorist', false, 0);
    a.eliminated('seal', 'terrorist', 10);
    r.calls.length = 0; r.posted.length = 0;
    a.perimeter('set_access1', 12, r.post);
    expect(r.calls).toEqual([]);
    expect(r.posted).toEqual([]);
    a.roundStart('terrorist', false, 100);
    r.calls.length = 0;
    r.now.t = 140;
    a.perimeter('set_access1', 140, r.post);
    expect(r.calls).toEqual(['140 voice ^PH_0031', '140 music MUS_MP_BREACH_1']);
  });

  it('no cues (a map with no watcher, or none set): nothing', () => {
    const r = recorder(), a = new RoundAudio(r.out);
    a.roundStart('seal', false, 0);
    r.calls.length = 0;
    a.perimeter('set_access1', 5, r.post);
    a.setPerimeter(null);
    a.perimeter('set_access1', 6, r.post);
    expect(r.calls).toEqual([]);
  });
});

/**
 * The review's (1) (research 174 s10.11, the stop timing): the stoppers in the disc's shape, cut down (MP61's
 * `objectives`, research 174 s10.11's offsets): `bomb_timer`'s SEAL detonation writes the winner, WAITs 2, then stops the
 * watchers; its Terrorist detonation writes `mp_winner = 8` at once; `defuse`'s defender branch WAITs 3 before
 * `mp_winner = 8`; `breach_success` waits for `mp_winner == 8` and stops them at its head; `start`'s SEAL elimination
 * stops them at once; `switch_timer` (the plant) calls `bomb_timer` and stops none.
 */
const v = (valve: string, operation: number, operand: number) => ({ kind: 'valve', valve, operation, operand });
const AND = { kind: 'operator', operator: 2 };
const stops = (...names: string[]): Op[] => names.map((n) => ({ op: 'stopSequence', sequence: n }));
const set = (valve: string, operand: number): Op => ({ op: 'valve', valve, operation: 11, operand });
const wait = (seconds: number): Op => ({ op: 'wait', seconds, range: 0, frames: null });
const STOPPERS: { name: string; activation?: number; ops: Op[] }[] = [
  { name: 'start', ops: [wait(5), { op: 'while', forever: false, conditions: [v('mission_complete', 2, 0), AND, v('mission_failure', 2, 0)] },
    { op: 'if', conditions: [v('aiteam_08', 2, 0)] }, set('mp_winner', 0), ...stops('music1', 'music2'), { op: 'callSequence', sequence: 'success' },
    { op: 'elseif', conditions: [v('aiteam_00', 2, 0)] }, { op: 'message', text: 'ALL SEALS ELIMINATED', locId: null, scale: 0.7 }, set('mp_winner', 8),
    { op: 'endif' }, { op: 'endWhile' }] },
  { name: 'defuse', activation: 2, ops: [{ op: 'while', forever: false, conditions: [v('mission_complete', 2, 0), AND, v('mission_failure', 2, 0)] },
    { op: 'if', conditions: [v('mp_bomb', 2, 4), AND, v('bomb_owner', 2, 1)] }, ...stops('bomb_timer'), set('mp_winner', 0), wait(3), ...stops('defuse'),
    { op: 'elseif', conditions: [v('mp_bomb', 2, 4), AND, v('bomb_owner', 2, 2)] }, ...stops('bomb_timer'), wait(3), set('mp_winner', 8), ...stops('defuse'),
    { op: 'endif' }, { op: 'endWhile' }] },
  { name: 'switch_timer', ops: [{ op: 'while', forever: true }, { op: 'if', conditions: [v('mp_bomb', 2, 3)] }, ...stops('start'), wait(2),
    { op: 'callSequence', sequence: 'bomb_timer' }, { op: 'callSequence', sequence: 'defuse' }, ...stops('switch_timer'), { op: 'endif' }, { op: 'endWhile' }] },
  { name: 'bomb_timer', ops: [{ op: 'while', forever: true },
    { op: 'if', conditions: [v('mp_bomb', 2, 5), AND, v('bomb_owner', 2, 1)] }, ...stops('start'), set('mp_winner', 0), wait(2), ...stops('music1', 'music2'), ...stops('bomb_timer'),
    { op: 'elseif', conditions: [v('mp_bomb', 2, 5), AND, v('bomb_owner', 2, 2)] }, ...stops('start'), set('mp_winner', 8), wait(2), ...stops('bomb_timer'),
    { op: 'endif' }, { op: 'endWhile' }] },
  { name: 'mission_timer', ops: [wait(5), { op: 'while', forever: false, conditions: [v('mp_timer', 1, 0)] }, { op: 'endWhile' }, set('mp_winner', 8)] },
  { name: 'breach_success', ops: [{ op: 'while', forever: false, conditions: [v('mp_winner', 1, 8)] }, { op: 'endWhile' }, ...stops('music1', 'music2', 'start'), wait(2), set('mp_score08', 1)] },
];
// In the disc's file order (MP61, MP62, MP73 alike): start, defuse, switch_timer, bomb_timer, the watchers, mission_timer,
// breach_success -- each tick steps them in that order (`FUN_00270220` D:L118639-118647, research 106).
const BREACH = program([...STOPPERS.slice(0, 4), watcher(1, '^PH_0031', 'MUS_MP_BREACH_1'), watcher(2, '^PH_0032', 'MUS_MP_BREACH_2'), ...STOPPERS.slice(4)]);

describe('the watchers\' stop timing, as the stoppers run (the review\'s (1))', () => {
  it('stopAfter: a SEAL detonation 2 s on, a Terrorist one at once (breach_success), a defender\'s defuse 3 s on, a SEAL defuse never; eliminations and the time-out at once; a plant never', () => {
    const bomb = (kind: 'bomb_timer' | 'defuse', state: number, owner: number, team: number) =>
      stopAfter(BREACH, kind, { mp_bomb: state, bomb_owner: owner, player_team: team, mission_complete: 0, mission_failure: 0 }, 'music1');
    expect([0, 8, 16].map((t) => bomb('bomb_timer', 5, 1, t))).toEqual([2, 2, 2]);
    expect([0, 8, 16].map((t) => bomb('bomb_timer', 5, 2, t))).toEqual([0, 0, 0]);
    expect([0, 8, 16].map((t) => bomb('defuse', 4, 2, t))).toEqual([3, 3, 3]);
    expect([0, 8, 16].map((t) => bomb('defuse', 4, 1, t))).toEqual([null, null, null]);
    expect(stopAfter(BREACH, 'start', { aiteam_08: 0, aiteam_00: 1 }, 'music2')).toBe(0);
    expect(stopAfter(BREACH, 'start', { aiteam_08: 1, aiteam_00: 0 }, 'music2')).toBe(0);
    expect(stopAfter(BREACH, 'mission_timer', {}, 'music1')).toBe(0);
    expect(stopAfter(BREACH, 'switch_timer', { mp_bomb: 3, bomb_owner: 1, player_team: 0 }, 'music1')).toBeNull();
  });

  it('stopOf (Codex (1)): each stop\'s turn -- a stopper stepped before the watchers (start, bomb_timer) acts before their turn, breach_success after it', () => {
    const v = (state: number, owner: number) => ({ mp_bomb: state, bomb_owner: owner, player_team: 0, mission_complete: 0, mission_failure: 0 });
    expect(stopOf(BREACH, 'bomb_timer', v(5, 1), 'music1')).toEqual({ after: 2, turn: 'before' });
    expect(stopOf(BREACH, 'bomb_timer', v(5, 2), 'music1')).toEqual({ after: 0, turn: 'after' });
    expect(stopOf(BREACH, 'defuse', v(4, 2), 'music1')).toEqual({ after: 3, turn: 'after' });
    expect(stopOf(BREACH, 'defuse', v(4, 1), 'music1')).toBeNull();
    expect(stopOf(BREACH, 'start', { aiteam_08: 0, aiteam_00: 1 }, 'music1')).toEqual({ after: 0, turn: 'before' });
    expect(stopOf(BREACH, 'start', { aiteam_08: 1, aiteam_00: 0 }, 'music1')).toEqual({ after: 0, turn: 'after' });
    expect(stopOf(BREACH, 'mission_timer', {}, 'music1')).toEqual({ after: 0, turn: 'after' });
    const all = <T>(x: T) => ({ 0: x, 8: x, 16: x });
    expect(perimeterCues(BREACH).map((c) => [c.afterBomb, c.afterDecision])).toEqual([1, 2].map(() => [
      { detonated: { seal: all({ after: 2, turn: 'before' }), terrorist: all({ after: 0, turn: 'after' }) }, defused: { seal: {}, terrorist: all({ after: 3, turn: 'after' }) } },
      { sealElimination: all({ after: 0, turn: 'before' }), terroristElimination: all({ after: 0, turn: 'after' }), timeout: all({ after: 0, turn: 'after' }) },
    ]));
  });

  const cuesOf = () => perimeterCues(BREACH);
  it('a barrier before a plant and one after it both play: a plant stops no watcher', () => {
    const r = recorder(), a = new RoundAudio(r.out);
    a.setPerimeter(cuesOf());
    a.roundStart('seal', false, 0);
    r.calls.length = 0;
    a.perimeter('set_access1', 10, r.post);
    expect(r.calls).toEqual(['0 voice ^PH_0031', '0 music MUS_MP_BREACH_1']);
    a.bomb('planted', 'seal', 'seal', 20);
    r.calls.length = 0;
    a.perimeter('set_access2', 25, r.post);
    expect(r.calls).toEqual(['0 voice ^PH_0032', '0 music MUS_MP_BREACH_2']);
  });

  it('a SEAL detonation: a barrier inside its 2 s still plays, one at 2 s does not', () => {
    const r = recorder(), a = new RoundAudio(r.out);
    a.setPerimeter(cuesOf());
    a.roundStart('terrorist', false, 0);
    a.bomb('detonated', 'seal', 'terrorist', 100);
    r.calls.length = 0; r.posted.length = 0;
    r.now.t = 101.9;
    a.perimeter('set_access1', 101.9, r.post);
    r.now.t = 102;
    a.perimeter('set_access2', 102, r.post);
    expect(r.calls).toEqual(['101.9 voice ^PH_0031', '101.9 music MUS_MP_BREACH_1']);
    expect(r.posted).toEqual(['101.9 PERIMETER BREACHED 0.7']);
  });

  it('the defenders\' defuse (Codex (1)): a barrier at its 3 s still plays -- the watchers step before breach_success on that tick -- one after it does not; a SEAL elimination stops them at once', () => {
    const r = recorder(), a = new RoundAudio(r.out);
    a.setPerimeter(cuesOf());
    a.roundStart(null, false, 0);
    a.bomb('defused', 'terrorist', null, 100);
    r.calls.length = 0;
    r.now.t = 103;
    a.perimeter('set_access1', 103, r.post);
    r.now.t = 103.01;
    a.perimeter('set_access2', 103.01, r.post);
    expect(r.calls).toEqual(['103 voice ^PH_0031', '103 music MUS_MP_BREACH_1']);
    const b = recorder(), e = new RoundAudio(b.out);
    e.setPerimeter(cuesOf());
    e.roundStart('seal', false, 0);
    e.eliminated('seal', 'seal', 50);
    b.calls.length = 0;
    e.perimeter('set_access1', 50, b.post);
    expect(b.calls).toEqual([]);
  });
});

describe('the stop on the room\'s simulation tick, not the render\'s clock (Codex C85 (1))', () => {
  it('a defenders\' defuse: a breach on the stop tick (3 s, 180 ticks) plays though the render is 1 ms past; a tick after, not', () => {
    const r = recorder(), a = new RoundAudio(r.out);
    a.setPerimeter(perimeterCues(BREACH));
    let tick = 600;
    a.setPerimeterClock(() => tick);
    a.roundStart('seal', false, 0);
    a.bomb('defused', 'terrorist', 'seal', 10);                // stamped at tick 600
    r.calls.length = 0;
    r.now.t = 13.001;
    a.perimeter('set_access1', 13.001, r.post, 780);            // the stop tick itself: the watchers step first
    a.perimeter('set_access2', 13.001, r.post, 782);            // a snapshot after it
    expect(r.calls).toEqual(['13.001 voice ^PH_0031', '13.001 music MUS_MP_BREACH_1']);
    tick = 0;
  });

  it('a SEAL detonation (bomb_timer before the watchers): a breach on the stop tick does not play, one a snapshot before does', () => {
    const r = recorder(), a = new RoundAudio(r.out);
    a.setPerimeter(perimeterCues(BREACH));
    a.setPerimeterClock(() => 600);
    a.roundStart('seal', false, 0);
    a.bomb('detonated', 'seal', 'seal', 10);
    r.calls.length = 0;
    r.now.t = 11.9;
    a.perimeter('set_access1', 11.9, r.post, 718);
    a.perimeter('set_access2', 11.9, r.post, 720);
    expect(r.calls).toEqual(['11.9 voice ^PH_0031', '11.9 music MUS_MP_BREACH_1']);
  });
});

describe('the eliminations\' and the time-out\'s turn (Codex (1))', () => {
  const cues = (): RoundCues => ({
    map: 'MP61', intro: {}, introRespawn: null, elimination: { seal: {}, terrorist: {} }, timeExpired: [], objective: {},
    decided: { rescue: {}, hostageKills: {}, timeout: { 0: [], 8: [], 16: [] } },
  });
  it('a Terrorist elimination and the time-out (breach_success after the watchers): a barrier on the deciding tick plays, a later one not', () => {
    for (const decide of [(a: RoundAudio) => a.eliminated('terrorist', 'seal', 50), (a: RoundAudio) => { a.decidedBy('timeout', 'seal', 50); }]) {
      const r = recorder(), a = new RoundAudio(r.out);
      a.setCues(cues());
      a.setPerimeter(perimeterCues(BREACH));
      a.roundStart('seal', false, 0);
      decide(a);
      r.calls.length = 0;
      r.now.t = 50;
      a.perimeter('set_access1', 50, r.post);
      r.now.t = 50.01;
      a.perimeter('set_access2', 50.01, r.post);
      expect(r.calls).toEqual(['50 voice ^PH_0031', '50 music MUS_MP_BREACH_1']);
    }
  });
});

describe('the round\'s closure and its valves survive the screens\' stop-all (the review\'s (4))', () => {
  it('Codex\'s test item: a valve breached before a stop-all stays spent though the stop rule alone would let it play again', () => {
    const r = recorder(), a = new RoundAudio(r.out);
    a.setPerimeter(perimeterCues(BREACH));
    a.roundStart('seal', false, 0);
    a.bomb('defused', 'terrorist', 'seal', 100);          // the defenders' defuse: the watchers stand to its 3 s
    r.now.t = 101;
    a.perimeter('set_access1', 101, r.post);
    a.reset();                                              // a stop-all inside that window
    r.calls.length = 0;
    r.now.t = 102;
    a.perimeter('set_access1', 102, r.post);                // spent: not again
    a.perimeter('set_access2', 102, r.post);                // not spent, inside the window: plays
    expect(r.calls).toEqual(['102 voice ^PH_0032', '102 music MUS_MP_BREACH_2']);
  });

  it('decided, then the screens\' reset: a later breach plays nothing; a valve breached before the reset stays breached; the next round plays again', () => {
    const r = recorder(), a = new RoundAudio(r.out);
    a.setPerimeter(perimeterCues(BREACH));
    a.roundStart('seal', false, 0);
    a.perimeter('set_access1', 40, r.post);
    a.reset();                                              // a stop-all inside the round (a seek, a rejoin)
    a.eliminated('terrorist', 'seal', 50);
    a.reset();                                              // the round's screens (`matchSound.ts` frame)
    r.calls.length = 0; r.posted.length = 0;
    a.perimeter('set_access1', 60, r.post);
    a.perimeter('set_access2', 61, r.post);
    expect(r.calls).toEqual([]);
    expect(r.posted).toEqual([]);
    a.roundStart('seal', false, 100);
    r.calls.length = 0;
    r.now.t = 140;
    a.perimeter('set_access2', 140, r.post);
    expect(r.calls).toEqual(['140 voice ^PH_0032', '140 music MUS_MP_BREACH_2']);
  });

  it('the review\'s F1: a page that dropped at the decided hold and rejoins in the next round (a welcome, no roundStart) hears that round\'s breaches', () => {
    const r = recorder(), a = new RoundAudio(r.out);
    a.setPerimeter(perimeterCues(BREACH));
    a.roundStart('seal', false, 0);
    a.perimeter('set_access1', 40, r.post);
    a.eliminated('terrorist', 'seal', 50);
    a.reset();                                              // the dropped connection (`netPage.ts`'s closed socket)
    a.perimeterWelcome();                                   // the rejoin's welcome, round 2 under way
    r.calls.length = 0;
    r.now.t = 200;
    a.perimeter('set_access1', 200, r.post);
    expect(r.calls).toEqual(['200 voice ^PH_0031', '200 music MUS_MP_BREACH_1']);
  });

  it('the review\'s F1: a replay seek back from the decided hold to before a barrier fell hears it fall again', () => {
    const r = recorder(), a = new RoundAudio(r.out);
    a.setPerimeter(perimeterCues(BREACH));
    a.roundStart('seal', false, 0);
    a.perimeter('set_access1', 40, r.post);
    a.eliminated('terrorist', 'seal', 50);
    a.reset();                                              // the seek (`matchActions.ts`)
    a.perimeterWelcome();                                   // the replay's welcome at the target, before the barrier fell
    r.calls.length = 0;
    r.now.t = 40;
    a.perimeter('set_access1', 40, r.post);
    expect(r.calls).toEqual(['40 voice ^PH_0031', '40 music MUS_MP_BREACH_1']);
  });

  it('the review\'s F1: a welcome into a decided hold closes them again (markDecided); a welcome without a reset keeps a decided round closed', () => {
    const r = recorder(), a = new RoundAudio(r.out);
    a.setPerimeter(perimeterCues(BREACH));
    a.roundStart('seal', false, 0);
    a.reset();
    a.perimeterWelcome();
    a.markDecided('other', 'seal');
    r.calls.length = 0;
    a.perimeter('set_access1', 60, r.post);
    expect(r.calls).toEqual([]);
    const b = recorder(), e = new RoundAudio(b.out);
    e.setPerimeter(perimeterCues(BREACH));
    e.roundStart('seal', false, 0);
    e.eliminated('seal', 'seal', 50);
    e.perimeterWelcome();                                   // a welcome with no stop-all before it: still decided
    b.calls.length = 0;
    e.perimeter('set_access1', 60, b.post);
    expect(b.calls).toEqual([]);
  });

  it('F2: a valve spelled in another case is another valve -- the original matches by name exactly (FUN_00351ef0, FUN_002b4e80)', () => {
    const r = recorder(), a = new RoundAudio(r.out);
    a.setPerimeter(perimeterCues(BREACH));
    a.roundStart('seal', false, 0);
    r.calls.length = 0;
    a.perimeter('SET_ACCESS1', 10, r.post);
    expect(r.calls).toEqual([]);
  });
});

const DISC = process.env.SOCOM_DISC;
const RUN = DISC ? resolve(DISC, 'RUN') : '';
describe.skipIf(!DISC || !existsSync(resolve(RUN, 'MP61.ZDB')))(`the 22 maps' perimeter watchers (dev disc${DISC ? '' : ': SOCOM_DISC absent -- skipped'})`, () => {
  it('MP61 six, MP62 and MP73 three, on set_access1..N; no other map any; each stopped by start, bomb_timer and breach_success', () => {
    const found: Record<string, string[]> = {};
    for (const f of readdirSync(RUN).filter((n) => /^MP\d+\.ZDB$/.test(n))) {
      const bytes = new Uint8Array(readFileSync(resolve(RUN, f)));
      const cues = perimeterCuesFromArchive(parseAnimSets(Zar.parse(zdbMember(bytes, parseZdb(bytes), 'MZANIM.ZAR'))));
      for (const c of cues) {
        expect([...c.stoppedBy], `${f} ${c.sequence}`).toEqual(['bomb_timer', 'breach_success', 'start']);
        (found[f.slice(0, -4)] ??= []).push(`${c.sequence} ${c.valve} ${c.steps.map((s) => ('sound' in s ? `${s.slot ? 'music' : 'voice'} ${s.sound}` : 'message' in s ? `line ${s.message} ${s.scale}` : 'wait')).join(', ')}`);
      }
    }
    const line = 'line PERIMETER BREACHED 0.7';
    expect(found).toEqual({
      MP61: [
        `music1 set_access1 voice ^PH_0031, music MUS_MP_BREACH_1, ${line}`,
        `music2 set_access2 voice ^PH_0032, music MUS_MP_BREACH_2, ${line}`,
        `music3 set_access3 voice ^PH_0033, music MUS_MP_BREACH_3, ${line}`,
        `music4 set_access4 voice ^PH_0033, music MUS_MP_BREACH_1, ${line}`,
        `music5 set_access5 voice ^PH_0033, music MUS_MP_BREACH_2, ${line}`,
        `music6 set_access6 voice ^PH_0033, music MUS_MP_BREACH_3, ${line}`,
      ],
      ...Object.fromEntries(['MP62', 'MP73'].map((m) => [m, [
        `music1 set_access1 voice ^PH_0031, music MUS_MP_BREACH_1, ${line}`,
        `music2 set_access2 voice ^PH_0032, music MUS_MP_BREACH_2, ${line}`,
        `music3 set_access3 voice ^PH_0033, music MUS_MP_BREACH_3, ${line}`,
      ]])),
    });
  }, 300_000);
});
