import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { type CollisionOwner, type GridParams, type SpawnSlot, type WorldPoly } from '@s2u/scene';
import { pinnedMatchSocket } from '../src/connectHost';
import { GameSocketHost, type GameLobbyHandOff } from '../src/gameLobbyHost';
import { HudState } from '../src/hudState';
import { LobbyMatch, PREPARE_WAIT_BOUND_ADAPTATION, type LobbyMatchPorts, type MatchHandle } from '../src/lobbyMatch';
import { BAKED_LOADOUT } from '../src/loadout';
import type { MatchAssets, MatchLoader } from '../src/matchMount';
import type { PlaySnapshot } from '../src/mover';
import type { WebSocketLike } from '../src/net/client';
import { lightweightMatchLoader } from '../src/xboxPrototype/matchLoader';
import type { WalkingMap } from '../src/xboxPrototype/runtimeAssets';
import { walkingHud } from '../src/xboxPrototype/walkingHud';
import { groundGrid, packGround, PROTOCOL_VERSION, TICK_HZ, type ServerEvent, type SimMap } from '../src/sim';
import { Room, type Conn, type RoomLoadEvent } from '../../match/src/room';

/**
 * RUN-HIDDEN P1 (LATER 2507; PRODUCT track, a browser adaptation with no original: the console has no hidden page). A
 * browser runs no animation frame for a hidden page (another tab in front, a minimised window, a window fully covered);
 * its socket and its worker still talk, and its promises still settle. The room holds round 1 until every seated player
 * has sent `loaded` (ONL-18b), up to its ceiling. Here the page is hidden by the test's own visibility port and NO frame
 * of the controller (`LobbyMatch.frame`) runs while it is hidden: the launch heard hidden must still end in `loaded`, and
 * a shown page's load must be what it was. A real `GameSocketHost` over a fake socket makes the hand-off; the room is the
 * real `Room` on a synthetic floor (the room tests' convention). No server is contacted (R293), no browser is run.
 */

const PINNED = pinnedMatchSocket('', { protocol: 'https:', host: 'site.test', origin: 'https://site.test' }, false);
type Sock = WebSocketLike & { sent: string[]; closed: number[] };
const ROUND1: ServerEvent = { type: 'roundStart', round: 1, seconds: 360, wins: { seal: 0, terrorist: 0 }, rounds: 11, epoch: 1, startTick: 0 };

/** The page's visibility as the test sets it: hidden or shown, each change told to its listeners. */
function fakeVisibility(hidden: boolean) {
  const heard = new Set<() => void>();
  let now = hidden;
  return {
    port: { hidden: (): boolean => now, onChange: (l: () => void): (() => void) => { heard.add(l); return () => { heard.delete(l); }; } },
    set(h: boolean): void { now = h; for (const l of [...heard]) l(); },
    listeners: (): number => heard.size,
  };
}
type Visibility = ReturnType<typeof fakeVisibility>;

/**
 * One seat's page: the lobby's socket, its hand-off, and the controller over fake ports (`o.prepare`: a match prepared;
 * `o.lateJoiner`: a late seat's hand-off; `o.welcome`: the room's welcome's own fields, its `phase` and `ghost`). The
 * review's F2: two clocks, as the page has them -- the wall (`wall`, the socket's) runs on; the controller's (`frameNow`,
 * the front end's `frameNow`, `frontEnd.ts` `advance`) moves ONLY on a frame, so it is frozen while the page is hidden.
 */
function page(o: { prepare?: boolean; visibility?: Visibility; roundInLobby?: boolean; onSend?: (frame: { type: string }) => void; lateJoiner?: boolean; welcome?: Record<string, unknown>; loader?: Pick<LobbyMatchPorts, 'load' | 'prepare'>; noWall?: boolean } = {}) {
  let wall = 0, frameNow = 0;
  /** The fresh reader's A1: what the match was started with -- the events the mount replays -- and the frame it started on. */
  let started: { events: readonly ServerEvent[]; at: number } | null = null;
  const sockets: Sock[] = [];
  const handOffs: GameLobbyHandOff[] = [];
  const host = new GameSocketHost({
    pinned: PINNED, ticket: () => 'tkt', holds: () => {}, now: () => wall,
    socket: () => {
      const sent: string[] = [], closed: number[] = [];
      const s = { binaryType: '', readyState: 1, sent, closed, send: (d: string) => { sent.push(d); o.onSend?.(JSON.parse(d) as { type: string }); }, close: (c?: number) => { closed.push(c ?? 0); } } as unknown as Sock;
      sockets.push(s);
      return s;
    },
    matchStart: (h) => { handOffs.push(h); },
  });
  host.attach({ welcomed: () => {}, gameLobby: () => {}, roundStart: () => {}, seatEnded: () => {}, dropped: () => {} });
  host.open(7);
  const socket = (): Sock => sockets.at(-1)!;
  const server = (ev: ServerEvent): void => { socket().onmessage?.({ data: JSON.stringify(ev) }); };
  socket().onopen?.({});
  server({ type: 'welcome', id: 2, version: 9, map: 'MP2', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'socomc', players: [], rules: 'classic', round: 0, rounds: 11, ghost: false, ...o.welcome } as unknown as ServerEvent);
  if (o.roundInLobby) server(ROUND1);
  host.handOff({ mediusWorldId: 7, gameName: 'g$~Alpha', mission: 'mp2', lateJoiner: o.lateJoiner ?? false });
  const log: string[] = [];
  let loaded: () => void = () => {};
  let prepared: (ok: boolean) => void = () => {};
  const ports: LobbyMatchPorts = {
    now: () => frameNow,                                                    // the page's: its animation-frame time
    // A1: the page's running clock (`performance.now`, the frame clock's timeline); `o.noWall`: the port left out.
    ...(o.noWall ? {} : { wall: () => wall }),
    screen: { show: (mission) => { log.push(`show ${mission}`); }, hide: () => { log.push('hide'); } },
    load: (mission) => { log.push(`load ${mission}`); return new Promise<void>((res) => { loaded = res; }); },
    ...(o.prepare ? {
      prepare: (mission: string) => { log.push(`prepare ${mission}`); return new Promise<void>((res, rej) => { prepared = (ok) => { if (ok) res(); else rej(new Error('no renderer')); }; }); },
      unprepare: () => { log.push('unprepare'); },
    } : {}),
    start: (s) => { log.push('start'); started = { events: s.events, at: frameNow }; const handle: MatchHandle = { release: () => s.client, close: () => { log.push('match close'); } }; return handle; },
    back: (r) => { log.push(`back ${r.why}`); },
    holds: () => {},
  };
  // RUN-HIDDEN P1: the page's visibility port, where the test gives one (absent: the page's own, never hidden under node).
  // `o.loader`: a real loader's load and prepare in the fakes' place (the Xbox Lite's, below).
  const match = new LobbyMatch({ ...ports, ...(o.loader ?? {}), ...(o.visibility ? { visibility: o.visibility.port } : {}) });
  /** One frame, `ms` after the last: the wall moves and the controller's clock takes the frame's time. */
  const frame = (ms: number): void => { wall += ms; frameNow = wall; match.frame(); };
  /** `ms` of the page's frames: ten frames (a shown page only). */
  const step = (ms: number): void => { for (let i = 0; i < 10; i++) frame(ms / 10); };
  /** The wall moved with NO frame run: a hidden page's time -- the controller's clock stays at the last frame's. */
  const wait = (ms: number): void => { wall += ms; };
  const sentOf = (type: string): number => socket().sent.filter((d) => (JSON.parse(d) as { type: string }).type === type).length;
  return { match, handOff: (): GameLobbyHandOff => handOffs[0]!, server, log, step, frame, wait, time: () => wall, frameNow: () => frameNow, loadedSent: () => sentOf('loaded'), load: () => { loaded(); }, prepared: (ok = true) => { prepared(ok); }, socket, started: () => started };
}

