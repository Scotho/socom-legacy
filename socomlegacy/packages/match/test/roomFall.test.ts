import { describe, expect, it } from 'vitest';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CollisionOwner, GridParams, SpawnSlot, WorldPoly } from '@s2u/scene';
import { FsAssetSource } from '@s2u/archive/node';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import {
  encodeCommands, fallDamageFraction, groundGrid, DIVE_LANDING_SPEED_FACTOR, loadSimMap, MP_ARMOUR, MP_HEALTH, packGround, PROTOCOL_VERSION,
  Button, probeLiftOf, type Command, type ServerEvent, type SimMap,
} from '../../viewer/src/sim';
import { PART } from '../../viewer/src/net/damage';
import type { Traversal } from '../../viewer/src/traversal';
import type { Walker } from '../../viewer/src/mover';
import { Room, type Conn } from '../src/room';

/**
 * Fall damage in the room (research 151; `FUN_005ac1f0` D:L464866-464960): the room runs every player's mover, so the
 * landing it measures -- its contact speed -- is the one quantity the fall's damage is read from, the same quantity the
 * page sounds the landing by. A landing over the light speed (170.70 a second: a 62-unit fall) takes `max x f` off
 * every part and tells the victim's page (`hurt`, the reaction's part 3 and cause 7: no flinch), one at or over the
 * deadly speed (237.49: 120 units) kills as a fall, and one under takes nothing and tells no one. The page sends nothing
 * for a fall: nothing it could forge. On a synthetic floor, as `roomBlast.test.ts`; and once on Frostfire's own ground
 * (the MP2 fixture), off a ledge found by scanning its collision for walkable edges over a 62-unit drop (research 151 §4).
 */

const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));

const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
};

function map(): SimMap {
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  const ground = packGround(PARAMS, [FLOOR], owners);
  const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
    side, index, position: [x, 0, z], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  const slots = [0, 1, 2, 3].flatMap((i) => [slot(0, i, -400, -200 + i * 50), slot(1, i, 400, -200 + i * 50)]);
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots, respawns: [], notes: [] };
}

/**
 * R4P-104: a ledge -- the side-1 half (x >= `edge`) a floor `height` up, the rest at 0 -- with the Terrorists' slots on
 * the ledge at x 400 facing -x, toward its edge (a test adaptation: synthetic geometry, as `map`).
 */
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

/**
 * C4 (research 151 s10.8): a 30-high box at z -30..0 (its sides appflags 4: a hang), the floor at 0 round it; the
 * Terrorists' slots far off (a test adaptation: synthetic geometry, as `map`).
 */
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
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  const ground = packGround(PARAMS, polys, owners);
  const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
    side, index, position: [x, 0, z], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  const slots = [0, 1, 2, 3].flatMap((i) => [slot(0, i, -400, 400 + i * 50), slot(1, i, 400, 400 + i * 50)]);
  return { stem: 'MP99', name: 'HANG', ground, grid: groundGrid(ground), spawns: null, slots, respawns: [], notes: [] };
}

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  readonly frames: Uint8Array[] = [];
  send(frame: Uint8Array | string): void {
    if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent);
    else this.frames.push(frame);
  }
  close(): void { /* nothing */ }
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] {
    return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[];
  }
}

/** Two players seated (a SEAL and a Terrorist: classic launches at once, the countdown off), stood on the floor. */
function setup(opts: ConstructorParameters<typeof Room>[2] = {}, m: SimMap = map(), warm = 30) {
  let now = 0, seed = 1;
  const room = new Room(m, null, { now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0, ...opts });
  const join = (id: number): Client => {
    const c = new Client();
    room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: `P${id}`, map: 'MP99' }, `10.0.0.${id}`);
    return c;
  };
  const a = join(1), b = join(2);
  /** Every player sends a command at rest -- `walking` holds its stick forward -- and the room steps, `n` times. */
  /** `held` (R4P-104): what player 1's commands carry besides (the dive's prone press, the prone stance held after). */
  const settle = (n = 60, walking: number | null = null, held: Partial<Command> = {}): void => {
    for (let i = 0; i < n; i++) {
      for (const id of [1, 2]) {
        const p = room.player(id);
        if (!p) continue;
        room.binary(id, encodeCommands({ viewTick: room.tick, commands: [{ seq: p.sim.seq + 1, forward: id === walking ? 1 : 0, right: 0, yaw: p.sim.walker.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0, ...(id === 1 ? held : {}) }] }));
      }
      room.step();
      now += 1000 / 60;
    }
  };
  /** (5): `n` room steps in which player 1's link sends nothing (stalled) and player 2 sends a command at rest. */
  const stall = (n: number): void => {
    for (let i = 0; i < n; i++) {
      const q = room.player(2)!;
      room.binary(2, encodeCommands({ viewTick: room.tick, commands: [{ seq: q.sim.seq + 1, forward: 0, right: 0, yaw: q.sim.walker.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 }] }));
      room.step();
      now += 1000 / 60;
    }
  };
  settle(warm);
  for (const c of [a, b]) c.events.length = 0;
  return { room, a, b, settle, stall };
}

