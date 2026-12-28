import {
  AddEquation, BackSide, Box3, BufferAttribute, BufferGeometry, CustomBlending, LessEqualDepth, Matrix3, Matrix4, Mesh, NoBlending, NormalBlending,
  OneFactor, Sphere, Vector3, ZeroFactor, type Material, type Object3D,
} from 'three';
import { LOD_POOL_DRAW, LOD_POOLED, heldAlone } from './drawAlone';
import { LOD_POOL_MEMBER, lodPoolBucket, type PoolArrays } from './lodPoolExact';
import { pageSettings } from './pageStore';
import { isRunDraw, isRunMember } from './runMembers';

/**
 * CFB H7 (plan 2026-11-30-cpu-frame-budget; from the tester's session): the ramped LOD placements that are AT REST and
 * share a material, drawn as one mesh. A ramped band's placements are each their own mesh because each fades through
 * its own opacity (`./world`, research 439 s4a; LATER 1136) -- but a placement on its band's plateau is drawn with the
 * shared material and no opacity at all. On the console's heavy view of MP2 the tank railings are 110 such draws
 * (#980's census); instancing does not reach them (one geometry a prop entry, its lighting baked by the entry's turn:
 * a first cut of this, one instanced draw a part, took 110 to 42).
 *
 * A CPU-side browser adaptation behind a switch, off by default; nothing the game computes changes. The pool holds a
 * copy of every member's base lanes (position through the member's matrix, uv, colour, and the normal through its
 * normal matrix where the members carry one; the base material reads no other) and an index that lists only the
 * members it draws now. Every frame, after the world has settled each placement's visibility and material: a member in
 * the scene, visible, drawn with the rest material and standing where it was copied is taken off the camera's layers
 * and listed; any other member (fading through its twin, hidden, moved, not yet revealed) is drawn exactly as before.
 * A member's detail and env passes are its children with their own layers and are untouched. A re-light of a member's colours is copied when its attribute's version moves.
 *
 * What it can move: a position is rounded once to float32 here where the GPU carried the member's matrix, and opaque
 * draws change their order. Held to opaque, depth-writing, depth-tested materials that blend nothing, where the depth
 * test decides the picture; the pixel comparison says how far it moves a pixel. A change made to a member after `sync`
 * in the same frame is seen one frame late. Left as they were: a mirrored placement (the winding), a member that moves.
 *
 * XBOX-PERF piece 2, T4 (the pool's enablement plan, findings (b), (c), (d)): admission. A member is pooled only with
 * nothing hung under it (a detail or env pass draws through the member's own matrix, less-or-equal against its depth),
 * no lane but position, uv, colour and normal, the pool draw's layers, no open hold (`./drawAlone`: an effect light's
 * reach, drawn alone until the light ends), and the same `renderOrder` as every other wanted member -- numbered apart (the
 * engine order numbers each placement), none is pooled, so the pool's draw never jumps a draw. The material must draw a
 * plain copy (`drawsPlain`). The pool's own mesh is flagged `LOD_POOL_DRAW` and answers no ray; a member it draws is
 * flagged `LOD_POOLED`, the flag cleared wherever it leaves (`sync`, `dispose`). Never a merged run's draw nor a run's
 * member (XBOX-PERF piece 5, `./worldMerge`; their flags `./runMembers`'): a banded single placement's run is drawn by the
 * very branch whose draws are the pool's candidates (`./world`), and its draw stands for its members, the readers' surfaces.
 * Re-cut over agent/next c28d2668b1 as agent/xp-poolexact2: 4b296522e (xp-poolexact e9fecb25c6's net diff, squashed) and this line.
 * Credit: the pool began as #1010's H7 (54acb01d8d), the Xbox contributor's; re-cut over agent/next as the net of
 * 094f390f7f..e9fecb25c6 (agent/xp-poolexact and its family, kept untouched).
 * LOD pool fold n1 (the census's per-placement record made in a development build alone): b8912a3ea (red), 6af3a3b21, this line.
 */
