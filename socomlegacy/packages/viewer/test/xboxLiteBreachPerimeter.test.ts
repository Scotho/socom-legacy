// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Matrix4 } from 'three';
import { HELD_RIFLE, HELD_SIDEARM, type EffectProgram } from '@s2u/scene';
import type { StreamPlay } from '../src/audio';
import type { MapMeta } from '../src/mapMeta';
import { pinnedMatchSocket } from '../src/connectHost';
import { NetClient, type WebSocketLike } from '../src/net/client';
import { encodeSnapshot } from '../src/net/codec';
import type { ServerEvent } from '../src/net/protocol';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { PerimeterCue } from '../src/perimeterCues';
import type { RemotePlayers } from '../src/remotePlayers';
import { RoundAudioHost } from '../src/roundAudioHost';
import type { RoundCues } from '../src/roundCues';
import type { SceneProgram } from '../src/sceneHealth';
import { groundGrid, packGround, type WalkMode } from '../src/walk';
import { WorldState } from '../src/worldState';
import type { BodyRig } from '../src/xboxPrototype/runtimeAssets';
import type { WalkingSound } from '../src/xboxPrototype/sound';
import { walkingRuntime } from '../src/xboxPrototype/walkingRuntime';

/**
 * LITE-BREACH part 3 (LATER 2790; simulation track; reading, pending review): the breach announcement on the Lite. The
 * full page's PERIMETER BREACHED watcher (`../src/perimeterWatch`, moved unchanged out of `../src/netPage`; research 174
 * s10.11) mounted on the Xbox Lite page (`../src/xboxPrototype/walkingRuntime`), fed the events the full page feeds it.
 * The two pages take the SAME socket messages -- a welcome, a round start, the room's snapshots carrying the world's
 * environment -- each over a real `WorldState` of the same map and a real `RoundAudioHost`, and their round audio's
 * `perimeter(valve, post, tick)` calls are compared.
 *
 * The map is a stand-in for MP61's two first barriers as `netPagePerimeter.test.ts` holds them (their nodes, their
 * actions' `destroy_accessN` as the disc decodes them; research 174 s10.11), the cues MP61's watchers as written there.
 */

const all = <T>(x: T) => ({ 0: x, 8: x, 16: x });
const watcher = (n: number, voice: string, music: string): PerimeterCue => ({
  sequence: `music${n}`, valve: `set_access${n}`, stoppedBy: ['bomb_timer', 'breach_success', 'start'],
  afterBomb: { detonated: { seal: all({ after: 2, turn: 'before' }), terrorist: all({ after: 0, turn: 'after' }) }, defused: { seal: {}, terrorist: all({ after: 3, turn: 'after' }) } },
  afterDecision: { sealElimination: all({ after: 0, turn: 'before' }), terroristElimination: all({ after: 0, turn: 'after' }), timeout: all({ after: 0, turn: 'after' }) },
  steps: [{ sound: voice, slot: false }, { sound: music, slot: true }, { message: 'PERIMETER BREACHED', locId: null, scale: 0.7 }],
});
const MP61: RoundCues = {
  map: 'MP61', intro: all([]), introRespawn: null, elimination: { seal: all([]), terrorist: all([]) }, timeExpired: [], objective: {},
  perimeter: [watcher(1, '^PH_0031', 'MUS_MP_BREACH_1'), watcher(2, '^PH_0032', 'MUS_MP_BREACH_2')],
};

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
      ] },
    ],
  } as unknown as EffectProgram,
});
const PATHS = [1, 2].flatMap((n) => [`worldmodel/access${n}`, `worldmodel/access${n}/good_parts`, `worldmodel/access${n}/good_parts/di_good`, `worldmodel/access${n}/whats_left`]);
const id = (n: number, part: number): number => (n - 1) * 4 + part;          // 1 good_parts, 2 di_good, 3 whats_left
const breached = (...ns: number[]) => ns.flatMap((n) => [{ id: id(n, 1), active: false }, { id: id(n, 2), active: false }, { id: id(n, 3), active: true }]);

function meta(): MapMeta {
  const instances = PATHS.map((path, i) => ({ id: i, path, node: path.split('/').pop()!, modelName: 'worldmodel', root: path }));
  return {
    stem: 'MP61', diagnostics: [], instances, instanceByPath: new Map(instances.map((i) => [i.path, i.id])),
    initial: PATHS.filter((p) => p.endsWith('whats_left')).map((path) => ({ path, deactivate: true, saveActive: true, saveTransform: false, saveParent: false })),
    actions: [1, 2].map((n) => ({ node: `access_action${n}`, path: `worldmodel/access${n}/access_action${n}`, at: [0, 0, 0], type: '', typeCode: 8,
      valve: `set_access${n}`, anims: [`destroy_access${n}`], team: null, range: 32, elevation: -1, points: 2, bitmap: '' })),
    scene: { destructibles: [], programs: [destroyAccess(1), destroyAccess(2)] },
  } as unknown as MapMeta;
}
const floor = () => packGround({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
  [{ modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-200, 0, 200, 200, 0, 200, 200, 0, -200, -200, 0, -200]) }],
  [{ modelName: 'worldmodel', path: 'worldmodel/floor', first: 0, count: 1 }]);

