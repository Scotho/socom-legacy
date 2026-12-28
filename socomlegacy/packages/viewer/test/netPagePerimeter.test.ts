// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { HELD_RIFLE, HELD_SIDEARM, type EffectProgram } from '@s2u/scene';
import type { StreamPlay } from '../src/audio';
import { NetPage, type NetPageDeps } from '../src/netPage';
import { pinnedMatchSocket } from '../src/connectHost';
import { NetClient, type WebSocketLike } from '../src/net/client';
import { encodeSnapshot } from '../src/net/codec';
import type { EnvWire, ServerEvent, Team } from '../src/net/protocol';
import { PERIMETER_JOINER_PLACEHOLDER, PERIMETER_TICK_QUANTUM_READING, REJOIN_DEFUSE_MOMENT_PLACEHOLDER, type PerimeterCue } from '../src/perimeterCues';
import type { RemotePlayers } from '../src/remotePlayers';
import { emptyFold, foldedJoin, foldEvent } from '../src/replay/fold';
import { asNetClient, ReplayClient } from '../src/replay/replayClient';
import { BombPage } from '../src/bombPage';
import { JOINER_KEPT_PRESENTATION_READING, replayingKept } from '../src/net/keptEvents';
import { RoomEvents } from '../src/actionWiring';
import { TurretPage } from '../src/turretPage';
import type { ReplayRecord } from '../../match/src/replay/format';
import { roundAudioClock } from '../src/matchSound';
import { ALPHA, BRAVO, body, header } from './replayFixture';
import { RoundAudioHost } from '../src/roundAudioHost';
import { cueNames, type RoundCues } from '../src/roundCues';
import type { SceneProgram } from '../src/sceneHealth';
import type { WalkMode } from '../src/walk';
import type { WorldState } from '../src/worldState';

/**
 * LATER 2303 (LANE SUJO-FINISH item (c), the page's wiring; SIMULATION track; a reading off the disc, pending review):
 * the breach maps' PERIMETER BREACHED watchers (`../src/perimeterCues`, research 174 s10.11) heard on the page. A watcher
 * plays once its valve (`set_accessN`) turns non-zero, whatever set it -- a barrier's death or MP61's Whiskey strike --
 * once a round, not in a decided round, and not for what a joiner's welcome lays (`PERIMETER_JOINER_PLACEHOLDER`).
 *
 * The review's (2) (F1): the fake audio holds ONLY the streams the map's load takes -- `./soundData` reads the round's
 * streams by `cueNames(roundCues)` and `GameAudio` has no other way to a stream -- and answers 'unknown' for any other
 * name, as `GameAudio.streamFor` does. A fake that played any name hid that the watchers' streams were never loaded.
 * The review's (3): the page reads the valve off the room's world as the client accepted it (the snapshot's
 * environment: `PERIMETER_VALVE_NODES_READING`), not off a `sceneDeath` event -- a death alone, which changes no node on
 * the page (its run is presentation, PF.R26), plays nothing, and a strike that opens a barrier with no death plays it.
 *
 * The cues are MP61's as the disc has them (written by hand from research 174 s10.11); the world is a fake holding the
 * two barriers' nodes and their actions' `destroy_accessN` as the disc decodes them (MP61, `perimeterCues.devdisc`).
 */

const all = <T>(x: T) => ({ 0: x, 8: x, 16: x });
const watcher = (n: number, voice: string, music: string): PerimeterCue => ({
  sequence: `music${n}`, valve: `set_access${n}`, stoppedBy: ['bomb_timer', 'breach_success', 'start'],
  // The stops as MP61's disc gives them (`perimeterCues.devdisc.test.ts` pins them on the three maps).
  afterBomb: { detonated: { seal: all({ after: 2, turn: 'before' }), terrorist: all({ after: 0, turn: 'after' }) }, defused: { seal: {}, terrorist: all({ after: 3, turn: 'after' }) } },
  afterDecision: { sealElimination: all({ after: 0, turn: 'before' }), terroristElimination: all({ after: 0, turn: 'after' }), timeout: all({ after: 0, turn: 'after' }) },
  steps: [{ sound: voice, slot: false }, { sound: music, slot: true }, { message: 'PERIMETER BREACHED', locId: null, scale: 0.7 }],
});
const byTeam = <T>(steps: T) => ({ 0: steps, 8: steps, 16: steps });
const MP61: RoundCues = {
  map: 'MP61', intro: byTeam([]), introRespawn: null,
  elimination: { seal: byTeam([]), terrorist: byTeam([]) },
  timeExpired: [], objective: {},
  perimeter: [watcher(1, '^PH_0031', 'MUS_MP_BREACH_1'), watcher(2, '^PH_0032', 'MUS_MP_BREACH_2')],
};

/** `destroy_accessN` as MP61's disc decodes it: IF the context valve == 0, CALL_SEQUENCE access_destroy, the valve = 1. */
const destroyAccess = (n: number): SceneProgram => ({
  search: [0, 0, 0, 0, 0],
  program: {
    name: `destroy_access${n}`, root: 1, nodes: ['NA', `access${n}`, 'good_parts', 'di_good', 'whats_left'],
    sequences: [
      { name: 'NA', activation: 1, ops: [
        { op: 'if', conditions: [{ kind: 'valve', valve: 'NA', operation: 2, operand: 0, context: true }] },
        { op: 'callSequence', sequence: 'access_destroy' },
        { op: 'valve', valve: 'NA', operation: 11, operand: 1, context: true },
        { op: 'endif' },
      ] },
      { name: 'access_destroy', activation: 2, ops: [
        { op: 'active', node: 2, on: false }, { op: 'active', node: 3, on: false }, { op: 'active', node: 4, on: true },
        { op: 'if', conditions: [{ kind: 'valve', valve: 'skip_effects', operation: 2, operand: 0 }] },
        { op: 'endif' },
      ] },
    ],
  } as unknown as EffectProgram,
});
/** A death's program: an EXECUTE_ACTION of the valve (the barrier's `set_accessN`). */
const deathOf = (valve: string): EffectProgram => ({ name: 'death', sequences: [{ name: 'NA', activation: 1, ops: [{ op: 'executeAction', anim: valve }] }] }) as unknown as EffectProgram;

/** Each barrier's placed nodes: its root, `good_parts`, `di_good` under it, `whats_left` (initially off). */
const PATHS = [1, 2].flatMap((n) => [`worldmodel/access${n}`, `worldmodel/access${n}/good_parts`, `worldmodel/access${n}/good_parts/di_good`, `worldmodel/access${n}/whats_left`]);
const id = (n: number, part: 'root' | 'good' | 'di' | 'left'): number => (n - 1) * 4 + ['root', 'good', 'di', 'left'].indexOf(part);
/** The room's environment with barrier `n` breached: `good_parts` and `di_good` off, `whats_left` on. */
const breached = (...ns: number[]) => ns.flatMap((n) => [{ id: id(n, 'good'), active: false }, { id: id(n, 'di'), active: false }, { id: id(n, 'left'), active: true }]);

/** The page's world as the client and the page read it: the nodes the room's environment lays, the actions, the deaths. */
function fakeWorld() {
  const instances = PATHS.map((path, i) => ({ id: i, path, node: path.split('/').pop()!, modelName: 'worldmodel', root: path }));
  const initial = new Map(PATHS.filter((p) => p.endsWith('whats_left')).map((p) => [p, false]));
  let own = new Map(initial);
  const spent = new Set<number>();
  const hooks: { changed?(r: number): void }[] = [];
  const world = {
    meta: {
      instances, instanceByPath: new Map(instances.map((i) => [i.path, i.id])),
      actions: [1, 2].map((n) => ({ valve: `set_access${n}`, anims: [`destroy_access${n}`], path: `worldmodel/access${n}/access_action${n}` })),
    },
    program: (name: string) => [destroyAccess(1), destroyAccess(2)].find((p) => p.program.name === name),
    isActive: (path: string) => ![...own].some(([p, on]) => !on && (path === p || path.startsWith(`${p}/`))),
    scene: { destructibles: [{ id: 10, program: deathOf('set_access1') }, { id: 13, program: deathOf('set_access2') }] },
    health: { isSpent: (i: number) => spent.has(i) },
    takeDeath: (i: number) => { if (spent.has(i)) return false; spent.add(i); return true; },
    applyWire: (env: EnvWire) => { own = new Map(initial); for (const s of env.states) own.set(PATHS[s.id]!, s.active); for (const h of [...hooks]) h.changed?.(0); },
    reset: () => { own = new Map(initial); spent.clear(); for (const h of [...hooks]) h.changed?.(0); }, step: () => undefined,
    on: (h: { changed?(r: number): void }) => { hooks.push(h); return () => undefined; },
  };
  return { spent, world: world as unknown as WorldState };
}

const START = { type: 'roundStart', round: 1, seconds: 900, wins: { seal: 0, terrorist: 0 }, rounds: 11, epoch: 1, startTick: 0 } as ServerEvent;
const death = (i: number, epoch = 1) => ({ type: 'sceneDeath', id: i, epoch }) as ServerEvent;

