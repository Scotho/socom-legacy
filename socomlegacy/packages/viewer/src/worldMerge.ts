import type { TexDetail } from '@s2u/archive';
import { centreOf, centroidsOf, mergeMeshes } from '@s2u/mesh';
import type { LodBand } from '@s2u/scene';
import type { LoadedMesh } from './loadMap';
import { consecutiveRuns } from './bodyNodeOrder';
import { heldOrderExempt } from './heldMerge';
import { pageSettings } from './pageStore';

/**
 * XBOX-PERF piece 5 (the world's draws merged; product track: a CPU-side browser adaptation). A prop is drawn one draw a
 * VU packet today (`./world` `buildWorld`'s props loop: an entry's `parts` are one part a packet, `loadMap.ts:684-689`),
 * and again for each detail and environment pass hung under it. Every part of one entry shares its placements -- the
 * matrix, the node path, the switch key, the mover, the cells -- and consecutive parts have consecutive places in the walk
 * (`loadMap.ts:560, 686`), so a run of them with one key, merged as source data, is the same triangles in the same order
 * through the same matrix and material: exact by construction.
 *
 * What this file is: why a part stays its own draw (`propMergeRefusal`), the merge key of one that may join a run
 * (`propRunKey`), the runs of one key in stored order cut where a place is tied (`propRuns`, over `drawPlaces`), the merge
 * of a run's parts as SOURCE data (`mergePropRun`: never an attribute's `.array`, which for the world's interleaved buffer
 * is the stride-9 whole), and whether an instanced entry's placements stand apart (`placementsApart`, task 4's
 * admission). Nothing the game computes changes. Task 2's arm is in `./world` `buildWorld` (the props' loop): a
 * single placement's runs drawn as one mesh each, never a packet that hangs a detail or environment pass
 * (`propBindsPass`), behind this file's switch (`WORLD_MERGE_SWITCH`, below). Pure but for that switch.
 * Re-cut on next c28d2668b1: merge 32ca516e1; R1 e6c98b390,ca452a359; C24 dac7bd85f,511c6f504; #980 a4cb86808,b80ef5c11.
 */

/**
 * The switch: ON by default (task 2: a single placement's consecutive packets of one key drawn as one mesh); a development
 * build reads `s2u.cfb.worldmerge === '0'` once at load, through the page's one storage door (`./pageStore`
 * `pageSettings`; the key is in its inventory, `PAGE_SETTING_KEYS`), to turn it OFF -- today's one-draw-a-packet path, no
 * run made. A release build folds the read away (the literal `import.meta.env.DEV`; `test/build_cfbSwitches.test.ts`):
 * no player can turn it off. The shape is `./bodyMerge`'s switch exactly.
 */
export const WORLD_MERGE_SWITCH = 's2u.cfb.worldmerge';
/**
 * The fresh review's F1 and F2: a merged run is the CAMERAS' draw and nothing else. `PROP_RUN_DRAW` on the run's mesh:
 * the effect lights' receivers (`./effectLights` `receiverMeshes`), the marks' clip (`./markClip` `isClipDraw`) and the
 * mark colour's ray (`./surfaceShade`) pass over it. `PROP_RUN_MEMBER` on each of its members, one mesh a packet hung under
 * it (`./world`): the packet's own triangles and bounds over the run's shared buffers, on no camera layer, read by those
 * three readers exactly as the packet's own draw was (the mark colour's ray reaches it past the layer test).
 */
export const PROP_RUN_DRAW = 'propRunDraw';
export const PROP_RUN_MEMBER = 'propRunMember';
let worldMerge = true;
if (import.meta.env.DEV) worldMerge = pageSettings.get(WORLD_MERGE_SWITCH) !== '0';   // read through the page's one storage door
export function setWorldMerge(on: boolean): void { worldMerge = on; }
export function worldMergeOn(): boolean { return worldMerge; }

/** The world's shadow-texture test (`./world` SHADOW_TEXTURE, `world.ts:443`), restated until the arm makes the two one. */
export const PROP_SHADOW_TEXTURE = /shadow/i;