/** The load's settle runs through the prepare's promise chain: a macrotask lets it end (`lobbyMatch.test.ts`'s `settle`). */
const settle = (): Promise<void> => new Promise((res) => { setTimeout(res, 0); });

describe('RUN-HIDDEN P1 (LATER 2507): a hidden page\'s load ends and says `loaded` -- no frame runs while it is hidden', () => {
  it('a launch heard while the page is hidden ends in `loaded` at its assets, with no frame run at all; the screen held, nothing released', async () => {
    const vis = fakeVisibility(true);
    const p = page({ prepare: true, visibility: vis });
    p.match.start(p.handOff());
    expect(p.log).toEqual(['show mp2', 'load mp2', 'prepare mp2']);       // the launch reaches a hidden page (the socket's feed)
    p.wait(8000);                                                           // the decode, in the worker: no frame
    p.load(); await settle();
    expect(p.loadedSent()).toBe(1);                                         // at the assets' arrival itself: no frame, no timer
    expect(p.match.phase).toBe('loading');                                  // nothing released while hidden: the match waits for a frame
    expect(p.log).not.toContain('start');
    expect(p.log).not.toContain('unprepare');                               // the prepared match kept for the mount (5d's N1)
  });

  it('without a prepare (the test rooms, other callers), hidden: `loaded` at the assets all the same', async () => {
    const p = page({ visibility: fakeVisibility(true) });
    p.match.start(p.handOff());
    p.wait(5000);
    p.load(); await settle();
    expect(p.loadedSent()).toBe(1);
    expect(p.match.phase).toBe('loading');
  });

  it('hidden with a prepare that can never finish (its frames never come): `loaded` still at the assets -- the load does not hang on a frame', async () => {
    const vis = fakeVisibility(true);
    const p = page({ prepare: true, visibility: vis });
    p.match.start(p.handOff());
    p.load(); await settle();
    expect(p.loadedSent()).toBe(1);
    p.wait(PREPARE_WAIT_BOUND_ADAPTATION * 3); await settle();
    expect(p.loadedSent()).toBe(1);                                         // never twice
  });

  it('hidden after the assets are in, while the prepare still draws: `loaded` at the moment the page is hidden', async () => {
    const vis = fakeVisibility(false);
    const p = page({ prepare: true, visibility: vis });
    p.match.start(p.handOff());
    p.step(2000);
    p.load(); await settle();
    p.step(1000);
    expect(p.loadedSent()).toBe(0);                                         // shown: the prepare's frames still drawing (IP3)
    vis.set(true);                                                          // tabbed out: no frame from here
    await settle();
    expect(p.loadedSent()).toBe(1);
    expect(p.log).not.toContain('unprepare');
  });

  it('hidden before the assets, shown again before them: the load is a shown page\'s (`loaded` at the prepared frame)', async () => {
    const vis = fakeVisibility(false);
    const p = page({ prepare: true, visibility: vis });
    p.match.start(p.handOff());
    vis.set(true); p.wait(3000); vis.set(false);
    p.step(1000);
    p.load(); await settle();
    p.step(1000);
    expect(p.loadedSent()).toBe(0);                                         // shown at the assets: the prepare is waited on
    p.prepared(); await settle();
    p.step(100);
    expect(p.loadedSent()).toBe(1);
  });

  it('a page shown again after a hidden load: the round releases it on the first frames -- one prepare, one start, no unprepare, `loaded` once', async () => {
    const vis = fakeVisibility(true);
    const p = page({ prepare: true, visibility: vis });
    p.match.start(p.handOff());
    p.load(); await settle();
    expect(p.loadedSent()).toBe(1);
    p.server(ROUND1);                                                       // the room's round 1: every seat in
    p.wait(20_000); await settle();
    expect(p.match.phase).toBe('loading');                                  // hidden: no frame, so no start
    vis.set(false);                                                         // the player back
    p.step(100);
    expect(p.match.phase).toBe('match');
    expect(p.log).toEqual(['show mp2', 'load mp2', 'prepare mp2', 'hide', 'start']);   // one prepare; the mount takes it (no unprepare)
    p.prepared(); await settle();                                           // the prepare's own frames end it at the return
    p.step(1000);
    expect(p.loadedSent()).toBe(1);                                         // never a second `loaded`
    expect(p.log.filter((l) => l === 'prepare mp2')).toHaveLength(1);
  });

  it('a page hidden only while its match is already started is left alone: no listener outlives the load', async () => {
    const vis = fakeVisibility(false);
    const p = page({ prepare: true, visibility: vis, roundInLobby: true });
    p.match.start(p.handOff());
    p.load(); await settle();
    p.prepared(); await settle();
    p.step(1000);
    expect(p.match.phase).toBe('match');
    expect(vis.listeners()).toBe(0);
    vis.set(true); await settle();
    expect(p.loadedSent()).toBe(1);
  });
});