function page(o: { team?: Team; welcome?: ReturnType<typeof breached>; adoptAfter?: ReturnType<typeof breached>; lateData?: boolean; rules?: 'classic' | 'respawn' } = {}) {
  let socket: WebSocketLike | null = null;
  const clock = { t: 0 };
  let dataIn = !o.lateData;
  const calls: string[] = [], lines: string[] = [], refused: string[] = [];
  // What the load reads for the round (`./soundData`: `cueNames(roundCues)`); any other name is no stream of the page's.
  const loaded = new Set(cueNames(MP61));
  const play = (kind: string, n: string): StreamPlay => {
    if (!loaded.has(n)) { refused.push(`${clock.t} ${kind} ${n}`); return 'unknown'; }
    calls.push(`${clock.t} ${kind} ${n}`);
    return 'played';
  };
  const audio = {
    roundCues: () => (dataIn ? MP61 : null),
    playMusic: (n: string): StreamPlay => play('music', n),
    playStream: (n: string): StreamPlay => play('voice', n),
    stopMusic: () => undefined, stopTransient: vi.fn(), dropSceneSlots: vi.fn(),
  };
  const hud = {
    postMessage: (text: unknown, scale?: number) => { if (typeof text === 'string') lines.push(`${clock.t} ${text} ${scale}`); },
    setTimer: () => undefined, setHealth: () => undefined, setScoreRows: () => undefined, setRoundScreen: () => undefined, startRound: () => undefined,
  };
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined,
    setTrigger: () => undefined, setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk',
  } as unknown as WalkMode;
  const remote = { setTeam: () => undefined, forget: () => undefined, died: () => undefined, clear: () => undefined, frame: () => undefined } as unknown as RemotePlayers;
  const host = new RoundAudioHost(audio, () => clock.t);
  const w = fakeWorld();
  const newSocket = (): WebSocketLike => (socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike);
  const deps: NetPageDeps = {
    walk, remote, hud, clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined, respawned: () => undefined,
    roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM], roundAudio: host, world: () => w.world,
    socket: newSocket,
  } as NetPageDeps;
  const server = (ev: ServerEvent): void => { socket!.onmessage?.({ data: JSON.stringify(ev) } as MessageEvent); };
  let revision = 1, tick = 0;
  const welcome = {
    type: 'welcome', id: 1, version: 9, map: 'MP61', tick: 0, role: 'player', team: o.team ?? 'seal', queue: 0, name: 'Tester',
    players: [], rules: o.rules ?? 'classic', round: 1, rounds: 11, ghost: false, epoch: 1, phase: 'play', startTick: 0,
    env: { revision, epoch: 1, states: o.welcome ?? [] },
  } as unknown as ServerEvent;
  let net: NetPage;
  if (o.adoptAfter) {
    // LOBBY ADOPTION (`NetPageDeps.game.adopt`): the lobby's client took the welcome and then a snapshot -- a breach --
    // with no world; the page hands it its world (`setWorld`, the latest environment laid) and replays the welcome.
    const client = new NetClient({ url: 'ws://test/ws', map: 'MP61', name: 'Tester', socket: newSocket } as never, walk as never);
    socket!.onopen?.({} as Event);
    server(welcome);
    socket!.onmessage?.({ data: encodeSnapshot({ tick: tick += 2, own: null, bodies: [], env: { revision: ++revision, epoch: 1, states: o.adoptAfter } }) } as unknown as MessageEvent);
    const pinned = pinnedMatchSocket('', { protocol: 'https:', host: 'site.test', origin: 'https://site.test' }, false);
    net = new NetPage({ ...deps, game: { id: 7, ticket: 'tkt', pinned, holds: () => {}, ended: () => {}, adopt: { client, events: [welcome] } } } as unknown as NetPageDeps,
      pinned.url, 'MP61', 'Tester', undefined, false, 'classic');
  } else {
    net = new NetPage(deps, 'ws://test/ws', 'MP61', 'Tester', undefined, false, 'classic');
    socket!.onopen?.({} as Event);
    // The room's environment: the welcome's (the first a socket takes, laid silently), then a snapshot's on each change.
    server(welcome);
  }
  const env = (states: ReturnType<typeof breached>, epoch = 1): void => {
    socket!.onmessage?.({ data: encodeSnapshot({ tick: tick += 2, own: null, bodies: [], env: { revision: ++revision, epoch, states } }) } as unknown as MessageEvent);
  };
  /** A rejoin's welcome (after a dropped connection) into round `round`, its world `states`, at `phase`. */
  const rejoin = (round: number, states: ReturnType<typeof breached>, phase = 'play', more: Record<string, unknown> = {}): void => server({
    type: 'welcome', id: 1, version: 9, map: 'MP61', tick: 0, role: 'player', team: o.team ?? 'seal', queue: 0, name: 'Tester',
    players: [], rules: o.rules ?? 'classic', round, rounds: 11, ghost: false, epoch: round, phase, startTick: 0, resumed: true,
    env: { revision: ++revision, epoch: round, states }, ...more,
  } as unknown as ServerEvent);
  /** A snapshot at the room's tick `at` (the environment unchanged but for `states`). */
  const envAt = (states: ReturnType<typeof breached>, at: number, epoch = 1): void => {
    tick = at;
    socket!.onmessage?.({ data: encodeSnapshot({ tick: at, own: null, bodies: [], env: { revision: ++revision, epoch, states } }) } as unknown as MessageEvent);
  };
  const at = (t: number): void => { clock.t = t; net.frame(1 / 60, {} as never, false); };
  /** The page's clock moved on with no frame drawn (the render's lag behind what the client took). */
  const lag = (t: number): void => { clock.t = t; };
  const run = (t: number): void => { for (let s = clock.t; s <= t + 1e-9; s += 0.25) at(Math.round(s * 100) / 100); };
  /** The map's sound data arriving late (`GameAudio.setData` then the host's `dataChanged`). */
  const loadData = (): void => { dataIn = true; host.dataChanged(); };
  return { net, server, env, envAt, rejoin, host, calls, lines, refused, run, lag, loadData, spent: w.spent };
}

