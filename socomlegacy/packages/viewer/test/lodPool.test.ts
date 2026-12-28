import { BufferAttribute, BufferGeometry, Group, InterleavedBuffer, InterleavedBufferAttribute, Mesh, MeshBasicMaterial } from 'three';
import { expect, it } from 'vitest';
import { lodPoolShape, makeLodPool } from '../src/lodPool';
import { drawState, type MaterialSpec } from '../src/materialSpec';
import { blendFactorsFor } from '../src/world';
import {
  AddEquation, AdditiveBlending, AlwaysDepth, BackSide, ConstantAlphaFactor, ConstantColorFactor, CustomBlending, DoubleSide,
  DstAlphaFactor, DstColorFactor, EqualDepth, GreaterDepth, GreaterEqualDepth, LessDepth, MaxEquation, MinEquation,
  MultiplyBlending, NeverDepth, NoBlending, NormalBlending, NotEqualDepth, OneFactor, OneMinusConstantAlphaFactor,
  OneMinusConstantColorFactor, OneMinusDstAlphaFactor, OneMinusDstColorFactor, OneMinusSrcAlphaFactor, OneMinusSrcColorFactor,
  Raycaster, ReverseSubtractEquation, SrcAlphaFactor, SrcAlphaSaturateFactor, SrcColorFactor, SubtractEquation,
  SubtractiveBlending, Vector3, ZeroFactor, type BlendingDstFactor, type BlendingEquation, type BlendingSrcFactor, type DepthModes,
  type Intersection,
} from 'three';
import { LOD_POOL_DRAW, LOD_POOLED, holdAlone, releaseAlone } from '../src/drawAlone';
import { groupLodPool, groupLodPoolGapless, type LodPoolCandidate } from '../src/lodPool';

/**
 * CFB H7 (`../src/lodPool`, a browser adaptation behind a switch): the resting ramped LOD placements of one material are
 * drawn by one mesh and nothing else is; a member fading, hidden, moved or not yet in the scene is drawn as before.
 */
/**
 * One triangle at the origin; `interleaved` puts position and uv in one shared buffer, as `./world` `geometryOf` does;
 * `normal`, one normal on all three vertices, as `./world` `addEnv` gives a reflective part's shared geometry.
 */
function triangle(shade: number, interleaved = false, normal?: readonly [number, number, number]): BufferGeometry {
  const g = new BufferGeometry();
  const p = [0, 0, 0, 1, 0, 0, 0, 1, 0], uv = [0, 0, 1, 0, 0, 1];
  if (interleaved) {
    const raw = new Float32Array(15);
    for (let i = 0; i < 3; i++) { raw.set(p.slice(i * 3, i * 3 + 3), i * 5); raw.set(uv.slice(i * 2, i * 2 + 2), i * 5 + 3); }
    const buffer = new InterleavedBuffer(raw, 5);
    g.setAttribute('position', new InterleavedBufferAttribute(buffer, 3, 0));
    g.setAttribute('uv', new InterleavedBufferAttribute(buffer, 2, 3));
  } else {
    g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  }
  g.setAttribute('color', new BufferAttribute(new Float32Array(12).fill(shade), 4));
  if (normal) g.setAttribute('normal', new BufferAttribute(new Float32Array([...normal, ...normal, ...normal]), 3));
  g.setIndex(new BufferAttribute(new Uint16Array([0, 1, 2]), 1));
  return g;
}
function rig() {
  const parent = new Group();
  const rest = new MeshBasicMaterial();
  const twin = new MeshBasicMaterial({ transparent: true });
  const members = [0, 1, 2].map((i) => {
    const m = new Mesh(triangle(0.25 * (i + 1), i === 1), rest);
    m.position.set(i * 10, 0, 0);
    m.updateMatrix();
    m.matrixAutoUpdate = false;
    parent.add(m);
    return m;
  });
  const pool = makeLodPool(members, rest, parent, 'rails (lod pool)');
  const g = pool.mesh.geometry;
  /** The x of every vertex the pool draws now, in draw order. */
  const drawnX = (): number[] => Array.from({ length: g.drawRange.count }, (_, k) => g.getAttribute('position').getX(g.index!.getX(k)));
  return { parent, rest, twin, members, pool, drawnX, g };
}