export interface LodPool {
  readonly mesh: Mesh;
  /** The members drawn by the pool now. */
  pooled(): number;
  /**
   * `orders`: every walk draw's live `renderOrder`, ascending, the members' own among them -- read by a `gapless` pool
   * alone (the exact pool's admission, below).
   */
  sync(orders?: readonly number[]): void;
  dispose(): void;
  /** The exact pool's float32 world matrices, sixteen a member in member order (what the program reads); null if baked. */
  matrices(): Float32Array | null;
  /** The exact pool's normal matrices (a mat3 in the upper 3x3 of a mat4 a member), when its members carry normals. */
  normalMatrices(): Float32Array | null;
}

/**
 * XBOX-PERF piece 2, the pool made exact (`./lodPoolExact`). `exact`: nothing is baked -- a vertex keeps the member's own
 * local position, carries the member's index, and the pool's material places it through the member's own world matrix
 * as an unpooled draw does; the pool's matrices are written when a member joins and are never per frame. `gapless`
 * (exact only): the members may span `renderOrder`s where no other draw's order lies between theirs and none ties them
 * (checked every sync against `sync`'s `orders`), the pool drawn at its first member's order. `standDown`: true stands the
 * whole pool down (the engine order's own numbering is on). A member whose `matrixWorld` changes leaves the pool for good.
 */
export interface LodPoolOptions { exact?: boolean; gapless?: boolean; standDown?: () => boolean }

type Lane = BufferAttribute & { data?: { version: number } };
const versionOf = (a: Lane): number => a.data?.version ?? a.version;

/** The key two members must share to be pooled together, beside their material: the lanes' shapes. */
export function lodPoolShape(mesh: Mesh): string | null {
  const g = mesh.geometry;
  const p = g.getAttribute('position'), uv = g.getAttribute('uv'), c = g.getAttribute('color');
  if (!p || !uv || !c || p.itemSize !== 3 || uv.itemSize !== 2) return null;
  if (g.groups.length !== 0 || g.drawRange.start !== 0 || g.drawRange.count !== Infinity) return null;
  if (Object.keys(g.morphAttributes).length !== 0) return null;
  return `c${c.itemSize}`;
}

/**
 * Whether a material draws as a plain copy, so its draw order is the depth test's alone. Guards the readers'
 * findings on 54acb01d8d: under the engine's order a blended walk draw sits in the opaque list and writes depth with
 * its factors kept (`./materialSpec` `drawState`; `./world` `blendFactorsFor` puts them on as `CustomBlending`), so
 * `transparent` alone passed it. The world's unblended state is `CustomBlending` One, Zero on the colour and Zero, One on the alpha (the
 * canvas's alpha kept); three's `NoBlending`, and its `NormalBlending` on an opaque material, draw unblended too.
 */
function blendsNothing(m: Material): boolean {
  if (m.blending === NoBlending) return true;
  if (m.blending === NormalBlending) return !m.transparent;
  if (m.blending !== CustomBlending) return false;
  if (m.blendEquation !== AddEquation || (m.blendEquationAlpha !== null && m.blendEquationAlpha !== AddEquation)) return false;
  if (m.blendSrc !== OneFactor || m.blendDst !== ZeroFactor) return false;
  const src = m.blendSrcAlpha ?? m.blendSrc, dst = m.blendDstAlpha ?? m.blendDst;
  return (src === OneFactor && dst === ZeroFactor) || (src === ZeroFactor && dst === OneFactor);
}

/**
 * T4 (the plan's "opaque means opaque"): every state that could make a draw's order matter or its pixels differ from a
 * plain depth-tested copy -- shown, in the opaque list, depth written and tested less-or-equal (three's default, the
 * world's), colour written, no stencil, offset, alpha coverage or hash, no back faces alone, no wireframe, and no blend.
 */
