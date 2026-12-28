import { describe, expect, it } from 'vitest';
import type { CollisionOwner, GameType, GridParams, SpawnSlot, WorldPoly } from '@s2u/scene';
import { groundGrid, packGround, PROTOCOL_VERSION, TICK_HZ, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import { ROUND1_AFTER_BARRIER_S_READING, Room, type Conn, type RoomOptions } from '../src/room';
import { RESPAWN_LONE_START_ADAPTATION } from '../src/gameLobby';

/**
 * RESPAWN-LONE-START (the owner's order, 2026-12-05, "allow people to start respawn matches by themselves.no other players
 * required in the lobby."; a departure from the original on his word, `RESPAWN_LONE_START_ADAPTATION` in `gameLobby.ts`):
 * a held game room whose played rules are respawn launches, loads and plays with one seat, and is not abandoned in its
 * load hold; a classic room keeps the original's both-sides rule (research 91 §20: an unmodified lone host never
 * launches, `FUN_002c3cf0` D:L165327-165385). On a synthetic floor (the room tests' convention), so it runs without the
 * disc. Written blind (no run on the hub): the harness is `roomRespawnLifecycle.test.ts`'s.
 */

/** Synthetic floor and slots, `gameType` the map's read type (5 SUPPRESSION: respawn plays; 2 DEMOLITION: classic). */
function flatMap(gameType: GameType): SimMap {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
  };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  const ground = packGround(params, [floor], owners);
  const slot = (side: 0 | 1): SpawnSlot => ({
    side, index: 0, position: [side === 0 ? -400 : 400, 0, 0], onFloor: true, step: side === 0 ? 2 : 6,
    facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots: [slot(0), slot(1)], respawns: [], notes: [], gameType };
}

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* no socket */ }
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] {
    return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[];
  }
}

/**
 * A held room as the game lobbies make it: `loneStart` set (match `game.ts` for a game that is no FF lobby, central
 * `bridge.ts`) unless `opts` says otherwise -- the Forge's and the FF lobby's rooms are made without it.
 */
function heldRoom(opts: Partial<RoomOptions> = {}, gameType: GameType = 5) {
  let now = 0, holds = 0;
  const rounds: number[] = [];
  const room: Room = new Room(flatMap(gameType), null, {
    now: () => now, random: () => 0.5, rules: 'respawn', heldLaunch: true, loneStart: true, ...opts,
    onRoundStart: (round) => rounds.push(round), onLoadHold: () => { holds++; },
  });
  const join = (id: number): Client => {
    const client = new Client();
    expect(room.hello(id, client, { type: 'hello', version: PROTOCOL_VERSION, name: `P${id}`, map: 'MP99' }, `192.0.2.${id}`, { host: id === 1 })).toBe(true);
    return client;
  };
  const steps = (ticks: number): void => { for (let i = 0; i < ticks; i++) { now += 1000 / TICK_HZ; room.step(); } };
  return { room, join, steps, rounds, holds: () => holds };
}

describe('RESPAWN-LONE-START: a held respawn room launches with one seat', () => {
  it('the constant is on', () => {
    expect(RESPAWN_LONE_START_ADAPTATION).toBe(true);
  });

  it('the lone seat\'s welcome does not say the room waits for both sides, and the room still waits for the lobby\'s launch', () => {
    const g = heldRoom();
    const a = g.join(1);
    expect(a.of('welcome')[0]).toMatchObject({ rules: 'respawn', phase: 'waiting' });
    expect(a.of('welcome')[0]!.waiting).toBeUndefined();
    g.steps(16 * TICK_HZ);
    expect(g.room.launched).toBe(false);                         // heldLaunch: the game lobby's launch, never the room's own
    expect(g.rounds).toEqual([]);
  });

  it('launch(0) with one seat starts round 1 at once: one 1200-second match, the seat alive', () => {
    const g = heldRoom();
    const a = g.join(1);
    expect(g.room.launch(0)).toBe(true);
    expect(g.room.launched).toBe(true);
    expect(g.rounds).toEqual([1]);
    expect(g.room.timeLeft()).toBe(1200);
    expect(a.of('roundStart')).toEqual([expect.objectContaining({ round: 1, seconds: 1200, rounds: 1 })]);
    g.steps(5 * TICK_HZ);
    expect(g.room.player(1)!.alive).toBe(true);
    expect(a.of('abandoned')).toEqual([]);
  });

  it('launch(11) with one seat runs its countdown to the end (no call-off for the empty side), then round 1', () => {
    const g = heldRoom();
    const a = g.join(1);
    expect(g.room.launch(11)).toBe(true);
    g.steps(5 * TICK_HZ);
    expect(a.of('countdown')).toEqual([{ type: 'countdown', seconds: 11 }]);   // no `seconds: null`
    g.steps(7 * TICK_HZ);
    expect(g.rounds).toEqual([1]);
  });

  it('the load hold with one seat is not abandoned: its `loaded` passes the barrier and round 1 starts', () => {
    const g = heldRoom({ loadBarrierS: 30 });
    const a = g.join(1);
    expect(g.room.launch(0)).toBe(true);
    expect(g.holds()).toBe(1);
    g.steps(3 * TICK_HZ);
    expect(a.of('abandoned')).toEqual([]);
    expect(g.room.launched).toBe(true);
    g.room.text(1, { type: 'loaded' });
    g.steps(Math.round(ROUND1_AFTER_BARRIER_S_READING * TICK_HZ) + 1);
    expect(g.rounds).toEqual([1]);
    expect(a.of('abandoned')).toEqual([]);
    expect(g.room.timeLeft()).not.toBeNull();
  });

  it('two seats on one side launch too', () => {
    const g = heldRoom();
    g.join(1);
    g.join(2);
    g.room.switchTeam(2);                                        // the second seat to the host's side
    expect(g.room.player(1)!.team).toBe(g.room.player(2)!.team);
    expect(g.room.launch(0)).toBe(true);
    expect(g.rounds).toEqual([1]);
  });
});