/**
 * How far apart (world units) two placements' boxes must stand, on some axis, for an instanced entry's packets to be
 * merged across them (`placementsApart`). A browser adaptation of this piece, no value of the game: it only keeps a
 * merge away from placements that could meet at one depth, where the instance-major order of a merged draw could show.
 */
export const PLACEMENTS_APART_MARGIN = 1;

/** What the key reads off a prop entry (`LoadedMap.props[]`): its facade flag and its hand-built band. */
export interface PropEntry { facade: number; lod: LodBand | null }

/** Why a part stays its own draw, or null when it may join a run. */
export type PropRefusal = 'facade' | 'untextured' | 'kit' | 'alphaPass' | 'shadow' | 'doubleSided' | 'lanes';

/**
 * Whether the world's interleave would take the part's vertices: the three counts of `./worldVertices`
 * `interleaveWorldVertices` (restated, not called -- it allocates the buffer); `geometryOf` falls back to separate
 * attributes otherwise (`world.ts:2451-2460`).
 */
const lanesAgree = (part: LoadedMesh): boolean => {
  const count = part.positions.length / 3;
  return Number.isInteger(count) && part.uvs.length === count * 2 && part.colors.length / 4 === count;
};

/**
 * Why `part` of `entry` stays its own draw, checked in this order; null when it may join a run.
 * - `facade`: the entry's placements are each turned to the camera every frame (`world.ts:1641-1674`).
 * - `untextured`: the untextured count and the highlight count draws (`world.ts:1714, 2071`).
 * - `kit`: a kit node's piece the held merge leaves its own draw (`./heldMerge` `heldOrderExempt`: the thermal scope by
 *   the owner's ruling R508 (2), the silencer). A world part carries no node today (`LoadedMesh.node`, absent on the
 *   world's): a guard, the world half of #980's fixes, so the kit's per-node swap could never meet a merged draw.
 * - `alphaPass`, `shadow`: the alpha pass (`engineOrder.ts:77-79`) is ranked far to near every frame, an item a draw
 *   (`world.ts:1994-2009`); plan B3's pool is its own task.
 * - `doubleSided`: the cull bit clear, drawn `DoubleSide` (`world.ts:1088`). three 0.186 draws a material that is
 *   transparent, `DoubleSide` and not `forceSinglePass` (no world material sets it) as two passes of the whole object,
 *   back faces then front faces (`three/src/renderers/common/Renderer.js:3783-3791`; `WebGLRenderer.js:1364`, and its
 *   draw at `:2165`): packets A, B apart draw A-back, A-front, B-back, B-front, merged AB-back then AB-front, so where they
 *   overlap the blend order and the depth test's winner change. Such a packet is transparent (a) blended by its texture
 *   or vertex alpha in three's order (`world.ts:694`, the engine order off; `materialSpec.ts:268-274`), (b) in a ramped
 *   LOD band during its fade (the twin, `lodFade.ts:52`, copies the side: `world.ts:1015-1021`, `1052`), (c) on a node a
 *   program fades (`setNodeOpacity`, the same twin). The review of 2127787cab's F1: refused whatever the case.
 * - `lanes`: counts that disagree are drawn through the non-interleaved fallback.
 */
export function propMergeRefusal(part: LoadedMesh, entry: Pick<PropEntry, 'facade'>): PropRefusal | null {
  if (entry.facade !== 0) return 'facade';
  if (part.textureName === null) return 'untextured';
  if (heldOrderExempt(part.node)) return 'kit';
  if (part.alphaPass === true) return 'alphaPass';
  if (PROP_SHADOW_TEXTURE.test(part.textureName)) return 'shadow';
  if (!part.cull) return 'doubleSided';
  if (!lanesAgree(part)) return 'lanes';
  return null;
}

