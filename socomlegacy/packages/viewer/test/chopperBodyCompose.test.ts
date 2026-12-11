// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { siScriptOf, type CollisionOwner, type EffectOp, type EffectProgram, type GridParams, type WorldPoly } from '@s2u/scene';
import { groundGrid, packGround } from '../src/mover';
import { mul16, siPoseDelta } from '../src/siScriptPose';
import { bareMeta, WorldState } from '../src/worldState';

/**
 * CHOPPER-BODY-RIDES (R365 step 0; the fresh review's F1): a hand-framed parent and child, both posed by one command 26 --
 * `heli` flies (translation), `heli/rot` turns (a rotation key) -- the escort chopper's `chopper1` and the pavehawk's
 * `rot`. The child's drawn move must be its parent's drawn move times its own move from its rest (`poseDelta`), in that
 * order; the child re-told after its parent is; the round's reset composing likewise. The original: a node's world is its
 * parent's live world times its own matrix (`FUN_00310980` D:L212139-212147 up the +0x64 parent link; reading, the review's).
 */

function frame(start: number, end: number, x0: number, v: number, y = 10): number[] {
  const key = [x0, y, 0, 0], rate = [v, 0, 0, 0];
  return [1, start, end, 0, ...key, ...rate, x0, v, 0, 0, y, 0, 0, 0, 0, 0, 0, 0];
}
function turning(start: number, end: number, x0: number, v: number, q: number[], y = 10): number[] {
  const f = frame(start, end, x0, v, y);
  return [3, ...f.slice(1), ...q, 0, 0, 0, 0, ...new Array(12).fill(0)];
}
function bytesOf(frames: number[][]): Uint8Array {
  const all = frames.flat(), v = new DataView(new ArrayBuffer(all.length * 4));
  let o = 0;
  for (const f of frames) f.forEach((x, k) => { if (k === 0) v.setUint32(o, x, true); else v.setFloat32(o, x, true); o += 4; });
  return new Uint8Array(v.buffer);
}
const at = (t: [number, number, number]): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, t[0], t[1], t[2], 1];
/** A 40 deg turn about Z (a bank), [x, y, z, w]. */
const BANK = [0, 0, Math.sin((40 * Math.PI) / 360), Math.cos((40 * Math.PI) / 360)];

function world(saveHeli: boolean, childFirst = false, bankEnd = 2) {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
  const poly: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-10, 0, 10, 10, 0, 10, 10, 0, -10, -10, 0, -10]),
  };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor', first: 0, count: 1, flags: 0x1001 }];
  const ground = packGround(params, [poly], owners);
  const parent = { flags: 0, node: 1, script: 0, offset: [0, 0, 0] as [number, number, number] };
  const child = { flags: 0, node: 2, script: 1, offset: [0, 0, 0] as [number, number, number] };
  const subs = childFirst ? [child, parent] : [parent, child];
  const ops: EffectOp[] = [{ op: 'siScript', subs }];
  const program: EffectProgram = { name: 'rescue', root: 0, flags: 0x22, nodes: ['NA', 'heli', 'rot'], sequences: [{ name: 's', activation: 1, ops }] as EffectProgram['sequences'] };
  // heli flies x 100 -> 300 over 2 s at y 10 (rest (5, 0, 0)); rot holds its own place (0, 30, 0) and banks 40 deg.
  const fly = bytesOf([frame(0, 1, 100, 100), frame(1, 2, 200, 100)]);
  const bank = bytesOf([turning(0, bankEnd, 0, 0, BANK, 30)]);
  const paths = ['worldmodel', 'worldmodel/floor', 'worldmodel/heli', 'worldmodel/heli/rot'];
  const meta = {
    ...bareMeta('SYN'),
    instances: paths.map((path, id) => ({ id, path, node: path.split('/').pop()!, modelName: 'worldmodel', root: path })),
    scene: { destructibles: [], programs: [{ program, search: [0, 0] as [number, number], scripts: [siScriptOf(0x19, fly), siScriptOf(0x19, bank)] }] },
    motion: { scrolled: [], frames: new Map([
      ['worldmodel/heli', { own: at([5, 0, 0]), world: at([5, 0, 0]) }],
      ['worldmodel/heli/rot', { own: at([0, 30, 0]), world: at([5, 30, 0]) }],
    ]) },
    initial: saveHeli ? [{ path: 'worldmodel/heli', deactivate: false, saveActive: false, saveParent: false, saveTransform: true, saveTranslation: true, saveRotation: true }] : [],
  };
  meta.instanceByPath = new Map(meta.instances.map((i) => [i.path, i.id]));
  const moves = new Map<string, number[][]>();
  const w = new WorldState(meta, ground, groundGrid(ground), {
    translate: (path, delta) => { const l = moves.get(path) ?? []; l.push(Array.from(delta)); moves.set(path, l); },
  });
  w.applyInitial();
  w.runProgram(program, { root: null, nodes: [null, 'worldmodel/heli', 'worldmodel/heli/rot'], caller: null, valve: null, silent: false });
  return { w, moves };
}