it('draws every resting member, each through its own matrix, and takes it off the camera', () => {
  const { members, pool, drawnX, g } = rig();
  expect(pool.mesh.visible).toBe(false);
  pool.sync();
  expect(pool.pooled()).toBe(3);
  expect(pool.mesh.visible).toBe(true);
  expect(drawnX()).toEqual([0, 1, 0, 10, 11, 10, 20, 21, 20]);          // the interleaved member's lanes read by element
  expect(Array.from(g.getAttribute('uv').array)).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
  expect(g.getAttribute('color').getX(0)).toBe(0.25);
  expect(g.getAttribute('color').getX(3)).toBe(0.5);
  for (const m of members) { expect(m.layers.mask).toBe(0); expect(m.visible).toBe(true); }   // the world's own flag is never written
});

it('a fading member (its twin) is drawn as before and comes back at rest', () => {
  const { members, pool, drawnX, rest, twin } = rig();
  pool.sync();
  members[1]!.material = twin;
  pool.sync();
  expect(pool.pooled()).toBe(2);
  expect(members[1]!.layers.mask).toBe(1);
  expect(drawnX()).toEqual([0, 1, 0, 20, 21, 20]);
  members[1]!.material = rest;
  pool.sync();
  expect(pool.pooled()).toBe(3);
  expect(members[1]!.layers.mask).toBe(0);
  expect(drawnX()).toEqual([0, 1, 0, 10, 11, 10, 20, 21, 20]);
});

it('a hidden member and one not in the scene are left alone; none at rest hides the pool', () => {
  const { members, pool, drawnX, parent } = rig();
  members[0]!.visible = false;
  parent.remove(members[2]!);
  pool.sync();
  expect(pool.pooled()).toBe(1);
  expect(drawnX()).toEqual([10, 11, 10]);
  expect(members[0]!.layers.mask).toBe(1);
  expect(members[2]!.layers.mask).toBe(1);
  members[1]!.visible = false;
  pool.sync();
  expect(pool.pooled()).toBe(0);
  expect(pool.mesh.visible).toBe(false);
  expect(members[1]!.layers.mask).toBe(1);
});

it('a member that moves is drawn as before from then on; a material that blends is refused', () => {
  const { members, pool, drawnX, rest } = rig();
  pool.sync();
  members[0]!.position.set(5, 6, 7);
  members[0]!.updateMatrix();
  pool.sync();
  expect(members[0]!.layers.mask).toBe(1);
  expect(drawnX()).toEqual([10, 11, 10, 20, 21, 20]);
  rest.transparent = true;
  pool.sync();
  expect(pool.pooled()).toBe(0);
  for (const m of members) expect(m.layers.mask).toBe(1);
});

it('a re-light of a member is copied', () => {
  const { members, pool, g } = rig();
  pool.sync();
  const c = members[2]!.geometry.getAttribute('color') as BufferAttribute;
  c.setX(0, 0.9);
  c.needsUpdate = true;
  const colour = g.getAttribute('color') as BufferAttribute;
  const before = colour.version;
  pool.sync();
  expect(colour.getX(6)).toBeCloseTo(0.9, 6);
  expect(colour.version).toBeGreaterThan(before);
});

it('a mirrored placement is never pooled; dispose puts every member back on the camera', () => {
  const { members, pool, parent, rest } = rig();
  const mirrored = new Mesh(triangle(1), rest);
  mirrored.scale.set(-1, 1, 1);
  mirrored.updateMatrix();
  mirrored.matrixAutoUpdate = false;
  parent.add(mirrored);
  const second = makeLodPool([members[0]!, mirrored], rest, parent, 'second');
  second.sync();
  expect(second.pooled()).toBe(1);
  expect(mirrored.layers.mask).toBe(1);
  second.dispose();
  pool.sync();
  pool.dispose();
  for (const m of members) expect(m.layers.mask).toBe(1);
  expect(parent.children.includes(pool.mesh)).toBe(false);
});

