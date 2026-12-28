// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { AN_M8, buildGrid, CLAYMORE, GAME_FRAME_DT, HELD_RIFLE, HELD_SIDEARM, M67, type Grid, type GridParams, type ThrowableRecord, type WorldPoly } from '@s2u/scene';
import { pinnedMatchSocket } from '../src/connectHost';
import { GrenadeThrower } from '../src/grenade';
import { C4_SERVER_DETONATE_GRACE_S_ADAPTATION } from '../src/grenadeCore';
import { NetClient, type WebSocketLike } from '../src/net/client';
import { encodeSnapshot } from '../src/net/codec';
import { replayKeptEvents } from '../src/net/keptEvents';
import { JOIN_STATE_VERSION, type ServerEvent } from '../src/net/protocol';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { RemotePlayers } from '../src/remotePlayers';
import type { PlaySnapshot, WalkMode } from '../src/walk';

/**
 * Line 10535's (2), AN EXPIRED C4 CAN REPLAY A BLAST (SIMULATION track, GUARDED: what a late page draws and hears for a
 * charge; `JOINER_KEPT_PRESENTATION_READING`). A C4 placed while the page loaded (a kept `grenade` event) whose room
 * `detonate` the lobby's connection did not keep, adopted after its `Timer1` and the page's own wait for the room's word
 * past it (`C4_SERVER_DETONATE_GRACE_S_ADAPTATION`): a page that was there set it off by that fallback before the
 * adoption, and a page welcomed directly is laid nothing of it (the room removed it: `joinWire` omits a removed charge).
 * Was: the kept path laid it at rest, `holdOnlineC4` began its wait again at the first live step, and its blast was
 * PRESENTED a second after the adoption. Held through the production path: the lobby's real `NetClient` hears the room
 * over a fake socket, the real `NetPage` adopts it (`replayAdopted`, the front end's mount's door) and hands each throw to
 * a real `GrenadeThrower` as `../src/matchThrow` does (`remoteGrenade` -> `launchRemote`); and at the shared door itself,
 * `GrenadeCore.launchRemote` inside a kept replay, which the Xbox Lite page's kept throws also reach. The C4 record is the
 * test's stand-in (the shape of `keptThrows.test.ts`'s).
 */

/** The disc's C4 timers (research 94's table: Timer1 6, Timer2 0.1), as the repository's other C4 stand-ins (`grenade.test.ts`). */
const C4: ThrowableRecord = { ...CLAYMORE, name: 'C4', id: 151, fuse: 6, removal: 0.1, explosionDamage: 18, explosionRadius: 50 };
const AT: [number, number, number] = [0, 50, 0], FACING: [number, number, number] = [0, 0, -1];

