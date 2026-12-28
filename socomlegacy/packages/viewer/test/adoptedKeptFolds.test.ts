// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { HELD_RIFLE, HELD_SIDEARM, type CollisionOwner, type EffectProgram, type GridParams, type WorldPoly } from '@s2u/scene';
import { ActionPage } from '../src/actionPage';
import { RoomEvents } from '../src/actionWiring';
import { BombPage, ownBombBody } from '../src/bombPage';
import { pinnedMatchSocket } from '../src/connectHost';
import { NetClient, type WebSocketLike } from '../src/net/client';
import { encodeSnapshot } from '../src/net/codec';
import { JOINER_KEPT_PRESENTATION_READING } from '../src/net/keptEvents';
import type { ServerEvent } from '../src/net/protocol';
import { groundGrid, packGround } from '../src/mover';
import type { MapMeta } from '../src/mapMeta';
import { NetPage, type NetPageDeps } from '../src/netPage';
import type { RemotePlayers } from '../src/remotePlayers';
import type { WalkMode } from '../src/walk';
import { WorldState } from '../src/worldState';

/**
 * THE ADOPTION IS THE WELCOME (`JOINER_KEPT_PRESENTATION_READING`, `../src/net/keptEvents`; R2749), two folds the second
 * reader of row C85c found open (SIMULATION track, GUARDED), held through the production path: the lobby's real
 * `NetClient` hears the room over a fake socket while the map loads, then the real `NetPage` adopts it in the front end's
 * order (`../src/matchMount` `join`: built deferred, the room's followers following its client, `replayAdopted` emitting each
 * kept event to them -- a `BombPage` and an `ActionPage` on one `RoomEvents`, `../src/matchActions`).
 *
 * (2) THE ROUND'S TURNOVER DURING THE LOAD: the lobby's client accepted the NEXT round's snapshot (its `newEpoch`: the
 * round's reset, on no world -- the lobby has none) before the page adopted it. The page's world is then laid as adopted
 * (`NetClient.setWorld`: the next round's), and the replay folds the earlier round's kept `action` into it (its use,
 * `WorldState.markUsed`); the kept `roundStart` of the next round then resets nothing (`newEpoch` false: the client is
 * already there). A Forge switch the earlier round used refused its first use in the round the room plays
 * (`WorldState.actionRefusal`, USED_SWITCH_PROMPT_ADAPTATION). The room's round start clears every use
 * (`WorldState.reset`, `FUN_002b5510` D:L157445-157456): a use of a round the world as adopted has passed is no use there.
 *
 * THE BOMB'S OWN PLACEMENT, KEPT: an own plant's or manual drop's `Place claymore` clip and the mover's hold it brings
 * (`BombPage.startOwnClip`: `ownBombBody` -> `walk.hold` and the pose's start) are the room's word on a placement under way
 * NOW; a direct welcome into a placement records it without the clip (`BombPage.event`'s welcome: `plantClip`). A kept
 * plant or drop (the page's own seat's, heard by the lobby's connection: a rejoin through the lobby) is history: its state
 * folded, no clip and no hold.
 */

const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
const FLOOR: WorldPoly = { path: 'worldmodel/floor', modelName: 'worldmodel', region: 0, material: 25, ptcount: 4, cameratype: 0, ditype: 3,
  points: Float32Array.from([-100, 0, 100, 100, 0, 100, 100, 0, -100, -100, 0, -100]) };
const OWNERS: CollisionOwner[] = [{ path: 'worldmodel/floor', modelName: 'worldmodel', first: 0, count: 1, flags: 0x1001 }];
/** A Forge switch's run (`forge_switch_<n>_run`), empty: the test asks the switch's use, not what its run does. */
const switchRun: EffectProgram = { name: 'forge_switch_1_run', root: 0, flags: 0, nodes: [], sequences: [{ name: 'NA', activation: 1, ops: [] }] } as unknown as EffectProgram;
const SWITCH = 0;