/** Lifts player `id` `height` over the floor and lets go: the room's mover falls as a walk-off does (`Walker.setAirborne`). */
function drop(room: Room, id: number, height: number): void {
  const w = room.player(id)!.sim.walker;
  w.state.y += height;
  w.setAirborne(true);
}

describe('C4 in the room: the hang\'s jump-down falls unflagged (research 151 s10.8; one Walker, page and room)', () => {
  it('a seat hangs off a 30 u wall and lets go: the room\'s walker is never lifted on a frame K, and lands on its contact frame', () => {
    const { room } = setup({}, hangMap());
    const p = room.player(1)!, w = p.sim.walker, t = p.sim.moves as Traversal;
    w.place(0, 10, 12);
    const send = (forward: number): void => {
      for (const id of [1, 2]) {
        const q = room.player(id)!;
        room.binary(id, encodeCommands({ viewTick: room.tick, commands: [{ seq: q.sim.seq + 1, forward: id === 1 ? forward : 0, right: 0, yaw: id === 1 ? 0 : q.sim.walker.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 }] }));
      }
      room.step();
    };
    for (let i = 0; i < 120 && t.climbPrompt() === null; i++) send(1);
    expect(t.climbPrompt(), 'the CLIMB offer at the wall').not.toBeNull();
    t.action();
    for (let i = 0; i < 400 && t.state().kind !== 'hang'; i++) send(0);
    expect(t.state().kind, 'hanging').toBe('hang');
    for (let i = 0; i < 30; i++) send(0);
    send(-1);                                                    // the stick back: the let-go
    let lifted = false, dropped = false;
    for (let i = 0; i < 400 && (w.airborne || !dropped); i++) {
      send(0);
      if (t.state().kind === 'hangDropFall') dropped = true;
      if (dropped && w.airborne && Math.abs(w.state.y) < 1e-9) lifted = true;
    }
    expect(dropped, 'the jump-down ran').toBe(true);
    expect(w.airborne).toBe(false);
    expect(lifted, 'no frame-K lift: the jump-down pushes no flagged fall').toBe(false);
  });
});

/** Whether the walker's last tick ended a game frame of its flight (its frame clock's own word; read-only). */
const frameEnded = (w: Walker): boolean => (w as unknown as { airFrameEnded_: boolean }).airFrameEnded_;

/** Player 1's running jump in the room (40 commands of the full stick, the press, 8 at rest), its walker then lifted `lift`. */
function roomJump(lift: number) {
  const s = setup();
  const p = s.room.player(1)!, w = p.sim.walker;
  s.settle(40, 1);
  s.settle(1, 1, { buttons: Button.Jump });
  expect(w.action?.name, 'the running jump\'s launch').toBe('launch');
  s.settle(8);                                                   // past the wind-up
  w.state.y += lift;
  return { ...s, p, w };
}

describe('(1) in the room: the air push waits for the game frame after the launch\'s pop (FUN_00550ef0: D:L418169 before D:L418193)', () => {
  it('a seat\'s running jump whose contact comes on the frame after the launch\'s pop is charged at that frame\'s contact speed, never lifted', () => {
    // The flight with the floor out of reach: the pop's command, each frame's end height and speed.
    const A = roomJump(2000);
    const frames: { at: number; y: number; speed: number }[] = [];
    let pop = -1;
    for (let n = 1; n <= 200; n++) {
      A.settle(1);
      if (pop < 0 && A.w.action?.name !== 'launch') pop = n;
      if (frameEnded(A.w)) frames.push({ at: n, y: A.w.state.y, speed: -A.w.state.vy });
    }
    expect(A.w.airborne).toBe(true);
    const P = frames.findIndex((f) => f.at >= pop);
    expect(P).toBeGreaterThan(0);
    const [fp, fq] = [frames[P]!, frames[P + 1]!];
    // Lifted so that frame P ends over the floor and frame P + 1 under it: the contact AT the pop's next frame.
    const B = roomJump(2000 - (fp.y + fq.y) / 2);
    let lifted = false, landedAt = -1;
    for (let n = 1; n <= 200 && B.w.airborne; n++) {
      B.settle(1);
      if (B.w.airborne && Math.abs(B.w.state.y) < 1e-9) lifted = true;
      if (!B.w.airborne) landedAt = n;
    }
    expect(lifted, 'no frame-K lift in the room\'s walker').toBe(false);
    expect(landedAt, 'landed on the command that ends frame P + 1').toBe(fq.at);
    expect(B.w.landing!.speed, 'charged at the contact frame\'s speed').toBeCloseTo(fq.speed, 6);
    expect(B.w.landing!.cls, 'a flight past the launch: deadly either way').toBe(3);
    expect(B.p.alive).toBe(false);
    expect(B.a.of('kill')).toHaveLength(1);
  });
});

