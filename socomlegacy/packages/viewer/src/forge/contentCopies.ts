import type { Object3D } from 'three';

/**
 * Placed copy `placed` drawn anew from `fresh` (a new copy of the same project prop, `newContentPiece`): its old model
 * taken off and `fresh`'s put on, `fresh` left empty. A copy's model is a clone of its prop's template -- its geometry
 * and materials the template's and every other clone's (the placed ones, Asset mode's stage), freed by the template's
 * own view -- so only what the old copy owns is freed, by its own `userData.dispose` (a stand-in box); the fresh one's
 * kept on `placed` for its turn (the Forge's owner (crispy, OT.R112), 2026-12-17: "when I edit a collision in the asset mode, and hit
 * save, the geometry goes away in the viewport for all modes").
 */
export function swapCopyVisual(placed: Object3D, fresh: Object3D): void {
  const own = placed.userData['dispose'] as (() => void) | undefined;
  for (const c of [...placed.children]) placed.remove(c);
  own?.();
  for (const c of [...fresh.children]) placed.add(c);
  if (fresh.userData['dispose']) placed.userData['dispose'] = fresh.userData['dispose'];
  else delete placed.userData['dispose'];
}
