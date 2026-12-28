// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Matrix4 } from 'three';
import { CLAYMORE, GAME_FRAME_DT, HELD_RIFLE, launchGrenade, M67, stepGrenade, type EffectOp, type EffectProgram, type ThrowableRecord, type WorldPoly } from '@s2u/scene';
import type { GameAudio, StreamPlay } from '../src/audio';
import type { EffectData } from '../src/effectData';
import type { GateSpec } from '../src/gates';
import { C4_SERVER_DETONATE_GRACE_S_ADAPTATION, GrenadeCore, type GrenadeSource } from '../src/grenadeCore';
import { ACTION_TYPE_CODES } from '../src/mapActions';
import type { MapMeta } from '../src/mapMeta';
import { BAKED_LOADOUT, type SimKits } from '../src/loadout';
import { PICKUP_SOUND } from '../src/bombPage';
import type { BannerLine } from '../src/hud';
import { FONT_TEXT_01 } from '../src/hudFont';
import { HudState } from '../src/hudState';
import * as hudTags from '../src/hudTags';
import { oneShotSeconds } from '../src/locomotion';
import type { MatchLoader, MatchMountOptions } from '../src/matchMount';
import type { NetClient, WebSocketLike } from '../src/net/client';
import { encodeSnapshot } from '../src/net/codec';
import { enterKeptReplay, leaveKeptReplay, noteHeard, replayingKept } from '../src/net/keptEvents';
import type { BombWire } from '../src/net/objective';
import { BodyFlag, JOIN_STATE_VERSION, TICK_HZ, type BodyState, type EnvWire, type ServerEvent } from '../src/net/protocol';
import { RoundAudioHost } from '../src/roundAudioHost';
import type { RoundCues } from '../src/roundCues';
import { ThrowPose } from '../src/throwPose';
import { groundGrid, packGround, Walker, type GroundData, type TraversalHooks, WalkMode } from '../src/walk';
import type { Traversal } from '../src/traversal';
import { bareMeta, WorldState } from '../src/worldState';
import { PrototypeCombatInput } from '../src/xboxPrototype/combatInput';
import { keptAged, keptSilentHud, keptSilentSound, keptSince } from '../src/xboxPrototype/keptSilent';
import { lightweightMatchLoader, PENDING_EVENTS, type LightweightMatchReport } from '../src/xboxPrototype/matchLoader';
import { rawPrototype } from '../src/xboxPrototype/raw';
import type { BodyRig } from '../src/xboxPrototype/runtimeAssets';
import { walkingSound, type WalkingSound } from '../src/xboxPrototype/sound';
import { walkingEffects } from '../src/xboxPrototype/walkingEffects';
import { walkingObjectives, type WalkingObjectivesDeps } from '../src/xboxPrototype/walkingObjectives';
import { walkingRuntime } from '../src/xboxPrototype/walkingRuntime';

/**
 * XP-LITE-KEPT (lane XBOX-PERF; SIMULATION track, GUARDED: what the Lite page draws and plays). The Xbox lightweight
 * page's adoption of the lobby's kept events -- `../src/net/keptEvents`' THIRD DOOR (its header: "the Xbox lite runtime's
 * `hear` over `adopt.events`"). Its STATE mirrors the full page's (research 250 s2; Codex C85b (ii); `../src/matchMount`
 * `join`: `acts.follow(net.client)`, then `net.replayAdopted(ev => acts.roomEvents.emit(ev))`): each kept event handled by
 * the runtime and then by the objectives (the bomb page, the switches), in the room's order, AFTER the follow's reset.
 * What it PRESENTS is `JOINER_KEPT_PRESENTATION_READING` (R2749, the adoption is the welcome): every kept event folds into
 * state and presents nothing, the door's replay running inside the kept-replay signal as `../src/netPage` `replayKept`'s.
 * The network boundary is the stubbed socket; nothing here claims a browser run.
 */

vi.mock('../src/hudTags', async (original) => {
  const real = await original<typeof import('../src/hudTags')>();
  return { ...real, teamTagInput: vi.fn(real.teamTagInput) };
});

/** The raw WebGL2 renderer stood in for: the loader's mount is what is run here, its drawing is not (`loaded`). */
vi.mock('../src/xboxPrototype/raw', () => ({ rawPrototype: vi.fn() }));

/** The Lite's effects player, the real one, its mount watched: a case reads the player a runtime made (`effectData`). */
vi.mock('../src/xboxPrototype/walkingEffects', async (original) => {
  const real = await original<typeof import('../src/xboxPrototype/walkingEffects')>();
  return { ...real, walkingEffects: vi.fn(real.walkingEffects) };
});

const clean: (() => void)[] = [];
afterEach(() => {
  for (const dispose of clean.splice(0).reverse()) dispose();
  vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.mocked(hudTags.teamTagInput).mockClear(); vi.mocked(walkingEffects).mockClear();
});

/** A HudState stand-in (`./xboxTagsFeed.test.ts`'s): the RawHud's state with no submission; the message window's posts read back. */
class TestHud extends HudState {
  protected build() {} protected clear() {} protected hasDrawables() { return true; }
  sizes() { return { white: { width: 1, height: 1 }, [FONT_TEXT_01.texture]: { width: 256, height: 256 } }; }
  lines(): BannerLine[] { return this.posts.flatMap(post => post.lines); }
}

const identity = () => new Float32Array(new Matrix4().elements);
const body: BodyRig = { model: 'fixture', height: 20, at: null,
  fittings: [{ name: 'Satchel', model: 'satchel', part: 0, offset: identity() }],
  parts: ['skel_root', 'head', 'neck', 'rhand'].map((name, i) => ({ name, parent: i ? 0 : -1,
    bindLocal: identity(), bindWorld: identity(), bbox: new Float32Array([-1, -1, -1, 1, 1, 1]) })) };
/**
 * Codex C107 (1): a Forge switch's face the action ray can strike -- synthetic, 4 x 10 units, 8 units ahead of the spawn --
 * in both windings (the ray keeps the one it meets from the front, `../src/equipment` `actionRayDetail`), a camera-class
 * surface (`ditype` 2) the aim does not keep (`cameratype` 1, `../src/net/aimQuery` `aimHitKept`), so the eye query hands
 * it to the action record. `AIM` is the use ray straight at it, from 5 units over the feet.
 */
const SWITCH_FACE = 'worldmodel/forge_switch_0';
const AIM = { eye: [0, 5, 0] as [number, number, number], far: [0, 5, -100] as [number, number, number] };
const switchFace = (points: number[]): WorldPoly => ({ modelName: 'worldmodel', path: SWITCH_FACE, region: 0, ditype: 2, material: 25, ptcount: 4, cameratype: 1,
  points: Float32Array.from(points) });
const floor = (face = false) => packGround({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
  [{ modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-200, 0, 200, 200, 0, 200, 200, 0, -200, -200, 0, -200]) },
  ...(face ? [switchFace([-2, 0, -8, 2, 0, -8, 2, 10, -8, -2, 10, -8]), switchFace([-2, 0, -8, -2, 10, -8, 2, 10, -8, 2, 0, -8])] : [])],
  [{ modelName: 'worldmodel', path: 'worldmodel/ground', first: 0, count: 1 }, ...(face ? [{ modelName: 'worldmodel', path: SWITCH_FACE, first: 1, count: 2 }] : [])]);
/**
 * Codex C107 (4): a synthetic lever gate in the shape `./gatePage.test.ts`'s LATER 307 rig uses (no game data): the lever's
 * program flips its own valve, turns its handle (node 2) -100 degrees about X over 0.5 s and slides the leaf (node 3); the
 * gate holds the lever and that handle. Its flags start no set (`../src/mapMeta` `AUTOSTART_INITIAL_READING`).
 */
const HANDLE = 'worldmodel/lever_1/gatehand', IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
type Q = [number, number, number, number];
const Q0: Q = [0, 0, 0, 1], Q1: Q = [-0.7660444378852844, 0, 0, 0.6427876353263855];
const turn = (from: Q, to: Q): EffectOp => ({ op: 'fromTo', node: 2, flags: 0x60, seconds: 0.5, from: [0, 0, 0], to: [0, 0, 0], rotation: { from, to } });
const slide = (y: number): EffectOp => ({ op: 'fromTo', node: 3, flags: 9, seconds: 3, from: [0, 0, 0], to: [0, 0, y], translation: { from: null, to: [0, y, 0], rate: [0, y / 3, 0] } });
const flip = (operand: number): EffectOp => ({ op: 'valve', valve: 'NA', operation: 0x0b, operand, context: true });
const LEVER: EffectProgram = { name: 'gate_openclose1', root: 1, flags: 34, nodes: ['NA', 'lever_1', 'gatehand', 'gate_move1'], sequences: [
  { name: 'NA', activation: 1, ops: [{ op: 'if', conditions: [{ kind: 'valve', valve: 'NA', operation: 2, operand: 0, context: true }] },
    flip(1), turn(Q0, Q1), { op: 'callSequence', sequence: 'gateopen' }, { op: 'else' }, flip(0), turn(Q1, Q0), { op: 'callSequence', sequence: 'gateclose' }, { op: 'endif' }] },
  { name: 'gateopen', activation: 2, ops: [slide(35)] }, { name: 'gateclose', activation: 2, ops: [slide(-35)] }] };
const LEVER_GATE: GateSpec = { index: 0, node: 'gate_move1', path: 'worldmodel/access1/gate_move1', local: IDENTITY, parent: IDENTITY, owners: [],
  sweep: { minX: -40, maxX: 40, minZ: -40, maxZ: 80 }, open: [0, 35, 0], seconds: 3,
  levers: [{ action: 0, node: 'epanel_di1', path: 'worldmodel/epanel_di1', valve: 'gate1', program: LEVER, handles: [{ node: 2, path: HANDLE, local: IDENTITY, parent: IDENTITY }] }] };
/** Codex C107 (4): a Forge layout's own program (`../src/effectRunner` `isForgeScriptProgram`), so the world takes the game valves. */
const FORGE_SCRIPT = { program: { name: 'forge_map_script_run', root: 1, flags: 0, nodes: ['NA', 'forge/map_script'], sequences: [] }, search: [0, 0] };
/**
 * The map: a floor, and (for a switch case) one SWITCH record (`ACTION_TYPE_CODES.SWITCH`, Codex C107 (1)): `true` one with no
 * program -- its presentation run is the world's; 'forge' a Forge switch (`forge_switch_<n>_valve`, once a round:
 * USED_SWITCH_PROMPT_ADAPTATION) on its face, on a world running a Forge program; 'lever' the gate lever above.
 */
type Switches = boolean | 'forge' | 'lever';
const map = (switches: Switches = false) => {
  const meta = bareMeta(), SWITCH = ACTION_TYPE_CODES.SWITCH!;
  if (switches === true) meta.actions.push({ node: 'switch_0', path: 'forge/switch_0', type: 'SWITCH', typeCode: SWITCH, team: 0, at: [0, 0, 0],
    range: 15, elevation: 15, bitmap: 'action_lever.tif', points: 0, valve: 'set_switch_0', anims: [] });
  if (switches === 'forge') {
    meta.actions.push({ node: 'forge_switch_0', path: SWITCH_FACE, type: 'SWITCH', typeCode: SWITCH, team: null, at: [0, 5, -8],
      range: 15, elevation: 15, bitmap: 'action_lever.tif', points: 0, valve: 'forge_switch_0_valve', anims: [] });
    meta.scene = { destructibles: [], programs: [FORGE_SCRIPT] } as unknown as MapMeta['scene'];
  }
  if (switches === 'lever') {
    meta.actions.push({ node: 'epanel_di1', path: 'worldmodel/epanel_di1', type: 'SWITCH', typeCode: SWITCH, team: null, at: [0, 0, 0],
      range: 15, elevation: -1, bitmap: '', points: 0, valve: 'gate1', anims: ['gate_openclose1'] });
    meta.scene = { destructibles: [], programs: [{ program: LEVER, search: [0, 0, 1, 0], parents: [0, 0, 0, 0] }] } as unknown as MapMeta['scene'];
  }
  return { ground: floor(switches === 'forge'), meta, doors: [], ...(switches === 'lever' ? { gates: [LEVER_GATE] } : {}), camera: null,
    origin: [0, 0, 0] as [number, number, number], metersPerUnit: 0.1,
    throwableModels: ['a_smoke_grenade', M67.model], typeModels: { seal: [0], terrorist: [0], escortees: [{ character: 'mp_fem1', model: 0 }] } };
};
const clips = { clips: [], table: null };
/** The own seat's death clip (L3): 30 keys at playback 1, its one-shot `oneShotSeconds(1, 30)`. */
const DEATH = 'death_front';
const DEATH_CLIPS = { clips: [{ name: DEATH, version: 5, duration: 1, frameCount: 30, rate: 30, unknown10: -1, unknown14: 1, parts: [] }], table: null };
const URL = 'ws://fixture.invalid';
/** The round's cues as the disc's `objectives` scripts give them (`./roundCues.parity.test.ts` holds the golden to the disc). */
const CUES = (JSON.parse(readFileSync(new globalThis.URL('./golden/round-cues.json', import.meta.url), 'utf8')) as { maps: Record<string, RoundCues> }).maps;

const wire = (over: Partial<BombWire>): BombWire => ({ state: 1, pos: [10, 0, 10], carrier: null, planter: null, plantingTeam: null,
  defuser: null, detonateTick: null, pickupAfterTick: 0, ...over } as BombWire);
