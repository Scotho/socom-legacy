import { describe, expect, it } from 'vitest';
import type { CollisionOwner, GridParams, SpawnSlot, WorldPoly } from '@s2u/scene';
import {
  encodeCommands, fallDamageFraction, groundGrid, DIVE_LANDING_SPEED_FACTOR, packGround, PROTOCOL_VERSION, Button,
  type Command, type ServerEvent, type SimMap,
} from '../../viewer/src/sim';
import type { Traversal } from '../../viewer/src/traversal';
import { Room, type Conn } from '../src/room';

/**
 * LATER 1816, F-A of the second reader on 462267b676 (simulation track; reading, pending review): a dive landing that
 * KILLS. Since #1110 the dive stays current on the floor after the landing (it bleeds and ends at rest), so the room's
 * fall kill (`fallDamage` -> `kill` -> `releaseMove`) found a move under way and released it: `Walker.setAirborne(true)`
 * on a body on the floor took off afresh -- `Land forward` ended, `Jump fall` pushed -- and the corpse landed again a tick
 * later in `land`, standing. The original's fatal dive landing is `FUN_00580360`'s dead branch: it pops the stack (the
 * dive with it) and pushes the death clip (D:L441930-441946); the body never leaves the floor.
 *
 * The room as `roomFall.test.ts` drives it: a ledge 100 units up at x 340 (the x 1.2 landing over the deadly speed), the
 * Terrorist (player 1) runs 40 commands toward it and dives off (the prone press, then prone held). Synthetic geometry.
 */

const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };

function ledgeMap(height: number, edge: number): SimMap {
  const poly = (x0: number, x1: number, y: number, path: string): WorldPoly => ({
    modelName: 'worldmodel', path, region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([x0, y, -1000, x1, y, -1000, x1, y, 1000, x0, y, 1000]),
  });
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 2 }];
  const ground = packGround(PARAMS, [poly(edge, 1000, height, 'worldmodel/ledge'), poly(-1000, edge, 0, 'worldmodel/floor')], owners);
  const slot = (side: 0 | 1, index: number, x: number, y: number, z: number): SpawnSlot => ({
    side, index, position: [x, y, z], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  const slots = [0, 1, 2, 3].flatMap((i) => [slot(0, i, -400, 0, -200 + i * 50), slot(1, i, 400, height, -200 + i * 50)]);
  return { stem: 'MP99', name: 'LEDGE', ground, grid: groundGrid(ground), spawns: null, slots, respawns: [], notes: [] };
}

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* nothing */ }
}

/** Two players seated, classic at once; `step` sends each a command (player 1's with `held`) and steps the room once. */
function setup(m: SimMap) {
  let now = 0, seed = 1;
  const room = new Room(m, null, { now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0 });
  for (const id of [1, 2]) room.hello(id, new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: `P${id}`, map: 'MP99' }, `10.0.0.${id}`);
  const step = (walking: number | null = null, held: Partial<Command> = {}): void => {
    for (const id of [1, 2]) {
      const p = room.player(id);
      if (!p) continue;
      room.binary(id, encodeCommands({ viewTick: room.tick, commands: [{ seq: p.sim.seq + 1, forward: id === walking ? 1 : 0, right: 0, yaw: p.sim.walker.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0, ...(id === 1 ? held : {}) }] }));
    }
    room.step();
    now += 1000 / 60;
  };
  for (let i = 0; i < 30; i++) step();
  return { room, step };
}

describe('LATER 1816 F-A: a fatal dive landing in the room leaves the corpse on the floor, in its death landing', () => {
  it('a dive off a 100-unit edge, killed by its x 1.2 landing (the room\'s fall kill): never in the air again, `Land forward` kept, no second landing', () => {
    const { room, step } = setup(ledgeMap(100, 340));
    const p = room.player(1)!;
    const w = p.sim.walker;
    for (let i = 0; i < 40; i++) step(1);
    step(1, { buttons: Button.Stance, stance: 2 });
    expect((p.sim.moves as Traversal).state().kind, 'the dive taken').toBe('dive');
    // Step to the death: the landing and the room's fall kill are one step (the room reads the landing after the move).
    for (let i = 0; i < 300 && p.alive; i++) step(null, { stance: 2 });
    expect(p.alive, 'the room killed it as a fall').toBe(false);
    expect(w.airborne, 'the kill did not put the corpse back in the air').toBe(false);
    const landing = w.landing;
    expect([w.action?.name, landing?.clip, w.stance], "the dive's dead branch -- not a second landing's clip, stood").toEqual(['landDeath', 'landDeath', 'prone']);
    expect(landing?.dived, "the dive's landing").toBe(true);
    expect(fallDamageFraction(landing!.speed * DIVE_LANDING_SPEED_FACTOR), 'deadly at x 1.2').toBe(1);
    expect(w.state.y, 'on the floor').toBe(0);
    let airborne = 0;
    const actions = new Set<string>();
    for (let i = 0; i < 120; i++) { step(null, { stance: 2 }); if (w.airborne) airborne++; actions.add(w.action?.name ?? 'none'); }
    expect(airborne, 'the corpse never leaves the floor').toBe(0);
    expect(w.landing, 'no second landing').toBe(landing);
    expect([...actions], 'the death landing held').toEqual(['landDeath']);
    expect(w.stance, 'not stood up').not.toBe('stand');
  });
});