/** The page's world: a real `WorldState` holding one Forge switch (valve `forge_switch_1_valve`, its run the program above). */
function realWorld(): WorldState {
  const ground = packGround(PARAMS, [FLOOR], OWNERS), grid = groundGrid(ground);
  const meta = {
    stem: 'SYN', diagnostics: [], instances: [], instanceByPath: new Map(), initial: [],
    actions: [{ node: 'forge_switch_1', type: 'switch', typeCode: 0, valve: 'forge_switch_1_valve', anims: ['forge_switch_1_run'], team: null, range: 30, elevation: 0, points: 0, bitmap: '', descriptor: '', path: 'worldmodel/forge_switch_1', at: [0, 0, 0] }],
    scene: { destructibles: [], programs: [{ program: switchRun, search: [] }] },
  } as unknown as MapMeta;
  const w = new WorldState(meta, ground, grid, {});
  w.applyInitial();
  return w;
}

const WELCOME = (over: Record<string, unknown> = {}): ServerEvent => ({
  type: 'welcome', id: 1, version: 9, map: 'MP61', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'Tester',
  players: [], rules: 'classic', round: 1, rounds: 11, ghost: false, epoch: 1, phase: 'play', startTick: 0,
  env: { revision: 1, epoch: 1, states: [] }, ...over,
}) as unknown as ServerEvent;
const START = (round: number): ServerEvent => ({ type: 'roundStart', round, seconds: 900, wins: { seal: 0, terrorist: 0 }, rounds: 11, epoch: round, startTick: 0 }) as ServerEvent;
const USE = (by: number): ServerEvent => ({ type: 'action', action: SWITCH, by }) as ServerEvent;
const BOMB = (state: number, over: Record<string, unknown> = {}): ServerEvent => ({ type: 'bomb', state, pos: [5, 0, 5], carrier: null, planter: null, plantingTeam: null, defuser: null, detonateTick: null, pickupAfterTick: 0, ...over }) as unknown as ServerEvent;

type Lobby = { ev(e: ServerEvent): void; snap(tick: number, epoch?: number): void };

/**
 * The lobby's client hears `lobby` (events and snapshots) with no world; the page adopts it in the front end's order. The
 * own body is the front end's own (`ownBombBody`) over a pose and a walk that record their starts and holds.
 */