/** `map()`'s floor with a 1 u seam across x 2.5..3.5 (no polygon there): a probe whose column falls in it misses. */
function seamMap(): SimMap {
  const poly = (x0: number, x1: number, path: string): WorldPoly => ({
    modelName: 'worldmodel', path, region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([x0, 0, 1000, x1, 0, 1000, x1, 0, -1000, x0, 0, -1000]),
  });
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 2 }];
  const ground = packGround(PARAMS, [poly(-1000, 2.5, 'worldmodel/west'), poly(3.5, 1000, 'worldmodel/east')], owners);
  return { ...map(), name: 'SEAM', ground, grid: groundGrid(ground) };
}

describe('(2) in the room: a probe miss on the push\'s frame clears that push\'s flag (FUN_005b0420 D:L467096-467097; D4:L508317-508318)', () => {
  it('a seat placed 85 u up with 60 u/s along +x, its first air frame\'s probe in the seam: charged at its contact frame 25 (196.03, f 0.379), not 26', () => {
    const { room, a, settle } = setup({}, seamMap());
    const p = room.player(1)!, w = p.sim.walker;
    expect(w.place(0, 1, 0)).toBe(true);
    w.state.vx = 60; w.state.vz = 0;                             // carried into the air by `takeOff`
    w.state.y += 85;
    w.setAirborne(true);
    settle(3);                                                   // the port's first air frame: three ticks, its probe at x 3
    expect(Math.abs(w.state.x), 'the miss put the body back at the last hit, x 0').toBeLessThan(1e-9);
    let lifted = false;
    for (let i = 0; i < 120 && w.airborne; i++) {
      settle(1);
      if (w.airborne && Math.abs(w.state.y) < 1e-9) lifted = true;
    }
    expect(w.airborne).toBe(false);
    expect(lifted, 'no frame-K lift: the miss cleared the push\'s flag on its own frame').toBe(false);
    expect(w.landing!.speed).toBeCloseTo(25 * 235 * (525 / 15734), 6);
    const f = fallDamageFraction(w.landing!.speed);
    expect(f).toBeCloseTo(0.379, 3);
    MP_HEALTH.forEach((max, i) => expect(p.health.hp[i], `part ${i}`).toBeCloseTo(max * (1 - f), 9));
    expect(a.of('hurt')).toHaveLength(1);
  });
});

