import { describe, expect, it } from 'vitest';
import { launchGrenade, M67, type CollisionOwner, type Grenade, type GridParams, type SpawnSlot, type WorldPoly } from '@s2u/scene';
import { groundGrid, packGround, PROTOCOL_VERSION, TICK_HZ, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import { Room, type Conn } from '../src/room';

/**
 * FIX A of LATER 1619, the room's side (research 458 s1 row 10, s3): the room's flight of a hand grenade meets the bodies
 * it passes and bounces off them, and deals them no damage -- as the page's flight does since FIX A's page side
 * (`GrenadeSource.bodies`, `rayBodyFace`).
 *
 * The original (r0004): the flight's query tests SEALs (the DiIntersect ctor D4:L201043, the character bit
 * D4:L195737-195738), the thrower passed over; a PERSON hit sends a category-'y' round to HandleBounce (`FUN_003eb0e0`),
 * which reflects it with PERSON's ELASTICITY_COEFF and undoes the damping under 5 u/s (D4:L345466-345479); OnWeaponHit
 * (`FUN_005b2360` D4:L506112-506115) returns before HandleDamage for an undetonated hand grenade, so the M67's
 * ImpactDamage 0.2 is never dealt to a body. Captures of the original: GRENADE-RANGE-r0004 (hub 932b9b73: a grenade on a
 * head turns, slows, rests beside the body; the struck one's health stays 1.0) and GRENADE-CONTACT-NORMAL(-B)-r0004
 * (34bed4c5, 9ee39066: a pure reflection at x0.2258 about the struck bone box's face).
 *
 * The room before FIX A cast bodies only for a round that goes off on impact (`flyFrame`: `record.impact`), so a hand
 * grenade thrown at a body passed through it while the page's drawn copy bounced. Not held here (the review's F3):
 * the entered face against posed boxes -- these bodies are the stand-in capsules, for which `rayBodyFace` gives the ray
 * reversed; `viewer/test/grenadeBodyBounce.test.ts` holds the face.
 */

type V3 = [number, number, number];

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void {}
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

/** Seat 1 (the thrower) parked far off; seat 2 standing at `target`. `throwM67` puts seat 1's M67 in the air. */
function roomWith(target: V3) {
  let now = 0, seed = 1;
  const room = new Room(flatMap(), null, { now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0, roundSeconds: 60 });
  for (const id of [1, 2]) room.hello(id, new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: `p${id}`, map: 'MP98' }, `10.0.0.${id}`);
  room.step();
  const step = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      room.player(1)!.sim.walker.place(-600, 0, 400);
      room.player(2)!.sim.walker.place(...target);
      now += 1000 / TICK_HZ;
      room.step();
    }
  };
  step(10);
  const flying = (room as unknown as { flying: Flying[] }).flying;
  const throwM67 = (from: V3, vel: V3): Grenade => {
    const g = launchGrenade(from, vel, M67);
    flying.push({ owner: room.player(1)!, name: 'M67', kind: 'M67', g, pid: 9101 });
    return g;
  };
  return { room, step, throwM67 };
}

describe('FIX A (LATER 1619), the room: a hand grenade bounces off a body and deals it no damage (FUN_003eb0e0, FUN_005b2360)', () => {
  it('a level M67 at a standing body\'s chest turns back off it instead of passing through', () => {
    const s = roomWith([0, 0, 0]);
    expect(s.room.player(2)!.alive).toBe(true);
    const g = s.throwM67([-60, 12, 0], [200, 0, 0]);
    for (let i = 0; i < 40 && g.vel[0] > 0 && g.state === 'flight'; i++) s.step();
    expect(g.vel[0]).toBeLessThan(0);              // reflected off the PERSON face it entered
    expect(g.pos[0]).toBeLessThan(0);              // still on the thrower's side of the body
  });

  // A guard as much as a red: today no contact happens at all; after the room casts bodies it must still deal none.
  it('the contact deals the struck body nothing: its health is untouched (ImpactDamage 0.2 is never dealt to a body)', () => {
    const s = roomWith([0, 0, 0]);
    const q = s.room.player(2)!;
    const before = [...q.health.hp], armour = [...q.health.armour];
    const g = s.throwM67([-60, 12, 0], [200, 0, 0]);
    for (let i = 0; i < 20 && g.state === 'flight'; i++) s.step();
    expect(g.state).not.toBe('removed');           // the fuse has not run out: any change is the contact's
    expect([...q.health.hp]).toEqual(before);
    expect([...q.health.armour]).toEqual(armour);
    expect(q.alive).toBe(true);
  });

  it('the thrower\'s own body is passed over: an M67 thrown through the thrower from outside it flies on', () => {
    const s = roomWith([0, 0, 0]);
    // 20 u short of seat 1's body at (-600, 0, 400), aimed through it along +z at its chest (the review's F2: from outside).
    const g = launchGrenade([-600, 12, 380], [0, 0, 200], M67);
    (s.room as unknown as { flying: Flying[] }).flying.push({ owner: s.room.player(1)!, name: 'M67', kind: 'M67', g, pid: 9102 });
    for (let i = 0; i < 60 && g.pos[2] < 420 && g.state === 'flight'; i++) s.step();
    expect(g.vel[2]).toBeGreaterThan(0);
    expect(g.pos[2]).toBeGreaterThan(420);          // through and past the thrower's own body
  });

  it('a launched bouncing round (not class \'y\': a smoke round, id 0xac) keeps the hull: no body met (the review\'s F1)', () => {
    const s = roomWith([0, 0, 0]);
    const g = launchGrenade([-60, 12, 0], [200, 0, 0], { ...M67, id: 0xac });
    (s.room as unknown as { flying: Flying[] }).flying.push({ owner: s.room.player(1)!, name: 'M203 smoke', kind: 'M67', g, pid: 9103 });
    for (let i = 0; i < 40 && g.pos[0] < 20 && g.state === 'flight'; i++) s.step();
    expect(g.pos[0]).toBeGreaterThan(0);            // passed through: its body contact unread, as before FIX A
  });
});