/**
 * The review's F1 (review-run-hidden-p1-fc53fe8f28): the hidden path frees the launch's hold, so it is for a seat IN that
 * hold and nobody else. A late seat's `loaded` frees nothing in the room -- the room never holds a round for it -- but
 * clears its `awaitingLoad`, so the next round's start would spawn it alive while its page still sits on the loading
 * screen: a body standing still, its idle clock running. A seat whose barrier has passed (round 1 heard: the ceiling ran
 * out) is no longer held for either. Both keep today's load: `loaded` at the page's first frame once it is shown.
 */
describe("RUN-HIDDEN P1, the review's F1: the hidden path is for a seat in the launch's hold -- nobody else", () => {
  it('a late seat (a game in progress, its welcome a ghost of the round in play), hidden while it loads: NO `loaded` at its assets; it goes at its first frame once shown', async () => {
    const vis = fakeVisibility(true);
    const p = page({ prepare: true, visibility: vis, lateJoiner: true, welcome: { phase: 'play', ghost: true } });
    p.match.start(p.handOff());
    p.wait(8000);
    p.load(); await settle();
    p.wait(PREPARE_WAIT_BOUND_ADAPTATION * 2); await settle();
    expect(p.loadedSent()).toBe(0);                                         // nothing while hidden: the room keeps it awaiting its load
    expect(p.log).not.toContain('unprepare');
    vis.set(false);                                                         // back: its prepare's own frames end it
    p.prepared(); await settle();
    p.step(100);
    expect(p.loadedSent()).toBe(1);
  });

  it("a late seat seated during the launch's hold (its welcome the lobby's, no round under way), hidden: no `loaded` either", async () => {
    const vis = fakeVisibility(true);
    const p = page({ prepare: true, visibility: vis, lateJoiner: true });
    p.match.start(p.handOff());
    p.load(); await settle();
    vis.set(true); await settle();
    expect(p.loadedSent()).toBe(0);
    vis.set(false);
    p.prepared(); await settle();
    p.step(100);
    expect(p.loadedSent()).toBe(1);
  });

  it("a launch seat past the hold (round 1 heard while it loads: the room's ceiling ran out), hidden: no hidden report -- `loaded` at its first frame once shown, as today", async () => {
    const vis = fakeVisibility(true);
    const p = page({ prepare: true, visibility: vis });
    p.match.start(p.handOff());
    p.server(ROUND1);                                                       // the barrier passed: the room holds nothing for it
    p.wait(5000);
    p.load(); await settle();
    expect(p.loadedSent()).toBe(0);
    vis.set(false);
    p.prepared(); await settle();
    p.step(100);
    expect(p.loadedSent()).toBe(1);
    p.step(600);
    expect(p.match.phase).toBe('match');
  });
});

describe('RUN-HIDDEN P1: a SHOWN page\'s load is what it was', () => {
  /** The same script on a page with no visibility port (the page's own: never hidden under node) and on one shown throughout. */
  const run = async (visibility?: Visibility, prepare = true): Promise<{ trace: string[]; loadedAt: number }> => {
    const p = page({ prepare, ...(visibility ? { visibility } : {}) });
    const trace: string[] = [];
    let loadedAt = -1;
    /** After every frame and every event: the clock, the phase, every port call so far, every frame sent so far. */
    const mark = (what: string): void => {
      trace.push(`${what}: t=${p.time()} phase=${p.match.phase} log=${p.log.join(',')} sent=${p.socket().sent.join('|')}`);
      if (loadedAt < 0 && p.loadedSent() > 0) loadedAt = p.time();
    };
    const frames = (n: number, what: string): void => { for (let i = 0; i < n; i++) { p.frame(50); mark(`${what} ${i}`); } };
    p.match.start(p.handOff()); mark('start');
    frames(40, 'decode');                                                   // t = 2000
    p.load(); await settle(); mark('assets');
    frames(20, 'prepare');                                                  // t = 3000
    if (prepare) { p.prepared(); await settle(); mark('prepared'); }
    frames(10, 'after');                                                    // t = 3500
    p.server(ROUND1); mark('round');
    frames(20, 'round');                                                    // the 0.5 s, then the release
    return { trace, loadedAt };
  };

  it('with a prepare: the same calls in the same order, `loaded` sent on the same frame, with or without the port', async () => {
    const without = await run();
    const shown = await run(fakeVisibility(false));
    expect(shown.trace).toEqual(without.trace);
    expect(without.loadedAt).toBe(3050);                                    // the first frame after the prepare settled (IP3)
    expect(without.trace.at(-1)).toContain('phase=match');
  });

  it('without a prepare (the test rooms, other callers): the same, `loaded` on the first frame after the assets', async () => {
    const without = await run(undefined, false);
    const shown = await run(fakeVisibility(false), false);
    expect(shown.trace).toEqual(without.trace);
    expect(without.loadedAt).toBe(2050);
  });

  it('shown throughout, the give-up bound still ends a prepare that cannot finish: `loaded` at the bound, not before', async () => {
    const p = page({ prepare: true, visibility: fakeVisibility(false) });
    p.match.start(p.handOff());
    p.load(); await settle();
    p.step(PREPARE_WAIT_BOUND_ADAPTATION - 1000); await settle();
    expect(p.loadedSent()).toBe(0);
    p.step(2000); await settle();
    p.step(100);
    expect(p.loadedSent()).toBe(1);
    expect(p.log).not.toContain('unprepare');
  });
});

