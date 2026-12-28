// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { Euler, Quaternion } from 'three';
import { MOTION, type CollisionOwner, type EffectOp, type EffectProgram, type GridParams, type ObjectMotion, type WorldPoly } from '@s2u/scene';
import { groundGrid, packGround } from '../src/mover';
import { bareMeta, DEBRIS_BOX_READING, DEBRIS_SETUP_ROTATION_READING, DEBRIS_WORLD_CHILD_READING, SCENE_NODE_MOTION_PLACEHOLDER, quatOfMatrix, WorldState } from '../src/worldState';
import { boxHeight, eulerYXZ, quatYXZ } from '../src/motionWorld';
import { normalize, quatMul } from '../src/cameraEffects';

/**
 * LATER 1952 batch 5 (R366 (a); reading, pending review): a death's command 21 FLIGHT of a placed node flies on a page's
 * run (`WorldState.flightBegin`) as r0004's begin `FUN_00263200` and tick `FUN_00261ee0` fly it (`@s2u/scene`
 * `effectMotion.ts`), against the page's hull, in the world (the part a world child, DEBRIS_WORLD_CHILD_READING); the
 * room's runs and a display run do not (SCENE_NODE_MOTION_PLACEHOLDER). A hand-built map: a floor at y 0 from -10 to 10.
 */

const flight = (flags: number, over: Partial<ObjectMotion> = {}): ObjectMotion => ({
  flags, node: 1, frame: 0,
  launch: { azimuth: 0, zenith: 0, speed: 0, accel: 0 }, range: { azimuth: 0, zenith: 0, speed: 0, accel: 0 },
  direction: [0, 0, 0], gravityScale: 1, terminal: 0, callerVelocity: 0, bounce: 0.3, tolerance: 0.1, lifetime: 3, refSpeed: 0,
  sound: null, tumble: null, angular: null, materials: [], fixedVelocity: [0, 0, 0], fixedAccel: [0, 0, 0], extra: null, sequence: null,
  euler: [0, 0, 0], ...over,
});
const FALL = MOTION.LIFETIME | MOTION.TERMINAL | MOTION.FIXED_LAUNCH | MOTION.FLOOR_PROBE;
const at = (t: [number, number, number]): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, t[0], t[1], t[2], 1];

/** `worldmodel/parts` (world offset `parent`) holding `worldmodel/parts/part` (own (0, 5, 0), a 1 x 2 x 1 box). */
function world(ops: EffectOp[], parent: [number, number, number] = [0, 0, 0], o: { turn?: number[]; own?: WorldPoly[]; framed?: boolean; ref?: number[]; scale?: number } = {}) {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
  const poly: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-10, 0, 10, 10, 0, 10, 10, 0, -10, -10, 0, -10]),
  };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor', first: 0, count: 1, flags: 0x1001 }];
  for (const [k, q] of (o.own ?? []).entries()) owners.push({ modelName: 'worldmodel', path: q.path, first: 1 + k, count: 1, flags: 0x1001 });
  const ground = packGround(params, [poly, ...(o.own ?? [])], owners);
  // The part's world matrix: own (0, 5, 0) through the parent's 3x3 `turn` (rows; identity by default), plus `parent`.
  const k = o.scale ?? 1;
  const R = (o.turn ?? [1, 0, 0, 0, 1, 0, 0, 0, 1]).map((v) => v * k);
  const own = [k, 0, 0, 0, 0, k, 0, 0, 0, 0, k, 0, 0, 5, 0, 1];
  const Rp = o.turn ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];                  // the parent's own turn places the part's (0, 5, 0)
  const partWorld = [R[0]!, R[1]!, R[2]!, 0, R[3]!, R[4]!, R[5]!, 0, R[6]!, R[7]!, R[8]!, 0,
    5 * Rp[3]! + parent[0], 5 * Rp[4]! + parent[1], 5 * Rp[5]! + parent[2], 1];
  const program: EffectProgram = {
    name: 'part_fly', root: 0, flags: 0x22, nodes: ['NA', 'part', 'syn', 'base'],
    sequences: [{ name: 's', activation: 1, ops }] as EffectProgram['sequences'],
  };
  const paths = ['worldmodel', 'worldmodel/floor', 'worldmodel/parts', 'worldmodel/parts/part', 'worldmodel/base'];
  const P = 'worldmodel/parts/part';
  const meta = {
    ...bareMeta('SYN'),
    instances: paths.map((path, id) => ({ id, path, node: path.split('/').pop()!, modelName: 'worldmodel', root: path })),
    scene: { destructibles: [], programs: [{ program, search: [0, 0] as [number, number] }] },
    motion: {
      scrolled: [], frames: new Map([
        ...(o.framed === false ? [] : [[P, { own, world: partWorld, box: [-0.5, -1, -0.5, 0.5, 1, 0.5] }] as const]),
        ...(o.ref ? [['worldmodel/base', { own: o.ref, world: o.ref }] as const] : []),
      ]),
    },
    initial: [],
  };
  meta.instanceByPath = new Map(meta.instances.map((i) => [i.path, i.id]));
  const seen: [string, boolean][] = [];
  const sounds: { name: string; volume: number; at: number[] | null }[] = [];
  const w = new WorldState(meta, ground, groundGrid(ground), {
    visible: (path, on) => { seen.push([path, on]); },
    sound: (name, _path, volume, where) => { sounds.push({ name, volume, at: where }); },
  });
  w.applyInitial();
  w.flightRandom = () => 0.5;
  return { w, program, seen, sounds, P, slots: [null, P, null, 'worldmodel/base'] };
}

