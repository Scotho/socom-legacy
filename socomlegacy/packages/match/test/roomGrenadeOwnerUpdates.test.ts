import { describe, expect, it } from 'vitest';
import { launchGrenade, M67, type CollisionOwner, type Grenade, type GridParams, type SpawnSlot, type WorldPoly } from '@s2u/scene';
import { groundGrid, packGround, PROTOCOL_VERSION, TICK_HZ, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import { Room, type Conn } from '../src/room';

/**
 * LATER 1965 GRENADE-PAGE-FOLLOWS-ROOM, the room's side (R400, A(ii); reading, pending review). The original's grenade is
 * a net object OWNED by the thrower's console (research 193 s2.3, s4.3; KProjectileObject): the owner packs its live
 * projectile every pass (`FUN_002c1420` D:L163600-163640; r0004 0x002c3070 D4:L172355-172401) and sends the position
 * when it moved more than 5.0 (at most every 50 ms online), the velocity when it changed more than 0.1 (the same), and
 * the state on any change (every pass online; 2 = burst) -- the ONLINE records 0x440d30 / 0x440d40 / 0x440d20 (the
 * review of 2026-12-02: 0x440dd0 / de0 / dc0 are the LAN set, 100 / 100 / 50 ms; research 206 s1 row 23); every other
 * console overwrites its copy from it
 * (`FUN_002c16a0` D:L163703-163735; an exact-zero velocity puts the copy at rest). The port's owner is the room (as
 * MINES-ROOM moved the trip, research 235 s8), so the room sends that policy as `projectile` to EVERY page -- the
 * thrower's included (his page is no longer the owner) -- with `frame`, the room's flight frame count of the projectile,
 * for the page's re-fly (`GRENADE_CORRECT_REFLY_ADAPTATION`, the viewer's side).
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
  const throwM67 = (from: V3, vel: V3, pid: number): Grenade => {
    const g = launchGrenade(from, vel, M67);
    flying.push({ owner: room.player(1)!, name: 'M67', kind: 'M67', g, pid });
    return g;
  };
  return { room, step, jump, throwM67, clients, tick: () => tick };
}

const MS_PER_TICK = 1000 / TICK_HZ;

describe('LATER 1965: the room, the grenade\'s owner, sends its owner updates to every page (FUN_002c1420, research 193 s2.3)', () => {
  it('a grenade that comes to rest inside its first step (a catch-up) is told its zero: the last-told is what the pages were sent, the launch', () => {
    const s = roomWith([0, 0, 2000]);
    const g = s.throwM67([0, 2, 0], [10, 0, 0], 9205);
    s.jump(2800);                                     // inside the 3 s fuse
    expect(g.state).toBe('rest');
    s.step(10);
    const rests = s.clients.get(2)!.updates(9205).filter((u) => u.ev.velocity !== undefined && u.ev.velocity.every((v) => v === 0));
    expect(rests.length).toBe(1);
  });

  it('a body bounce reaches every page -- the thrower\'s included -- with the turned velocity, within 50 ms of the bounce', () => {
    const s = roomWith([0, 0, 0]);
    const g = s.throwM67([-60, 12, 0], [200, 0, 0], 9201);
    let bounced = -1;
    for (let i = 0; i < 40 && g.state === 'flight'; i++) {
      s.step();
      if (bounced < 0 && g.vel[0] < 0) bounced = s.tick();
    }
    expect(bounced).toBeGreaterThan(0);              // the room's own body bounce (FIX A), the case of the reported death
    for (const id of [1, 2, 3]) {
      const turned = s.clients.get(id)!.updates(9201).find((u) => u.ev.velocity !== undefined && u.ev.velocity[0] < 0);
      expect(turned, `seat ${id} told the turn`).toBeDefined();
      expect((turned!.tick - bounced) * MS_PER_TICK).toBeLessThanOrEqual(50 + MS_PER_TICK);
    }
  });

  it('the policy (online): no two position updates of one grenade inside 50 ms, and each one moved more than 5.0 from the last sent', () => {
    const s = roomWith([0, 0, 2000]);                 // the target out of the way: a free flight
    s.throwM67([-200, 12, 0], [150, 120, 0], 9202);
    s.step(60);
    const ups = s.clients.get(3)!.updates(9202).filter((u) => u.ev.pos !== undefined);
    expect(ups.length).toBeGreaterThan(3);
    for (let i = 1; i < ups.length; i++) {
      expect((ups[i]!.tick - ups[i - 1]!.tick) * MS_PER_TICK).toBeGreaterThan(50 + 1e-9);   // strict: last + 50 < now (D:L526672-526674)
      expect((ups[i]!.tick - ups[i - 1]!.tick) * MS_PER_TICK).toBeLessThan(100);   // not the LAN set's 100 ms
      const [a, b] = [ups[i - 1]!.ev.pos!, ups[i]!.ev.pos!];
      expect(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])).toBeGreaterThan(5);
    }
    // the frame counts rise with the flight (game frames since the release)
    for (let i = 1; i < ups.length; i++) expect(ups[i]!.ev.frame).toBeGreaterThan(ups[i - 1]!.ev.frame);
  });

  it('a grenade come to rest is told once with an exact-zero velocity under the velocity\'s own policy (FUN_003c8f50 zeroes it; the copy\'s "at rest", FUN_003c7060)', () => {
    const s = roomWith([0, 0, 2000]);
    const g = s.throwM67([0, 2, 0], [10, 0, 0], 9203);
    for (let i = 0; i < 150 && g.state === 'flight'; i++) s.step();
    expect(g.state).toBe('rest');
    s.step(10);
    const rests = s.clients.get(1)!.updates(9203).filter((u) => u.ev.velocity !== undefined && u.ev.velocity.every((v) => v === 0));
    expect(rests.length).toBe(1);
    expect(rests[0]!.ev.state).toBeUndefined();          // the original has no rest state on the wire: its velocity's zero
  });

  it('the burst is told to every page, the thrower\'s included, with the room\'s blast point (state 2 with the position)', () => {
    const s = roomWith([0, 0, 2000]);
    const g = s.throwM67([0, 2, 0], [10, 0, 0], 9204);
    let at: V3 | null = null;
    for (let i = 0; i < 260 && g.state !== 'removed'; i++) {
      const was: V3 = [g.pos[0], g.pos[1], g.pos[2]];
      s.step();
      if (!at && g.state !== 'flight' && g.state !== 'rest') at = was;
    }
    for (const id of [1, 2, 3]) {
      const burst = s.clients.get(id)!.updates(9204).filter((u) => u.ev.state === 'detonated');
      expect(burst.length, `seat ${id}`).toBe(1);
      expect(burst[0]!.ev.pos).toBeDefined();
      const p = burst[0]!.ev.pos!;
      expect(Math.hypot(p[0] - g.pos[0], p[1] - g.pos[1], p[2] - g.pos[2])).toBeLessThan(1e-6);
    }
  });
});