const bombEvent = (over: Partial<BombWire>) => ({ type: 'bomb', ...wire(over) }) as ServerEvent;
const welcome = (objective: BombWire, over: Record<string, unknown> = {}) => ({ type: 'welcome', id: 1, version: 4, map: 'MP2', tick: 0, role: 'player', team: 'seal',
  queue: 0, name: 'Fixture', players: [{ id: 1, name: 'Fixture', team: 'seal' }, { id: 2, name: 'Peer', team: 'terrorist' }, { id: 3, name: 'Third', team: 'terrorist' }],
  phase: 'play', startTick: 1, objective, ...over }) as unknown as ServerEvent;
const roundStart = { type: 'roundStart', round: 2, seconds: 300, wins: { seal: 0, terrorist: 1 }, rounds: 5, epoch: 1, startTick: 100 } as ServerEvent;
const action = (by: number) => ({ type: 'action', action: 0, by }) as ServerEvent;
const kill = (victim: number, killer: number) => ({ type: 'kill', killer, victim, weapon: null, how: 'weapon', clip: null }) as unknown as ServerEvent;
const throwOf = (kind: string, pid?: number) => ({ type: 'grenade', id: 2, kind, from: [0, 10, -50], velocity: [0, 0, 1], ...(pid === undefined ? {} : { pid }) }) as unknown as ServerEvent;
const shot = { type: 'shot', id: 2, weapon: 0, from: [0, 10, -50], to: [0, 10, 50], normal: null, material: 0 } as unknown as ServerEvent;
const flash = { type: 'blast', flash: 3, after: 0 } as unknown as ServerEvent;
const eliminated = { type: 'eliminated', winner: 'seal' } as unknown as ServerEvent;
/** A round's result as `roundOver` and the join envelope carry it, and an envelope (`../src/net/protocol` `JoinWire`). */
const RESULT = { round: 1, winner: 'seal', wins: { seal: 1, terrorist: 0 }, matchOver: false, screens: [{ screen: 'roundComplete', seconds: 12 }] };
const joined = (over: Record<string, unknown>) => ({ v: JOIN_STATE_VERSION, projectiles: [], corpses: [], ghosts: [], ...over });
/** The page's clock held still; `ms` moves it. */
function frozenClock(): { ms: number } {
  const clock = { ms: 1e6 };
  vi.spyOn(performance, 'now').mockImplementation(() => clock.ms);
  return clock;
}

/** The peer's body as the room's snapshot carries it (`../src/net/protocol` `BodyState`), alive (or dead) and spawned. */
const peer = (alive = true): BodyState & { spawns: number } => ({ id: 2, feet: [0, 0, -50], yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0,
  flags: alive ? BodyFlag.Alive | BodyFlag.Raised : 0, stance: 0, landing: 0, jumps: 0, ground: 0, groundForward: 0, groundRight: 0, groundCls: -1,
  stickSnaps: 0, action: 0, actionSerial: 0, actionT: 0, actionSeconds: -1, overlay: 0, overlayT: 0, overlaySeconds: 0, turnRate: 0,
  trav: 0, travFrame: 0, travRootY: Number.NaN, travBlend: 0, travBlendWeight: 0, peek: 0, weapon: BAKED_LOADOUT[0], slot: 0, spawns: 1 } as BodyState & { spawns: number });

/** What the room does on the lobby's connection while the map loads: an event heard, a snapshot (its tick, the environment it names), a keeper's copy. */
type Lobby = { ev(event: ServerEvent): void; snap(tick: number, env?: EnvWire): void; copy(event: ServerEvent): void };
/** The kept events, each heard in turn (no snapshot: each stamped with the welcome's tick). */
const keep = (...events: ServerEvent[]) => (l: Lobby) => { for (const event of events) l.ev(event); };

/**
 * The lobby's client as the front end hands it on (`../src/xboxPrototype/matchLoader`): opened and welcomed by another
 * walk (here a first runtime, released -- the client given back open, as `release` gives it to the lobby), having heard
 * the room's events on its own socket. The lobby keeps each event BY REFERENCE -- the very object the client handed its
 * listeners, stamped with its receipt tick (`../src/net/keptEvents` `noteHeard`) -- as `LobbyMatch.event` and the
 * loader's `pending` do; `copy` keeps one a keeper copied (never heard: unstamped). Its socket stays the adopted
 * runtime's (`server` sends it live events).
 */
function lobbyClient(script: (l: Lobby) => void, switches: Switches = false) {
  let socket!: WebSocketLike;
  vi.stubGlobal('WebSocket', class {
    readyState = 1; bufferedAmount = 0; binaryType = 'arraybuffer';
    onopen = null; onclose = null; onmessage = null; onerror = null;
    constructor() { socket = this as unknown as WebSocketLike; }
    send() { /* the room is not modelled */ }
    close() { this.readyState = 3; }
  });
  const canvas = document.createElement('canvas'); document.body.append(canvas);
  const lobby = walkingRuntime(canvas, map(switches), clips, [body], { url: URL, map: 'MP2', name: 'Fixture' });
  const lobbySocket = socket;
  lobbySocket.onopen?.({});
  const kept: ServerEvent[] = [];
  const off = lobby.client()!.on(event => { kept.push(event); });
  script({
    ev: event => lobbySocket.onmessage?.({ data: JSON.stringify(event) }),
    snap: (tick, env) => lobbySocket.onmessage?.({ data: encodeSnapshot({ tick, own: null, bodies: [], ...(env ? { env } : {}) }) }),
    copy: event => { kept.push(JSON.parse(JSON.stringify(event)) as ServerEvent); },
  });
  off();
  const client = lobby.release()!; lobby.dispose(); canvas.remove();
  expect(client?.state).toBe('open');
  const server = (event: ServerEvent) => lobbySocket.onmessage?.({ data: JSON.stringify(event) });
  return { client, server, kept };
}

/**
 * The Lite sound as the loader lends it: a real `RoundAudioHost` over a fake audio with a map's round cues (MP61's, off the
 * golden: XP-LITE-KEPT's X2, or no differential here could hear a round cue), the rest spies. `calls` records what it
 * is asked to PRESENT from the room's events -- the audio's plays, streams and music, a world SOUND, an effect's sound, a
 * landing, another's gun report, its round passing and its reload; the own body's and the frame's (`fireEvent`,
 * `playEvent`, `animCallback`, `remoteStep`) are spies outside the comparison.
 */
function liteSound() {
  const calls: string[] = [];
  const rec = (name: string) => vi.fn((...a: unknown[]) => { calls.push(typeof a[0] === 'string' ? `${name} ${a[0]}` : name); });
  const audio = { playMusic: vi.fn((n: string): StreamPlay => { calls.push(`music ${n}`); return 'played'; }), playStream: vi.fn((n: string): StreamPlay => { calls.push(`stream ${n}`); return 'played'; }),
    stopMusic: vi.fn(), roundCues: () => CUES.MP61!, stopTransient: vi.fn(), pump: vi.fn(), hasStream: () => false,
    play: vi.fn((name: string, _at?: unknown, _event?: string, _volume?: number) => { calls.push(`play ${name}`); return true; }) };
  const roundAudio = new RoundAudioHost(audio);
  const sound = { audio, roundAudio, screen: vi.fn(), frame: vi.fn(() => { roundAudio.frame(); }), setData: vi.fn(), setLoops: vi.fn(), dispose: vi.fn(), ladderSlide: vi.fn(), heartbeat: vi.fn(),
    fireEvent: vi.fn(), playEvent: vi.fn(), animCallback: vi.fn(), remoteStep: vi.fn(),
    sceneSound: rec('scene'), effect: rec('effect'), ladderLand: rec('land'), roundFired: rec('fired'), roundPast: rec('past'), reloadSound: rec('reload'), afterShotSound: rec('pump') };
  const pickups = () => audio.play.mock.calls.filter(([name]) => name === PICKUP_SOUND).length;
  return { sound: sound as unknown as WalkingSound, audio, roundAudio, pickups, calls };
}
/** `menus`: the menus and WEAPON EXCHANGE mounted with the HUD (the talk part left out, as the other fixtures do). */
type Lent = { sound?: ReturnType<typeof liteSound>; hud?: TestHud; menus?: boolean };
const extrasOf = (o: Lent) => ({ ...(o.hud ? { without: { menus: !o.menus, talk: true } } : {}), ...(o.sound ? { sound: () => o.sound!.sound } : {}) });

/**
 * The adopted Lite runtime over the lobby's client and its kept events, as `../src/xboxPrototype/matchLoader` mounts it.
 * `arsenal`: the map's kit tables (`WalkingMap.arsenal`; absent, none), its throwables' models uploaded with the map's.
 * `effectData`: the map's effect data, which mounts the Lite's effects player (`./walkingEffects`; absent, none).
 */
function adopt(script: (l: Lobby) => void, o: Lent & { switches?: Switches; clips?: typeof clips | typeof DEATH_CLIPS; mounting?: () => void; arsenal?: SimKits; effectData?: EffectData } = {}) {
  const { client, server, kept } = lobbyClient(script, o.switches);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  o.mounting?.();
  const canvas = document.createElement('canvas'); document.body.append(canvas); clean.push(() => canvas.remove());
  const base = map(o.switches), kitModels = [...(o.arsenal?.table.throwables?.values() ?? [])].map((entry) => entry.record.model);
  const runtime = walkingRuntime(canvas, o.arsenal ? { ...base, arsenal: o.arsenal, throwableModels: [...base.throwableModels, ...kitModels] } : base,
    o.clips ?? clips, [body], { url: URL, map: 'MP2', name: 'Fixture', adopt: { client, events: kept } }, o.hud, o.effectData ?? null, extrasOf(o));
  clean.push(() => runtime.dispose());
  return { runtime, client, server, canvas, kept };
}
const bombOf = (runtime: ReturnType<typeof walkingRuntime>) => runtime.report().objectives.bomb;
/** A Lite runtime welcomed directly by the room (its own client, no adoption): R2749's other side of the differential. */
function directly(event: ServerEvent, o: Lent & { switches?: Switches; clips?: typeof clips | typeof DEATH_CLIPS; lend?: (runtime: ReturnType<typeof walkingRuntime>) => void } = {}) {
  let socket!: WebSocketLike;
  vi.stubGlobal('WebSocket', class {
    readyState = 1; bufferedAmount = 0; binaryType = 'arraybuffer';
    onopen = null; onclose = null; onmessage = null; onerror = null;
    constructor() { socket = this as unknown as WebSocketLike; }
    send() { /* the room is not modelled */ }
    close() { this.readyState = 3; }
  });
  const canvas = document.createElement('canvas'); document.body.append(canvas); clean.push(() => canvas.remove());
  const runtime = walkingRuntime(canvas, map(o.switches), o.clips ?? clips, [body], { url: URL, map: 'MP2', name: 'Fixture' }, o.hud, null, extrasOf(o));
  clean.push(() => runtime.dispose());
  o.lend?.(runtime);
  const own = socket;
  own.onopen?.({});
  const server = (e: ServerEvent) => own.onmessage?.({ data: JSON.stringify(e) });
  server(event);
  return { runtime, server, client: runtime.client()! };
}

describe('XP-LITE-KEPT: the Lite runtime\'s adoption of the lobby\'s kept events -- the state, as the full page\'s', () => {
  it('a welcome with the bomb on the ground, adopted: the bomb page has it after the mount, before any live event', () => {
    const { runtime } = adopt(keep(welcome(wire({ state: 1, pos: [10, 0, 10] }))));
    expect(bombOf(runtime)).toMatchObject({ state: 1, pos: [10, 0, 10] });
    expect(runtime.step(1 / 60, performance.now()).objects).toHaveLength(1);   // the world bomb drawn at the first frame
    expect(replayingKept()).toBe(false);                                         // the replay left (`leaveKeptReplay`)
  });

  it('a kept pickup after the welcome: the bomb is carried after the mount; the live events after it go on as before', () => {
    const { runtime, server } = adopt(keep(welcome(wire({ state: 1 })), bombEvent({ state: 2, carrier: 2 })));
    expect(bombOf(runtime)).toMatchObject({ state: 2, carrier: 2 });
    const s = liteSound(); runtime.setSound(s.sound);
    server(bombEvent({ state: 1, pos: [20, 0, 20] }));           // live: dropped
    server(bombEvent({ state: 2, carrier: 3, pos: [20, 0, 20] }));   // live: picked up -- a live pickup sounds
    expect(s.pickups()).toBe(1);
    expect(bombOf(runtime)).toMatchObject({ state: 2, carrier: 3 });
  });

  it('a welcome with the bomb carried by a peer whose rig is not yet posed: the satchel is on that rig once it exists', () => {
    const { runtime, client } = adopt(keep(welcome(wire({ state: 2, carrier: 2 }))));
    expect(bombOf(runtime)).toMatchObject({ state: 2, carrier: 2 });
    (client as unknown as { bodies(): BodyState[] }).bodies = () => [peer()];   // the peer's first pose arrives
    const frame = runtime.step(1 / 60, performance.now());
    expect(frame.others.find(actor => actor.id === 2)?.gear?.get('Satchel')).toBe(true);
    expect(frame.body.gear?.get('Satchel')).toBe(false);        // not the page's own body
  });

  it('a kept detonation then a kept round start: the next round\'s bomb stands after the mount; a live blast after is the page\'s', () => {
    const planted = wire({ state: 3, planter: 2, plantingTeam: 'terrorist', detonateTick: 900 });
    const { runtime, server } = adopt(keep(welcome(planted), bombEvent({ ...planted, state: 5 }), roundStart, bombEvent({ state: 1, pos: [5, 0, 5] })));
    expect(bombOf(runtime)).toMatchObject({ state: 1, pos: [5, 0, 5] });
    const s = liteSound(); runtime.setSound(s.sound);
    server(bombEvent({ state: 2, carrier: 2, pos: [5, 0, 5] }));
    expect(s.pickups()).toBe(1);                                 // the live pickup sounds
    const counted = runtime.report().objectives.missingExplosions;
    server(bombEvent({ ...planted, pos: [5, 0, 5] })); server(bombEvent({ ...planted, pos: [5, 0, 5], state: 5 }));
    expect(runtime.report().objectives.missingExplosions).toBe(counted + 1);   // the live detonation's blast (the Lite page counts it)
  });

  it('a live event after the mount follows the kept ones: the room\'s order kept', () => {
    const { runtime, server } = adopt(keep(welcome(wire({ state: 1 }))));
    const s = liteSound(); runtime.setSound(s.sound);
    server(bombEvent({ state: 2, carrier: 2 }));                  // live: ground (kept) then carried (live) -- a live pickup
    expect(s.pickups()).toBe(1);
    expect(bombOf(runtime)).toMatchObject({ state: 2, carrier: 2 });
  });

  it('a reconnect during the load (two kept welcomes): the lent sound\'s round audio reset once, at the second; one kept welcome: none', () => {
    // `../src/netPage` `replayKept`: a kept welcome after the first resets the round audio first -- what the first connection
    // heard decides nothing of the second. Only the calls inside the kept replay are counted (`replayingKept()` at each call):
    // the match's dispose resets it too, at the clean-up. Each welcome carries a decided hold, so its `markDecided` dates it.
    const hold = { phase: 'decided', decided: { winner: 'seal', reason: 'elimination' } };
    const replayed = (welcomes: number) => {
      const s = liteSound(), audio = s.roundAudio, seen: string[] = [];
      const reset = audio.reset.bind(audio), markDecided = audio.markDecided.bind(audio);
      vi.spyOn(audio, 'reset').mockImplementation((levelEnd?: boolean) => { if (replayingKept()) seen.push('reset'); reset(levelEnd); });
      vi.spyOn(audio, 'markDecided').mockImplementation((decided, team) => { if (replayingKept()) seen.push('markDecided'); markDecided(decided, team); });
      adopt(keep(...Array.from({ length: welcomes }, () => welcome(wire({ state: 0 }), hold))), { sound: s });
      return seen;
    };
    expect(replayed(2)).toEqual(['markDecided', 'reset', 'markDecided']);   // the reset before the second welcome is heard
    expect(replayed(1)).toEqual(['markDecided']);
  });
});