const run = (o: ReturnType<typeof world>, extra: { silent?: boolean; display?: boolean; flightPresentation?: boolean } = {}) =>
  o.w.runProgram(o.program, { root: null, nodes: o.slots, caller: null, valve: null, silent: false, ...extra });

describe("command 21's FLIGHT of a placed node on a page's run (LATER 1952 batch 5)", () => {
  it('falls under gravity, lands on the hull and rests at the floor plus the tolerance; the sequence waits for it, then its off follows', () => {
    expect(SCENE_NODE_MOTION_PLACEHOLDER).toBe('pageFlightHullStands');
    const o = world([{ op: 'motion', motion: flight(FALL) }, { op: 'active', node: 1, on: false }]);
    run(o);
    o.w.step(0.1);
    o.w.step(0.1);                                                   // the first tick moves by v0 = 0, then v gains gravity
    expect(o.w.nodePose(o.P)!.translation![1]).toBeLessThan(5);    // falling
    expect(o.seen.filter(([p]) => p === o.P)).toEqual([]);           // the off waits for the flight
    for (let k = 0; k < 40 && o.w.isActive(o.P); k++) o.w.step(0.05);
    // At rest: the floor's y 0 plus the tolerance (0.1 x the box's height 2), M7's snap (D4:L116527-116539).
    expect(o.w.nodePose(o.P)!.translation![1]).toBeCloseTo(0.2, 4);
    expect(o.seen.filter(([p]) => p === o.P).at(-1)).toEqual([o.P, false]);
  });

  // The floor is looked for down the whole column (`FUN_002f18d0`, +-50000: D4:L196302-196308), so a tall piece meets it
  // at its tolerance -- 2 here, more than one tick's fall and a unit -- and is never seen lower.
  it('a tall piece bounces at its tolerance above the floor, never lower, and rests there long before its lifetime', () => {
    const o = world([{ op: 'motion', motion: flight(FALL, { lifetime: 30, bounce: 0.6 }) }, { op: 'active', node: 1, on: false }], [0, 0, 0], { scale: 10 });
    run(o);
    let low = Infinity, t = 0;
    for (; t < 10 && o.w.isActive(o.P); t += 1 / 30) { o.w.step(1 / 30); low = Math.min(low, o.w.nodePose(o.P)?.translation?.[1] ?? Infinity); }
    expect(low).toBeCloseTo(2, 4);                                   // 0.1 x the box's height 20
    expect(o.w.nodePose(o.P)!.translation![1]).toBeCloseTo(2, 4);
    expect(t).toBeLessThan(5);
  });

  it('with no floor at or below it, it is put on the lowest one above, plus the tolerance, and is done (D4:L116493-116539)', () => {
    const o = world([{ op: 'motion', motion: flight(FALL, { lifetime: 30, fixedVelocity: [0, -10, 0] }) }, { op: 'active', node: 1, on: false }], [0, -25, 0]);
    run(o);
    for (let k = 0; k < 5; k++) o.w.step(1 / 30);
    expect(o.w.nodePose(o.P)!.translation![1] - 25).toBeCloseTo(0.2, 4);
    expect(o.w.isActive(o.P)).toBe(false);
  });

  it('of two floors one above the other: the upper one from above it, the lower one from between, and from under both the lowest', () => {
    const upper: WorldPoly = {
      modelName: 'worldmodel', path: 'worldmodel/upper', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
      points: Float32Array.from([-10, 8, 10, 10, 8, 10, 10, 8, -10, -10, 8, -10]),
    };
    // The part starts 5 above its parent; `FUN_002f1b30` D4:L196371-196388, then `FUN_0033b4b0` D4:L241094-241114, D4:L116499-116513.
    for (const [start, floor] of [[20, 8], [6, 0], [-20, 0]] as const) {
      const o = world([{ op: 'motion', motion: flight(FALL, { lifetime: 30, fixedVelocity: [0, -10, 0] }) }, { op: 'active', node: 1, on: false }], [0, start - 5, 0], { own: [upper] });
      run(o);
      for (let k = 0; k < 150 && o.w.isActive(o.P); k++) o.w.step(1 / 30);
      expect(o.w.isActive(o.P), `from ${start}: at rest`).toBe(false);
      expect(o.w.nodePose(o.P)!.translation![1] + start - 5, `from ${start}`).toBeCloseTo(floor + 0.2, 4);
    }
  });

  it('flies the world place and writes back the own translation through the parent (DEBRIS_WORLD_CHILD_READING)', () => {
    expect(DEBRIS_WORLD_CHILD_READING).toBe('flownInTheWorld');
    const o = world([{ op: 'motion', motion: flight(FALL) }], [3, 4, 0]);   // the part's world place (3, 9, 0)
    run(o);
    for (let k = 0; k < 60; k++) o.w.step(0.05);
    const t = o.w.nodePose(o.P)!.translation!;
    expect(t[0]).toBeCloseTo(0, 6);                                  // own x unchanged: no horizontal speed
    expect(t[1] + 4).toBeCloseTo(0.2, 4);                            // its world y on the floor plus the tolerance
  });

  it("a fixed launch flies the file's own velocity (M3) from where the node stands", () => {
    const o = world([{ op: 'motion', motion: flight(MOTION.LIFETIME | MOTION.FIXED_LAUNCH, { fixedVelocity: [2, 0, 0], gravityScale: 0 }) }]);
    run(o);
    o.w.step(0.5);
    const t = o.w.nodePose(o.P)!.translation!;
    expect(t[0]).toBeCloseTo(1, 6);
    expect(t[1]).toBeCloseTo(5, 6);
  });

  it("a bounce under 0x20 plays its material entry's sound at the event's place", () => {
    const o = world([{ op: 'motion', motion: flight(FALL | MOTION.IMPACT_SOUND, {
      fixedVelocity: [0, -20, 0], materials: [{ material: 25, sound: '.PART_LAND', bounce: 0.5, refSpeed: 40, sequence: null }],
    }) }]);
    run(o);
    for (let k = 0; k < 20 && o.sounds.length === 0; k++) o.w.step(0.05);
    expect(o.sounds[0]!.name).toBe('.PART_LAND');
    expect(o.sounds[0]!.volume).toBeGreaterThan(0);
    expect(o.sounds[0]!.volume).toBeLessThanOrEqual(1);
  });

  it("the room's run (silent) and a display run do not fly it: the command ends at once, as before (SCENE_NODE_MOTION_PLACEHOLDER)", () => {
    for (const extra of [{ silent: true }, { display: true }]) {
      const o = world([{ op: 'motion', motion: flight(FALL) }, { op: 'active', node: 1, on: false }]);
      run(o, extra);
      o.w.step(0.05);
      expect(o.w.nodePose(o.P)?.translation ?? null).toBeNull();
    }
  });

  // Protocol 24: an aircraft tree's page run is `display` for its drawn flags only (MP82's `access_part_fly`).
  it("an aircraft tree's page run flies it, though it is a display run", () => {
    const o = world([{ op: 'motion', motion: flight(FALL) }, { op: 'active', node: 1, on: false }]);
    run(o, { display: true, flightPresentation: true });
    for (let k = 0; k < 4; k++) o.w.step(0.05);
    expect(o.w.nodePose(o.P)!.translation![1]).toBeLessThan(5);
  });

  it('roll writes the rotation; a plain flight leaves it (motionWritesRotation, FUN_00332d00)', () => {
    const plain = world([{ op: 'motion', motion: flight(FALL) }]);
    run(plain); plain.w.step(0.05);
    expect(plain.w.nodePose(plain.P)!.rotation).toBeNull();
    const roll = world([{ op: 'motion', motion: flight(MOTION.LIFETIME | MOTION.FIXED_LAUNCH | MOTION.ROLL, {
      fixedVelocity: [0, 0, 4], gravityScale: 0, tumble: { rate: 0.5, accel: 0 } }) }]);
    run(roll); roll.w.step(0.1);                                     // d = (0, 0, 0.4): euler.x += 0.5 x 0.4
    expect(eulerYXZ(roll.w.nodePose(roll.P)!.rotation!)[0]).toBeCloseTo(0.2, 6);
  });
});

