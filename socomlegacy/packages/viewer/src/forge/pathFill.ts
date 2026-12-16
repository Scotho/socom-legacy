import { Euler, Quaternion, Vector3 } from 'three';
import { evenlyScaled } from './layout';
import { fillCurve, trimLine } from './pathSpline';

/**
 * The Path tool's fill (the Forge's owner (crispy, OT.R112), 2026-12-12: "lets say I want to create a whole fence around
 * a perimiter, how would I do that nicely, without copy/pasting seperate objects?"): a path's runs, the pieces laid
 * along each, and how each is turned. A browser adaptation (FG.R2): the game has no editor; what it lays are ordinary
 * placements, each a rigid model as the game draws every prop (none bent to the line).
 */

/**
 * How a run is filled: its pieces stretched to end at the point, at their own length with what is left over at the
 * end (`repeat`), or at their own length evened out along it, one on each point (`spaced`: lamps, trees, bollards).
 */
export type PathFit = 'stretch' | 'repeat' | 'spaced' | 'count';
/** A piece's horizontal axis its length runs along. */
export type LengthAxis = 'x' | 'z';

/** One piece's place on a run. */
export interface PathSlot {
  /** Its middle, on the run's line. */
  at: Vector3;
  /** The run's direction, a unit vector: flat where the pieces stand upright, up the slope where they tilt. */
  dir: Vector3;
  /** Its length's scale, 1 at its own length (`stretch` fits the run). */
  stretch: number;
}

/** The runs of a path: each point to the next, the last back to the first where `closed` (two points: one run); none of no length. */
export function pathRuns(points: readonly Vector3[], closed: boolean): [Vector3, Vector3][] {
  const out: [Vector3, Vector3][] = [];
  const n = points.length;
  const last = closed && n > 2 ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const a = points[i]!, b = points[(i + 1) % n]!;
    if (a.distanceTo(b) > 1e-9) out.push([a, b]);
  }
  return out;
}

/**
 * A seeded draw of numbers in [0, 1) (2026-12-12: random variety): the same seed draws the same numbers again, so a
 * path laid again (a point moved, the map reloaded) keeps its pieces as they were.
 */
