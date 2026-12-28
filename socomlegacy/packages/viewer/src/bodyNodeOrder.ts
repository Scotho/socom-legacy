import { Matrix4, Vector4, type Camera, type Object3D, type Scene } from 'three';

/**
 * P-1b (the CPU frame budget plan, 2026-11-30): a body's opaque pieces drawn in STORED NODE ORDER, the order research 459
 * reads off the original (reading, pending review): a node's opaque visuals are drawn in array order, unsorted
 * (`FUN_003374c0` / `FUN_003389c0`); under a node whose first visual is skinned, its bone children -- the gear on its
 * holders -- come first (`FUN_00338480`); with depth written and tested, the later of two coplanar pieces is the one seen.
 * `./bodyView` tags each piece (or each merged run of consecutive pieces, `consecutiveRuns`) with its body and its index in
 * that order; `installNodeOrderSort` makes three's opaque pass honour it.
 *
 * The opaque order is three r186's `painterSortStable` (groupOrder, renderOrder, z, id) with one change: a tagged piece
 * sorts at its BODY ROOT's depth (the root's origin through the render's camera), and among one body's pieces by its node
 * index. An untagged object keeps three's keys exactly, so a scene with no tagged piece sorts as before. Translucent pieces
 * are three's transparent list, which this does not touch; a body built unmerged (`BuildBodyOptions.unmerged`: the
 * rescued hostage's fade) is not tagged. XBOX-PERF piece 1: a held weapon's pieces are tagged the same way with their
 * parent group as the root (`tagHeldOrder`, `nodeOrderRoot`), so a weapon sorts as its own model.
 */

/** `Object3D.userData` keys: the piece's body root, and its index in stored node order. */
export const NODE_ORDER_BODY = 'nodeOrderBody';
export const NODE_ORDER = 'nodeOrder';
/** Node indices: a gear holder's pieces `fitting * FITTING_STRIDE + piece`; the body's own visuals after every one, from `OWN_VISUALS`. */
export const FITTING_STRIDE = 1000;
export const OWN_VISUALS = 1e9;

export function tagNodeOrder(object: Object3D, body: Object3D, order: number): void {
  object.userData[NODE_ORDER_BODY] = body;
  object.userData[NODE_ORDER] = order;
}

/**
 * XBOX-PERF piece 1: a held weapon's piece (`./world` `held`) names its root by a FLAG, not a reference -- its root is its
 * parent group, the weapon's own (`held`'s group, or a `clone(true)` copy's: `./sights` `cloneHeld`, `dropCopy`). three's
 * `Object3D.copy` passes `userData` through JSON, so a reference would not survive a copy; a number and a boolean do.
 */
export const NODE_ORDER_PARENT = 'nodeOrderParent';

/**
 * Research 459 sections 2.4 and 4 (a reading, the weapon against its body unread; the plan's D1): a held weapon sorts as
 * its OWN model -- at its group's depth, its pieces by stored index, never interleaved with another root's -- and
 * nothing places it in its holder's body's order (the delayed list or the bone children, `FUN_00338480`, are not
 * modelled). What would settle it: a GS dump of a held weapon drawn with its body (research 459 section 4).
 */
export const HELD_ORDER_OWN_MODEL_READING = 'the held weapon sorts as its own model at its group\'s depth' as const;

/**
 * A held weapon's piece tagged with its index in the weapon's stored order (`LoadedMesh` order in `HeldWeapon.parts`):
 * research 459 sections 2.1-2.4 (a reading: `FUN_003374c0`, `FUN_003389c0` draw a model's opaque visuals unsorted, in
 * array order; the controller's R1184). It sorts at its parent group's depth as its own model, asserting nothing about
 * the weapon against its holder's body (`HELD_ORDER_OWN_MODEL_READING`).
 */
export function tagHeldOrder(object: Object3D, order: number): void {
  object.userData[NODE_ORDER] = order;
  object.userData[NODE_ORDER_PARENT] = true;
}

/** The root a tagged piece sorts by: its body (`tagNodeOrder`), else its parent when flagged (`tagHeldOrder`); else none. */
export function nodeOrderRoot(object: Object3D): Object3D | undefined {
  const body = object.userData[NODE_ORDER_BODY] as Object3D | undefined;
  if (body) return body;
  return object.userData[NODE_ORDER_PARENT] === true && object.parent ? object.parent : undefined;
}