/**
 * The merge key of `part` of `entry`, or null when `propMergeRefusal` refuses it. Two parts share a key only when one draw
 * can hold both exactly -- everything the props loop reads off a part:
 * - the node a piece came from, where it carries one (`LoadedMesh.node`; absent on the world's): the kit shows and hides
 *   a piece by its node (`./sights` `showScopeNodes`), so two nodes' pieces never share a draw (#980's world half);
 * - the material (`materialFor`'s cache key, `world.ts:1068-1069`): texture, fog, cull, vertex alpha, texture scroll
 *   (the alpha pass is refused; the placement's scroll path and the entry's alternate state are the entry's);
 * - the bake (`geometryOf`, `rotateNormals`): `lit`, and whether the part carries normals;
 * - the environment pass (`addEnv`, `world.ts:1324-1326`): the reflection index, 0 and absent alike;
 * - the band (`part.lod ?? entry.lod`, `world.ts:1640`): its four numbers, or none -- near and far copies never join
 *   (LATER 2066's rule);
 * - for a texture that binds a detail pass (`detail[texture]`, `addDetail`, `world.ts:1348-1381`): bit 14 and the gate's
 *   range, the visual's own or the record's, as the loader splits a world draw (`mergeWorld`, `loadMap.ts:1223-1224`).
 */
export function propRunKey(part: LoadedMesh, entry: PropEntry, detail: Readonly<Record<string, Pick<TexDetail, 'range'>>>): string | null {
  if (propMergeRefusal(part, entry) !== null) return null;
  const name = part.textureName!;
  const band = part.lod ?? entry.lod;
  const record = detail[name];
  const fields: (string | number)[] = [
    name,
    part.fog ? 'F' : 'f',
    part.cull ? 'C' : 'c',                               // always 'C' now: a cull-clear part is refused ('doubleSided')
    part.vertexAlpha === true ? 'V' : 'v',
    part.scroll ? `s${part.scroll[0]},${part.scroll[1]}` : 's',
    part.lit ? 'L' : 'l',
    part.normals != null ? 'N' : 'n',
    `e${part.reflect ?? 0}`,
    band ? `b${band.nearFade[0]},${band.nearFade[1]},${band.farFade[0]},${band.farFade[1]}` : 'b',
    record ? `d${part.detailOn === false ? 0 : 1}:${part.detailRange ?? record.range}` : 'd',
    // Appended only where a piece names a node, so every world part (none does) keys exactly as before.
    ...(part.node !== undefined ? [`k${part.node}`] : []),
  ];
  return fields.join('|');
}

/**
 * Whether `part` hangs a pass under its draw: an environment pass (`./world` `addEnv`'s guard: a reflection index and
 * normals) or a detail pass (`addDetail`'s: a texture, not a shadow, that binds a detail record, and the visual's bit 14
 * not cleared). Task 2 merges no such part. Packet by packet a pass sits right after its own base (`detailRenderOrder`,
 * half a step; the env pass a quarter after that), so the order is base, pass, base, pass; a run's one base and then one
 * pass over all would let a later packet's base no longer draw over an earlier packet's pass where the two meet at one
 * depth (the passes test LessEqual and write no depth) -- not exact by construction. The census found 6 detail and 8
 * environment passes in the saving on its four maps: refused, each packet keeps its own draw and its own pass.
 */
export function propBindsPass(part: LoadedMesh, detail: Readonly<Record<string, unknown>>): boolean {
  if (part.reflect && part.normals) return true;
  const name = part.textureName;
  return name !== null && !PROP_SHADOW_TEXTURE.test(name) && !!detail[name] && part.detailOn !== false;
}

/**
 * Every place in the walk a draw of the map holds, counted: each world chunk's, each prop part's (once a part, whatever
 * its placements), each line group's -- a line group sits at its first placement's packet 0 (`loadMap.ts:680, 1894`).
 * Draws that share a `renderOrder` are ordered by depth every frame (`bodyNodeOrder.ts:51-63`), so a part whose place
 * another draw holds is never merged.
 */
export function drawPlaces(map: {
  world: readonly { order: number }[];
  props: readonly { parts: readonly { order: number }[] }[];
  lines: readonly { order: number }[] | null;
}): Map<number, number> {
  const out = new Map<number, number>();
  const add = (place: number): void => { out.set(place, (out.get(place) ?? 0) + 1); };
  for (const chunk of map.world) add(chunk.order);
  for (const prop of map.props) for (const part of prop.parts) add(part.order);
  for (const line of map.lines ?? []) add(line.order);
  return out;
}

