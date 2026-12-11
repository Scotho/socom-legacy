// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  CMD26_BEGIN_BODY_READING, CMD26_QUAT_W_READING, siScriptOf,
  type CollisionOwner, type EffectOp, type EffectProgram, type GridParams, type WorldPoly,
} from '@s2u/scene';
import { groundGrid, packGround } from '../src/mover';
import { siPoseDelta } from '../src/siScriptPose';
import { bareMeta, CMD26_NET_RUN_PLACEHOLDER, SI_SCRIPT_MOTION_PLACEHOLDER, WorldState } from '../src/worldState';

/**
 * CMD26-MOTION (research 237 s6): the world runs `OBJECT_MOTION_SI_SCRIPT` (command 26; `@s2u/scene` `siScript.ts`,
 * `FUN_0025f050` D:L108529-108573) on the command's own clock -- the node's own translation and rotation written each tick
 * from its script, the command held until every script has run out, then the sequence goes on (a jet's `f181`: on, fly,
 * off). The drawing is handed the move from the node's rest (`WorldHooks.translate`). A hand-built map; the disc's are
 * `siScriptMotionDisc.test.ts`.
 */

/** A frame: header (flags, start, end, 0) and a position track flying x from x0 at rate `v` (spline a + b u). */
function frame(start: number, end: number, x0: number, v: number): number[] {
  const key = [x0, 10, 0, 0], rate = [v, 0, 0, 0];
  const cubic = [x0, v, 0, 0, 10, 0, 0, 0, 0, 0, 0, 0];
  return [1, start, end, 0, ...key, ...rate, ...cubic];
}
function bytesOf(frames: number[][]): Uint8Array {
  const all = frames.flat(), v = new DataView(new ArrayBuffer(all.length * 4));
  let o = 0;
  for (const f of frames) f.forEach((x, k) => { if (k === 0) v.setUint32(o, x, true); else v.setFloat32(o, x, true); o += 4; });
  return new Uint8Array(v.buffer);
}
/** A frame flying x as `frame` does and holding a rotation: the key `q`, a zero rate and cubic (exp(0) is the identity). */
function turning(start: number, end: number, x0: number, v: number, q: number[]): number[] {
  const f = frame(start, end, x0, v);
  return [3, ...f.slice(1), ...q, 0, 0, 0, 0, ...new Array(12).fill(0)];
}
/** 0..1 s: x 100 -> 200; 1..2 s: x 200 -> 300. */
const FLIGHT = bytesOf([frame(0, 1, 100, 100), frame(1, 2, 200, 100)]);

const at = (t: [number, number, number]): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, t[0], t[1], t[2], 1];

/** `save`: the node's reference's save bits -- both (`saveTransform` alone, a hand-built initial), or each apart (26 / 27). */
type Save = boolean | { translation: boolean; rotation: boolean };
function world(data: Uint8Array, rest: [number, number, number] = [5, 0, 0], save: Save = false) {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
  const poly: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-10, 0, 10, 10, 0, 10, 10, 0, -10, -10, 0, -10]),
  };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor', first: 0, count: 1, flags: 0x1001 }];
  const ground = packGround(params, [poly], owners);
  const sub = { flags: 0, node: 1, script: 0, offset: [0, 0, 0] as [number, number, number] };
  const ops: EffectOp[] = [{ op: 'active', node: 1, on: true }, { op: 'siScript', subs: [sub] }, { op: 'active', node: 1, on: false }];
  const program: EffectProgram = {
    name: 'jet', root: 0, flags: 0x22, nodes: ['NA', 'jet'],
    sequences: [{ name: 'f181', activation: 1, ops }] as EffectProgram['sequences'],
  };
  const paths = ['worldmodel', 'worldmodel/floor', 'worldmodel/jet'];
  const meta = {
    ...bareMeta('SYN'),
    instances: paths.map((path, id) => ({ id, path, node: path.split('/').pop()!, modelName: 'worldmodel', root: path })),
    scene: { destructibles: [], programs: [{ program, search: [0, 0], scripts: [siScriptOf(0x19, data)] }] },
    motion: { scrolled: [], frames: new Map([['worldmodel/jet', { own: at(rest), world: at(rest) }]]) },
    // Off at the start, as MP6's jets are (their references' bit 31): the program's on is a change.
    initial: [{
      path: 'worldmodel/jet', deactivate: true, saveActive: false, saveParent: false,
      ...(typeof save === 'boolean' ? { saveTransform: save }
        : { saveTransform: save.translation || save.rotation, saveTranslation: save.translation, saveRotation: save.rotation }),
    }],
  };
  meta.instanceByPath = new Map(meta.instances.map((i) => [i.path, i.id]));
  const seen: boolean[] = [], moves: number[][] = [];
  const w = new WorldState(meta, ground, groundGrid(ground), {
    visible: (path, on) => { if (path === 'worldmodel/jet') seen.push(on); },
    translate: (path, delta) => { if (path === 'worldmodel/jet') moves.push(Array.from(delta)); },
  });
  w.applyInitial();
  seen.length = 0;                                                     // the opening fold's off
  return { w, program, seen, moves };
}