describe('LATER 2303: PERIMETER BREACHED on the page, from the valve the room\'s world turns', () => {
  it('the load takes the watchers\' voices and music: they are among the round\'s stream names (the review\'s (2))', () => {
    expect(cueNames(MP61)).toEqual(expect.arrayContaining(['^PH_0031', 'MUS_MP_BREACH_1', '^PH_0032', 'MUS_MP_BREACH_2']));
  });

  it('access1\'s barrier dies and the room\'s world breaches it: its watcher\'s voice and music, none refused, and the line at 0.7', () => {
    const p = page();
    p.server(START);
    p.run(30);
    p.calls.length = 0; p.lines.length = 0;
    p.server(death(10));
    p.env(breached(1));
    p.run(31);
    expect(p.calls).toEqual(['30 voice ^PH_0031', '30 music MUS_MP_BREACH_1']);
    expect(p.refused).toEqual([]);
    expect(p.lines).toEqual(['30 PERIMETER BREACHED 0.7']);
  });

  it('a strike that opens access2 with no death (MP61\'s Whiskey: `destroy_strike_1` executes set_access2) plays access2\'s watcher', () => {
    const p = page({ team: 'terrorist' });
    p.server(START);
    p.run(30);
    p.calls.length = 0; p.lines.length = 0;
    p.env(breached(2));
    p.run(31);
    expect(p.calls).toEqual(['30 voice ^PH_0032', '30 music MUS_MP_BREACH_2']);
    expect(p.lines).toEqual(['30 PERIMETER BREACHED 0.7']);
  });

  it('a told death that changes nothing in the world plays nothing (a stale round\'s death is not laid, PF.R26\'s run turns no node)', () => {
    const p = page();
    p.server(START);
    p.run(30);
    p.calls.length = 0; p.lines.length = 0;
    p.server(death(10, 0));                                   // an older round's
    p.server(death(13));                                      // this round's, before its snapshot
    p.run(32);
    expect(p.calls).toEqual([]);
    expect(p.lines.filter((l) => l.includes('PERIMETER'))).toEqual([]);
  });

  it('a valve breached once plays once; another barrier plays its own watcher', () => {
    const p = page();
    p.server(START);
    p.run(30);
    p.calls.length = 0; p.lines.length = 0;
    p.env(breached(1));
    p.run(31);
    p.env(breached(1, 2));
    p.run(32);
    expect(p.calls).toEqual(['30 voice ^PH_0031', '30 music MUS_MP_BREACH_1', '31 voice ^PH_0032', '31 music MUS_MP_BREACH_2']);
    expect(p.lines).toEqual(['30 PERIMETER BREACHED 0.7', '31 PERIMETER BREACHED 0.7']);
  });

  it('a round already decided plays none (start and breach_success stop the watchers at an elimination)', () => {
    const p = page();
    p.server(START);
    p.run(30);
    p.server({ type: 'eliminated', winner: 'terrorist' } as ServerEvent);
    // The room's next snapshot, which reflects the decision (one every TICK_HZ / SNAPSHOT_HZ ticks): the breach a second
    // later is in a later one. (Without it the breach was the first snapshot after the welcome -- the decision's own, which
    // plays, the second reader's (1); this case held only by the render's clock.)
    p.env([]);
    p.run(31);
    p.calls.length = 0; p.lines.length = 0;
    p.env(breached(1));
    p.run(33);
    expect(p.calls).toEqual([]);
    expect(p.lines.filter((l) => l.includes('PERIMETER'))).toEqual([]);
  });

  it('the review\'s F1: dropped at round 1\'s decided hold, rejoined in round 2 (a welcome, no roundStart): round 2\'s barrier plays', () => {
    const p = page();
    p.server(START);
    p.run(30);
    p.env(breached(1));
    p.run(31);
    p.server({ type: 'eliminated', winner: 'terrorist' } as ServerEvent);
    p.run(32);
    p.host.reset();                                           // the closed socket's stop-all (`netPage.ts` frame)
    p.rejoin(2, []);
    p.run(40);
    p.calls.length = 0; p.lines.length = 0;
    p.env(breached(1), 2);
    p.run(41);
    expect(p.calls).toEqual(['40 voice ^PH_0031', '40 music MUS_MP_BREACH_1']);
    expect(p.lines).toEqual(['40 PERIMETER BREACHED 0.7']);
  });

  it.each(['respawn', 'classic'] as const)('OT.R282: joined in mid-round, then dropped and rejoined, with no roundStart ever heard, rules %s: PERIMETER BREACHED only in the classic match', (rules) => {
    const p = page({ rules });
    p.run(10);
    p.env(breached(1));
    p.run(11);
    p.host.reset();                                           // the closed socket's stop-all
    p.rejoin(1, breached(1));
    p.run(20);
    p.env(breached(1, 2));
    p.run(21);
    expect(p.lines.filter((l) => l.includes('PERIMETER')).length).toBe(rules === 'classic' ? 2 : 0);
    expect(p.calls.filter((c) => c.includes(' voice ')).length).toBe(rules === 'classic' ? 2 : 0);
    expect(p.refused).toEqual([]);
  });

  it('Codex (3): a breach the room sends right after the welcome, before the page\'s first frame, plays -- the baseline is the welcome\'s world', () => {
    const p = page();
    p.env(breached(1));                                       // the same frame as the welcome: no frame between
    p.run(1);
    expect(p.calls).toEqual(['0 voice ^PH_0031', '0 music MUS_MP_BREACH_1']);
    expect(p.lines).toEqual(['0 PERIMETER BREACHED 0.7']);
  });

  it('Codex C85, the round turnover: the same barrier reset and breached again before the next frame plays in the new round', () => {
    const p = page();
    p.server(START);
    p.run(30);
    p.env(breached(1));
    p.run(31);
    p.calls.length = 0; p.lines.length = 0;
    p.server({ ...START, round: 2, epoch: 2 } as ServerEvent);   // the round's reset (`newEpoch`): access1 whole again
    p.env(breached(1), 2);                                        // and down again, before any frame
    p.run(32);
    expect(p.calls).toEqual(['31 voice ^PH_0031', '31 music MUS_MP_BREACH_1']);
    expect(p.lines).toEqual(['31 PERIMETER BREACHED 0.7']);
  });

  it('Codex C85b, the adoption is the join (the coordinator\'s ruling; reverses C85 (3)\'s adoption half): a breach the lobby\'s client heard after its welcome stood at the adoption -- silent; a later one plays', () => {
    const p = page({ adoptAfter: breached(1) });
    p.run(1);
    expect(p.calls).toEqual([]);
    p.env(breached(1, 2));
    p.run(2);
    expect(p.calls).toEqual(['1 voice ^PH_0032', '1 music MUS_MP_BREACH_2']);
  });

  it('Codex C85 (3), LATE AUDIO DATA: a breach polled before the map\'s sound data came is heard when the data comes in the same moment', () => {
    const p = page({ lateData: true });
    p.server(START);
    p.run(30);
    p.env(breached(1));
    p.run(30);                                                    // polled at 30: no cues yet
    expect(p.calls).toEqual([]);
    p.loadData();                                                 // at 30
    p.run(31);
    expect(p.calls).toEqual(['30 voice ^PH_0031', '30 music MUS_MP_BREACH_1']);
    expect(p.lines).toEqual(['30 PERIMETER BREACHED 0.7']);
  });

  for (const late of [0.5, 1, 3, 4.9, 5.5]) {
    it(`the delta review's item 2: sound data ${late} s after the breach was polled -- its moment has passed: no voice, music or line (LATE_STREAM_DATA_READING)`, () => {
      const p = page({ lateData: true });
      p.server(START);
      p.run(30);
      p.env(breached(1));
      p.run(30);                                                  // polled at 30: held
      p.lag(30 + late);
      p.loadData();
      p.run(30 + late + 2);
      expect(p.calls).toEqual([]);
      expect(p.lines).toEqual([]);
      p.env(breached(1, 2));                                      // the other barrier, with the data in: heard
      p.run(30 + late + 3);
      expect(p.calls.length).toBe(2);
    });
  }

  it('Codex C85 (1), the tick: a Terrorist elimination (breach_success after the watchers) and a breach in the same snapshot play though the frame comes later', () => {
    const p = page();
    p.server(START);
    p.run(30);
    p.env([]);                                                    // a snapshot: the room's tick the page holds
    p.server({ type: 'eliminated', winner: 'terrorist' } as ServerEvent);
    p.env(breached(1));                                           // the snapshot that also carries the decision's tick
    p.lag(30.25);                                                 // the render's frame comes a quarter second on
    p.run(31);
    expect(p.calls.filter((c) => c.includes('BREACH') || c.includes('^PH_003'))).toEqual(['30.25 voice ^PH_0031', '30.25 music MUS_MP_BREACH_1']);
    p.env(breached(1, 2));                                        // a snapshot later: stopped
    p.run(32);
    expect(p.calls.filter((c) => c.includes('BREACH_2') || c.includes('^PH_0032'))).toEqual([]);
  });

  it('Codex C85 (4): rejoining in play behind a breach does not reopen it: the welcome\'s world holds it, later snapshots replay nothing', () => {
    const p = page();
    p.server(START);
    p.run(30);
    p.env(breached(1));
    p.run(31);
    p.calls.length = 0;
    p.host.reset();                                               // the dropped connection
    p.rejoin(1, breached(1));                                     // back in the same round, access1 down
    p.run(33);
    p.env(breached(1));
    p.env(breached(1));
    p.run(35);
    expect(p.calls).toEqual([]);
  });

  it('Codex C85 (4): rejoining 1 s into a SEAL detonation hold keeps the second left (its tick is the bomb\'s detonateTick)', () => {
    const p = page();
    p.server(START);
    p.run(30);
    p.host.reset();
    const D = 3000;                                                // the detonation's room tick
    p.rejoin(1, [], 'decided', {
      tick: D + 60, decided: { winner: 'seal', reason: 'bomb' },
      objective: { state: 5, pos: [0, 0, 0], carrier: null, planter: 1, plantingTeam: 'seal', defuser: null, detonateTick: D, pickupAfterTick: 0 },
    });
    p.run(31);
    p.envAt(breached(1), D + 90);                                  // 1.5 s after the detonation: inside bomb_timer's WAIT 2
    p.run(32);
    expect(p.calls).toEqual(['31 voice ^PH_0031', '31 music MUS_MP_BREACH_1']);
    p.envAt(breached(1, 2), D + 120);                              // 2 s on: bomb_timer's stop, before the watchers
    p.run(33);
    expect(p.calls.slice(2)).toEqual([]);
  });

  it('Codex C85 (4): a replay seek 1 s into a defenders\' defuse keeps the two seconds left (the fold names the defuse\'s tick)', () => {
    const p = page();
    p.server(START);
    p.run(30);
    p.host.reset();                                               // the seek (`matchActions.ts`)
    const D = 3000;                                               // the defuse's room tick
    p.rejoin(1, [], 'decided', {
      tick: D + 60, decided: { winner: 'terrorist', reason: 'bomb' }, decidedTick: D,
      objective: { state: 4, pos: [0, 0, 0], carrier: null, planter: 1, plantingTeam: 'seal', defuser: 2, detonateTick: D + 600, pickupAfterTick: 0 },
    });
    p.run(31);
    p.envAt(breached(1), D + 180);                                 // 3 s after: the stop's own tick, the watchers first
    p.run(32);
    expect(p.calls).toEqual(['31 voice ^PH_0031', '31 music MUS_MP_BREACH_1']);
  });

  it('Codex C85b (4): a breach held for late data does not survive the reset and a rejoin\'s welcome -- the new round\'s own breach plays', () => {
    const p = page({ lateData: true });
    p.server(START);
    p.run(30);
    p.env(breached(1));
    p.run(30);                                                    // round 1's breach, held: no sound data yet
    p.host.reset();                                               // the dropped connection
    p.rejoin(2, []);                                              // back in round 2, its barriers whole
    p.run(31);
    p.loadData();                                                 // the data comes
    p.run(32);
    p.envAt([], 5000, 2);
    p.envAt(breached(1), 5002, 2);                                // round 2's own breach
    p.run(33);
    expect(p.calls).toEqual(['32 voice ^PH_0031', '32 music MUS_MP_BREACH_1']);
  });

  it('Codex C85b (5): a Terrorist elimination and a breach in the same snapshot, both heard BEFORE the page\'s first frame, play though that frame comes late', () => {
    const p = page();
    p.lag(30);
    p.server(START);
    p.env([]);
    p.server({ type: 'eliminated', winner: 'terrorist' } as ServerEvent);
    p.env(breached(1));                                           // the same snapshot as the decision
    p.lag(30.02);
    p.run(31.5);                                                  // the first frame, 20 ms on
    expect(p.calls).toEqual(['30.02 voice ^PH_0031', '30.02 music MUS_MP_BREACH_1']);
    const q = page();                                             // the control: a snapshot later, stopped
    q.lag(30);
    q.server(START);
    q.env([]);
    q.server({ type: 'eliminated', winner: 'terrorist' } as ServerEvent);
    q.env([]);
    q.env(breached(1));
    q.lag(30.02);
    q.run(31.5);
    expect(q.calls).toEqual([]);
  });

  it('the second reader\'s (1) (C85b (5) not closed): a Terrorist elimination heard after the welcome and BEFORE any snapshot, a breach in that first snapshot -- it plays though the frame comes late', () => {
    // The decision comes while the welcome (tick 0) is the newest the client holds: no snapshot yet. Its tick is the first
    // snapshot after the welcome (tick 2), the one that carries the breach -- the same snapshot, so the breach plays.
    const p = page();
    p.lag(30);
    p.server(START);
    p.server({ type: 'eliminated', winner: 'terrorist' } as ServerEvent);   // no snapshot heard since the welcome
    p.env(breached(1));                                           // the first snapshot: the decision's and the breach's
    p.lag(30.02);
    p.run(31.5);                                                  // the first frame, 20 ms on
    expect(p.calls).toEqual(['30.02 voice ^PH_0031', '30.02 music MUS_MP_BREACH_1']);
    expect(p.lines).toEqual(['30.02 PERIMETER BREACHED 0.7']);
    const q = page();                                             // the control: the breach a snapshot later, stopped
    q.lag(30);
    q.server(START);
    q.server({ type: 'eliminated', winner: 'terrorist' } as ServerEvent);
    q.env([]);
    q.env(breached(1));
    q.lag(30.02);
    q.run(31.5);
    expect(q.calls).toEqual([]);
  });

  for (const [label, dt, want] of [['1 s on (D+120)', 120, 2], ['on its stop tick (D+180)', 180, 2], ['a snapshot past it (D+182)', 182, 0]] as const) {
    it(`Codex C85b (6): a live rejoin 1 s into a defenders' defuse keeps the rest of its 3 s by the held score clock (defuse = detonateTick - timeLeft x TICK_HZ): a breach ${label}`, () => {
      const p = page();
      p.server(START);
      p.run(30);
      p.host.reset();
      const D = 3000;                                             // the defuse's room tick; the fuse's end D + 600
      p.rejoin(1, [], 'decided', {
        tick: D + 60, decided: { winner: 'terrorist', reason: 'bomb' },
        objective: { state: 4, pos: [0, 0, 0], carrier: null, planter: 1, plantingTeam: 'seal', defuser: 2, detonateTick: D + 600, pickupAfterTick: 0 },
      });
      // The room's joiner score after the welcome (`Room` join): the clock held at the defuse's remainder, (D + 600 - D) / 60.
      p.server({ type: 'score', rows: [], timeLeft: 10, spectators: [], wins: { seal: 0, terrorist: 0 }, clockHeld: true } as unknown as ServerEvent);
      p.run(31);
      p.envAt(breached(1), D + dt);
      p.run(32);
      expect(p.calls.length).toBe(want);
    });
  }

  it('REJOIN_DEFUSE_MOMENT_PLACEHOLDER: a live rejoin into a defenders\' defuse hold names no defuse tick: the window is taken as past', () => {
    expect(REJOIN_DEFUSE_MOMENT_PLACEHOLDER).toBe('past');
    const p = page();
    p.server(START);
    p.run(30);
    p.host.reset();
    const D = 3000;
    p.rejoin(1, [], 'decided', {
      tick: D + 60, decided: { winner: 'terrorist', reason: 'bomb' },
      objective: { state: 4, pos: [0, 0, 0], carrier: null, planter: 1, plantingTeam: 'seal', defuser: 2, detonateTick: D + 600, pickupAfterTick: 0 },
    });
    p.run(31);
    p.envAt(breached(1), D + 120);
    p.run(32);
    expect(p.calls).toEqual([]);
  });

  it('a joiner\'s welcome lays the round\'s earlier breach silently: no line, no sound (PERIMETER_JOINER_PLACEHOLDER)', () => {
    expect(PERIMETER_JOINER_PLACEHOLDER).toBe('silent');
    const p = page({ welcome: breached(1) });
    p.run(5);
    expect(p.calls.filter((c) => c.includes('BREACH') || c.includes('^PH_003'))).toEqual([]);
    expect(p.lines.filter((l) => l.includes('PERIMETER'))).toEqual([]);
    p.env(breached(1, 2));
    p.run(6);
    expect(p.calls.filter((c) => c.includes('BREACH') || c.includes('^PH_003'))).toEqual(['5 voice ^PH_0032', '5 music MUS_MP_BREACH_2']);
  });
});

