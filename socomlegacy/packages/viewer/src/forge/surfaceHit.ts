import type { Intersection } from 'three';

/**
 * A ray's hit on a surface: a triangle of a mesh, never a line or a point (a browser adaptation, FG.R2: the editor's
 * picking, no original). three.js takes a line within `Raycaster.params.Line.threshold` of the ray as hit, at the
 * line's own depth, so a pick through a wireframe overlay (the hulls', the selection's) would land in the air where
 * that line runs, behind or in front of the face the pointer is on (2026-12-08: "I think I am measuring the ground, but then
 * when I move the camera, it is in the air"). A triangle's hit has its face; a line's and a point's have none.
 */
export function isSurfaceHit(h: Pick<Intersection, 'face'>): boolean {
  return !!h.face;
}
