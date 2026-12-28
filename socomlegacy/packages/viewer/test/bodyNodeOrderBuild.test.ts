import { describe, expect, it } from 'vitest';
import { Euler, Matrix4, Mesh, Quaternion, Vector3, type Object3D } from 'three';
import type { TextureFlags } from '../src/materialSpec';
import { buildBody } from '../src/bodyView';
import { DEFAULT_LIGHTING } from '../src/lighting';
import { bodyMergeOn, setBodyMerge } from '../src/bodyMerge';
import { FITTING_STRIDE, NODE_ORDER, NODE_ORDER_BODY, OWN_VISUALS } from '../src/bodyNodeOrder';

/**
 * P-1b through `buildBody`: with the merge on (the default), a body's opaque pieces are merged only in runs of CONSECUTIVE
 * same-key pieces and every draw is tagged with its body and its index in stored node order (gear holders' pieces first,
 * then the body's own visuals); with the switch off, nothing is tagged and the pieces are one draw each (today's path).
 */
const identity = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const offset = Float32Array.from(new Matrix4().compose(new Vector3(1, 2, 3), new Quaternion().setFromEuler(new Euler(0.1, 0.2, 0.3)), new Vector3(1, 1, 1)).elements);
const piece = (textureName: string | null, cull: boolean, dx: number) => ({
  positions: Float32Array.from([dx, 0, 0, dx + 1, 0, 0, dx, 1, 0]), normals: Float32Array.from([0, 0, 1, 0, 0, 1, 0, 0, 1]),
  uvs: new Float32Array(6), colors: new Float32Array(12).fill(1), faceNormals: null, indices: Uint32Array.from([0, 1, 2]),
  textureName, fog: false, cull,
});
const sub = (tex: string | null, dx: number) => ({ textureName: tex, fog: false, positions: Float32Array.from([dx, 0, 0, dx + 1, 0, 0, dx, 1, 0]),
  normals: Float32Array.from([0, 0, 1, 0, 0, 1, 0, 0, 1]), uvs: new Float32Array(6), indices: Uint32Array.from([0, 1, 2]),
  skinIndex: new Uint16Array(12), skinWeight: Float32Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]) });
const body = () => ({ character: null, model: 'order', dressedBy: 'test', parts: [{ name: 'skel_root', parent: -1, bindLocal: identity, bindWorld: identity }],
  // own visuals: skin, cloth (one run), untextured (its own draw), skin again (a new run: not adjacent to the first)
  subMeshes: [sub('skin', 0), sub('cloth', 2), sub(null, 4), sub('skin', 6)], missing: [], at: null, height: 1, eye: null,
  fittings: [{ name: 'Kit', model: 'kit', part: 0, offset, meshes: [
    piece('steel', true, 0), piece('glass', true, 2), piece('cloth', true, 4),   // steel | glass (translucent, left out) | cloth
  ] }],
  stats: { vertices: 21, triangles: 7, parts: 1, subMeshes: 4, batches: 4, maxInfluences: 1, droppedWeight: 0, fittings: 1 } }) as never;
const tex = (r: number) => ({ width: 1, height: 1, data: new Uint8ClampedArray([r, 128, 128, 255]) });
const solid: TextureFlags = { bilinear: true, transparent: false, graded: false, opaque: true, gs: null };
const graded: TextureFlags = { bilinear: true, transparent: true, graded: true, opaque: false, gs: null };
const map = { textures: { skin: tex(200), cloth: tex(60), steel: tex(120), glass: tex(220) },
  textureFlags: { skin: solid, cloth: solid, steel: solid, glass: graded } } as never;

const draws = (on: boolean): { name: string; order: number | undefined; tagged: boolean }[] => {
  setBodyMerge(on);
  try {
    const view = buildBody(body(), map, DEFAULT_LIGHTING);
    const out: { name: string; order: number | undefined; tagged: boolean }[] = [];
    view.group.traverse((o: Object3D) => { if (o instanceof Mesh) out.push({ name: o.name, order: o.userData[NODE_ORDER] as number | undefined, tagged: o.userData[NODE_ORDER_BODY] === view.group }); });
    view.dispose();
    return out.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  } finally { setBodyMerge(true); }
};

describe('P-1b: the switch', () => {
  it('the merge is ON by default', () => {
    expect(bodyMergeOn()).toBe(true);
  });
});

describe('P-1b through buildBody', () => {
  it('on: own visuals merge only in consecutive runs -- skin+cloth, the untextured piece, then skin again -- in stored order', () => {
    const own = draws(true).filter((d) => (d.order ?? -1) >= OWN_VISUALS);
    expect(own.map((d) => d.order! - OWN_VISUALS)).toEqual([0, 2, 3]);
    expect(own[0]!.name).toMatch(/merged 2 of 2 textures/);
    expect(own[1]!.name).toMatch(/untextured/);
    expect(own[2]!.name).toMatch(/merged 1 of 1 textures/);
  });
  it('on: the gear\'s translucent piece is its own draw and breaks the run: steel and cloth are NOT merged across it', () => {
    const gear = draws(true).filter((d) => d.order !== undefined && d.order < OWN_VISUALS);
    expect(gear.map((d) => d.order)).toEqual([0 * FITTING_STRIDE + 0, 0 * FITTING_STRIDE + 1, 0 * FITTING_STRIDE + 2]);
    expect(gear.every((d) => !/merged/.test(d.name))).toBe(true);
  });
  it('on: every draw is tagged with its body, gear before own visuals', () => {
    const all = draws(true);
    expect(all.every((d) => d.tagged)).toBe(true);
    expect(Math.max(...all.filter((d) => d.order! < OWN_VISUALS).map((d) => d.order!))).toBeLessThan(OWN_VISUALS);
  });
  it('off: one draw a piece, nothing tagged (today\'s path)', () => {
    const all = draws(false);
    expect(all).toHaveLength(7);
    expect(all.some((d) => d.tagged || d.order !== undefined)).toBe(false);
  });
});