/**
 * R2749 on the Lite page, held as a DIFFERENTIAL (`./adoptionIsWelcome.test.ts`'s form): page X comes in through its
 * lobby's connection (the kept events replayed by the runtime's door), page Y is welcomed directly into the state the room
 * holds at that tick. Each has its own sound LENT BEFORE THE ROOM'S FIRST EVENT (`WalkingExtras.sound`, as the loader lends
 * its own, so a kept event that would sound does here; the loader's mount itself is X1's, below) and a HUD. From the
 * adoption on, X and Y are asked to present the same sounds (`liteSound` `calls`) and the same message lines, and hold the
 * same drawn state; the live events after present on both.
 */
function pair(script: (l: Lobby) => void, welcomeAt: ServerEvent, o: { switches?: Switches } = {}) {
  const xs = liteSound(), xh = new TestHud(), x = adopt(script, { ...o, sound: xs, hud: xh });
  const ys = liteSound(), yh = new TestHud(), y = directly(welcomeAt, { ...o, sound: ys, hud: yh });
  const presented = (s: ReturnType<typeof liteSound>, h: TestHud) => ({ sound: [...s.calls], lines: h.lines() });
  return { x: { ...x, sound: xs, hud: xh }, y: { ...y, sound: ys, hud: yh },
    same() { expect(presented(xs, xh)).toEqual(presented(ys, yh)); },
    live(event: ServerEvent) { x.server(event); y.server(event); } };
}

/** A dead body's age on a page: the seconds since its death the name tags are handed (`remotes.deathAge`), after one drawn frame. */
function deathAge(side: { client: NetClient; runtime: ReturnType<typeof walkingRuntime> }, id = 2): number | null {
  (side.client as unknown as { bodies(): BodyState[] }).bodies = () => [{ ...peer(false), id }];
  side.runtime.step(1 / 60, performance.now());
  const [, remotes] = vi.mocked(hudTags.teamTagInput).mock.calls.at(-1)!;
  return remotes.deathAge(id);
}

/** Every kind a Lite handler names (and the kinds it does not take when kept), in a room's order: a round, its end, the next. */
function wholeKeptSet(l: Lobby): void {
  const ev = (type: string, fields: Record<string, unknown> = {}) => ({ type, ...fields }) as unknown as ServerEvent;
  const spawn = (id: number) => ev('spawn', { id, at: [0, 0, 0], yaw: 0, after: 0 });
  const report = (pid: number, frame: number, state: string, pos: number[]) => ev('projectile', { pid, frame, pos, velocity: [0, 0, 0], state });
  const hostage = { id: 240, name: 'Hostage', character: 'mp_fem1', at: [0, 0, -50], yaw: 0, alive: true, ai: 0x17, opacity: 1, unit: 17, leader: null, rescuer: null };
  const drop = { did: 1, kind: 'weapon', item: BAKED_LOADOUT[0], at: [5, 0, 5], yaw: 0, from: 2 };
  const planted = wire({ state: 3, planter: 2, plantingTeam: 'terrorist', detonateTick: 900 });
  l.ev(welcome(wire({ state: 1 }), { hostages: [hostage], join: joined({ corpses: [{ id: 3, clip: null, age: 60 }], drops: [drop] }) }));
  l.snap(60);
  for (const event of [ev('deadAtLoad', { id: 1, age: 0 }), spawn(1),   // the late seat's load death and its Action
    ev('joined', { id: 4, name: 'Fourth', team: 'terrorist' }), ev('gameLobby', { launched: true, seats: [{ id: 1, name: 'Fixture', team: 'seal' }, { id: 4, name: 'Fourth', team: 'terrorist' }] }),
    ev('renamed', { id: 4, name: 'Renamed' }), ev('botCharacter', { id: 4, character: null }), spawn(4),
    ev('score', { rows: [], timeLeft: 200, spectators: [], wins: { seal: 0, terrorist: 0 } }), ev('kitHeld', { team: 'seal', char: 0, picks: [], kit: [...BAKED_LOADOUT] }),
    ev('loadout', { kit: [...BAKED_LOADOUT], refused: null }), ev('kit', { loadout: [...BAKED_LOADOUT], slot: 0, rounds: [[30, 30], [15, 15]] }),
    ev('drop', { ...drop, did: 2 }), ev('taken', { did: 2, by: 2, kit: [...BAKED_LOADOUT] }), ev('drop', { did: 3, kind: 'ammo', entries: [], at: [5, 0, 5], yaw: 0, from: 1 }),
    ev('turret', { id: 0, occupant: 2, ammo: 750 }), action(2), ev('doorUse', { door: 0, pick: 1 }), ev('hurt', { health: [100, 100, 100, 100, 100, 90], from: [0, 0, -50], part: 1 }),
    ev('health', { id: 2, parts: [100, 100, 100, 100, 100, 50] }), ev('stale', { request: 'throw', seq: 1 }), ev('placed', { pid: 5, kind: 'C4', from: [0, 0, 0] }),
    ev('detonate', { pid: 5, by: null }), ev('chargeGone', { pid: 6 }), bombEvent({ state: 2, carrier: 2 }), bombEvent({ ...planted }), bombEvent({ ...planted, state: 5 }),
    ev('hostageState', { ...hostage, ai: 9, leader: 2 }), { ...kill(240, 2), victimKind: 'hostage' } as unknown as ServerEvent, ev('roundTime', { seconds: 240 }),
    ev('escort', { kind: 'staged' }), ev('chopper', { anim: 'fixture', at: 60 }), ev('timerBar', { seconds: 30, countUp: false, at: 60 }),
    shot, ev('impact', { ...shot, type: 'impact' }), flash, ev('reloadSound', { id: 2, weapon: 0, at: [0, 0, 0] }), ev('flinch', { id: 2, clip: 'fixture' }),
    ev('motion', { id: 2, clip: 'fixture' }), ev('hurtVoice', { id: 2 }), ev('sceneRound', { kind: 'fixture', at: [0, 0, 0] }),
    throwOf('M67', 70), report(70, 30, 'detonated', [20, 0.5, 20]), kill(3, 2), kill(1, 2), ev('victory', { id: 2, serial: 1, clip: 'fixture', elapsed: 0 }),
    eliminated, ev('timedOut', { winner: 'seal' }), ev('timeExpired'), ev('damageReport', { round: 1, taken: [], dealt: [] }), ev('roundOver', { ...RESULT }),
    ev('left', { id: 4 }), ev('abandoned'), spawn(1), spawn(2), roundStart,   // the room's order at a round: the spawns, then the start
    throwOf('M67', 7), report(7, 10, 'flight', [10, 20, 10]), throwOf('AN-M8', 81)]) l.ev(event);
  l.snap(240); l.ev(report(81, 90, 'detonated', [30, 0.5, 30])); l.snap(300);
}