describe("batch 5a's review folds (F1-F4)", () => {
  it('F1: under a turned parent the world place flies and the own translation is written back through it (ownOf)', () => {
    const turn = [0, 0, -1, 0, 1, 0, 1, 0, 0];                       // 90 degrees about y: own x onto world -z, own z onto x
    const o = world([{ op: 'motion', motion: flight(MOTION.LIFETIME | MOTION.FIXED_LAUNCH, { fixedVelocity: [2, 0, 0], gravityScale: 0 }) }], [1, 0, 3], { turn });
    run(o);
    o.w.step(0.5);                                                   // the world place (1, 5, 3) moved 1 along world x
    const t = o.w.nodePose(o.P)!.translation!;
    // own t -> world: t x R + (1, 0, 3) (own (0, 5, 0) at world (1, 5, 3)); world x + 1 is own z + 1.
    expect([t[0] * turn[0]! + t[1] * turn[3]! + t[2] * turn[6]! + 1, t[0] * turn[1]! + t[1] * turn[4]! + t[2] * turn[7]!, t[0] * turn[2]! + t[1] * turn[5]! + t[2] * turn[8]! + 3].map((v) => +v.toFixed(9))).toEqual([2, 5, 3]);
    expect(t.map((v) => +v.toFixed(9))).toEqual([0, 5, 1]);
    expect(DEBRIS_WORLD_CHILD_READING).toBe('flownInTheWorld');
    // No set-up ran (no add to the map's root): the rotation is drawn as before (batch 5c, DEBRIS_SETUP_ROTATION_READING).
    expect(DEBRIS_SETUP_ROTATION_READING).toBe('theSetUpRotation');
    expect(o.w.nodePose(o.P)!.rotation).toBeNull();
  });

  it("F2: the node's own polygons are left out of its probes (the tick switches it off around each, D4:L116490-116491)", () => {
    const shelf: WorldPoly = {
      modelName: 'worldmodel', path: 'worldmodel/parts/part', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
      points: Float32Array.from([-2, 4.5, 2, 2, 4.5, 2, 2, 4.5, -2, -2, 4.5, -2]),
    };
    const o = world([{ op: 'motion', motion: flight(FALL) }], [0, 0, 0], { own: [shelf] });
    run(o);
    for (let k = 0; k < 60; k++) o.w.step(0.05);
    expect(o.w.nodePose(o.P)!.translation![1]).toBeCloseTo(0.2, 4);   // through its own shelf, onto the floor
  });

  it('F3: a flight with 0x100 and no roll or tumble turns the node in its own frame (D4:L116798-116812)', () => {
    const o = world([{ op: 'motion', motion: flight(MOTION.LIFETIME | MOTION.FIXED_LAUNCH | MOTION.ANGULAR, {
      fixedVelocity: [1, 0, 0], gravityScale: 0, angular: { w: [0, 1, 0], accel: [0, 0, 0] } }) }]);
    run(o);
    o.w.step(0.5);
    const q = o.w.nodePose(o.P)!.rotation!;
    [0, Math.sin(0.25), 0, Math.cos(0.25)].forEach((v, k) => expect(q[k]).toBeCloseTo(v, 9));
  });

  it('F4: a node the meta frames not is not flown: the command ends at once, the off after it in the same tick', () => {
    const o = world([{ op: 'motion', motion: flight(FALL) }, { op: 'active', node: 1, on: false }], [0, 0, 0], { framed: false });
    run(o);
    o.w.step(0.05);
    expect(o.w.nodePose(o.P)?.translation ?? null).toBeNull();
    expect(o.seen.filter(([p]) => p === o.P).at(-1)).toEqual([o.P, false]);
  });
});