export interface PropRun<T> {
  /** The members' key, or null for a part that stays its own draw (refused, or `tie`). */
  key: string | null;
  /** Index in `parts` of this run's first member. */
  first: number;
  members: T[];
  /** A part kept apart because its place is tied: its neighbour's (the cap), held by another draw of the map, or place 0. */
  tie: boolean;
}

/**
 * The walk's place that ties with every object outside the walk (the review of 6861b9ca87, D1). With the engine order off
 * a draw's `renderOrder` is its place scaled (`./world` `restOrder`: place times 2^-24), so place 0 is `renderOrder` 0:
 * three's default for every object that never sets one (`three/src/core/Object3D.js:327`) -- the tracer (`./fire`), the
 * bodies -- and three orders draws of one `renderOrder` by depth each frame (`three/src/renderers/common/RenderList.js:14-65`).
 * A run starting there would be placed by its first packet's depth where its later packets, each at its own `renderOrder`
 * above 0, drew after every such object (M72's sky dome: six blended packets from place 0, under a tracer). Every other
 * place's band holds no outside object's order (the review's own reading: 0.5, 0.875, 0.9375, 1 and up, 10, 10001 up),
 * but the wireframe overlays' (the Display toggle: each its source's number plus 0.001, from 0.001 up): Codex on 933d70cc14
 * (C99, finding 1). While they are shown no run is drawn, its members are (`./world` `drawRunsAsMembers`), so no cut here.
 */
const PLACE_TIED_WITH_UNSET = 0;

/**
 * `parts` (one entry's, stored order) as runs of consecutive same-key parts (`./bodyNodeOrder` `consecutiveRuns`). A part
 * whose place equals a neighbour's (`loadMap.ts:560`: a node's packets past 255 share one) or that another draw of the
 * map holds (`places`, from `drawPlaces` over the whole map: more of it than this entry's own) is a run of its own, key
 * null and `tie` set: today it is ordered against that draw by depth each frame, which a merged draw would fix. So is a
 * part at place 0 (`PLACE_TIED_WITH_UNSET`), whatever `places` says: the review of 6861b9ca87's D1, cut here rather than
 * counted in `drawPlaces` because what holds place 0 is every object outside the map (three's default order), not a draw
 * of it, and a caller without `places` must cut it too. A null-key part is a run of its own.
 */
export function propRuns<T extends { order: number }>(
  parts: readonly T[], keyOf: (part: T, index: number) => string | null, places?: ReadonlyMap<number, number>,
): PropRun<T>[] {
  const own = new Map<number, number>();
  for (const p of parts) own.set(p.order, (own.get(p.order) ?? 0) + 1);
  const tied = (i: number): boolean => {
    const place = parts[i]!.order;
    if (place === PLACE_TIED_WITH_UNSET) return true;
    if (parts[i - 1]?.order === place || parts[i + 1]?.order === place) return true;
    return places !== undefined && (places.get(place) ?? 0) > (own.get(place) ?? 0);
  };
  return consecutiveRuns(parts, (p, i) => (tied(i) ? null : keyOf(p, i)))
    .map((run) => ({ key: run.key, first: run.first, members: run.members, tie: run.key === null && tied(run.first) }));
}

const sameCentre = (a: readonly number[] | undefined, b: readonly number[] | undefined): boolean =>
  a !== undefined && b !== undefined && a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

/**
 * A run's parts merged as SOURCE data through the repository's own merge (`@s2u/mesh` `mergeMeshes`, as `loadMap`'s
 * `mergeWorld` uses it): positions, uvs, colours, normals, face normals concatenated in member order, indices rebased by
 * each member's vertex count; the run's place its first member's (`order`) and its last's (`orderEnd`); every other field
 * the first member's (the key holds them equal), so the caller builds the merged draw through its own geometry path
 * (`./world` `geometryOf`: the interleaved buffer, the lighting).
 *
 * Where it differs from `mergeMeshes` alone: (1) a member with no centroids of its own gets ITS VISUAL'S centroid
 * (`LoadedMesh.centre`, `DETAIL_CENTROID_READING`) on its vertices, as `mergeWorld` places them (`loadMap.ts:1229`) --
 * `mergeMeshes` would give it the middle of its extent, which is the fallback here only where the visual has no centre;
 * they are placed when `detailBound` (the run's texture binds a detail pass, so its gate switches each visual whole) or
 * when a member already carries them; (2) null, never a silent drop, for no parts, for parts that disagree on carrying
 * normals or face normals, or whose lanes disagree with their vertex count (a merge would invent or drop data); (3) the
 * members' `centre` is kept only where all agree.
 */