it('the shape refuses a geometry without the three base lanes or with a draw range', () => {
  expect(lodPoolShape(new Mesh(triangle(1)))).toBe('c4');
  const bare = new BufferGeometry();
  bare.setAttribute('position', new BufferAttribute(new Float32Array(9), 3));
  expect(lodPoolShape(new Mesh(bare))).toBeNull();
  const ranged = triangle(1);
  ranged.setDrawRange(0, 3);
  expect(lodPoolShape(new Mesh(ranged))).toBeNull();
});

/** A frozen member of `parent`, placed as `./world` places a LOD placement (its matrix composed once, then held). */
function placed(parent: Group, geometry: BufferGeometry, rest: MeshBasicMaterial, place: (m: Mesh) => void): Mesh {
  const m = new Mesh(geometry, rest);
  place(m);
  m.updateMatrix();
  m.matrixAutoUpdate = false;
  parent.add(m);
  return m;
}

// The readers' findings on 54acb01d8d, the first: a reflective part's geometry carries normals (`./world` `addEnv`) and
// the receiving graph reads them (`./charShadow` `shadowFactor`, `normalWorld`); the pool must carry them, turned.
it('a member\'s normals are carried, each turned by its member\'s normal matrix, not as a position', () => {
  const parent = new Group(), rest = new MeshBasicMaterial();
  const plain = placed(parent, triangle(0.5, false, [0, 0, 1]), rest, (m) => m.position.set(4, 0, 0));
  // Turned a quarter about z and stretched 3x along its own y: the normal (1, 1, 0) goes through the inverse transpose
  // R S^-1 to (-1/3, 1, 0), i.e. (-1, 3, 0) / sqrt(10). Turned as a position (R S) it would be (-3, 1, 0) / sqrt(10).
  const turned = placed(parent, triangle(0.5, true, [Math.SQRT1_2, Math.SQRT1_2, 0]), rest, (m) => {
    m.rotation.set(0, 0, Math.PI / 2);
    m.scale.set(1, 3, 1);
  });
  const pool = makeLodPool([plain, turned], rest, parent, 'normals');
  pool.sync();
  expect(pool.pooled()).toBe(2);
  const n = pool.mesh.geometry.getAttribute('normal');
  expect(n).toBeDefined();
  expect(n.count).toBe(6);
  const want = [[0, 0, 1], [0, 0, 1], [0, 0, 1]].concat(Array(3).fill([-1 / Math.sqrt(10), 3 / Math.sqrt(10), 0]));
  for (let k = 0; k < 6; k++) {
    expect(n.getX(k)).toBeCloseTo(want[k]![0]!, 6);
    expect(n.getY(k)).toBeCloseTo(want[k]![1]!, 6);
    expect(n.getZ(k)).toBeCloseTo(want[k]![2]!, 6);
  }
});

it('a group whose members disagree on normals is refused: each is drawn as before', () => {
  const parent = new Group(), rest = new MeshBasicMaterial();
  const withNormals = placed(parent, triangle(0.5, false, [0, 1, 0]), rest, () => {});
  const without = placed(parent, triangle(0.5), rest, (m) => m.position.set(10, 0, 0));
  const pool = makeLodPool([withNormals, without], rest, parent, 'mixed');
  pool.sync();
  expect(pool.pooled()).toBe(0);
  expect(pool.mesh.visible).toBe(false);
  expect(withNormals.layers.mask).toBe(1);
  expect(without.layers.mask).toBe(1);
});

// The readers' findings on 54acb01d8d, the second: under the engine's order a blended draw is in the opaque list and
// writes depth with its blend factors kept (`./materialSpec` `drawState`, then `./world` `blendFactorsFor`).
const spec = (blend: MaterialSpec['blend']): MaterialSpec => ({
  blend, alphaTest: 0, cull: true, wrapS: 'repeat', wrapT: 'repeat', bilinear: true, mipmaps: false, fog: true,
});
/** `rest` given the state `./world` `apply` gives a walk draw of this blend under the engine's order. */
function asWorld(rest: MeshBasicMaterial, blend: MaterialSpec['blend']): void {
  const state = drawState(spec(blend), true);
  rest.transparent = state.transparent;
  rest.depthWrite = state.depthWrite;
  Object.assign(rest, blendFactorsFor(state.factors));
}