// ---- the room: does the hold pass by every seat, not by its ceiling? ----

function flatMap(): SimMap {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
  };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  const ground = packGround(params, [floor], owners);
  const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
    side, index, position: [x, 0, z], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  const slots = [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [slot(0, i, -400, -200 + i * 50), slot(1, i, 400, -200 + i * 50)]);
  const respawns = [0, 1, 2].flatMap((i) => [slot(0, i, -600, -500 + i * 500), slot(1, i, 600, -500 + i * 500)]);   // the room tests' flat map's (`flatRoom`)
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots, respawns, notes: [] };
}
class Seat implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* nothing */ }
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] { return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[]; }
}

/** The room's own ceiling (the bridge's `LOAD_BARRIER_TIMEOUT_PLACEHOLDER`, 90 s): the hold's longest wait. */
const CEILING_S = 90;

describe('RUN-HIDDEN P1, traced through the real room: a hidden seat no longer holds round 1 to the ceiling', () => {
  it('seat 1 shown, seat 2 hidden from the launch: seat 2\'s `loaded` reaches the room at its assets (8 s) and the hold passes by \'all\'', async () => {
    let now = 0;
    const log: RoomLoadEvent[] = [];
    const room = new Room(flatMap(), null, {
      now: () => now, random: () => 0.5, rules: 'classic', heldLaunch: true, fixedNames: true, loadBarrierS: CEILING_S,
      onLoadEvent: (e: RoomLoadEvent) => { log.push(e); },
    });
    for (const [id, name, host] of [[1, 'Kilo', true], [2, 'Lima', false]] as const) {
      expect(room.hello(id, new Seat(), { type: 'hello', version: PROTOCOL_VERSION, name, map: 'MP99' }, `192.0.2.${id}`, { host })).toBe(true);
    }
    const steps = (s: number): void => { for (let i = 0; i < Math.round(s * TICK_HZ); i++) { now += 1000 / TICK_HZ; room.step(); } };
    // Seat 2's page: its `loaded` frame handed to the room the moment its socket sends it.
    const vis = fakeVisibility(true);
    const p = page({ prepare: true, visibility: vis, onSend: (f) => { if (f.type === 'loaded') room.text(2, { type: 'loaded' }); } });
    expect(room.launch(0)).toBe(true);
    p.match.start(p.handOff());                                             // the launch heard by the hidden page
    steps(5); room.text(1, { type: 'loaded' });                             // seat 1, shown, prepared at 5 s
    steps(3); p.wait(8000); p.load(); await settle();                       // seat 2's assets in at 8 s: no frame since the launch
    steps(1);
    const passed = log.find((e) => e.kind === 'passed');
    expect(passed).toMatchObject({ kind: 'passed', by: 'all', waiting: [] });
    expect((passed as Extract<RoomLoadEvent, { kind: 'passed' }>).sinceHold).toBe(8 * TICK_HZ);   // the second its assets came, not the 90 s ceiling
  });

  it("the review's F1: a hidden classic LATE seat stays `awaitingLoad` -- the next round's start passes it by (no body), its idle clock waits -- and is spawned the round after it is shown and loaded", async () => {
    const ROUND_S = 4;
    let now = 0;
    const room = new Room(flatMap(), null, { now: () => now, random: () => 0.5, rules: 'classic', launchCountdownS: 0, roundSeconds: ROUND_S });
    const join = (id: number, name: string, late = false): Seat => {
      const c = new Seat();
      expect(room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name, map: 'MP99' }, `192.0.2.${id}`, late ? { late: true } : {})).toBe(true);
      return c;
    };
    const a = join(1, 'Kilo'); join(2, 'Lima');
    const tick = (): void => { now += 1000 / TICK_HZ; room.step(); };
    const steps = (s: number): void => { for (let i = 0; i < Math.round(s * TICK_HZ); i++) tick(); };
    const toRound = (count: number): void => { for (let i = 0; i < 60 * TICK_HZ && a.of('roundStart').length < count; i++) tick(); };
    toRound(1);
    join(3, 'Mike', true);                                                  // the bridge's late seat (+0xcc), a ghost of round 1
    const seat = (): { awaitingLoad: boolean; alive: boolean; lastActive: number } => room.player(3) as unknown as { awaitingLoad: boolean; alive: boolean; lastActive: number };
    expect(seat().awaitingLoad).toBe(true);
    // Its page: launched late into the round in play, hidden; its `loaded` handed to the room the moment its socket sends it.
    const vis = fakeVisibility(true);
    const p = page({ prepare: true, visibility: vis, lateJoiner: true, welcome: { phase: 'play', ghost: true }, onSend: (f) => { if (f.type === 'loaded') room.text(3, { type: 'loaded' }); } });
    p.match.start(p.handOff());
    steps(1); p.wait(1000); p.load(); await settle();                       // its assets in while hidden
    expect(p.loadedSent()).toBe(0);
    expect(seat().awaitingLoad).toBe(true);
    toRound(2);
    expect(a.of('roundStart')[1]!.ghosts, "round 2's start passes it by: no body").toEqual([3]);
    expect(seat().alive).toBe(false);
    steps(2);                                                               // two seconds into round 2
    expect(now - seat().lastActive, 'its idle clock waits (a ghost is held at now)').toBeLessThan(100);
    // Back: its first frames report the load; mid-round the room makes it a ghost until the next round, then spawns it.
    vis.set(false);
    p.prepared(); await settle();
    p.step(100);
    expect(p.loadedSent()).toBe(1);
    expect(seat().awaitingLoad).toBe(false);
    toRound(3);
    expect(seat().alive, "round 3's start, after its load: spawned").toBe(true);
  });
});