export function mergePropRun(parts: readonly LoadedMesh[], detailBound: boolean): LoadedMesh | null {
  if (parts.length === 0) return null;
  for (const k of ['normals', 'faceNormals'] as const) {
    if (!parts.every((p) => p[k] != null) && !parts.every((p) => p[k] == null)) return null;
  }
  for (const p of parts) {
    const n = p.positions.length / 3;
    if (!Number.isInteger(n) || p.uvs.length !== n * 2 || p.colors.length !== n * 4) return null;
    if (p.normals && p.normals.length !== n * 3) return null;
    if (p.faceNormals && p.faceNormals.length !== p.indices.length) return null;
    if (p.centroids && p.centroids.length !== n * 3) return null;
  }
  const place = detailBound || parts.some((p) => p.centroids !== undefined);
  const sources = place ? parts.map((p) => ({ ...p, centroids: p.centroids ?? centroidsOf(p, p.centre ?? centreOf(p)) })) : [...parts];
  const data = mergeMeshes(sources);
  const first = parts[0]!, last = parts[parts.length - 1]!;
  const merged: LoadedMesh = {
    ...first,
    ...data,
    // `mergeMeshes` keeps a name only where every part agrees and fogs a merge where any part is fogged; the key holds both
    // equal, so these are the first member's.
    textureName: first.textureName,
    fog: first.fog,
    order: first.order,
    orderEnd: last.orderEnd,
  };
  if (!parts.every((p) => sameCentre(p.centre, first.centre))) delete merged.centre;
  return merged;
}

/**
 * Whether every two of an entry's placements stand apart: each placement's box (the parts' model-space extent, its eight
 * corners through the placement's column-major matrix) separated from every other's on some axis by MORE than `margin`.
 * Plan B2: a merged instanced draw draws instance-major where one draw a packet drew packet-major, which can change a
 * pixel only where two placements meet at one depth; placements that touch or overlap keep a draw a packet. True for one
 * placement, and for an entry with no vertices.
 */
export function placementsApart(parts: readonly { positions: Float32Array }[], matrices: Float32Array, margin: number): boolean {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) {
    for (let i = 0; i + 2 < p.positions.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = p.positions[i + k]!;
        if (v < lo[k]!) lo[k] = v;
        if (v > hi[k]!) hi[k] = v;
      }
    }
  }
  if (lo[0]! > hi[0]!) return true;
  const count = Math.floor(matrices.length / 16);
  const boxes: { min: number[]; max: number[] }[] = [];
  for (let n = 0; n < count; n++) {
    const m = (j: number): number => matrices[n * 16 + j]!;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let c = 0; c < 8; c++) {
      const x = c & 1 ? hi[0]! : lo[0]!, y = c & 2 ? hi[1]! : lo[1]!, z = c & 4 ? hi[2]! : lo[2]!;
      const at = [
        m(0) * x + m(4) * y + m(8) * z + m(12),
        m(1) * x + m(5) * y + m(9) * z + m(13),
        m(2) * x + m(6) * y + m(10) * z + m(14),
      ];
      for (let k = 0; k < 3; k++) {
        if (at[k]! < min[k]!) min[k] = at[k]!;
        if (at[k]! > max[k]!) max[k] = at[k]!;
      }
    }
    boxes.push({ min, max });
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!, b = boxes[j]!;
      let apart = false;
      for (let k = 0; k < 3 && !apart; k++) apart = a.max[k]! + margin < b.min[k]! || b.max[k]! + margin < a.min[k]!;
      if (!apart) return false;
    }
  }
  return true;
}
