import type { Object3D } from 'three';

/**
 * BODY-SHADE (`./bodyShade` `BODY_SHADE_CARRIED_READING`; reading, pending review): the shade scale of a drawn object's
 * ROOT. The original's renderer keeps the root object it is drawing and scales every node under it by the root's byte, so
 * what hangs in a body's hand or on its back takes the body's. Here the body's group is registered as such a root
 * (`./bodyView` `setShade`), and a drawn mesh asks up its parents (`./world`'s carried graph, once a draw): a weapon hung,
 * swapped or rebuilt after the last write needs nothing said, and two bodies hold two values through one shared material.
 * An object under no registered root -- dropped, placed, thrown, a menu's -- is at 1, full light.
 * Kept beside the objects, never in `userData`: `Object3D.clone` copies that onto a drop's model.
 */
const shades = new WeakMap<Object3D, number>();

/** `root`'s shade scale, 0..1, for every node drawn under it. */
export function setRootShade(root: Object3D, scale: number): void {
  shades.set(root, scale);
}

/** The scale of the nearest registered root at or above `object`; 1 with none. */
export function rootShadeOf(object: Object3D | null | undefined): number {
  for (let o = object ?? null; o; o = o.parent) {
    const scale = shades.get(o);
    if (scale !== undefined) return scale;
  }
  return 1;
}