// ---- a repeat `loaded` after the seat's first: the room unmoved (the Xbox Lite sends one, LATER 2712) ----

/** A seeded draw (Park-Miller, the room tests' `seeded`): two rooms built alike take the same draws. */
const seeded = (seed: number): (() => number) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };

/** A seat's connection that keeps every frame: the text events and the binary ones (snapshots). */
class Wire implements Conn {
  readonly events: ServerEvent[] = [];
  readonly texts: string[] = [];
  readonly frames: string[] = [];
  send(frame: Uint8Array | string): void {
    if (typeof frame === 'string') { this.texts.push(frame); this.events.push(JSON.parse(frame) as ServerEvent); } else this.frames.push(Buffer.from(frame).toString('base64'));
  }
  close(): void { /* nothing */ }
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] { return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[]; }
}

/**
 * One room run to the same script, with or without the repeat: `launch`, a launch seat (2) whose `loaded` comes at its
 * assets and passes the hold by 'all', the repeat one second into round 1; `late`, a late seat (3) seated into a round in
 * play, its first `loaded`, the repeat a tick later. Then 40 s -- past a round's end and the next one's start under classic.
 */
function repeatRun(rules: 'classic' | 'respawn', who: 'launch' | 'late', repeat: boolean) {
  let now = 0;
  const log: RoomLoadEvent[] = [];
  const held = who === 'launch' || rules === 'respawn';
  // A classic late seat's room is the F1 trace's above (no game lobby: its rounds start by themselves, 4 s each).
  const room = new Room(flatMap(), null, {
    now: () => now, random: seeded(1), rules, launchCountdownS: 0, roundSeconds: held ? 30 : 4,
    ...(held ? { heldLaunch: true, loadBarrierS: CEILING_S } : {}), onLoadEvent: (e: RoomLoadEvent) => { log.push(e); },
  });
  const wires = new Map<number, Wire>();
  const hello = (id: number, as: { host?: boolean; late?: boolean } = {}): void => {
    const w = new Wire(); wires.set(id, w);
    expect(room.hello(id, w, { type: 'hello', version: PROTOCOL_VERSION, name: `S${id}`, map: 'MP99' }, `192.0.2.${id}`, as)).toBe(true);
  };
  const tick = (): void => { now += 1000 / TICK_HZ; room.step(); };
  const steps = (s: number): void => { for (let i = 0; i < Math.round(s * TICK_HZ); i++) tick(); };
  const rounds = (): number => wires.get(1)!.of('roundStart').length;
  hello(1, held ? { host: true } : {}); hello(2);
  if (held) { expect(room.launch(0)).toBe(true); steps(0.5); room.text(1, { type: 'loaded' }); steps(8); room.text(2, { type: 'loaded' }); }
  for (let i = 0; i < 60 * TICK_HZ && rounds() < 1; i++) tick();     // round 1 running
  expect(rounds()).toBe(1);
  let seat = 2;
  if (who === 'late') { hello(3, { late: true }); seat = 3; steps(3); room.text(3, { type: 'loaded' }); tick(); } else steps(1);
  if (repeat) room.text(seat, { type: 'loaded' });                     // the repeat
  steps(40);
  const p = room.player(seat) as unknown as Record<string, unknown> | undefined;
  const digest = (parts: string[]): string => createHash('sha256').update(parts.join('\n')).digest('hex');
  return {
    rounds: rounds(),
    log: JSON.stringify(log),
    seat: JSON.stringify(p ? { lastActive: p.lastActive, awaitingLoad: p.awaitingLoad, ghostOfNextRound: p.ghostOfNextRound, alive: p.alive, deadAtLoad: p.deadAtLoad, diedAt: p.diedAt } : null),
    wire: [...wires].map(([id, w]) => `${id}: ${w.texts.length} texts ${digest(w.texts)}, ${w.frames.length} frames ${digest(w.frames)}`),
    spawns: [...wires.values()].map((w) => w.of('spawn').filter((e) => e.id === seat).length),
    heard: (room as unknown as { heard: Map<number, number> }).heard.get(seat) ?? null,
  };
}

/**
 * The Xbox Lite's runtime reports `loaded` again on its own first frame (LATER 2712, the Lite's own, older than
 * run-hidden), and P1 moves the FIRST `loaded` of a hidden launch seat to its assets -- so the room must be unmoved by a
 * repeat after the first, whenever the first came. Two rooms built alike, one sent the repeat: every frame to every
 * seat, the load log, the spawns and the seat's own state are the same. The ONE thing that moves is `heard`, the room's
 * liveness stamp, set for ANY frame a connection sends before the room reads what the frame is (`Room.text`): it times
 * a dropped seat's hold from its last frame, and a real page sets it in the same moment anyway (its commands, its 2 s
 * ping) -- not harm, and not the room handling `loaded`.
 */
describe("RUN-HIDDEN P1: the room is unmoved by a seat's repeat `loaded` (the Lite's, LATER 2712) -- under either rule, a launch seat or a late one", () => {
  for (const rules of ['classic', 'respawn'] as const) for (const who of ['launch', 'late'] as const) {
    it(`${rules}, a ${who} seat: the same frames to every seat, load log, spawns and seat state with or without the repeat; only \`heard\` moves`, () => {
      const without = repeatRun(rules, who, false), withRepeat = repeatRun(rules, who, true);
      expect(withRepeat.wire).toEqual(without.wire);                    // every text and binary frame to every seat
      expect(withRepeat.log).toBe(without.log);                         // no second load-log line
      expect(withRepeat.spawns).toEqual(without.spawns);                // no second spawn
      expect(withRepeat.seat).toBe(without.seat);                       // lastActive, awaitingLoad, the ghost flag, alive, deadAtLoad, diedAt
      expect(withRepeat.rounds).toBe(without.rounds);
      expect(withRepeat.heard!, 'the liveness stamp, the one thing that moves').toBeGreaterThan(without.heard!);
    });
  }
});