function drawsPlain(m: Material): boolean {
  return m.visible && !m.transparent && m.depthWrite && m.depthTest && m.depthFunc === LessEqualDepth && m.colorWrite
    && !m.stencilWrite && !m.polygonOffset && !m.alphaToCoverage && !m.alphaHash && m.side !== BackSide
    && (m as Material & { wireframe?: boolean }).wireframe !== true && blendsNothing(m);
}

/** The lanes the pool's copy carries; a member with any other is never pooled (its draw would read what the copy lacks). */
const POOL_LANES = new Set(['position', 'uv', 'color', 'normal']);

/** A raycast that answers nothing: the pool's draw is a stand-in, never a surface (T2's readers; the Forge's picks). */
function answersNoRay(): void { /* the members answer through their own */ }

/**
 * Whether a pool of members at `own` (ascending, the members' live orders) lies where no other draw does: of `all` (every
 * walk draw's live order, ascending, the members' included) none other lies strictly between the lowest and the highest, and no
 * order of `own` is shared with a draw that is not a member. Equal orders among members are the pool's one residual
 * (drawn in member order, where three's depth sort ordered them).
 */
export function holdsGapless(own: readonly number[], all: readonly number[]): boolean {
  const lo = own[0]!, hi = own[own.length - 1]!;
  if (firstAtLeast(all, hi) - firstAbove(all, lo) !== firstAtLeast(own, hi) - firstAbove(own, lo)) return false;   // a draw between
  for (const v of own) if (firstAbove(all, v) - firstAtLeast(all, v) !== firstAbove(own, v) - firstAtLeast(own, v)) return false;   // a tie
  return true;
}