function adopted(lobby: (l: Lobby) => void) {
  let socket: WebSocketLike | null = null;
  const own: string[] = [];
  const hud = new Proxy({}, { get: () => () => undefined }) as unknown as NetPageDeps['hud'];
  const remote = new Proxy({}, { get: (_t, k) => (k === 'bodies' ? () => [] : k === 'feet' ? () => null : k === 'playerType' ? () => 0 : k === 'teamOf' ? () => null : () => undefined) }) as unknown as RemotePlayers;
  const walk = {
    setNetTap: () => undefined, setLocked: () => undefined, respawn: () => true, nudge: () => undefined, setTrigger: () => undefined,
    setDeathPose: () => undefined, setDeathKiller: () => undefined, setMode: () => true, mode: () => 'walk', setFlinchPose: () => undefined, feet: () => [0, 0, 0],
  } as unknown as WalkMode;
  const world = realWorld();
  const newSocket = (): WebSocketLike => (socket = { binaryType: '', readyState: 1, send: () => undefined, close: () => undefined } as unknown as WebSocketLike);
  const client = new NetClient({ url: 'ws://test/ws', map: 'MP61', name: 'Tester', socket: newSocket } as never, walk as never);
  socket!.onopen?.({} as Event);
  const lobbySocket = socket as WebSocketLike | null;
  // The lobby keeps what its connection HEARD (`NetClient.event`'s dispatch), by reference.
  const kept: ServerEvent[] = [];
  client.on((e) => { kept.push(e); });
  let revision = 1;
  lobby({
    ev: (e) => { lobbySocket!.onmessage?.({ data: JSON.stringify(e) } as MessageEvent); },
    snap: (tick, epoch = 1) => { lobbySocket!.onmessage?.({ data: encodeSnapshot({ tick, own: null, bodies: [], env: { revision: ++revision, epoch, states: [] } }) } as unknown as MessageEvent); },
  });
  let net: NetPage | null = null;
  const roomEvents = new RoomEvents();
  const pose = { start: (anim: { clip: string }) => { own.push(`pose ${anim.clip}`); return true; }, stats: () => ({ clip: null }) };
  const hold = { hold: (clip: string) => { own.push(`hold ${clip}`); return true; } };
  const bomb = new BombPage(roomEvents, {
    id: () => (net?.client.role === 'player' ? net.client.id : null), team: () => (net?.client.role === 'player' ? net.client.team : null),
    alive: () => true, feet: () => [5, 0, 5], actions: () => [], look: () => null, serverTick: () => net?.client.serverTick() ?? 0,
    teamOf: (i: number) => (i === 1 ? 'seal' : null),
  } as never, {
    ownBody: ownBombBody({ setGearVisible: () => undefined }, pose as never, hold as never, () => false),
    worldBomb: { place: () => undefined }, valve: () => undefined,
  } as never);
  const actions = new ActionPage({ world: () => world, feet: () => null, aim: () => null, net: () => (net?.client ?? null) as never } as never);
  roomEvents.on((ev) => actions.event(ev));
  const deps = {
    walk, remote, hud, clips: () => null, spectate: () => undefined, respawned: () => undefined, weapons: () => [HELD_RIFLE, HELD_SIDEARM],
    remoteGrenade: () => undefined, roundEffects: () => undefined, world: () => world, socket: newSocket,
  } as unknown as NetPageDeps;
  const pinned = pinnedMatchSocket('', { protocol: 'https:', host: 'site.test', origin: 'https://site.test' }, false);
  net = new NetPage({ ...deps, game: { id: 7, ticket: 'tkt', pinned, holds: () => {}, ended: () => {}, adopt: { client, events: kept, deferred: true } } } as unknown as NetPageDeps, pinned.url, 'MP61', 'Tester', undefined, false, 'classic');
  roomEvents.follow(net.client as never);
  net.replayAdopted((ev) => roomEvents.emit(ev));
  const page = net;
  const server = (e: ServerEvent): void => { lobbySocket!.onmessage?.({ data: JSON.stringify(e) } as MessageEvent); };
  return { page, world, bomb, own, server };
}

describe('the second reader\'s (2): a round\'s turnover during the load -- the adopted world\'s switches are the round the room plays', () => {
  it('the reading', () => { expect(JOINER_KEPT_PRESENTATION_READING).toBe('silent'); });

  it('a Forge switch used in round 1, round 2 begun and its snapshot accepted by the lobby\'s client before the adoption: the switch is NOT used in round 2', () => {
    const p = adopted((l) => {
      l.ev(WELCOME()); l.snap(2);
      l.ev(USE(2)); l.snap(100);                                // round 1: another seat uses the Forge switch
      l.ev(START(2)); l.snap(3002, 2); l.snap(3004, 2);         // round 2 begins; the client takes its snapshot (`newEpoch`)
    });
    expect(p.page.client.roundEpoch()).toBe(2);
    expect(p.world.actionUsed(SWITCH)).toBe(false);
    expect(p.world.actionRefusal(SWITCH)).toBeNull();
  });

  it('the control: a Forge switch used in round 2 after its start, during the load -- used at the adoption, as the room holds it', () => {
    const p = adopted((l) => {
      l.ev(WELCOME()); l.snap(2);
      l.ev(START(2)); l.snap(3002, 2);
      l.ev(USE(2)); l.snap(3100, 2);
    });
    expect(p.world.actionUsed(SWITCH)).toBe(true);
    expect(p.world.actionRefusal(SWITCH)).toBe('used');
  });

  it('across TWO turnovers (rounds 1 and 2 each used it, round 3 begun): not used in round 3', () => {
    const p = adopted((l) => {
      l.ev(WELCOME()); l.snap(2);
      l.ev(USE(2)); l.snap(100);
      l.ev(START(2)); l.snap(3002, 2);
      l.ev(USE(2)); l.snap(3100, 2);
      l.ev(START(3)); l.snap(6002, 3);
    });
    expect(p.page.client.roundEpoch()).toBe(3);
    expect(p.world.actionRefusal(SWITCH)).toBeNull();
  });
});

