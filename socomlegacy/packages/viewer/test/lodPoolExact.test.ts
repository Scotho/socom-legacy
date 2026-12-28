import { describe, expect, it } from 'vitest';
import { BufferAttribute, BufferGeometry, Euler, Group, Matrix3, Matrix4, Mesh, PerspectiveCamera, Scene, Vector3, type Material } from 'three';
import { GLSLNodeBuilder, WGSLNodeBuilder, WebGPURenderer } from 'three/webgpu';
import { holdAlone, releaseAlone } from '../src/drawAlone';
import { makeLodPool } from '../src/lodPool';
import { WorldMeshMaterial } from '../src/worldInstancing';

/**
 * XBOX-PERF piece 2, the pool made exact (`../src/lodPool` `exact`, `../src/lodPoolExact`; a browser adaptation behind the
 * development switch): a pooled vertex keeps its member's LOCAL position and a member index, and the pool's material
 * places it by its member's own world matrix through the unpooled draw's expression -- `(cameraViewMatrix * W) * p`
 * (`ModelNode.js` L142, `NodeMaterial.js` L724) -- so nothing is rounded where the unpooled draw did not round it.
 */

// ---- float32 evaluation of the GPU's expressions: a rounding after every operation -----------------------------------
const f = Math.fround;
/** Column-major mat4 * mat4, float32 at every product and every sum, summed left to right. */
function mul44(a: ArrayLike<number>, b: ArrayLike<number>): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = f(a[r]! * b[c * 4]!);
    for (let k = 1; k < 4; k++) s = f(s + f(a[k * 4 + r]! * b[c * 4 + k]!));
    out[c * 4 + r] = s;
  }
  return out;
}
/** Column-major mat4 * vec4(p, 1), the same. */
function mulV(a: ArrayLike<number>, p: readonly number[]): number[] {
  const v = [p[0]!, p[1]!, p[2]!, 1];
  return [0, 1, 2, 3].map((r) => {
    let s = f(a[r]! * v[0]!);
    for (let k = 1; k < 4; k++) s = f(s + f(a[k * 4 + r]! * v[k]!));
    return s;
  });
}
const same = (a: readonly number[], b: readonly number[]): boolean => a.every((x, i) => Object.is(x, b[i]));

// ---- a pool of three members at a map's size -----------------------------------------------------------------------------
const AT = [[-31234.567891, 1234.5678, 45678.123456], [-30100.1234567, 1210.7654321, 44001.987654], [29876.54321, -987.123456, -33333.3333333]];
const VERTS = [[0.123456789, 0.987654321, -0.456789123], [1.234567891, 0.000123456, 2.345678912], [-3.456789123, 4.567891234, 0.0000987654]];
function triangle(shade: number, normal?: readonly number[]): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(VERTS.flat()), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 2));
  g.setAttribute('color', new BufferAttribute(new Float32Array(12).fill(shade), 4));
  if (normal) g.setAttribute('normal', new BufferAttribute(new Float32Array([...normal, ...normal, ...normal]), 3));
  g.setIndex(new BufferAttribute(new Uint16Array([0, 1, 2]), 1));
  return g;
}
function rig(withNormals = false, rest: Material = new WorldMeshMaterial()) {
  const parent = new Group();
  const members = AT.map((p, i) => {
    const m = new Mesh(triangle(0.25 * (i + 1), withNormals ? [0, 1, 0] : undefined), rest);
    m.position.set(p[0]!, p[1]!, p[2]!);
    m.quaternion.setFromEuler(new Euler(0.1 * (i + 1), 0.7 * (i + 1), 0.3));
    m.scale.set(1 + i * 0.5, 1.25, 0.75 + i * 0.25);
    m.updateMatrix();
    m.matrixAutoUpdate = false;
    parent.add(m);
    return m;
  });
  parent.updateMatrixWorld(true);
  const pool = makeLodPool(members, rest, parent, 'exact pool', { exact: true });
  return { parent, rest, members, pool, g: pool.mesh.geometry };
}
/** What three uploads as `cameraViewMatrix` and as a mesh's `modelWorldMatrix`: the float32 of the doubles. */
const asFloat = (m: Matrix4): Float32Array => Float32Array.from(m.elements);
const camera = (): Float32Array => {
  const c = new PerspectiveCamera(60, 16 / 9, 0.1, 5000);
  c.position.set(-30500.25, 1500.5, 44900.75);
  c.lookAt(-31000, 1200, 44000);
  c.updateMatrixWorld();
  return asFloat(c.matrixWorldInverse);
};