describe('(5) in the room: a dropped stretch mid-jump runs the launch out with the body held, so an ORDINARY jump pushes the flagged fall', () => {
  /**
   * The second reader's finding (5) on C105 6a606ee91f (research 151 s10.6's "[b] arms past the apex" and "only flights longer
   * than 2.21 s", qualified in s10.10). The room lays a dropped stretch of a seat's commands with the body held: each
   * command one tick of the mover's clocks (`Walker.elapse` -> `runClocks`, `room.ts` `dropStretch`; HIGH-1, LOW-1, LATER
   * 136), no movement. A stall and a flood whose cut falls just after a running jump's take-off so runs the launch's 2.21 s
   * clip out while the body hangs mid-rise; the next movement ticks find it airborne with neither the launch nor the fall
   * on top and push `Jump fall` with the flag (the airborne branch's rule, D:L466816-466828, D:L466956-466970) while it is
   * still RISING; it then lands a frame after contact (D:L456314-456323, D:L456496-456516), 7.84 u/s more, far under the
   * light speed 170.70: no damage, no class change. The page, which ran those ticks, lands its jump in the launch on contact
   * (its snapshot corrects the room's difference of one frame). The port's netcode, not the original's (it has no dropped
   * commands); the rule applied to the state the drop leaves is the original's.
   */
  it('a seat\'s commands stalled and cut mid-jump: the room pushes the flagged fall while the body rises and lands it a frame after contact, unhurt', () => {
    const { room, a, settle, stall } = setup();
    const p = room.player(1)!, w = p.sim.walker;
    settle(40, 1);
    settle(1, 1, { buttons: Button.Jump });
    expect(w.action?.name, 'the running jump\'s launch').toBe('launch');
    settle(9);                                                    // past the wind-up: the body rises
    expect(w.airborne).toBe(true);
    expect(w.state.vy, 'rising').toBeGreaterThan(0);
    const flagged = (): boolean => (w as unknown as { fleFlag_: boolean }).fleFlag_;
    const pending = (): boolean => (w as unknown as { landPending_: boolean }).landPending_;
    const log: { action: string | undefined; vy: number; y: number; air: boolean; flag: boolean; pending: boolean }[] = [];
    const tick = w.tick.bind(w);
    w.tick = ((input: Parameters<Walker['tick']>[0], dt?: number): void => {
      tick(input, dt);
      log.push({ action: w.action?.name, vy: w.state.vy, y: w.state.y, air: w.airborne, flag: flagged(), pending: pending() });
    }) as Walker['tick'];
    // The link stalls 760 ticks, then the page's 760 commands come at once: the intake keeps 600 and cuts the oldest 160
    // -- the ticks right after the take-off -- which the next step lays as a dropped stretch (`room.takeDrops`' 'cut').
    const from = p.sim.seq;
    stall(760);
    const burst: Command[] = Array.from({ length: 760 }, (_, i) => ({ seq: from + 1 + i, forward: 0, right: 0, yaw: w.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 }));
    for (let i = 0; i < burst.length; i += 16) room.binary(1, encodeCommands({ viewTick: room.tick, commands: burst.slice(i, i + 16) }));
    room.takeDrops();
    stall(1);
    expect(room.takeDrops()?.['command: cut'], 'the cut laid as a dropped stretch').toBe(1);
    for (let i = 0; i < 120 && w.airborne; i++) stall(1);
    expect(w.airborne, 'landed').toBe(false);
    const first = log[0]!;
    expect(first.action, 'the launch ran out in the dropped stretch').not.toBe('launch');
    expect(first.vy, 'the body still rising at the first movement tick after it').toBeGreaterThan(0);
    const pushedRising = log.findIndex((r) => r.action === 'fall' && r.flag && r.vy > 0);
    expect(pushedRising, 'the fall pushed with the flag while the body rose').toBeGreaterThanOrEqual(0);
    const lift = log.findIndex((r) => r.air && r.pending);
    expect(lift, 'a frame-K lift on the floor').toBeGreaterThan(pushedRising);
    const contact = -log[lift]!.vy;
    expect(w.landing!.speed, 'landed a frame after contact: the contact speed + g dt').toBeCloseTo(contact + 235 * (525 / 15734), 6);
    expect(w.landing!.speed, 'under the light speed: no damage').toBeLessThan(170.70);
    expect(w.landing!.cls).toBe(0);
    expect(p.health.hp).toEqual([...MP_HEALTH]);
    expect(a.of('hurt')).toEqual([]);
  });
});