export function makeLodPool(members: readonly Mesh[], rest: Material, parent: Object3D, name: string, options: LodPoolOptions = {}): LodPool {
  const exact = options.exact === true, gapless = exact && options.gapless === true;
  const n = members.length;
  const vertexAt: number[] = [], indexAt: number[] = [];
  let vertices = 0, indices = 0;
  for (const m of members) {
    vertexAt.push(vertices); indexAt.push(indices);
    const count = m.geometry.getAttribute('position').count;
    vertices += count;
    indices += m.geometry.index ? m.geometry.index.count : count;
  }
  const colourSize = members[0]!.geometry.getAttribute('color').itemSize;
  // The readers' findings on 54acb01d8d: a reflective part's shared geometry carries normals (`./world` `addEnv`) and
  // the receiving graph reads them (`./charShadow` `shadowFactor`, `normalWorld`), so the pool carries them too.
  // Members that disagree -- some with normals, some without -- are never pooled: none is invented.
  const withNormals = members.filter((m) => m.geometry.getAttribute('normal')?.itemSize === 3).length;
  const normalled = withNormals === n;
  const refused = withNormals !== 0 && !normalled;
  const normals = normalled ? new Float32Array(vertices * 3) : null;
  const turn = new Matrix3();
  const positions = new Float32Array(vertices * 3), uvs = new Float32Array(vertices * 2), colours = new Float32Array(vertices * colourSize);
  const source = new Uint32Array(indices), listed = new Uint32Array(indices);
  const at = members.map(() => new Matrix4());
  const colourVersion = members.map(() => -1);
  const placed = members.map((m) => ({ position: m.position.clone(), quaternion: m.quaternion.clone(), scale: m.scale.clone() }));
  const fixed = members.map(() => true);      // false: mirrored, or moved since the copy -- never pooled again
  // T4: a member with a lane the copy does not carry (a detail pass's `detailCentroid`, `./world` `addDetail`) is never
  // pooled; read once, here: every lane `./world` gives a placement is on it before the pools are built.
  const plain = members.map((m) => Object.keys(m.geometry.attributes).every((lane) => POOL_LANES.has(lane)));
  // XBOX-PERF piece 5 (the world merge) and piece 1 (the held arm): a merged run's draw (`isRunDraw`) is the cameras' draw
  // of its packets, its members hung under it for the readers; a run's member (`isRunMember`) is drawn in its run's place or
  // not at all. Neither is ever pooled, whatever else holds: read once, here -- `./world` flags them as it builds, before the
  // pools are made (the census records a run's draw pooled under no rule; a member is no candidate).
  const unmerged = members.map((m) => !isRunDraw(m) && !isRunMember(m));
  const v = new Vector3();
  // The exact pool: the member index a vertex carries, the members' matrices as the program reads them, and what was last
  // seen of each member's `matrixWorld` (the first sync reads them: the world's matrices settle after the pools are made).
  const bucket = lodPoolBucket(n);
  const memberOf = exact ? new Float32Array(vertices) : null;
  const matrices = exact ? new Float32Array(bucket * 16) : null;
  const normalMatrices = exact && normals ? new Float32Array(bucket * 16) : null;
  const seen = members.map(() => new Matrix4());
  let ready = false;
  const record = (i: number): void => {
    const m = members[i]!;
    seen[i]!.copy(m.matrixWorld);
    matrices!.set(m.matrixWorld.elements, i * 16);            // the float32 of the doubles: what three uploads as `modelWorldMatrix`
    if (normalMatrices) {
      const e = turn.getNormalMatrix(m.matrixWorld).elements;   // `ModelNode.js` L113's matrix, made the same way
      normalMatrices.set([e[0]!, e[1]!, e[2]!, 0, e[3]!, e[4]!, e[5]!, 0, e[6]!, e[7]!, e[8]!, 0, 0, 0, 0, 1], i * 16);
    }
  };
  const copyColours = (i: number): void => {
    const c = members[i]!.geometry.getAttribute('color') as Lane;
    for (let k = 0; k < c.count; k++) for (let j = 0; j < colourSize; j++) colours[(vertexAt[i]! + k) * colourSize + j] = c.getComponent(k, j);
    colourVersion[i] = versionOf(c);
  };
  for (let i = 0; i < n; i++) {
    const m = members[i]!, g = m.geometry, base = vertexAt[i]!;
    if (m.matrixAutoUpdate) m.updateMatrix();
    at[i]!.copy(m.matrix);
    if (m.matrix.determinant() <= 0) fixed[i] = false;
    const p = g.getAttribute('position'), uv = g.getAttribute('uv');
    // Element by element, never `.array`: an interleaved lane's array is the whole shared buffer (#980's spikes).
    for (let k = 0; k < p.count; k++) {
      if (exact) { positions[(base + k) * 3] = p.getX(k); positions[(base + k) * 3 + 1] = p.getY(k); positions[(base + k) * 3 + 2] = p.getZ(k); memberOf![base + k] = i; }
      else v.fromBufferAttribute(p, k).applyMatrix4(m.matrix).toArray(positions, (base + k) * 3);
      uvs[(base + k) * 2] = uv.getX(k); uvs[(base + k) * 2 + 1] = uv.getY(k);
    }
    // A normal through the inverse transpose of the matrix's 3x3, renormalised (a placement may scale, not uniformly):
    // what the member's own draw does with its normal matrix. A zero normal stays zero.
    if (normals) {
      const nl = g.getAttribute('normal');
      if (exact) for (let k = 0; k < nl.count; k++) { normals[(base + k) * 3] = nl.getX(k); normals[(base + k) * 3 + 1] = nl.getY(k); normals[(base + k) * 3 + 2] = nl.getZ(k); }
      else {
        turn.getNormalMatrix(m.matrix);
        for (let k = 0; k < nl.count; k++) v.fromBufferAttribute(nl, k).applyMatrix3(turn).normalize().toArray(normals, (base + k) * 3);
      }
    }
    copyColours(i);
    const count = g.index ? g.index.count : p.count;
    for (let k = 0; k < count; k++) source[indexAt[i]! + k] = (g.index ? g.index.getX(k) : k) + base;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
  if (normals) geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  const colour = new BufferAttribute(colours, colourSize);
  geometry.setAttribute('color', colour);
  const index = new BufferAttribute(listed, 1);
  geometry.setIndex(index);
  geometry.setDrawRange(0, 0);
  if (memberOf) geometry.setAttribute(LOD_POOL_MEMBER, new BufferAttribute(memberOf, 1));
  if (!exact) { geometry.computeBoundingSphere(); geometry.computeBoundingBox(); }
  const mesh = new Mesh(geometry, rest);
  mesh.name = name;
  mesh.matrixAutoUpdate = false;
  if (exact) {
    // At the identity for good: the members' matrices carry the placement (`matrixWorld` is never composed again).
    mesh.matrixWorldAutoUpdate = false;
    const carried = mesh as Mesh & PoolArrays;
    carried.poolMatrices = matrices!;
    if (normalMatrices) carried.poolNormals = normalMatrices;
  }
  mesh.visible = false;
  mesh.userData[LOD_POOL_DRAW] = true;         // T2's readers pass over it (`./drawAlone`)
  mesh.raycast = answersNoRay;
  parent.add(mesh);
  const inPool = members.map(() => false);
  const layers = members.map((m) => m.layers.mask);
  const wanted = members.map(() => false);
  const wantedOrders = (): number[] => members.filter((_, i) => wanted[i]).map((m) => m.renderOrder);
  let count = 0;
  return {
    mesh,
    pooled: () => count,
    matrices: () => matrices,
    normalMatrices: () => normalMatrices,
    sync: (orders = []) => {
      const ok = !refused && drawsPlain(rest) && options.standDown?.() !== true;
      let changed = false, relit = false, order = NaN, apart = false, ownLast = -Infinity;
      if (exact && !ready) {
        ready = true;
        for (let i = 0; i < n; i++) record(i);
        const box = new Box3();
        for (let i = 0; i < n; i++) {
          const m = members[i]!, p = m.geometry.getAttribute('position');
          for (let k = 0; k < p.count; k++) box.expandByPoint(v.fromBufferAttribute(p, k).applyMatrix4(m.matrixWorld));
        }
        geometry.boundingBox = box;
        geometry.boundingSphere = box.isEmpty() ? new Sphere() : box.getBoundingSphere(new Sphere());
        geometry.boundingSphere.radius += 1e-3 * Math.max(1, geometry.boundingSphere.radius);   // more is fine, never less
      }
      for (let i = 0; i < n; i++) {
        const m = members[i]!;
        if (exact && fixed[i] && !seen[i]!.equals(m.matrixWorld)) fixed[i] = false;   // a moved member leaves for good
        // A movable placement (`./world` `movableMesh`) composes its own matrix every frame from its position, turn and
        // scale: those are compared as they stand (the console's profile: composing every member here cost 1.6 % of
        // the frame); a frozen one by its matrix.
        if (fixed[i]) {
          const moved = m.matrixAutoUpdate
            ? !m.position.equals(placed[i]!.position) || !m.quaternion.equals(placed[i]!.quaternion) || !m.scale.equals(placed[i]!.scale)
            : !at[i]!.equals(m.matrix);
          if (moved) fixed[i] = false;
        }
        // T4: nothing hung under it (finding (b)), the pool draw's layers (its own while pooled, kept in `layers`), no
        // open hold (finding (c)).
        const want = ok && fixed[i]! && plain[i]! && unmerged[i]! && m.parent === parent && m.visible && m.material === rest
          && m.children.length === 0 && (inPool[i] ? layers[i]! : m.layers.mask) === mesh.layers.mask && !heldAlone(m);
        wanted[i] = want;
        // Finding (d): one order a pool -- the wanted members numbered apart, none is pooled.
        if (want) {
          if (Number.isNaN(order)) order = m.renderOrder;
          else if (gapless) { if (m.renderOrder < ownLast) apart = true; }
          else if (m.renderOrder !== order) apart = true;
          ownLast = m.renderOrder;
        }
      }
      // A gapless pool spans orders where no other draw's lies between its members' and none ties one of them.
      if (gapless && !apart && !Number.isNaN(order) && !holdsGapless(wantedOrders(), orders)) apart = true;
      for (let i = 0; i < n; i++) {
        const m = members[i]!;
        if (wanted[i] && !apart) {
          if (!inPool[i]) { if (exact) record(i); inPool[i] = true; layers[i] = m.layers.mask; m.layers.mask = 0; m.userData[LOD_POOLED] = true; count++; changed = true; }
          if (versionOf(m.geometry.getAttribute('color') as Lane) !== colourVersion[i]) { copyColours(i); relit = true; }
        } else if (inPool[i]) {
          inPool[i] = false; m.layers.mask = layers[i]!; delete m.userData[LOD_POOLED]; count--; changed = true;
        }
      }
      if (changed) {
        let to = 0;
        for (let i = 0; i < n; i++) {
          if (!inPool[i]) continue;
          const from = indexAt[i]!, end = i + 1 < n ? indexAt[i + 1]! : indices;
          listed.set(source.subarray(from, end), to);
          to += end - from;
        }
        index.needsUpdate = true;
        geometry.setDrawRange(0, to);
      }
      if (relit) colour.needsUpdate = true;
      mesh.visible = count > 0;
      if (count > 0) mesh.renderOrder = order;
    },
    dispose: () => {
      for (let i = 0; i < n; i++) if (inPool[i]) { inPool[i] = false; members[i]!.layers.mask = layers[i]!; delete members[i]!.userData[LOD_POOLED]; }
      count = 0;
      mesh.removeFromParent();
      geometry.dispose();
    },
  };
}

/**
 * XBOX-PERF piece 2, T1 (the pool's enablement plan; a product-track instrument: grouping only, nothing drawn changes):
 * how the pool's candidates -- every per-placement banded draw `./world` builds (a ramped band's placements, and a banded
 * part's one placement) -- fall into pools under a grouping rule. Pure: no scene, no draw, no state.
 * - `material`: the pool as built since CFB H7 -- the rest material and the lanes' shape (`lodPoolShape`), first seen
 *   first. One pool may hold many parts at many walk orders (the plan's finding (d)).
 * - `part`: one part a pool -- the part's walk order added to the key, so no pool spans two draw orders.
 * - `partBare`: one part a pool, a candidate with a detail or environment pass hung under it refused (finding (b)).
 * A candidate with no shape (its geometry refused, a crane's rider, or a merged run's draw) is pooled under no rule; a pool
 * is two or more.
 */
export type LodPoolRule = 'material' | 'part' | 'partBare' | 'gapless';
/**
 * The rules the census checks with one part a pool's invariants. `gapless` (`groupLodPoolGapless`) is reported beside
 * them, not in this list: its pools span orders by design.
 */
export const LOD_POOL_RULES: readonly Exclude<LodPoolRule, 'gapless'>[] = ['material', 'part', 'partBare'];

/** What a rule reads of a candidate: its material (by identity), its lanes' shape, its part's walk order, a pass under it. */
export interface LodPoolCandidate {
  readonly material: object;
  readonly shape: string | null;
  readonly order: number;
  readonly pass: boolean;
}

/**
 * The pools `rule` makes of `candidates`, each in the candidates' order, by material first seen, then by key first seen.
 * `others`: the walk order of every other draw, read by `gapless` alone.
 */
export function groupLodPool<C extends LodPoolCandidate>(candidates: readonly C[], rule: LodPoolRule, others: readonly number[] = []): C[][] {
  if (rule === 'gapless') return groupLodPoolGapless(candidates, others).pools;
  const byMaterial = new Map<object, Map<string, C[]>>();
  for (const c of candidates) {
    if (c.shape === null || (rule === 'partBare' && c.pass)) continue;
    const inner = rule === 'material' ? c.shape : `${c.shape} @${c.order}`;
    let keys = byMaterial.get(c.material);
    if (!keys) byMaterial.set(c.material, keys = new Map());
    const list = keys.get(inner);
    if (list) list.push(c); else keys.set(inner, [c]);
  }
  const pools: C[][] = [];
  for (const keys of byMaterial.values()) for (const members of keys.values()) if (members.length > 1) pools.push(members);
  return pools;
}

/** `gapless`'s pools and why it cut: a non-member's order strictly between two neighbours, or a candidate tied with one. */
export interface LodPoolGapless<C> { pools: C[][]; cutsByOtherDraw: number; cutsByTie: number }

/** How many of `sorted` lie strictly between `lo` and `hi`, and how many equal `v` (binary searches). */
const firstAbove = (sorted: readonly number[], v: number): number => {
  let lo = 0, hi = sorted.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid]! <= v) lo = mid + 1; else hi = mid; }
  return lo;
};
const firstAtLeast = (sorted: readonly number[], v: number): number => {
  let lo = 0, hi = sorted.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid]! < v) lo = mid + 1; else hi = mid; }
  return lo;
};

