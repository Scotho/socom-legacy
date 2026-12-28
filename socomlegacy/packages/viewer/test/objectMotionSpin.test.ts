// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { MOTION, type CollisionOwner, type EffectOp, type EffectProgram, type GridParams, type ObjectMotion, type WorldPoly } from '@s2u/scene';
import { groundGrid, packGround } from '../src/mover';
import { mul16, siPoseDelta } from '../src/siScriptPose';
import { bareMeta, quatOfMatrix, WorldState } from '../src/worldState';
import { Matrix4, Quaternion } from 'three';
import { CRANE_SWING_NODE_READING } from '../src/cranes';

/**
 * OBJECT-MOTION SPIN (R364; reading, pending review: pilot/reads/object-motion-read.md and its fresh Fable re-read): zAnim
 * command 21 with flag 0x100 (ANGULAR) and no launch turns its node in the node's OWN frame each tick -- r0004 tick
 * `FUN_00261ee0` D4:L116798-116812: d = wWork x step; q = normalize(q_node (x) (qY(d.y) (x) qX(d.x) (x) qZ(d.z)))
 * (`FUN_00324700` called (d.y, d.x, d.z), `FUN_00324460`), the 3x3 rewritten, the translation kept; then wWork += accel x
 * step. The begin (`FUN_00263200` D4:L117431-117435) seeds wWork = w. Flag 0x1: done at the lifetime, the last step cut to
 * it (D4:L116403-116410), the rotation kept; without it never done (D4:L116411-116413) -- the sequence holds. A node not
 * placed: done at once (D4:L116400-116402). A hand-built map; the disc's are `objectMotionCensus.test.ts`.
 */

const motion = (flags: number, node: number, w: [number, number, number], lifetime = 0, accel: [number, number, number] = [0, 0, 0]): ObjectMotion => ({
  flags, node, frame: 0,
  launch: { azimuth: 0, zenith: 0, speed: 0, accel: 0 }, range: { azimuth: 0, zenith: 0, speed: 0, accel: 0 },
  direction: [0, 0, 0], gravityScale: 0, terminal: 0, callerVelocity: 0, bounce: 0, tolerance: 0, lifetime, refSpeed: 0,
  sound: null, tumble: null, angular: { w, accel }, materials: [], fixedVelocity: [0, 0, 0], fixedAccel: [0, 0, 0], extra: null, sequence: null, euler: [0, 0, 0],
});

const at = (t: [number, number, number]): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, t[0], t[1], t[2], 1];

/** A world with `worldmodel/heli` (rest at (100, 0, 0)) holding `worldmodel/heli/rotor` (rest 10 above it). */
function world(sequences: { name: string; ops: EffectOp[] }[], nodes = ['NA', 'rotor', 'heli', 'camera_effects'], rotorOwn: number[] = at([0, 10, 0])) {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
  const poly: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-10, 0, 10, 10, 0, 10, 10, 0, -10, -10, 0, -10]),
  };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor', first: 0, count: 1, flags: 0x1001 }];
  const ground = packGround(params, [poly], owners);
  const program: EffectProgram = {
    name: 'blades', root: 0, flags: 0x22, nodes,
    sequences: sequences.map((s) => ({ name: s.name, activation: 1, ops: s.ops })) as EffectProgram['sequences'],
  };
  const paths = ['worldmodel', 'worldmodel/floor', 'worldmodel/heli', 'worldmodel/heli/rotor', 'worldmodel/camera_effects'];
  const meta = {
    ...bareMeta('SYN'),
    instances: paths.map((path, id) => ({ id, path, node: path.split('/').pop()!, modelName: 'worldmodel', root: path })),
    scene: { destructibles: [], programs: [{ program, search: [0, 0] as [number, number] }] },
    motion: {
      scrolled: [], frames: new Map([
        ['worldmodel/heli', { own: at([100, 0, 0]), world: at([100, 0, 0]) }],
        ['worldmodel/heli/rotor', { own: rotorOwn, world: [...rotorOwn.slice(0, 12), rotorOwn[12]! + 100, rotorOwn[13]!, rotorOwn[14]!, 1] }],
        ['worldmodel/camera_effects', { own: at([0, 0, 0]), world: at([0, 0, 0]) }],
      ]),
    },
    initial: [],
  };
  meta.instanceByPath = new Map(meta.instances.map((i) => [i.path, i.id]));
  const moves = new Map<string, number[][]>();
  const seen: [string, boolean][] = [];
  const w = new WorldState(meta, ground, groundGrid(ground), {
    translate: (path, delta) => { const l = moves.get(path) ?? []; l.push(Array.from(delta)); moves.set(path, l); },
    visible: (path, on) => { seen.push([path, on]); },
  });
  w.applyInitial();
  const slots = [null, 'worldmodel/heli/rotor', 'worldmodel/heli', 'worldmodel/camera_effects'];
  return { w, program, moves, seen, slots };
}

