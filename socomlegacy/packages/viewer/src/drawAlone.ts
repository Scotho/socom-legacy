/**
 * XBOX-PERF piece 2 (product track, a browser adaptation: the level-of-detail pool, `./lodPool`; nothing the game
 * computes or draws changes while the pool's switch is off). No imports: every reader of the pool's flags and holds
 * reads them here, and the pool never needs to know its readers.
 *
 * The flags, on `userData`, set by the pool alone:
 * - `LOD_POOL_DRAW` on the pool's own mesh: a stand-in for its members' draws, never a surface -- the marks' clip
 *   (`./markClip` `isClipDraw`), the mark colour (`./surfaceShade`) and the effect lights' receivers
 *   (`./effectLights` `receiverMeshes`) pass over it.
 * - `LOD_POOLED` on a member the pool draws now (taken off the camera's layers): the mark colour reads it through its
 *   own `raycast`, the layer test apart, so a mark takes the member's own colour, never the pool's copy of it.
 */
export const LOD_POOL_DRAW = 'lodPoolDraw';
export const LOD_POOLED = 'lodPooled';

/**
 * A counted hold on a mesh: while any is open the mesh is drawn alone, as it is drawn without the pool -- the pool (T4)
 * leaves a held member out. An effect light takes one on each mesh of its reach at its `begin` and gives it back at its
 * `end` (`./effectLights`): its overlay re-draws the receiver through the receiver's own matrix, depth-tested
 * less-or-equal, which a member drawn from the pool's world-space copy need not meet. Kept off the mesh in a weak map:
 * nothing the scene's objects carry changes, and a dropped mesh takes its count with it.
 */
const holds = new WeakMap<object, number>();

export function holdAlone(mesh: object): void {
  holds.set(mesh, (holds.get(mesh) ?? 0) + 1);
}

/** Gives one hold back; a release with none open is nothing (a count never goes below 0). */
export function releaseAlone(mesh: object): void {
  const n = holds.get(mesh) ?? 0;
  if (n <= 1) holds.delete(mesh);
  else holds.set(mesh, n - 1);
}

export function heldAlone(mesh: object): boolean {
  return (holds.get(mesh) ?? 0) > 0;
}

/** The holds open on `mesh` (a test instrument and the pool's counters). */
export function holdsOn(mesh: object): number {
  return holds.get(mesh) ?? 0;
}