describe('the pool\'s geometry is its members\' own', () => {
  it('a pooled vertex\'s attribute is the member\'s own local position, bit for bit, and carries its member\'s index', () => {
    const { members, pool, g } = rig();
    pool.sync();
    expect(pool.pooled()).toBe(3);
    const position = g.getAttribute('position'), member = g.getAttribute('poolMember');
    expect(member).toBeDefined();
    for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) {
      const at = i * 3 + k;
      const own = members[i]!.geometry.getAttribute('position');
      expect(Object.is(position.getX(at), own.getX(k))).toBe(true);
      expect(Object.is(position.getY(at), own.getY(k))).toBe(true);
      expect(Object.is(position.getZ(at), own.getZ(k))).toBe(true);
      expect(member.getX(at)).toBe(i);
    }
    expect(Array.from(g.getAttribute('uv').array).slice(0, 6)).toEqual([0, 0, 1, 0, 0, 1]);
    expect(g.getAttribute('color').getX(3)).toBe(0.5);
  });

  it('the pool draws at the identity and its bound covers every member', () => {
    const { members, pool, g } = rig();
    pool.sync();
    expect(pool.mesh.matrixAutoUpdate).toBe(false);
    expect(pool.mesh.matrixWorldAutoUpdate).toBe(false);
    expect(pool.mesh.matrixWorld.equals(new Matrix4())).toBe(true);
    const sphere = g.boundingSphere!;
    for (const m of members) {
      const p = new Vector3(...(VERTS[1] as [number, number, number])).applyMatrix4(m.matrixWorld);
      expect(sphere.distanceToPoint(p)).toBeLessThanOrEqual(0);
    }
  });

  it('the pool\'s matrices are the float32 of each member\'s matrixWorld, in member order, rewritten when the pool changes', () => {
    const { parent, members, pool } = rig();
    pool.sync();
    const w = pool.matrices()!;
    expect(w).toBeInstanceOf(Float32Array);
    for (let i = 0; i < 3; i++) expect(Array.from(w.subarray(i * 16, i * 16 + 16))).toEqual(Array.from(asFloat(members[i]!.matrixWorld)));
    // The whole pool stood down and back with its parent moved between: a member joins with the matrix it has THEN.
    holdAlone(members[1]!);
    pool.sync();
    expect(pool.pooled()).toBe(2);
    expect(Array.from(w.subarray(16, 32))).toEqual(Array.from(asFloat(members[1]!.matrixWorld)));
    releaseAlone(members[1]!);
    pool.sync();
    expect(pool.pooled()).toBe(3);
    expect(Array.from(pool.matrices()!.subarray(16, 32))).toEqual(Array.from(asFloat(members[1]!.matrixWorld)));
    expect(parent.children.length).toBe(4);
  });

  it('a member with normals gets the normal matrix three makes of its matrixWorld, float32, beside its world matrix', () => {
    const { members, pool } = rig(true);
    pool.sync();
    const n = pool.normalMatrices()!;
    expect(n).toBeInstanceOf(Float32Array);
    for (let i = 0; i < 3; i++) {
      const want = new Matrix3().getNormalMatrix(members[i]!.matrixWorld).elements;
      // a mat3 as the upper 3x3 of a mat4, column-major: the columns are the matrix's
      const got = Array.from(n.subarray(i * 16, i * 16 + 16));
      expect([got[0], got[1], got[2], got[4], got[5], got[6], got[8], got[9], got[10]]).toEqual(Array.from(Float32Array.from(want)));
    }
    expect(rig().pool.normalMatrices()).toBeNull();
  });
});

describe('the pooled vertex is placed as the unpooled draw places it (float32 at every operation)', () => {
  const V = camera();

  it('the old bake does not equal the unpooled draw: V * fround(M * p) differs from (V * M) * p at a map\'s size', () => {
    const { members } = rig();
    let differing = 0, total = 0;
    for (const m of members) for (const p of VERTS) {
      const W = asFloat(m.matrixWorld);
      const unpooled = mulV(mul44(V, W), p).slice(0, 3);
      const baked = mulV(V, mulV(W, p).slice(0, 3)).slice(0, 3);
      total++;
      if (!same(unpooled, baked)) differing++;
    }
    expect(total).toBe(9);
    expect(differing).toBeGreaterThan(0);
  });

  it('the pooled material\'s view position is (cameraViewMatrix * W[member]) * positionLocal and its world position W[member] * positionLocal', () => {
    const { members, pool, g } = rig();
    pool.sync();
    const w = pool.matrices()!;
    const position = g.getAttribute('position'), member = g.getAttribute('poolMember');
    expect(member).toBeDefined();
    const identity = asFloat(new Matrix4());
    for (let at = 0; at < 9; at++) {
      const i = member.getX(at), W = w.subarray(i * 16, i * 16 + 16);
      const p = [position.getX(at), position.getY(at), position.getZ(at)];
      const own = members[i]!, op = VERTS[at % 3]!;
      // the unpooled draw: the mesh's own float32 matrixWorld, the camera's, the member's own geometry
      const unpooledView = mulV(mul44(V, asFloat(own.matrixWorld)), op).slice(0, 3);
      const unpooledWorld = mulV(asFloat(own.matrixWorld), op).slice(0, 3);
      // the pool's: the matrix from the pool's array, the vertex from the pool's attribute
      expect(same(mulV(mul44(V, W), p).slice(0, 3), unpooledView)).toBe(true);
      // positionWorld through the pool mesh's identity, applied to `positionLocal` = W * p (the shader's own assignment):
      const local = mulV(W, p).slice(0, 3);
      expect(same(mulV(identity, local).slice(0, 3), unpooledWorld)).toBe(true);
    }
  });
});

