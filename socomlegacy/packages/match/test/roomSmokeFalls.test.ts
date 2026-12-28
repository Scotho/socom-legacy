import { describe, expect, it } from 'vitest';
import { AN_M8, launchGrenade, M67, type CollisionOwner, type Grenade, type GridParams, type SpawnSlot, type ThrowableRecord, type WorldPoly } from '@s2u/scene';
import { groundGrid, packGround, PROTOCOL_VERSION, TICK_HZ, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import { Room, type Conn } from '../src/room';

/**
 * HS-049 (research 85 §9.6; reading, pending review), the room: a smoke that bursts in the air is told with the velocity it
 * goes on with, is told on until it lies (r0004 `FUN_003ec150` D4:L345997-346002: position and velocity in state 6), and
 * what a bot's sight and a late joiner read is where the canister is now.
 */

type V3 = [number, number, number];
type Projectile = Extract<ServerEvent, { type: 'projectile' }>;

class Client implements Conn {
  readonly events: { tick: number; ev: ServerEvent }[] = [];
  constructor(private readonly clock: () => number) {}
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push({ tick: this.clock(), ev: JSON.parse(frame) as ServerEvent }); }
  close(): void {}
  updates(pid: number): { tick: number; ev: Projectile }[] {
    return this.events.filter((e) => e.ev.type === 'projectile' && (e.ev as Projectile).pid === pid) as { tick: number; ev: Projectile }[];
  }
}

type Flying = { owner: unknown; name: string; kind: string; g: Grenade; pid: number };

const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),   // its front UP
};

function flatMap(): SimMap {
  const polys = [FLOOR];
  const owners: CollisionOwner[] = polys.map((q, i) => ({ modelName: 'worldmodel', path: q.path, first: i, count: 1, flags: 0x1001 }));
  const ground = packGround(PARAMS, polys, owners);
  const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
    side, index, position: [x, 0, z], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  const slots = [0, 1, 2, 3].flatMap((i) => [slot(0, i, -600, 400 + i * 50), slot(1, i, 600, 400 + i * 50)]);
  return { stem: 'MP98', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots, respawns: [], notes: [], meta: null } as unknown as SimMap;
}

/** Seat 1 (the thrower) parked far off; seat 2 standing at `target`; seat 3 a bystander far off. */
function roomWith(target: V3) {
  let now = 0, seed = 1, tick = 0;
  const room = new Room(flatMap(), null, { now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0, roundSeconds: 60 });
  const clients = new Map<number, Client>();
  for (const id of [1, 2, 3]) {
    const c = new Client(() => tick);
    clients.set(id, c);
    room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: `p${id}`, map: 'MP98' }, `10.0.0.${id}`);
  }
  room.step();
  const step = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      room.player(1)!.sim.walker.place(-600, 0, 400);
      room.player(2)!.sim.walker.place(...target);
      room.player(3)!.sim.walker.place(600, 0, 600);
      now += 1000 / TICK_HZ;
      tick++;
      room.step();
    }
  };
  step(10);
  /** One room step after `ms` of wall time: its credit flies the grenades that long at once (a stall's catch-up). */
  const jump = (ms: number): void => {
    room.player(1)!.sim.walker.place(-600, 0, 400);
    room.player(2)!.sim.walker.place(...target);
    room.player(3)!.sim.walker.place(600, 0, 600);
    now += ms;
    tick += Math.round(ms / (1000 / TICK_HZ));
    room.step();
  };
  const flying = (room as unknown as { flying: Flying[] }).flying;
  const throwOne = (record: ThrowableRecord, from: V3, vel: V3, pid: number): Grenade => {
    const g = launchGrenade(from, vel, record);
    flying.push({ owner: room.player(1)!, name: record.name, kind: record.name, g, pid });
    return g;
  };
  return { room, step, jump, throwOne, clients, tick: () => tick };
}

describe('HS-049: the room\'s smoke gone off in the air', () => {
  it('is told with its velocity, then told on until it lies; the bots\' smoke is where the canister is', () => {
    const s = roomWith([0, 0, 2000]);
    const g = s.throwOne(AN_M8, [-300, 60, 0], [100, 230, 0], 9301);
    for (let i = 0; i < 400 && g.state !== 'detonated'; i++) s.step();
    expect(g.state).toBe('detonated');
    expect(g.pos[1]).toBeGreaterThan(50);
    const told = s.clients.get(1)!.updates(9301), burst = told.filter((u) => u.ev.state === 'detonated');
    expect(burst.length).toBe(1);
    expect(burst[0]!.ev.velocity![0]).toBeCloseTo(100, 3);
    expect(burst[0]!.ev.velocity![1]).toBeLessThan(0);
    const height = g.pos[1];
    for (let i = 0; i < 60 * 15; i++) { s.step(); expect(s.room.smokeSources()).toEqual([[...g.pos]]); }
    expect(g.state).toBe('detonated');
    expect(g.pos[1]).toBeLessThan(1);
    expect(height).toBeGreaterThan(g.pos[1]);
    const after = s.clients.get(1)!.updates(9301).filter((u) => u.tick > burst[0]!.tick);
    expect(after.filter((u) => u.ev.state !== undefined)).toEqual([]);
    expect(after.filter((u) => u.ev.pos !== undefined).length).toBeGreaterThan(3);
    const zero = after.filter((u) => u.ev.velocity?.every((v) => v === 0));
    expect(zero.length).toBe(1);
    expect(after.at(-1)).toBe(zero[0]);                          // the word that lays it down is the last
  });

  it('one at rest when it bursts is told once and nothing after', () => {
    const s = roomWith([0, 0, 2000]);
    const g = s.throwOne(AN_M8, [0, 2, 0], [10, 0, 0], 9302);
    for (let i = 0; i < 400 && g.state !== 'detonated'; i++) s.step();
    const at = [...g.pos];
    s.step(120);
    expect(g.pos).toEqual(at);
    const told = s.clients.get(2)!.updates(9302), k = told.findIndex((u) => u.ev.state === 'detonated');
    expect(told.length).toBe(k + 1);
    expect(told[k]!.ev.velocity).toEqual([0, 0, 0]);
  });

  it('a frag in the air is told at its burst with no velocity, and nothing after', () => {
    const s = roomWith([0, 0, 2000]);
    const g = s.throwOne(M67, [-300, 60, 0], [20, 230, 0], 9303);
    for (let i = 0; i < 400 && g.state !== 'detonated' && g.state !== 'removed'; i++) s.step();
    s.step(30);
    const told = s.clients.get(1)!.updates(9303);
    expect(told.at(-1)!.ev.state).toBe('detonated');
    expect(told.at(-1)!.ev.velocity).toEqual([0, 0, 0]);
  });
});
