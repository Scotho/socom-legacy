import { describe, expect, it } from 'vitest';
import { Euler, Matrix4, Mesh, Quaternion, Vector3, type Object3D } from 'three';
import type { TextureFlags } from '../src/materialSpec';
import { buildBody } from '../src/bodyView';
import { DEFAULT_LIGHTING } from '../src/lighting';
import { setBodyMerge } from '../src/bodyMerge';

/**
 * Codex's delta review of 1b41b42399 (P3): H8's admission gate (`./bodyView` `merges`) refuses a double-sided piece and
 * a transparent one, each kept as its own draw -- held here through `buildBody`, with an eligible opaque, front-sided
 * pair as the control, so removing either refusal fails the test.
 */
const identity = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const offset = Float32Array.from(new Matrix4().compose(new Vector3(1, 2, 3), new Quaternion().setFromEuler(new Euler(0.1, 0.2, 0.3)), new Vector3(1, 1, 1)).elements);
const piece = (textureName: string, cull: boolean, dx: number) => ({
  positions: Float32Array.from([dx, 0, 0, dx + 1, 0, 0, dx, 1, 0]), normals: Float32Array.from([0, 0, 1, 0, 0, 1, 0, 0, 1]),
  uvs: new Float32Array(6), colors: new Float32Array(12).fill(1), faceNormals: null, indices: Uint32Array.from([0, 1, 2]),
  textureName, fog: false, cull,
});
const body = () => ({ character: null, model: 'admit', dressedBy: 'test', parts: [{ name: 'skel_root', parent: -1, bindLocal: identity, bindWorld: identity }],
  subMeshes: [], missing: [], at: null, height: 1, eye: null,
  fittings: [{ name: 'Kit', model: 'kit', part: 0, offset, meshes: [
    piece('steel', true, 0), piece('cloth', true, 2),     // eligible: opaque, front-sided, two textures -> one merged draw
    piece('steel', false, 4),                             // double-sided: refused
    piece('glass', true, 6),                              // transparent: refused
  ] }],
  stats: { vertices: 12, triangles: 4, parts: 1, subMeshes: 0, batches: 0, maxInfluences: 1, droppedWeight: 0, fittings: 1 } }) as never;
const tex = (r: number) => ({ width: 1, height: 1, data: new Uint8ClampedArray([r, 128, 128, 255]) });
const solid: TextureFlags = { bilinear: true, transparent: false, graded: false, opaque: true, gs: null };
const graded: TextureFlags = { bilinear: true, transparent: true, graded: true, opaque: false, gs: null };
const map = { textures: { steel: tex(120), cloth: tex(60), glass: tex(200) }, textureFlags: { steel: solid, cloth: solid, glass: graded } } as never;

const kitMeshes = (on: boolean): string[] => {
  setBodyMerge(on);
  try {
    const view = buildBody(body(), map, DEFAULT_LIGHTING);
    let holder: Object3D | undefined;
    view.group.traverse((o) => { if (o.name === 'Kit') holder = o; });
    const names = (holder?.children ?? []).filter((o): o is Mesh => o instanceof Mesh).map((m) => m.name).sort();
    view.dispose();
    return names;
  } finally { setBodyMerge(false); }
};

describe("H8's admission: double-sided and transparent pieces stay their own draws", () => {
  it('off: four draws, one a piece', () => {
    expect(kitMeshes(false)).toHaveLength(4);
  });
  it('on: the opaque front-sided pair merges; the double-sided and the transparent piece stay apart', () => {
    const names = kitMeshes(true);
    expect(names).toHaveLength(3);
    expect(names.filter((n) => n.includes('merged 2 of 2'))).toHaveLength(1);   // the control: steel + cloth, one draw
    expect(names.filter((n) => n === 'Kit steel')).toHaveLength(1);             // the double-sided steel, its own draw
    expect(names.filter((n) => n === 'Kit glass')).toHaveLength(1);             // the transparent glass, its own draw
  });
});