/** The page's loader on the Xbox Lite: the real `lightweightMatchLoader` over a stand-in for the page's own (production) loader. */
function liteLoader() {
  let decode: (a: MatchAssets | null) => void = () => {};
  const decoded = new Promise<MatchAssets | null>((res) => { decode = res; });
  const inner = {
    load: () => decoded, prepare: () => Promise.resolve(), holds: () => null, dropPrepared: () => {}, reseat: () => {},
    mount: () => { throw new Error('the production mount is not reached'); }, dispose: () => {},
  } as unknown as MatchLoader;
  const lite = lightweightMatchLoader(inner, {} as Document);           // its mount alone reads the document: not reached here
  return { ports: { load: (m: string) => lite.load(m), prepare: (m: string) => lite.prepare(m) } as Pick<LobbyMatchPorts, 'load' | 'prepare'>, decode: () => { decode({ map: {}, clips: null } as unknown as MatchAssets); } };
}

/**
 * RUN-HIDDEN P1 on the Xbox Lite (seat-xbox-3's ask): on the Xbox pick the front end loads the lightweight match, whose
 * prepare is the mission's decode alone (`lightweightMatchLoader`), and the launch's `loaded` is LobbyMatch's report. The
 * Lite runtime then reports again on its own first drawn frame: under the real front end its `loaded()` is
 * `client.reportLoaded()` on the adopted client, the hand-off's (`xboxPrototype/walkingRuntime.ts`); here that ONE line
 * is called on the hand-off's client -- the runtime itself needs WebGL2 and is not run.
 */
describe('RUN-HIDDEN P1 on the Xbox Lite: the real `lightweightMatchLoader` prepare', () => {
  it('P1: hidden at the launch, the FIRST `loaded` goes out at the assets (the Lite\'s decode), not at a frame', async () => {
    const lite = liteLoader();
    const p = page({ visibility: fakeVisibility(true), loader: lite.ports });
    p.match.start(p.handOff());
    expect(p.loadedSent()).toBe(0);
    lite.decode(); await settle();
    expect(p.loadedSent()).toBe(1);
    expect(p.match.phase).toBe('loading');
  });

  it("the Lite's repeat, older than run-hidden: LATER 2712 -- its runtime's own first-frame report sends a SECOND `loaded`, shown or hidden alike (TODAY's count, pinned at 2: when LATER 2712's guard lands this fails and is rewritten to 1)", async () => {
    const counts: Record<string, number[]> = {};
    for (const hidden of [true, false]) {
      const lite = liteLoader();
      const vis = fakeVisibility(hidden);
      const p = page({ visibility: vis, loader: lite.ports });
      p.match.start(p.handOff());
      lite.decode(); await settle();
      const atAssets = p.loadedSent();
      if (hidden) vis.set(false);                                       // the player back
      p.step(100);
      p.server(ROUND1);
      p.step(1000);
      expect(p.match.phase).toBe('match');                              // released: the front end mounts the Lite here
      const beforeLite = p.loadedSent();
      p.handOff().client.reportLoaded();                                // the Lite runtime's first-frame `loaded()`, its one line
      counts[hidden ? 'hidden' : 'shown'] = [atAssets, beforeLite, p.loadedSent()];
    }
    expect(counts).toEqual({ hidden: [1, 1, 2], shown: [0, 1, 2] });    // P1 moves only the first; the second is the Lite's (LATER 2712)
  });
});

/**
 * The delta review's D1 (LATER, a narrow fault of today's, not P1's): a launch seat that drops while it loads and is back
 * within the room's grace is waited for again by the hold (LOW-11, server `room.ts` `hello`), but its page's new hand-off
 * is a LATE joiner's (`late_joiner` is set from the view's `launched` at the seat's first view, ui `gameLobbyCommands.ts`),
 * so `HIDDEN_LOAD_END_ADAPTATION`'s gate (`inLaunchHold`) leaves it out: hidden through that second load, it sends no
 * `loaded`, and the room holds round 1 to its ceiling -- as every hidden seat did before P1. Pinned as it is.
 */
describe("RUN-HIDDEN P1, the delta review's D1 (pinned as it is today): a launch seat that drops and is back in the hold is a late joiner to its page", () => {
  it('hidden through its second load, it sends no `loaded` and the hold passes by the ceiling, waiting for it; shown, the same seat passes it by all', async () => {
    for (const hidden of [true, false]) {
      let now = 0;
      const log: RoomLoadEvent[] = [];
      const room = new Room(flatMap(), null, { now: () => now, random: seeded(1), rules: 'classic', heldLaunch: true, loadBarrierS: CEILING_S, launchCountdownS: 0, onLoadEvent: (e: RoomLoadEvent) => { log.push(e); } });
      const session = 'D'.repeat(24);
      const hello = (id: number, name: string, extra: Record<string, unknown> = {}, as: { host?: boolean } = {}): void => {
        expect(room.hello(id, new Wire(), { type: 'hello', version: PROTOCOL_VERSION, name, map: 'MP99', ...extra }, `192.0.2.${id}`, as)).toBe(true);
      };
      const steps = (s: number): void => { for (let i = 0; i < Math.round(s * TICK_HZ); i++) { now += 1000 / TICK_HZ; room.step(); } };
      hello(1, 'Kilo', {}, { host: true }); hello(2, 'Lima', { session }); hello(3, 'Mike'); hello(4, 'Oscar');   // two a side: a leave empties none
      expect(room.launch(0)).toBe(true);
      room.text(1, { type: 'loaded' }); room.text(3, { type: 'loaded' }); room.text(4, { type: 'loaded' });
      steps(2); room.leave(2);                                          // seat 2's socket drops mid-load
      steps(0.2); hello(8, 'Lima', { session });                        // and is back under its session: waited for again (LOW-11)
      // Its page: the new hand-off a late joiner's, the welcome the hold's ('loading'); its `loaded` handed to the room as id 8.
      const vis = fakeVisibility(hidden);
      const p = page({ prepare: true, visibility: vis, lateJoiner: true, welcome: { phase: 'loading' }, onSend: (f) => { if (f.type === 'loaded') room.text(8, { type: 'loaded' }); } });
      p.match.start(p.handOff());
      steps(3); p.wait(3000); p.load(); await settle();                 // its assets in
      if (!hidden) { p.prepared(); await settle(); p.step(100); }
      steps(CEILING_S);
      const passed = log.find((e) => e.kind === 'passed') as Extract<RoomLoadEvent, { kind: 'passed' }> | undefined;
      if (hidden) {
        expect(p.loadedSent()).toBe(0);                                 // left out by the gate: a late joiner to its page
        expect(passed).toMatchObject({ by: 'ceiling', waiting: [8] });  // round 1 held to the ceiling for it -- today's fault
      } else {
        expect(p.loadedSent()).toBe(1);
        expect(passed).toMatchObject({ by: 'all', waiting: [] });
      }
    }
  });
});