describe('the replay\'s fold names the tick its round was decided at (Codex C85 (4))', () => {
  it('a defenders\' defuse folded at tick 3000: the folded welcome carries decidedTick 3000 beside decided', () => {
    const s = emptyFold();
    foldEvent(s, START, 100, 60);
    foldEvent(s, { type: 'bomb', state: 3, pos: [0, 0, 0], carrier: null, planter: 1, plantingTeam: 'seal', defuser: null, detonateTick: 3600, pickupAfterTick: 0 } as unknown as ServerEvent, 1800, 60);
    foldEvent(s, { type: 'bomb', state: 4, pos: [0, 0, 0], carrier: null, planter: 1, plantingTeam: 'seal', defuser: 2, detonateTick: 3600, pickupAfterTick: 0 } as unknown as ServerEvent, 3000, 60);
    const { welcome } = foldedJoin(s, 3060, 60, []);
    expect(welcome.decided).toEqual({ winner: 'terrorist', reason: 'bomb' });
    expect(welcome.decidedTick).toBe(3000);
  });
});

/**
 * Codex C85 (1) and (4) on the REAL replay page (the delta review's F1): a recording of MP61's round 1 as the room writes
 * it, told by a `ReplayClient` to a `NetPage` whose round audio runs on the replay's own clock (`roundAudioClock`, the
 * page's `pageClock`) and is reset at each seek as `./matchActions` resets it. The replay's `heardTick` names no snapshot
 * (P8), so the stop must be dated by the recording's own ticks: the first recorded snapshot that reflects the change or
 * the decision, as the live page dates both.
 */
describe('the watchers\' stop on the replay page, by the recording\'s ticks (Codex C85 (1), (4); the delta review\'s F1)', () => {
  const D = 3000;
  const ev = (tick: number, event: unknown): ReplayRecord => ({ kind: 'event', tick, event } as ReplayRecord);
  const bomb = (state: number, over: Record<string, unknown> = {}) => ({ type: 'bomb', state, pos: [0, 0, 0], carrier: null, planter: 1, plantingTeam: 'seal', defuser: null, detonateTick: 99_999, pickupAfterTick: 0, ...over });
  /** Round 1 from tick 10, the bomb planted at 40; `events` at their ticks; `breach` the snapshot tick access1 is down from. */
  async function replayPage(events: [number, unknown][], breach: number, end = D + 900, o: { lateData?: boolean; envs?: [number, number, ReturnType<typeof breached>][] } = {}) {
    let dataIn = !o.lateData, revision = 2;
    const h = header({ map: 'MP61' });
    const records: ReplayRecord[] = [{ kind: 'header', header: h }, { kind: 'players', tick: 0, players: [ALPHA, BRAVO] } as ReplayRecord];
    const all: [number, unknown][] = [[10, { type: 'roundStart', round: 1, seconds: 900, wins: { seal: 0, terrorist: 0 }, rounds: 11, epoch: 1, startTick: 10 }], [40, bomb(3)], ...events];
    for (let tick = 0; tick <= end; tick++) {
      for (const [t, e] of all) if (t === tick) records.push(ev(t, e));          // a tick's events before its snapshot (`Room.stepRoom`)
      if (tick % 2 === 0) {
        const more = o.envs?.find(([t]) => t === tick);
        const env = more ? { revision: ++revision, epoch: more[1], states: more[2] } : tick === 12 ? { revision: 1, epoch: 1, states: [] } : tick === breach ? { revision: 2, epoch: 1, states: breached(1) } : undefined;
        records.push({ kind: 'snap', tick, bodies: [body(1, tick), body(2, -tick)], ...(env ? { env } : {}) } as ReplayRecord);
      }
    }
    records.push({ kind: 'end', tick: end, reason: 'closed' } as ReplayRecord);
    let now = 0;
    const w = fakeWorld();
    const replay = new ReplayClient(Promise.resolve({ header: h, records, truncated: false }), { name: 'Watcher', map: 'MP61', now: () => now, world: () => w.world } as never);
    const calls: string[] = [], lines: string[] = [];
    const loaded = new Set(cueNames(MP61));
    const tickNow = (): string => (replay.pageNow() * 60 / 1000).toFixed(1);
    const play = (k: string, n: string): StreamPlay => { if (!loaded.has(n)) return 'unknown'; calls.push(`${tickNow()} ${k} ${n}`); return 'played'; };
    const audio = { roundCues: () => (dataIn ? MP61 : null), playMusic: (n: string) => play('music', n), playStream: (n: string) => play('voice', n), stopMusic: () => undefined, stopTransient: vi.fn(), dropSceneSlots: vi.fn() };
    const host = new RoundAudioHost(audio, roundAudioClock(() => asNetClient(replay) as never));
    const hud = new Proxy({}, { get: (_t, k) => (k === 'postMessage' ? (text: unknown) => { if (typeof text === 'string') lines.push(`${tickNow()} ${text}`); } : () => undefined) }) as unknown as NetPageDeps['hud'];
    const remote = new Proxy({}, { get: (_t, k) => (k === 'bodies' ? () => [] : k === 'feet' ? () => null : k === 'playerType' ? () => 0 : () => undefined) }) as unknown as RemotePlayers;
    const walk = { setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined, setTrigger: () => undefined,
      setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'fly', setFlinchPose: () => undefined, feet: () => [0, 0, 0] } as unknown as WalkMode;
    const net = new NetPage({ walk, remote, hud, clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined, respawned: () => undefined, newRound: () => undefined,
      roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM], client: () => asNetClient(replay), roundAudio: host, world: () => w.world } as unknown as NetPageDeps,
      'replay:', 'MP61', 'Watcher', undefined, true, 'classic');
    // The bomb's cues reach the round audio through the page's `BombPage` (`./main`), as on the match page.
    new BombPage(replay, { id: () => null, team: () => null, alive: () => false, feet: () => null, actions: () => [], look: () => null, serverTick: () => 0,
      teamOf: (id: number) => (id === BRAVO.id ? 'terrorist' : 'seal') }, { roundAudio: host });
    replay.onSeek(() => host.reset());                      // `./matchActions`' seek listener: the round audio reset first
    await replay.ready;
    const frame = (): void => { replay.advance(); net.frame(0, {} as never, false); };
    frame();
    /** Seek to `tick`, then play `ms` of frames at 60 Hz; with `lag`, the frame that would tell tick `lag.at` comes `lag.ms` late. */
    const seekPlay = (tick: number, ms: number, lag?: { at: number; ms: number }): void => {
      replay.seek(tick);
      const t0 = now;
      for (let k = 1; k * 1000 / 60 <= ms + 1e-9; k++) {
        const t = t0 + k * 1000 / 60, told = tick + (t - t0) * 60 / 1000;
        if (lag && told >= lag.at && told < lag.at + 1 && t0 + ((lag.at - tick) * 1000) / 60 + lag.ms > now) { now = t0 + ((lag.at - tick) * 1000) / 60 + lag.ms; frame(); continue; }
        if (t <= now) continue;
        now = t;
        frame();
      }
    };
    /** Play on `ms` of frames at 60 Hz from where the replay stands. */
    const playOn = (ms: number): void => { const t0 = now; for (let k = 1; k * 1000 / 60 <= ms + 1e-9; k++) { now = t0 + k * 1000 / 60; frame(); } };
    /** The map's sound data arriving late (`GameAudio.setData` then the host's `dataChanged`). */
    const loadData = (): void => { dataIn = true; host.dataChanged(); };
    return { replay, calls, lines, seekPlay, play: playOn, loadData };
  }
  const DEFUSE = bomb(4, { defuser: 2 });
  const ELIMINATED = { type: 'eliminated', winner: 'terrorist' };

  for (const [label, dt, want] of [['1 s on (D+120)', 120, 2], ['on the stop tick (D+180: the watchers first)', 180, 2], ['a snapshot past it (D+182)', 182, 0]] as const) {
    it(`a seek 1 s into a defenders' defuse keeps the rest of its 3 s: a breach recorded ${label}`, async () => {
      const p = await replayPage([[D, DEFUSE]], D + dt);
      p.seekPlay(D + 60, 4000);
      expect(p.calls.length).toBe(want);
      expect(p.lines.filter((l) => l.includes('PERIMETER BREACHED')).length).toBe(want / 2);
    });
  }
  it('the control: the same recording with no defuse plays the breach at D+182', async () => {
    const p = await replayPage([], D + 182);
    p.seekPlay(D + 60, 4000);
    expect(p.calls).toEqual(['3182.0 voice ^PH_0031', '3182.0 music MUS_MP_BREACH_1']);
  });

  for (const lag of [1, 20, 1000]) {
    it(`Codex's counter-case on a replay: a Terrorist elimination and a breach in the same snapshot play with the frame ${lag} ms late; one a snapshot later does not`, async () => {
      expect(PERIMETER_TICK_QUANTUM_READING).toBe('first-snapshot');   // the elimination at D - 1 and the breach both dated D
      const same = await replayPage([[D - 1, ELIMINATED]], D);
      same.seekPlay(D - 60, 3000, { at: D, ms: lag });
      expect(same.calls.length).toBe(2);
      const later = await replayPage([[D - 1, ELIMINATED]], D + 2);
      later.seekPlay(D - 60, 3000, { at: D + 2, ms: lag });
      expect(later.calls).toEqual([]);
    });
  }

  it('a seek back across the defuse and forward again: the forward pass dates the defuse by its tick (a breach on the stop tick, 20 ms late, plays)', async () => {
    const p = await replayPage([[D, DEFUSE]], D + 180);
    p.seekPlay(D + 60, 500);                                 // in the hold
    p.seekPlay(D - 60, 5000, { at: D + 180, ms: 20 });        // back before the defuse, then played through it
    expect(p.calls.length).toBe(2);
    const past = await replayPage([[D, DEFUSE]], D + 182);
    past.seekPlay(D + 60, 500);
    past.seekPlay(D - 60, 5000, { at: D + 182, ms: 20 });
    expect(past.calls).toEqual([]);
  });

  it('Codex C85b (4): a breach held for late data does not survive a backward seek -- the data then comes and the earlier round\'s own breach plays; nothing of the old timeline', async () => {
    const RS2 = { type: 'roundStart', round: 2, seconds: 900, wins: { seal: 0, terrorist: 1 }, rounds: 11, epoch: 2, startTick: 1500 };
    const p = await replayPage([[1500, RS2]], -1, 3000, { lateData: true, envs: [[600, 1, breached(1)], [1502, 2, []], [2400, 2, breached(1)]] });
    p.seekPlay(2340, 2000);                                   // round 2's breach at 2400, held: no sound data yet
    expect(p.calls).toEqual([]);
    p.seekPlay(300, 100);                                     // back into round 1, before its own breach at 600
    p.loadData();
    p.play(8000);                                             // through 600, short of round 2
    expect(p.calls).toEqual(['600.0 voice ^PH_0031', '600.0 music MUS_MP_BREACH_1']);
  });

  it('a seek behind a breach stays silent, and so does the play on from it', async () => {
    const p = await replayPage([], D);
    p.seekPlay(D - 60, 2000);                                // played through: once
    expect(p.calls.length).toBe(2);
    p.calls.length = 0;
    p.seekPlay(D + 60, 2000);                                // behind it: the welcome's world holds it
    expect(p.calls).toEqual([]);
  });
});