describe('CMD26: the world flies OBJECT_MOTION_SI_SCRIPT on the command\'s clock', () => {
  it('names what stays open, and the two readings the review retired', () => {
    expect(SI_SCRIPT_MOTION_PLACEHOLDER).toBe('runsTheScript');
    expect(CMD26_BEGIN_BODY_READING).toBe('resetsEachSubRecord');
    expect(CMD26_QUAT_W_READING).toBe('hamilton');
    expect(CMD26_NET_RUN_PLACEHOLDER).toBe('eachPageItsOwn');
  });

  it('the node is on for the flight, moved along it each tick, and off when its script has run out', () => {
    const { w, program, seen, moves } = world(FLIGHT);
    w.runProgram(program, { root: null, nodes: [null, 'worldmodel/jet'], caller: null, valve: null, silent: false });
    expect(seen).toEqual([true]);                                         // on, and the command begun (dt 0: nothing flown)
    w.step(0.5);
    expect(w.isActive('worldmodel/jet')).toBe(true);
    expect(w.nodePose('worldmodel/jet')?.translation).toEqual([150, 10, 0]);
    expect(moves.at(-1)!.slice(12, 15)).toEqual([145, 10, 0]);           // the drawing's move from the rest (5, 0, 0)
    w.step(1);
    expect(w.nodePose('worldmodel/jet')?.translation).toEqual([250, 10, 0]);
    expect(w.isActive('worldmodel/jet')).toBe(true);
    w.step(0.5);                                                          // at 2.0 s exactly: the last frame's end, no time left
    expect(w.nodePose('worldmodel/jet')?.translation).toEqual([300, 10, 0]);
    expect(w.isActive('worldmodel/jet')).toBe(true);
    w.step(1 / 60);                                                       // past the end: done, the sequence goes on
    expect(w.isActive('worldmodel/jet')).toBe(false);
    expect(seen).toEqual([true, false]);
    expect(w.running('jet')).toBe(false);
  });

  it('frame-rate independent: 2 s at 1/60 s and at 1/30 s land on the same pose', () => {
    const a = world(FLIGHT), b = world(FLIGHT);
    for (const x of [a, b]) x.w.runProgram(x.program, { root: null, nodes: [null, 'worldmodel/jet'], caller: null, valve: null, silent: false });
    for (let i = 0; i < 90; i++) a.w.step(1 / 60);
    for (let i = 0; i < 45; i++) b.w.step(1 / 30);
    const pa = a.w.nodePose('worldmodel/jet')!.translation!, pb = b.w.nodePose('worldmodel/jet')!.translation!;
    pa.forEach((x, k) => expect(x).toBeCloseTo(pb[k]!, 3));
    expect(pa[0]).toBeCloseTo(250, 3);
  });

  it('an empty script (MP6\'s f18_*.zan, 0 bytes) is done in the tick it begins: on and off together, never moved', () => {
    const { w, program, seen, moves } = world(new Uint8Array(0));
    w.runProgram(program, { root: null, nodes: [null, 'worldmodel/jet'], caller: null, valve: null, silent: false });
    expect(seen).toEqual([true, false]);
    expect(w.isActive('worldmodel/jet')).toBe(false);
    expect(moves).toEqual([]);
    expect(w.nodePose('worldmodel/jet')).toBeNull();
  });

  it('a node no placement carries ends the command at once (FUN_0025f1b0 D:L108596-108598)', () => {
    const { w, program } = world(FLIGHT);
    const run = w.runProgram(program, { root: null, nodes: [null, null], caller: null, valve: null, silent: false })!;
    expect(run.finished).toBe(true);
  });

  it('the round\'s reset stops the flight; the pose is kept unless a reference saves the transform', () => {
    const { w, program, moves } = world(FLIGHT);
    w.runProgram(program, { root: null, nodes: [null, 'worldmodel/jet'], caller: null, valve: null, silent: false });
    w.step(0.5);
    const n = moves.length;
    w.reset();
    expect(w.running('jet')).toBe(false);
    expect(w.nodePose('worldmodel/jet')?.translation).toEqual([150, 10, 0]);
    expect(moves.length).toBe(n);
    const saved = world(FLIGHT, [5, 0, 0], true);                       // MP52's chopper1: chopper_blades saves its translation
    saved.w.runProgram(saved.program, { root: null, nodes: [null, 'worldmodel/jet'], caller: null, valve: null, silent: false });
    saved.w.step(0.5);
    saved.w.reset();
    expect(saved.w.nodePose('worldmodel/jet')).toBeNull();
    expect(saved.moves.at(-1)).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);   // back at its rest
  });

  it('the reset restores the translation and the rotation each under its own bit (FUN_0026b430 D:L115690-115721)', () => {
    // Bit 26 alone (MP52's chopper_blades on chopper1): the translation back at its rest.
    const t = world(FLIGHT, [5, 0, 0], { translation: true, rotation: false });
    t.w.runProgram(t.program, { root: null, nodes: [null, 'worldmodel/jet'], caller: null, valve: null, silent: false });
    t.w.step(0.5);
    t.w.reset();
    expect(t.w.nodePose('worldmodel/jet')).toBeNull();
    expect(t.moves.at(-1)).toEqual([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    // Bit 27 alone: the rotation saved, the translation the flight wrote kept, nothing told the drawing.
    const r = world(FLIGHT, [5, 0, 0], { translation: false, rotation: true });
    r.w.runProgram(r.program, { root: null, nodes: [null, 'worldmodel/jet'], caller: null, valve: null, silent: false });
    r.w.step(0.5);
    const n = r.moves.length;
    r.w.reset();
    expect(r.w.nodePose('worldmodel/jet')?.translation).toEqual([150, 10, 0]);
    expect(r.moves.length).toBe(n);
  });

  it('bit 26 alone with a rotation flown: the delta told is the rest translation with the kept rotation (unpose)', () => {
    const h = Math.SQRT1_2, q = [0, h, 0, h];                           // a quarter turn about y
    const t = world(bytesOf([turning(0, 1, 100, 100, q), turning(1, 2, 200, 100, q)]), [5, 0, 0], { translation: true, rotation: false });
    t.w.runProgram(t.program, { root: null, nodes: [null, 'worldmodel/jet'], caller: null, valve: null, silent: false });
    t.w.step(0.5);
    const kept = t.w.nodePose('worldmodel/jet')!.rotation!;
    expect(kept[1]).toBeCloseTo(h, 5);                                  // flown, and not the identity
    t.w.reset();
    const pose = t.w.nodePose('worldmodel/jet');
    expect(pose?.translation).toBeNull();                               // the translation is back at its rest
    expect(pose?.rotation).toEqual(kept);                               // the rotation stays as last flown
    const want = siPoseDelta(at([5, 0, 0]), at([5, 0, 0]), [5, 0, 0], kept as [number, number, number, number]);
    const got = t.moves.at(-1)!;
    expect(got).toHaveLength(16);
    want.forEach((x, k) => expect(got[k]).toBeCloseTo(x, 5));
    expect(got[2]).not.toBeCloseTo(0, 3);                               // a turn, not the rest's identity
  });
});