it('an opaque-listed, depth-writing material that blends is refused; the world\'s unblended state is pooled', () => {
  for (const blend of ['source', 'additive', 'destination'] as const) {
    const { members, pool, rest } = rig();
    asWorld(rest, blend);
    expect(rest.transparent).toBe(false);
    expect(rest.depthWrite).toBe(true);
    pool.sync();
    expect(pool.pooled()).toBe(0);
    for (const m of members) expect(m.layers.mask).toBe(1);
  }
  const { pool, rest } = rig();
  asWorld(rest, 'none');                        // One, Zero on the colour; Zero, One on the alpha: a plain copy
  pool.sync();
  expect(pool.pooled()).toBe(3);
});

/**
 * XBOX-PERF piece 2, T4 (the pool's enablement plan, section 3; product track, the switch stays off): admission. Each
 * case below a finding of the plan's section 2: (b) a pass hung under a member, (c) a member an effect light reaches,
 * (d) one order a pool and "opaque means opaque".
 */

// Finding (b): a detail or env pass is a child drawn through its base's own matrix, less-or-equal against the base's
// depth (`./materialSpec` `detailDrawState`); a base drawn from the pool's world-space copy need not meet it.
it('a member with a pass hung under it is drawn as before', () => {
  const { members, pool, drawnX } = rig();
  members[1]!.add(new Mesh(members[1]!.geometry, new MeshBasicMaterial()));
  pool.sync();
  expect(pool.pooled()).toBe(2);
  expect(members[1]!.layers.mask).toBe(1);
  expect(drawnX()).toEqual([0, 1, 0, 20, 21, 20]);
  members[1]!.clear();                          // nothing under it: pooled again
  pool.sync();
  expect(pool.pooled()).toBe(3);
});

// Finding (d): a pool draws at one `renderOrder`; members numbered apart (the engine order numbers each placement by
// its walk) would each be drawn at the lowest -- jumping every draw between.
it('members numbered apart are not pooled; numbered alike they are, at that number', () => {
  const { members, pool } = rig();
  members[0]!.renderOrder = 3; members[1]!.renderOrder = 3; members[2]!.renderOrder = 5;
  pool.sync();
  expect(pool.pooled()).toBe(0);
  expect(pool.mesh.visible).toBe(false);
  for (const m of members) expect(m.layers.mask).toBe(1);
  for (const m of members) m.renderOrder = 5;
  pool.sync();
  expect(pool.pooled()).toBe(3);
  expect(pool.mesh.renderOrder).toBe(5);
  members[2]!.renderOrder = 7;                   // numbered apart again: every member back on its own draw
  pool.sync();
  expect(pool.pooled()).toBe(0);
  for (const m of members) expect(m.layers.mask).toBe(1);
});

const EQUATIONS: number[] = [AddEquation, SubtractEquation, ReverseSubtractEquation, MinEquation, MaxEquation];
const FACTORS: number[] = [
  ZeroFactor, OneFactor, SrcColorFactor, OneMinusSrcColorFactor, SrcAlphaFactor, OneMinusSrcAlphaFactor, DstAlphaFactor,
  OneMinusDstAlphaFactor, DstColorFactor, OneMinusDstColorFactor, SrcAlphaSaturateFactor, ConstantColorFactor,
  OneMinusConstantColorFactor, ConstantAlphaFactor, OneMinusConstantAlphaFactor,
];
/** A fresh rig's rest material set by `set`, one sync: whether all three members are pooled (none is, otherwise). */
function admitted(set: (rest: MeshBasicMaterial) => void): boolean {
  const { members, pool, rest } = rig();
  set(rest);
  pool.sync();
  if (pool.pooled() === 0) {
    for (const m of members) expect(m.layers.mask).toBe(1);
    return false;
  }
  expect(pool.pooled()).toBe(3);
  return true;
}
/** The plain copy as a custom blend: Add; One, Zero on the colour; the alpha's own factors unset (they fall back). */
function plainCopy(r: MeshBasicMaterial): void {
  r.blending = CustomBlending;
  r.blendEquation = AddEquation; r.blendEquationAlpha = null;
  r.blendSrc = OneFactor; r.blendDst = ZeroFactor; r.blendSrcAlpha = null; r.blendDstAlpha = null;
}