/**
 * Codex C85b, the hub reviewer's third delta (B): LOBBY ADOPTION, as the front end's match mounts it (`./matchMount`
 * `join`): the lobby's client heard the welcome and the room's events and snapshots while the map loaded; the page is
 * then built on that client (`NetPageDeps.game.adopt`, its world laid with the lobby's newest environment), and the kept
 * events are emitted after it to the bomb's view (`acts.roomEvents.emit`). For a late joiner the window is the whole load.
 * The coordinator's ruling (a choice between readings, logged for the owner): THE ADOPTION IS THE JOIN -- what stood at
 * the adoption is the joiner's and silent (`PERIMETER_JOINER_PLACEHOLDER`); a decision replayed from the kept events is
 * dated by its own tick where the wire gives one (a detonation's `detonateTick`, a defuse's from the held score), else
 * as before the adoption.
 */
describe('lobby adoption: the adoption is the join (Codex C85b; the third delta\'s B1, B1b, B2, B4, B5)', () => {
  const WELCOME1 = { type: 'welcome', id: 1, version: 9, map: 'MP61', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'Tester',
    players: [], rules: 'classic', round: 1, rounds: 11, ghost: false, epoch: 1, phase: 'play', startTick: 0, env: { revision: 1, epoch: 1, states: [] } } as unknown as ServerEvent;
  const BOMBW = (state: number, over: Record<string, unknown> = {}) => ({ type: 'bomb', state, pos: [0, 0, 0], carrier: null, planter: 1, plantingTeam: 'seal', defuser: null, detonateTick: 99_999, pickupAfterTick: 0, ...over }) as unknown as ServerEvent;
  const HELD = (timeLeft: number) => ({ type: 'score', rows: [], timeLeft, spectators: [], wins: { seal: 0, terrorist: 0 }, clockHeld: true }) as unknown as ServerEvent;
  type Lobby = { ev(e: ServerEvent): void; snap(tick: number, states: ReturnType<typeof breached>, epoch?: number): void };
  /**
   * The lobby's client driven by `lobby` before the page exists; the page built at clock `build` in the mount's order
   * (`./matchMount` `join`; Codex C85b's finding, the coordinator's cut (ii)): the page built with its replay deferred
   * (`adopt.deferred`), `net` assigned, the room's followers following the client (`RoomEvents.follow`'s reset first),
   * then `replayAdopted` -- each kept event handled by the page, then emitted to the followers. The followers: the bomb's
   * view, reading the seat through the page as `./matchActions` does and the others' sides as RemotePlayers knows them
   * (not the own seat), and the turrets. `rig.door: 'constructor'` builds the page without deferring (the other door);
   * `rig.hold` builds it deferred and leaves `replay` to the test.
   */
  type Probe = (page: NetPage | null, ev: ServerEvent) => void;
  type Rig = { host?: RoundAudioHost; calls?: string[]; clock?: { t: number }; probe?: Probe; door?: 'constructor'; hold?: boolean; each?: (ev: ServerEvent) => void; throwOnRoundStart?: boolean; data?: { in: boolean } };
  function adopted(lobby: (l: Lobby) => void, build: number, cues: RoundCues = MP61, rig: Rig = {}) {
    let socket: WebSocketLike | null = null;
    const clock = rig.clock ?? { t: 0 };
    const calls: string[] = rig.calls ?? [], log: string[] = [], fx: string[] = [], seat: string[] = [];
    const loaded = new Set(cueNames(cues));
    const play = (k: string, n: string): StreamPlay => { if (!loaded.has(n)) return 'unknown'; calls.push(`${clock.t} ${k} ${n}`); return 'played'; };
    // The second reader's (3): `rig.data` holds the map's sound data back (`GameAudio.roundCues` null) until the test lets it in.
    const audio = { roundCues: () => (rig.data && !rig.data.in ? null : cues), playMusic: (n: string) => play('music', n), playStream: (n: string) => play('voice', n), stopMusic: () => undefined, stopTransient: vi.fn(), dropSceneSlots: vi.fn() };
    const hud = { postMessage: () => undefined, setTimer: () => undefined, setHealth: () => undefined, setScoreRows: () => undefined, setRoundScreen: () => undefined, startRound: () => undefined };
    const walk = { setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined, setTrigger: () => undefined, setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk' } as unknown as WalkMode;
    const remote = { setTeam: () => undefined, forget: () => undefined, died: () => undefined, clear: () => undefined, frame: () => undefined } as unknown as RemotePlayers;
    const host = rig.host ?? new RoundAudioHost(audio, () => clock.t);
    const hostRoundStart = host.roundStart.bind(host);
    host.roundStart = (team, respawn) => { log.push('page roundStart'); if (rig.throwOnRoundStart) throw new Error('the page\'s own'); hostRoundStart(team, respawn); };
    const w = fakeWorld();
    const newSocket = (): WebSocketLike => (socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike);
    const client = new NetClient({ url: 'ws://test/ws', map: 'MP61', name: 'Tester', socket: newSocket } as never, walk as never);
    socket!.onopen?.({} as Event);
    let net: NetPage | null = null;                             // the mount's `net`
    const roomEvents = new RoomEvents();                        // `./matchActions`: the relay and its followers, before the join
    const bomb = new BombPage(roomEvents, {
      id: () => { const v = net?.client.role === 'player' ? net.client.id : null; seat.push(`id ${v}`); return v; },
      team: () => { const v = net?.client.role === 'player' ? net.client.team : null; seat.push(`team ${v}`); return v; },
      alive: () => false, feet: () => null, actions: () => [], look: () => null,
      serverTick: () => net?.client.serverTick() ?? 0, teamOf: (id: number) => (id === BRAVO.id ? 'terrorist' : id === 3 ? 'seal' : null),
    } as never, {
      roundAudio: host, effects: { play: (n: string) => { fx.push(n); return true; } }, sound: { play: (n: string) => { fx.push(n); } },
      worldBomb: { place: (at: unknown) => { fx.push(at ? 'bomb placed' : 'bomb none'); } }, valve: (name: string, v: number) => { fx.push(`valve ${name} ${v}`); },
    } as never);
    const turrets = new TurretPage({
      turrets: () => [TURRET], feet: () => [0, 0, 100], look: () => ({ yaw: 0, pitch: 0 }), setLook: () => undefined, setLocked: () => undefined,
      bodyLook: () => null, move: () => undefined, net: () => (net?.client ?? null) as never, now: () => clock.t,
    } as never);
    turrets.attach(roomEvents);
    const kept: ServerEvent[] = [];
    let revision = 1;
    const snap = (tick: number, states: ReturnType<typeof breached>, epoch = 1): void => {
      socket!.onmessage?.({ data: encodeSnapshot({ tick, own: null, bodies: [], env: { revision: ++revision, epoch, states } }) } as unknown as MessageEvent);
    };
    lobby({ ev: (e) => { socket!.onmessage?.({ data: JSON.stringify(e) } as MessageEvent); kept.push(e); }, snap });
    clock.t = build;
    const deps = { walk, remote, hud, clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined, respawned: () => undefined,
      roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM], roundAudio: host, world: () => w.world, socket: newSocket } as unknown as NetPageDeps;
    const pinned = pinnedMatchSocket('', { protocol: 'https:', host: 'site.test', origin: 'https://site.test' }, false);
    const deferred = rig.door === 'constructor' ? {} : { deferred: true as const };
    net = new NetPage({ ...deps, game: { id: 7, ticket: 'tkt', pinned, holds: () => {}, ended: () => {}, adopt: { client, events: kept, ...deferred } } } as unknown as NetPageDeps, pinned.url, 'MP61', 'Tester', undefined, false, 'classic');
    roomEvents.follow(client as never);                         // `acts.follow(net.client)`: its reset, before the kept events
    const page = net;
    const each = rig.each ?? ((ev: ServerEvent): void => { rig.probe?.(page, ev); log.push(`bomb-view ${ev.type}`); roomEvents.emit(ev); });
    /** `net.replayAdopted(...)` as the mount calls it (absent before the cut: nothing reaches the followers). */
    const replay = (): void => { (page as { replayAdopted?(each: (ev: ServerEvent) => void): void }).replayAdopted?.(each); };
    if (rig.door !== 'constructor' && !rig.hold) replay();
    const at = (t: number): void => { clock.t = t; page.frame(1 / 60, {} as never, false); };
    const run = (from: number, to: number): void => { for (let t = from; t <= to + 1e-9; t += 0.25) at(Math.round(t * 100) / 100); };
    return { calls, log, fx, seat, kept, host, page, bomb, turrets, replay, at, run, snap, server: (e: ServerEvent) => { socket!.onmessage?.({ data: JSON.stringify(e) } as MessageEvent); } };
  }
  /** A turret the rig's turret page holds (as `actionWiring.test.ts`'s), far from the walk: told, never offered. */
  const TURRET = {
    id: 0, name: 'synthetic', origin: [0, 13.5, 0], facing: 0, gunOrigin: [0, 13.5, 0], firepointOrigin: [0, 13.5, -9.7],
    limits: { yaw: [-1.2, 1.2], pitch: [-0.78, 0.78] }, mountRange: 22, mountAngleCos: Math.cos((35 * Math.PI) / 180), parts: { turret: 't', gun: 'g', firepoint: 'f' },
  };
  /** MP61's own bomb cues, as the disc gives them (`./golden/round-cues.json`, pinned by `roundCues.parity.test.ts`). */
  const MP61_BOMB: RoundCues = { ...MP61, bomb: (JSON.parse(readFileSync(new URL('./golden/round-cues.json', import.meta.url), 'utf8')) as { maps: Record<string, RoundCues> }).maps.MP61!.bomb! };
  /** Round 1 decided by the defenders' defuse at 1002 and round 2 begun at 3002, both during the load; the adoption at 3004. */
  const ROUND1_DEFUSED = (l: Lobby): void => {
    l.ev(WELCOME1); l.snap(2, []);
    l.ev(BOMBW(3)); l.snap(42, []);
    l.ev(BOMBW(4, { defuser: 2 })); l.snap(1002, []);
    l.ev({ ...START, round: 2, epoch: 2 } as ServerEvent); l.snap(3002, [], 2); l.snap(3004, [], 2);
  };

  /** The current round's SEAL defuse kept during the load: the terrorists planted (planter 2), a SEAL (id `defuser`) defused. */
  const SEAL_DEFUSE = (welcome: ServerEvent, defuser = 3) => (l: Lobby): void => {
    l.ev(welcome); l.snap(2, []);
    l.ev(BOMBW(3, { plantingTeam: 'terrorist', planter: 2 })); l.snap(42, []);
    l.ev(BOMBW(4, { plantingTeam: 'terrorist', planter: 2, defuser })); l.snap(1002, []);
  };
  const welcomeAs = (team: Team | null, role = 'player'): ServerEvent => ({ ...(WELCOME1 as object), team, role }) as unknown as ServerEvent;
  /** MP61's SEAL-defuse result (the pinned round cues): `MUS_MP_SEAL_WIN_BRA` after the branch's WAIT (3 s for 0 and 16, 5 s for 8). */
  const sealWin = (calls: readonly string[]): string[] => calls.filter((c) => c.includes('MUS_MP_SEAL_WIN_BRA'));

  for (const [label, welcome, wait] of [['a SEAL joiner (player_team 0)', welcomeAs('seal'), 3], ['a Terrorist joiner (player_team 8)', welcomeAs('terrorist'), 5], ['a spectator (player_team 16)', welcomeAs(null, 'spectator'), 3]] as const) {
    it(`R2749 (reverses (A)): MP61's SEAL defuse kept in the current round -- ${label} hears NOTHING of it, as a direct welcome (not the music ${wait} s on)`, () => {
      const p = adopted(SEAL_DEFUSE(welcome), 100, MP61_BOMB);
      p.run(100, 107);
      expect(sealWin(p.calls)).toEqual([]);
      expect(p.calls.filter((c) => /\^PH_0003|BOMB/.test(c))).toEqual([]);
    });
  }

  it('R2749 (reverses (A)), the reconnect case: the page\'s own seat defused, dropped and rejoined through the lobby -- the bomb\'s view knows him as the page\'s own, and he hears NOTHING of his defuse (as NetPage\'s own reconnect\'s welcome gives)', () => {
    const p = adopted(SEAL_DEFUSE(welcomeAs('seal'), 1), 100, MP61_BOMB);   // id 1: the welcome's own id
    p.run(100, 107);
    expect(p.seat.length).toBeGreaterThan(0);
    expect(p.seat.filter((s) => s === 'id null' || s === 'team null')).toEqual([]);
    expect(p.seat).toContain('id 1');
    expect(sealWin(p.calls)).toEqual([]);
  });

  for (const [label, welcome, mid] of [['a player seat', welcomeAs('seal'), false], ['a spectator', welcomeAs(null, 'spectator'), false], ['a joiner mid-round', welcomeAs('terrorist'), true]] as const) {
    it(`(A), condition (1): every member of the page a consumer reaches through it is defined inside the hook, for ${label}`, () => {
      const reads: Record<string, unknown>[] = [];
      const probe: Probe = (page, ev) => {
        const c = page?.client;
        reads.push({ ev: ev.type, page, client: c, role: c?.role, id: c?.id, team: c?.team, state: c?.state, tick: c?.serverTick(), bodies: c?.bodies(), seq: c?.lastSeq(), replayed: c?.replayed });
      };
      const p = adopted((l) => { l.ev(welcome); for (let t = 2; t <= (mid ? 3600 : 4); t += 2) l.snap(t, t >= 600 ? breached(1) : []); if (mid) l.ev(BOMBW(3, { plantingTeam: 'terrorist', planter: 2 })); }, 60, MP61, { probe });
      expect(reads.map((r) => r.ev)).toEqual(p.kept.map((e) => e.type));
      for (const r of reads) for (const [k, v] of Object.entries(r)) expect(v, `${String(r.ev)} ${k}`).not.toBeUndefined();
      expect(reads[0]!.team).toBe(welcome.type === 'welcome' ? (welcome as { team: Team | null }).team : null);
    });
  }

  it('condition (3): the kept replay\'s signal (`replayingKept`) holds through the replay and is off after it, once; a live barrier then plays at the next frame', () => {
    const held: unknown[] = [];
    const p = adopted(ROUND1_DEFUSED, 100, MP61, { hold: true, probe: () => { held.push(replayingKept()); } });
    expect(replayingKept()).toBe(false);
    p.replay();
    expect(held.length).toBe(p.kept.length);
    expect(held.every((h) => h === true)).toBe(true);
    expect(replayingKept()).toBe(false);
    p.snap(3100, breached(1), 2);
    p.run(100.25, 101);
    expect(p.calls).toEqual(['100.25 voice ^PH_0031', '100.25 music MUS_MP_BREACH_1']);
  });

  it('condition (3), a rematch on the same round audio: a second adoption after the first page closed -- held and released again, nothing of match 1 heard in match 2', () => {
    const calls: string[] = [], clock = { t: 0 };
    const first = adopted(SEAL_DEFUSE(welcomeAs('seal')), 100, MP61_BOMB, { calls, clock });
    first.run(100, 101);                                        // match 1's result begins (its music due at 103)
    first.page.close();                                         // the match ends: the page closed, the round audio reset
    calls.length = 0;
    const second = adopted((l) => { l.ev(WELCOME1); l.snap(2, []); }, 200, MP61_BOMB, { host: first.host, calls, clock });
    expect(replayingKept()).toBe(false);
    second.snap(4, breached(1));
    second.run(200, 206);
    expect(calls).toEqual(['200 voice ^PH_0031', '200 music MUS_MP_BREACH_1']);
  });

  it('condition (3), a reconnect during the load: two welcomes in the kept events (the lobby\'s client re-welcomed) -- held through both, released once; round 1 decided before the reconnect plays nothing at the adoption', () => {
    const p = adopted((l) => {
      ROUND1_DEFUSED(l);
      l.ev({ ...(WELCOME1 as object), round: 2, epoch: 2, resumed: true, env: { revision: 0, epoch: 2, states: [] } } as unknown as ServerEvent);
      l.snap(3010, [], 2);
    }, 100, MP61_BOMB);
    expect(replayingKept()).toBe(false);
    p.run(100, 106);
    expect(p.calls.filter((c) => /\^PH_0003|MUS_MP_TERR_WIN_BRA|\^\*PT_0021/.test(c))).toEqual([]);
    p.snap(3100, breached(1), 2);
    p.run(106.25, 107);
    expect(p.calls).toEqual(['106.25 voice ^PH_0031', '106.25 music MUS_MP_BREACH_1']);
  });

  // ---- the coordinator's cut (ii): one replay, two doors; the gap; the two windows; the reset's own effects ----

  /** A Terrorist elimination kept in round 1 during the load: the round decided before the join. */
  const ROUND1_ELIMINATED = (l: Lobby): void => { l.ev(WELCOME1); l.snap(2, []); l.ev({ type: 'eliminated', winner: 'terrorist' } as ServerEvent); l.snap(4, []); };
  const heldNow = (_h: RoundAudioHost): unknown => replayingKept();

  it('(ii) one replay, two doors: the constructor\'s replay and replayAdopted give the page the same state (round 1 decided by the kept elimination: a later barrier silent in both)', () => {
    const outcome = (door?: 'constructor') => {
      const p = adopted(ROUND1_ELIMINATED, 30, MP61, door ? { door } : {});
      p.at(30.02);
      p.snap(6, breached(1));
      p.run(30.25, 31);
      return { calls: p.calls, held: heldNow(p.host), replayedTwice: (p.page as { replayAdopted?(e: (ev: ServerEvent) => void): void }).replayAdopted !== undefined };
    };
    const ctor = outcome('constructor'), deferred = outcome();
    expect(deferred.replayedTwice).toBe(true);
    expect(ctor.calls).toEqual([]);
    expect(deferred.calls).toEqual(ctor.calls);
    expect(deferred.held).toBe(false);
  });

  for (const trigger of ['a frame', 'a live event'] as const) {
    it(`(ii) the gap: deferred, and ${trigger} comes before replayAdopted -- the page replays the kept events first (round 1 decided: the later barrier silent), never half-adopted`, () => {
      const p = adopted(ROUND1_ELIMINATED, 30, MP61, { hold: true });
      expect(p.log).toEqual([]);
      if (trigger === 'a frame') p.at(30.02); else p.server({ type: 'score', rows: [], timeLeft: 500, spectators: [], wins: { seal: 0, terrorist: 0 } } as unknown as ServerEvent);
      p.snap(6, breached(1));
      p.run(30.25, 31);
      expect(p.calls).toEqual([]);
      p.replay();                                              // the adopter's late call: nothing more (the page replayed already)
      expect(p.log.filter((e) => e.startsWith('bomb-view '))).toEqual([]);
    });
  }

  it('(ii) replayAdopted twice is nothing: the followers hear each kept event once', () => {
    const p = adopted(ROUND1_DEFUSED, 100);
    p.replay();
    expect(p.log.filter((e) => e.startsWith('bomb-view ')).length).toBe(p.kept.length);
  });

  it('(ii) a follower that throws inside replayAdopted: the page still handles every kept event, the others still hear them, the frames are released, the first throw is thrown after', () => {
    let n = 0;
    const heard: string[] = [];
    const p = adopted(ROUND1_DEFUSED, 100, MP61, { hold: true, each: (ev) => { heard.push(ev.type); if (++n === 2) throw new Error('a follower'); } });
    expect(() => p.replay()).toThrow('a follower');
    expect(heard).toEqual(p.kept.map((e) => e.type));
    expect(heldNow(p.host)).toBe(false);
    p.at(100.02);
    p.snap(3100, breached(1), 2);                              // round 2's start was handled though a follower threw before it
    p.run(100.25, 101);
    expect(p.calls).toEqual(['100.25 voice ^PH_0031', '100.25 music MUS_MP_BREACH_1']);
  });

  it('the review\'s L3: the page\'s OWN throw in the middle of the replay (not a follower\'s) still takes the baseline -- no barrier of the load announced at the first frame', () => {
    const p = adopted((l) => {
      l.ev(WELCOME1); for (let t = 2; t <= 1200; t += 2) l.snap(t, t >= 600 ? breached(1) : []);
      l.ev({ ...START, round: 2, epoch: 2 } as ServerEvent); l.snap(1202, breached(1), 2);
    }, 60, MP61, { hold: true, throwOnRoundStart: true });
    expect(() => p.replay()).toThrow('the page\'s own');
    expect(replayingKept()).toBe(false);
    p.run(60, 61);
    expect(p.calls).toEqual([]);
  });

  it('(ii) the two windows: after replayAdopted and before the first frame the frames are free and the adoption window open -- a live barrier is judged against the kept defuse\'s own tick (1850: 1950 plays, 2032 not)', () => {
    const at = (breach: number) => {
      const p = adopted((l) => {
        l.ev(WELCOME1); l.snap(2, []);
        l.ev(BOMBW(3)); l.snap(42, []);
        for (let t = 44; t <= 1848; t += 2) l.snap(t, []);
        l.ev(BOMBW(4, { defuser: 2 }));
        l.ev(HELD((99_999 - 1850) / 60));
        for (let t = 1850; t <= 1902; t += 2) l.snap(t, []);
      }, 40);
      expect(heldNow(p.host)).toBe(false);
      p.snap(breach, breached(1));                             // before any frame
      p.run(40, 41);
      return p.calls.length;
    };
    expect(at(1950)).toBe(2);
    expect(at(2032)).toBe(0);
  });

  it('(ii) the two windows: a LIVE Terrorist elimination right after replayAdopted, before any frame, is dated live (not before the adoption): a barrier in its snapshot plays', () => {
    const p = adopted((l) => { l.ev(WELCOME1); for (let t = 2; t <= 100; t += 2) l.snap(t, []); }, 40);
    p.server({ type: 'eliminated', winner: 'terrorist' } as ServerEvent);
    p.snap(102, breached(1));
    p.run(40, 41);
    expect(p.calls).toEqual(['40 voice ^PH_0031', '40 music MUS_MP_BREACH_1']);
  });

  /** The bomb's states, as the room's `bomb` events take it there from its spawn (planted by the SEALs, picked up by 3). */
  const toState = (state: number): ServerEvent[] => {
    const at = { carrier: null, planter: 1, plantingTeam: 'seal' };
    switch (state) {
      case 1: return [BOMBW(1, { planter: null, plantingTeam: null })];
      case 2: return [BOMBW(1, { planter: null, plantingTeam: null }), BOMBW(2, { carrier: 3, planter: null, plantingTeam: null })];
      case 3: return [BOMBW(3, at)];
      case 4: return [BOMBW(3, at), BOMBW(4, { ...at, defuser: 2 })];
      default: return [BOMBW(3, { ...at, detonateTick: 1000 }), BOMBW(5, { ...at, detonateTick: 1000 })];
    }
  };
  const lies = (state: number): boolean => state === 1 || state === 3 || state === 4;
  for (const state of [1, 2, 3, 4, 5]) {
    for (const earlier of [false, true]) {
      it(`(ii) the reset's own effects: a bomb ${['', 'on the ground', 'carried', 'planted', 'defused', 'detonated'][state]} in ${earlier ? 'an earlier round (round 2 begun after it)' : 'the current round'} -- the bomb's view after the adoption is the room's`, () => {
        const p = adopted((l) => {
          l.ev(WELCOME1); l.snap(2, []);
          for (const e of toState(state)) { l.ev(e); }
          l.snap(1100, []);
          if (earlier) { l.ev({ ...START, round: 2, epoch: 2 } as ServerEvent); l.ev(BOMBW(1, { planter: null, plantingTeam: null })); l.snap(3002, [], 2); }
          if (!earlier) l.ev({ type: 'turret', id: 0, occupant: 3, ammo: 750 } as unknown as ServerEvent);
        }, 60);
        const now = earlier ? 1 : state;
        expect(p.bomb.state()?.state).toBe(now);
        expect(p.fx.filter((f) => f.startsWith('bomb ')).at(-1)).toBe(lies(now) ? 'bomb placed' : 'bomb none');
        expect(p.fx.filter((f) => f.startsWith('valve mp_bomb')).at(-1)).toBe(`valve mp_bomb ${now}`);
        expect(p.bomb.inPlay()).toBe(!(now === 4 || now === 5));
        if (!earlier) expect(p.turrets.occupant(0)).toBe(3);
      });
    }
  }

  // ---- the coordinator's (5): a kept bomb's transients -- the blast and the pickup's sound -- are the joiner's: none ----
  for (const earlier of [false, true]) {
    it(`(5) a detonation kept from ${earlier ? 'an earlier round' : 'the current round'} plays no blast (base_explosion1) at the adoption; the bomb is gone as adopted; a live one after it does`, () => {
      const p = adopted((l) => {
        l.ev(WELCOME1); l.snap(2, []);
        l.ev(BOMBW(3, { planter: 1, plantingTeam: 'seal', detonateTick: 1000 })); l.snap(42, []);
        l.ev(BOMBW(5, { planter: 1, plantingTeam: 'seal', detonateTick: 1000 })); l.snap(1002, []);
        if (earlier) { l.ev({ ...START, round: 2, epoch: 2 } as ServerEvent); l.ev(BOMBW(1, { planter: null, plantingTeam: null })); l.snap(3002, [], 2); }
      }, 60);
      p.run(60, 61);
      expect(p.fx.filter((f) => f === 'base_explosion1')).toEqual([]);
      if (!earlier) expect(p.fx.filter((f) => f.startsWith('bomb ')).at(-1)).toBe('bomb none');
      if (earlier) {                                            // round 2's bomb planted and detonated live: its blast
        p.server(BOMBW(3, { planter: 1, plantingTeam: 'seal', detonateTick: 3700 }));
        p.server(BOMBW(5, { planter: 1, plantingTeam: 'seal', detonateTick: 3700 }));
        expect(p.fx.filter((f) => f === 'base_explosion1')).toEqual(['base_explosion1']);
      }
    });
  }

  it('(5) a pickup kept from the load plays no .FOOTBOMB at the adoption; the carrier carries as adopted; a live pickup after a drop does', () => {
    const p = adopted((l) => {
      l.ev(WELCOME1); l.snap(2, []);
      l.ev(BOMBW(1, { planter: null, plantingTeam: null })); l.ev(BOMBW(2, { carrier: 3, planter: null, plantingTeam: null })); l.snap(42, []);
    }, 60);
    p.run(60, 61);
    expect(JOINER_KEPT_PRESENTATION_READING).toBe('silent');
    expect(p.fx.filter((f) => f === '.FOOTBOMB')).toEqual([]);
    expect(p.bomb.state()?.carrier).toBe(3);
    p.server(BOMBW(1, { planter: null, plantingTeam: null }));
    p.server(BOMBW(2, { carrier: 3, planter: null, plantingTeam: null }));
    expect(p.fx.filter((f) => f === '.FOOTBOMB')).toEqual(['.FOOTBOMB']);
  });

  it('Codex C85b finding (1): round 1 decided by a defuse and round 2 begun during the load -- round 2\'s barrier after the adoption PLAYS', () => {
    const p = adopted(ROUND1_DEFUSED, 100);
    p.at(100.02);
    p.snap(3100, breached(1), 2);
    p.run(100.25, 101);
    expect(p.calls).toEqual(['100.25 voice ^PH_0031', '100.25 music MUS_MP_BREACH_1']);
  });

  it('Codex C85b finding (2): no line of round 1\'s result plays at the adoption (MP61\'s defenders\' defuse: ^PH_0003, BOMB DEFUSED, MUS_MP_TERR_WIN_BRA, ^*PT_0021)', () => {
    const p = adopted(ROUND1_DEFUSED, 100, MP61_BOMB);
    p.run(100, 106);
    expect(p.calls.filter((c) => /\^PH_0003|MUS_MP_TERR_WIN_BRA|\^\*PT_0021/.test(c))).toEqual([]);
  });

  /** MP61's own intro (`start`'s WAIT 5 then the side's intro music), as the pinned round cues give it. */
  const MP61_INTRO: RoundCues = { ...MP61, intro: (JSON.parse(readFileSync(new URL('./golden/round-cues.json', import.meta.url), 'utf8')) as { maps: Record<string, RoundCues> }).maps.MP61!.intro };
  const ROUND2_BEGUN = (l: Lobby): void => {
    l.ev(WELCOME1); l.snap(2, []);
    l.ev({ ...START, round: 2, epoch: 2 } as ServerEvent); l.snap(3002, [], 2); l.snap(3004, [], 2);
  };
  it('the second reader\'s (3): round 2 began during the load with no sound data yet; the data comes AFTER the adoption -- no intro of the kept round (a page welcomed mid-round hears none)', () => {
    const data = { in: false };
    const p = adopted(ROUND2_BEGUN, 100, MP61_INTRO, { data });
    p.run(100, 100.5);
    data.in = true;
    p.host.dataChanged();                                         // `GameAudio.setData` then the host's `dataChanged`, after the adoption
    p.run(100.5, 110);
    expect(p.calls.filter((c) => c.includes('INTRO'))).toEqual([]);
  });

  it('the second reader\'s (3), the control: a LIVE round start after the adoption, its data 1 s late -- its intro plays at its moment (LATE_STREAM_DATA_READING)', () => {
    const data = { in: false };
    const p = adopted(ROUND2_BEGUN, 100, MP61_INTRO, { data });
    p.run(100, 100.5);
    p.server({ ...START, round: 3, epoch: 3 } as ServerEvent);   // round 3 starts live at 100.5
    p.run(100.75, 101.5);
    data.in = true;
    p.host.dataChanged();
    p.run(101.5, 110);
    expect(p.calls.filter((c) => c.includes('INTRO'))).toEqual(['105.5 music MUS_MP_SEAL_INTRO_1']);
  });

  it('Codex C85b finding (4): the bomb\'s view gets the kept events in the room\'s order, each after the page has handled it', () => {
    const p = adopted(ROUND1_DEFUSED, 100);
    expect(p.log.filter((e) => e.startsWith('bomb-view ')).map((e) => e.slice(10))).toEqual(p.kept.map((e) => e.type));
    const turn = p.log.indexOf('bomb-view roundStart');
    expect(p.log[turn - 1]).toBe('page roundStart');            // round 2's start handled by the page before the bomb's view hears it
    expect(p.log.slice(0, turn - 1).filter((e) => e.startsWith('bomb-view ')).map((e) => e.slice(10))).toEqual(['welcome', 'bomb', 'bomb']);
  });

  it('B1: a barrier the lobby saw fall 50 s before the page came up is the joiner\'s: nothing at the first frame', () => {
    const p = adopted((l) => { l.ev(WELCOME1); for (let t = 2; t <= 3600; t += 2) l.snap(t, t >= 600 ? breached(1) : []); }, 60);
    p.at(60.02);
    expect(p.calls).toEqual([]);
    p.snap(3602, breached(1, 2));                               // the control: a barrier falling after the adoption plays
    p.run(60.25, 61);
    expect(p.calls).toEqual(['60.25 voice ^PH_0032', '60.25 music MUS_MP_BREACH_2']);
  });

  it('B1b: across a round turnover during the load, round 2\'s breach 20 s old at the adoption: nothing at the first frame', () => {
    const p = adopted((l) => {
      l.ev(WELCOME1); l.snap(600, breached(1));
      l.ev({ ...START, round: 2, epoch: 2 } as ServerEvent); l.snap(3602, [], 2); l.snap(4800, breached(2), 2); l.snap(6000, breached(2), 2);
    }, 100);
    p.at(100.02);
    p.run(100.25, 101);
    expect(p.calls).toEqual([]);
  });

  for (const [label, later] of [['the same snapshot', false], ['two snapshots later', true]] as const) {
    it(`B2, the joiner's rule: a Terrorist elimination and a breach in ${label}, both during the load, stood at the adoption: silent`, () => {
      const p = adopted((l) => {
        l.ev(WELCOME1); l.snap(2, []);
        l.ev({ type: 'eliminated', winner: 'terrorist' } as ServerEvent);
        l.snap(later ? 8 : 4, breached(1)); l.snap(10, breached(1));
      }, 30);
      p.at(30.02);
      p.run(30.25, 31);
      expect(p.calls).toEqual([]);
    });
  }

  for (const [label, dt] of [['1 s after it', 60], ['10 s after it', 600]] as const) {
    it(`B4: a defenders' defuse during the load and a breach ${label}, both before the adoption: nothing at the first frame`, () => {
      const p = adopted((l) => {
        l.ev(WELCOME1); l.snap(2, []);
        l.ev(BOMBW(3)); l.snap(42, []);
        l.ev(BOMBW(4, { defuser: 2 })); l.snap(1002, []);
        for (let t = 1004; t <= 1002 + dt + 300; t += 2) l.snap(t, t >= 1002 + dt ? breached(1) : []);
      }, 40);
      p.at(40.02);
      p.run(40.25, 41);
      expect(p.calls).toEqual([]);
    });
  }

  for (const held of [false, true]) {
    it(`B5: a defenders' defuse at 1002 during the load (its stop 1182), the adoption at 1902${held ? ', the held score kept' : ''}; a NEW barrier at 1950 after the page is up: silent`, () => {
      const p = adopted((l) => {
        l.ev(WELCOME1); l.snap(2, []);
        l.ev(BOMBW(3)); l.snap(42, []);
        l.ev(BOMBW(4, { defuser: 2 }));
        if (held) l.ev(HELD((99_999 - 1002) / 60));             // `Room.holdClock` in the defuse's step: (detonateTick - 1002) / 60
        for (let t = 1002; t <= 1902; t += 2) l.snap(t, []);
      }, 40);
      p.at(40.02);
      p.snap(1950, breached(1));
      p.run(40.25, 41);
      expect(p.calls).toEqual([]);
    });
  }

  it('(ii) its own tick: a SEAL detonation at 1850 during the load (stop 1970, before the watchers), the adoption at 1902; a barrier at 1950 plays, one at 1972 does not', () => {
    const at = (breach: number) => {
      const p = adopted((l) => {
        l.ev(WELCOME1); l.snap(2, []);
        l.ev(BOMBW(3, { detonateTick: 1850 })); l.snap(42, []);
        for (let t = 44; t <= 1848; t += 2) l.snap(t, []);
        l.ev(BOMBW(5, { detonateTick: 1850 }));
        for (let t = 1850; t <= 1902; t += 2) l.snap(t, []);
      }, 40);
      p.at(40.02);
      p.snap(breach, breached(1));
      p.run(40.25, 41);
      return p.calls.length;
    };
    expect(at(1950)).toBe(2);
    expect(at(1972)).toBe(0);
  });

  it('(ii) its own tick: a defenders\' defuse at 1850 during the load with the held score kept, the adoption at 1902; a barrier at 1950 (inside its 3 s) plays, one at 2032 does not', () => {
    const at = (breach: number) => {
      const p = adopted((l) => {
        l.ev(WELCOME1); l.snap(2, []);
        l.ev(BOMBW(3)); l.snap(42, []);
        for (let t = 44; t <= 1848; t += 2) l.snap(t, []);
        l.ev(BOMBW(4, { defuser: 2 }));
        l.ev(HELD((99_999 - 1850) / 60));
        for (let t = 1850; t <= 1902; t += 2) l.snap(t, []);
      }, 40);
      p.at(40.02);
      p.snap(breach, breached(1));
      p.run(40.25, 41);
      return p.calls.length;
    };
    expect(at(1950)).toBe(2);
    expect(at(2032)).toBe(0);
  });
});