describe('R2749 on the Lite page: the kept replay inside the signal -- adopted against directly welcomed, the same from the adoption on', () => {
  it('a kept pickup, the sound lent before the adoption: no `.FOOTBOMB` and nothing else presented; a LIVE pickup after sounds on both', () => {
    const p = pair(keep(welcome(wire({ state: 1, pos: [10, 0, 10] })), bombEvent({ state: 2, carrier: 2, pos: [10, 0, 10] })),
      welcome(wire({ state: 2, carrier: 2, pos: [10, 0, 10] })));
    expect(p.x.sound.pickups()).toBe(0);                          // n1: the kept pickup, with a sound there to play it
    p.same();
    expect(bombOf(p.x.runtime)).toEqual(bombOf(p.y.runtime));
    p.live(bombEvent({ state: 1, pos: [20, 0, 20] })); p.live(bombEvent({ state: 2, carrier: 3, pos: [20, 0, 20] }));
    expect(p.x.sound.pickups()).toBe(1); expect(p.y.sound.pickups()).toBe(1);
    p.same();
  });

  it('a kept detonation (n2): no blast and not counted in the Lite instrument\'s missingExplosions; a LIVE detonation after is counted', () => {
    const planted = wire({ state: 3, planter: 2, plantingTeam: 'terrorist', detonateTick: 900 });
    const p = pair(keep(welcome(planted), bombEvent({ ...planted, state: 5 })), welcome(wire({ ...planted, state: 5 })));
    expect(p.x.runtime.report().objectives.missingExplosions).toBe(0);
    expect(p.y.runtime.report().objectives.missingExplosions).toBe(0);
    p.same();
    p.live(roundStart); p.live(bombEvent({ state: 1, pos: [5, 0, 5] }));
    p.live(bombEvent({ ...planted, pos: [5, 0, 5] })); p.live(bombEvent({ ...planted, pos: [5, 0, 5], state: 5 }));
    expect(p.x.runtime.report().objectives.missingExplosions).toBe(1);
    expect(p.y.runtime.report().objectives.missingExplosions).toBe(1);
  });

  it('a kept switch press, twice: its used state folded, no presentation run (`../src/actionPage` kept); a LIVE press after runs', () => {
    const run = vi.spyOn(WorldState.prototype, 'executeAction');
    const { runtime, server } = adopt(keep(welcome(wire({ state: 0 })), action(2), action(3)),
      { switches: true, mounting: () => { run.mockClear(); } });   // the lobby's own walk ran them live: not this page's
    expect(runtime.report().objectives.switches.played).toMatchObject({ action: 0, by: 3, ran: false });
    expect(runtime.report().objectives.used).toEqual([0]);        // the room's `used` folded: the prompt gone
    expect(run).not.toHaveBeenCalled();                           // no run started, now or after the mount
    // The welcome's gap (`./adoptionIsWelcome.test.ts`): a page welcomed directly holds no used mark; X keeps the room's.
    expect(directly(welcome(wire({ state: 0 })), { switches: true }).runtime.report().objectives.used).toEqual([]);
    server(action(4));                                            // a LIVE press after the mount still runs
    expect(run).toHaveBeenCalledWith('set_switch_0', false, true);
    expect(runtime.report().objectives.switches.played).toMatchObject({ action: 0, by: 4 });
  });

  it('a kept kill: no kill-feed line; the corpse laid at its age by the receipt stamp, as a welcome\'s join lays it', () => {
    const p = pair((l) => { l.ev(welcome(wire({ state: 0 }))); l.snap(60); l.ev(kill(2, 3)); l.snap(360); },
      welcome(wire({ state: 0 }), { join: { v: JOIN_STATE_VERSION, projectiles: [], corpses: [{ id: 2, clip: null, age: 300 }], ghosts: [] } }));
    p.same();                                                     // no kill-feed line on X (none on Y)
    const x = deathAge(p.x), y = deathAge(p.y);
    expect(x).toBeGreaterThan(4.9);                               // (360 - 60) / 60 s at the adoption, not 0
    expect(x).toBeCloseTo(y!, 1);
  });

  it('a kept flashbang blast and a kept shot: no blind, no round passing; LIVE ones after present', () => {
    const p = pair(keep(welcome(wire({ state: 0 })), shot, flash), welcome(wire({ state: 0 })));
    expect(p.x.runtime.grenadeStats().blinds).toBe(0);
    p.same();                                                     // no `past` (the round passing the joiner) on X
    p.live(shot); p.live(flash);
    expect(p.x.sound.calls).toContain('past');
    expect(p.x.runtime.grenadeStats().blinds).toBe(1);
    p.same();
  });

  it('a kept elimination: no elimination lines (a welcome in the decided hold posts none)', () => {
    const p = pair(keep(welcome(wire({ state: 0 })), eliminated),
      welcome(wire({ state: 0 }), { phase: 'decided', decided: { winner: 'seal', reason: 'elimination' } }));
    p.same();
    expect(p.x.hud.lines()).toEqual([]);
  });

  it('kept throws: a stamped one launched (aged by its receipt stamp), a Detonator\'s fire and a keeper\'s unstamped copy dropped (R2737)', () => {
    const { runtime } = adopt((l) => {
      l.ev(welcome(wire({ state: 0 }))); l.snap(60);
      l.ev(throwOf('M67', 7)); l.ev(throwOf('Detonator')); l.copy(throwOf('M67', 8));
      l.snap(120);
    });
    expect(runtime.grenadeStats().launched).toBe(1);
  });

  /**
   * THE ONE NAMED DIFFERENCE of this differential, pinned (the main controller's R2756 (1)): a throw in the air at the
   * adoption. The adopted page flies it where the room has it; the welcomed page shows none, because the Lite page does not
   * lay a welcome's projectiles yet (`../src/xboxPrototype/walkingGrenades.ts` `report().unsupported`, 'projectiles already in
   * the air at a join'). The direct welcome is the one holding less than the room, so its lack is not copied. Everything else
   * the two pages present is equal. This pin FLIPS when the Lite lays a welcome's projectiles (LATER 2671,
   * LITE-WELCOME-PROJECTILES): both fly it.
   */
  it('R2756 (1), the one named difference: a throw in flight at the adoption flies on the adopted page; the welcomed page lays none yet; all else equal', () => {
    frozenClock();
    const from: [number, number, number] = [0, 10, -50], velocity: [number, number, number] = [0, 30, -20], age = 20;
    const room = launchGrenade(from, velocity, M67);               // the room's own grenade at the adoption, by the shared step
    for (let k = 0; k < Math.round(age / TICK_HZ / GAME_FRAME_DT); k++) stepGrenade(room, GAME_FRAME_DT, () => []);
    expect(room.state).toBe('flight');
    const p = pair((l) => { l.ev(welcome(wire({ state: 1 }))); l.snap(60); l.ev({ ...throwOf('M67', 7), from, velocity } as unknown as ServerEvent); l.snap(60 + age); },
      welcome(wire({ state: 1 }), { tick: 60 + age, join: joined({ projectiles: [{ pid: 7, owner: 2, kind: 'M67', pos: room.pos, vel: room.vel, state: 'flight',
        age, fuse: room.fuse * TICK_HZ, removal: room.removal * TICK_HZ, bounces: room.bounces, dud: room.dud }] }) }));
    const drawn = [p.x, p.y].map((side) => [...side.runtime.step(1 / 60, performance.now()).objects ?? []]);
    const thrown = drawn.map((objects) => objects.filter((object) => object.model === M67.model));
    const x = p.x.runtime.grenadeStats(), y = p.y.runtime.grenadeStats();
    // The difference: one throw, an M67, at the room's place (within the one frame drawn), on the adopted page alone.
    expect(thrown.map((objects) => objects.length)).toEqual([1, 0]);
    expect([x.launched, x.shown]).toEqual([1, 1]);
    expect(Math.hypot(...[12, 13, 14].map((i, k) => thrown[0]![0]!.matrix[i]! - room.pos[k]!))).toBeLessThan(1);
    expect(Math.hypot(...room.pos.map((v, k) => v - from[k]!))).toBeGreaterThan(5);   // not its release
    expect(y.unsupported).toContain('projectiles already in the air at a join');
    // Everything else: the sounds and lines, the other things drawn (the bomb), the throwables' other counts, the match.
    p.same();
    const released = [p.x, p.y].map((side) => vi.mocked(side.sound.sound.animCallback).mock.calls);
    expect(released[0]).toEqual(released[1]);
    expect(drawn[1]).toHaveLength(1);
    expect(drawn[0]!.filter((object) => object.model !== M67.model)).toEqual(drawn[1]);
    expect({ ...x, launched: 0, shown: 0 }).toEqual(y);
    const rest = ({ runtime }: typeof p.x | typeof p.y) => { const { match, remote, hud, others, objectives } = runtime.report();
      return { match, remote, hud, others, bomb: objectives.bomb, used: objectives.used, missingExplosions: objectives.missingExplosions }; };
    expect(rest(p.x)).toEqual(rest(p.y));
  });

  // ---- the full page's fixes after the review of 150cf52954 (F3 (a), F4, L1, L3), held at this door ----

  for (const [label, heardAt, at, wait] of [['1 s before the adoption: the engine\'s read runs on from the room\'s end', 60, 120, 2000], ['5 s before: up at the page\'s own start (LATER 74)', 60, 360, 0]] as const) {
    it(`L1: a kept round over, ${label}; a LIVE one after counts from its arrival`, () => {
      const clock = frozenClock(), over = { type: 'roundOver', ...RESULT } as unknown as ServerEvent;
      const p = pair((l) => { l.ev(welcome(wire({ state: 0 }))); l.snap(heardAt); l.ev(over); l.snap(at); },
        welcome(wire({ state: 0 }), { tick: at, phase: 'over', join: joined({ result: { ...RESULT, at: heardAt } }) }));
      const up = () => [p.x, p.y].map((side) => side.runtime.report().match?.screen ?? null);
      if (wait > 0) { clock.ms += wait - 10; expect(up()).toEqual([null, null]); clock.ms += 20; }
      expect(up()).toEqual(['roundComplete', 'roundComplete']);
      p.same();
      p.live(roundStart); expect(up()).toEqual([null, null]);
      p.live(over); clock.ms += 2990; expect(up()).toEqual([null, null]);
      clock.ms += 20; expect(up()).toEqual(['roundComplete', 'roundComplete']);
    });
  }

  it('F3 (a): the kept welcome\'s standing result laid at its age at the adoption, not at that welcome', () => {
    const clock = frozenClock(), at = (tick: number) => welcome(wire({ state: 0 }), { tick, phase: 'over', join: joined({ result: { ...RESULT, at: 0 } }) });
    const p = pair((l) => { l.ev(at(60)); l.snap(120); }, at(120));
    const up = () => [p.x, p.y].map((side) => side.runtime.report().match?.screen ?? null);
    clock.ms += 990; expect(up()).toEqual([null, null]);          // 2 s at the adoption: the engine's 3 s read ends 1 s after it
    clock.ms += 20; expect(up()).toEqual(['roundComplete', 'roundComplete']);
  });

  for (const [label, id] of [['corpse', 2], ['dead hostage', 9]] as const) {
    it(`F3 (a): the kept welcome's ${label} laid at its age at the adoption, not at that welcome`, () => {
      const hostage = (age: number) => ({ id: 9, name: 'Hostage', character: 'mp_fem1', at: [0, 0, -50], yaw: 0, alive: false, age, deathClip: null, ai: 0x17, opacity: 1, unit: 17, leader: null, rescuer: null });
      const at = (tick: number, age: number) => welcome(wire({ state: 0 }), { tick, hostages: [hostage(age)], join: joined({ corpses: [{ id: 2, clip: null, age }] }) });
      const p = pair((l) => { l.ev(at(60, 600)); l.snap(360); }, at(360, 900));
      const x = deathAge(p.x, id), y = deathAge(p.y, id);
      expect(y).toBeGreaterThan(14.9);                            // 900 ticks: the room's age at the adoption
      expect(x).toBeCloseTo(y!, 1);
    });
  }

  for (const [label, at, seconds] of [['half a second before: mid-clip', 90, 0.5], ['10 s before: its last key', 660, 10]] as const) {
    it(`L3: a kept death of the page's own seat, ${label}, not a clip started at the adoption`, () => {
      frozenClock();
      const set: { mock: { calls: unknown[][] } }[] = [];
      adopt((l) => { l.ev(welcome(wire({ state: 0 }))); l.snap(60); l.ev({ ...kill(1, 3), clip: DEATH } as unknown as ServerEvent); l.snap(at); },
        { clips: DEATH_CLIPS, mounting: () => { set.push(vi.spyOn(WalkMode.prototype, 'setDeathPose')); } });   // after the lobby's own walk
      const pose = set[0]!.mock.calls.map(([f]) => f as (() => { clip: string; frame: number } | null) | null).filter((f) => f !== null).at(-1)?.();
      expect(pose?.clip).toBe(DEATH);
      expect(pose?.frame).toBeCloseTo(Math.min(29, seconds / oneShotSeconds(1, 30) * 29), 3);
    });
  }

  it('L3: a kept load death counts its respawn from the death, as the welcomed page\'s told its age does', () => {
    // The page's clock runs with the room's 600 ticks of the load (Codex C107 (6a): the client's own receipt-time clock of the
    // death, `NetClient.deadAtLoadAt`, is the full page's and now the Lite's; a still clock would say no time had passed).
    const clock = frozenClock(), rules = { rules: 'respawn' }, load = (age: number) => ({ type: 'deadAtLoad', id: 1, age }) as unknown as ServerEvent;
    const p = pair((l) => { l.ev(welcome(wire({ state: 0 }), rules)); l.snap(60); l.ev(load(0)); clock.ms += 600 / TICK_HZ * 1000; l.snap(660); },
      welcome(wire({ state: 0 }), { tick: 660, ...rules }));
    p.y.server(load(600));                                        // the room tells a direct join its load death's age after the welcome
    expect(p.y.runtime.report().match).toMatchObject({ dead: true, respawnReady: true });
    expect(p.x.runtime.report().match).toMatchObject({ dead: true, respawnReady: true });
  });

  it('F4: a kept smoke lies where the room\'s kept burst report put it, not where this page\'s stepping would', () => {
    const { runtime } = adopt((l) => {
      l.ev(welcome(wire({ state: 0 }))); l.snap(60); l.ev(throwOf('AN-M8', 81)); l.snap(240);
      l.ev({ type: 'projectile', pid: 81, frame: 90, pos: [30, 0.5, 30], velocity: [0, 0, 0], state: 'detonated' } as unknown as ServerEvent);
      l.snap(780);
    });
    const canister = runtime.step(1 / 60, performance.now()).objects?.find((object) => object.model === 'a_smoke_grenade');
    expect([...canister!.matrix.slice(12, 15)].map((v) => Math.round(v * 10) / 10)).toEqual([30, 0.5, 30]);
  });

  /**
   * M7 (the third read of 5fd582fc6d: the core's `stats()` / `update()` settle the kept throws, and inside a replay that came
   * before the room's later reports of them) at this door: nothing the Lite runs for a kept event reads or steps the core --
   * its callers of `stats()` are the HUD's, the hands' and the pickup's reads (`../src/xboxPrototype/walkingGrenades.ts`), of
   * `update()` its `frame` alone. Held over every kind a Lite handler names, the menus and WEAPON EXCHANGE mounted, but five:
   * `resume` and `demoted`, and the Chat menu's `taunt`, `communication` and `voiceFloor` (it is not mounted here).
   * M1 (the same read) beside it: the seat's own spawn comes to this page by the list alone, so each is taken once, at its
   * place -- the one after the own death stands the seat up again.
   */
  it('M7, M1: the whole kept set replayed calls the core\'s stats() and update() 0 times; each own spawn is taken once, at its place in the list', () => {
    const inside = new Map<string, number>(), outside = new Map<string, number>();
    const count = (owner: object, name: string) => {
      const proto = owner as Record<string, (...a: unknown[]) => unknown>, real = proto[name]!;
      inside.set(name, 0); outside.set(name, 0);
      vi.spyOn(proto, name).mockImplementation(function (this: unknown, ...a: unknown[]) {
        const seen = replayingKept() ? inside : outside;
        seen.set(name, seen.get(name)! + 1);
        return real.apply(this, a);
      });
    };
    const hud = new TestHud(), s = liteSound();
    const { runtime, kept } = adopt(wholeKeptSet, { switches: true, hud, sound: s, menus: true, mounting: () => {   // after the lobby's own walk
      for (const name of ['stats', 'update', 'correct', 'launchRemote']) count(GrenadeCore.prototype, name);
      count(PrototypeCombatInput.prototype, 'suspend');            // the door's own-spawn branch runs it, once a spawn
    } });
    const replayed = Object.fromEntries(inside), heard = (type: string, id?: number) => kept.filter((e) => e.type === type && (id === undefined || (e as { id?: number }).id === id)).length;
    expect(replayed).toEqual({ stats: 0, update: 0, correct: heard('projectile'), launchRemote: heard('grenade'), suspend: heard('spawn', 1) });
    expect([heard('projectile'), heard('grenade'), heard('spawn', 1)]).toEqual([3, 3, 2]);
    expect(runtime.report().match).toMatchObject({ dead: false });   // M1: the spawn after the death, at its place
    // The spies see both: a read and a step after the replay, outside it; a read made inside one, inside.
    const before = outside.get('stats')!;
    runtime.grenadeStats(); expect(outside.get('stats')).toBe(before + 1);
    runtime.step(1 / 60, performance.now()); expect(outside.get('update')).toBe(1);
    enterKeptReplay();
    try { runtime.grenadeStats(); } finally { leaveKeptReplay(); }
    expect(inside.get('stats')).toBe(1);
  });
});

/**
 * X1 (the review of 530ef79b95): the same differential with page X mounted by the LOADER itself
 * (`../src/xboxPrototype/matchLoader` `lightweightMatchLoader`, the raw renderer alone stood in for), so the order the match's
 * sound is made, lent and given the map's data in is production's, not a rig's; and page Y welcomed directly. Both have the
 * real `walkingSound` over a recording audio whose round cues come with the map's data, as `../src/audio`'s do. What the room
 * decided before the adoption decides the round on X's round audio too (`../src/roundAudio`): no second result after it.
 */
