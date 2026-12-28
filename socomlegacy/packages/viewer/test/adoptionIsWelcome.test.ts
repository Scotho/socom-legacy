// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { AN_M8, buildGrid, CLAYMORE, HELD_RIFLE, HELD_SIDEARM, M67, type EffectProgram, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { GrenadeThrower } from '../src/grenade';
import { oneShotSeconds } from '../src/locomotion';
import type { StreamPlay } from '../src/audio';
import { ActionPage } from '../src/actionPage';
import { RoomEvents } from '../src/actionWiring';
import { BombPage } from '../src/bombPage';
import { FRONT_END_CAPABILITIES } from '../src/matchCore';
import { matchNetDeps } from '../src/matchNet';
import { pinnedMatchSocket } from '../src/connectHost';
import { heardTickOf, JOINER_KEPT_PRESENTATION_READING, replayingKept, replayKeptEvents } from '../src/net/keptEvents';
import { NetClient, type WebSocketLike } from '../src/net/client';
import { GameSocketHost, LOBBY_HOST_EVENTS_ADAPTATION, LOBBY_HOST_TRIM_BATCH, LOBBY_KEEP_READOUT, type GameLobbyHandOff } from '../src/gameLobbyHost';
import { LobbyMatch, type LobbyMatchReturn } from '../src/lobbyMatch';
import { encodeSnapshot } from '../src/net/codec';
import { JOIN_STATE_VERSION, TICK_HZ, type EnvWire, type ServerEvent, type Team } from '../src/net/protocol';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { PerimeterCue } from '../src/perimeterCues';
import type { RemotePlayers } from '../src/remotePlayers';
import { RoundAudioHost } from '../src/roundAudioHost';
import { cueNames, type RoundCues } from '../src/roundCues';
import type { SceneProgram } from '../src/sceneHealth';
import { TurretPage } from '../src/turretPage';
import { TURRET_CLIPS } from '../src/net/emplacement';
import type { WalkMode } from '../src/walk';
import type { WorldState } from '../src/worldState';

/**
 * THE ADOPTION IS THE WELCOME (the coordinator's R2749, completing R2737; `JOINER_KEPT_PRESENTATION_READING`,
 * `../src/net/keptEvents`), held as a DIFFERENTIAL: for each scenario the same room is brought to the same tick twice.
 * Page X comes in through its lobby's connection -- the events the lobby kept while the map loaded, replayed in the front
 * end's order (`../src/matchMount` `join`: the page built with its replay deferred, the room's followers following its
 * client, `replayAdopted` emitting each kept event to them). Page Y is welcomed directly at that tick, its welcome
 * carrying the room's state there (as the room's `hello` builds it). From that moment on, for some seconds and through the
 * same live events after, X and Y make the SAME audio calls (the audio host's plays), the same message lines, and hold
 * the same drawn state: the bomb's view (its wire, drawn or gone, `mp_bomb`, live or not), the bodies laid, the grenades
 * in flight, the turrets, the switches' presentations. A scenario where Y shows LESS state than the room has is the
 * welcome's fault, recorded below and not copied: X keeps what the room has.
 *
 * THE WELCOME'S GAP FOUND (by reading; mailed, not copied): a switch the room used this round (its `used`, the prompt gone:
 * USED_SWITCH_PROMPT_ADAPTATION, `WorldState.markUsed`) is folded on X from the kept `action`; a direct welcome carries no
 * `used`, so Y offers the used switch's prompt again. The tests compare the presentation runs, and pin X's `used`.
 *
 * Each side's followers are the front end's: a `BombPage`, a `TurretPage` and an `ActionPage` on one `RoomEvents`
 * (`../src/matchActions`). The cues are MP61's off the pinned round cues (`./golden/round-cues.json`, re-derived off the
 * disc by `roundCues.parity.test.ts`) with its two perimeter watchers as the disc gives them.
 */

const T = 6000;                                                 // the adoption's (and the welcome's) room tick
const AT = 100;                                                 // both pages' clock there, seconds
const all = <T2>(x: T2) => ({ 0: x, 8: x, 16: x });
const watcher = (n: number, voice: string, music: string): PerimeterCue => ({
  sequence: `music${n}`, valve: `set_access${n}`, stoppedBy: ['bomb_timer', 'breach_success', 'start'],
  afterBomb: { detonated: { seal: all({ after: 2, turn: 'before' }), terrorist: all({ after: 0, turn: 'after' }) }, defused: { seal: {}, terrorist: all({ after: 3, turn: 'after' }) } },
  afterDecision: { sealElimination: all({ after: 0, turn: 'before' }), terroristElimination: all({ after: 0, turn: 'after' }), timeout: all({ after: 0, turn: 'after' }) },
  steps: [{ sound: voice, slot: false }, { sound: music, slot: true }, { message: 'PERIMETER BREACHED', locId: null, scale: 0.7 }],
});
const GOLDEN = (JSON.parse(readFileSync(new URL('./golden/round-cues.json', import.meta.url), 'utf8')) as { maps: Record<string, RoundCues> }).maps.MP61!;
const CUES: RoundCues = { ...GOLDEN, perimeter: [watcher(1, '^PH_0031', 'MUS_MP_BREACH_1'), watcher(2, '^PH_0032', 'MUS_MP_BREACH_2')] };

const destroyAccess = (n: number): SceneProgram => ({
  search: [0, 0, 0, 0, 0],
  program: {
    name: `destroy_access${n}`, root: 1, nodes: ['NA', `access${n}`, 'good_parts', 'di_good', 'whats_left'],
    sequences: [{ name: 'NA', activation: 1, ops: [{ op: 'valve', valve: 'NA', operation: 11, operand: 1, context: true }] }],
  } as unknown as EffectProgram,
});
/** A strike's radio program and a plain switch's, each a presentation the room's `action` event runs on a page. */
const plainProgram = (name: string): SceneProgram => ({ search: [0, 0, 0], program: { name, root: 0, nodes: ['NA'], sequences: [{ name: 'NA', activation: 1, ops: [] }] } as unknown as EffectProgram });
const PATHS = [1, 2].flatMap((n) => [`worldmodel/access${n}`, `worldmodel/access${n}/good_parts`, `worldmodel/access${n}/good_parts/di_good`, `worldmodel/access${n}/whats_left`]);
const nodeId = (n: number, part: 'good' | 'di' | 'left'): number => (n - 1) * 4 + ['root', 'good', 'di', 'left'].indexOf(part);
const breached = (...ns: number[]) => ns.flatMap((n) => [{ id: nodeId(n, 'good'), active: false }, { id: nodeId(n, 'di'), active: false }, { id: nodeId(n, 'left'), active: true }]);
const STRIKE = 2, SWITCH = 3;                                  // the world's action indices: MP61's radio (airstrike_v1), a switch

function fakeWorld(ran: string[]) {
  const instances = PATHS.map((path, i) => ({ id: i, path, node: path.split('/').pop()!, modelName: 'worldmodel', root: path }));
  const initial = new Map(PATHS.filter((p) => p.endsWith('whats_left')).map((p) => [p, false]));
  let own = new Map(initial);
  const hooks: { changed?(r: number): void }[] = [];
  const actions = [
    ...[1, 2].map((n) => ({ valve: `set_access${n}`, anims: [`destroy_access${n}`], path: `worldmodel/access${n}/access_action${n}`, node: 'x', bitmap: '' })),
    { valve: 'airstrike_v1', anims: ['airstrike_anim_1'], path: 'worldmodel/radio/radio_call_1', node: 'radio_call_1', bitmap: '' },
    { valve: 'switch_1', anims: ['switch_anim_1'], path: 'worldmodel/switch/switch_1', node: 'switch_1', bitmap: '' },
  ];
  const world = {
    meta: { instances, instanceByPath: new Map(instances.map((i) => [i.path, i.id])), actions },
    program: (name: string) => [destroyAccess(1), destroyAccess(2), plainProgram('airstrike_anim_1'), plainProgram('switch_anim_1')].find((p) => p.program.name === name),
    isActive: (path: string) => ![...own].some(([p, on]) => !on && (path === p || path.startsWith(`${p}/`))),
    scene: { destructibles: [] },
    health: { isSpent: () => false, forAction: () => null },
    takeDeath: () => false,
    applyWire: (env: EnvWire) => { own = new Map(initial); for (const s of env.states) own.set(PATHS[s.id]!, s.active); for (const h of [...hooks]) h.changed?.(0); },
    reset: () => { own = new Map(initial); for (const h of [...hooks]) h.changed?.(0); }, step: () => undefined,
    on: (h: { changed?(r: number): void }) => { hooks.push(h); return () => undefined; },
    executeAction: (valve: string, silent: boolean, presentation: boolean) => { ran.push(`run ${valve} ${silent} ${presentation}`); return true; },
    markUsed: (i: number) => { ran.push(`used ${i}`); },
    hydratePresentation: (j: { actions: { id: number }[] }) => { ran.push(`journal ${j.actions.map((a) => a.id).join()}`); },
    valve: () => 0, setValve: () => undefined, dropTree: () => undefined,
  };
  return world as unknown as WorldState;
}

const START = (round = 1, startTick = 0): ServerEvent => ({ type: 'roundStart', round, seconds: 900, wins: { seal: 0, terrorist: 0 }, rounds: 11, epoch: round, startTick }) as ServerEvent;
const BOMBW = (state: number, over: Record<string, unknown> = {}): ServerEvent => ({ type: 'bomb', state, pos: [0, 0, 0], carrier: null, planter: 4, plantingTeam: 'seal', defuser: null, detonateTick: null, pickupAfterTick: 0, ...over }) as unknown as ServerEvent;
const wire = (e: ServerEvent): Record<string, unknown> => { const { type: _t, ...w } = e as unknown as Record<string, unknown>; return w; };
/** Turret 0's `turret` event as the room sends it (`room.ts` `turretWire`): the gun's yaw always, its pitch only off level. */
const TW = (occupant: number | null, ammo: number, gunYaw: number, gunPitch = 0): ServerEvent => ({ type: 'turret', id: 0, occupant, ammo, gunYaw, ...(gunPitch !== 0 ? { gunPitch } : {}) }) as unknown as ServerEvent;
const HELD = (timeLeft: number): ServerEvent => ({ type: 'score', rows: [], timeLeft, spectators: [], wins: { seal: 0, terrorist: 0 }, clockHeld: true }) as unknown as ServerEvent;
/** A welcome as the room's `hello` builds it, at `tick`, over the state `over` names (its environment, phase, objective ...). */
const W = (tick: number, over: Record<string, unknown> = {}): ServerEvent => ({
  type: 'welcome', id: 1, version: 9, map: 'MP61', tick, role: 'player', team: 'seal', queue: 0, name: 'Tester',
  players: [], rules: 'classic', round: 1, rounds: 11, ghost: false, epoch: 1, phase: 'play', startTick: 0,
  env: { revision: 1, epoch: 1, states: [] }, ...over,
}) as unknown as ServerEvent;

type Lobby = { ev(e: ServerEvent): void; snap(tick: number, states?: ReturnType<typeof breached>, epoch?: number): void; raw(e: ServerEvent): void };
/** The floor the throws fly over (as `chargeGoneR4P224.test.ts`'s). */
const floorGrid = (): Grid => {
  const f: WorldPoly = { modelName: 'worldmodel', path: 'worldmodel/f', region: 0, ditype: 3, material: 7, ptcount: 4, cameratype: 0, points: Float32Array.from([-2000, 50, 2000, 2000, 50, 2000, 2000, 50, -2000, -2000, 50, -2000]) };
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 500, cellsX: 8, cellsZ: 8, originX: -2000, originZ: -2000 };
  return buildGrid(params, [], [], [f], [{ modelName: 'worldmodel', path: 'worldmodel/f0', first: 0, count: 1 }]);
};
/** A dance's clip in the page's clips, 90 frames at playback 1 (its one-shot length `DANCE_S`). */
const DANCE = 'victory_dance_1', DANCE_S = oneShotSeconds(1, 90);
/** And the death clip the own seat's death plays (L3): 30 keys at playback 1, its one-shot 0.934 s. */
const CLIPS = { clips: [{ name: DANCE, frameCount: 90 }, { name: 'death_front', frameCount: 30 }], table: [[DANCE, { playback: 1 }], ['death_front', { playback: 1 }]] };
type Side = ReturnType<typeof side>;
/**
 * One page and its followers. `door: 'adopted'`: the lobby's client hears `kept` (events and snapshots) and the page adopts
 * it at `AT` in the front end's order. `door: 'direct'`: the page opens its own socket at `AT` and is welcomed by `welcome`
 * (then `joiner`, the room's events right after a welcome: its score).
 */