describe('a fall the room measures (research 151; FUN_005ac1f0 D:L464866-464960)', () => {
  it('a landing over the light speed takes max x f off every part and tells the victim\'s page with hurt, part 3 (BODY), no flinch', () => {
    const { room, a, b, settle } = setup();
    const p = room.player(1)!;
    expect(p.alive).toBe(true);
    // sqrt(2 x 235 x 85) = 199.9 a second, between the light and the heavy; the fall steps at the 30 Hz game frame
    // (PF-03, research 208), adding g x dt before it moves the height (`FUN_0059b440`): 25 frames cover 85.03, the
    // contact frame. The placed drop falls under the flag (FALL_FLAG_PLACED_READING 'flagged', LATER 2652; research 151
    // s10.4): it lands on frame 26 at 26 x 235 x 525/15734 = 203.87 a second, f 0.497. *Was* (the port's own law,
    // unflagged): the landing on frame 25, 196.03, f 0.379. R145's measured 75 u (0.381) and 90 u (0.614) rows bracket
    // 85 u around the new value.
    drop(room, 1, 85);
    settle(90);
    const landing = p.sim.walker.landing!;
    expect(landing).not.toBeNull();
    expect(landing.cls).toBe(1);
    expect(landing.speed).toBeCloseTo(26 * 235 * (525 / 15734), 6);
    const f = fallDamageFraction(landing.speed);
    expect(f).toBeGreaterThan(0.49);                     // 0.497 at 203.87
    expect(f).toBeLessThan(0.50);
    MP_HEALTH.forEach((max, i) => expect(p.health.hp[i], `part ${i}`).toBeCloseTo(max * (1 - f), 9));
    expect(p.health.armour).toEqual([...MP_ARMOUR]);
    expect(p.alive).toBe(true);
    const hurt = a.of('hurt');
    expect(hurt).toHaveLength(1);
    expect(hurt[0]!.part).toBe(PART.BODY);
    expect(hurt[0]!.health).toEqual(p.health.hp);
    const s = p.sim.walker.state;
    expect(hurt[0]!.from).toEqual([s.x, s.y, s.z]);
    expect(b.of('hurt')).toEqual([]);                    // another page never learns it
    expect(a.of('flinch')).toEqual([]);                  // cause 7: no flinch (FUN_005a54d0 L461402)
    expect(b.of('flinch')).toEqual([]);
    expect(a.of('kill')).toEqual([]);
  });

  // PF-10 fix round (B1): a fall's damage is a health drop as a round's is (`FUN_005a54d0(actor, 3, 7)` L464954 ->
  // `FUN_005477a0` -> `FUN_00597b00`): the hurt voice plays and the gate closes (`FUN_0053b710` D:L405268-405290). The
  // pages are told, the faller's own too: its page plays the hurt voice of its own type, and its landing adds none
  // (`GameAudio.onLand`; research 205 section 2.2).
  it('a landing that hurts and leaves the faller alive plays one hurt voice on every page (the faller too) and closes the gate', () => {
    const { room, a, b, settle } = setup();
    const p = room.player(1)!;
    drop(room, 1, 85);
    settle(90);
    expect(p.alive).toBe(true);
    expect(b.of('hurtVoice')).toEqual([{ type: 'hurtVoice', id: 1 }]);
    expect(a.of('hurtVoice')).toEqual([{ type: 'hurtVoice', id: 1 }]);
  });

  it('a landing under the light speed takes nothing and sends nothing', () => {
    const { room, a, settle } = setup();
    const p = room.player(1)!;
    drop(room, 1, 50);                                   // sqrt(2 x 235 x 50) = 153.3 a second: under 170.7
    settle(90);
    expect(p.sim.walker.landing).not.toBeNull();
    expect(p.sim.walker.landing!.cls).toBe(0);
    expect(p.health.hp).toEqual([...MP_HEALTH]);
    expect(a.of('hurt')).toEqual([]);
    expect(a.of('kill')).toEqual([]);
  });

  it('a landing at or over the deadly speed kills as a fall: every part 0, "%s falls to their death", a suicide\'s -2', () => {
    const { room, a, b, settle } = setup();
    const p = room.player(1)!;
    drop(room, 1, 130);                                  // sqrt(2 x 235 x 130) = 247.2 a second: over 237.5
    settle(120);
    expect(p.sim.walker.landing!.cls).toBe(3);
    expect(p.health.hp).toEqual([0, 0, 0, 0, 0, 0]);
    expect(p.alive).toBe(false);
    expect(p.score).toBe(-2);
    expect(a.of('hurt')).toHaveLength(1);
    expect(a.of('hurt')[0]!.health).toEqual([0, 0, 0, 0, 0, 0]);
    const kills = a.of('kill');
    expect(kills).toHaveLength(1);
    expect(kills[0]).toMatchObject({ killer: null, victim: 1, weapon: null, how: 'fall', cause: 7 });   // PF-10: a fall's cause
    expect(b.of('kill')).toHaveLength(1);
    // PF-10 (F2): a lethal landing plays no hurt voice -- FUN_005477a0's +0x54 runs only for a body left alive
    // (L412828-412838) -- but the death voice, its gate open (research 205 section 2.2).
    expect(a.of('hurtVoice')).toEqual([]);
    expect(b.of('hurtVoice')).toEqual([]);
    expect(kills[0]).toMatchObject({ voiced: true });
  });

  // FALL-DEATH-LAND (the owner's v0.4.18 report: "when players fall to their death their character just crouches where
  // they fell instead of being a dead body on the ground"). `FUN_005af590` runs the fall's damage `FUN_005ac1f0` FIRST
  // (D:L466656), whose `FUN_005a54d0(actor, 3, 7)` (D:L464954) kills a wounded body; the body's alive bit then clear,
  // the class is forced to 3 (D:L466658-466660), and class 3 pushes `Land forward` in the death state 8, no coin
  // (D:L466663-466664). So a wounded player killed by a light (62-91 units) or a heavy (91-120 units) drop lands as one
  // killed by a deadly drop: `Land forward`, held -- never `Jump land hard` or a hit, and never handed back to the ground.
  for (const [label, height, cls, left] of [['light (class 1)', 85, 1, 0.3], ['heavy (class 2)', 100, 2, 0.5]] as const) {
    it(`a wounded player killed by a ${label} drop lands in Land forward, held, and stays down (D:L466656-466664)`, () => {
      const { room, a, b, settle } = setup();
      const p = room.player(1)!;
      const w = p.sim.walker;
      p.health.hp = MP_HEALTH.map((m) => m * left);              // wounded: this drop's `max x f` takes the rest
      drop(room, 1, height);
      settle(90);
      const landing = w.landing!;
      expect(landing.cls).toBe(cls);                             // the speed's class: the landing's sound (D:L464896-464925)
      expect(fallDamageFraction(landing.speed)).toBeGreaterThan(left);
      expect(p.alive).toBe(false);
      expect(a.of('kill')).toHaveLength(1);
      expect(a.of('kill')[0]).toMatchObject({ victim: 1, how: 'fall', clip: null });   // no clip of its own: its landing is its pose
      expect(b.of('kill')).toHaveLength(1);
      expect(landing.clip).toBe('landDeath');                    // the class forced to 3 by the death (D:L466658-466660)
      expect(w.action?.name).toBe('landDeath');
      expect(w.action!.t).toBe(w.action!.seconds);               // held on its last key
      settle(120, 1);                                            // the stick held: nothing gets the corpse up
      expect(w.action?.name).toBe('landDeath');
      expect(w.action!.t).toBe(w.action!.seconds);
      expect(w.dead).toBe(true);
    });
  }

  it('one landing, one hurt: the ticks after the landing send nothing more, and a second fall is told again', () => {
    const { room, a, settle } = setup();
    const p = room.player(1)!;
    drop(room, 1, 80);
    settle(120);
    expect(a.of('hurt')).toHaveLength(1);
    const after = [...p.health.hp];
    drop(room, 1, 80);
    settle(120);
    expect(a.of('hurt')).toHaveLength(2);
    MP_HEALTH.forEach((max, i) => expect(p.health.hp[i]).toBeLessThan(after[i]!));
    expect(a.of('hurt')[1]!.health).toEqual(p.health.hp);
    expect(a.of('hurt')[1]!.health[PART.BODY]).toBeLessThan(after[PART.BODY]!);
    expect(a.of('hurt')[1]!.health[PART.BODY]).toBeGreaterThan(0);
    expect(p.alive).toBe(true);
    expect(sum(after) - sum(p.health.hp)).toBeGreaterThan(0);
  });

  // R4P-104 (reading, pending review): a knock's landing (`Fall forward` / `Fall backwards` at the contact, r0004
  // 0x5b5a64-0x5b5a88) calls the fall's damage with the PLAIN contact speed (0x5b5aa8-0x5b5aac; the kept +0x1368 at
  // 0x5b5b60-0x5b5b64; r0001 D:L466836, D:L466844). The x 1.2 is the dive's landing's alone (0x585980-0x585994, below).
  it('a blast knock\'s landing is read at its plain contact speed (r0004 0x5b5aa8-0x5b5aac; D:L466836): no x 1.2', () => {
    const { room, a, settle } = setup();
    const p = room.player(1)!;
    const w = p.sim.walker;
    w.state.y += 70;                                     // sqrt(2 x 235 x 70) = 181.4 a second: class 1
    expect(w.knock([0, 0, 0], 'fallForward')).toBe(true);
    settle(120);
    const landing = w.landing!;
    expect(landing.knocked).toBe(true);
    expect(landing.clip).toBe('landDeath');              // `Land forward`, the knock's landing clip (research 85 s12)
    const f = fallDamageFraction(landing.speed);
    expect(f).toBeGreaterThan(0);
    expect(f).toBeLessThan(fallDamageFraction(landing.speed * DIVE_LANDING_SPEED_FACTOR));
    MP_HEALTH.forEach((m, i) => expect(p.health.hp[i], `part ${i}`).toBeCloseTo(m * (1 - f), 9));
    expect(landing.dived).toBe(false);
    expect(a.of('hurt')).toHaveLength(1);
    expect(p.alive).toBe(true);
  });

  // R4P-104 (reading, pending review): the dive's landing (r0004 0x585900, r0001 `FUN_00580360` D:L441912-441950),
  // reached with `dive_to_prone` in play at the contact (r0004 0x5b5ce4-0x5b5cfc; r0001 D:L466908-466914), calls the
  // fall's damage at the contact speed x 1.2 (0x585980-0x585994; D:L441929). The port's dive that leaves an edge ends
  // as the walker's own fall (viewer `traversal.ts`), so the walker carries the dive to that landing (`Landing.dived`).
  // The ledge: 50 units at x 340; the Terrorist (player 1) at x 400 runs 40 commands toward it (to about x 363, at the
  // run's 65 a second) and dives: the dive carries it off the edge and it lands about 157 a second (under the light
  // speed's 170.7; x 1.2 about 188, over it). A walk-off from the same edge lands under the light speed and takes 0.
  it('a dive carried off a 50-unit edge lands at its speed x 1.2 (r0004 0x585980-0x585994; D:L441929); a walk-off from it takes 0', () => {
    const { room, a, settle } = setup({}, ledgeMap(50, 340));
    const p = room.player(1)!;
    const w = p.sim.walker;
    expect(w.state.y).toBe(50);
    settle(40, 1);
    expect((p.sim.moves as Traversal).state().kind).toBe('none');
    settle(1, 1, { buttons: Button.Stance, stance: 2 });
    expect((p.sim.moves as Traversal).state().kind, 'the dive taken').toBe('dive');
    settle(150, null, { stance: 2 });
    expect(w.state.y).toBe(0);
    const landing = w.landing!;
    expect(landing.knocked).toBe(false);
    expect(fallDamageFraction(landing.speed)).toBe(0);   // the plain speed would take nothing
    const f = fallDamageFraction(landing.speed * DIVE_LANDING_SPEED_FACTOR);
    expect(f).toBeGreaterThan(0);
    MP_HEALTH.forEach((m, i) => expect(p.health.hp[i], `part ${i}`).toBeCloseTo(m * (1 - f), 9));
    expect(landing.dived).toBe(true);
    expect(a.of('hurt')).toHaveLength(1);
    expect(p.alive).toBe(true);

    const off = setup({}, ledgeMap(50, 340));
    const q = off.room.player(1)!;
    off.settle(150, 1);                                  // walked straight off the same edge
    expect(q.sim.walker.state.y).toBe(0);
    expect(q.sim.walker.landing!.dived).toBe(false);
    expect(fallDamageFraction(q.sim.walker.landing!.speed)).toBe(0);
    expect(q.health.hp).toEqual([...MP_HEALTH]);
    expect(off.a.of('hurt')).toEqual([]);
  });

  // R4P-104: r0004's online spare (0x5b2168-0x5b21a4) keys on the controller's class (`CSealCtrlAi`), and the port's CPU
  // seats are its own adaptation (`MATCH_BOT_FALL_ADAPTATION`, AS-09): a seat with `sim.ai` set takes fall damage as a
  // player does. A pin, green before the change, that must stay green: the spare never keys on `sim.ai`.
  it('a match bot (sim.ai) takes fall damage as a player: 85 units take max x f, 130 kill as a fall (MATCH_BOT_FALL_ADAPTATION)', () => {
    const { room, a, settle } = setup();
    const p = room.player(1)!;
    p.sim.ai = true;
    drop(room, 1, 85);
    settle(90);
    const f = fallDamageFraction(p.sim.walker.landing!.speed);
    expect(f).toBeGreaterThan(0.49);                     // the placed drop's flagged landing, as above (was 0.37-0.39)
    expect(f).toBeLessThan(0.50);
    MP_HEALTH.forEach((m, i) => expect(p.health.hp[i], `part ${i}`).toBeCloseTo(m * (1 - f), 9));
    expect(a.of('hurt')).toHaveLength(1);
    const deadly = setup();
    const q = deadly.room.player(1)!;
    q.sim.ai = true;
    drop(deadly.room, 1, 130);
    deadly.settle(120);
    expect(q.alive).toBe(false);
    expect(deadly.a.of('kill')[0]).toMatchObject({ killer: null, victim: 1, how: 'fall', cause: 7 });
  });

  // R4P-104: r0004's landing runs when the mission's wait (+0x108, set to 10.0 at its open) is out OR in a network game
  // (0x5b52d8-0x5b5300; r0001 D:L466654 has the wait alone): online there is no 10-second grace. A pin, green before the
  // change, that must stay green: the room's first ticks land and hurt as any other.
  it('no grace online (r0004 0x5b52d8-0x5b5300): a drop of 85 at the round\'s first tick takes max x f', () => {
    const { room, a, settle } = setup({}, map(), 0);
    const p = room.player(1)!;
    expect(room.tick).toBe(0);
    drop(room, 1, 85);
    settle(90);
    const f = fallDamageFraction(p.sim.walker.landing!.speed);
    expect(f).toBeGreaterThan(0.37);
    MP_HEALTH.forEach((m, i) => expect(p.health.hp[i], `part ${i}`).toBeCloseTo(m * (1 - f), 9));
    expect(a.of('hurt')).toHaveLength(1);
  });

  it('with the combat report on, the fall is reported to the faller alone: request fall, applied, the player its own attacker', () => {
    const { room, a, b, settle } = setup({ combatReport: true });
    const p = room.player(1)!;
    drop(room, 1, 90);
    settle(90);
    const reports = a.of('combat');
    expect(reports).toHaveLength(1);
    const r = reports[0]!;
    expect(r).toMatchObject({ request: 'fall', status: 'applied', reason: null, weapon: null, part: PART.BODY, killed: false, selfDamage: true, friendlyFire: false });
    expect(r.attacker).toEqual({ id: 1, team: p.team });
    expect(r.target).toEqual({ id: 1, team: p.team });
    expect(r.healthBefore).toEqual([...MP_HEALTH]);
    expect(r.healthAfter).toEqual(p.health.hp);
    expect(r.armourBefore).toEqual([...MP_ARMOUR]);
    expect(r.damageApplied).toBeCloseTo(MP_HEALTH.reduce((n, m) => n + m, 0) - p.health.hp.reduce((n, h) => n + h, 0), 9);
    expect(r.rawDamage).toBeCloseTo(r.damageApplied, 9);   // no armour in the step: the raw damage is what was taken
    expect(r.distance).toBeNull();
    expect(r.point).toEqual(a.of('hurt')[0]!.from);        // the feet at the landing (the hit clip's root motion moves them after)
    expect(r.point![1]).toBe(0);                           // on the floor
    expect(b.of('combat')).toEqual([]);
  });
});