const SOUND_DATA = {} as never;
/** A `GameAudio` of records: its cues are its data's (none before `setData`); `calls` holds every call that could sound. */
function matchAudio(cues: RoundCues) {
  const calls: string[] = [];
  let data: unknown = null;
  const quiet: Record<string, (...a: never[]) => unknown> = { setData: (next: unknown) => { data = next; }, roundCues: () => (data ? cues : null),
    has: () => true, hasStream: () => true, getTuners: () => ({ headset: 1 }) };
  for (const name of ['setLoops', 'setFallTable', 'setOffThreadRenderer', 'setLadderSlide', 'setHeartbeat', 'setListener', 'setEnvironment', 'setAmbience', 'stopMusic', 'stopTransient', 'dropSceneSlots', 'pump', 'endLoad']) quiet[name] = () => undefined;
  const game = new Proxy(quiet, { get: (t, k) => (typeof k !== 'string' ? undefined : t[k] ?? ((...a: unknown[]) => { calls.push(typeof a[0] === 'string' ? `${k} ${a[0]}` : k); return 'played'; })) }) as unknown as GameAudio;
  return { game, calls, data: () => data };
}
/** The map as the page's worker decodes it, as far as the loader's mount reads it. */
const decoded = (switches = false) => { const { throwableModels, typeModels: _types, ...rest } = map(switches);
  return { ...rest, name: 'FIXTURE', body, terrorist: null, types: { seal: [body], terrorist: [body], escortees: [] }, grenade: { models: throwableModels.map(name => ({ name })) } }; };
const loaderReport = () => (window as unknown as { __lightweightMatch?: () => LightweightMatchReport }).__lightweightMatch?.() ?? null;

/** Page X through the loader: `script` is what the lobby heard, `during` what the room sends while the loader's own load runs (its `pending`). */
async function loaded(script: (l: Lobby) => void, o: { cues?: RoundCues; during?: ServerEvent[]; switches?: boolean; mounting?: (client: NetClient) => void } = {}) {
  const { client, server, kept } = lobbyClient(script, o.switches);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const audio = matchAudio(o.cues ?? CUES.MP61!), hud = new TestHud(), rounds = vi.spyOn(hud, 'startRound'), release = vi.fn();
  // The browser's frame, run by hand: every callback asked for since the last one (the loader's is not the page's only one).
  let asked: { id: number; run: (stamp: number) => void }[] = [], ids = 0;
  vi.stubGlobal('requestAnimationFrame', (run: (stamp: number) => void) => { asked.push({ id: ++ids, run }); return ids; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { asked = asked.filter((a) => a.id !== id); });
  vi.mocked(rawPrototype).mockResolvedValue({ hud, ready: () => true, render: vi.fn(), dispose: vi.fn(), stats: {} } as never);
  o.mounting?.(client);
  const inner = { load: async () => ({ map: decoded(o.switches), clips: DEATH_CLIPS, sound: { data: SOUND_DATA, loops: [] } }) } as unknown as MatchLoader;
  const mounted = lightweightMatchLoader(inner, document).mount(document.body, { client, events: kept, handOff: { mission: 'MP2' },
    audio: { game: audio.game, release } } as unknown as Omit<MatchMountOptions, 'assets'>);
  clean.push(() => mounted.close());
  for (const event of o.during ?? []) server(event);
  const runtimeUp = () => ((window as unknown as { __lightweightReport?: () => unknown }).__lightweightReport?.() ?? null) !== null;
  await vi.waitFor(() => { if (!runtimeUp() && loaderReport()?.stage !== 'failed') throw new Error('not mounted yet'); }, { timeout: 4000 });
  const frame = (stamp: number) => { const now = asked; asked = []; for (const { run } of now) run(stamp); };
  return { mounted, client, server, audio, hud, rounds, release, frame };
}

/** Page X through the loader and page Y welcomed directly, on one held clock; `run` steps both some seconds of frames. */
async function loadedPair(script: (l: Lobby) => void, welcomeAt: ServerEvent, o: { cues?: RoundCues; during?: ServerEvent[] } = {}) {
  const clock = frozenClock(), x = await loaded(script, o);
  expect(loaderReport()).toMatchObject({ error: '' });
  const audio = matchAudio(o.cues ?? CUES.MP61!), hud = new TestHud(), rounds = vi.spyOn(hud, 'startRound');
  const y = directly(welcomeAt, { hud, clips: DEATH_CLIPS, lend: (runtime) => {
    const sound = walkingSound(audio.game, runtime.walk, runtime.fly); sound.setData(SOUND_DATA); runtime.setSound(sound);
  } });
  const presented = (side: { audio: ReturnType<typeof matchAudio>; hud: TestHud }) => ({ sound: [...side.audio.calls], lines: side.hud.lines() });
  return { x, y: { ...y, audio, hud, rounds }, presented: () => [presented(x), presented({ audio, hud })] as const,
    live(...events: ServerEvent[]) { for (const event of events) { x.server(event); y.server(event); } },
    run(seconds: number) {
      for (let t = 0; t < seconds; t += 0.034) { clock.ms += 34; x.frame(clock.ms); y.runtime.step(0.034, clock.ms, 0.034); }
      expect(loaderReport()).toMatchObject({ stage: 'rendering', error: '' });   // X's frames ran: a cue after a WAIT is X's to play
    } };
}
const timedOut = { type: 'timedOut', winner: 'terrorist' } as unknown as ServerEvent;
/** A SEAL's bomb standing planted, and its ends (BREACH's: the SEALs plant, a Terrorist defuses). */
const BREACH = wire({ state: 3, planter: 1, plantingTeam: 'seal', detonateTick: 99999 });
const text = (lines: BannerLine[]) => JSON.stringify(lines);

describe('X1: the match\'s sound through the loader (`../src/xboxPrototype/matchLoader`) -- what the kept events decided decides the adopted page\'s round audio', () => {
  const bomb = wire({ state: 3, planter: 2, plantingTeam: 'terrorist', detonateTick: 99999 });
  const hold = { phase: 'decided', decided: { winner: 'seal', reason: 'elimination' } };
  for (const [label, script, during] of [
    ['the lobby heard the elimination', keep(welcome(bomb), eliminated), []],
    ['the elimination came during the loader\'s own load', keep(welcome(bomb)), [eliminated]],
    ['the kept welcome names the decision', keep(welcome(bomb, hold)), []],
  ] as [string, (l: Lobby) => void, ServerEvent[]][]) {
    it(`R2, ${label}: a bomb planted through the hold (LATER 145) and detonating after the adoption plays no second result`, async () => {
      const p = await loadedPair(script, welcome(bomb, hold), { during });
      p.live(bombEvent({ ...bomb, state: 5 })); p.run(3);
      const [x, y] = p.presented();
      expect(y.sound).toEqual([]);                               // the welcomed page: nothing (the round is decided)
      expect(x).toEqual(y);
    });
  }

  for (const name of ['MP61', 'MP62'] as const) {
    it(`${name}: a kept time-out, then a LIVE defuse: the defuse branch's own steps (\`timeoutPlantLive\`, LATER 150), not a fresh result's`, async () => {
      const p = await loadedPair(keep(welcome(BREACH), timedOut), welcome(BREACH, { phase: 'decided', decided: { winner: 'terrorist', reason: 'timeout' } }), { cues: CUES[name]! });
      p.live(bombEvent({ ...BREACH, state: 4, defuser: 2 })); p.run(7);
      const [x, y] = p.presented();
      expect(y.sound[0]).toBe('playStream ^PH_0003');
      expect(text(y.lines)).not.toContain('THE SEALS FAILED TO BREACH');   // the time-out's own line: a fresh defuse says it again
      expect(x).toEqual(y);
    });
  }

  /** Each rule of a decided round (`../src/roundAudio` `bomb`, `decide`, `escort`, `roundStart`), as the room's live events reach it. */
  const ground = wire({ state: 1, pos: [10, 0, 10] }), carried = bombEvent({ state: 2, carrier: 1, pos: [10, 0, 10] });
  const RULES: [string, BombWire, ServerEvent[], RoundCues?][] = [
    ['a detonation', BREACH, [bombEvent({ ...BREACH, state: 5 })]],
    ['a defuse', BREACH, [bombEvent({ ...BREACH, state: 4, defuser: 2 })]],
    ['a pickup and a drop', ground, [carried, bombEvent({ ...ground })]],
    ['a plant, then its defuse', ground, [carried, bombEvent({ ...BREACH }), bombEvent({ ...BREACH, state: 4, defuser: 2 })]],
    ['a plant, then its detonation', ground, [carried, bombEvent({ ...BREACH }), bombEvent({ ...BREACH, state: 5 })]],
    ['the clock running out', ground, [timedOut]],
    ['a VIP extracted (ESCORT)', ground, [{ type: 'escort', kind: 'extracted', vip: 'VIP1' } as unknown as ServerEvent], CUES.MP52!],
    ['the round over', BREACH, [{ type: 'roundOver', ...RESULT } as unknown as ServerEvent]],
    ['the next round, decided by its own bomb', ground, [roundStart, bombEvent({ ...ground }), bombEvent({ ...BREACH }), bombEvent({ ...BREACH, state: 5 })]],
  ];
  for (const [label, event, reason, winner] of [['an elimination the SEALs won', eliminated, 'elimination', 'seal'],
    ['an elimination the Terrorists won', { type: 'eliminated', winner: 'terrorist' } as unknown as ServerEvent, 'elimination', 'terrorist'], ['a time-out', timedOut, 'timeout', 'terrorist']] as const) {
    it(`${label}, kept, then each later rule of the decided round: the adopted page plays and posts what the welcomed one does`, async () => {
      const adopted: Record<string, unknown> = {}, welcomed: Record<string, unknown> = {};
      for (const [rule, at, live, cues] of RULES) {
        const p = await loadedPair(keep(welcome(at), event), welcome(at, { phase: 'decided', decided: { winner, reason } }), cues ? { cues } : {});
        p.live(...live); p.run(7);
        [adopted[rule], welcomed[rule]] = p.presented();
        for (const dispose of clean.splice(0).reverse()) dispose();
        vi.restoreAllMocks();
      }
      expect(adopted).toEqual(welcomed);
    });
  }

  it('a kept round start: its intro counted heard (none at the adoption or after), its banner with the map\'s objective lines, as the welcomed page\'s', async () => {
    const p = await loadedPair(keep(welcome(wire({ state: 0 }), { phase: 'waiting' }), roundStart), welcome(wire({ state: 0 }), { round: 2, rounds: 5 }));
    p.run(7);                                                    // the intro's WAIT is 5 s (MP61)
    const [x, y] = p.presented();
    expect(y.sound).toEqual([]); expect(x.sound).toEqual([]);
    const banner = (side: { rounds: { mock: { calls: unknown[][] } } }) => side.rounds.mock.calls.at(-1)![0] as { round: number; objective: unknown[] };
    expect(banner(p.y)).toMatchObject({ round: 2 }); expect(banner(p.y).objective).toHaveLength(2);
    expect(banner(p.x)).toEqual(banner(p.y));
  });

  it('the whole kept set through the loader: nothing sounds at the adoption, the menus and the Chat menu mounted; a LIVE round after does', async () => {
    const x = await loaded(wholeKeptSet, { switches: true, during: [
      { type: 'taunt', sender: 2, name: 'Peer', team: 'terrorist', char: 0, request: 0, vocal: 0, text: 'KEPT', at: [0, 0, 0] } as unknown as ServerEvent,
      { type: 'communication', sender: 2, name: 'Peer', team: 'terrorist', char: 0, request: 0, command: 0, text: 'KEPT', at: [0, 0, 0] } as unknown as ServerEvent,
      { type: 'voiceFloor', channel: 1, holder: 2 } as unknown as ServerEvent] });
    expect(loaderReport()).toMatchObject({ error: '', talk: { menu: false } });
    expect(x.audio.calls).toEqual([]); expect(x.hud.lines()).toEqual([]);
    x.server(shot);
    expect(x.audio.calls).toEqual(['onRoundPast']);
  });

  it('a mount that fails inside the replay: the sound it was lent is let go with the rest, and the lobby gets its client back', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const x = await loaded(keep(welcome(wire({ state: 0 }))), { mounting: (client) => { vi.spyOn(client, 'heardTick').mockImplementation(() => { throw new Error('fixture: the replay'); }); } });
    expect(loaderReport()).toMatchObject({ stage: 'failed', error: 'fixture: the replay' });
    expect(x.mounted.release()).toBe(x.client);
    expect(x.audio.data()).toBeNull(); expect(x.release).toHaveBeenCalledTimes(1);
  });

  it('HS-074: a match that fails in a frame (a lost context, a thrown draw) runs no other: the scope\'s heartbeat is stopped there', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const clock = frozenClock(), x = await loaded(keep(welcome(wire({ state: 0 }))));
    const order: unknown[] = [];
    (x.audio.game as unknown as { setHeartbeat(v: number | null): void }).setHeartbeat = (v) => { order.push(v); };
    const drawer = await vi.mocked(rawPrototype).mock.results.at(-1)!.value as { render: ReturnType<typeof vi.fn> };
    drawer.render.mockImplementation(() => { order.push('draw'); throw new Error('fixture: the context'); });
    for (let i = 0; i < 3 && loaderReport()?.stage !== 'failed'; i++) { clock.ms += 40; x.frame(clock.ms); }
    expect(loaderReport()).toMatchObject({ stage: 'failed', error: 'fixture: the context' });
    expect(order.slice(order.indexOf('draw'))).toEqual(['draw', null]);
  });

  /**
   * The Sujo lobby cure's twin on the Lite (the third read of b179262263, finding 1; `../src/lobbyMatch` `loadKeeps`, the
   * full page's queues' one rule): the loader's own queue of the room's events while its mount builds (`PENDING_EVENTS`)
   * keeps what the full page's keeps -- no system notice, no presentation alone, which no door takes when kept -- so a
   * load's shots cannot fill its bound and lose a plant heard after them to the adoption.
   */
  it('the loader\'s queue keeps what the full page\'s keeps: a load\'s shots filling its bound lose no plant heard after them', async () => {
    const planted = wire({ state: 3, planter: 2, plantingTeam: 'terrorist', detonateTick: 900 });
    await loaded(keep(welcome(wire({ state: 1 }))), { during: [...Array.from({ length: PENDING_EVENTS }, () => shot), bombEvent(planted)] });
    expect(loaderReport()).toMatchObject({ error: '' });
    const lite = (window as unknown as { __lightweightReport?: () => ReturnType<ReturnType<typeof walkingRuntime>['report']> | null }).__lightweightReport?.();
    expect(lite?.objectives.bomb).toMatchObject({ state: 3, planter: 2, plantingTeam: 'terrorist' });
  }, 30000);
});

