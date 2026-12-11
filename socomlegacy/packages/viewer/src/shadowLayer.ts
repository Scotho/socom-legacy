/**
 * The own shadow's layer and who is on it, with no import at all (LATER 2271's fold): `./sights` reaches it, and the
 * firearm, reticle and HUD cores that import `./sights` bundle without a graphics library, so this module knows three.js
 * only structurally. `./charShadow` takes its layer and its two traversals from here: one definition.
 *
 * Who casts: research 82 §6 (round 4) -- only the local player (the spawn `FUN_00599f00` flags its node and builds its
 * render map, D:L455857-455864 and `FUN_0031fac0` D:L221007-221014; "the local player" is that note's reading of the
 * controller's `+0x2c` slot, research 450 §1); other SEALs never get a map, and the map draws the actor's own triangles
 * (VU1 `0x40`). A reading.
 */

/** What the traversals touch: three's `Object3D`, structurally. */
export interface LayerNode {
  layers: { enable(layer: number): void; disable(layer: number): void };
  userData: Record<string, unknown>;
  traverse(callback: (object: LayerNode) => void): void;
}

/** The layer the shadow camera sees: the SEAL's meshes are put on it, and nothing else is. */
export const SHADOW_LAYER = 7;

/**
 * Puts the actor's own meshes on the map's layer and takes everything else under it off: VU1 `0x40` draws the actor's
 * triangles, once. An effect light's overlay (`./effectLights`, `userData.effectLightPass`: the receiver re-drawn in the
 * light's pass, hung beside it) is not the actor's -- drawn into the map it only repeated the silhouette, and at the
 * first blast its own silhouette program linked in the frame (research 90 #23: 47-50 ms on WebGL2).
 */
// The idle skip (CPS H8 step 2b) records the actor's subtree alone and assumes the shadow layer holds nothing else:
// `markCasters` is the only code that enables it, and a body part that leaves the body is removed, never re-parented
// (the batch-2 review, 2026-11-03). A clone of a marked mesh inherits the layer: whoever clones one into the world
// disables `SHADOW_LAYER` on the copy (`unmarkCasters`), or the skipped map goes stale.
export function markCasters(actor: LayerNode): void {
  actor.traverse((o) => {
    if (o.userData['effectLightPass'] === true) o.layers.disable(SHADOW_LAYER);
    else o.layers.enable(SHADOW_LAYER);
  });
}

/**
 * LATER 2271: `object`'s whole subtree taken off the map's layer -- a copy of a marked mesh that is not the local
 * player's: another body's weapon (`./sights` `cloneHeld`) or a world drop (`./sights` `dropCopy`), each copied from the
 * page's own held model. Research 82 §6 (round 4): only the local player casts. Every other layer is kept.
 */
export function unmarkCasters(object: LayerNode): void {
  object.traverse((o) => { o.layers.disable(SHADOW_LAYER); });
}