/**
 * The census's fourth rule (XBOX-PERF piece 2, the controller's follow-on; pure). `candidates` carry their walk order;
 * `others` is the walk order of every draw that is NOT a candidate. A group is one material and lanes' shape, its
 * pass-bearing and unshaped candidates refused (each is still a draw). Sorted by order (stable), a group is cut wherever
 * any draw that is not its member -- an `others` order, another group's candidate, a refused candidate -- lies strictly
 * between two neighbours; a candidate whose order equals a non-member's is pooled with none (equal orders are decided by
 * depth every frame, `./bodyNodeOrder` `nodeOrderCompare`). Each piece of two or more is a pool, members ascending:
 * drawn at its lowest member's order, every member keeps its place against every non-member. Members tied with each
 * other are drawn in their listed order, where three's depth sort ordered them (the pool's one residual, as by part).
 */
export function groupLodPoolGapless<C extends LodPoolCandidate>(candidates: readonly C[], others: readonly number[]): LodPoolGapless<C> {
  const all = [...others, ...candidates.map((c) => c.order)].sort((a, b) => a - b);
  const groups = new Map<object, Map<string, C[]>>();
  for (const c of candidates) {
    if (c.shape === null || c.pass) continue;
    let keys = groups.get(c.material);
    if (!keys) groups.set(c.material, keys = new Map());
    const list = keys.get(c.shape);
    if (list) list.push(c); else keys.set(c.shape, [c]);
  }
  const pools: C[][] = [];
  let cutsByOtherDraw = 0, cutsByTie = 0;
  for (const keys of groups.values()) for (const list of keys.values()) {
    const members = list.slice().sort((a, b) => a.order - b.order);
    const own = members.map((m) => m.order);
    const tied = (v: number): boolean => firstAbove(all, v) - firstAtLeast(all, v) > firstAbove(own, v) - firstAtLeast(own, v);
    let run: C[] = [];
    const close = (): void => { if (run.length > 1) pools.push(run); run = []; };
    for (const m of members) {
      if (tied(m.order)) { cutsByTie++; close(); continue; }
      const last = run[run.length - 1];
      // Between two members in sorted order lies no member of this group strictly: every draw there is another's.
      if (last && firstAtLeast(all, m.order) - firstAbove(all, last.order) > 0) { cutsByOtherDraw++; close(); }
      run.push(m);
    }
    close();
  }
  return { pools, cutsByOtherDraw, cutsByTie };
}