/** A round audio over a fake output that holds the map's cues (both pages the same kind). */
function roundAudio() {
  const audio = {
    roundCues: () => MP61, playMusic: (): StreamPlay => 'played', playStream: (): StreamPlay => 'played',
    stopMusic: () => undefined, stopTransient: () => undefined, dropSceneSlots: () => undefined,
  };
  const host = new RoundAudioHost(audio as never, () => 0);
  const perimeter = vi.spyOn(host, 'perimeter'), holds = vi.spyOn(host, 'perimeterHold');
  return { audio, host, calls: () => perimeter.mock.calls.map(([valve, , tick]) => [valve, tick]), holds: () => holds.mock.calls.map(([r]) => r) };
}

/** The room's messages, the same bytes to both pages. */
let revision = 1;
const welcome = (states: ReturnType<typeof breached>, more: Record<string, unknown> = {}): string => JSON.stringify({
  type: 'welcome', id: 1, version: 9, map: 'MP61', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'Tester',
  players: [], rules: 'classic', round: 1, rounds: 11, ghost: false, epoch: 1, phase: 'play', startTick: 0,
  env: { revision: ++revision, epoch: 1, states }, ...more,
});
const roundStart = (round: number): string => JSON.stringify({ type: 'roundStart', round, seconds: 900, wins: { seal: 0, terrorist: 0 }, rounds: 11, epoch: round, startTick: 0 } as ServerEvent);
const snapshot = (states: ReturnType<typeof breached>, tick: number, epoch = 1) =>
  encodeSnapshot({ tick, own: null, bodies: [], env: { revision: ++revision, epoch, states } });

/** A page's fake walk for a lobby's client (`netPagePerimeter.test.ts`'s). */
const lobbyWalk = () => ({
  setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined,
  setTrigger: () => undefined, setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk',
}) as unknown as WalkMode;
/**
 * A lobby's client that heard `messages` through the map's load (the welcome among them, snapshots laid with no world):
 * the client a page adopts, and the events its lobby kept (`GameLobbyHandOff.heard`: every message but the snapshots).
 */
function lobby(messages: readonly (string | Uint8Array)[]) {
  let socket: WebSocketLike | null = null;
  const client = new NetClient({ url: 'ws://test/ws', map: 'MP61', name: 'Tester',
    socket: () => (socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike) } as never, lobbyWalk() as never);
  socket!.onopen?.({} as Event);
  for (const data of messages) socket!.onmessage?.({ data } as MessageEvent);
  const events = messages.filter((m): m is string => typeof m === 'string').map((m) => JSON.parse(m) as ServerEvent);
  return { client, events, send: (data: string | Uint8Array) => { socket!.onmessage?.({ data } as MessageEvent); } };
}

/** The Lite: the real runtime over a stub socket, its match's sound lent as `./matchLoader` lends it (`WalkingExtras.sound`). */
function lite(o: { late?: boolean; adopt?: readonly (string | Uint8Array)[] } = {}) {
  let socket!: WebSocketLike;
  vi.stubGlobal('WebSocket', class {
    readyState = 1; bufferedAmount = 0; binaryType = 'arraybuffer';
    onopen = null; onclose = null; onmessage = null; onerror = null;
    constructor() { socket = this as unknown as WebSocketLike; }
    send() {}
    close() { this.readyState = 3; }
  });
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const canvas = document.createElement('canvas'); document.body.append(canvas);
  const identity = () => new Float32Array(new Matrix4().elements);
  const body: BodyRig = { model: 'fixture', height: 20, at: null, fittings: [],
    parts: ['skel_root', 'rhand'].map((name, i) => ({ name, parent: i ? 0 : -1, bindLocal: identity(), bindWorld: identity(), bbox: new Float32Array([-1, -1, -1, 1, 1, 1]) })) };
  const r = roundAudio();
  const none = () => undefined;
  const sound = {
    audio: { ...r.audio, pump: none, play: none, setData: none }, roundAudio: r.host,
    screen: none, frame: none, playEvent: none, remoteStep: none, setData: none, setLoops: none, dispose: none, sceneSound: none,
    ladderSlide: none, heartbeat: none, ladderLand: none, fireEvent: none, roundFired: none, roundPast: none, reloadSound: none, animCallback: none, effect: none,
  } as unknown as WalkingSound;
  // The real launch adopts the game lobby's client (`./matchLoader`: `online.adopt`), its kept events replayed at the mount.
  const adopted = o.adopt ? lobby(o.adopt) : null;
  const runtime = walkingRuntime(canvas, { ground: floor(), meta: meta(), doors: [], camera: null, origin: [0, 0, 0], metersPerUnit: 0.1 } as never,
    { clips: [], table: null } as never, [body],
    { url: 'ws://fixture.invalid', map: 'MP61', name: 'Fixture', ...(adopted ? { adopt: { client: adopted.client, events: adopted.events } } : {}) },
    undefined, null, o.late ? {} : { sound: () => sound });
  if (!adopted) socket.onopen?.({} as Event);
  return { ...r, runtime, sound,
    send: (data: string | Uint8Array) => { if (adopted) adopted.send(data); else socket.onmessage?.({ data } as MessageEvent); },
    frame: () => { runtime.step(1 / 60, performance.now()); },
    dispose: () => { runtime.dispose(); canvas.remove(); } };
}