/**
 * The other side of X1, asked for by seat-door-2: a page through the loader that hears a round's start LIVE, on a sound lent
 * before the replay. ROUND1-INTRO: this was named an ordinary lobby launch, and it is not one -- there round 1's start ends
 * the loading screen before the match is made (`../src/lobbyMatch` `CLIENT_ROUND_WAIT_READING`), so it is kept: the next describe.
 */
describe('A round started LIVE after the replay, through the loader', () => {
  it('nothing plays for the kept events or in the hold; the live start\'s intro sounds at its 5 s, then a live elimination\'s result', async () => {
    const launched = { type: 'gameLobby', seats: [{ id: 1, name: 'Fixture', team: 'seal' }, { id: 2, name: 'Peer', team: 'terrorist' }], countdown: null, launched: true } as unknown as ServerEvent;
    const hold = welcome(wire({ state: 0 }), { phase: 'waiting' }), p = await loadedPair(keep(hold, launched), hold);
    const sent = vi.spyOn(p.x.client, 'send');
    /** The round's music, voices and result line alone: the own body walks here, and its steps and landings sound too. */
    const heard = () => p.presented().map((side) => side.sound.filter((call) => /^play(Music|Stream|ResultLine) /.test(call)));
    p.run(1);                                                    // the hold: the first drawn frame reports the load done
    expect(sent.mock.calls.filter(([event]) => event.type === 'loaded')).toHaveLength(1);
    expect(p.presented()[0]).toEqual({ sound: [], lines: [] });

    p.live({ type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 0 } as unknown as ServerEvent, { ...roundStart, round: 1, wins: { seal: 0, terrorist: 0 } } as unknown as ServerEvent);
    // MP61's, the SEAL's. H48: the result line goes through RoundAudioHost's resultVoice to playResultLine (resultLineMix.test.ts).
    const intro = 'playMusic MUS_MP_SEAL_INTRO_1', result = ['playResultLine ^PH_0014', 'playMusic MUS_MP_SEAL_WIN_BRA'];
    p.run(4.9); expect(heard()).toEqual([[], []]);
    p.run(0.3); expect(heard()).toEqual([[intro], [intro]]);
    expect(p.x.rounds.mock.calls.at(-1)![0]).toMatchObject({ round: 1, objective: [{ text: 'OBJECTIVE:' }, {}] });

    p.run(10); p.live(eliminated); p.run(3);
    expect(heard()).toEqual([[intro, ...result], [intro, ...result]]);
    const [x, y] = p.presented();
    expect(text(x.lines)).toContain('ALL TERRORISTS ELIMINATED'); expect(x.lines).toEqual(y.lines);
  });
});

/**
 * ROUND1-INTRO, the Lite's side of `./adoptionIsWelcome.test.ts`'s: from a lobby round 1's start IS a kept event
 * (`../src/lobbyMatch` `CLIENT_ROUND_WAIT_READING`: it ends the loading screen, and only then is the match made), so the
 * seat spawned for it hears its intro at the round's own moment; a seat the start passed by hears none.
 */
describe('ROUND1-INTRO: a lobby launch whose round 1 start was kept, through the loader', () => {
  const spawn = { type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 0 } as unknown as ServerEvent;
  const first = (over: Record<string, unknown> = {}) => ({ ...roundStart, round: 1, wins: { seal: 0, terrorist: 0 }, ...over }) as unknown as ServerEvent;   // startTick 100
  const music = async (script: (l: Lobby) => void, steps: number[]) => {
    const p = await loadedPair(script, welcome(wire({ state: 0 })));
    return steps.map((s) => { p.run(s); return p.presented()[0].sound.filter((call) => /^playMusic /.test(call)); });
  };
  const launch = (at: number, ...events: ServerEvent[]) => (l: Lobby): void => {
    l.ev(welcome(wire({ state: 0 }), { phase: 'waiting' })); for (const e of events) l.ev(e); l.snap(at);
  };

  it('a page made 0.5 s into the round: the SEAL\'s intro 4.5 s later, once', async () => {
    const intro = 'playMusic MUS_MP_SEAL_INTRO_1';
    expect(await music(launch(130, spawn, first()), [4.3, 0.4, 4])).toEqual([[], [intro], [intro]]);
  });
  it('a page made 6 s into the round: its moment has passed, not played late', async () => {
    expect(await music(launch(460, spawn, first()), [8])).toEqual([[]]);
  });
  it('a seat the start passed by, and one not spawned by it: silent', async () => {
    expect(await music(launch(130, first({ ghosts: [1] })), [8])).toEqual([[]]);
    for (const dispose of clean.splice(0).reverse()) dispose();
    vi.restoreAllMocks();
    expect(await music(launch(130, first()), [8])).toEqual([[]]);
  });
  it('a reconnect after the start (a second welcome kept): silent', async () => {
    expect(await music(launch(130, spawn, first(), welcome(wire({ state: 0 }), { tick: 120, resumed: true })), [8])).toEqual([[]]);
  });
});

describe('XP-LITE-KEPT: the Lite door\'s gate (`../src/xboxPrototype/keptSilent`), the full page\'s form', () => {
  it('the sound\'s presentation sinks and the message window: silent inside a kept replay, as they were outside it; the audio and round audio pass through', () => {
    const s = liteSound(), gated = keptSilentSound(s.sound), hud = new TestHud(), shown = keptSilentHud(hud);
    enterKeptReplay();
    try {
      gated.roundPast([0, 0, 0], [0, 0, 1], [0, 0, 0]); gated.sceneSound('^PO_0270', [0, 0, 0], 1); gated.reloadSound({ name: 'M4A1' }, [0, 0, 0]);
      shown.postMessage('KEPT', 1);
      expect(gated.audio).toBe(s.audio); expect(gated.roundAudio).toBe(s.roundAudio);
    } finally { leaveKeptReplay(); }
    expect(s.calls).toEqual([]); expect(hud.lines()).toEqual([]);
    gated.roundPast([0, 0, 0], [0, 0, 1], [0, 0, 0]); shown.postMessage('LIVE', 1);
    expect(s.calls).toEqual(['past']); expect(hud.lines()).toHaveLength(1);
  });

  it('keptAged: aged by the receipt stamp to the adoption; unstamped or with no adoption tick, null (dropped); outside a replay, as it is', () => {
    const stamped = {}, copy = {};
    noteHeard(stamped, 100);
    expect(keptAged(stamped, 30, 600)).toBe(30);                 // live: its own age
    enterKeptReplay();
    try {
      expect(keptAged(stamped, 30, 600)).toBe(530);              // 30 + (600 - 100)
      expect(keptAged(copy, 30, 600)).toBeNull();                // never heard: unstamped
      expect(keptAged(stamped, 30, null)).toBeNull();            // no adoption tick
    } finally { leaveKeptReplay(); }
  });

  it('keptSince: a kept welcome\'s room ticks to the adoption, by its own tick (`../src/netPage` `since`); 0 live, with no adoption tick, or ahead of it', () => {
    expect(keptSince({ tick: 60 }, 360)).toBe(0);                // live
    enterKeptReplay();
    try {
      expect(keptSince({ tick: 60 }, 360)).toBe(300);
      expect(keptSince({ tick: 60 }, null)).toBe(0);
      expect(keptSince({ tick: 400 }, 360)).toBe(0);
    } finally { leaveKeptReplay(); }
  });
});

/**
 * What the differential above does not hold yet, by reading only (`../src/net/keptEvents` `JOINER_KEPT_PRESENTATION_READING`;
 * the door's gate, `../src/xboxPrototype/keptSilent`).
 */
describe('R2749 on the Lite page: the rows held by reading only', () => {
  it.todo('a kept taunt, chat line or radio communication presents nothing (`../src/net/keptEvents` `KEPT_PRESENTATION_EVENTS`: not taken) -- X1\'s loader case mounts the Chat menu, but its sound data has no taunt to play');
  it.todo('a kept victory dance aged by its receipt stamp: one unstamped dropped, one over by the adoption not started (`../src/netPage` `victory`)');
  it.todo('a kept throw lights no threat mark (the fixture map carries no arsenal record to light one)');
  it.todo('a kept charge\'s `detonate` removes it with no blast (`../src/netPage` `detonate`: `removeProjectile`)');
});

/**
 * Codex C107 (the review of fbc6fd9293, its fix-before-landing findings 1, 2, 4, 5 and 6; 3 is the shared bomb page's, not
 * this file's and not pinned here either way): each through the Lite's own runtime, mounted by `adopt` over the lobby's
 * client and its kept events, as the loader mounts it. The full page's rule each mirrors is named at its case.
 */
describe('Codex C107: the Lite\'s kept state, as the full page keeps it', () => {
  /** The picker's head (`walkingObjectives` `report().context`) with the use ray on the Forge switch's face, the canvas focused. */
  const picked = (runtime: ReturnType<typeof walkingRuntime>) => runtime.report().objectives.context;
  const forge = (script: (l: Lobby) => void) => {
    const mounted = adopt(script, { switches: 'forge' });
    mounted.canvas.focus();
    return mounted;
  };

  it('(1) a Forge switch used in the round before a kept round start: the picker offers it again; one used after the start, not', () => {
    vi.spyOn(WalkMode.prototype, 'lookAim').mockImplementation(() => ({ eye: [...AIM.eye], far: [...AIM.far] }));
    // The seat welcomed and stood up (`up`, its spawn: an unspawned seat's walk is locked, and a locked walk acts on nothing).
    const up = { type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 0 } as unknown as ServerEvent;
    // The room's welcome names its round's epoch (`NetClient` takes it), as each `roundStart` does.
    const open = (l: Lobby) => { l.ev(welcome(wire({ state: 0 }), { epoch: 0 })); l.ev(up); };
    const then = (...events: ServerEvent[]) => (l: Lobby) => { open(l); for (const event of events) l.ev(event); };
    // The fixture's own control: the real SWITCH record's prompt on its face, and gone once used this round (the room's `used`).
    expect(picked(forge(open).runtime)).toBe('switch');
    expect(picked(forge(then(action(2))).runtime)).toBeNull();
    // Last round's use is not this round's: the room's round start cleared it (`WorldState.reset`, `FUN_002b5510`
    // D:L157445-157456) -- the page's world resets at the round boundary (`../src/netPage` `roundStart`: `NetClient.newEpoch`),
    // and where the client had crossed it during the load (the lobby heard the start, or a snapshot of the later round came)
    // that kept use is of a round the client had left, and folds nothing (the full page's `keptOfPassedRound`, lane-sujo-page's
    // cure); a keeper's copy of the start is all the page has: the boundary is the page's own.
    expect(picked(forge(then(action(2), up, roundStart)).runtime)).toBe('switch');
    expect(picked(forge((l) => { then(action(2), up, roundStart)(l); l.snap(120, { revision: 1, epoch: 1, states: [] }); }).runtime)).toBe('switch');
    expect(picked(forge((l) => { then(action(2), up)(l); l.copy(roundStart); }).runtime)).toBe('switch');
    expect(picked(forge(then(action(2), up, roundStart, action(3))).runtime)).toBeNull();
    // Live, after the adoption: used, then the next round's start offers it again.
    const { runtime, server } = forge(open);
    server(action(4)); expect(picked(runtime)).toBeNull();
    server({ ...roundStart, round: 3, epoch: 2 } as ServerEvent); expect(picked(runtime)).toBe('switch');
  });

  it('(2) a reconnect whose two welcomes name the same carrier: the peer\'s rig still wears the satchel (kept, then live)', () => {
    const carried = welcome(wire({ state: 2, carrier: 2 }));
    const { runtime, client, server } = adopt(keep(carried, carried));
    (client as unknown as { bodies(): BodyState[] }).bodies = () => [peer()];
    const satchel = () => runtime.step(1 / 60, performance.now()).others.find(actor => actor.id === 2)?.gear?.get('Satchel');
    expect(satchel()).toBe(true);
    server(carried);                                              // a live welcome again, the same carrier
    expect(satchel()).toBe(true);
  });

  it('(4) a kept lever pull: its handle placed at its final angle (`../src/matchMount` `gateLever`, the gates\' `present`)', () => {
    const { runtime } = adopt(keep(welcome(wire({ state: 0 })), { type: 'action', action: 0, by: 2 } as ServerEvent), { switches: 'lever' });
    const moved = runtime.frame.world?.operations.get(`move:${HANDLE}`);
    expect(moved?.kind).toBe('move');
    const m = (moved as { value: Float32Array }).value;
    expect(Math.atan2(m[6]!, m[5]!) * 180 / Math.PI).toBeCloseTo(-100, 3);   // the turn's end, at the adoption
  });

  it('(4) a kept plant: the world\'s `mp_bomb` valve set for the map\'s script (`../src/matchMount` `bombView.valve`)', () => {
    const worlds: WorldState[] = [];
    const planted = wire({ state: 3, planter: 2, plantingTeam: 'terrorist', detonateTick: 900 });
    adopt(keep(welcome(wire({ state: 1 })), bombEvent(planted)), { switches: 'forge', mounting: () => {   // after the lobby's own world
      const initial = WorldState.prototype.applyInitial;
      vi.spyOn(WorldState.prototype, 'applyInitial').mockImplementation(function (this: WorldState) { worlds.push(this); return initial.call(this); });
    } });
    expect(worlds).toHaveLength(1);
    expect(worlds[0]!.valve('mp_bomb')).toBe(3);
  });

  it('(5) a kept smoke and a kept result already due at the adoption: the round\'s effects stop at the sweep, the kept burst\'s smoke with them', () => {
    frozenClock();
    const over = { type: 'roundOver', ...RESULT } as unknown as ServerEvent;
    const smoked = (result: boolean) => {
      const cores = new Set<GrenadeCore>();
      const { runtime } = adopt((l) => {
        l.ev(welcome(wire({ state: 0 }))); l.snap(60); l.ev(throwOf('AN-M8', 81)); l.snap(240);
        l.ev({ type: 'projectile', pid: 81, frame: 90, pos: [30, 0.5, 30], velocity: [0, 0, 0], state: 'detonated' } as unknown as ServerEvent);
        if (result) l.ev(over);
        l.snap(600);                                              // the result 6 s before the adoption: its engine's read ended
      }, { mounting: () => {
        const update = GrenadeCore.prototype.update;
        vi.spyOn(GrenadeCore.prototype, 'update').mockImplementation(function (this: GrenadeCore, ...a: Parameters<GrenadeCore['update']>) { cores.add(this); return update.apply(this, a); });
      } });
      runtime.step(1 / 60, performance.now());
      expect(runtime.report().match?.screen).toBe(result ? 'roundComplete' : null);
      expect(cores.size).toBe(1);
      return [...cores][0]!.stats().smokes.length;
    };
    expect(smoked(false)).toBeGreaterThan(0);                     // the fixture's control: the kept burst's smoke pours
    expect(smoked(true)).toBe(0);                                 // `FUN_002aa910` D:L151211-151219: stopped at the round's end
  });

  it('(6a) a kept load death with no snapshot after it: the respawn counts from the client\'s own receipt (`deadAtLoadAt`), not the adoption', () => {
    const clock = frozenClock();
    const { runtime } = adopt(keep(welcome(wire({ state: 0 }), { rules: 'respawn' }), { type: 'deadAtLoad', id: 1, age: 0 } as unknown as ServerEvent),
      { mounting: () => { clock.ms += 6000; } });                 // the load: 6 s from the death's receipt to the adoption
    expect(runtime.report().match).toMatchObject({ dead: true, respawnReady: true });
  });

  for (const [label, age, steps, expired] of [['11 s before the adoption: run out at its first frame', 11, 0, true],
    ['2 s before: 8 s of corpse left, not 10', 2, 16, true], ['2 s before, 7.5 s on: still drawn', 2, 15, false]] as const) {
    it(`(6b) a kept own kill ${label} -- the corpse clock started at the death`, () => {
      frozenClock();
      // The room's next snapshot after the kill (62) is heard, as the room sends one every second tick (`room.ts` `stepRoom`)
      // and the kill inside its tick before that tick's: with none heard from 60 to the adoption's the kill could be the
      // room's last tick before it, and the page would rightly not offer the press (LATER 1843's review, finding 1).
      const { runtime } = adopt((l) => { l.ev(welcome(wire({ state: 0 }), { rules: 'respawn' })); l.snap(60); l.ev(kill(1, 3)); l.snap(62); l.snap(60 + age * TICK_HZ); });
      runtime.step(1 / 60, performance.now());
      for (let k = 0; k < steps; k++) runtime.step(0.5, performance.now(), 0.5);
      expect(runtime.play.ownCorpseExpired()).toBe(expired);
      if (age > 10) expect(runtime.report().match).toMatchObject({ dead: true, respawnReady: true });
    });
  }
});