/** The counters of a grouping: its pools, their members, and the draws before and after at rest with all in view. */
export interface LodPoolCount { pools: number; members: number; before: number; after: number }
export function lodPoolCount(candidates: number, pools: readonly (readonly unknown[])[]): LodPoolCount {
  const members = pools.reduce((s, p) => s + p.length, 0);
  return { pools: pools.length, members, before: candidates, after: candidates - members + pools.length };
}

/** One per-placement banded draw, as `./world` records it for the census (whatever the switch). */
export interface LodPoolDraw extends LodPoolCandidate {
  readonly mesh: Mesh;
  readonly material: Material;
  readonly model: string;
  readonly texture: string | null;
  /** Its placement of its part's `placements`. */
  readonly placement: number;
  readonly placements: number;
  /** A detail pass, an environment pass hung under it (`pass` is either). */
  readonly detail: boolean;
  readonly env: boolean;
  /** Its placement's matrix turns it inside out (never pooled: `makeLodPool`); it has a scene path (it may move). */
  readonly mirrored: boolean;
  readonly pathed: boolean;
}

/** `WorldView.lodPoolStats`: the pools built and the members they draw now; every candidate; each rule's pools by index. */
export interface LodPoolStats {
  readonly pools: number;
  readonly pooled: number;
  readonly draws: readonly LodPoolDraw[];
  readonly rules: Readonly<Record<LodPoolRule, { readonly pools: readonly (readonly number[])[]; readonly count: LodPoolCount }>>;
  /** `gapless`'s largest pool and its cuts (`groupLodPoolGapless`), from the other draws' orders the world passed. */
  readonly gapless: { readonly largest: number; readonly cutsByOtherDraw: number; readonly cutsByTie: number };
}