/** The full page: `NetPage` over its own socket and a world of the same map (`netPagePerimeter.test.ts`'s deps). */
function full(o: { adopt?: readonly (string | Uint8Array)[] } = {}) {
  let socket: WebSocketLike | null = null;
  const r = roundAudio();
  const g = floor(), world = new WorldState(meta(), g, groundGrid(g));
  world.applyInitial();
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined,
    setTrigger: () => undefined, setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk',
  } as unknown as WalkMode;
  const remote = { setTeam: () => undefined, forget: () => undefined, died: () => undefined, clear: () => undefined, frame: () => undefined } as unknown as RemotePlayers;
  const hud = { postMessage: () => undefined, setTimer: () => undefined, setHealth: () => undefined, setScoreRows: () => undefined, setRoundScreen: () => undefined, startRound: () => undefined };
  const deps = {
    walk, remote, hud, clips: () => null, remoteGrenade: () => undefined, spectate: () => undefined, respawned: () => undefined,
    roundEffects: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM], roundAudio: r.host, world: () => world,
    socket: (): WebSocketLike => (socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike),
  } as unknown as NetPageDeps;
  // LOBBY ADOPTION (`NetPageDeps.game.adopt`, `netPagePerimeter.test.ts`'s): the page takes the lobby's client and replays its events.
  const adopted = o.adopt ? lobby(o.adopt) : null;
  const pinned = pinnedMatchSocket('', { protocol: 'https:', host: 'site.test', origin: 'https://site.test' }, false);
  const net = adopted
    ? new NetPage({ ...deps, game: { id: 7, ticket: 'tkt', pinned, holds: () => {}, ended: () => {}, adopt: { client: adopted.client, events: adopted.events } } } as unknown as NetPageDeps,
      pinned.url, 'MP61', 'Tester', undefined, false, 'classic')
    : new NetPage(deps, 'ws://test/ws', 'MP61', 'Tester', undefined, false, 'classic');
  if (!adopted) socket!.onopen?.({} as Event);
  return { ...r, net,
    send: (data: string | Uint8Array) => { if (adopted) adopted.send(data); else socket!.onmessage?.({ data } as MessageEvent); },
    frame: () => { net.frame(1 / 60, {} as never, false); },
    dispose: () => { net.close(); } };
}