type Door = { door: 'adopted'; kept: (l: Lobby) => void; worldless?: true } | { door: 'direct'; welcome: ServerEvent; joiner?: ServerEvent[] } | { door: 'handed'; handed: Handed };
function side(o: Door, shared?: { host: RoundAudioHost; calls: string[]; clock: { t: number } }) {
  let socket: WebSocketLike | null = null;
  const clock = shared?.clock ?? { t: 0 };
  const calls = shared?.calls ?? [], posts: string[] = [], shown: string[] = [], bodies: string[] = [], grenades: string[] = [], ran: string[] = [], fx: string[] = [];
  // L6 (the review of 150cf52954): what the first differential could not see -- the throws' and the turrets' presentations
  // (their sounds, bursts, bounces), the turrets' clips, the HUD's threat marks through the front end's own wrapper.
  const presented: string[] = [], poses: string[] = [], threats: string[] = [], walkCalls: string[] = [], roundScreens: string[] = [];
  const when = (): string => (clock.t - AT).toFixed(2);
  const loaded = new Set(cueNames(CUES));
  const play = (k: string, n: string): StreamPlay => { if (!loaded.has(n)) return 'unknown'; calls.push(`${(clock.t - AT).toFixed(2)} ${k} ${n}`); return 'played'; };
  const audio = { roundCues: () => CUES, playMusic: (n: string) => play('music', n), playStream: (n: string) => play('voice', n), stopMusic: () => undefined, stopTransient: vi.fn(), dropSceneSlots: vi.fn() };
  const host = shared?.host ?? new RoundAudioHost(audio, () => clock.t);
  // L6: every post, an array's (the kill feed's pieces, an elimination's lines) as well as a string.
  // L1: the round screens the HUD is handed (`setRoundScreen`), each change once, by time.
  const screenShown = (sc: unknown): void => { const v = JSON.stringify(sc ?? null); if (roundScreens.at(-1)?.split(' ').slice(1).join(' ') !== v) roundScreens.push(`${when()} ${v}`); };
  const hud = new Proxy({}, { get: (_t, k) => (k === 'postMessage' ? (text: unknown) => { posts.push(`${when()} ${typeof text === 'string' ? text : JSON.stringify(text)}`); }
    : k === 'setRoundScreen' ? screenShown : () => undefined) }) as unknown as NetPageDeps['hud'];
  const remote = new Proxy({}, {
    get: (_t, k) => (k === 'bodies' ? () => [] : k === 'feet' ? () => null : k === 'playerType' ? () => 0 : k === 'teamOf' ? () => null
      : (...a: unknown[]) => {
        if (k === 'died') bodies.push(`died ${String(a[0])}`);
        if (k === 'hydrateCorpse') bodies.push(`corpse ${String(a[0])} ${String(a[1])} ${Number(a[2]).toFixed(1)}`);
        if (k === 'victory') bodies.push(`dance ${String(a[0])} ${String(a[2])} ${Number(a[3] ?? 0).toFixed(1)}`);
      }),
  }) as unknown as RemotePlayers;
  let deathPoseOf: (() => unknown) | null = null;
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined, setTrigger: () => undefined,
    setDeathPose: (f: (() => unknown) | null) => { deathPoseOf = f; walkCalls.push(`${when()} deathPose ${f ? 'set' : 'none'}`); },
    setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk', setFlinchPose: () => undefined, feet: () => [0, 0, 0],
  } as unknown as WalkMode;
  const world = fakeWorld(ran);
  const stands = { on: !(o.door === 'adopted' && o.worldless) };          // `worldless`: the page's map is not loaded yet
  const present = (what: string) => (...a: unknown[]): void => { shown.push(`${what} ${JSON.stringify(a[0] ?? null)}`); };
  const newSocket = (): WebSocketLike => (socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike);
  // The throws as `../src/matchThrow` serves them: the room's projectiles flown by a real thrower over a floor.
  const grid = floorGrid();
  const throws = new GrenadeThrower({ grid: () => grid, snapshot: () => null, view: () => 'third', actors: () => [], online: () => true });
  throws.setRecords([M67, AN_M8, CLAYMORE]);
  for (const k of ['explode', 'bounce', 'remoteRelease', 'remoteLaunch', 'rocketPast'] as const) throws.on(k, () => { presented.push(`${when()} throw ${k}`); });
  const flown = (kind: string, from: [number, number, number], velocity: [number, number, number], owner: number, pid?: number, phase?: object, age?: number): void => {
    grenades.push(`grenade ${owner}`);
    throws.launchRemote(kind, from, velocity, owner, pid === undefined ? undefined : { pid, ...(phase ?? {}) } as never, age);
  };
  const deps = {
    walk, remote, hud, clips: () => CLIPS, spectate: () => undefined, joinLeaveLines: true,   // L1: the browser's Join/leave lines on
    respawned: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],                      // M2: back out of that comment
    roundAudio: host, world: () => (stands.on ? world : null), socket: newSocket,
    // L6: the room's throws reach the core through the front end's own wrapper (`../src/matchNet` `matchNetDeps`, THREAT-MARKS),
    // whose marks light before the core is reached.
    remoteGrenade: threatWrapped(flown, (kind, _from, owner) => { threats.push(`${when()} threat ${kind} ${owner}`); }),
    correctProjectile: (u: Extract<ServerEvent, { type: 'projectile' }>) => { throws.correct(u); },   // as `../src/matchThrow` serves it
    roundEffects: present('roundEffects'), roundImpact: present('roundImpact'), reloadSound: present('reloadSound'), afterShotSound: present('afterShotSound'), deathVoice: present('deathVoice'),
    hurtVoice: present('hurtVoice'), taunt: present('taunt'), communication: present('communication'), roundChat: present('roundChat'), gameChat: present('gameChat'),
    ring: present('ring'), whiteOut: present('whiteOut'), detonateProjectile: present('detonateProjectile'), removeProjectile: (pid: number) => { throws.removeRemote(pid); },
  } as unknown as NetPageDeps;
  // The room's followers, before the page (`../src/matchActions`): the relay, the bomb's view, the turrets, the switches.
  let net: NetPage | null = null;
  const roomEvents = new RoomEvents();
  const bomb = new BombPage(roomEvents, {
    id: () => (net?.client.role === 'player' ? net.client.id : null), team: () => (net?.client.role === 'player' ? net.client.team : null),
    alive: () => false, feet: () => null, actions: () => [], look: () => null, serverTick: () => net?.client.serverTick() ?? 0,
    teamOf: (i: number) => (i === 2 ? 'terrorist' : i === 3 || i === 4 ? 'seal' : null),
  } as never, {
    roundAudio: host, effects: { play: (n: string) => { fx.push(n); return true; } }, sound: { play: (n: string) => { fx.push(n); } },
    worldBomb: { place: (p: unknown) => { fx.push(p ? 'bomb placed' : 'bomb none'); } }, valve: (n: string, v: number) => { fx.push(`valve ${n} ${v}`); },
    remotePlayers: { setGearVisible: (i: number, _n: string, on: boolean) => { fx.push(`satchel ${i} ${on}`); } },
  } as never);
  const turrets = new TurretPage({
    turrets: () => [TURRET], feet: () => [0, 0, 100], look: () => ({ yaw: 0, pitch: 0 }), setLook: () => undefined, setLocked: () => undefined,
    bodyLook: () => null, move: () => undefined, net: () => (net?.client ?? null) as never, now: () => clock.t,
    sound: (name: string) => { presented.push(`${when()} turret ${name}`); }, clips: () => TURRET_CLIP_SET,
  } as never);
  turrets.attach(roomEvents);
  const actions = new ActionPage({ world: () => (stands.on ? world : null), feet: () => null, aim: () => null, net: () => (net?.client ?? null) as never } as never);
  roomEvents.on((ev) => actions.event(ev));
  let revision = 1;
  const kept: ServerEvent[] = [], copied = new Set<ServerEvent>();
  const snapOn = (s: WebSocketLike | null, tick: number, states: ReturnType<typeof breached> = [], epoch = 1): void => {
    s!.onmessage?.({ data: encodeSnapshot({ tick, own: null, bodies: [], env: { revision: ++revision, epoch, states } }) } as unknown as MessageEvent);
  };
  if (o.door === 'adopted') {
    const client = new NetClient({ url: 'ws://test/ws', map: 'MP61', name: 'Tester', socket: newSocket } as never, walk as never);
    socket!.onopen?.({} as Event);
    const lobbySocket = socket as WebSocketLike | null;   // set by `newSocket` above (a closure: not narrowed)
    // F5 (the review of 150cf52954): the lobby keeps what its connection HEARD -- the object the client parsed and stamped
    // (`NetClient.event`, `noteHeard`), handed to its listeners -- never the object the room sent; one not dispatched is not kept.
    const heard: ServerEvent[] = [];
    client.on((e) => { heard.push(e); });
    o.kept({
      ev: (e) => { const n = heard.length; lobbySocket!.onmessage?.({ data: JSON.stringify(e) } as MessageEvent); kept.push(...heard.slice(n)); },
      snap: (tick, states, epoch) => snapOn(lobbySocket, tick, states, epoch),
      raw: (e) => { kept.push(e); copied.add(e); },             // an event a keeper COPIED: not the one heard, so unstamped
    });
    clock.t = AT;
    const pinned = pinnedMatchSocket('', { protocol: 'https:', host: 'site.test', origin: 'https://site.test' }, false);
    net = new NetPage({ ...deps, game: { id: 7, ticket: 'tkt', pinned, holds: () => {}, ended: () => {}, adopt: { client, events: kept, deferred: true } } } as unknown as NetPageDeps, pinned.url, 'MP61', 'Tester', undefined, false, 'classic');
    roomEvents.follow(net.client as never);
    net.replayAdopted((ev) => roomEvents.emit(ev));
  } else if (o.door === 'handed') {
    // F3 (b): the production path whole -- the lobby's own GameSocketHost and LobbyMatch (`lobbyHanded`) hand the client and
    // the events; the page adopts them as the front end's mount does (`../src/matchMount` `join`).
    socket = o.handed.socket;
    kept.push(...o.handed.events);
    clock.t = AT;
    const pinned = pinnedMatchSocket('', { protocol: 'https:', host: 'site.test', origin: 'https://site.test' }, false);
    net = new NetPage({ ...deps, game: { id: 7, ticket: 'tkt', pinned, holds: () => {}, ended: () => {}, adopt: { client: o.handed.client, events: [...o.handed.events], deferred: true } } } as unknown as NetPageDeps, pinned.url, 'MP61', 'Tester', undefined, false, 'classic');
    roomEvents.follow(net.client as never);
    net.replayAdopted((ev) => roomEvents.emit(ev));
  } else {
    clock.t = AT;
    net = new NetPage(deps, 'ws://test/ws', 'MP61', 'Tester', undefined, false, 'classic');
    roomEvents.follow(net.client as never);
    socket!.onopen?.({} as Event);
    socket!.onmessage?.({ data: JSON.stringify(o.welcome) } as MessageEvent);
    for (const e of o.joiner ?? []) socket!.onmessage?.({ data: JSON.stringify(e) } as MessageEvent);
  }
  const page = net;
  const liveSocket = socket;
  return {
    calls, posts, shown, bodies, grenades, ran, fx, bomb, turrets, host, page, clock, throws, kept, copied,
    server: (e: ServerEvent): void => { liveSocket!.onmessage?.({ data: JSON.stringify(e) } as MessageEvent); },
    snap: (tick: number, states: ReturnType<typeof breached> = [], epoch = 1): void => snapOn(liveSocket, tick, states, epoch),
    /** `seconds` of the page's frames, each 0.25 s of the rig's clock; `frameDt` the seconds each page frame is told (1/60). */
    run: (seconds: number, frameDt = 1 / 60): void => {
      for (let t = 0; t <= seconds + 1e-9; t += 0.25) {
        clock.t = AT + Math.round(t * 100) / 100;
        RIG_NOW.ms = 1e6 + (clock.t - AT) * 1000;               // the page's wall clock where a test freezes it (`frozenClock`)
        page.frame(frameDt, {} as never, false);
        for (let k = 0; k < 15; k++) throws.update(1 / 60);
        for (const id of [1, 3, 4]) { const q = turrets.turretPose(id); if (q) poses.push(`${when()} ${id} ${q.clip} ${q.frame.toFixed(1)}`); }
      }
    },
    stands, presented, poses, threats, walkCalls, roundScreens, deathPose: () => deathPoseOf?.() ?? null,
  };
}
/** The turret anim set's clips (`../src/net/emplacement` `TURRET_CLIPS`), so the turret page draws its poses: 25 keys each. */
const TURRET_CLIP_SET = { clips: TURRET_CLIPS.map((name) => ({ name, frameCount: 25 })), table: null };
/** The page's stand-in deps every part of the front end's switch owes (`FRONT_END_CAPABILITIES`), all but the throws inert. */
const FRONT_END_PARTS = {
  ownProjectiles: () => true, staleThrow: () => {}, tagOwnProjectile: () => {}, detonateProjectile: () => {}, whiteOut: () => {}, sceneRound: () => {}, sceneProjectile: () => {}, sceneProjectiles: () => {},
  drops: { place: () => {}, remove: () => {}, replaceAll: () => {} }, kitChanged: () => {},
  reloadSound: () => {}, afterShotSound: () => {}, deathVoice: () => {}, hurtVoice: () => {}, ring: () => {}, roundAudio: {} as never, objective: () => null, escorteeVoice: () => {},
  taunt: () => {}, communication: () => {}, voiceFloor: () => {}, voiceFrame: () => {},
  armory: true, armoryOpen: () => false, joined: () => {}, newRound: () => {}, abandoned: () => {}, hostageState: () => {},
};
/** The throws' records by name, as the map's arsenal table gives the front end's wrapper the item's id (`threatThrown`). */
const ARSENAL_BY_NAME = new Map([M67, AN_M8, CLAYMORE].map((r) => [r.name, { id: r.id }]));
/**
 * `flown` behind the front end's own `remoteGrenade` wrapper (`../src/matchNet` `matchNetDeps`, THREAT-MARKS): a release it
 * takes for one lights `threatThrow` first. Built through `matchNetDeps` itself, so the wrapper is the page's, not a copy.
 */