/**
 * Pieces in stored order grouped into runs of CONSECUTIVE pieces with one merge key. A piece whose key is null (not
 * mergeable: untextured, double-sided, translucent, a mip chain) is a run of its own with key null and ends the run before
 * it, so a merged draw never reorders pieces: its triangles keep the stored order (a draw keeps its primitives' order).
 */
export function consecutiveRuns<T>(items: readonly T[], keyOf: (item: T, index: number) => string | null): { key: string | null; first: number; members: T[] }[] {
  const runs: { key: string | null; first: number; members: T[] }[] = [];
  let open: { key: string | null; first: number; members: T[] } | null = null;
  items.forEach((item, i) => {
    const key = keyOf(item, i);
    if (key === null) { open = null; runs.push({ key: null, first: i, members: [item] }); return; }
    if (open && open.key === key) { open.members.push(item); return; }
    runs.push(open = { key, first: i, members: [item] });
  });
  return runs;
}

/** An entry of three's opaque render list, as its sort sees it. */
export interface OpaqueItem { object: Object3D; groupOrder: number; renderOrder: number; z: number; id: number }

/** The opaque order, given each item's depth key (`zOf`: the body root's depth for a tagged piece, three's `z` otherwise). */
export function nodeOrderCompare(zOf: (item: OpaqueItem) => number): (a: OpaqueItem, b: OpaqueItem) => number {
  return (a, b) => {
    if (a.groupOrder !== b.groupOrder) return a.groupOrder - b.groupOrder;
    if (a.renderOrder !== b.renderOrder) return a.renderOrder - b.renderOrder;
    const za = zOf(a), zb = zOf(b);
    if (za !== zb) return za - zb;
    const ba = nodeOrderRoot(a.object), bb = nodeOrderRoot(b.object);
    const ka = ba ? ba.id : a.id, kb = bb ? bb.id : b.id;
    if (ka !== kb) return ka - kb;
    const oa = ba ? (a.object.userData[NODE_ORDER] as number) : 0, ob = bb ? (b.object.userData[NODE_ORDER] as number) : 0;
    return oa !== ob ? oa - ob : a.id - b.id;
  };
}

interface SortableRenderer {
  setOpaqueSort(method: ((a: OpaqueItem, b: OpaqueItem) => number) | null): void;
  render(scene: Scene | Object3D, camera: Camera): unknown;
}

/**
 * Installs the node order as the renderer's opaque sort. The body roots' depths are taken through the camera of the render
 * in progress (`render` is wrapped to know it; a nested render keeps its own and gives the outer one back), computed once
 * per root per render, at the sort -- after three has brought the camera's matrices up to date for that render.
 */
export function installNodeOrderSort(renderer: SortableRenderer): void {
  const frames: { camera: Camera | null; proj: Matrix4; ready: boolean; depth: Map<Object3D, number> }[] = [];
  let level = -1;
  const v = new Vector4();
  const render = renderer.render.bind(renderer);
  renderer.render = (scene, camera) => {
    const at = ++level;
    const frame = frames[at] ??= { camera: null, proj: new Matrix4(), ready: false, depth: new Map() };
    frame.camera = camera; frame.ready = false; frame.depth.clear();
    try { return render(scene, camera); } finally { frame.camera = null; frame.depth.clear(); level = at - 1; }
  };
  const zOf = (item: OpaqueItem): number => {
    const root = nodeOrderRoot(item.object);
    const frame = level >= 0 ? frames[level] : undefined;
    if (!root || !frame?.camera) return item.z;
    let z = frame.depth.get(root);
    if (z === undefined) {
      if (!frame.ready) { frame.proj.multiplyMatrices(frame.camera.projectionMatrix, frame.camera.matrixWorldInverse); frame.ready = true; }
      z = v.set(0, 0, 0, 1).applyMatrix4(root.matrixWorld).applyMatrix4(frame.proj).z;
      frame.depth.set(root, z);
    }
    return z;
  };
  renderer.setOpaqueSort(nodeOrderCompare(zOf));
}