/**
 * Codex's re-read of C107's fix (2e302ddbe8, 2026-12-16): what it left on the Lite page, each through the Lite's own
 * runtime mounted by `adopt` over the lobby's client and its kept events, as the loader mounts it.
 */
describe('Codex\'s re-read of 2e302ddbe8: the Lite\'s kept state at the round boundary', () => {
  /** The handle's move as the Lite's world frame carries it to the renderer (`runtime.frame.world`), or null for none. */
  const handle = (runtime: ReturnType<typeof walkingRuntime>): number[] | null => {
    const moved = runtime.frame.world?.operations.get(`move:${HANDLE}`);
    return moved?.kind === 'move' ? Array.from(moved.value) : null;
  };
  /** Its turn about X in degrees: the fixture's -100 at the turn's end. */
  const turned = (m: number[] | null): number | null => (m ? Math.atan2(m[6]!, m[5]!) * 180 / Math.PI : null);
  /** At rest: its move from rest is none, the whole matrix the identity. */
  const atRest = (m: number[] | null): void => {
    expect(m).not.toBeNull();
    m!.forEach((v, i) => expect(v, `element ${i}`).toBeCloseTo(IDENTITY[i]!, 6));
  };

  it('(1) a kept lever pull, then the next round\'s start the client has yet to apply: the handle back at rest at that boundary', () => {
    const open = welcome(wire({ state: 0 }), { epoch: 0 }), pull = action(2);
    // The fixture's control (C107 (4)): the kept pull alone leaves its handle at the turn's end.
    expect(turned(handle(adopt(keep(open, pull), { switches: 'lever' }).runtime))).toBeCloseTo(-100, 3);
    // A keeper's copy of the next round's start (the lobby's client never applied it): the boundary is the page's own, its
    // `NetClient.newEpoch` resetting the world it follows -- and the round's reset puts the lever's handle back with the
    // leaf and the valves (research 174 s5, "The round's reset": `action_reset` saves the gate and lever transforms;
    // `FUN_002ac0e0` D:L151976-151991 calls `FUN_002b5510` D:L157445-157456). Not left turned beside a reset valve.
    const { runtime, server } = adopt((l) => { l.ev(open); l.ev(pull); l.copy(roundStart); }, { switches: 'lever' });
    atRest(handle(runtime));
    // Live after the adoption: a pull turns it over its 0.5 s, and the next round's start puts it back.
    server(pull); runtime.step(0.6, performance.now());
    expect(turned(handle(runtime))).toBeCloseTo(-100, 3);
    server({ ...roundStart, round: 3, epoch: 2 } as ServerEvent);
    atRest(handle(runtime));
  });

  it('(2) a kept own plant and a kept own manual drop: no Place claymore clip and no `walk.hold` on the Lite; the bomb\'s state kept', () => {
    // The shared bomb page's cure (lane-sujo-page, `../src/bombPage` `plant` / `dropped`: JOINER_KEPT_PRESENTATION_READING),
    // reached on the Lite by its own `BombPage` (`../src/xboxPrototype/walkingObjectives`) inside the runtime's kept replay.
    const hold = vi.spyOn(WalkMode.prototype, 'hold'), clip = vi.spyOn(ThrowPose.prototype, 'start');
    const mounting = () => { hold.mockClear(); clip.mockClear(); };   // the lobby's own walk heard them live: not this page's
    const carrying = welcome(wire({ state: 2, carrier: 1 }));        // the page's own seat (id 1) carries at the welcome
    const placing = bombEvent({ state: 2, carrier: 1, hold: { by: 1, kind: 'place', sinceTick: 40 } });
    const planted = adopt(keep(carrying, placing, bombEvent({ state: 3, planter: 1, plantingTeam: 'seal', detonateTick: 1840 })), { mounting });
    expect(bombOf(planted.runtime)).toMatchObject({ state: 3, planter: 1 });
    // Each adoption's own (the lane reader's F1): asserted before the next adoption's `mounting` clears the spies.
    expect(hold).not.toHaveBeenCalled(); expect(clip).not.toHaveBeenCalled();      // the kept plant's (`plant`)
    const dropped = adopt(keep(carrying, bombEvent({ state: 1, dropWhy: 'manual' })), { mounting });
    expect(bombOf(dropped.runtime)).toMatchObject({ state: 1, dropWhy: 'manual' });
    expect(hold).not.toHaveBeenCalled(); expect(clip).not.toHaveBeenCalled();      // the kept manual drop's (`dropped`)
    // The control: the same placement LIVE after the adoption plays the clip and holds the mover.
    const { server } = adopt(keep(carrying), { mounting });
    server(placing);
    expect(hold).toHaveBeenCalledTimes(1); expect(clip).toHaveBeenCalledTimes(1);
  });

  it('(3) the Lite door\'s test of rounds is `../src/netPage` `replayKept`\'s, line for line, on the shared marker (`../src/net/keptEvents` `markKeptPassed`)', () => {
    const source = (file: string) => readFileSync(new globalThis.URL(`../src/${file}`, import.meta.url), 'utf8').split(/\r?\n/).map((line) => line.trim());
    /** The three lines that date a kept event's round and mark it passed, from the first. */
    const test = (lines: string[]) => { const at = lines.indexOf('const epoch = (ev as { epoch?: unknown }).epoch;'); return at < 0 ? [] : lines.slice(at, at + 3); };
    const page = test(source('netPage.ts')), lite = test(source('xboxPrototype/walkingRuntime.ts'));
    expect(page).toHaveLength(3);
    expect(page[2]).toMatch(/markKeptPassed\(ev\);$/);
    expect(lite).toEqual(page);
  });

  it('(5) an abandon before the result sweep: the round\'s effects stop as the full page\'s abandon stops them -- the smoke, the effects player\'s and the blind', () => {
    // `../src/matchNet` `abandoned` runs `../src/matchMount` `roundClear` -> `../src/matchThrow` `roundStart` (the air, the
    // round's effects, the effects player's, the white-out): ROUND_END_EFFECTS_READING's backstop (research 283 s10: "The
    // `roundStart` and `abandoned` clear stays as the backstop"), for the abandon that clears the pending screen unswept.
    frozenClock();
    const cores = new Set<GrenadeCore>();
    // The map's effect data, none of it drawn (`./clipCallbackBlood.test.ts`'s `dataWith()`): it mounts the Lite's effects
    // player (`../src/xboxPrototype/walkingEffects`), whose own `clearRound` the abandon must run (the lane reader's F3).
    const effectData = { archive: 'T', textures: [], absent: [], materials: ['UNKNOWN'], defaultMaterial: 0, marks: [], footprints: [],
      ambient: [], sceneNodes: [], hitAnims: [], missing: [], models: [], programs: [] } as EffectData;
    const { runtime, server } = adopt((l) => {
      l.ev(welcome(wire({ state: 0 }))); l.snap(60); l.ev(throwOf('AN-M8', 81)); l.snap(240);
      l.ev({ type: 'projectile', pid: 81, frame: 90, pos: [30, 0.5, 30], velocity: [0, 0, 0], state: 'detonated' } as unknown as ServerEvent);
      l.snap(300);
    }, { effectData, mounting: () => {
      const update = GrenadeCore.prototype.update;
      vi.spyOn(GrenadeCore.prototype, 'update').mockImplementation(function (this: GrenadeCore, ...a: Parameters<GrenadeCore['update']>) { cores.add(this); return update.apply(this, a); });
    } });
    expect(vi.mocked(walkingEffects).mock.results.map(({ type }) => type)).toEqual(['return']);   // the adopted runtime's player, the one
    const player = vi.mocked(walkingEffects).mock.results[0]!.value as ReturnType<typeof walkingEffects>;
    const cleared = vi.spyOn(player, 'clearRound');
    runtime.step(1 / 60, performance.now());
    expect(cores.size).toBe(1);
    const core = [...cores][0]!;
    expect(core.stats().smokes.length).toBeGreaterThan(0);          // the fixture's control: the kept burst's smoke pours
    runtime.blindNow(3);
    expect(runtime.step(1 / 60, performance.now()).wash).not.toBeNull();
    expect(cleared).not.toHaveBeenCalled();                         // nothing has cleared the player's round yet
    server({ type: 'abandoned' } as ServerEvent);                   // no result seen: no sweep will come
    expect(core.stats().smokes.length).toBe(0);
    expect(cleared).toHaveBeenCalledTimes(1);                       // `../src/xboxPrototype/walkingRuntime`: at the abandon, as at a round start
    expect(runtime.step(1 / 60, performance.now()).wash).toBeNull();
  });
});

/**
 * Line 10535's (2) on the Lite (lane XBOX-PERF; SIMULATION track, GUARDED: what the Lite page draws and plays for a charge;
 * `JOINER_KEPT_PRESENTATION_READING`): lane-cx-sujo-page's cure (165ce0d875, and since ca9f8d5ff5 `GrenadeCore.ageKept` at
 * `launchRemote`'s kept placed branch; its full page's case `./keptChargeExpired.test.ts`) held through the Lite's own
 * runtime. A C4 a peer placed while the page loaded (a kept `grenade` event naming the room's `pid`), its room `detonate` not
 * kept, adopted past its `Timer1` and the page's wait for the room's word after it (`C4_SERVER_DETONATE_GRACE_S_ADAPTATION`):
 * a page that was there set it off before the adoption, and a page welcomed directly is laid nothing of it. The Lite reaches
 * that door as the full page does: `../src/xboxPrototype/walkingGrenades` `event` hands `launchRemote` the event's `pid` and
 * its age at the adoption (`./keptSilent` `keptAged`: its own age plus the receipt-to-adoption ticks), inside the kept replay,
 * on a core whose source is online (`online: () => true`). The C4 record is the test's stand-in with the disc's C4 timers
 * (`./keptChargeExpired.test.ts`'s), on a hand-built kit table as the map's arsenal carries the disc's (`KitTable.throwables`;
 * the baked records hold no C4). The full page's second door (`hydrateLive`, a kept welcome's charge at rest) has no Lite
 * twin: the Lite lays no welcome's projectiles (`walkingGrenades` `event`'s `welcome`; R2756 (1) above).
 */