// ---- the fresh reader's A1: the round clock a hidden launch seat comes back to ----

/** The room's round score as `startRound` broadcasts it after the round's start (`room.ts` `startRound`, `scoreEvent`): the whole round left. */
const SCORE1: ServerEvent = { type: 'score', rows: [], timeLeft: 360, spectators: [], wins: { seal: 0, terrorist: 0 } };
/** A later score of the same round (a kill's), `timeLeft` the room's then. */
const scoreAt = (timeLeft: number): ServerEvent => ({ type: 'score', rows: [], timeLeft, spectators: [], wins: { seal: 0, terrorist: 0 } });
/** The replayed score the page takes its clock from: the last `score` the match was started with (`netPage.ts` `case 'score'`). */
const replayedLeft = (p: ReturnType<typeof page>): number | null => {
  const s = p.started()!.events.filter((e): e is Extract<ServerEvent, { type: 'score' }> => e.type === 'score').at(-1);
  return s?.timeLeft ?? null;
};

/** The Xbox Lite's HUD (`xboxPrototype/walkingHud.ts`) over the shared HUD state, its drawing left out (`xboxWalkingHud.test.ts`'s). */
class LiteHud extends HudState {
  protected build(): void {} protected clear(): void {} protected hasDrawables(): boolean { return true; }
  sizes(): { white: { width: number; height: number } } { return { white: { width: 1, height: 1 } }; }
}
/**
 * The Lite's HUD round clock from the events its mount was started with (`matchLoader.ts` `mountLightweight`: `o.events`
 * adopted by its runtime), each handed to the HUD as the runtime's kept replay hands it (`walkingRuntime.ts` `hear`'s last
 * line, `panel.event(event, performance.now())` at the adoption), then read on a frame at `readAt`.
 */
function liteHudClock(events: readonly ServerEvent[], adoptedAt: number, readAt: number): number {
  const hud = new LiteHud();
  const panel = walkingHud(hud, { arsenal: null } as unknown as WalkingMap, () => 2, () => BAKED_LOADOUT);
  for (const ev of events) panel.event(ev, adoptedAt);
  panel.frame({ yaw: 0, stance: 'stand', feet: [0, 0, 0] } as PlaySnapshot, readAt, false);
  hud.layoutFrame({ width: 640, height: 448 }, 0);
  return panel.report().timer;
}

/**
 * The fresh reader's A1 (fix before landing): a hidden launch seat's `score` heard in the load was stamped by the page's
 * frame clock (`now`, the front end's `frameNow`), which stands still while the page is hidden, and the match's start
 * (`begin`) replayed it less the time since that stamp -- the whole hidden span, not the time since it came. The rig's
 * two clocks are the page's: `wall` runs on, `frameNow` moves on a frame only. The last frame before the hide is at 0.
 */