export function pathRandom(seed: number, stream = 0): () => number {
  let a = (Math.floor(seed) >>> 0) || 0x9e3779b9;
  // Another stream from the same seed (`stream` 1: the random offset's; 2: random spacing's), so its draws shift no other's.
  if (stream) a = ((a ^ Math.imul(stream, 0x85ebca6b)) >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A slot's random variety: which piece (Order: Random), a turn added (degrees, path frame) and a scale. */
export interface SlotVariety { pick: number; rotate: [number, number, number]; scale: [number, number, number] }

/**
 * A random range (2026-12-12: "we should also have min/max for random offset,rotate,and scale"): its least X / Y / Z
 * and its most, each axis drawn between its two.
 */
export type PathRange = readonly [readonly number[], readonly number[]];

/** Axis `k` of `range` at the draw `t` (0 to 1): its least at 0, its most at 1. */
const within = (range: PathRange, k: number, t: number, none: number): number => {
  const lo = range[0][k] ?? none, hi = range[1][k] ?? none;
  return lo + t * (hi - lo);
};

/**
 * One slot's variety from `rng` among `count` pieces: a pick, a turn about each axis within `randomRotate`, a scale
 * within `randomScale` -- its three axes from one draw, so a piece keeps its proportions where Min and Max are each the
 * same on all three. Five draws a slot whatever is turned on, so one setting changed leaves the others' draws where
 * they were (and a range of -R to R draws what the one R either way did before the min and max).
 */
export function slotVariety(rng: () => number, count: number, opts: { randomRotate: PathRange; randomScale: PathRange }): SlotVariety {
  const pick = Math.min(count - 1, Math.floor(rng() * count));
  const rotate = [0, 1, 2].map((k) => within(opts.randomRotate, k, rng(), 0)) as [number, number, number];
  const t = rng();
  return { pick, rotate, scale: [0, 1, 2].map((k) => within(opts.randomScale, k, t, 1)) as [number, number, number] };
}

/**
 * One slot's random offset from `rng` (the path's second stream, `pathRandom(seed, 1)`): within `range` along the
 * path's X / Y / Z. Three draws a slot whatever is turned on.
 */
export function slotNudge(rng: () => number, range: PathRange): [number, number, number] {
  return [0, 1, 2].map((k) => within(range, k, rng(), 0)) as [number, number, number];
}

/**
 * An open path's line without its first `start` and last `end` (2026-12-12: the trim), measured along the line; null
 * where nothing is left.
 */
export function trimPoints(points: readonly Vector3[], start: number, end: number): Vector3[] | null {
  return trimLine({ pts: [...points], breaks: points.map(() => false), seg: points.map((_, i) => i) }, start, end)?.pts ?? null;
}

/** The farthest a corner's mitre reaches, in offsets: a hairpin's held here, not thrown off into the distance. */
export const PATH_MITRE_MAX = 4;

/**
 * The path moved `side` across the ground (2026-12-12: the side offset), to the right of its way seen from above
 * (y up: along +x, its right is +z), to the left where negative; each point's height kept. A corner moves along the
 * mitre of its two runs, so both runs stay `side` from the drawn ones (`PATH_MITRE_MAX` offsets at most); an open
 * path's ends move square to their one run.
 */
export function offsetPoints(points: readonly Vector3[], closed: boolean, side: number): Vector3[] {
  const n = points.length;
  if (!side || n < 2) return points.map((p) => p.clone());
  const wraps = closed && n > 2;
  // Each run's right, flat: the run from point i to the next (a run of no flat length has none).
  const right = (i: number): Vector3 | null => {
    if (i < 0 || (!wraps && i >= n - 1)) return null;
    const a = points[((i % n) + n) % n]!, b = points[(i + 1) % n]!;
    const d = new Vector3(b.x - a.x, 0, b.z - a.z);
    if (d.lengthSq() < 1e-18) return null;
    d.normalize();
    return new Vector3(-d.z, 0, d.x);
  };
  return points.map((p, i) => {
    const into = right(wraps ? (i + n - 1) % n : i - 1), out = right(i);
    const one = into ?? out;
    if (!one) return p.clone();
    let move = one.clone().multiplyScalar(side);
    if (into && out) {
      const m = into.clone().add(out);
      if (m.lengthSq() > 1e-18) {
        m.normalize();
        move = m.multiplyScalar(side / m.dot(into));
        const most = PATH_MITRE_MAX * Math.abs(side);
        if (move.length() > most) move.setLength(most);
      }
    }
    return p.clone().add(move);
  });
}

/**
 * The pieces of `length` laid along the run `a` to `b`, `spacing` apart (a gap between one piece's end and the next's
 * start, game units; negative overlaps them). Measured flat where they stand upright (each stood on the ground after),
 * along the slope where they `tilt`.
 * - `stretch`: the whole pieces that fit nearest (one at least), each stretched so the run ends at `b`, half a gap at
 *   each end (the next run's half makes a whole one at a corner).
 * - `repeat`: as many as fit whole (one at least) at their own length from `a`, what is left over at the end.
 * - `spaced`: at their own length, their middles evened out along the run nearest `length + spacing` apart, the first on
 *   `a`; on `b` too where `end` (an open path's last run: the next run puts its own first on `b` otherwise).
 */
export function fillRun(a: Vector3, b: Vector3, length: number, fit: PathFit, tilt: boolean, spacing = 0, end = false): PathSlot[] {
  return fillCurve([a, b], length, fit, tilt, spacing, end);           // a straight run: the spline's fill on its two points
}

/**
 * The piece of slot `k` (counted along the whole path, run after run) where a path has several (2026-12-12: "allow
 * multiple pieces to be used. we will just alternate them"): each in turn, then the first again.
 */
export function pieceAt<T>(pieces: readonly T[], k: number): T {
  return pieces[((k % pieces.length) + pieces.length) % pieces.length]!;
}

/**
 * A piece's scale along the run in a slot of `slotStretch` (`PathSlot.stretch`, the slots measured with the first
 * piece, `firstLength` long), the piece `ownLength` long: Stretch fills the slot whatever its own length; Repeat and
 * Spaced keep every piece at its own.
 */
export function pieceStretch(fit: PathFit, slotStretch: number, firstLength: number, ownLength: number): number {
  return fit === 'stretch' ? (slotStretch * firstLength) / ownLength : 1;
}

/**
 * The piece's axis that runs along the run at a turn of `yaw` degrees about its up (Rotate's Y): its length's, or the
 * other where the turn is nearer a quarter (90, 270) than a half; the one Stretch scales.
 */
export function alongAxis(longAxis: LengthAxis, yaw: number): LengthAxis {
  const quarters = Math.round(yaw / 90);
  return ((quarters % 2) + 2) % 2 === 0 ? longAxis : longAxis === 'x' ? 'z' : 'x';
}

/** A rotation, degrees, about the path's own X (along the run), Y (up) and Z (the run's right): `LayoutPath.rotate`. */
export type PathRotate = readonly [number, number, number];

const DEG = Math.PI / 180;
const UP = new Vector3(0, 1, 0);

/**
 * A piece's turn on a run of direction `dir` (2026-12-12: "make it a rotate with also x/y/z widget"): its `longAxis`
 * laid along the run, then turned `rotate` in the path's own frame -- X along the run, Y up, Z to the run's right --
 * in the order the Transform's angles are (Y, then X, then Z: `turnQuaternion`); then tilted to the run's slope where
 * it `tilts` (upright, the path's up stays up). The same whichever side is the piece's long one. `face` (Turn with path
 * off, 2026-12-13): the heading taken from it, one for every piece, not from the run; a tilt still the run's slope.
 */
export function pieceTurn(dir: Vector3, longAxis: LengthAxis, rotate: PathRotate, tilt: boolean, face?: Vector3): Quaternion {
  const flat = new Vector3(dir.x, 0, dir.z);
  const head = face ? new Vector3(face.x, 0, face.z) : flat.clone();
  if (head.lengthSq() < 1e-12) return new Quaternion();       // straight up: no heading to take
  head.normalize();
  // The path's frame: its X onto the heading (three's y turn: x to (cos, 0, -sin)); its Z then the run's right.
  const q = new Quaternion().setFromAxisAngle(UP, Math.atan2(-head.z, head.x));
  // Tilted to the run's slope: about the run's own side, whichever way the piece faces.
  if (tilt && flat.lengthSq() > 1e-12) q.premultiply(new Quaternion().setFromUnitVectors(flat.normalize(), dir.clone().normalize()));
  q.multiply(new Quaternion().setFromEuler(new Euler(rotate[0] * DEG, rotate[1] * DEG, rotate[2] * DEG, 'YXZ')));
  // A piece long along z: its z laid on the frame's X (a quarter turn about up takes z to x).
  if (longAxis === 'z') q.multiply(new Quaternion().setFromAxisAngle(UP, Math.PI / 2));
  return q;
}

/**
 * How far above the line an upright piece's ground is looked for: game units. Barely above it (the Forge's owner
 * (crispy), 2026-12-16: "start the ray cast from just above the spline point, I don't want it to do it from the sky ...
 * if there is an overhang roof on top, it goes there"; then "Make the change": a roof or an awning over the line is never
 * its ground, however near). Points are drawn on a surface, so the line lies on it; this is that surface's float slack.
 * A browser adaptation (FG.R2): the game has no path tool. 200 until 2026-12-16.
 */
export const PATH_SEAT_REACH = 5;
/** How far in from its edges a piece's footprint is read (`pathFootprint`): a neighbour's surface at its very edge not taken. */
export const PATH_FOOTPRINT_INSET = 0.95;

/**
 * Where a piece's ground is read (2026-12-16): its centre, its four corners and the middles of its four sides, over a
 * footprint `along` either way along `dir` (flat) and `across` either way to its side, `PATH_FOOTPRINT_INSET` in from
 * its edges. A piece half over a ledge's edge stands on the ledge, as an object resting on it does.
 */
export function pathFootprint(at: Vector3, dir: Vector3, along: number, across: number): [number, number][] {
  const f = new Vector3(dir.x, 0, dir.z);
  if (f.lengthSq() < 1e-12) f.set(1, 0, 0); else f.normalize();
  const r = new Vector3(-f.z, 0, f.x);
  const a = Math.max(0, along) * PATH_FOOTPRINT_INSET, c = Math.max(0, across) * PATH_FOOTPRINT_INSET;
  const out: [number, number][] = [];
  for (const i of [0, -1, 1]) for (const j of [0, -1, 1]) out.push([at.x + f.x * a * i + r.x * c * j, at.z + f.z * a * i + r.z * c * j]);
  return out;
}

/**
 * An upright piece's seat: the highest surface of the ground grid (`probeYs`, the placements' own probe, `./placement`
 * `surfaceYs`) under any of `around` (its footprint, `pathFootprint`; its centre alone where none is given), up to
 * `reach` above the line and however far below it -- over open air, the ground under it; none anywhere, where it is. A
 * lookup, not a ray through the drawn map (2026-12-12: "it freezes for a second" -- a ray a piece, every move of a drag).
 */
export function pathSeat(at: Vector3, probeYs: (x: number, z: number) => readonly number[], reach = PATH_SEAT_REACH,
  around: readonly (readonly [number, number])[] = [[at.x, at.z]]): Vector3 {
  let best: number | null = null;
  for (const [x, z] of around) for (const y of probeYs(x, z)) if (y <= at.y + reach && (best === null || y > best)) best = y;
  return new Vector3(at.x, best ?? at.y, at.z);
}

/**
 * Whether a laid piece is placed as clutter (2026-12-13: "spawn the object as either props or clutter"): asked for, a
 * disc prop (`discProp`: a pack piece or a block has no model on the disc, so no `CLUTTER.ZAR` record of it), and
 * scaled evenly (`m`, its matrix: clutter's record holds one scale, `Piece.clutter`). Else a prop.
 */
export function pieceAsClutter(placeAs: 'prop' | 'clutter', discProp: boolean, m: readonly number[]): boolean {
  return placeAs === 'clutter' && discProp && evenlyScaled(m);
}

/**
 * Gaps (2026-12-13: "ok do 4 - 8"): whether slot `k` along the whole path is left empty by the pattern `[on, off]` --
 * `on` laid, then `off` empty, over again (gates, openings, a broken fence); `off` 0, none.
 */
export function slotSkipped(k: number, [on, off]: readonly [number, number]): boolean {
  return off > 0 && k % (on + off) >= on;
}

/**
 * Skip (2026-12-13: "i thought it just trims the object count"): whether slot `j` of a row's `total` is one of its first
 * or last pieces left out (`[first, last]`); the rest stay where they were laid.
 */
export function slotAtEnds(j: number, total: number, [first, last]: readonly [number, number]): boolean {
  return j < first || j >= total - last;
}

/** Rows: each row's move across the path, game units -- `[count, spacing]`, `count` lines `spacing` apart, centred. */
export function rowOffsets([count, spacing]: readonly [number, number]): number[] {
  return Array.from({ length: Math.max(1, count) }, (_, i) => (i - (Math.max(1, count) - 1) / 2) * spacing);
}

/** Max slope: whether ground of normal `n` is steeper than `maxSlope` degrees from flat (90: none is). */
export function tooSteep(n: Vector3, maxSlope: number): boolean {
  if (maxSlope >= 90) return false;
  const deg = Math.acos(Math.min(1, Math.max(-1, n.y / (n.length() || 1)))) * 180 / Math.PI;
  return deg > maxSlope + 1e-9;
}

/**
 * The ground's normal under a piece (Align to surface normal, 2026-12-13): its slope read across the piece's own
 * footprint -- `heightAt` sampled `along` either side of `at` on the run's flat direction `dir`, and `across` either
 * side to its right -- so it rests as the ground under its ends and sides lies, not on one point's face. Up-facing.
 */
export function groundNormal(heightAt: (x: number, z: number) => number, at: Vector3, dir: Vector3, along: number, across: number): Vector3 {
  const f = new Vector3(dir.x, 0, dir.z);
  if (f.lengthSq() < 1e-12) f.set(1, 0, 0); else f.normalize();
  const r = new Vector3(-f.z, 0, f.x);
  const h = (o: Vector3, d: number): number => heightAt(at.x + o.x * d, at.z + o.z * d);
  const a = f.clone().multiplyScalar(2 * along).setY(h(f, along) - h(f, -along));
  const c = r.clone().multiplyScalar(2 * across).setY(h(r, across) - h(r, -across));
  const n = new Vector3().crossVectors(c, a);
  if (n.lengthSq() < 1e-18) return new Vector3(0, 1, 0);
  n.normalize();
  return n.y < 0 ? n.negate() : n;
}

/**
 * The ground's heights under a slot from the editor's own grid's hits (`probeGround`), each but those of an owner
 * `own` names (the path's own pieces: they stand on the ground, not on themselves). No grid is made for a path: the
 * one every edit keeps is read (2026-12-12: "still freezes when I try to drag the control points").
 */
export function groundYsWithout(hits: readonly { y: number; owner: { path: string } }[], own: (owner: string) => boolean): number[] {
  return hits.filter((h) => !own(h.owner.path)).map((h) => h.y);
}