describe('the bomb\'s own placement, kept from the load: its state folded, no Place claymore clip, no mover\'s hold', () => {
  /** The page's own seat (id 1) carries the bomb at the welcome. */
  const CARRYING = WELCOME({ objective: { state: 2, pos: [5, 0, 5], carrier: 1, planter: null, plantingTeam: null, defuser: null, detonateTick: null, pickupAfterTick: 0 } });

  it('a kept own plant (its placement, then planted): the bomb planted in the bomb\'s state, no clip, no hold', () => {
    const p = adopted((l) => {
      l.ev(CARRYING); l.snap(2);
      l.ev(BOMB(2, { carrier: 1, hold: { by: 1, kind: 'place', sinceTick: 40 } })); l.snap(42);
      l.ev(BOMB(3, { planter: 1, plantingTeam: 'seal', detonateTick: 1840 })); l.snap(180);
    });
    expect(p.bomb.state()?.state).toBe(3);
    expect(p.own).toEqual([]);
  });

  it('a kept own placement still under way at the adoption: the bomb carried, the placement recorded, no clip, no hold -- and the same placement live after it starts none', () => {
    const p = adopted((l) => {
      l.ev(CARRYING); l.snap(2);
      l.ev(BOMB(2, { carrier: 1, hold: { by: 1, kind: 'place', sinceTick: 40 } })); l.snap(42);
    });
    expect(p.bomb.state()?.hold?.kind).toBe('place');
    expect(p.own).toEqual([]);
    p.server(BOMB(2, { carrier: 1, hold: { by: 1, kind: 'place', sinceTick: 40 } }));   // the room's word again on that placement
    expect(p.own).toEqual([]);
  });

  it('a kept own manual drop: the bomb on the ground, no clip, no hold', () => {
    const p = adopted((l) => {
      l.ev(CARRYING); l.snap(2);
      l.ev(BOMB(1, { dropWhy: 'manual' })); l.snap(42);
    });
    expect(p.bomb.state()?.state).toBe(1);
    expect(p.own).toEqual([]);
  });

  it('the control: a LIVE own plant after the adoption plays the clip and holds the mover', () => {
    const p = adopted((l) => { l.ev(CARRYING); l.snap(2); });
    expect(p.own).toEqual([]);
    p.server(BOMB(2, { carrier: 1, hold: { by: 1, kind: 'place', sinceTick: 40 } }));
    expect(p.own.filter((o) => o.startsWith('hold '))).toHaveLength(1);
    expect(p.own.filter((o) => o.startsWith('pose '))).toHaveLength(1);
  });

  it('the control: a LIVE own manual drop after the adoption plays the clip and holds the mover', () => {
    const p = adopted((l) => { l.ev(CARRYING); l.snap(2); });
    p.server(BOMB(1, { dropWhy: 'manual' }));
    expect(p.own.filter((o) => o.startsWith('hold '))).toHaveLength(1);
    expect(p.own.filter((o) => o.startsWith('pose '))).toHaveLength(1);
  });
});

describe('the second reader\'s LATER on C85c: the page\'s world listener (the watchers\' tick capture) does not outlive the page', () => {
  /** The world's own hooks (`WorldState.on`): the page binds one (`PerimeterWatch.bind`, `../src/perimeterWatch`), the test room reopens pages on one world. */
  const hooks = (w: WorldState): number => (w as unknown as { hooks: unknown[] }).hooks.length;
  for (const end of ['release', 'close'] as const) {
    it(`the page's ${end}: its world hook goes with it (a page reopened on the same world would otherwise hear every change twice)`, () => {
      const p = adopted((l) => { l.ev(WELCOME()); l.snap(2); });
      const bound = hooks(p.world);
      expect(bound).toBeGreaterThan(0);
      if (end === 'release') p.page.release(); else p.page.close();
      expect(hooks(p.world)).toBe(bound - 1);
    });
  }
});
