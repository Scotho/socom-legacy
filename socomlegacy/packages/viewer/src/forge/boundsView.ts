/**
 * The Draw menu's Object bounds (the Forge's owner, 2026-12-11: "add a new draw toggle, that draws object/prop bounding
 * boxes"; a browser adaptation, FG.R2 -- the game has no editor): every object's box drawn at once, in the gold of the
 * box a selection draws one at a time (`./page` `refreshBox`) -- the boxes the Measure tool's Object Bounds snaps to.
 * Placed objects, the map's own props and the shapes made in Geometry mode; never the map's own world pieces, and never
 * the collision (the Collision hull switch's).
 */
import { Box3, BufferAttribute, BufferGeometry, InstancedMesh, LineBasicMaterial, LineSegments, Matrix4, Vector3, type Mesh, type Object3D } from 'three';

/** A selection box's gold (`./page` `refreshBox`'s `Box3Helper`), so the two read as the same box. */
const BOUNDS_COLOUR = 0xd8a640;
/** Fainter than a selected object's box, so many at once do not hide the world and a selection still stands out. */
const BOUNDS_OPACITY = 0.55;
/** A box smaller than this on every side (game units) is a prop drawn as nothing (squashed to hide it), not drawn. */
const NOTHING = 1e-6;

/** The twelve edges of each box, two ends an edge, xyz an end. */
export function boxEdges(boxes: readonly Box3[]): Float32Array {
  const out = new Float32Array(boxes.length * 72);
  let at = 0;
  const put = (x: number, y: number, z: number): void => { out[at++] = x; out[at++] = y; out[at++] = z; };
  for (const { min: a, max: b } of boxes) {
    const xs = [a.x, b.x], ys = [a.y, b.y], zs = [a.z, b.z];
    // Along x at each (y, z), along y at each (x, z), along z at each (x, y).
    for (const y of ys) for (const z of zs) { put(a.x, y, z); put(b.x, y, z); }
    for (const x of xs) for (const z of zs) { put(x, a.y, z); put(x, b.y, z); }
    for (const x of xs) for (const y of ys) { put(x, y, a.z); put(x, y, b.z); }
  }
  return out;
}

/**
 * The box of each of the map's own props drawn under `root` (the base view's world): a placement's meshes (marked
 * `forgeBaseProp`; an instance of a shared draw, or a mesh of its own) as one box, as its selection's (`./page`
 * `wholePropBox`). Read in one walk of the world. A mesh `shown` says is not drawn, and an instance squashed to
 * nothing, gives none.
 */
export function mapPropBoxes(root: Object3D, shown: (o: Object3D) => boolean): Box3[] {
  root.updateMatrixWorld(true);
  const byPlacement = new Map<string, Box3>();
  const m = new Matrix4();
  const add = (key: string, local: Box3, world: Matrix4): void => {
    const b = local.clone().applyMatrix4(world);
    const size = b.getSize(new Vector3());
    if (b.isEmpty() || (size.x < NOTHING && size.y < NOTHING && size.z < NOTHING)) return;
    const had = byPlacement.get(key);
    if (had) had.union(b); else byPlacement.set(key, b);
  };
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const source = mesh.userData['forgeBaseProp'] as { prop?: number; index?: number } | undefined;
    if (source?.prop === undefined || !shown(mesh)) return;
    const g = mesh.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const local = g.boundingBox!;
    if (mesh instanceof InstancedMesh) {
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m);
        add(`${source.prop}:${i}`, local, m.premultiply(mesh.matrixWorld));
      }
    } else {
      add(`${source.prop}:${source.index ?? 0}`, local, mesh.matrixWorld);
    }
  });
  return [...byPlacement.values()];
}

/** The boxes' drawing: one line drawing for them all, the caller's to add to the scene and show or hide. */
export class BoundsView {
  readonly lines: LineSegments;
  private readonly material = new LineBasicMaterial({ color: BOUNDS_COLOUR, transparent: true, opacity: BOUNDS_OPACITY });

  constructor() {
    this.lines = new LineSegments(new BufferGeometry(), this.material);
    this.lines.name = 'forge-object-bounds';
    this.lines.frustumCulled = false;
    this.lines.visible = false;
  }

  /** The boxes drawn now, in place of those before. */
  set(boxes: readonly Box3[]): void {
    this.lines.geometry.dispose();
    this.lines.geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(boxEdges(boxes), 3));
  }

  dispose(): void {
    this.lines.geometry.dispose();
    this.material.dispose();
  }
}