function threatWrapped(flown: NetPageDeps['remoteGrenade'], threatThrow: (kind: string, from: unknown, owner: number) => void): NetPageDeps['remoteGrenade'] {
  const none = (): void => {};
  const parts = {
    caps: FRONT_END_CAPABILITIES, walk: {} as never, remote: {} as never, hud: {} as never, fly: { setPose: none },
    loadouts: { picks: () => [], type: () => 3, seated: () => null, setType: () => true, unseated: none, roomAnswer: none },
    firearm: { records: () => [], roundEffects: none, roundImpact: none, died: none, spawnKit: none, fire: { undoReload: () => true, restoreReload: () => true, refundRound: () => true }, threatThrow },
    clips: () => null, map: () => ({ scenicViews: [], arsenal: { table: { arsenal: { byName: ARSENAL_BY_NAME } } } }), side: () => 'seal', followTeam: none, menuOpen: () => false,
  };
  return matchNetDeps(parts as never, { answered: none } as never, { ...FRONT_END_PARTS, remoteGrenade: flown } as never).remoteGrenade;
}
/** The page's wall clock (`performance.now`) where a test freezes it to the rig's own: each side's run sets it as it steps. */
const RIG_NOW = { ms: 1e6 };
function frozenClock(): () => void {
  RIG_NOW.ms = 1e6;
  const spy = vi.spyOn(performance, 'now').mockImplementation(() => RIG_NOW.ms);
  return () => { spy.mockRestore(); };
}
const TURRET = {
  id: 0, name: 'synthetic', origin: [0, 13.5, 0], facing: 0, gunOrigin: [0, 13.5, 0], firepointOrigin: [0, 13.5, -9.7],
  limits: { yaw: [-1.2, 1.2], pitch: [-0.78, 0.78] }, mountRange: 22, mountAngleCos: Math.cos((35 * Math.PI) / 180), parts: { turret: 't', gun: 'g', firepoint: 'f' },
  ammoInit: 750,                                               // the rounds the room lays at each round's start (`room.ts` `resetTurrets`)
};
/**
 * N4 (finding 1 of the second read of 1500ee8b05): EVERY field of each turret's state as the page holds it -- its occupant,
 * its rounds, its gun's yaw and pitch (`TurretPage`'s `wire`, `gunYaw`, `gunPitch`) -- with the page's own reading of a
 * turret it holds no word of: free, its gun at the placement's facing and level, its rounds those the room laid at the
 * round's start (`ammoInit`; the room's welcome lists a free turret only when its gun is off that rest, `welcomeTurret`).
 */
const turretState = (s: Side) => [TURRET].map((p) => {
  const t = s.turrets as unknown as { wire: Map<number, { occupant: number | null; ammo: number }>; gunYaw: Map<number, number>; gunPitch: Map<number, number> };
  const w = t.wire.get(p.id);
  return { id: p.id, occupant: w?.occupant ?? null, ammo: w?.ammo ?? p.ammoInit, yaw: t.gunYaw.get(p.id) ?? p.facing, pitch: t.gunPitch.get(p.id) ?? 0 };
});

/** What each side presents and draws, from the adoption (the welcome) on. */
const seen = (s: Side) => ({
  calls: [...s.calls], posts: [...s.posts], shown: [...s.shown], blasts: s.fx.filter((f) => f === 'base_explosion1' || f === '.FOOTBOMB'),
  bomb: s.bomb.state(), drawn: s.fx.filter((f) => f.startsWith('bomb ')).at(-1) ?? null, valve: s.fx.filter((f) => f.startsWith('valve mp_bomb')).at(-1) ?? null,
  satchel: s.fx.filter((f) => f.startsWith('satchel ')).at(-1) ?? null,
  live: s.bomb.inPlay(), turret: s.turrets.occupant(0), turrets: turretState(s), bodies: [...new Set(s.bodies)].sort(), strikes: s.ran.filter((r) => r.startsWith('run ')),
  // L6: every position (a throw's, a cloud's), the switches used, the throws' and turrets' presentations and clips, the marks.
  throws: s.throws.stats().live.map((l) => [l.pid ?? null, l.state, l.pos.map((v) => Math.round(v))]),
  smokes: s.throws.stats().smokes.map((m) => [m.pid ?? null, m.pos.map((v) => Math.round(v))]),
  used: s.ran.filter((r) => r.startsWith('used ')).sort(), presented: [...s.presented], poses: [...s.poses], threats: [...s.threats],
});
type Handed = { client: NetClient; events: readonly ServerEvent[]; socket: WebSocketLike; host: GameSocketHost };
/**
 * F3 (b): the room heard by the lobby's own `GameSocketHost` from its welcome through the player's stay in the game's lobby
 * (`stay`), the hand-off at READY (a late seat), and the real `LobbyMatch` keeping the load's events (`load`) until it
 * hands the match its client and events -- what the front end's mount adopts.
 */
async function lobbyHanded(stay: (l: Lobby) => void, load: (l: Lobby) => void = () => {}, o: { lateJoiner?: boolean } = {}): Promise<Handed> {
  let sock: WebSocketLike | null = null;
  const hands: GameLobbyHandOff[] = [];
  const pinned = pinnedMatchSocket('', { protocol: 'https:', host: 'site.test', origin: 'https://site.test' }, false);
  const host = new GameSocketHost({
    pinned, ticket: () => 'tkt', holds: () => {}, matchStart: (h) => { hands.push(h); },
    socket: () => (sock = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike),
  });
  host.attach({ welcomed: () => {}, gameLobby: () => {}, roundStart: () => {}, seatEnded: () => {}, dropped: () => {} });
  host.open(7);
  const s = sock!;
  s.onopen?.({} as Event);
  let revision = 1;
  const l: Lobby = {
    ev: (e) => { s.onmessage?.({ data: JSON.stringify(e) } as MessageEvent); },
    snap: (tick, states = [], epoch = 1) => { s.onmessage?.({ data: encodeSnapshot({ tick, own: null, bodies: [], env: { revision: ++revision, epoch, states } }) } as unknown as MessageEvent); },
    raw: () => { throw new Error('the real keepers copy nothing'); },
  };
  stay(l);
  host.handOff({ mediusWorldId: 7, gameName: 'g$~Alpha', mission: 'mp61', lateJoiner: o.lateJoiner ?? true });
  let t = 0;
  let handed: { client: NetClient; events: readonly ServerEvent[] } | null = null;
  const match = new LobbyMatch({
    now: () => t, screen: { show: () => {}, hide: () => {} }, load: () => Promise.resolve(),
    start: (m: { client: NetClient; events: readonly ServerEvent[] }) => { handed = { client: m.client, events: m.events }; return { release: () => null, close: () => {} }; }, back: () => {}, holds: () => {},
  } as never);
  match.start(hands[0]!);
  load(l);
  await Promise.resolve(); await Promise.resolve();
  for (let i = 0; i < 40 && !handed; i++) { t += 100; match.frame(); }
  if (!handed) throw new Error('LobbyMatch handed nothing');
  return { ...(handed as { client: NetClient; events: readonly ServerEvent[] }), socket: s, host };
}

/** X adopts through the lobby, Y is welcomed directly; `after` the same live events on both; the same for `seconds`. */
function differential(kept: ((l: Lobby) => void) | Handed, welcome: ServerEvent, o: { joiner?: ServerEvent[]; after?: (s: Side) => void; seconds?: number; frameDt?: number; welcomeLacksUsed?: number[] } = {}) {
  const x = side(typeof kept === 'function' ? { door: 'adopted', kept } : { door: 'handed', handed: kept });
  const y = side({ door: 'direct', welcome, ...(o.joiner ? { joiner: o.joiner } : {}) });
  // F5: what the adopted side replays is stamped (the lobby kept the heard objects), save what a keeper copied.
  expect(x.kept.filter((e) => !x.copied.has(e) && e.type !== 'welcome').map((e) => [e.type, heardTickOf(e) !== null]).filter(([, stamped]) => !stamped)).toEqual([]);
  for (const s of [x, y]) { o.after?.(s); s.run(o.seconds ?? 8, o.frameDt); }
  expect(replayingKept()).toBe(false);
  // WELCOME-USED-SWITCHES, THE ONE PINNED DIFFERENCE (L6: compared in every scenario): the adopted page folds the room's
  // `used`; a direct welcome carries none, so it lacks exactly the switches the scenario names.
  const sy = seen(y);
  expect(seen(x)).toEqual({ ...sy, used: [...sy.used, ...(o.welcomeLacksUsed ?? []).map((i) => `used ${i}`)].sort() });
  return { x, y };
}
/** The room's snapshots from `from` to `to`, a second apart, and always one AT `to` (F5: the adoption's own, so the replay's clock is its tick). */
const snaps = (l: Lobby, from: number, to: number, states: ReturnType<typeof breached> = [], epoch = 1): void => {
  let last = Number.NaN;
  for (let t = from; t <= to; t += 60) { l.snap(t, states, epoch); last = t; }
  if (last !== to && to >= from) l.snap(to, states, epoch);
};
/**
 * The room-shaped copy of a throw `ageTicks` after its release, as the join envelope carries it (F5: every age, fuse and
 * removal in TICKS, `JOIN_CLOCK_UNIT`): the page's core steps a copy as the room's `Grenade` does (`flyGrenades`), here
 * outside any page, to its true age, so the welcomed side is handed the state the adopted side folds.
 */
function roomPhase(kind: 'M67' | 'AN-M8', from: [number, number, number], velocity: [number, number, number], pid: number, ageTicks: number) {
  const grid = floorGrid();
  const t = new GrenadeThrower({ grid: () => grid, snapshot: () => null, view: () => 'third', actors: () => [], online: () => true });
  t.setRecords([M67, AN_M8, CLAYMORE]);
  replayKeptEvents([{ type: 'grenade' }], () => { t.launchRemote(kind, from, velocity, 4, { pid }, ageTicks); });   // the true age, uncapped by the live catch-up
  const l = t.stats().live.find((c) => c.pid === pid);
  if (!l) return null;
  const v = (x: number): number => x * TICK_HZ;
  return { pid, owner: 4, kind, pos: l.pos, vel: l.vel, state: l.state, age: v(l.age), fuse: v(l.fuse), removal: v(l.removal), bounces: l.bounces };
}