it('every equation and factor but the plain copy is refused, the alpha factors\' fallback included', () => {
  expect(admitted(plainCopy)).toBe(true);
  for (const e of EQUATIONS) {
    const plain = e === AddEquation;
    expect(admitted((r) => { plainCopy(r); r.blendEquation = e as BlendingEquation; }), `colour equation ${e}`).toBe(plain);
    expect(admitted((r) => { plainCopy(r); r.blendEquationAlpha = e as BlendingEquation; }), `alpha equation ${e}`).toBe(plain);
  }
  for (const f of FACTORS) {
    expect(admitted((r) => { plainCopy(r); r.blendSrc = f as BlendingSrcFactor; }), `colour source ${f}`).toBe(f === OneFactor);
    expect(admitted((r) => { plainCopy(r); r.blendDst = f as BlendingDstFactor; }), `colour destination ${f}`).toBe(f === ZeroFactor);
  }
  // The alpha's pair: the plain copy (One, Zero) or the canvas's alpha kept (Zero, One), nothing else.
  for (const s of FACTORS) for (const d of FACTORS) {
    const plain = (s === OneFactor && d === ZeroFactor) || (s === ZeroFactor && d === OneFactor);
    expect(admitted((r) => { plainCopy(r); r.blendSrcAlpha = s as BlendingSrcFactor; r.blendDstAlpha = d as BlendingDstFactor; }), `alpha ${s}, ${d}`).toBe(plain);
  }
  // Unset, an alpha factor is the colour's (three's fallback): One with the destination One, or Zero with the source Zero.
  expect(admitted((r) => { plainCopy(r); r.blendDstAlpha = OneFactor; }), 'alpha source unset: One, One').toBe(false);
  expect(admitted((r) => { plainCopy(r); r.blendSrcAlpha = ZeroFactor; }), 'alpha destination unset: Zero, Zero').toBe(false);
});

it('each blending mode by name', () => {
  expect(admitted((r) => { r.blending = NoBlending; }), 'NoBlending').toBe(true);
  expect(admitted((r) => { r.blending = NormalBlending; }), 'NormalBlending, opaque').toBe(true);
  expect(admitted((r) => { r.blending = NormalBlending; r.transparent = true; }), 'NormalBlending, transparent').toBe(false);
  for (const [name, mode] of [['Additive', AdditiveBlending], ['Subtractive', SubtractiveBlending], ['Multiply', MultiplyBlending]] as const) {
    expect(admitted((r) => { r.blending = mode; }), `${name}Blending, opaque`).toBe(false);
  }
  // `CustomBlending` with three's own factors (SrcAlpha, OneMinusSrcAlpha): a blend.
  expect(admitted((r) => { r.blending = CustomBlending; r.blendSrc = SrcAlphaFactor; r.blendDst = OneMinusSrcAlphaFactor; }), 'Custom, source alpha').toBe(false);
});