// ---- the shader the pool's material emits --------------------------------------------------------------------------------
const canvas = { style: {}, width: 1, height: 1, addEventListener() {}, removeEventListener() {}, getContext: () => null } as unknown as HTMLCanvasElement;
const webgpu = new WebGPURenderer({ canvas });
const webgl = new WebGPURenderer({ canvas, forceWebGL: true });
for (const r of [webgpu, webgl]) (r.backend as unknown as { capabilities: unknown }).capabilities = { getUniformBufferLimit: () => 16384 };
type Builder = { material: Material; camera: PerspectiveCamera; scene: Scene; build(): void; vertexShader: string; fragmentShader: string };
function build(kind: 'wgsl' | 'glsl', mesh: Mesh): { vertex: string; fragment: string } {
  const B = kind === 'wgsl' ? WGSLNodeBuilder : GLSLNodeBuilder;
  const b = new B(mesh, (kind === 'wgsl' ? webgpu : webgl) as never) as unknown as Builder;
  b.material = mesh.material as Material;
  b.camera = new PerspectiveCamera();
  b.scene = new Scene();
  b.build();
  return { vertex: b.vertexShader, fragment: b.fragmentShader };
}

describe('the pool\'s program', () => {
  it.each(['wgsl', 'glsl'] as const)('%s: the view position is the camera matrix times the member\'s matrix times the local position; no matrix is baked', (kind) => {
    const { pool, members, rest } = rig();
    pool.sync();
    const pooled = build(kind, pool.mesh).vertex;
    const alone = build(kind, members[0]!).vertex;
    expect(pooled).toContain('poolMember');
    expect(alone).not.toContain('poolMember');
    // the member's matrix comes from the pool's buffer by the vertex's index, the camera's matrix on its left
    expect(pooled).toMatch(/modelViewMatrix = \( (?:render\.)?cameraViewMatrix \* \w+(?:\.value)?\[ \w+\( poolMember \) \] \);/);
    // the view position takes the RAW attribute (never `positionLocal`, which the world position's `W * p` has replaced)
    expect(pooled).toMatch(/v_positionView = \( modelViewMatrix \* vec4(?:<f32>)?\( position, 1\.0 \) \)\.xyz;/);
    // the world position's `positionLocal = W[member] * positionLocal`, the member's own matrix again
    expect(pooled).toMatch(/positionLocal = \( \w+(?:\.value)?\[ \w+\( poolMember \) \] \* vec4(?:<f32>)?\( positionLocal, 1\.0 \) \)\.xyz;/);
    // and the unpooled draw's own is `modelViewMatrix = cameraViewMatrix * modelWorldMatrix`, then `* positionLocal`
    expect(alone).toMatch(/modelViewMatrix = \( (?:render\.)?cameraViewMatrix \* \w+(?:\.\w+)? \);/);
    expect(alone).toMatch(/v_positionView = \( modelViewMatrix \* vec4(?:<f32>)?\( positionLocal, 1\.0 \) \)\.xyz;/);
    expect(rest).toBe(members[0]!.material);
  });

  it('the program is shared by pools of one size class: its buffer node is one for all', () => {
    const a = rig().pool, b = rig().pool;
    a.sync(); b.sync();
    expect(build('glsl', a.mesh).vertex).toBe(build('glsl', b.mesh).vertex);
  });
});


// ---- admission: the gapless rule against the live orders -----------------------------------------------------------------
/** A pool of members at the given `renderOrder`s, exact and gapless; `stand` is its engine-order switch. */
function ordered(orders: readonly number[], stand = { on: false }) {
  const parent = new Group();
  const rest = new WorldMeshMaterial();
  const members = orders.map((o, i) => {
    const m = new Mesh(triangle(0.25), rest);
    m.position.set(i * 10, 0, 0);
    m.updateMatrix();
    m.matrixAutoUpdate = false;
    m.renderOrder = o;
    parent.add(m);
    return m;
  });
  parent.updateMatrixWorld(true);
  const pool = makeLodPool(members, rest, parent, 'gapless pool', { exact: true, gapless: true, standDown: () => stand.on });
  return { parent, members, pool, stand };
}
/** The live orders `sync` is handed: the members', every other draw's, ascending. */
const live = (...orders: number[]): number[] => orders.sort((a, b) => a - b);