describe('the adoption is the welcome (R2749; JOINER_KEPT_PRESENTATION_READING): adopted through the lobby or welcomed directly, the same from the adoption on', () => {
  it('the reading', () => { expect(JOINER_KEPT_PRESENTATION_READING).toBe('silent'); });

  for (const [label, age] of [['20 s', 1200], ['2 s', 120]] as const) {
    it(`a defenders' defuse ${label} before: no result line or music for either; a barrier 1 s after the adoption judged alike`, () => {
      const D = T - age, fuse = D + 600;
      const { x } = differential((l) => {
        l.ev(W(0)); snaps(l, 2, 40);
        l.ev(BOMBW(3, { detonateTick: fuse })); snaps(l, 42, D - 2);
        l.ev(BOMBW(4, { detonateTick: fuse, defuser: 2 })); l.ev(HELD((fuse - D) / 60)); snaps(l, D, T);
      }, W(T, { phase: 'decided', decided: { winner: 'terrorist', reason: 'bomb' }, objective: wire(BOMBW(4, { detonateTick: fuse, defuser: 2 })) }), {
        joiner: [HELD((fuse - D) / 60)], after: (s) => { s.snap(T + 60, breached(1)); },
      });
      expect(x.calls.filter((c) => /\^PH_0003|WIN/.test(c))).toEqual([]);
    });
  }

  it('a plant 25 s before: no "30 SECONDS" line, no MUS_BOMB_PLANTED for either; the bomb drawn planted, mp_bomb 3', () => {
    const P = T - 1500, fuse = P + 1800;
    const { x } = differential((l) => { l.ev(W(0)); snaps(l, 2, P - 2); l.ev(BOMBW(3, { detonateTick: fuse })); snaps(l, P, T); },
      W(T, { objective: wire(BOMBW(3, { detonateTick: fuse })) }));
    expect(x.posts).toEqual([]);
    expect(x.bomb.state()?.state).toBe(3);
  });

  it('pickups and drops in the load: no MUS_BOMB_PU, no TACTICAL line, no .FOOTBOMB for either; the satchel on the carrier', () => {
    differential((l) => {
      l.ev(W(0)); l.ev(BOMBW(1, { planter: null, plantingTeam: null })); snaps(l, 2, 100);
      l.ev(BOMBW(2, { carrier: 3, planter: null, plantingTeam: null })); l.ev(BOMBW(1, { planter: null, plantingTeam: null })); l.ev(BOMBW(2, { carrier: 3, planter: null, plantingTeam: null })); snaps(l, 102, T);
    }, W(T, { objective: wire(BOMBW(2, { carrier: 3, planter: null, plantingTeam: null })) }));
  });

  it('a SEAL elimination 5 s before: no line or music for either; a later barrier silent for both (the round decided)', () => {
    differential((l) => { l.ev(W(0)); snaps(l, 2, T - 302); l.ev({ type: 'eliminated', winner: 'seal' } as ServerEvent); snaps(l, T - 300, T); },
      W(T, { phase: 'decided', decided: { winner: 'seal', reason: 'elimination' } }), { after: (s) => { s.snap(T + 60, breached(1)); } });
  });

  it('a round begun 30 s before the adoption: no intro for either (a page welcomed mid-round hears none)', () => {
    differential((l) => { l.ev(W(0, { phase: 'loading', startTick: undefined })); l.ev(START(1, T - 1800)); snaps(l, T - 1800, T); },
      W(T, { startTick: T - 1800 }), { seconds: 10 });
  });

  it('two rounds during the load (round 1 decided by a defuse): nothing of either round; round 2\'s later barrier plays for both', () => {
    differential((l) => {
      l.ev(W(0)); snaps(l, 2, 40); l.ev(BOMBW(3, { detonateTick: 1800 })); snaps(l, 42, 998);
      l.ev(BOMBW(4, { detonateTick: 1800, defuser: 2 })); snaps(l, 1000, 2400);
      l.ev(START(2, 2400)); l.ev(BOMBW(1, { planter: null, plantingTeam: null })); snaps(l, 2402, T, [], 2);
    }, W(T, { round: 2, epoch: 2, startTick: 2400, env: { revision: 1, epoch: 2, states: [] }, objective: wire(BOMBW(1, { planter: null, plantingTeam: null })) }),
    { after: (s) => { s.snap(T + 60, breached(1), 2); } });
  });

  it('a SEAL detonation 10 s before: no blast and no result line for either; the bomb gone, mp_bomb 5', () => {
    const B = T - 600;
    differential((l) => { l.ev(W(0)); snaps(l, 2, 40); l.ev(BOMBW(3, { detonateTick: B })); snaps(l, 42, B - 2); l.ev(BOMBW(5, { detonateTick: B })); snaps(l, B, T); },
      W(T, { phase: 'decided', decided: { winner: 'seal', reason: 'bomb' }, objective: wire(BOMBW(5, { detonateTick: B })) }));
  });

  for (const [label, by] of [['finished (22 s before)', T - 1320], ['mid-way (10 s before: a direct welcome gives the barrier as the room has it, nothing of the strike)', T - 600]] as const) {
    it(`a radio strike ${label}: no presentation run for either; the switch's use folded`, () => {
      const { x, y } = differential((l) => { l.ev(W(0)); snaps(l, 2, by - 2); l.ev({ type: 'action', action: STRIKE, by: 4 } as unknown as ServerEvent); snaps(l, by, T); }, W(T), { welcomeLacksUsed: [STRIKE] });
      // WELCOME-USED-SWITCHES, THE ONE PINNED DIFFERENCE: the adopted page folds the room's `used`; the welcome carries none.
      expect(x.ran.filter((r) => r.startsWith('used ')), 'WELCOME-USED-SWITCHES').toEqual([`used ${STRIKE}`]);
      expect(y.ran.filter((r) => r.startsWith('used ')), 'WELCOME-USED-SWITCHES').toEqual([]);
    });
  }

  it('a switch used in the load: no presentation run for either', () => {
    differential((l) => { l.ev(W(0)); snaps(l, 2, 400); l.ev({ type: 'action', action: SWITCH, by: 4 } as unknown as ServerEvent); snaps(l, 402, T); }, W(T), { welcomeLacksUsed: [SWITCH] });
  });

  it('kills, shots and a grenade thrown just before the adoption: no kill line, death voice, shot or impact for either; the corpse laid at its age (83.4 s, a settled corpse) and the grenade flying, then gone, for both', () => {
    const throwAt = T - 6;
    differential((l) => {
      l.ev(W(0)); snaps(l, 2, 990); l.snap(998);
      l.ev({ type: 'kill', victim: 3, killer: 4, how: 'shot', clip: 'death_front', cause: 1 } as unknown as ServerEvent);
      l.ev({ type: 'shot', id: 4, from: [0, 0, 0], to: [1, 0, 0], weapon: 1 } as unknown as ServerEvent);
      snaps(l, 1002, throwAt - 60); l.snap(throwAt - 2);
      l.ev({ type: 'grenade', kind: 'M67', from: [0, 60, 0], velocity: [60, 20, 0], id: 4, pid: 77, age: 0 } as unknown as ServerEvent);
      l.snap(throwAt); l.snap(T);
    }, W(T, { join: { v: JOIN_STATE_VERSION, projectiles: [roomPhase('M67', [0, 60, 0], [60, 20, 0], 77, T - (throwAt - 2))!], corpses: [{ id: 3, clip: 'death_front', cause: 1, age: T - 998 }], ghosts: [] } }));
  });

  // ---- the coordinator's word on R2749's limit of the fold: a kept TIMED thing aged to the adoption by its receipt stamp ----

  for (const [label, ageS, live] of [['a frag thrown 10 s before (its life over: nothing on either)', 10, false], ['a frag thrown 1 s before (its fuse running: flying on both, then gone)', 1, true]] as const) {
    it(label, () => {
      const at = T - Math.round(ageS * 60);
      const { x } = differential((l) => {
        l.ev(W(0)); snaps(l, 2, at - 60); l.snap(at - 2);
        l.ev({ type: 'grenade', kind: 'M67', from: [0, 60, 0], velocity: [60, 20, 0], id: 4, pid: 80, age: 0 } as unknown as ServerEvent);
        snaps(l, at, T);
      }, W(T, live ? { join: { v: JOIN_STATE_VERSION, projectiles: [roomPhase('M67', [0, 60, 0], [60, 20, 0], 80, T - (at - 2))!], corpses: [], ghosts: [] } } : {}), { seconds: 4 });
      // Not vacuous (F5): the adopted side's throw reached the core, stamped, and was stepped there to its true age.
      expect(x.grenades).toEqual(['grenade 4']);
      expect(roomPhase('M67', [0, 60, 0], [60, 20, 0], 80, T - (at - 2)) !== null).toBe(live);
    });
  }

  it('a smoke thrown 12 s before: its cloud on both (laid by the welcome\'s own call), pouring to the same end', () => {
    const at = T - 720;
    const { x, y } = differential((l) => {
      l.ev(W(0)); snaps(l, 2, at - 60); l.snap(at - 2);
      l.ev({ type: 'grenade', kind: 'AN-M8', from: [0, 60, 0], velocity: [60, 20, 0], id: 4, pid: 81, age: 0 } as unknown as ServerEvent);
      snaps(l, at, T);
    }, W(T, { join: { v: JOIN_STATE_VERSION, projectiles: [roomPhase('AN-M8', [0, 60, 0], [60, 20, 0], 81, T - (at - 2))!], corpses: [], ghosts: [] } }), { seconds: 2 });
    expect(x.throws.stats().smokes).toHaveLength(1);
    expect(Math.abs(x.throws.stats().smokes[0]!.until - y.throws.stats().smokes[0]!.until)).toBeLessThan(0.1);
  });

  // The dance's one-shot length is DANCE_S (0.978 s for 90 keys at playback 1): mid-way is 0.5 s at the event and 20 ticks since.
  for (const [label, elapsedAtEvent, heardAgo, playing] of [['mid-way', 0.5, 20, true], ['over (the body stands)', 0.5, 6000, false]] as const) {
    it(`a victory dance kept from the load, ${label}: where the welcome has it`, () => {
      const H = T - heardAgo;
      differential((l) => {
        l.ev(W(0)); snaps(l, 2, H - 60); l.snap(H);
        l.ev({ type: 'victory', id: 3, serial: 1, clip: DANCE, elapsed: elapsedAtEvent } as unknown as ServerEvent);
        snaps(l, H + 2, T);
      }, W(T), { joiner: playing ? [{ type: 'victory', id: 3, serial: 1, clip: DANCE, elapsed: elapsedAtEvent + heardAgo / 60 } as unknown as ServerEvent] : [] });
      expect(elapsedAtEvent + heardAgo / 60 < DANCE_S).toBe(playing);
    });
  }

  it('a kept timed event a keeper COPIED (no receipt stamp): dropped, as before the adoption (R2737)', () => {
    differential((l) => {
      l.ev(W(0)); snaps(l, 2, T - 120);
      l.raw({ type: 'victory', id: 3, serial: 1, clip: DANCE, elapsed: 0.2 } as unknown as ServerEvent);
      l.raw({ type: 'grenade', kind: 'M67', from: [0, 60, 0], velocity: [60, 20, 0], id: 4, pid: 82, age: 0 } as unknown as ServerEvent);
      snaps(l, T - 60, T);
    }, W(T));
  });

  it('a claymore placed in the load lies at rest on both; one placed and set off in the load is gone on both, silently', () => {
    differential((l) => {
      l.ev(W(0)); snaps(l, 2, 400);
      l.ev({ type: 'grenade', kind: 'Claymore', from: [10, 50.1, 0], velocity: [1, 0, 0], id: 4, pid: 90 } as unknown as ServerEvent);
      l.ev({ type: 'grenade', kind: 'Claymore', from: [20, 50.1, 0], velocity: [1, 0, 0], id: 4, pid: 91 } as unknown as ServerEvent);
      snaps(l, 402, 1000); l.ev({ type: 'detonate', pid: 91 } as unknown as ServerEvent); snaps(l, 1002, T);
    }, W(T, { join: { v: JOIN_STATE_VERSION, projectiles: [{ pid: 90, owner: 4, kind: 'Claymore', pos: [10, 50.1, 0], vel: [1, 0, 0], state: 'rest', age: T - 400, fuse: 9999999, removal: 600, facing: [1, 0, 0] }], corpses: [], ghosts: [] } }));
  });

  // ---- F1 (the review of 150cf52954): a turret taken or left during the load -- the welcome lays the turrets late (no sound, the hold) ----

  it('F1: a turret taken and left during the load: no .GRAB_TURRET or .RELEASE_TURRET, no take or reversed clip for either; free on both', () => {
    differential((l) => {
      l.ev(W(0)); snaps(l, 2, 400); l.ev({ type: 'turret', id: 0, occupant: 3, ammo: 750 } as unknown as ServerEvent);
      snaps(l, 402, 1200); l.ev({ type: 'turret', id: 0, occupant: null, ammo: 750 } as unknown as ServerEvent); snaps(l, 1202, T);
    }, W(T), { seconds: 3 });
  });

  it("protocol 24: an aircraft's journal kept from the load, replayed before the page has a world, is laid by nobody once it stands (JOIN_SILENT_READING); a live one is", () => {
    const strike = (id: number): ServerEvent => ({ type: 'action', action: STRIKE, by: 4, presentation: { valves: [], actions: [{ id, action: STRIKE, age: 0, valves: [] }] } });
    const x = side({ door: 'adopted', worldless: true, kept: (l) => { l.ev(W(T - 600)); l.ev(START()); l.snap(T - 540); l.ev(strike(1)); l.snap(T); } });
    x.stands.on = true;
    x.run(1);
    expect(x.ran.filter((r) => r.startsWith('journal'))).toEqual([]);
    x.stands.on = false;
    x.server(strike(2));
    x.stands.on = true;
    x.run(1);
    expect(x.ran.filter((r) => r.startsWith('journal'))).toEqual(['journal 2']);
  });
  it('F1: a turret taken during the load and held at the adoption: no .GRAB_TURRET, no take clip from the adoption -- the hold on both', () => {
    const { x } = differential((l) => {
      l.ev(W(0)); snaps(l, 2, 400); l.ev({ type: 'turret', id: 0, occupant: 3, ammo: 750 } as unknown as ServerEvent); snaps(l, 402, T);
    }, W(T, { turrets: [{ id: 0, occupant: 3, ammo: 750 }] }), { seconds: 3 });
    expect(x.turrets.occupant(0)).toBe(3);
    expect(x.poses.length).toBeGreaterThan(0);
    expect(x.poses.every((p) => p.includes(' 3 seal_turret_poses '))).toBe(true);
  });

  // ---- F4 (the review of 150cf52954): a kept throw placed by the room's own kept reports, not by the page's uncorrected stepping ----

  it('F4: a kept smoke and the room\'s kept burst report elsewhere: the cloud and canister at the room\'s burst point on both, at its age', () => {
    const at = T - 720, heard = at - 2;
    const { x, y } = differential((l) => {
      l.ev(W(0)); snaps(l, 2, at - 60); l.snap(heard);
      l.ev({ type: 'grenade', kind: 'AN-M8', from: [0, 60, 0], velocity: [60, 20, 0], id: 4, pid: 81, age: 0 } as unknown as ServerEvent);
      snaps(l, at, at + 178);
      l.ev({ type: 'projectile', pid: 81, frame: 90, pos: [300, 50, 0], velocity: [0, 0, 0], state: 'detonated' } as unknown as ServerEvent);
      snaps(l, at + 180, T);
    }, W(T, { join: { v: JOIN_STATE_VERSION, projectiles: [{ pid: 81, owner: 4, kind: 'AN-M8', pos: [300, 50, 0], vel: [0, 0, 0], state: 'detonated', age: T - heard, fuse: 180 - (T - heard), removal: 2400 - (T - heard), bounces: 0 }], corpses: [], ghosts: [] } }), { seconds: 2 });
    expect(x.throws.stats().smokes.map((m) => m.pos.map((v) => Math.round(v)))).toEqual([[300, 50, 0]]);
    expect(Math.abs(x.throws.stats().smokes[0]!.until - y.throws.stats().smokes[0]!.until)).toBeLessThan(0.1);
  });

  it('F4: a kept frag at rest where the room\'s kept report put it (not where the page\'s stepping would): at rest there on both, bursting together', () => {
    const at = T - 60, heard = at - 2, age = T - heard;
    const fuseLeft = 180 - age, removalLeft = 186 - age;
    const { x } = differential((l) => {
      l.ev(W(0)); snaps(l, 2, at - 60); l.snap(heard);
      l.ev({ type: 'grenade', kind: 'M67', from: [0, 60, 0], velocity: [60, 20, 0], id: 4, pid: 83, age: 0 } as unknown as ServerEvent);
      snaps(l, at, at + 38);
      l.ev({ type: 'projectile', pid: 83, frame: 20, pos: [-200, 50.5, 30], velocity: [0, 0, 0] } as unknown as ServerEvent);
      snaps(l, at + 40, T);
    }, W(T, { join: { v: JOIN_STATE_VERSION, projectiles: [{ pid: 83, owner: 4, kind: 'M67', pos: [-200, 50.5, 30], vel: [0, 0, 0], state: 'rest', age, fuse: fuseLeft, removal: removalLeft, bounces: 0 }], corpses: [], ghosts: [] } }), { seconds: 4 });
    expect(x.presented.filter((p) => p.endsWith('throw explode'))).toHaveLength(1);
  });

  it('F4: a kept smoke whose burst is long past its removal (the room\'s burst report kept): gone on both, silently', () => {
    const at = T - 3000;
    differential((l) => {
      l.ev(W(0)); snaps(l, 2, at - 60); l.snap(at - 2);
      l.ev({ type: 'grenade', kind: 'AN-M8', from: [0, 60, 0], velocity: [60, 20, 0], id: 4, pid: 84, age: 0 } as unknown as ServerEvent);
      snaps(l, at, at + 178);
      l.ev({ type: 'projectile', pid: 84, frame: 90, pos: [300, 50, 0], velocity: [0, 0, 0], state: 'detonated' } as unknown as ServerEvent);
      snaps(l, at + 180, T);
    }, W(T), { seconds: 1 });
  });

  // ---- L1 (the review of 150cf52954): nothing a kept event arms for after the replay -- a held line, a screen's clock ----

  it('L1: a seated human\'s leave kept from the load posts no "left" line after the adoption, as the welcome posts none', () => {
    differential((l) => {
      l.ev(W(0, { players: [{ id: 5, name: 'Bravo', team: 'seal' }] })); snaps(l, 2, 400);
      l.ev({ type: 'left', id: 5 } as unknown as ServerEvent); snaps(l, 402, T);
    }, W(T), { seconds: 2, frameDt: 0.25 });                    // M3: each frame told 0.25 s, so the 0.5 s hold is passed
  });

  it('L1: a seat that joined during the load and loads after the adoption posts no join line on either (the welcome listed it)', () => {
    const row = (awaitingLoad: boolean) => ({ id: 6, name: 'Charlie', team: 'seal', kills: 0, deaths: 0, ...(awaitingLoad ? { awaitingLoad: true } : {}) });
    const SCORE = (awaitingLoad: boolean) => ({ type: 'score', rows: [row(awaitingLoad)], timeLeft: null, spectators: [], wins: { seal: 0, terrorist: 0 } }) as unknown as ServerEvent;
    differential((l) => {
      l.ev(W(0, { startTick: 0 })); l.ev(START(1, 0)); snaps(l, 2, 400);
      l.ev({ type: 'joined', id: 6, name: 'Charlie', team: 'seal', awaitingLoad: true } as unknown as ServerEvent); l.ev(SCORE(true)); snaps(l, 402, T);
    }, W(T, { players: [{ id: 6, name: 'Charlie', team: 'seal' }] }), { joiner: [SCORE(true)], after: (s) => { s.server(SCORE(false)); }, seconds: 2 });
  });

  it('L1: a round over kept from the load opens its screens by the room\'s clock, as the welcome\'s standing result does', () => {
    const restore = frozenClock();
    try {
      const screens = [{ screen: 'roundComplete' as const, seconds: 12 }];
      const over = { type: 'roundOver', round: 1, winner: 'seal', wins: { seal: 1, terrorist: 0 }, matchOver: false, screens };
      const { x, y } = differential((l) => {
        l.ev(W(0)); snaps(l, 2, T - 302); l.ev({ type: 'eliminated', winner: 'seal' } as ServerEvent);
        l.ev(over as unknown as ServerEvent); snaps(l, T - 300, T);
      }, W(T, { phase: 'over', join: { v: JOIN_STATE_VERSION, projectiles: [], corpses: [], ghosts: [], result: { round: 1, winner: 'seal', wins: { seal: 1, terrorist: 0 }, matchOver: false, screens, at: T - 300 } } }), { seconds: 10 });
      expect(x.roundScreens.length).toBeGreaterThan(0);
      expect(x.roundScreens).toEqual(y.roundScreens);
    } finally { restore(); }
  });

  it('L3: a kept death of the page\'s own (resumed) seat: its death pose at its age -- the clip played out at the adoption, not starting there', () => {
    const x = side({ door: 'adopted', kept: (l) => {
      l.ev(W(0, { resumed: true })); snaps(l, 2, T - 602);
      l.ev({ type: 'kill', victim: 1, killer: 4, how: 'shot', clip: 'death_front', cause: 1 } as unknown as ServerEvent);
      snaps(l, T - 600, T);
    } });
    const pose = x.deathPose() as { clip: string; frame: number } | null;
    expect(pose?.clip).toBe('death_front');
    expect(pose?.frame).toBe(29);                                            // 10 s past a 0.934 s clip: its last key
  });

  // ---- F3 (a) (the review of 150cf52954): the lobby's kept welcome laid at the adoption's ages, not at its own ----

  it('F3 (a): the kept welcome\'s burst smoke, its removal run out before the adoption: gone on both', () => {
    differential((l) => {
      l.ev(W(0, { join: { v: JOIN_STATE_VERSION, projectiles: [{ pid: 85, owner: 4, kind: 'AN-M8', pos: [100, 50, 0], vel: [0, 0, 0], state: 'detonated', age: 600, fuse: -420, removal: 1800, bounces: 0 }], corpses: [], ghosts: [] } }));
      snaps(l, 2, T);
    }, W(T), { seconds: 2 });
  });

  it('F3 (a): the kept welcome\'s burst smoke still pouring at the adoption: on both at its point, ending together', () => {
    const at = 5000, d = T - at;
    const smoke = (age: number) => ({ pid: 85, owner: 4, kind: 'AN-M8', pos: [100, 50, 0], vel: [0, 0, 0], state: 'detonated', age, fuse: 180 - age, removal: 2400 - age, bounces: 0 });
    const { x, y } = differential((l) => {
      l.ev(W(at, { join: { v: JOIN_STATE_VERSION, projectiles: [smoke(600)], corpses: [], ghosts: [] } })); snaps(l, at + 2, T);
    }, W(T, { join: { v: JOIN_STATE_VERSION, projectiles: [smoke(600 + d)], corpses: [], ghosts: [] } }), { seconds: 2 });
    // M3: `until` alone is the same at any age (since + removal left); the cloud's AGE and its TIME LEFT tell them apart.
    const [xs, ys] = [x.throws.stats().smokes[0]!, y.throws.stats().smokes[0]!];
    expect(Math.abs(xs.until - ys.until)).toBeLessThan(0.1);
    expect(Math.abs(xs.age - ys.age)).toBeLessThan(0.1);
    expect(Math.abs((xs.until - xs.age) - (ys.until - ys.age))).toBeLessThan(0.1);
  });

  it('F3 (a): a frag in flight at the kept welcome is a kept throw from its phase there: stepped silently to the adoption, bursting with the room\'s', () => {
    const at = T - 100;
    differential((l) => {
      l.ev(W(at, { join: { v: JOIN_STATE_VERSION, projectiles: [roomPhase('M67', [0, 60, 0], [60, 20, 0], 86, 30)!], corpses: [], ghosts: [] } })); snaps(l, at + 2, T);
    }, W(T, { join: { v: JOIN_STATE_VERSION, projectiles: [roomPhase('M67', [0, 60, 0], [60, 20, 0], 86, 130)!], corpses: [], ghosts: [] } }), { seconds: 4 });
  });

  it('F3 (a): the kept welcome\'s corpse and dead hostage laid at their age at the adoption', () => {
    const at = 5000, d = T - at;
    const hostage = (age: number) => ({ id: 9, alive: false, age, deathClip: 'death_front', character: 0, opacity: 1, ai: 0, unit: 17, leader: null, rescuer: null });
    const { x } = differential((l) => {
      l.ev(W(at, { join: { v: JOIN_STATE_VERSION, projectiles: [], corpses: [{ id: 3, clip: 'death_front', cause: 1, age: 600 }], ghosts: [] }, hostages: [hostage(600)] })); snaps(l, at + 2, T);
    }, W(T, { join: { v: JOIN_STATE_VERSION, projectiles: [], corpses: [{ id: 3, clip: 'death_front', cause: 1, age: 600 + d }], ghosts: [] }, hostages: [hostage(600 + d)] }));
    expect(x.bodies).toContain(`corpse 3 death_front ${((600 + d) / 60).toFixed(1)}`);
  });

  // ---- F3 (b) (the review of 150cf52954): the fold runs from the lobby's welcome through the player's stay in the game's lobby ----

  it('F3 (b): a stay of 5,000 kept-kind events in a busy game\'s lobby (throws in the air throughout, kills, turrets, a plant), through the real host and LobbyMatch: the fold is the room\'s state; nothing dropped', async () => {
    const burstAt = (k: number): [number, number, number] => [k * 10 - 700, 50, (k % 7) * 20];
    const thrownAt = Array.from({ length: 145 }, (_, k) => 100 + 37 * k);
    const timeline: [number, number, ServerEvent][] = [];
    const at = (tick: number, e: unknown): void => { timeline.push([tick, timeline.length, e as ServerEvent]); };
    thrownAt.forEach((t0, k) => {
      const pid = 1000 + k;
      at(t0, { type: 'grenade', kind: k % 2 === 0 ? 'AN-M8' : 'M67', from: [0, 60, 0], velocity: [60, 20, 0], id: 4, pid, age: 0 });
      // The owner's updates as the room sends them (`room.ts` `ownerUpdates`: at most each 4 ticks in flight), its rest, its burst.
      for (let f = 2; f <= 64; f += 2) at(t0 + 2 * f, { type: 'projectile', pid, frame: f, pos: [f, 55, k], velocity: [30, -5, 0] });
      at(t0 + 132, { type: 'projectile', pid, frame: 66, velocity: [0, 0, 0] });
      at(t0 + 180, { type: 'projectile', pid, frame: 90, pos: burstAt(k), velocity: [0, 0, 0], state: 'detonated' });
    });
    for (let k = 0; k < 10; k++) at(500 + 500 * k, { type: 'kill', victim: 20 + k, killer: 4, how: 'shot', clip: 'death_front', cause: 1 });
    at(2000, { type: 'turret', id: 0, occupant: 3, ammo: 750 }); at(3000, { type: 'turret', id: 0, occupant: null, ammo: 750 }); at(4000, { type: 'turret', id: 0, occupant: 4, ammo: 750 });
    at(5000, BOMBW(3, { detonateTick: 6800 }));
    timeline.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    expect(timeline.length).toBeGreaterThanOrEqual(5000);
    const handed = await lobbyHanded((l) => {
      l.ev(W(0));
      let i = 0;
      for (let tick = 1; tick <= T; tick++) {
        if (tick % 4 === 0) l.snap(tick);
        while (i < timeline.length && timeline[i]![0] === tick) l.ev(timeline[i++]![2]);
      }
    });
    // The room at T: every smoke whose removal (40 s from its release) has not run out, at its burst point; the corpses at their ages.
    const live = thrownAt.flatMap((t0, k) => (k % 2 === 0 && T - t0 < 2400
      ? [{ pid: 1000 + k, owner: 4, kind: 'AN-M8', pos: burstAt(k), vel: [0, 0, 0], state: 'detonated', age: T - t0, fuse: 180 - (T - t0), removal: 2400 - (T - t0), bounces: 0 }] : []));
    const corpses = Array.from({ length: 10 }, (_, k) => ({ id: 20 + k, clip: 'death_front', cause: 1, age: T - (500 + 500 * k) }));
    expect(live.length).toBeGreaterThan(10);
    const { x } = differential(handed, W(T, {
      objective: wire(BOMBW(3, { detonateTick: 6800 })), turrets: [{ id: 0, occupant: 4, ammo: 750 }],
      join: { v: JOIN_STATE_VERSION, projectiles: live, corpses, ghosts: [] },
    }), { seconds: 2 });
    expect(handed.host.keepStats()).toMatchObject({ dropped: 0 });
    expect(x.bomb.state()?.state).toBe(3);
    expect(x.turrets.occupant(0)).toBe(4);
  }, 120_000);

  // ---- N4 (finding 2 of the second read of 1500ee8b05): the keep's bound when its protected throws ALONE pass it ----

  it('N4 (finding 2): 5,000 frags thrown and burst in a stay -- their launches and burst reports, protected, alone past the bound: the keep bounded, a trim at most once a batch, and the adoption the room\'s (the charge placed early, the frag in flight at the end) -- X against Y', async () => {
    const N = 5000, throwAt = T - 30;
    const timeline: [number, number, ServerEvent][] = [];
    const at = (tick: number, e: unknown): void => { timeline.push([tick, timeline.length, e as ServerEvent]); };
    for (let k = 0; k < N; k++) {                                   // two a tick, each burst 2 s after its release, all long over by T
      const t0 = 410 + Math.floor(k / 2), pid = 1000 + k;
      at(t0, { type: 'grenade', kind: 'M67', from: [0, 60, 0], velocity: [60, 20, 0], id: 4, pid, age: 0 });
      at(t0 + 120, { type: 'projectile', pid, frame: 60, pos: [k % 50, 50, 0], velocity: [0, 0, 0], state: 'detonated' });
    }
    timeline.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    // The playtest instruments' read-out (LOBBY_KEEP_READOUT), written after each trim and at the launch: each write counted.
    const readouts: { kept: number }[] = [];
    const was = Object.getOwnPropertyDescriptor(globalThis, LOBBY_KEEP_READOUT);
    Object.defineProperty(globalThis, LOBBY_KEEP_READOUT, { configurable: true, get: () => readouts.at(-1), set: (v: { kept: number }) => { readouts.push(v); } });
    let handed: Handed;
    try {
      handed = await lobbyHanded((l) => {
        l.ev(W(0)); snaps(l, 2, 400);
        l.ev({ type: 'grenade', kind: 'Claymore', from: [10, 50.1, 0], velocity: [1, 0, 0], id: 4, pid: 90 } as unknown as ServerEvent);   // a charge placed: no report follows
        let i = 0;
        for (let tick = 402; tick <= throwAt - 2; tick++) {
          if (tick % 4 === 0) l.snap(tick);
          while (i < timeline.length && timeline[i]![0] === tick) l.ev(timeline[i++]![2]);
        }
        l.snap(throwAt - 2);
        l.ev({ type: 'grenade', kind: 'M67', from: [0, 60, 0], velocity: [60, 20, 0], id: 4, pid: 77, age: 0 } as unknown as ServerEvent);   // in flight at T
        l.snap(throwAt); l.snap(T);
      });
    } finally {
      if (was) Object.defineProperty(globalThis, LOBBY_KEEP_READOUT, was); else delete (globalThis as Record<string, unknown>)[LOBBY_KEEP_READOUT];
    }
    const heard = 2 * N + 2;
    expect(Math.max(...readouts.map((r) => r.kept))).toBeLessThanOrEqual(LOBBY_HOST_EVENTS_ADAPTATION);   // memory: never past the bound after a trim
    expect(readouts.length).toBeLessThanOrEqual(Math.ceil(heard / LOBBY_HOST_TRIM_BATCH) + 1);          // cost: a full scan at most once a batch (+ the launch's)
    const { x } = differential(handed, W(T, { join: { v: JOIN_STATE_VERSION, projectiles: [
      { pid: 90, owner: 4, kind: 'Claymore', pos: [10, 50.1, 0], vel: [1, 0, 0], state: 'rest', age: T - 400, fuse: 9999999, removal: 600, facing: [1, 0, 0] },
      roomPhase('M67', [0, 60, 0], [60, 20, 0], 77, T - (throwAt - 2))!,
    ], corpses: [], ghosts: [] } }), { seconds: 2 });
    expect(x.throws.stats().live.map((l) => l.pid).sort()).toEqual([77, 90]);
  }, 120_000);

  // ---- The third read of b179262263 (2): the room restarts its projectile ids each round (`room.ts` `clearAir`) ----

  it('the third read of b179262263 (2): round 1\'s pid 0 burst, round 2\'s pid 0 live -- the trim keys a throw by its round as well as its id: the live throw\'s launch and report handed on, not evicted with the finished one', async () => {
    const R2 = 2000, F = 4200, live = T - 31;
    const timeline: [number, number, ServerEvent][] = [];
    const at = (tick: number, e: unknown): void => { timeline.push([tick, timeline.length, e as ServerEvent]); };
    at(410, { type: 'grenade', kind: 'M67', from: [0, 60, 0], velocity: [60, 20, 0], id: 4, pid: 0, age: 0 });                     // round 1's pid 0
    at(530, { type: 'projectile', pid: 0, frame: 120, pos: [0, 50, 0], velocity: [0, 0, 0], state: 'detonated' });                 // its burst
    at(R2, START(2, R2));                                                                                                           // `clearAir`: the ids restart
    // Round 2 (a synthetic flood, to reach the bound): pid 0 live -- its launch and a position report -- and F frags of
    // pids 1..F each burst 2 s after its release, every burst after pid 0's report.
    at(live, { type: 'grenade', kind: 'M67', from: [0, 60, 0], velocity: [60, 20, 0], id: 4, pid: 0, age: 0 });
    at(live + 2, { type: 'projectile', pid: 0, frame: 2, pos: [2, 60, 0] });
    for (let k = 1; k <= F; k++) {
      const t0 = T - 148 + Math.floor(((k - 1) * 27) / F);
      at(t0, { type: 'grenade', kind: 'M67', from: [0, 60, 0], velocity: [60, 20, 0], id: 4, pid: k, age: 0 });
      at(t0 + 120, { type: 'projectile', pid: k, frame: 120, pos: [k % 50, 50, 0], velocity: [0, 0, 0], state: 'detonated' });
    }
    timeline.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const handed = await lobbyHanded((l) => {
      l.ev(W(0)); snaps(l, 2, 400);
      let i = 0;
      for (let tick = 402; tick <= T; tick++) {
        if (tick % 4 === 0) l.snap(tick, [], tick >= R2 ? 2 : 1);
        while (i < timeline.length && timeline[i]![0] === tick) l.ev(timeline[i++]![2]);
      }
      l.snap(T, [], 2);
    });
    const cut = handed.events.findIndex((e) => e.type === 'roundStart');
    expect(cut).toBeGreaterThan(0);
    const pid0 = (e: ServerEvent): boolean => (e.type === 'grenade' || e.type === 'projectile') && (e as { pid?: number }).pid === 0;
    expect(handed.events.slice(cut).filter(pid0).map((e) => e.type)).toEqual(['grenade', 'projectile']);   // round 2's live throw, whole
  }, 120_000);

  // ---- N4 (finding 3 of the second read of 1500ee8b05): the load's bound spent by presentation alone ----

  it('N4 (finding 3): 1,100 shots heard during the load, then a plant and the turret\'s release: the adopted world holds the bomb planted and the turret free -- X against Y', async () => {
    const P = T - 600;
    const handed = await lobbyHanded((l) => {
      l.ev(W(0, { turrets: [{ id: 0, occupant: 3, ammo: 750, gunYaw: 0.5 }] })); snaps(l, 2, P - 600);
    }, (l) => {
      for (let i = 0; i < 1100; i++) l.ev({ type: 'shot', id: 4, from: [0, 0, 0], to: [1, 0, 0], weapon: 1 } as unknown as ServerEvent);
      snaps(l, P - 598, P - 2);
      l.ev(BOMBW(3, { detonateTick: P + 1800 })); l.ev(TW(null, 700, 0.5)); snaps(l, P, T);
    });
    const { x } = differential(handed, W(T, { objective: wire(BOMBW(3, { detonateTick: P + 1800 })), turrets: [{ id: 0, occupant: null, ammo: 700, gunYaw: 0.5 }] }), { seconds: 2 });
    expect(x.bomb.state()?.state).toBe(3);
    expect(turretState(x)).toEqual([{ id: 0, occupant: null, ammo: 700, yaw: 0.5, pitch: 0 }]);
  });

  // ---- M1 (the third read of 5fd582fc6d): the seat's own spawn at its own place among the events the lobby kept ----

  it('M1: a late seat spawned, killed and spawned again during its stay in the game\'s lobby: adopted ALIVE, as the room holds it', async () => {
    const SPAWN = (x: number): ServerEvent => ({ type: 'spawn', id: 1, at: [x, 50, 0], yaw: 0, after: 0, kit: [1, 2, 3, 4, 5], char: 0 }) as unknown as ServerEvent;
    const handed = await lobbyHanded((l) => {
      l.ev(W(0, { rules: 'respawn' })); snaps(l, 2, 50);
      l.ev(SPAWN(0)); snaps(l, 52, 150);
      l.ev({ type: 'kill', victim: 1, killer: 4, how: 'shot', clip: 'death_front', cause: 1 } as unknown as ServerEvent); snaps(l, 152, 300);
      l.ev(SPAWN(10)); snaps(l, 302, T);
    });
    const own = handed.events.filter((e) => (e.type === 'spawn' && e.id === 1) || (e.type === 'kill' && e.victim === 1));
    expect(own.map((e) => e.type)).toEqual(['kill', 'spawn']);          // the room's order: the respawn after the death
    const x = side({ door: 'handed', handed });
    expect((x.page as unknown as { dead: unknown }).dead).toBeNull();   // the room holds the seat alive
  });

  // ---- M4 (the third read of 5fd582fc6d): the room's return to its lobby, and the next match's ordinary launch ----

  it('M4: a player who sat in the game\'s lobby through a whole match, then launched with the next: what survives round 1\'s start, X against Y', async () => {
    const S = 4100;                                               // the next match's round 1 began (its epoch 2)
    const SMOKE = { type: 'grenade', kind: 'AN-M8', from: [0, 60, 0], velocity: [60, 20, 0], id: 5, pid: 71, age: 0 };
    const handed = await lobbyHanded((l) => {
      // Welcomed in match 1's round in play (a corpse and a pouring smoke in its envelope), seat 5 a Terrorist.
      l.ev(W(0, { players: [{ id: 5, name: 'Echo', team: 'terrorist' }], join: { v: JOIN_STATE_VERSION, projectiles: [{ pid: 70, owner: 5, kind: 'AN-M8', pos: [50, 50, 0], vel: [0, 0, 0], state: 'detonated', age: 300, fuse: -120, removal: 2100, bounces: 0 }], corpses: [{ id: 6, clip: 'death_front', cause: 1, age: 120 }], ghosts: [] } }));
      snaps(l, 2, 598); l.ev(BOMBW(3, { detonateTick: 2400 })); snaps(l, 600, 898);
      l.ev({ type: 'turret', id: 0, occupant: 4, ammo: 750 } as unknown as ServerEvent); snaps(l, 900, 1198);
      l.ev({ type: 'kill', victim: 7, killer: 5, how: 'shot', clip: 'death_front', cause: 1 } as unknown as ServerEvent); snaps(l, 1200, 1298);
      l.ev(SMOKE as unknown as ServerEvent); snaps(l, 1300, 1478);
      l.ev({ type: 'projectile', pid: 71, frame: 90, pos: [80, 50, 0], velocity: [0, 0, 0], state: 'detonated' } as unknown as ServerEvent); snaps(l, 1480, 2398);
      l.ev(BOMBW(5, { detonateTick: 2400 }));
      l.ev({ type: 'roundOver', round: 1, winner: 'terrorist', wins: { seal: 0, terrorist: 1 }, matchOver: true, screens: [{ screen: 'gameComplete', seconds: 16 }] } as unknown as ServerEvent);
      snaps(l, 2400, 3498);
        // In the room's order (`returnToLobby`): the turrets released, the bridge told (`onMatchReturn` -> its view), the spawns.
      l.ev({ type: 'turret', id: 0, occupant: null, ammo: 750 } as unknown as ServerEvent);
      l.ev({ type: 'gameLobby', seats: [{ id: 1, name: 'Tester', team: 'seal' }, { id: 5, name: 'Echo', team: 'terrorist' }], launched: false } as unknown as ServerEvent);
      for (const id of [1, 5]) l.ev({ type: 'spawn', id, at: [id * 10, 50, 0], yaw: 0, after: 0, kit: [1, 2, 3, 4, 5], char: 0 } as unknown as ServerEvent);
      snaps(l, 3500, 3998);
      l.ev({ type: 'gameLobby', seats: [{ id: 1, name: 'Tester', team: 'seal' }, { id: 5, name: 'Echo', team: 'terrorist' }], launched: true } as unknown as ServerEvent);
    }, (l) => {
      // The next match's launch (`startRound(true)`): every seat spawned, then round 1's start; its bomb at rest.
      for (const id of [1, 5]) l.ev({ type: 'spawn', id, at: [id * 10, 50, 0], yaw: 0, after: 0, kit: [1, 2, 3, 4, 5], char: 0 } as unknown as ServerEvent);
      l.ev(START(1, S)); l.ev(BOMBW(1, { planter: null, plantingTeam: null })); snaps(l, S, T, [], 2);
    }, { lateJoiner: false });
    differential(handed, W(T, {
      round: 1, epoch: 2, startTick: S, env: { revision: 1, epoch: 2, states: [] }, players: [{ id: 5, name: 'Echo', team: 'terrorist' }],
      objective: wire(BOMBW(1, { planter: null, plantingTeam: null })),
    }), { seconds: 2 });
  });

  // ---- N1 (the fourth read of bbc1a44985): the returned room's welcome, field by field, for a sitter's next launch ----

  {
    const SEATS = [{ id: 1, name: 'Tester', team: 'seal' }, { id: 5, name: 'Echo', team: 'terrorist' }];
    const VIEW = (launched: boolean): ServerEvent => ({ type: 'gameLobby', seats: SEATS, launched } as unknown as ServerEvent);
    const SPAWNS = (l: Lobby): void => { for (const id of [1, 5]) l.ev({ type: 'spawn', id, at: [id * 10, 50, 0], yaw: 0, after: 0, kit: [1, 2, 3, 4, 5], char: 0 } as unknown as ServerEvent); };
    const S = 4100;
    const HOSTAGE = (alive: boolean) => ({ id: 240, name: 'Hostage', character: 'mp_fem1', at: [30, 50, 30], yaw: 0, alive, ai: alive ? 0x17 : 0, leader: null, rescuer: null, opacity: 1, unit: 17, ...(alive ? {} : { deathClip: 'death_front', age: 300 }) });
    /**
     * The room as a sitter's lobby connection hears it (`room.ts` `returnToLobby`, in its order): welcomed during match 1
     * (`welcomeOver`), match 1's events (`during`), its end, the turrets it held released, the bridge's view not launched,
     * every seat at a start slot, the next launch's view; then the load: the seats spawned, round 1's start, its bomb at
     * rest, the hostages told at their starts (`tellAll`).
     */
    const sat = (welcomeOver: Record<string, unknown>, during: (l: Lobby) => void, held: number[] = []) => lobbyHanded((l) => {
      l.ev(W(0, { players: [{ id: 5, name: 'Echo', team: 'terrorist' }], ...welcomeOver })); snaps(l, 2, 598);
      during(l); snaps(l, 600, 2398);
      l.ev({ type: 'roundOver', round: 1, winner: 'terrorist', wins: { seal: 0, terrorist: 1 }, matchOver: true, screens: [{ screen: 'gameComplete', seconds: 16 }] } as unknown as ServerEvent);
      snaps(l, 2400, 3498);
      for (const id of held) l.ev({ type: 'turret', id, occupant: null, ammo: 750 } as unknown as ServerEvent);   // resetTurrets, before the view
      l.ev(VIEW(false)); SPAWNS(l); snaps(l, 3500, 3998); l.ev(VIEW(true));
    }, (l) => {
      SPAWNS(l); l.ev(START(1, S)); l.ev(BOMBW(1, { planter: null, plantingTeam: null }));
      l.ev({ type: 'hostageState', ...HOSTAGE(true), name: undefined, character: undefined, at: undefined, yaw: undefined } as unknown as ServerEvent);
      snaps(l, S, T, [], 2);
    }, { lateJoiner: false });
    /** The next match's round 1 as a direct welcome gives it. */
    const NEXT = (over: Record<string, unknown> = {}): ServerEvent => W(T, {
      round: 1, epoch: 2, startTick: S, env: { revision: 1, epoch: 2, states: [] }, players: [{ id: 5, name: 'Echo', team: 'terrorist' }],
      objective: wire(BOMBW(1, { planter: null, plantingTeam: null })), ...over,
    });

    it('N1 (the reviewer\'s E1): welcomed while seat 4 held turret 0; match 1 ends (the release, then the view): at the next launch the turret free, no pose -- X against Y', async () => {
      const { x } = differential(await sat({ turrets: [{ id: 0, occupant: 4, ammo: 750 }] }, () => {}, [0]), NEXT(), { seconds: 2 });
      expect(x.turrets.occupant(0)).toBeNull();                     // its take offered (no occupant), no body posed on it
      expect(x.poses).toEqual([]);
    });

    it('N1: welcomed while the bomb was planted; the next match\'s bomb at rest -- X against Y', async () => {
      const { x } = differential(await sat({ objective: wire(BOMBW(3, { detonateTick: 1800 })) }, () => {}), NEXT(), { seconds: 2 });
      expect(x.bomb.state()?.state).toBe(1);
    });

    it('N1: welcomed with a barrier down and a switch used; the next match\'s world and switches its own -- X against Y', async () => {
      differential(await sat({ env: { revision: 1, epoch: 1, states: breached(1) } }, (l) => { l.ev({ type: 'action', action: SWITCH, by: 5 } as unknown as ServerEvent); }), NEXT(), { seconds: 2 });
    });

    it('N1: welcomed while a hostage lay dead; the next match\'s hostage alive at its start, no corpse laid -- X against Y', async () => {
      differential(await sat({ hostages: [HOSTAGE(false)] }, () => {}), NEXT({ hostages: [HOSTAGE(true)] }), { seconds: 2 });
    });

    // ---- N4 (finding 1 of the second read of 1500ee8b05): the returned turret, every field (`turretState`) ----

    it('N4 (finding 1): a gun left level after an earlier pitched hold -- the room omits a level pitch -- is level at the next launch on both', async () => {
      const { x } = differential(await sat({}, (l) => {
        l.ev(TW(4, 750, 0.5, 6)); l.ev(TW(null, 750, 0.5, 6));       // seat 4 takes it and leaves it pitched
        l.ev(TW(5, 750, 0.5, 6)); l.ev(TW(null, 750, 0.3));          // seat 5 takes it and leaves it level, turned
      }), NEXT({ turrets: [{ id: 0, occupant: null, ammo: 750, gunYaw: 0.3 }] }), { seconds: 2 });
      expect(turretState(x)).toEqual([{ id: 0, occupant: null, ammo: 750, yaw: 0.3, pitch: 0 }]);
    });

    it('N4 (finding 1): a turret left with rounds spent before match 1 ends is refilled by the room\'s return (no tell: it was free) -- full at the next launch on both', async () => {
      const { x } = differential(await sat({}, (l) => {
        l.ev(TW(4, 750, 0.5)); l.ev(TW(null, 640, 0.5));              // 110 rounds fired, left free mid-match
      }), NEXT({ turrets: [{ id: 0, occupant: null, ammo: 750, gunYaw: 0.5 }] }), { seconds: 2 });
      expect(turretState(x)).toEqual([{ id: 0, occupant: null, ammo: 750, yaw: 0.5, pitch: 0 }]);
    });

    // ---- The third read of b179262263 (3): a player back from a MOUNTED match (the front end's return) ----

    it('the third read of b179262263 (3): the gun turned and pitched during a match this page played, then the same map launched again -- the returned lobby holds what the match heard: the room\'s yaw and pitch on both', async () => {
      let sock: WebSocketLike | null = null;
      const hands: GameLobbyHandOff[] = [];
      const pinned = pinnedMatchSocket('', { protocol: 'https:', host: 'site.test', origin: 'https://site.test' }, false);
      const host = new GameSocketHost({
        pinned, ticket: () => 'tkt', holds: () => {}, matchStart: (h) => { hands.push(h); },
        socket: () => (sock = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike),
      });
      host.attach({ welcomed: () => {}, gameLobby: () => {}, roundStart: () => {}, seatEnded: () => {}, dropped: () => {} });
      host.open(7);
      const s = sock!;
      s.onopen?.({} as Event);
      let revision = 1;
      const ev = (e: ServerEvent): void => { s.onmessage?.({ data: JSON.stringify(e) } as MessageEvent); };
      const snapsOn = (from: number, to: number, epoch = 1): void => {
        for (let k = from; k <= to; k += 60) s.onmessage?.({ data: encodeSnapshot({ tick: k, own: null, bodies: [], env: { revision: ++revision, epoch, states: [] } }) } as unknown as MessageEvent);
      };
      let t = 0;
      const matches: { client: NetClient; events: readonly ServerEvent[] }[] = [];
      const match = new LobbyMatch({
        now: () => t, screen: { show: () => {}, hide: () => {} }, load: () => Promise.resolve(),
        start: (m: { client: NetClient; events: readonly ServerEvent[] }) => { matches.push({ client: m.client, events: m.events }); return { release: () => m.client, close: () => {} }; },
        back: (r: LobbyMatchReturn) => { if (r.client) host.adopt(r.client, r.heard); },   // as the front end's return
        holds: () => {},
      } as never);
      const loaded = async (n: number): Promise<void> => {
        await Promise.resolve(); await Promise.resolve();
        for (let i = 0; i < 40 && matches.length < n; i++) { t += 100; match.frame(); }
        if (matches.length < n) throw new Error('LobbyMatch handed nothing');
      };
      // Welcomed in the game's lobby, the gun left turned by an earlier game; the launch.
      ev(W(0, { phase: 'waiting', players: [{ id: 5, name: 'Echo', team: 'terrorist' }], turrets: [{ id: 0, occupant: null, ammo: 750, gunYaw: 0.5 }] }));
      ev(VIEW(false)); snapsOn(2, 298); ev(VIEW(true));
      host.handOff({ mediusWorldId: 7, gameName: 'g$~Alpha', mission: 'mp61', lateJoiner: false });
      match.start(hands[0]!);
      SPAWNS({ ev } as Lobby); ev(START(1, 300)); snapsOn(300, 598);
      await loaded(1);
      // Match 1, MOUNTED on this page: seat 4 takes the gun, turns and pitches it, leaves it; the game ends; the room's return.
      ev(TW(4, 750, 1, 0.3)); snapsOn(600, 898);
      ev(TW(null, 700, 1, 0.3)); snapsOn(900, 2398);
      ev({ type: 'roundOver', round: 1, winner: 'terrorist', wins: { seal: 0, terrorist: 1 }, matchOver: true, screens: [{ screen: 'gameComplete', seconds: 16 }] } as unknown as ServerEvent);
      snapsOn(2400, 3498);
      ev(VIEW(false));                                              // the match's end: the lobby takes the client back
      SPAWNS({ ev } as Lobby); snapsOn(3500, 3998); ev(VIEW(true));
      // The same map launched again: round 1's start (the room's gun where match 1 left it: `resetTurrets` keeps the pose).
      host.handOff({ mediusWorldId: 7, gameName: 'g$~Alpha', mission: 'mp61', lateJoiner: false });
      match.start(hands[1]!);
      SPAWNS({ ev } as Lobby); ev(START(1, S)); ev(BOMBW(1, { planter: null, plantingTeam: null })); snapsOn(S, T, 2);
      await loaded(2);
      const { x } = differential({ ...matches[1]!, socket: s, host }, NEXT({ turrets: [{ id: 0, occupant: null, ammo: 750, gunYaw: 1, gunPitch: 0.3 }] }), { seconds: 2 });
      expect(turretState(x)).toEqual([{ id: 0, occupant: null, ammo: 750, yaw: 1, pitch: 0.3 }]);
      // The front end's return (`frontEnd.ts` `back`), which `back` above stands in for: the client AND what the match heard.
      expect(readFileSync(new URL('../src/frontEnd.ts', import.meta.url), 'utf8')).toContain('this.gameLobby.socket?.adopt(r.client, r.heard, r.joined)');
    });
  }

  it('N4 (finding 1): a turret left with rounds spent in round 1 of the stay is refilled by round 2\'s start (`resetTurrets`, no tell) -- full on both', () => {
    const R2 = T - 1200;
    const { x } = differential((l) => {
      l.ev(W(0)); snaps(l, 2, 598);
      l.ev(TW(4, 750, 0.5)); l.ev(TW(null, 640, 0.5)); snaps(l, 600, R2 - 2);
      l.ev(START(2, R2)); snaps(l, R2, T, [], 2);
    }, W(T, { round: 2, epoch: 2, startTick: R2, env: { revision: 1, epoch: 2, states: [] }, turrets: [{ id: 0, occupant: null, ammo: 750, gunYaw: 0.5 }] }), { seconds: 2 });
    expect(turretState(x)).toEqual([{ id: 0, occupant: null, ammo: 750, yaw: 0.5, pitch: 0 }]);
  });

  it('a spectator, the defuse 2 s before: nothing for either', () => {
    const D = T - 120, fuse = D + 600;
    differential((l) => {
      l.ev(W(0, { role: 'spectator', team: null })); snaps(l, 2, 40); l.ev(BOMBW(3, { detonateTick: fuse })); snaps(l, 42, D - 2);
      l.ev(BOMBW(4, { detonateTick: fuse, defuser: 2 })); l.ev(HELD((fuse - D) / 60)); snaps(l, D, T);
    }, W(T, { role: 'spectator', team: null, phase: 'decided', decided: { winner: 'terrorist', reason: 'bomb' }, objective: wire(BOMBW(4, { detonateTick: fuse, defuser: 2 })) }),
    { joiner: [HELD((fuse - D) / 60)] });
  });

  it('the rejoined defuser (the page\'s own seat defused, dropped and came back): nothing of his defuse for either', () => {
    const D = T - 120, fuse = D + 600;
    differential((l) => {
      l.ev(W(0, { team: 'terrorist' })); snaps(l, 2, 40); l.ev(BOMBW(3, { detonateTick: fuse })); snaps(l, 42, D - 2);
      l.ev(BOMBW(4, { detonateTick: fuse, defuser: 1 })); l.ev(HELD((fuse - D) / 60)); snaps(l, D, T);
    }, W(T, { team: 'terrorist', resumed: true, phase: 'decided', decided: { winner: 'terrorist', reason: 'bomb' }, objective: wire(BOMBW(4, { detonateTick: fuse, defuser: 1 })) }),
    { joiner: [HELD((fuse - D) / 60)] });
  });

  it('a reconnect during the load (two welcomes kept): the same as the last welcome given directly', () => {
    differential((l) => {
      l.ev(W(0)); snaps(l, 2, 400); l.ev({ type: 'eliminated', winner: 'seal' } as ServerEvent); snaps(l, 402, 2400);
      l.ev(W(2400, { round: 2, epoch: 2, resumed: true, startTick: 2400, env: { revision: 0, epoch: 2, states: [] } })); snaps(l, 2402, T, [], 2);
    }, W(T, { round: 2, epoch: 2, resumed: true, startTick: 2400, env: { revision: 0, epoch: 2, states: [] } }), { after: (s) => { s.snap(T + 60, breached(1), 2); } });
  });

  it('a rematch on one page\'s round audio: a second adoption against a second direct welcome -- nothing of match 1, the same in match 2', () => {
    const mk = (door: 'adopted' | 'direct') => {
      const first = door === 'adopted'
        ? side({ door, kept: (l) => { l.ev(W(0)); snaps(l, 2, 400); l.ev({ type: 'eliminated', winner: 'seal' } as ServerEvent); snaps(l, 402, T); } })
        : side({ door, welcome: W(T, { phase: 'decided', decided: { winner: 'seal', reason: 'elimination' } }) });
      first.run(2); first.page.close(); first.calls.length = 0;
      const shared = { host: first.host, calls: first.calls, clock: first.clock };
      const second = door === 'adopted' ? side({ door, kept: (l) => { l.ev(W(0)); snaps(l, 2, T); } }, shared) : side({ door, welcome: W(T) }, shared);
      second.snap(T + 60, breached(1)); second.run(4);
      return seen(second);
    };
    expect(mk('adopted')).toEqual(mk('direct'));
  });
});