it('a material that writes no colour, tests depth another way, writes stencil, offsets, covers or hashes by alpha, or draws back faces or wireframe is refused', () => {
  expect(admitted(() => {}), 'three\'s defaults: less-or-equal, front faces').toBe(true);
  expect(admitted((r) => { r.side = DoubleSide; }), 'both faces').toBe(true);
  expect(admitted((r) => { r.colorWrite = false; }), 'no colour').toBe(false);
  for (const f of [NeverDepth, AlwaysDepth, LessDepth, EqualDepth, GreaterEqualDepth, GreaterDepth, NotEqualDepth] as DepthModes[]) {
    expect(admitted((r) => { r.depthFunc = f; }), `depth ${f}`).toBe(false);
  }
  expect(admitted((r) => { r.depthTest = false; }), 'no depth test').toBe(false);
  expect(admitted((r) => { r.depthWrite = false; }), 'no depth write').toBe(false);
  expect(admitted((r) => { r.stencilWrite = true; }), 'stencil').toBe(false);
  expect(admitted((r) => { r.polygonOffset = true; }), 'offset').toBe(false);
  expect(admitted((r) => { r.alphaToCoverage = true; }), 'alpha to coverage').toBe(false);
  expect(admitted((r) => { r.alphaHash = true; }), 'alpha hash').toBe(false);
  expect(admitted((r) => { r.side = BackSide; }), 'back faces').toBe(false);
  expect(admitted((r) => { r.wireframe = true; }), 'wireframe').toBe(false);
  expect(admitted((r) => { r.visible = false; }), 'hidden').toBe(false);
});

it('a member on another layer, or with a lane the pool does not carry, is drawn as before', () => {
  const { members, pool, drawnX } = rig();
  members[0]!.layers.set(2);                    // not the pool draw's layer: the pool would move it onto the camera's
  pool.sync();
  expect(pool.pooled()).toBe(2);
  expect(members[0]!.layers.mask).toBe(1 << 2);
  expect(drawnX()).toEqual([10, 11, 10, 20, 21, 20]);
  members[0]!.layers.set(0);
  pool.sync();
  expect(pool.pooled()).toBe(3);
  // A lane beyond position, uv, colour and normal (a detail pass's centroid lane, `./world` `addDetail`) is a lane the
  // pool's copy does not carry: that member is never pooled.
  const parent = new Group(), rest = new MeshBasicMaterial();
  const plain = placed(parent, triangle(0.5), rest, () => {});
  const laned = triangle(0.5);
  laned.setAttribute('detailCentroid', new BufferAttribute(new Float32Array(9), 3));
  const extra = placed(parent, laned, rest, (m) => m.position.set(10, 0, 0));
  const other = placed(parent, triangle(0.5), rest, (m) => m.position.set(20, 0, 0));
  const second = makeLodPool([plain, extra, other], rest, parent, 'laned');
  second.sync();
  expect(second.pooled()).toBe(2);
  expect(extra.layers.mask).toBe(1);
});

// Finding (c): an effect light's overlay re-draws each receiver through its own matrix, less-or-equal (`./effectLights`);
// the light holds each mesh of its reach (`./drawAlone`, its begin to its end: `test/drawAlone.test.ts`).
it('a member a light reaches is drawn as before while the light lives, pooled again after', () => {
  const { members, pool, drawnX } = rig();
  pool.sync();
  expect(pool.pooled()).toBe(3);
  holdAlone(members[0]!);                       // a light begins: its reach
  pool.sync();
  expect(pool.pooled()).toBe(2);
  expect(members[0]!.layers.mask).toBe(1);
  expect(members[0]!.userData[LOD_POOLED]).toBeUndefined();
  expect(drawnX()).toEqual([10, 11, 10, 20, 21, 20]);
  holdAlone(members[0]!);                       // a second light on it
  releaseAlone(members[0]!);                    // the first ends: still held
  pool.sync();
  expect(members[0]!.layers.mask).toBe(1);
  releaseAlone(members[0]!);                    // the last ends
  pool.sync();
  expect(pool.pooled()).toBe(3);
  expect(members[0]!.layers.mask).toBe(0);
  expect(drawnX()).toEqual([0, 1, 0, 10, 11, 10, 20, 21, 20]);
});