describe('line 10535\'s (2) on the Lite: a kept C4 past its fuse and the page\'s wait is not laid, and no blast is presented', () => {
  /** The disc's C4 timers (research 94's table: Timer1 6, Timer2 0.1), as `./keptChargeExpired.test.ts`'s stand-in. */
  const C4: ThrowableRecord = { ...CLAYMORE, name: 'C4', id: 151, fuse: 6, removal: 0.1, explosionDamage: 18, explosionRadius: 50 };
  const ARSENAL = { map: null, table: { arsenal: { items: new Map(), byName: new Map() }, records: new Map(), rounds: new Map(),
    throwables: new Map([[C4.id, { record: C4, piercing: 0 }]]) } } as unknown as SimKits;
  const PID = 12;
  const placed = (pid: number) => ({ ...throwOf('C4', pid), from: [0, 0, -50] }) as unknown as ServerEvent;

  /**
   * The Lite adopted `age` room ticks after a peer's C4 placed at tick 60 (heard at 60, adopted at the newest snapshot's
   * tick), its `detonate` not kept: the door's calls on this runtime's core (the lobby's own walk is not spied), its frames
   * run ONE GAME FRAME A STEP (a step of `GAME_FRAME_DT`: the core's `GameFrameAccumulator` runs one game frame for it), the
   * C4s it draws at a frame and what it presents of a blast (its `explode` count, and the blast's sound by the record's
   * animation).
   */
  function charged(age: number) {
    const clock = frozenClock(), s = liteSound();
    const calls: { core: GrenadeCore; kept: boolean; args: Parameters<GrenadeCore['launchRemote']> }[] = [];
    const { runtime, server } = adopt((l) => { l.ev(welcome(wire({ state: 0 }))); l.snap(60); l.ev(placed(PID)); l.snap(60 + age); },
      { arsenal: ARSENAL, sound: s, mounting: () => {
        const launch = GrenadeCore.prototype.launchRemote;
        vi.spyOn(GrenadeCore.prototype, 'launchRemote').mockImplementation(function (this: GrenadeCore, ...a: Parameters<GrenadeCore['launchRemote']>) {
          calls.push({ core: this, kept: replayingKept(), args: a });
          return launch.apply(this, a);
        });
      } });
    /** `frames` game frames; the C4s drawn at the last. */
    const run = (frames: number): number => {
      let drawn = 0;
      for (let k = 0; k < frames; k++) {
        clock.ms += GAME_FRAME_DT * 1000;
        drawn = (runtime.step(GAME_FRAME_DT, clock.ms).objects ?? []).filter((object) => object.model === C4.model).length;
      }
      return drawn;
    };
    const blasts = () => ({ explosions: runtime.grenadeStats().explosions,
      sounds: vi.mocked(s.sound.animCallback).mock.calls.filter(([name]) => String(name).startsWith(C4.explosionAnim)).length });
    const door = () => calls.map(({ core, kept, args: [kind, , , owner, hydrate, ticks] }) =>
      ({ kind, owner, hydrate, ticks, kept, online: (core as unknown as { source: GrenadeSource }).source.online?.() ?? false }));
    const live = () => calls[0]!.core.stats().live.map((l) => [l.pid, l.state]);
    return { runtime, server, run, blasts, door, live };
  }

  it('adopted 7.5 s after the plant (its 6 s fuse and the 1 s wait run out): the door reached online with its pid and age; nothing laid, drawn or presented', () => {
    const age = Math.ceil((C4.fuse + C4_SERVER_DETONATE_GRACE_S_ADAPTATION + 0.5) * TICK_HZ), x = charged(age);   // 450 ticks
    expect(x.door()).toEqual([{ kind: 'C4', owner: 2, hydrate: { pid: PID }, ticks: age, kept: true, online: true }]);
    const atAdoption = x.live(), first = x.run(1), last = x.run(90);
    expect({ atAdoption, first, last, after: x.live(), ...x.blasts() }).toEqual({ atAdoption: [], first: 0, last: 0, after: [], explosions: 0, sounds: 0 });
    expect(x.runtime.grenadeStats()).toMatchObject({ shown: 0, missingModels: 0 });
  });

  it('the control: adopted 4 s after the plant, within its fuse: laid at rest and drawn; its fallback blast falls on the frame a page that was there showed it', () => {
    // The kept copy is aged `round(ageTicks / TICK_HZ / GAME_FRAME_DT)` game frames (`launchRemote` -> `ageKept`): 120. The
    // same C4 placed LIVE at the adoption (pid 13) is the copy a page that was there stepped from its plant: on one runtime,
    // one game frame a step, the kept copy's blast must fall exactly those 120 frames before the live copy's.
    const x = charged(4 * TICK_HZ), aged = Math.round(4 * TICK_HZ / TICK_HZ / GAME_FRAME_DT);
    expect(x.door()).toEqual([{ kind: 'C4', owner: 2, hydrate: { pid: PID }, ticks: 240, kept: true, online: true }]);
    expect(x.live()).toEqual([[PID, 'rest']]);
    expect(x.run(1)).toBe(1);                                     // at rest, drawn
    x.server(placed(PID + 1));
    expect(x.door().at(-1)).toEqual({ kind: 'C4', owner: 2, hydrate: { pid: PID + 1 }, ticks: undefined, kept: false, online: true });
    const at: number[] = [];                                      // the frames (from the adoption) each blast was presented on
    for (let k = 2; k <= 600 && at.length < 2; k++) { x.run(1); while (x.blasts().explosions > at.length) at.push(k); }
    const [kept, live] = [at[0]!, at[1]! - 1];                    // the live copy was placed after the first frame
    expect(live - kept).toBe(aged);
    expect(live * GAME_FRAME_DT).toBeGreaterThan(C4.fuse + C4_SERVER_DETONATE_GRACE_S_ADAPTATION - 2 * GAME_FRAME_DT);   // 6 s and the wait,
    expect(live * GAME_FRAME_DT).toBeLessThan(C4.fuse + C4_SERVER_DETONATE_GRACE_S_ADAPTATION + GAME_FRAME_DT);          // counted in frames
    expect(x.blasts()).toEqual({ explosions: 2, sounds: 2 });     // each presented once
  });
});

/** HS-012 (research 91 section 22.6): the Lite's own wiring of another player's after-shot (`../src/netPage`'s); his reload stays heard. */
describe('HS-012: another player on the Lite page -- his bolt and pump worked, his reload heard', () => {
  const rifle = { ...HELD_RIFLE, reloadAfterShot: false }, bolt = { ...HELD_RIFLE, id: 102, name: 'M40A1', reloadAfterShot: true, reloadDelayAfterShot: 0.5 };
  const pump = { ...HELD_RIFLE, id: 84, name: '870', reloadAfterShot: true, reloadDelayAfterShot: undefined };
  const ARSENAL = { map: null, table: { arsenal: { items: new Map(), byName: new Map() }, records: new Map([rifle, bolt, pump].map((r) => [r.id, r])), rounds: new Map(),
    throwables: new Map() } } as unknown as SimKits;
  function rig() {
    const clock = frozenClock(), s = liteSound();
    const { runtime, server, client } = adopt(keep(welcome(wire({ state: 0 }))), { arsenal: ARSENAL, sound: s });
    (client as unknown as { bodies(): BodyState[] }).bodies = () => [peer()];
    const frames = (n: number) => { for (let i = 0; i < n; i++) { clock.ms += GAME_FRAME_DT * 1000; runtime.step(GAME_FRAME_DT, clock.ms); } };
    frames(2);
    const fire = (weapon: number) => server({ ...shot, weapon } as ServerEvent), reload = (weapon: number) => server({ type: 'reloadSound', id: 2, weapon, at: [0, 0, 0] } as unknown as ServerEvent);
    const heard = () => s.calls.filter((c) => c === 'pump' || c === 'reload');
    return { server, frames, fire, reload, heard, pumped: () => vi.mocked(s.sound.afterShotSound).mock.calls };
  }
  it('his reload is heard as before, and the pump beside it', () => {
    const x = rig();
    x.reload(rifle.id);
    expect(x.heard()).toEqual(['reload']);
    x.fire(pump.id); x.frames(1); x.reload(pump.id);
    expect(x.heard()).toEqual(['reload', 'pump', 'reload']);
  });
  it('the pump on the shot\'s frame and the bolt after its half second, each once, at his feet; a rifle works neither', () => {
    const x = rig();
    x.fire(rifle.id); x.frames(20);
    expect(x.heard()).toEqual([]);
    x.fire(pump.id); x.frames(1);
    expect(x.pumped()).toEqual([[pump, [0, 0, -50]]]);
    x.fire(bolt.id); x.frames(14);
    expect(x.heard()).toHaveLength(1);
    x.frames(20);
    expect(x.pumped().slice(1)).toEqual([[bolt, [0, 0, -50]]]);
  });
  it('a pull whose rays come on both sides of a game frame pumps once; a tab hidden meanwhile owes nothing', () => {
    const x = rig();
    x.fire(pump.id); x.frames(1); x.fire(pump.id); x.frames(3);
    expect(x.heard()).toEqual(['pump']);
    x.fire(pump.id); x.frames(1);
    expect(x.heard()).toEqual(['pump', 'pump']);
    x.fire(bolt.id); x.frames(2);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    hidden.mockRestore();
    x.frames(20);
    expect(x.heard()).toHaveLength(2);
  });
  it('one who left, and a round begun, owe nothing', () => {
    const x = rig();
    x.fire(bolt.id); x.server({ type: 'left', id: 2 } as unknown as ServerEvent); x.frames(20);
    x.fire(bolt.id); x.server(roundStart); x.frames(20);
    expect(x.heard()).toEqual([]);
  });
});

/** The objectives alone (`../src/xboxPrototype/walkingObjectives`), the room's events by a fake client's listeners. */
function objectives() {
  const ground = packGround({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 }, [], []);
  const walker = new Walker(groundGrid(ground));
  let moves: Traversal | null = null, filter: (() => boolean) | null = null;
  const walk = {
    useTraversal(factory: ((walker: Walker, ground: GroundData) => TraversalHooks) | null) { moves = factory?.(walker, ground) as Traversal | undefined ?? null; walker.driver = moves; },
    traversal: () => moves, mode: () => 'walk', isLocked: () => false, isDead: () => false,
    actionGateShut: () => false, lean: vi.fn(), feet: () => [0, 0, 0], drawnFeet: () => [0, 0, 0], lookAim: () => null,
    posture: () => 'stand', hold: vi.fn(() => true), pickupClaimed: vi.fn(), cancelAction: () => moves?.holdAction?.(false),
    setActionFilter: (next: typeof filter) => { filter = next; }, action: () => { if (filter?.()) return true; moves?.action(); return true; },
    setNetTap: () => {},
  } as unknown as WalkMode;
  const room = () => {
    const listeners = new Set<(event: ServerEvent) => void>();
    return { id: 1, team: 'seal', role: 'player', state: 'open', serverTick: () => 1000, lastSeq: () => 1, send: vi.fn(), listeners,
      on: (cb: (event: ServerEvent) => void) => { listeners.add(cb); return () => listeners.delete(cb); },
      emit: (event: ServerEvent) => { for (const cb of [...listeners]) cb(event); } };
  };
  let client = room();
  const gear = vi.fn();
  const helper = walkingObjectives({ walk, client: () => client as unknown as NetClient, enabled: () => true, respawnInputActive: () => false,
    world: { world: () => null, doors: { target: () => null, action: () => false }, gates: { press: () => false }, supportsSwitch: () => true, setActionPressure: () => {} },
    hands: { start: vi.fn() }, pistol: () => false, sound: () => null, setGearVisible: gear, teamOf: (id: number) => (id === 1 ? 'seal' : 'terrorist'),
    bodyAt: () => null, clips: null } as unknown as WalkingObjectivesDeps);
  clean.push(() => helper.dispose());
  helper.follow();
  /** The runtime's replay door into the objectives (`kept`). */
  const kept = (event: ServerEvent) => (helper as { kept?(event: ServerEvent): void }).kept?.(event);
  return { helper, kept, gear, replace: () => { client = room(); } };
}

describe('XP-LITE-KEPT: the Lite objectives\' side of the replay', () => {
  it('a kept welcome with a peer carrying: the satchel set on the peer after the follow\'s reset', () => {
    const o = objectives();
    o.kept(welcome(wire({ state: 2, carrier: 2 })));
    expect(o.helper.report().bomb).toMatchObject({ state: 2, carrier: 2 });
    expect(o.gear).toHaveBeenLastCalledWith(2, 'Satchel', true);
  });

  it('the follow\'s guard: the same client followed again keeps what was adopted; a replaced client resets, and the old room\'s kept events are refused', () => {
    const o = objectives();
    o.kept(welcome(wire({ state: 1, pos: [10, 0, 10] })));
    o.helper.follow();                                           // the same client: `following() === client`, no reset
    expect(o.helper.report().bomb).toMatchObject({ state: 1, pos: [10, 0, 10] });
    o.replace();                                                 // a reconnect's new client, not yet followed
    o.kept(bombEvent({ state: 2, carrier: 2 }));                 // the old room's: not this follow's
    expect(o.helper.report().bomb).toMatchObject({ state: 1 });
    o.helper.follow();                                           // the new client followed: the bare welcome's reset
    expect(o.helper.report().bomb).toBeNull();
  });

  it('dispose: a kept event after it reaches nothing', () => {
    const o = objectives();
    o.helper.dispose();
    o.kept(welcome(wire({ state: 2, carrier: 2 })));
    expect(o.gear).not.toHaveBeenCalled();
  });
});
