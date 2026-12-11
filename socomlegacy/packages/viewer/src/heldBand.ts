import { Mesh, Vector3, type Frustum, type FrustumArray, type Object3D } from 'three';
import { lodDrawn, lodOpacity, scaledRangeSq, type LodBand } from '@s2u/scene';

/**
 * R610 (research 459; the controller's R610 / R612; simulation track): a held weapon's visuals drawn by their LOD band,
 * with the WORLD's own rule (`@s2u/scene` `lod.ts`, research 439) -- not a second copy of it.
 *
 * The original draws a visual by its `vparams` byte 5: 0 always, else a 1-based index into the map's `LOD_Object`, tested
 * against the camera's scaled range to the drawn node's origin (`FUN_003374c0` D:L235400, D:L235459-235470; `FUN_003b7b90`
 * D:L308899-308932; `LOD_VISUAL_BAND_READING`, `LOD_BAND_ANCHOR_READING`, `LOD_SCALE_READING`). WEAP_GEO's jackhammer
 * carries a near copy (visuals 0 + 1, band 1, 0-60 u) and a far copy (visuals 2 + 3, band 2, 60-800 u); the port drew
 * both at every range (the coincident pieces of research 459). A GS dump of the original holding it drew v0 + v1 only
 * (R602). Two readers at the source (R612). A READING, not yet proven for another player's weapon past 60 u.
 *
 * The test is made where three asks whether to draw a mesh (`Renderer._projectObject` -> `intersectsFrustum`), as
 * `./bodyCullBound` does for a body: a banded part is a `HeldBandMesh`, whose test is its band's AND the frustum's. The
 * band's data rides in `userData.heldBand`, and the class is the mesh's own, so `cloneHeld`'s copies (another player's
 * weapon, `object.clone(true)`) keep both. The range is measured from the game camera (`setHeldBandEye`, set by the
 * world's frame before each render), so the character-shadow pass decides the same draws as the main pass.
 *
 * The band's EDGE is a step, as the port draws it (`lodDrawn`): the original, seen running (the rig's capture
 * JACKHAMMER-BAND-r0004, 2026-12-04, GS dumps of r0004; read by seat-door, second read s4), switches another player's
 * held jackhammer from the near pair to the far pair between 60.50 and 60.75 u (horizontal, eye to the holder's feet),
 * never both in one frame, every draw opaque -- no fade. Proven for that edge on that weapon; the anchor itself is
 * bounded, not measured (the gun node was not read: `heldBandAnchor.devdisc.test.ts` prints the port's crossing), and
 * the 800 u far end is not settled.
 *
 * Named, not read through:
 * - `HELD_BAND_PATH_READING`: that a held weapon reaches `RenderVisual` with the band test applied as a world node does
 *   (the rifle re-parented under the hand, `FUN_005a70f0` D:L462214-462222, then the node draws or the delayed list,
 *   research 459 s4) -- read, not traced through every path.
 */
export const HELD_BAND_PATH_READING = "the held weapon's node takes RenderVisual's band test as a world node does" as const;

/** One banded part: its band, its node origin in the weapon's frame, and whether the band is the node's last (R612). */
export interface HeldBand { band: LodBand; at: readonly [number, number, number]; last: boolean }

/**
 * The game camera's eye and magnification for this frame's band tests, kept on the SCENE ROOT the held weapon hangs in
 * (Codex's review of 515fc46f77, finding (c): a module-wide eye was shared by two worlds on one page). The world's frame
 * sets it on its own root before each render; no eye on the root: drawn as before. The band is measured from the GAME
 * camera, as the original's single draw decision is (`LOD_BAND_ANCHOR_READING`): the character-shadow pass, drawn from
 * the light's camera, asks the same root and so draws the same pieces as the main pass.
 */
const EYE = 'heldBandEye';
type Eye = { x: number; y: number; z: number; magnification: number };
export function setHeldBandEye(root: Object3D, position: { x: number; y: number; z: number } | null, magnification = 1): void {
  if (position) root.userData[EYE] = { x: position.x, y: position.y, z: position.z, magnification: magnification > 0 ? magnification : 1 } satisfies Eye;
  else delete root.userData[EYE];
}
const rootOf = (o: Object3D): Object3D => { let r = o; while (r.parent) r = r.parent; return r; };

/**
 * Whether a banded part draws: its band's opacity at the scaled range from the eye to its node's world origin is above
 * the fade floor -- `lodOpacity` / `lodDrawn` / `scaledRangeSq` exactly as the world's frame uses them.
 */
export function heldBandDrawn(b: HeldBand, nodeWorld: { x: number; y: number; z: number },
  at: { x: number; y: number; z: number; magnification: number }): boolean {
  const dx = nodeWorld.x - at.x, dy = nodeWorld.y - at.y, dz = nodeWorld.z - at.z;
  return lodDrawn(lodOpacity(b.band, scaledRangeSq(dx * dx + dy * dy + dz * dz, at.magnification), b.last));
}

/**
 * The same test from a weapon's world matrix (16 numbers, column-major, three's layout) and an eye: Xbox Lite's own
 * renderer (`./xboxPrototype/raw.ts`) draws a weapon once per actor with that actor's held matrix (R618 (3): the same
 * rule there, not a second one).
 */
export function heldBandDrawnFrom(b: HeldBand, m: ArrayLike<number>, eyeAt: { x: number; y: number; z: number }, magnification = 1): boolean {
  const [ax, ay, az] = b.at;
  const x = m[0]! * ax + m[4]! * ay + m[8]! * az + m[12]!;
  const y = m[1]! * ax + m[5]! * ay + m[9]! * az + m[13]!;
  const z = m[2]! * ax + m[6]! * ay + m[10]! * az + m[14]!;
  return heldBandDrawn(b, { x, y, z }, { x: eyeAt.x, y: eyeAt.y, z: eyeAt.z, magnification: magnification > 0 ? magnification : 1 });
}

const scratch = new Vector3();

/**
 * THE question (Codex's review of 515fc46f77: one question asked by every pass that draws or caches a held weapon -- the
 * main draw, the effect lights' overlays, the character shadow's cache, Xbox Lite): is this held part drawn now? A part
 * with no band, or a scene with no eye yet, draws.
 */
export function heldPartDrawn(o: Object3D): boolean {
  const b = o.userData['heldBand'] as HeldBand | undefined;
  if (!b) return true;
  const eye = rootOf(o).userData[EYE] as Eye | undefined;
  if (!eye) return true;
  scratch.set(b.at[0], b.at[1], b.at[2]).applyMatrix4(o.matrixWorld);
  return heldBandDrawn(b, scratch, eye);
}

/** A held weapon part drawn by its band (`userData.heldBand`, `heldPartDrawn`) as well as the frustum. */
export class HeldBandMesh extends Mesh {
  readonly isHeldBandMesh = true;
  override intersectsFrustum(frustum: Frustum | FrustumArray): boolean {
    return heldPartDrawn(this) && super.intersectsFrustum(frustum);
  }
}