describe("batch 5c: a part-fly's set-up -- delete, rotate, add to the map's root (DEBRIS_SETUP_ROTATION)", () => {
  const turn = [0, 0, -1, 0, 1, 0, 1, 0, 0];                         // the parent: 90 degrees about y
  const turned = [...turn.slice(0, 3), 0, ...turn.slice(3, 6), 0, ...turn.slice(6, 9), 0, 0, 0, 0, 1];
  const tilt = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1];    // the reference: 90 degrees about x
  const still = flight(MOTION.LIFETIME | MOTION.FIXED_LAUNCH, { fixedVelocity: [1, 0, 0], gravityScale: 0 });
  // The drawn world rotation: the parent's (the page keeps the part under it) times the drawn own (`siPoseDelta`).
  const drawnWorld = (o: ReturnType<typeof world>) => normalize(quatMul(quatOfMatrix(turned), o.w.nodePose(o.P)!.rotation!));
  const same = (a: readonly number[], b: readonly number[]) => expect(Math.abs(a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]! + a[3]! * b[3]!)).toBeCloseTo(1, 9);

  it("added to the map's root with no rotate, the part flies with its OWN 3x3 as its world rotation (crate_part_fly)", () => {
    const o = world([{ op: 'deleteChild', parent: 0, child: 1 }, { op: 'addChild', parent: 2, child: 1, flags: 0 }, { op: 'motion', motion: still }], [0, 0, 0], { turn });
    run(o);
    o.w.step(0.1);
    same(drawnWorld(o), [0, 0, 0, 1]);                               // its own 3x3 (identity), not the parent's turn
  });

  it("a rotate (19, flags 0) onto a reference first gives it the reference's world 3x3 (FUN_002642a0; ant_part_fly1)", () => {
    const o = world([{ op: 'deleteChild', parent: 0, child: 1 }, { op: 'rotate', node: 1, ref: 3, flags: 0, xyz: [0, 0, 0] },
      { op: 'addChild', parent: 2, child: 1, flags: 0 }, { op: 'motion', motion: still }], [0, 0, 0], { turn, ref: tilt });
    run(o);
    o.w.step(0.1);
    same(drawnWorld(o), quatOfMatrix(tilt));
  });

  // The review's F3 (F1): the height reads the node's LOCAL 3x3 at the tick's start (D4:L116423-116455, L116432-116434) --
  // the box 1 x 2 x 1 is 2 high upright, 1 high on its side; at rest the node stands the tolerance 0.1 x it above the floor.
  it("F1/F3: a node not made a world child takes its height through its OWN (local) 3x3, not the world one under a tilted parent", () => {
    // The parent at (0, 5, 0) tilted: own y onto world z, own z onto world -y. Upright the box is 2 high (rest 0.2); through
    // the world 3x3 it would be 1 (rest 0.1).
    const o = world([{ op: 'motion', motion: flight(FALL) }], [0, 5, 0], { turn: [1, 0, 0, 0, 0, 1, 0, -1, 0] });
    run(o);
    for (let k = 0; k < 80; k++) o.w.step(0.05);
    const t = o.w.nodePose(o.P)!.translation!;
    expect(-t[2] + 5).toBeCloseTo(0.2, 4);                           // the world y: own z through the tilt, plus the parent's 5
  });
  it("the second review's F1: the height reads the node's raw rows -- an own scale of 2 makes the box 4 high (rests at 0.4)", () => {
    const o = world([{ op: 'motion', motion: flight(FALL) }], [0, 0, 0], { scale: 2 });
    run(o);
    for (let k = 0; k < 80; k++) o.w.step(0.05);
    expect(o.w.nodePose(o.P)!.translation![1]).toBeCloseTo(0.4, 4);
  });
  it("the third review's F1/F2: a world child turned onto a SCALED reference keeps its rows every tick (4 high: rests at 0.4)", () => {
    const big = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1];
    const o = world([{ op: 'deleteChild', parent: 0, child: 1 }, { op: 'rotate', node: 1, ref: 3, flags: 0, xyz: [0, 0, 0] },
      { op: 'addChild', parent: 2, child: 1, flags: 0 }, { op: 'motion', motion: flight(FALL) }], [0, 0, 0], { ref: big });
    run(o);
    for (let k = 0; k < 80; k++) o.w.step(0.05);
    expect(o.w.nodePose(o.P)!.translation![1]).toBeCloseTo(0.4, 4);
  });
  it("F3: a world child turned onto a tilted reference takes its height through that 3x3 (1 high: rests at 0.1)", () => {
    const o = world([{ op: 'deleteChild', parent: 0, child: 1 }, { op: 'rotate', node: 1, ref: 3, flags: 0, xyz: [0, 0, 0] },
      { op: 'addChild', parent: 2, child: 1, flags: 0 }, { op: 'motion', motion: flight(FALL) }], [0, 0, 0], { ref: tilt });
    run(o);
    for (let k = 0; k < 60; k++) o.w.step(0.05);
    // own translation = world place under an unturned parent: y is the world y.
    expect(o.w.nodePose(o.P)!.translation![1]).toBeCloseTo(0.1, 4);
  });

  it("F4: OBJECT_MAKE_WORLDCHILD (destroy_*) keeps the node's world transform: it flies with the world 3x3 it had", () => {
    const o = world([{ op: 'makeWorldChild', node: 1 }, { op: 'motion', motion: still }], [0, 0, 0], { turn });
    run(o);
    o.w.step(0.1);
    same(drawnWorld(o), quatOfMatrix(turned));
  });

  it("not added to the map's root (another parent, or none), the flight is as before: no rotation drawn", () => {
    const o = world([{ op: 'rotate', node: 1, ref: 3, flags: 0, xyz: [0, 0, 0] }, { op: 'addChild', parent: 3, child: 1, flags: 0 }, { op: 'motion', motion: still }], [0, 0, 0], { turn, ref: tilt });
    run(o);
    o.w.step(0.1);
    expect(o.w.nodePose(o.P)!.rotation).toBeNull();
  });
});

describe("the flight's helpers (motionWorld.ts)", () => {
  it("quatYXZ / eulerYXZ are three's 'YXZ' and its inverse (FUN_00325760, FUN_003253c0)", () => {
    const e: [number, number, number] = [0.4, 1.1, -0.5];
    const q = quatYXZ(e), t = new Quaternion().setFromEuler(new Euler(...e, 'YXZ'));
    [t.x, t.y, t.z, t.w].forEach((v, k) => expect(q[k]).toBeCloseTo(v, 12));
    eulerYXZ(q).forEach((v, k) => expect(v).toBeCloseTo(e[k]!, 9));
  });

  it("boxHeight: the box's extent through the node's 3x3, the y's size (D4:L116423-116455); the box the node's own (DEBRIS_BOX_READING)", () => {
    expect(DEBRIS_BOX_READING).toBe('theNodesOwn');
    expect(boxHeight([-0.5, -1, -0.5, 0.5, 1, 0.5], at([0, 0, 0]))).toBeCloseTo(2, 12);
    const tipped = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1];   // y onto z, z onto -y
    expect(boxHeight([-0.5, -1, -3, 0.5, 1, 3], tipped)).toBeCloseTo(6, 12);
  });
});