/**
 * ROUND1-INTRO: a lobby's launch. The loading screen stands until the room's round 1 starts (`../src/lobbyMatch`
 * `CLIENT_ROUND_WAIT_READING`), so that start is always one of the kept events; the seat was spawned for it, so it is no
 * joiner, and its intro is heard at the round's own moment. Everyone the start passed by, or who came after it, stays silent.
 */
describe('ROUND1-INTRO: the launch\'s own round start, kept by the loading screen it releases', () => {
  const INTRO = 'MUS_MP_SEAL_INTRO_1';                            // CUES, the SEAL's: 5 s after the start
  const SPAWN = { type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 0 } as unknown as ServerEvent;
  const waiting = (l: Lobby): void => { l.ev(W(0, { phase: 'loading', startTick: undefined })); };
  /** The room's start `ticksAgo` before the adoption: the seat's spawn, then the `roundStart` (`room.ts` `startRound`). */
  const begun = (ticksAgo: number, o: { round?: number; spawned?: boolean; over?: Record<string, unknown>; then?: (l: Lobby) => void } = {}) => (l: Lobby): void => {
    snaps(l, 2, T - ticksAgo - 2);
    if (o.spawned !== false) l.ev(SPAWN);
    l.ev({ ...START(o.round ?? 1, T - ticksAgo), ...o.over } as ServerEvent);
    snaps(l, T - ticksAgo, T, [], o.round ?? 1);
    o.then?.(l);
  };
  const played = async (stay: (l: Lobby) => void, load: (l: Lobby) => void, lateJoiner = false) => {
    const s = side({ door: 'handed', handed: await lobbyHanded(stay, load, { lateJoiner }) });
    expect(s.kept.some((e) => e.type === 'roundStart')).toBe(true);
    s.run(8);
    return s.calls.filter((c) => c.includes('MUS_'));
  };

  it('through the real lobby: the intro at the round\'s own 5 s, 4.5 s after a page made 0.5 s into the round', async () => {
    expect(await played(waiting, begun(30))).toEqual([`4.50 music ${INTRO}`]);
  });
  it('a page made 6 s into the round: its moment has passed, not played late', async () => {
    expect(await played(waiting, begun(360))).toEqual([]);
  });
  it('a seat the start passed by (`ghosts`, no spawn): silent', async () => {
    expect(await played(waiting, begun(30, { spawned: false, over: { ghosts: [1] } }))).toEqual([]);
  });
  it('a seat not spawned by the start (it came after it): silent', async () => {
    expect(await played(waiting, begun(30, { spawned: false }), true)).toEqual([]);
  });
  it('a seat spawned only after the start (seated into the running round): silent', async () => {
    expect(await played(waiting, begun(30, { spawned: false, then: (l) => { l.ev(SPAWN); } }), true)).toEqual([]);
  });
  it('a spectator inside the wait: silent', async () => {
    expect(await played((l) => { l.ev(W(0, { phase: 'loading', startTick: undefined, role: 'spectator' })); }, begun(30, { spawned: false }))).toEqual([]);
  });
  it('a later round\'s start, kept: silent (no launch\'s)', async () => {
    expect(await played(waiting, begun(30, { round: 2 }), true)).toEqual([]);
  });
  it('a reconnect after the start (a second welcome kept): silent', async () => {
    expect(await played(waiting, begun(30, { then: (l) => { l.ev(W(T, { resumed: true, startTick: T - 30 })); } }))).toEqual([]);
  });
  it('a reconnect of the page itself inside the wait: the queued intro goes with the dropped connection', async () => {
    const handed = await lobbyHanded(waiting, begun(30), { lateJoiner: false }), s = side({ door: 'handed', handed });
    s.run(1);
    s.host.reset();                                               // `NetPage.retry`: the drop's own reset
    s.run(8);
    expect(s.calls.filter((c) => c.includes('MUS_'))).toEqual([]);
  });
  it('the round decided before the page was made: the result is the round\'s end, no intro after it', async () => {
    expect(await played(waiting, begun(30, { then: (l) => { l.ev({ type: 'eliminated', winner: 'seal' } as ServerEvent); } }))).toEqual([]);
  });
});