/** C4's hang box (`roomFall.test.ts` `hangMap`): a 30-high box at z -30..0, its sides a hang, the floor at 0 round it. */
function hangMap(): SimMap {
  const quad = (pts: number[], ditype: number, appflags = 0): WorldPoly => ({
    modelName: 'worldmodel', path: 'worldmodel/q', region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags, points: Float32Array.from(pts),
  });
  const floor = (x0: number, z0: number, x1: number, z1: number, y: number): WorldPoly => quad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], 3);
  const h = 30, x0 = -10, z0 = -30, x1 = 10, z1 = 0;
  const polys = [
    floor(-1000, -1000, 1000, 1000, 0),
    quad([x0, 0, z1, x1, 0, z1, x1, h, z1, x0, h, z1], 2, 4), quad([x0, 0, z0, x1, 0, z0, x1, h, z0, x0, h, z0], 2, 4),
    quad([x0, 0, z0, x0, 0, z1, x0, h, z1, x0, h, z0], 2, 4), quad([x1, 0, z0, x1, 0, z1, x1, h, z1, x1, h, z0], 2, 4),
    floor(x0, z0, x1, z1, h),
  ];
  const owners: CollisionOwner[] = polys.map((q, i) => ({ modelName: q.modelName, path: `${q.path}${i}`, first: i, count: 1 }));
  const ground = packGround(PARAMS, polys, owners);
  const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
    side, index, position: [x, 0, z], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  const slots = [0, 1, 2, 3].flatMap((i) => [slot(0, i, -400, 400 + i * 50), slot(1, i, 400, 400 + i * 50)]);
  return { stem: 'MP99', name: 'HANG', ground, grid: groundGrid(ground), spawns: null, slots, respawns: [], notes: [] };
}

/**
 * The first reader on 462267b676, L1 (reading, pending review): the kept flight of F1 holds for the other move whose body
 * the walker's own fall carries -- the hang's jump-down (`hangDropFall`, the traversal busy, the walker in the air). The
 * death writes no flight (`FUN_005a2490` D:L459768-459817) and the jump-down's entry has no end handler to write one
 * (`FUN_00589aa0` D:L446479-446728, the first reader's re-read). Pinned so a narrowing of the keep to dives is red.
 * Player 1 hangs off C4's box, lets go, and is killed 6 ticks into the fall by `Room.kill`'s own lines; the corpse keeps
 * its fall speed and lands on the living drop's contact tick.
 */
describe("LATER 1816, the first reader's L1: a death in the hang's jump-down fall keeps its flight", () => {
  /** Hangs player 1 off the box, lets go, and steps until the drop has been `n` ticks in the air. */
  function dropping(n: number) {
    const { room, step } = setup(hangMap());
    const p = room.player(1)!, w = p.sim.walker, t = p.sim.moves as Traversal;
    w.place(0, 10, 12);
    const send = (forward: number): void => step(forward === 0 ? null : 1, { yaw: 0, ...(forward < 0 ? { forward } : {}) });   // facing the box (-z)
    for (let i = 0; i < 120 && t.climbPrompt() === null; i++) send(1);
    expect(t.climbPrompt(), 'the CLIMB offer at the wall').not.toBeNull();
    t.action();
    for (let i = 0; i < 400 && t.state().kind !== 'hang'; i++) send(0);
    expect(t.state().kind, 'hanging').toBe('hang');
    for (let i = 0; i < 30; i++) send(0);
    send(-1);                                                    // the stick back: the let-go
    let air = 0;
    for (let i = 0; i < 400 && air < n; i++) { send(0); if (t.state().kind === 'hangDropFall' && w.airborne) air++; }
    expect(air, 'in the jump-down\'s fall').toBe(n);
    return { room, step, p, w, t };
  }
  const toLanding = (w: { airborne: boolean }, step: () => void): number => { let k = 0; while (w.airborne && k < 400) { step(); k++; } return k; };
  const still = (step: (walking: number | null, held: Partial<Command>) => void) => (): void => step(null, { yaw: 0 });

  it('killed 6 ticks into the drop (Room.kill): still in the air, the fall speed kept, landing on the living drop\'s contact tick', () => {
    const alive = dropping(6);
    const ref = toLanding(alive.w, still(alive.step));
    const { room, step, p, w } = dropping(6);
    const vyAt = w.state.vy;
    expect(vyAt, 'falling').toBeLessThan(0);
    type Seat = NonNullable<ReturnType<Room['player']>>;
    (room as unknown as { kill(v: Seat, k: Seat | null, weapon: string | null, how: 'fall', cause: number): void }).kill(p, null, null, 'fall', 0xfd);   // Room.kill's own lines
    expect(p.alive).toBe(false);
    expect(w.airborne, 'still in the air').toBe(true);
    expect(w.state.vy, 'the fall speed kept at the death').toBe(vyAt);
    expect(toLanding(w, still(step)), "the living drop's contact tick").toBe(ref);
  });
});
