import {
  ALL_LAYERS, cellAt, isGroundSurface, modelGate, planeHeightAt, polygonNormal,
  type CollisionObject, type CollisionOwner, type Grid, type WorldPoly,
} from '@s2u/scene';

/**
 * MP61-SLIDE-FALL (research 281 s8; simulation track, guarded). The down probe's two rules, written out beside each
 * other for the tests that measure one against the other. Test code: nothing here is read by the game.
 *
 * - `'two'`: the port's rule up to bd3d3baf17 -- `scene/src/probe.ts` `firstHit` as it stood, copied: every polygon's
 *   normal turned up (`upNormal`), either winding taken (`lineCrosses`), so a face whose own normal points DOWN is a
 *   floor candidate at its plane's height. Kept here as the BEFORE of every before-and-after the tests hold.
 * - `'one'`: the reading (research 281 s8; reading, pending review) -- the original's column is a segment cast from
 *   y +50000 to y -50000 in side mode 0x20 on every hull collider, so only a polygon whose OWN normal's y is over 0
 *   is met; everything else of the rule as `'two'`. The port's rule since the fix.
 *
 * Both walk one cell's collision atoms in link order, gate each model (`modelGate`) and stop at the model's first hit
 * in surface order, as `probeGround` does. `downFaceCensus.devdisc.test.ts` holds `PROBE_RULE_NOW` against `probeGround`
 * itself at every column it asks, on every map of the disc.
 */
export type Sides = 'two' | 'one';
/** The rule `scene/src/probe.ts` `probeGround` follows: `'one'` (MP61-SLIDE-FALL's fix); it was `'two'` up to bd3d3baf17. */
export const PROBE_RULE_NOW: Sides = 'one';

export interface RuleHit {
  x: number;
  y: number;
  z: number;
  /** The polygon's OWN unit normal (`polygonNormal`: the winding's), not turned. */
  own: [number, number, number];
  poly: WorldPoly;
  owner: CollisionOwner;
  object: CollisionObject;
}

interface Facts { ground: boolean; own: [number, number, number] | null }
const FACTS = new WeakMap<WorldPoly, Facts>();
/** A polygon's surface class and its own unit normal, computed once (static owners; a moving owner's is reckoned at load). */
export function factsOf(poly: WorldPoly): Facts {
  let f = FACTS.get(poly);
  if (f === undefined) {
    f = { ground: isGroundSurface(poly), own: polygonNormal(poly.points) };
    FACTS.set(poly, f);
  }
  return f;
}

/** `probe.ts` `lineCrosses` as it stood at bd3d3baf17, copied: (x, z) inside the footprint, edges included, either winding. */
export function lineCrosses(points: Float32Array, x: number, z: number): boolean {
  const n = points.length / 3;
  let left = false, right = false;
  for (let i = 0; i < n; i++) {
    const a = i * 3, b = ((i + 1) % n) * 3;
    const cross = (points[b]! - points[a]!) * (z - points[a + 2]!) - (points[b + 2]! - points[a + 2]!) * (x - points[a]!);
    if (cross > 1e-7) left = true;
    else if (cross < -1e-7) right = true;
    if (left && right) return false;
  }
  return left || right;
}

/** One model's first hit in surface order under `sides` (`probe.ts` `firstHit`). */
export function firstHitRule(object: CollisionObject, x: number, z: number, sides: Sides): RuleHit | null {
  for (const poly of object.polys) {
    const f = factsOf(poly);
    if (!f.ground || f.own === null) continue;
    // 'two': the normal turned up, a vertical one (under 1e-6) refused; 'one': the own normal's y itself over that floor.
    if ((sides === 'two' ? Math.abs(f.own[1]) : f.own[1]) < 1e-6) continue;
    if (!lineCrosses(poly.points, x, z)) continue;
    const y = planeHeightAt(poly.points, x, z);
    if (y === null) continue;
    return { x, y: y + 0, z, own: f.own, poly, owner: object.owner, object };
  }
  return null;
}

/**
 * Every candidate under (x, z) under `sides` (`probe.ts` `probeGround`): the cell's collision atoms in link order, the
 * footprint reject, the model gate, each model's first hit. `force`: an object taken whatever its gate says (a census
 * asks a switched-off owner's own faces too).
 */
export function probeGroundRule(grid: Grid, x: number, z: number, sides: Sides, layers: number = ALL_LAYERS, force?: CollisionObject): RuleHit[] {
  const out: RuleHit[] = [];
  for (const atom of cellAt(grid, x, z).atoms) {
    const object = atom.object;
    if (object.kind !== 'collision') continue;
    const fp = object.footprint;
    if (x < fp.minX || x > fp.maxX || z < fp.minZ || z > fp.maxZ) continue;
    if (object !== force && !modelGate(object.owner, layers)) continue;
    const hit = firstHitRule(object, x, z, sides);
    if (hit) out.push(hit);
  }
  return out;
}

/** `probe.ts` `selectFloor` over rule hits: the highest at or under `originY + 1`, else the lowest; none over `actorY + 20`. */
export function selectFloorRule(hits: readonly RuleHit[], originY: number, actorY: number): RuleHit | null {
  let under: RuleHit | null = null, lowest: RuleHit | null = null;
  for (const h of hits) {
    if (h.y <= originY + 1 && (under === null || h.y > under.y)) under = h;
    if (lowest === null || h.y < lowest.y) lowest = h;
  }
  const pick = under ?? lowest;
  if (pick === null || pick.y > actorY + 20) return null;
  return pick;
}

/** The area of a polygon's footprint on the ground plane (the shoelace sum over x, z). */
export function footprintArea(points: Float32Array): number {
  const n = points.length / 3;
  let a = 0;
  for (let i = 0; i < n; i++) {
    const p = i * 3, q = ((i + 1) % n) * 3;
    a += points[p]! * points[q + 2]! - points[q]! * points[p + 2]!;
  }
  return Math.abs(a) / 2;
}

/**
 * Sample columns strictly inside a convex polygon's footprint: its centroid, each vertex pulled 15% toward the
 * centroid, each edge's middle pulled 10% toward it.
 */
export function samplesInside(points: Float32Array): [number, number][] {
  const n = points.length / 3;
  let cx = 0, cz = 0;
  for (let i = 0; i < n; i++) { cx += points[i * 3]!; cz += points[i * 3 + 2]!; }
  cx /= n; cz /= n;
  const out: [number, number][] = [[cx, cz]];
  for (let i = 0; i < n; i++) {
    const a = i * 3, b = ((i + 1) % n) * 3;
    out.push([cx + (points[a]! - cx) * 0.85, cz + (points[a + 2]! - cz) * 0.85]);
    const mx = (points[a]! + points[b]!) / 2, mz = (points[a + 2]! + points[b + 2]!) / 2;
    out.push([cx + (mx - cx) * 0.9, cz + (mz - cz) * 0.9]);
  }
  return out;
}