describe('a fall on Frostfire (the MP2 fixture; research 151 §4)', () => {
  const MP2 = fixture('RUN/MP2.ZDB');
  // The ledge: the 202 level's west edge at x ~525, z 885-1065, over the 100 floor (a scan of the fixture's collision
  // for walkable edges over a 62-unit drop, 2026-10-03). A SEAL at (531, 202, 905) walking west leaves it at the 15th
  // tick and lands 102 lower at sqrt(2 x 235 x 102) = 219.0 (+ the tick's g x dt): class 2, between the heavy and the deadly.
  it.skipIf(!MP2)(`walking west off the 202 level at (531, 905) falls 102 onto the 100 floor: the room takes max x f and tells the page (${MP2 ? 'MP2' : FIXTURES_ABSENT})`, async () => {
    const m = await loadSimMap(new FsAssetSource(FIXTURES), 'RUN/MP2.ZDB');
    const { room, a, b, settle } = setup({}, m);
    const p = room.player(1)!;
    const w = p.sim.walker;
    expect(w.place(531, 202 + probeLiftOf('stand'), 905)).toBe(true);
    expect(w.state.y).toBe(202);
    w.state.yaw = 90;                                    // `Pose.yaw` faces (-sin yaw, -cos yaw): 90 degrees is -x, west
    settle(120, 1);
    expect(w.state.y).toBe(100);
    expect(w.state.x).toBeLessThan(525);
    const landing = w.landing!;
    expect(landing.cls).toBe(2);
    // FLE-1 (2026-11-19; research 151 s8, `LANDING_FRAME_READING`): the walk-off lands a game frame after the frame that
    // reaches the floor, handing (K + 1) g dt -- 102 under 235 is reached on frame K = 28 (28 x 29 / 2 x g dt^2 = 106.2), so
    // 29 g dt = 227.40 (was: under 223, the contact frame's sqrt(2 x 235 x 102) + one tick's g dt).
    expect(landing.speed).toBeCloseTo(29 * 235 * (525 / 15734), 6);
    const f = fallDamageFraction(landing.speed);
    // FLE-1: at 227.40 (29 steps) the fraction is 0.849 (was 0.72-0.79 at the contact frame's speed); still alive.
    expect(f).toBeGreaterThan(0.84);
    expect(f).toBeLessThan(0.86);
    MP_HEALTH.forEach((max, i) => expect(p.health.hp[i], `part ${i}`).toBeCloseTo(max * (1 - f), 9));
    expect(p.alive).toBe(true);
    const hurt = a.of('hurt');
    expect(hurt).toHaveLength(1);
    expect(hurt[0]!.part).toBe(PART.BODY);
    expect(hurt[0]!.health).toEqual(p.health.hp);
    expect(hurt[0]!.from[1]).toBe(100);
    expect(b.of('hurt')).toEqual([]);
    expect(a.of('kill')).toEqual([]);
  });
});

function sum(hp: readonly number[]): number { return hp.reduce((n, h) => n + h, 0); }