/** Reads `draws` and `built`; changes neither. `others`: every other draw's walk order, for `gapless`. */
export function lodPoolCensus(draws: readonly LodPoolDraw[], built: readonly LodPool[], others: readonly number[] = []): LodPoolStats {
  const at = new Map<LodPoolDraw, number>(draws.map((d, i) => [d, i]));
  const rules = {} as Record<LodPoolRule, { pools: number[][]; count: LodPoolCount }>;
  const put = (rule: LodPoolRule, pools: readonly LodPoolDraw[][]): void => {
    rules[rule] = { pools: pools.map((p) => p.map((d) => at.get(d)!)), count: lodPoolCount(draws.length, pools) };
  };
  for (const rule of LOD_POOL_RULES) put(rule, groupLodPool(draws, rule));
  const g = groupLodPoolGapless(draws, others);
  put('gapless', g.pools);
  return {
    pools: built.length, pooled: built.reduce((s, p) => s + p.pooled(), 0), draws: draws.slice(), rules,
    gapless: { largest: g.pools.reduce((m, p) => Math.max(m, p.length), 0), cutsByOtherDraw: g.cutsByOtherDraw, cutsByTie: g.cutsByTie },
  };
}

/**
 * The switch: off by default; a development build reads `s2u.cfb.lodpool` once at load through the page's one storage door
 * (`./pageStore` `pageSettings`; the key is in its inventory). Two values: `1` builds the BAKED pool (`partBare`: each
 * position baked through its member's matrix on the CPU, `makeLodPool`'s non-exact branch), which is NOT the unpooled draw
 * (`test/lodPoolExact.test.ts`, "the old bake does not equal the unpooled draw"); `gapless` builds the EXACT pool
 * (`./lodPoolExact`: a member's own matrix in the shader, pools across parts where no other draw lies between). Only
 * `gapless` is the exact pool: a proposal to turn the switch on names `gapless` (review L2, 2026-12-16).
 * A release build folds the read away (the literal `import.meta.env.DEV`; `test/build_cfbSwitches.test.ts`).
 */
export const LOD_POOL_SWITCH = 's2u.cfb.lodpool';
type LodPoolSwitch = 'partBare' | 'gapless' | null;
const lodPoolValue = (value: string | null | undefined): LodPoolSwitch => (value === '1' ? 'partBare' : value === 'gapless' ? 'gapless' : null);
let lodPool: LodPoolSwitch = null;
if (import.meta.env.DEV) lodPool = lodPoolValue(pageSettings.get(LOD_POOL_SWITCH));   // read through the page's one storage door
export function setLodPool(on: boolean | 'gapless'): void { lodPool = on === 'gapless' ? 'gapless' : on ? 'partBare' : null; }
export function lodPoolOn(): boolean { return lodPool !== null; }
/** The rule the switch chose: `partBare` (the baked pool) or `gapless` (the exact one); null with the switch off. */
export function lodPoolRule(): Exclude<LodPoolSwitch, null> | null { return lodPool; }