describe('RESPAWN-LONE-START leaves classic rooms as they were (the original\'s both-sides rule)', () => {
  it('a held classic room with one seat waits: its welcome says so and launch refuses', () => {
    const g = heldRoom({ rules: 'classic' });
    const a = g.join(1);
    expect(a.of('welcome')[0]).toMatchObject({ waiting: true });
    expect(g.room.launch(0)).toBe(false);
    expect(g.room.launch(11)).toBe(false);
    g.steps(16 * TICK_HZ);
    expect(g.rounds).toEqual([]);
  });

  it('a respawn game on a DEMOLITION map plays respawn since OT.R282, so it launches with one seat (*was* classic, both sides needed)', () => {
    const g = heldRoom({}, 2);
    expect(g.room.rules).toBe('respawn');
    const a = g.join(1);
    expect(a.of('welcome')[0]!.waiting).toBeUndefined();
    expect(g.room.launch(0)).toBe(true);
    expect(g.rounds).toEqual([1]);
  });

  it('a classic game on a DEMOLITION map keeps the both-sides rule', () => {
    const g = heldRoom({ rules: 'classic' }, 2);
    expect(g.room.rules).toBe('classic');
    const a = g.join(1);
    expect(a.of('welcome')[0]).toMatchObject({ waiting: true });
    expect(g.room.launch(0)).toBe(false);
  });

  it('a held classic room\'s load hold with a side emptied is abandoned, as before', () => {
    const g = heldRoom({ rules: 'classic', loadBarrierS: 30 });
    const a = g.join(1), b = g.join(2);
    expect(g.room.launch(0)).toBe(true);
    g.room.leave(2, b);
    g.steps(2);
    expect(a.of('abandoned')).toHaveLength(1);
  });
});

describe("RESPAWN-LONE-START is the game lobbies' room option alone (the review of 6e9874e630, B2): a respawn room without it keeps the both-sides rule", () => {
  // The Forge's room (`forgeGame.ts`, its layout's RESPAWN on) and the FF 24/7 lobby's room are made without `loneStart`:
  // the original's rule at both room sites -- the welcome's `waiting` and the load hold's abandon on an emptied side.
  it("a lone seat's welcome says the room waits for both sides, and its launch is refused", () => {
    const g = heldRoom({ loneStart: false });
    const a = g.join(1);
    expect(a.of('welcome')[0]).toMatchObject({ rules: 'respawn', phase: 'waiting', waiting: true });
    expect(g.room.launch(0)).toBe(false);
  });

  it('its load hold with a side emptied is abandoned, as before', () => {
    const g = heldRoom({ loneStart: false, loadBarrierS: 30 });
    const a = g.join(1), b = g.join(2);
    expect(g.room.launch(0)).toBe(true);
    expect(g.holds()).toBe(1);
    g.room.leave(2, b);
    g.steps(2);
    expect(a.of('abandoned')).toHaveLength(1);
    expect(g.rounds).toEqual([]);
  });

  it("with the option, the same hold with a side emptied is not abandoned: the lone seat's `loaded` starts round 1", () => {
    const g = heldRoom({ loadBarrierS: 30 });
    const a = g.join(1), b = g.join(2);
    expect(g.room.launch(0)).toBe(true);
    g.room.leave(2, b);
    g.steps(2);
    expect(a.of('abandoned')).toEqual([]);
    g.room.text(1, { type: 'loaded' });
    g.steps(Math.round(ROUND1_AFTER_BARRIER_S_READING * TICK_HZ) + 1);
    expect(g.rounds).toEqual([1]);
  });
});