describe("RUN-HIDDEN P1, the fresh reader's A1: the round clock a hidden launch seat returns to is the room's", () => {
  it("ROUND1 and its score heard hidden at 20 s (the frame clock at 0), shown at 30 s: the replayed score is the room's less the 10 s since, and so is the controller's clock", async () => {
    const vis = fakeVisibility(true);
    const p = page({ prepare: true, visibility: vis });
    p.match.start(p.handOff());
    p.wait(8000); p.load(); await settle();
    expect(p.loadedSent()).toBe(1);                                         // P1: `loaded` at the assets
    p.wait(12_000);                                                         // the hold passes at 20 s
    p.server(ROUND1); p.server(SCORE1);                                     // the room's `startRound`: its start, then its score
    expect(p.frameNow()).toBe(0);                                           // hidden: no frame since the launch
    p.wait(10_000);                                                         // back at 30 s
    vis.set(false);
    p.step(100);
    expect(p.match.phase).toBe('match');
    const sinceScore = (p.started()!.at - 20_000) / 1000;                   // the score came 20 s after the last frame
    expect(replayedLeft(p), 'the replayed score: the room\'s less the time since it came').toBeCloseTo(360 - sinceScore, 6);
    expect(p.match.roundClock()).toBe(Math.floor(360 - (p.frameNow() - 20_000) / 1000));
    expect(p.match.lateBy, 'the match shown 10 s after the round began, not 30 s').toBe(p.started()!.at - 20_000);
  });

  it("a kill's score heard hidden at 29 s: the clock returns that score's less 1 s, not 29 s", async () => {
    const vis = fakeVisibility(true);
    const p = page({ prepare: true, visibility: vis });
    p.match.start(p.handOff());
    p.load(); await settle();
    p.wait(10_500); p.server(ROUND1); p.server(SCORE1);
    p.wait(18_500); p.server(scoreAt(341.5));                               // 29 s: a kill, the room's clock 341.5 s
    p.wait(1000);
    vis.set(false);
    p.step(100);
    expect(p.match.phase).toBe('match');
    expect(replayedLeft(p)).toBeCloseTo(341.5 - (p.started()!.at - 29_000) / 1000, 6);
  });

  it('a score heard after the page is shown but before its first frame: aged from its arrival, not from the last frame before the hide', async () => {
    const vis = fakeVisibility(true);
    const p = page({ prepare: true, visibility: vis });
    p.match.start(p.handOff());
    p.load(); await settle();
    p.wait(20_000); p.server(ROUND1); p.server(SCORE1);
    p.wait(10_000);
    vis.set(false);                                                         // shown: the frame clock still at the last frame's
    p.server(scoreAt(349));                                                 // the room's next word, before the first frame
    p.step(100);
    expect(p.match.phase).toBe('match');
    expect(replayedLeft(p)).toBeCloseTo(349 - (p.started()!.at - 30_000) / 1000, 6);
  });

  it("ROUND1 alone heard hidden (no score kept after it): the controller's own clock and lateBy run from its arrival; the replayed start is the room's own event, dated by the page's mount", async () => {
    const vis = fakeVisibility(true);
    const p = page({ prepare: true, visibility: vis });
    p.match.start(p.handOff());
    p.load(); await settle();
    p.wait(20_000); p.server(ROUND1);
    p.wait(10_000);
    vis.set(false);
    p.step(100);
    expect(p.match.phase).toBe('match');
    expect(p.match.roundClock()).toBe(Math.floor(360 - (p.frameNow() - 20_000) / 1000));
    expect(p.match.lateBy).toBe(p.started()!.at - 20_000);
    expect(p.started()!.events).toContainEqual(ROUND1);                     // handed on as heard: no stamp of the controller's on it
    expect(replayedLeft(p)).toBeNull();
  });

  it("the Xbox Lite (its real loader's prepare), hidden through the launch: its HUD's round clock at the adoption is the room's less the time since the score came", async () => {
    const lite = liteLoader();
    const vis = fakeVisibility(true);
    const p = page({ visibility: vis, loader: lite.ports });
    p.match.start(p.handOff());
    lite.decode(); await settle();
    expect(p.loadedSent()).toBe(1);                                         // P1 on the Lite: `loaded` at its decode
    p.wait(20_000); p.server(ROUND1); p.server(SCORE1);
    p.wait(10_000);
    vis.set(false);
    p.step(100);
    expect(p.match.phase).toBe('match');                                    // the front end mounts the Lite here, with these events
    const at = p.started()!.at;
    expect(liteHudClock(p.started()!.events, at, at)).toBeCloseTo(360 - (at - 20_000) / 1000, 6);
  });

  it("the same stamp on a round's screens: a roundOver heard while hidden in the match opens its screens 3 s after it came, not after the last frame -- ROUND-90's timeout does not throw the returning page to dlgNetError", async () => {
    const vis = fakeVisibility(false);
    const p = page({ prepare: true, visibility: vis, roundInLobby: true });
    p.match.start(p.handOff());
    p.load(); await settle(); p.prepared(); await settle();
    p.step(1000);                                                           // the match up; the last frame at 1000
    expect(p.match.phase).toBe('match');
    vis.set(true);                                                          // tabbed out mid-round: no frame from here
    p.wait(110_000);                                                        // the round ends at 111 s, the room's screens named
    p.server({ type: 'roundOver', round: 1, winner: 'seal', wins: { seal: 1, terrorist: 0 }, matchOver: false, screens: [{ screen: 'roundComplete', seconds: 10 }, { screen: 'roundComplete', seconds: 10 }] } as unknown as ServerEvent);
    p.wait(5000);                                                           // back at 116 s: the screens opened at 114 s
    vis.set(false);
    p.step(100);
    expect(p.log, 'no timeout 2 s into the screens').not.toContain('back timeout');
    expect(p.match.phase).toBe('match');
    p.step(85_000);                                                         // 201.1 s: the last screen (open at 124 s) up 77 s
    expect(p.log).not.toContain('back timeout');
    p.step(15_000);                                                         // 216.1 s: up 92 s -- its own 90 s run out
    expect(p.log).toContain('back timeout');
  });

  it('a page SHOWN throughout reads its frame clock exactly as before: a score heard between frames is aged from the frame before it -- the same replay, round clock and lateBy with or without the running clock', async () => {
    const run = async (withPorts: boolean) => {
      const p = page({ prepare: true, ...(withPorts ? { visibility: fakeVisibility(false) } : { noWall: true }) });
      p.match.start(p.handOff());
      p.step(2000);
      p.load(); await settle(); p.prepared(); await settle();
      p.step(1000);                                                         // `loaded` sent; the last frame at 3000
      p.wait(7); p.server(ROUND1); p.server(SCORE1);                        // 7 ms into a frame's interval: the wall ahead of the frame clock
      p.wait(4); p.server(scoreAt(359.25));                                 // and a second score, 11 ms in
      p.frame(5);                                                           // the next frame, 16 ms after the last: the release
      const atRelease = { at: p.started()?.at ?? null, events: JSON.stringify(p.started()?.events ?? null), left: replayedLeft(p), lateBy: p.match.lateBy };
      p.step(600);
      return { phase: p.match.phase, ...atRelease, clock: p.match.roundClock() };
    };
    const without = await run(false), shown = await run(true);
    expect(shown).toEqual(without);
    expect(without.phase).toBe('match');
    expect(without.at).toBe(3016);
    // The frame clock's values: each receipt stamped at the frame before it (3000), not at its arrival on the wall (3007, 3011).
    expect(without.left).toBeCloseTo(359.25 - 0.016, 6);
    expect(without.lateBy).toBe(16);
    expect(without.clock).toBe(Math.floor((3000 + 359_250 - 3616) / 1000));
  });
});