/** Both pages, one sequence. */
function both(o: { late?: boolean; adopt?: readonly (string | Uint8Array)[] } = {}) {
  const pages = [lite(o), full(o)] as const;
  return {
    lite: pages[0], full: pages[1],
    send: (data: string | Uint8Array) => { for (const p of pages) p.send(data); },
    frames: (n = 2) => { for (let i = 0; i < n; i++) for (const p of pages) p.frame(); },
    dispose: () => { for (const p of pages) p.dispose(); },
  };
}

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('LITE-BREACH part 3: the breach announcement on the Lite (LATER 2790)', () => {
  it('a barrier\'s valve set gives the Lite the full page\'s perimeter call (valve, tick), once a round', () => {
    const b = both();
    b.send(welcome([])); b.send(roundStart(1)); b.frames();
    b.send(snapshot(breached(1), 40)); b.frames();
    b.send(snapshot(breached(1), 42)); b.frames();               // the same breach, again: nothing more
    expect(b.full.calls()).toEqual([['set_access1', 40]]);
    expect(b.lite.calls()).toEqual(b.full.calls());
    b.send(roundStart(2)); b.send(snapshot([], 60, 2)); b.frames();
    b.send(snapshot(breached(1), 80, 2)); b.frames();             // the next round: its watcher again
    expect(b.full.calls()).toEqual([['set_access1', 40], ['set_access1', 80]]);
    expect(b.lite.calls()).toEqual(b.full.calls());
    b.dispose();
  });

  it('a joiner\'s first world gives none (PERIMETER_JOINER_PLACEHOLDER); a barrier falling after it does', () => {
    const b = both();
    b.send(welcome(breached(1))); b.frames();                     // access1 down before the join
    expect(b.full.calls()).toEqual([]);
    expect(b.lite.calls()).toEqual([]);
    b.send(snapshot(breached(1, 2), 50)); b.frames();
    expect(b.full.calls()).toEqual([['set_access2', 50]]);
    expect(b.lite.calls()).toEqual(b.full.calls());
    b.dispose();
  });

  it('OT.R282: in an owner\'s respawn match neither page tells a breach, to a joiner with no round start nor after one', () => {
    const b = both();
    b.send(welcome([], { rules: 'respawn', rounds: 1 })); b.frames();
    b.send(snapshot(breached(1), 40)); b.frames();
    b.send(roundStart(1)); b.send(snapshot([], 60)); b.frames();
    b.send(snapshot(breached(2), 80)); b.frames();
    expect(b.full.calls()).toEqual([]);
    expect(b.lite.calls()).toEqual([]);
    b.dispose();
  });

  it('a welcome into a SEAL detonation\'s hold hands the round audio the same result and tick (Codex C85 (4))', () => {
    const b = both();
    b.send(welcome([], { tick: 3060, phase: 'decided', decided: { winner: 'seal', reason: 'bomb' },
      objective: { state: 5, pos: [0, 0, 0], carrier: null, planter: 1, plantingTeam: 'seal', defuser: null, detonateTick: 3000, pickupAfterTick: 0 } }));
    b.frames();
    expect(b.full.holds()).toEqual([{ kind: 'detonated', owner: 'seal', team: 'seal', tick: 3000 }]);
    expect(b.lite.holds()).toEqual(b.full.holds());
    b.dispose();
  });

  it('a sound lent after the mount (`setSound`) still takes the watcher\'s calls and its decision clock', () => {
    const b = both({ late: true });
    const clock = vi.spyOn(b.lite.host, 'setPerimeterClock');
    b.send(welcome([])); b.send(roundStart(1)); b.frames();
    b.lite.runtime.setSound(b.lite.sound);
    expect(clock).toHaveBeenCalledOnce();
    b.send(snapshot(breached(2), 70)); b.frames();
    expect(b.full.calls()).toEqual([['set_access2', 70]]);
    expect(b.lite.calls()).toEqual(b.full.calls());
    b.dispose();
  });

  it('N1: an ADOPTED client (the Lite\'s real launch) -- a kept welcome into a defuse hold, its score, a kept bomb, a breach heard in the load -- the same calls', () => {
    // `../src/perimeterWatch`: the welcome's hold awaits the held score (`hold`, `score`, C85b (6)); a kept bomb result is
    // dated in the adoption's replay (`adoptBomb`, C85b), which awaits the next held score; the world as adopted is the
    // joiner's, silent (`adoptEnd`). The SEALs planted; the defenders (the Terrorists) defused.
    const DEFUSED = { state: 4, pos: [0, 0, 0], carrier: null, planter: 1, plantingTeam: 'seal', defuser: 2, detonateTick: 3600, pickupAfterTick: 0 };
    const score = (timeLeft: number): string => JSON.stringify({ type: 'score', rows: [], timeLeft, clockHeld: true, spectators: [], wins: { seal: 0, terrorist: 0 } });
    const b = both({ adopt: [
      welcome([], { tick: 3060, phase: 'decided', decided: { winner: 'terrorist', reason: 'bomb' }, objective: DEFUSED }),
      snapshot(breached(1), 3062),                                // access1 fell while the page loaded
      score(10), JSON.stringify({ type: 'bomb', ...DEFUSED }),
    ] });
    b.frames();
    expect(b.full.calls()).toEqual([]);                           // the breach the lobby heard: the joiner's, silent
    b.send(score(9.5)); b.frames();                               // a live held score
    b.send(snapshot(breached(1, 2), 3100)); b.frames();
    expect(b.full.holds()).toEqual([
      { kind: 'defused', owner: 'terrorist', team: 'seal', tick: null },
      { kind: 'defused', owner: 'terrorist', team: 'seal', tick: 3600 - 10 * 60 },
      { kind: 'defused', owner: 'terrorist', team: 'seal', tick: 3600 - 9.5 * 60 },
    ]);
    expect(b.full.calls()).toEqual([['set_access2', 3100]]);
    expect(b.lite.holds()).toEqual(b.full.holds());
    expect(b.lite.calls()).toEqual(b.full.calls());
    b.dispose();
  });
});