const close = (a: readonly number[], b: readonly number[], digits = 4): void => a.forEach((x, k) => expect(x).toBeCloseTo(b[k]!, digits));
const ownRot = (w: WorldState): number[] => siPoseDelta(at([0, 30, 0]), at([5, 30, 0]), w.nodePose('worldmodel/heli/rot')!.translation ?? [0, 30, 0], w.nodePose('worldmodel/heli/rot')!.rotation as [number, number, number, number]);

describe('a posed child under a posed parent: drawn move = parent\'s x own, re-told, reset', () => {
  it('mid-flight the banked rot is drawn at heli\'s move times its own bank -- not the reverse, not rest-relative', () => {
    const { w, moves } = world(false);
    w.step(0.5);
    const heli = moves.get('worldmodel/heli')!.at(-1)!, rot = moves.get('worldmodel/heli/rot')!.at(-1)!;
    expect(heli[12]).toBeCloseTo(145, 3);                                     // flown 145 from the rest (5, 0, 0)
    const own = ownRot(w);
    close(rot, mul16(heli, own));
    // The order matters: own x heli puts the body elsewhere (the bank turns heli's flight), and own alone is the pin.
    const wrong = mul16(own, heli), pinned = own;
    expect(Math.hypot(rot[12]! - wrong[12]!, rot[13]! - wrong[13]!)).toBeGreaterThan(1);
    expect(Math.hypot(rot[12]! - pinned[12]!, rot[13]! - pinned[13]!)).toBeGreaterThan(100);
    // The bank reaches the drawing: rot's 3x3 is a 40 deg turn about Z, not the identity.
    expect(rot[0]).toBeCloseTo(Math.cos((40 * Math.PI) / 180), 4);
    expect(rot[1]).toBeCloseTo(Math.sin((40 * Math.PI) / 180), 4);
  });

  it('each tick the child is told after its parent: its last move composes with the parent\'s last move', () => {
    const { w, moves } = world(false);
    for (const dt of [0.25, 0.25, 0.5]) {
      w.step(dt);
      close(moves.get('worldmodel/heli/rot')!.at(-1)!, mul16(moves.get('worldmodel/heli')!.at(-1)!, ownRot(w)));
    }
  });

  it(`the child's sub-record before its parent's (Codex 2): still composed with the parent's last move each tick`, () => {
    const { w, moves } = world(false, true);
    for (const dt of [0.25, 0.25, 0.5]) {
      w.step(dt);
      close(moves.get('worldmodel/heli/rot')!.at(-1)!, mul16(moves.get('worldmodel/heli')!.at(-1)!, ownRot(w)));
    }
  });

  it(`a child whose script has finished under a parent still flying: the parent's move re-tells it (Codex 2)`, () => {
    const { w, moves } = world(false, false, 0.5);
    w.step(0.5);
    w.step(0.5);                                                       // rot's script is done; heli flies on to 200
    const heli = moves.get('worldmodel/heli')!.at(-1)!;
    expect(heli[12]).toBeCloseTo(195, 3);
    close(moves.get('worldmodel/heli/rot')!.at(-1)!, mul16(heli, ownRot(w)));
  });

  it('the reset: heli back at its rest (its bits saved), rot kept -- rot drawn at its own move alone', () => {
    const { w, moves } = world(true);
    w.step(0.5);
    w.reset();
    close(moves.get('worldmodel/heli')!.at(-1)!, at([0, 0, 0]));
    close(moves.get('worldmodel/heli/rot')!.at(-1)!, ownRot(w));
  });
});