const floor = (): Grid => {
  const f: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/f', region: 0, ditype: 3, material: 7, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-2000, 50, 2000, 2000, 50, 2000, 2000, 50, -2000, -2000, 50, -2000]),
  };
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 500, cellsX: 8, cellsZ: 8, originX: -2000, originZ: -2000 };
  return buildGrid(params, [], [], [f], [{ modelName: 'worldmodel', path: 'worldmodel/f0', first: 0, count: 1 }]);
};
const snap = (): PlaySnapshot => ({ feet: [2000, 50, 2000], yaw: 0, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand', landing: null, jumps: 0 } as PlaySnapshot);

/** The throws as `../src/matchThrow` serves them online: a real thrower over a floor; every blast it presents is heard. */
function throws() {
  const grid = floor();
  const g = new GrenadeThrower({ grid: () => grid, snapshot: snap, view: () => 'third', actors: () => [], online: () => true });
  g.setRecords([M67, AN_M8, C4]);
  const heard: string[] = [];
  g.on('explode', () => { heard.push('explode'); });
  const run = (seconds: number): void => { for (let t = 0; t < seconds - 1e-9; t += 1 / 60) g.update(1 / 60); };
  return { g, heard, run };
}

const WELCOME: ServerEvent = {
  type: 'welcome', id: 1, version: 9, map: 'MP61', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'Tester',
  players: [], rules: 'classic', round: 1, rounds: 11, ghost: false, epoch: 1, phase: 'play', startTick: 0,
  env: { revision: 1, epoch: 1, states: [] },
} as unknown as ServerEvent;
const PLACED = (pid: number): ServerEvent => ({ type: 'grenade', id: 2, kind: 'C4', from: AT, velocity: FACING, pid }) as unknown as ServerEvent;

type Lobby = { ev(e: ServerEvent): void; snapTo(tick: number): void };

/**
 * The lobby's client hears a welcome, a C4 placed at tick 60 and the room's snapshots to `adoptAt` -- no `detonate` --
 * and the page adopts it in the front end's order (`../src/matchMount` `join`: deferred, `replayAdopted`).
 */
function adoptedAt(adoptAt: number) {
  return adopted((l) => { l.ev(WELCOME); l.snapTo(60); l.ev(PLACED(11)); l.snapTo(adoptAt); });
}

/** The lobby's client hears `lobby` (events, and snapshots every second tick up to a tick), then the page adopts it. */
function adopted(lobby: (l: Lobby) => void) {
  let socket: WebSocketLike | null = null;
  const t = throws();
  const hud = new Proxy({}, { get: () => () => undefined }) as unknown as NetPageDeps['hud'];
  const remote = new Proxy({}, { get: (_t, k) => (k === 'bodies' ? () => [] : k === 'feet' ? () => null : k === 'playerType' ? () => 0 : k === 'teamOf' ? () => null : () => undefined) }) as unknown as RemotePlayers;
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined, setTrigger: () => undefined,
    setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk', setFlinchPose: () => undefined, feet: () => [0, 0, 0],
  } as unknown as WalkMode;
  const newSocket = (): WebSocketLike => (socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike);
  const client = new NetClient({ url: 'ws://test/ws', map: 'MP61', name: 'Tester', socket: newSocket } as never, walk as never);
  socket!.onopen?.({} as Event);
  const lobbySocket = socket as WebSocketLike | null;
  const kept: ServerEvent[] = [];
  client.on((e) => { kept.push(e); });                          // the lobby keeps what its connection HEARD, by reference
  let revision = 1;
  const snapAt = (tick: number): void => { lobbySocket!.onmessage?.({ data: encodeSnapshot({ tick, own: null, bodies: [], env: { revision: ++revision, epoch: 1, states: [] } }) } as unknown as MessageEvent); };
  const ev = (e: ServerEvent): void => { lobbySocket!.onmessage?.({ data: JSON.stringify(e) } as MessageEvent); };
  let snapped = -2;
  snapAt(snapped = 0);
  lobby({ ev, snapTo: (tick) => { for (let k = snapped + 2; k <= tick; k += 2) snapAt(snapped = k); } });
  const deps = {
    walk, remote, hud, clips: () => null, spectate: () => undefined, respawned: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    roundEffects: () => undefined, socket: newSocket,
    // As `../src/matchThrow` serves it: the room's throw to the core, its pid and its kept age with it.
    remoteGrenade: (kind: string, from: [number, number, number], velocity: [number, number, number], owner?: number, pid?: number, phase?: object, age?: number) =>
      t.g.launchRemote(kind, from, velocity, owner, pid === undefined ? undefined : { pid, ...(phase ?? {}) } as never, age),
  } as unknown as NetPageDeps;
  const pinned = pinnedMatchSocket('', { protocol: 'https:', host: 'site.test', origin: 'https://site.test' }, false);
  const page = new NetPage({ ...deps, game: { id: 7, ticket: 'tkt', pinned, holds: () => {}, ended: () => {}, adopt: { client, events: kept, deferred: true } } } as unknown as NetPageDeps, pinned.url, 'MP61', 'Tester', undefined, false, 'classic');
  page.replayAdopted(() => undefined);
  return { ...t, page };
}

describe('line 10535\'s (2): a kept C4 past its fuse and the page\'s wait for the room\'s word is not laid, and no blast is replayed', () => {
  const past = Math.ceil((C4.fuse + C4_SERVER_DETONATE_GRACE_S_ADAPTATION + 0.5) * 60);   // its age at the adoption, ticks

  it('adopted 7.5 s after the plant, its detonate not kept: nothing laid, nothing presented after the adoption (as a direct welcome)', () => {
    const x = adoptedAt(60 + past);
    expect(x.g.stats().live).toEqual([]);
    x.run(3);
    expect(x.heard).toEqual([]);
    expect(x.g.stats().live).toEqual([]);
  });

  it('the control: adopted 4 s after the plant, the charge lies at rest with its fuse left; the room\'s word lost, the page\'s own fallback presents it', () => {
    const x = adoptedAt(60 + 240);
    expect(x.g.stats().live.map((l) => [l.pid, l.state])).toEqual([[11, 'rest']]);
    x.run(4);
    expect(x.heard).toEqual(['explode']);
  });

  it('at the shared door (`GrenadeCore.launchRemote` inside a kept replay, the Xbox Lite page\'s too): a C4 aged past its fuse and the wait is not laid', () => {
    const x = throws();
    replayKeptEvents([{ type: 'grenade' }], () => { x.g.launchRemote('C4', AT, FACING, 2, { pid: 12 }, past); });
    expect(x.g.stats().live).toEqual([]);
    x.run(3);
    expect(x.heard).toEqual([]);
  });

  it('the control at the door: a LIVE C4 event is laid fresh whatever is said of an age (a placed charge takes none live)', () => {
    const x = throws();
    x.g.launchRemote('C4', AT, FACING, 2, { pid: 13 }, past);
    expect(x.g.stats().live.map((l) => [l.pid, l.state])).toEqual([[13, 'rest']]);
  });
});

/**
 * The re-read of f06fa23d72 (F1): THE SAME FAULT THROUGH A KEPT WELCOME. A C4 at rest in the lobby's kept welcome (`join`'s
 * projectiles, the room's fuse at that welcome), its `detonate` not kept, adopted past its fuse and the page's wait: a page
 * that was there set it off, a direct welcome lays nothing. Was: `hydrateLive`'s kept branch stepped it at most
 * `ceil(removal / GAME_FRAME_DT) + 1` frames past the welcome -- with the disc's `Timer2` 0.1 s, four frames, however old
 * the welcome -- so it was laid with nearly its welcome's fuse and blew after the adoption, drawn and heard.
 */
describe('the re-read (F1): a C4 in a KEPT WELCOME is aged as a kept charge -- past its fuse and the wait, nothing laid', () => {
  /** The room's C4 at rest, `fuseS` left and `ageS` old at the welcome (ticks on the wire, `joinWire`). */
  const RESTING = (pid: number, fuseS: number, ageS: number) => ({
    pid, owner: 2, kind: 'C4', pos: AT, vel: [0, 0, 0], state: 'rest', age: ageS * 60, fuse: fuseS * 60, removal: (C4.removal - ageS) * 60,
    bounces: 0, dud: false, facing: FACING,
  });
  const welcomeWith = (projectiles: object[]): ServerEvent => ({ ...WELCOME, tick: 60, join: { v: JOIN_STATE_VERSION, projectiles, corpses: [], ghosts: [] } }) as unknown as ServerEvent;
  const keptWelcome = (projectiles: object[], adoptAt: number) => adopted((l) => { l.snapTo(60); l.ev(welcomeWith(projectiles)); l.snapTo(adoptAt); });

  it('welcomed with 4 s of fuse left, adopted 5.5 s later, its detonate not kept: nothing laid, nothing presented', () => {
    const x = keptWelcome([RESTING(21, 4, 2)], 60 + 330);
    expect(x.g.stats().live).toEqual([]);
    x.run(6);
    expect(x.heard).toEqual([]);
  });

  it('the control: welcomed with 4 s left, adopted 2 s later: laid at rest with the fuse a page that was there holds (about 2 s), not the welcome\'s', () => {
    const x = keptWelcome([RESTING(22, 4, 2)], 60 + 120);
    const live = x.g.stats().live;
    expect(live.map((l) => [l.pid, l.state])).toEqual([[22, 'rest']]);
    expect(live[0]!.fuse).toBeCloseTo(4 - Math.round(120 / 60 / GAME_FRAME_DT) * GAME_FRAME_DT, 6);
  });

  it('the control: a THROWN projectile in a kept welcome is aged as before -- an M67 at rest with 2 s left, adopted 1 s later, settled to its true age', () => {
    const frag = { pid: 23, owner: 2, kind: 'M67', pos: [0, 50, 0], vel: [0, 0, 0], state: 'rest', age: 60, fuse: 120, removal: 126, bounces: 1, dud: false };
    const x = keptWelcome([frag], 60 + 60);
    const live = x.g.stats().live;
    expect(live.map((l) => [l.pid, l.state])).toEqual([[23, 'rest']]);
    expect(live[0]!.fuse).toBeCloseTo(2 - Math.round(60 / 60 / GAME_FRAME_DT) * GAME_FRAME_DT, 6);
  });
});

/**
 * Both readers' edge: a kept C4 aged INSIDE the page's wait for the room's word (between its `Timer1` and the wait's end),
 * its `detonate` lost, goes off when a page that was there showed it -- the wait already spent is kept (`holdOnlineC4`
 * counts it in game frames online) -- and the one at the wait's last frame is spent, as the live copy went off on it.
 * Was: laid, and its whole one-second wait begun again at the first live step. At the shared door (the Xbox Lite's too).
 */
describe('the edge: a kept C4 inside the wait keeps the wait it spent; the kept and the live copy agree on the frame', () => {
  /** The frame (counted from the plant) on which a page that was there showed the C4's own fallback blast. */
  const liveFrame = (): number => {
    const x = throws();
    x.g.launchRemote('C4', AT, FACING, 2, { pid: 30 });
    for (let k = 1; k <= 600; k++) { x.g.update(GAME_FRAME_DT); if (x.heard.length) return k; }
    return -1;
  };
  /** A kept C4 `frames` game frames old at the adoption: the frames to its blast after it, or null when nothing was laid. */
  const keptBlast = (frames: number): number | null => {
    const x = throws();
    replayKeptEvents([{ type: 'grenade' }], () => { x.g.launchRemote('C4', AT, FACING, 2, { pid: 31 }, frames * GAME_FRAME_DT * 60); });
    if (x.g.stats().live.length === 0) return null;
    for (let k = 1; k <= 600; k++) { x.g.update(GAME_FRAME_DT); if (x.heard.length) return k; }
    return -1;
  };

  it('the live copy\'s fallback blast: about 7 s after the plant (6 s and the wait, counted in frames)', () => {
    const at = liveFrame();
    expect(at * GAME_FRAME_DT).toBeGreaterThan(C4.fuse + C4_SERVER_DETONATE_GRACE_S_ADAPTATION - 2 * GAME_FRAME_DT);
    expect(at * GAME_FRAME_DT).toBeLessThan(C4.fuse + C4_SERVER_DETONATE_GRACE_S_ADAPTATION + GAME_FRAME_DT);
  });

  it('adopted 0.5 s into the wait (6.5 s old): it goes off on the live copy\'s frame, not a whole second after the adoption', () => {
    const at = liveFrame(), frames = Math.round(6.5 / GAME_FRAME_DT);
    expect(frames + keptBlast(frames)!).toBe(at);
  });

  it('the boundary: adopted on the live copy\'s blast frame, nothing is laid; one frame before it, it goes off on the next frame', () => {
    const at = liveFrame();
    expect(keptBlast(at)).toBeNull();
    expect(keptBlast(at - 1)).toBe(1);
  });
});