describe('the gapless admission (the live orders)', () => {
  it('a gapless group is pooled when nothing lies between its members, and drawn at its first member\'s order', () => {
    const { members, pool } = ordered([1, 2, 3]);
    pool.sync(live(0, 1, 2, 3, 4, 7));          // others at 0, 4 and 7: beside, never between
    expect(pool.pooled()).toBe(3);
    expect(pool.mesh.renderOrder).toBe(1);
    expect(pool.mesh.visible).toBe(true);
    for (const m of members) expect(m.layers.mask).toBe(0);
    // listed in member order
    const g = pool.mesh.geometry;
    expect(Array.from({ length: g.drawRange.count }, (_, k) => g.index!.getX(k))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('a gapless group is refused when a non-member\'s order lies strictly between its members\'', () => {
    const { members, pool } = ordered([1, 2, 3]);
    pool.sync(live(0, 1, 2, 2.5, 3));
    expect(pool.pooled()).toBe(0);
    expect(pool.mesh.visible).toBe(false);
    for (const m of members) expect(m.layers.mask).toBe(1);
  });

  it('a gapless group is refused when a member ties a non-member, and pooled where only members tie one another', () => {
    const tied = ordered([1, 2, 3]);
    tied.pool.sync(live(0, 1, 2, 2, 3));        // a second draw at order 2
    expect(tied.pool.pooled()).toBe(0);
    const own = ordered([1, 2, 2, 3]);
    own.pool.sync(live(0, 1, 2, 2, 3));         // the two at 2 are both members
    expect(own.pool.pooled()).toBe(4);
  });

  it('a pool is refused without the live orders, and when its members\' orders no longer ascend', () => {
    const a = ordered([1, 2, 3]);
    a.pool.sync();
    expect(a.pool.pooled()).toBe(0);
    const b = ordered([1, 2, 3]);
    b.members[2]!.renderOrder = 1.5;            // renumbered: member 2 now sorts before member 1
    b.pool.sync(live(0, 1, 1.5, 2));
    expect(b.pool.pooled()).toBe(0);
  });

  it('a draw that appears between two members later takes the pool down at once, and it comes back when the draw goes', () => {
    const { members, pool } = ordered([1, 2, 3]);
    pool.sync(live(0, 1, 2, 3));
    expect(pool.pooled()).toBe(3);
    pool.sync(live(0, 1, 2, 2.5, 3));
    expect(pool.pooled()).toBe(0);
    for (const m of members) expect(m.layers.mask).toBe(1);
    pool.sync(live(0, 1, 2, 3));
    expect(pool.pooled()).toBe(3);
  });

  it('the pool stands down under the engine order (and the members draw as before), and returns with it off', () => {
    const stand = { on: false };
    const { members, pool } = ordered([1, 2, 3], stand);
    pool.sync(live(0, 1, 2, 3));
    expect(pool.pooled()).toBe(3);
    stand.on = true;
    pool.sync(live(0, 1, 2, 3));
    expect(pool.pooled()).toBe(0);
    expect(pool.mesh.visible).toBe(false);
    for (const m of members) expect(m.layers.mask).toBe(1);
    stand.on = false;
    pool.sync(live(0, 1, 2, 3));
    expect(pool.pooled()).toBe(3);
  });

  it('a member whose matrixWorld changes while pooled leaves the pool in the same frame, for good', () => {
    const { parent, members, pool } = ordered([1, 2, 3]);
    pool.sync(live(0, 1, 2, 3));
    expect(pool.pooled()).toBe(3);
    members[1]!.matrixWorld.elements[12] += 1;   // its world matrix moved (its parent did, a path wrote it)
    pool.sync(live(0, 1, 2, 3));
    expect(members[1]!.layers.mask).toBe(1);     // drawn alone: its own matrixWorld is the draw's
    expect(pool.pooled()).toBe(0);               // the gap it leaves is another draw's: the others leave with it
    members[1]!.matrixWorld.elements[12] -= 1;
    parent.updateMatrixWorld(true);
    pool.sync(live(0, 1, 2, 3));
    expect(pool.pooled()).toBe(0);               // moved once: never pooled again
  });

  it('a pool the cap cuts: no pool holds more than the smallest uniform block takes', async () => {
    const { LOD_POOL_CAP, lodPoolBucket } = await import('../src/lodPoolExact');
    expect(LOD_POOL_CAP * 64).toBeLessThanOrEqual(16384);   // MAX_UNIFORM_BLOCK_SIZE's WebGL2 minimum
    expect([1, 8, 9, 169, 256].map(lodPoolBucket)).toEqual([8, 8, 16, 256, 256]);
  });
});