/** qY(a) as [x, y, z, w]. */
const yaw = (a: number): number[] => [0, Math.sin(a / 2), 0, Math.cos(a / 2)];
const close = (a: readonly number[], b: readonly number[], digits = 5): void => a.forEach((x, k) => expect(x).toBeCloseTo(b[k]!, digits));

describe('quatOfMatrix (FUN_003255b0 D4:L227787-227821): every branch, a rotated rest (step 1\'s fresh review, F5)', () => {
  // three's setFromRotationMatrix is the same Shepperd form; a quaternion and its negative are one turn.
  const same = (a: readonly number[], b: Quaternion): void => {
    const s = Math.sign(a[3]! || 1) === Math.sign(b.w || 1) ? 1 : -1;
    [b.x, b.y, b.z, b.w].forEach((v, k) => expect(a[k]!).toBeCloseTo(s * v, 6));
  };
  it.each([
    ['trace > 0', new Quaternion().setFromAxisAngle({ x: 0.3, y: 0.9, z: 0.1 } as never, 0.7)],
    ['x largest (180 about X)', new Quaternion(1, 0, 0, 0)],
    ['y largest (180 about Y)', new Quaternion(0, 1, 0, 0)],
    ['z largest (180 about Z)', new Quaternion(0, 0, 1, 0)],
    ['a near-half turn about a tilted axis', new Quaternion().setFromAxisAngle({ x: 0.6, y: 0.0, z: 0.8 } as never, 3.0)],
  ])('%s', (_name, q) => {
    q.normalize();
    const m = new Matrix4().makeRotationFromQuaternion(q);
    same(quatOfMatrix(Array.from(m.elements)), q);
  });
});