// The flags the readers honour (`./drawAlone`; T2): set by the pool at each place a member enters or leaves it.
it('the pool\'s draw is flagged and answers no ray; a member is flagged pooled exactly while the pool draws it', () => {
  const { members, pool, parent, twin, rest } = rig();
  expect(pool.mesh.userData[LOD_POOL_DRAW]).toBe(true);
  for (const m of members) expect(m.userData[LOD_POOLED]).toBeUndefined();
  pool.sync();
  for (const m of members) expect(m.userData[LOD_POOLED]).toBe(true);
  members[1]!.material = twin;                  // leaves: fading
  pool.sync();
  expect(members[1]!.userData[LOD_POOLED]).toBeUndefined();
  members[1]!.material = rest;
  pool.sync();
  expect(members[1]!.userData[LOD_POOLED]).toBe(true);
  // A ray through the first member's triangle: the member answers through its own raycast, the pool's copy never.
  parent.updateMatrixWorld(true);
  const ray = new Raycaster(new Vector3(0.2, 0.2, 5), new Vector3(0, 0, -1));
  const own: Intersection[] = [], copy: Intersection[] = [];
  members[0]!.raycast(ray, own);
  pool.mesh.raycast(ray, copy);
  expect(own).toHaveLength(1);
  expect(copy).toEqual([]);
  pool.dispose();
  for (const m of members) expect(m.userData[LOD_POOLED]).toBeUndefined();
});

/**
 * XBOX-PERF piece 2, the census's fourth rule `gapless` (the controller's follow-on; product track, an instrument: the
 * world keeps building by `partBare`). Pure: candidates by their walk order, and every other draw's walk order. A pool may
 * span parts of one material when no other draw lies between its members; a candidate tied with a non-member is drawn
 * alone (three's depth decides between equal orders every frame).
 */
const cand = (id: string, material: object, order: number, pass = false): LodPoolCandidate & { id: string } =>
  ({ id, material, shape: 'c4', order, pass });
const gapless = (list: readonly (LodPoolCandidate & { id: string })[], others: readonly number[]): string[][] =>
  groupLodPool(list, 'gapless', others).map((p) => p.map((c) => c.id));

it('gapless: candidates of one material with no other draw between them are one pool across parts', () => {
  const A = {};
  expect(gapless([cand('a', A, 1), cand('b', A, 1), cand('c', A, 2)], [0, 5])).toEqual([['a', 'b', 'c']]);
  // Listed out of order: the pool holds its members in ascending order (the order three draws them in).
  expect(gapless([cand('c', A, 2), cand('a', A, 1), cand('b', A, 1)], [0, 5])).toEqual([['a', 'b', 'c']]);
});

it('gapless: a draw of another kind between two candidates cuts the pool there', () => {
  const A = {}, B = {};
  expect(gapless([cand('a', A, 1), cand('b', A, 2), cand('c', A, 4), cand('d', A, 5)], [3])).toEqual([['a', 'b'], ['c', 'd']]);
  // A candidate of another material is a draw between too.
  expect(gapless([cand('a', A, 1), cand('b', A, 2), cand('x', B, 3), cand('c', A, 4), cand('d', A, 5)], []))
    .toEqual([['a', 'b'], ['c', 'd']]);
});

it('gapless: a candidate tied in order with a non-member is not pooled with its neighbours', () => {
  const A = {}, B = {};
  // b, b2 tie with another draw at 2; c, c2 tie with x, a candidate of another material, at 4; a is left alone.
  const list = [cand('a', A, 1), cand('b', A, 2), cand('b2', A, 2), cand('c', A, 4), cand('c2', A, 4), cand('x', B, 4)];
  expect(gapless(list, [2])).toEqual([]);
});

it('gapless: pass-bearing members are refused', () => {
  const A = {};
  expect(gapless([cand('p', A, 1, true), cand('p2', A, 1, true), cand('q', A, 5), cand('r', A, 5)], [])).toEqual([['q', 'r']]);
  // A refused member is still a draw: one between two candidates cuts them.
  expect(gapless([cand('a', A, 1), cand('p', A, 2, true), cand('b', A, 3)], [])).toEqual([]);
});

it('gapless: a group of one is no pool', () => {
  const A = {}, B = {};
  const out = groupLodPoolGapless([cand('a', A, 1), cand('b', A, 3), cand('y', B, 7)], [2]);
  expect(out.pools).toEqual([]);
  expect(out.cutsByOtherDraw).toBe(1);           // a and b cut by the draw at 2; y alone in its material
  expect(out.cutsByTie).toBe(0);
});