describe('command 21 SPIN (flag 0x100, no launch): the node turns in its own frame each tick', () => {
  it('a forever spin (flags 0x100) turns the rotor about its own Y at w, in a page run, the drawing told; the sequence holds', () => {
    const { w, program, moves, slots } = world([{ name: 's', ops: [{ op: 'motion', motion: motion(MOTION.ANGULAR, 1, [0, 57.596, 0]) }, { op: 'active', node: 1, on: false }] }]);
    w.runProgram(program, { root: null, nodes: slots, caller: null, valve: null, silent: false });
    w.step(0.01);
    close(w.nodePose('worldmodel/heli/rotor')!.rotation!, yaw(0.57596));
    w.step(0.01);
    close(w.nodePose('worldmodel/heli/rotor')!.rotation!, yaw(1.15192));
    // The drawing's move: the rotor turned about its own place (100, 10, 0) -- that point does not move.
    const d = moves.get('worldmodel/heli/rotor')!.at(-1)!;
    close(d.slice(12, 15), [100 - (d[0]! * 100 + d[4]! * 10), 10 - (d[1]! * 100 + d[5]! * 10), -(d[2]! * 100 + d[6]! * 10)], 4);
    expect(w.isActive('worldmodel/heli/rotor')).toBe(true);          // never done: the off after it never runs
    expect(w.running('blades')).toBe(true);
  });

  it('a display run (the page flying the room\'s chopper) spins too', () => {
    const { w, program, slots } = world([{ name: 's', ops: [{ op: 'motion', motion: motion(MOTION.ANGULAR, 1, [0, 57.596, 0]) }] }]);
    w.runProgram(program, { root: null, nodes: slots, caller: null, valve: null, silent: false, display: true });
    w.step(0.02);
    close(w.nodePose('worldmodel/heli/rotor')!.rotation!, yaw(1.15192));
  });

  it('flag 0x1: the spin holds its sequence for its lifetime, the last step cut to it, the rotation kept; then the sequence goes on', () => {
    const { w, program, seen, slots } = world([{ name: 's', ops: [{ op: 'motion', motion: motion(MOTION.ANGULAR | MOTION.LIFETIME, 1, [0, 1, 0], 0.25) }, { op: 'active', node: 1, on: false }] }]);
    w.runProgram(program, { root: null, nodes: slots, caller: null, valve: null, silent: false });
    w.step(0.2);
    expect(seen.filter(([p]) => p === 'worldmodel/heli/rotor')).toEqual([]);
    w.step(0.2);                                                     // 0.05 s of turn left, then the off in the same tick
    close(w.nodePose('worldmodel/heli/rotor')!.rotation!, yaw(0.25));
    expect(seen.filter(([p]) => p === 'worldmodel/heli/rotor')).toEqual([['worldmodel/heli/rotor', false]]);
    w.step(0.2);
    close(w.nodePose('worldmodel/heli/rotor')!.rotation!, yaw(0.25));
  });

  it('the angular acceleration: the turn uses the old w, then w += accel x step (explicit Euler)', () => {
    const { w, program, slots } = world([{ name: 's', ops: [{ op: 'motion', motion: motion(MOTION.ANGULAR, 1, [0, 1, 0], 0, [0, 2, 0]) }] }]);
    w.runProgram(program, { root: null, nodes: slots, caller: null, valve: null, silent: false });
    w.step(0.5);                                                     // turn 0.5 at w 1; w -> 2
    w.step(0.5);                                                     // turn 1.0 at w 2
    close(w.nodePose('worldmodel/heli/rotor')!.rotation!, yaw(1.5));
  });

  it('the euler order: qY(d.y) x qX(d.x) x qZ(d.z) (FUN_00324700 called (d.y, d.x, d.z))', () => {
    const { w, program, slots } = world([{ name: 's', ops: [{ op: 'motion', motion: motion(MOTION.ANGULAR, 1, [0.3, 0.5, 0.7]) }] }]);
    w.runProgram(program, { root: null, nodes: slots, caller: null, valve: null, silent: false });
    w.step(1);
    const s1 = Math.sin(0.25), c1 = Math.cos(0.25), s2 = Math.sin(0.15), c2 = Math.cos(0.15), s3 = Math.sin(0.35), c3 = Math.cos(0.35);
    close(w.nodePose('worldmodel/heli/rotor')!.rotation!, [s1 * c2 * s3 + c1 * s2 * c3, s1 * c2 * c3 - c1 * s2 * s3, c1 * c2 * s3 - s1 * s2 * c3, s1 * s2 * s3 + c1 * c2 * c3]);
  });

  it('a spun child under a spun parent: the child\'s drawn move composes with its parent\'s (no rest-relative overwrite)', () => {
    const { w, program, moves, slots } = world([
      { name: 'a', ops: [{ op: 'motion', motion: motion(MOTION.ANGULAR, 2, [0, 1, 0]) }] },
      { name: 'b', ops: [{ op: 'motion', motion: motion(MOTION.ANGULAR, 1, [1, 0, 0]) }] },
    ]);
    w.runProgram(program, { root: null, nodes: slots, caller: null, valve: null, silent: false });
    w.step(0.5);
    const parent = moves.get('worldmodel/heli')!.at(-1)!, child = moves.get('worldmodel/heli/rotor')!.at(-1)!;
    const own = siPoseDelta(at([0, 10, 0]), at([100, 10, 0]), [0, 10, 0], w.nodePose('worldmodel/heli/rotor')!.rotation! as [number, number, number, number]);
    close(child, mul16(parent, own), 5);
  });

  it('a silent run (the room\'s world) holds the sequence but turns no node', () => {
    const { w, program, moves, slots } = world([{ name: 's', ops: [{ op: 'motion', motion: motion(MOTION.ANGULAR, 1, [0, 1, 0]) }, { op: 'active', node: 1, on: false }] }]);
    w.runProgram(program, { root: null, nodes: slots, caller: null, valve: null, silent: true });
    w.step(0.5);
    expect(w.nodePose('worldmodel/heli/rotor')).toBeNull();
    expect(moves.get('worldmodel/heli/rotor')).toBeUndefined();
    expect(w.running('blades')).toBe(true);
  });

  it('a rotated rest: the spin turns from the node\'s own rest orientation (quatOfMatrix of its own 3x3)', () => {
    const rest = new Matrix4().makeRotationX(0.5).setPosition(0, 10, 0);
    const { w, program, slots } = world([{ name: 's', ops: [{ op: 'motion', motion: motion(MOTION.ANGULAR, 1, [0, 1, 0]) }] }], undefined, Array.from(rest.elements));
    w.runProgram(program, { root: null, nodes: slots, caller: null, valve: null, silent: false });
    w.step(0.5);
    const want = new Quaternion().setFromRotationMatrix(rest).multiply(new Quaternion(0, Math.sin(0.25), 0, Math.cos(0.25)));
    const got = w.nodePose('worldmodel/heli/rotor')!.rotation!;
    [want.x, want.y, want.z, want.w].forEach((v, k) => expect(got[k]!).toBeCloseTo(v, 5));
  });

  it('consecutive legs (Codex 4): each begin re-seeds its own w and the turn carries on from the last leg\'s orientation', () => {
    const { w, program, slots } = world([{ name: 's', ops: [
      { op: 'motion', motion: motion(MOTION.ANGULAR | MOTION.LIFETIME, 1, [0, 1, 0], 0.5, [0, 4, 0]) },   // 0.5 s: w 1 -> 3
      { op: 'motion', motion: motion(MOTION.ANGULAR | MOTION.LIFETIME, 1, [0, 2, 0], 0.5) },              // re-seeded at 2
    ] }]);
    w.runProgram(program, { root: null, nodes: slots, caller: null, valve: null, silent: false });
    w.step(0.5);                                                     // leg 1 in one step: 0.5 at w 1
    w.step(0.5);                                                     // leg 2 in one step: 1.0 at its own w 2 (not leg 1's 3)
    close(w.nodePose('worldmodel/heli/rotor')!.rotation!, yaw(1.5));
  });

  it('a zero step still rewrites the node\'s rotation (Codex 1: D4:L116798-116807 run for any step)', () => {
    const { w, program, slots } = world([{ name: 's', ops: [{ op: 'motion', motion: motion(MOTION.ANGULAR | MOTION.LIFETIME, 1, [0, 1, 0], 0) }] }]);
    w.runProgram(program, { root: null, nodes: slots, caller: null, valve: null, silent: false });
    w.step(1 / 60);
    close(w.nodePose('worldmodel/heli/rotor')!.rotation!, [0, 0, 0, 1]);
  });

  it('the reset: a spun node with no save bits keeps its turn (the unpose rule, FUN_0026b430)', () => {
    const { w, program, slots } = world([{ name: 's', ops: [{ op: 'motion', motion: motion(MOTION.ANGULAR, 1, [0, 1, 0]) }] }]);
    w.runProgram(program, { root: null, nodes: slots, caller: null, valve: null, silent: false });
    w.step(0.5);
    w.reset();
    close(w.nodePose('worldmodel/heli/rotor')!.rotation!, yaw(0.5));
  });

  it('a node not placed: done at once, the sequence goes on in the same tick', () => {
    const { w, program, seen, slots } = world([{ name: 's', ops: [{ op: 'motion', motion: motion(MOTION.ANGULAR, 1, [0, 1, 0]) }, { op: 'active', node: 2, on: false }] }]);
    w.runProgram(program, { root: null, nodes: [null, null, slots[2]!, null], caller: null, valve: null, silent: false });
    expect(seen).toEqual([['worldmodel/heli', false]]);
  });

  it('a crane\'s swingplate is ./cranes\' own swing: never turned by the world (the name mapMeta also leaves unframed)', () => {
    expect(CRANE_SWING_NODE_READING).toBe('swingplate');
    const { w, program, moves, slots } = world([{ name: 's', ops: [{ op: 'motion', motion: motion(MOTION.ANGULAR, 1, [1, 0, 0]) }] }], ['NA', 'swingplate', 'heli', 'camera_effects']);
    w.runProgram(program, { root: null, nodes: slots, caller: null, valve: null, silent: false });
    w.step(0.5);
    expect(moves.get('worldmodel/heli/rotor')).toBeUndefined();
  });

  it('camera_effects is the camera\'s (cameraEffects), never a drawn node\'s spin', () => {
    const { w, program, moves, slots } = world([{ name: 's', ops: [{ op: 'motion', motion: motion(MOTION.ANGULAR | MOTION.LIFETIME, 3, [0, 1, 0], 0.5) }] }]);
    w.runProgram(program, { root: null, nodes: slots, caller: null, valve: null, silent: false });
    w.step(0.2);
    expect(moves.get('worldmodel/camera_effects')).toBeUndefined();
  });
});
