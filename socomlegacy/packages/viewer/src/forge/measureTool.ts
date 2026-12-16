/**
 * The Measure tool (the Forge's owner, 2026-12-08: "lets add a measure tool ... yes build it that way"; a browser adaptation, FG.R2 -- the game
 * has no editor): a ruler in the viewport, in every mode. Click a point, then another: a line between them and its
 * numbers -- the straight distance, the height difference and the flat distance across the ground -- in metres by the
 * map's own scale, or game units, or both. The last few measurements stay drawn until cleared (Delete, Clear) or the
 * tool is left (Esc, or its button again). Nothing is saved with the map, and nothing is an undo step.
 *
 * Its settings (2026-12-08: "measure tool need a bunch of settings, like snap to grid, snap to object bounds, etc"), in the Tool
 * panel while it is on, kept in this browser (`MeasureSettings`):
 * - Snap To: each kind of point a click may land on, on or off. Within the snap radius on screen, a point wins over a
 *   line, in `SNAP_ORDER`: a vertex, an edge's midpoint, a corner or face centre of the object's box, the face's
 *   centre, then the nearest point of an edge; the workplane's grid where the pointer sees the workplane; else
 *   the surface itself. The kind about to be taken is marked under the pointer.
 * - Axis Lock: the next point kept on a line along X, Y (straight up or down) or Z through the last point. Every
 *   measurement starts unlocked (2026-12-08: "by default when using the measure tool it should default to non lock each time"); while
 *   measuring (2026-12-08: "what would be the best way to snap along a direction in say x/y/z quickly without having to open the panel?"),
 *   X, Y or Z locks to that axis (2026-12-08: "just remove the plane locks, just keep the x/y/z ones") while it is held down, and lets go
 *   as it is let go (2026-12-11: "I only want it to lock when I am holding down the x/y/z keys and not toggle"); the line takes the
 *   axis's colour and its label names the lock.
 * - Units, and Clear All / Copy (the last measurement's words to the clipboard).
 * - Mode (the second batch, 2026-12-08: "build the second batch of measure settings"): Line, the two points above; Path, a point a
 *   click, each leg's length and the whole at the last point, ended by a double-click or Enter (Backspace takes the
 *   last point back); Angle, three clicks, the angle at the middle one; Height, one click, straight down from it to the
 *   next surface below (the height above the ground), shown under the pointer before the click; Area (2026-12-11: "can we
 *   have a rectangle/area mode for measure?"), two opposite corners of a rectangle lying in the plane of the surface
 *   first clicked (a floor, a wall), its two sides, its area and its perimeter.
 *
 * Its clicks are heard on the viewport itself, ahead of what lies inside it (each mode's own tools listen on the input
 * layer), so the tool takes the left button in any mode; the camera's buttons stay the camera's.
 */
import { Box3, BufferAttribute, BufferGeometry, Group, LineBasicMaterial, LineSegments, Mesh, Points, PointsMaterial, Raycaster, Vector2, Vector3,
  type Camera, type Intersection, type Object3D } from 'three';

/** The three numbers, metres: straight, height (to minus from; up positive), flat (across the ground). */
export interface Measure { distance: number; height: number; flat: number }

/** A length to the centimetre, or as it is (`round` false: the tool's labels, whose words round it themselves). */
const toCm = (v: number, round = true): number => (round ? Math.round(v * 100) / 100 : v);

/**
 * The measure between `a` and `b` (game units, y up) at `metresPerUnit`, each to the centimetre -- or exact with `round`
 * false, so a length in game units is never converted from a metre already rounded.
 */
export function measureOf(a: readonly number[], b: readonly number[], metresPerUnit: number, round = true): Measure {
  const dx = (b[0]! - a[0]!) * metresPerUnit, dy = (b[1]! - a[1]!) * metresPerUnit, dz = (b[2]! - a[2]!) * metresPerUnit;
  const cm = (v: number): number => toCm(v, round);
  return { distance: cm(Math.hypot(dx, dy, dz)), height: cm(dy), flat: cm(Math.hypot(dx, dz)) };
}

export type MeasureUnits = 'm' | 'units' | 'both';
export const MEASURE_UNITS: readonly (readonly [MeasureUnits, string])[] = [['m', 'Metres'], ['units', 'Game units'], ['both', 'Both']];

/** A length's words, `v` in metres: "3.20 m", "32.0 u" at `metresPerUnit`, or both; `sign` puts + before a rise. */
export function lengthWords(v: number, units: MeasureUnits = 'm', metresPerUnit = 1, sign = false): string {
  // Each unit rounded from the exact length, a hair either side of nothing said as nothing (no "-0.00", no "+0.00").
  const m = Math.round(v * 100) / 100 || 0;
  const g = Math.round((v / (metresPerUnit || 1)) * 10) / 10 || 0;
  const metres = `${sign && m > 0 ? '+' : ''}${m.toFixed(2)} m`;
  const u = `${sign && g > 0 ? '+' : ''}${g.toFixed(1)} u`;
  return units === 'm' ? metres : units === 'units' ? u : `${metres} (${u})`;
}

/** A measure's words: "3.20 m  ↕ +1.10 m  ↔ 3.00 m"; in game units (`u`) at `metresPerUnit`, or both. */
export function measureWords(m: Measure, units: MeasureUnits = 'm', metresPerUnit = 1): string {
  const one = (v: number, sign = false): string => lengthWords(v, units, metresPerUnit, sign);
  return `${one(m.distance)}  ↕ ${one(m.height, true)}  ↔ ${one(m.flat)}`;
}

/** A path's legs and its whole length, metres, each to the centimetre (game units in, y up); exact with `round` false. */
export function pathOf(points: readonly (readonly number[])[], metresPerUnit: number, round = true): { total: number; legs: number[] } {
  const legs: number[] = [];
  for (let i = 1; i < points.length; i++) legs.push(measureOf(points[i - 1]!, points[i]!, metresPerUnit, round).distance);
  return { total: toCm(legs.reduce((s, l) => s + l, 0), round), legs };
}

/** The angle at `b` between `a` and `c`, degrees to the tenth; null where a side has no length. */
export function angleOf(a: readonly number[], b: readonly number[], c: readonly number[]): number | null {
  const u = [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!], v = [c[0]! - b[0]!, c[1]! - b[1]!, c[2]! - b[2]!];
  const lu = Math.hypot(u[0]!, u[1]!, u[2]!), lv = Math.hypot(v[0]!, v[1]!, v[2]!);
  if (!lu || !lv) return null;
  const cos = Math.min(1, Math.max(-1, (u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!) / (lu * lv)));
  return Math.round(Math.acos(cos) * 1800 / Math.PI) / 10;
}

/** How far `p` stands above `ground` (the surface straight below it), metres to the centimetre (exact with `round` false); null with no ground. */
export function heightAbove(p: readonly number[], ground: readonly number[] | null, metresPerUnit: number, round = true): number | null {
  return ground ? toCm((p[1]! - ground[1]!) * metresPerUnit, round) : null;
}

/** What a measurement is: a line, a path of legs, an angle at a middle point, a height above the ground, a rectangle's area. */
export type MeasureMode = 'line' | 'path' | 'angle' | 'height' | 'area';
export const MEASURE_MODES: readonly (readonly [MeasureMode, string])[] = [['line', 'Line'], ['path', 'Path'], ['angle', 'Angle'], ['height', 'Height'], ['area', 'Area']];
/** The points a measurement takes before it is kept (a path: until it is ended; an area: two opposite corners). */
const POINTS_OF: Readonly<Record<MeasureMode, number>> = { line: 2, path: Infinity, angle: 3, height: 1, area: 2 };

/** The axis a plane faces (its normal's): y a floor or a ceiling, x or z a wall. */
export type PlaneAxis = 'x' | 'y' | 'z';
/** The two axes a plane facing `axis` lies along, in the order a rectangle's sides are named. */
const PLANE_SIDES: Readonly<Record<PlaneAxis, readonly [number, number]>> = { y: [0, 2], z: [0, 1], x: [2, 1] };
const AXIS_INDEX: Readonly<Record<PlaneAxis, number>> = { x: 0, y: 1, z: 2 };

/** The axis a surface of normal `n` faces most nearly. */
export function surfaceAxis(n: Vector3): PlaneAxis {
  const x = Math.abs(n.x), y = Math.abs(n.y), z = Math.abs(n.z);
  return y >= x && y >= z ? 'y' : x >= z ? 'x' : 'z';
}

/** `p` brought into the plane facing `axis` through `a`: its coordinate along the axis made `a`'s. */
export function intoPlane(p: Vector3, a: Vector3, axis: PlaneAxis): Vector3 {
  const out = p.clone();
  out.setComponent(AXIS_INDEX[axis], a.getComponent(AXIS_INDEX[axis]));
  return out;
}

/**
 * The rectangle with opposite corners `a` and `b` (game units, y up) in the plane facing `axis` through `a` (`b` brought
 * into it): its four corners in turn from `a`, its two sides and its perimeter in metres, its area in square metres --
 * each to the centimetre, or exact with `round` false.
 */
export function rectangleOf(a: readonly number[], b: readonly number[], axis: PlaneAxis, metresPerUnit: number, round = true): {
  corners: number[][]; sides: [number, number]; area: number; perimeter: number;
} {
  const [i, j] = PLANE_SIDES[axis];
  const flat = [...b];
  flat[AXIS_INDEX[axis]] = a[AXIS_INDEX[axis]]!;
  const c1 = [...a]; c1[i] = flat[i]!;
  const c3 = [...a]; c3[j] = flat[j]!;
  const s0 = Math.abs(flat[i]! - a[i]!) * metresPerUnit, s1 = Math.abs(flat[j]! - a[j]!) * metresPerUnit;
  return {
    corners: [[...a], c1, flat, c3],
    sides: [toCm(s0, round), toCm(s1, round)],
    area: toCm(s0 * s1, round),
    perimeter: toCm(2 * (s0 + s1), round),
  };
}

/** An area's words, `v` in square metres: "12.00 m²", "1200.0 u²" at `metresPerUnit`, or both. */
export function areaWords(v: number, units: MeasureUnits = 'm', metresPerUnit = 1): string {
  const mpu = metresPerUnit || 1;
  const m = `${(Math.round(v * 100) / 100 || 0).toFixed(2)} m\u00b2`;
  const u = `${(Math.round((v / (mpu * mpu)) * 10) / 10 || 0).toFixed(1)} u\u00b2`;
  return units === 'm' ? m : units === 'units' ? u : `${m} (${u})`;
}
/**
 * Height's ray starts this far (game units) under the clicked point, so it passes the surface the point lies on and
 * finds the next one below (a browser adaptation, FG.R2: the editor's own measure, no original).
 */
export const MEASURE_GROUND_GAP = 0.5;

/** What a point snapped to. */
export type SnapKind = 'vertex' | 'measure' | 'midpoint' | 'bounds' | 'faceCentre' | 'edge' | 'grid' | 'surface';
/** The kinds a point may snap to, nearest-first by kind: a point before a line, the object's before the face's. */
export const SNAP_ORDER: readonly SnapKind[] = ['vertex', 'measure', 'midpoint', 'bounds', 'faceCentre', 'edge', 'grid', 'surface'];
export const SNAP_LABELS: Readonly<Record<SnapKind, string>> = {
  vertex: 'Vertex', measure: 'Measurement Points', midpoint: 'Edge Midpoint', bounds: 'Object Bounds', faceCentre: 'Face Centre',
  edge: 'Edge', grid: 'Workplane Grid', surface: 'Surface',
};

/** None, or an axis (Y the vertical). */
export type AxisLock = 'free' | 'x' | 'y' | 'z';
export const AXIS_LOCKS: readonly (readonly [AxisLock, string])[] = [
  ['free', 'None'], ['x', 'X axis'], ['y', 'Y axis (vertical)'], ['z', 'Z axis'],
];

/** The axis a key locks to while it is held: X, Y or Z; null for any other key. */
export function axisLockForKey(code: string): AxisLock | null {
  return code === 'KeyX' ? 'x' : code === 'KeyY' ? 'y' : code === 'KeyZ' ? 'z' : null;
}

/** The Measure tool's keys, in words: its button's, its dropdown's and its rows' tooltips (2026-12-08: "it was hard to discover the tab"). */
export const MEASURE_KEYS_HELP = [
  'Click: a point',
  'Hold X / Y / Z: lock to that axis while the key is down (it still snaps: points onto the axis, the grid along it)',
  'Hold Shift: lock to the axis the line points along most (Area: a square)',
  'Path: double-click or Enter ends it',
  'Backspace: take back the last point; with none under way, the last measurement',
  'Esc: drop the measurement under way, then leave the tool; Delete: clear them all',
].join('\n');

export interface MeasureSettings {
  snap: Record<SnapKind, boolean>;
  /** How near on screen a point (or a line) must be to catch the pointer, pixels. */
  radiusPx: number;
  units: MeasureUnits;
  mode: MeasureMode;
}
export const MEASURE_RADIUS_MIN = 8;
export const MEASURE_RADIUS_MAX = 64;
export const DEFAULT_MEASURE_SETTINGS: MeasureSettings = {
  snap: { vertex: true, measure: true, midpoint: true, bounds: true, faceCentre: false, edge: true, grid: true, surface: true },
  // More generous than the first 12 (2026-12-11: "the snap radius feels way too small").
  radiusPx: 24, units: 'm', mode: 'line',
};
/** The first default radius: kept in a browser that never moved its slider, so read back as the default now. */
const FIRST_DEFAULT_RADIUS = 12;

/** Settings read back from storage: each field kept where it is the right kind, else the default's. */
export function measureSettingsOf(raw: unknown): MeasureSettings {
  const d = DEFAULT_MEASURE_SETTINGS;
  const v = raw && typeof raw === 'object' ? raw as Partial<MeasureSettings> : {};
  const snap = { ...d.snap };
  for (const k of SNAP_ORDER) if (typeof v.snap?.[k] === 'boolean') snap[k] = v.snap[k];
  const radius = typeof v.radiusPx === 'number' && Number.isFinite(v.radiusPx) && v.radiusPx !== FIRST_DEFAULT_RADIUS ? Math.min(MEASURE_RADIUS_MAX, Math.max(MEASURE_RADIUS_MIN, Math.round(v.radiusPx))) : d.radiusPx;
  return {
    snap, radiusPx: radius,
    units: MEASURE_UNITS.some(([u]) => u === v.units) ? v.units as MeasureUnits : d.units,
    mode: MEASURE_MODES.some(([m]) => m === v.mode) ? v.mode as MeasureMode : d.mode,
  };
}

/**
 * An area's far corner `p` made a square with the corner `a` (2026-12-12: "holding shift should force it to be a square"):
 * across the plane facing `axis`, both sides the longer of the two, each still the way the pointer went from `a`.
 */
export function squareOf(a: Vector3, p: Vector3, axis: PlaneAxis): Vector3 {
  const [i, j] = PLANE_SIDES[axis];
  const pa = a.toArray(), pp = p.toArray();
  const di = pp[i]! - pa[i]!, dj = pp[j]! - pa[j]!;
  const side = Math.max(Math.abs(di), Math.abs(dj));
  pp[i] = pa[i]! + (di < 0 ? -side : side);
  pp[j] = pa[j]! + (dj < 0 ? -side : side);
  return new Vector3().fromArray(pp);
}

/** The second point `p` held to `lock` from the first `a`. */
export function lockToAxis(a: Vector3, p: Vector3, lock: AxisLock): Vector3 {
  switch (lock) {
    case 'x': return new Vector3(p.x, a.y, a.z);
    case 'y': return new Vector3(a.x, p.y, a.z);
    case 'z': return new Vector3(a.x, a.y, p.z);
    default: return p.clone();
  }
}

/** A lock's axis, a unit vector; null for none. */
function axisOf(lock: AxisLock): Vector3 | null {
  return lock === 'x' ? new Vector3(1, 0, 0) : lock === 'y' ? new Vector3(0, 1, 0) : lock === 'z' ? new Vector3(0, 0, 1) : null;
}

/**
 * The point of the line along `lock`'s axis through `a` nearest the ray from `origin` along `dir`: where a locked
 * measurement's end goes, whether or not the ray strikes anything (the sky too). Null with no lock, where the ray runs
 * along the axis (no one nearest point), or where that point lies behind the ray's start.
 */
export function closestOnAxis(a: Vector3, lock: AxisLock, origin: Vector3, dir: Vector3): Vector3 | null {
  const e = axisOf(lock);
  if (!e) return null;
  const d = dir.clone().normalize();
  const w0 = a.clone().sub(origin);
  const b = e.dot(d);
  const denom = 1 - b * b;
  if (denom < 1e-6) return null;
  const s = (b * d.dot(w0) - e.dot(w0)) / denom;
  const t = d.dot(w0) + s * b;
  if (t < 0) return null;
  return a.clone().addScaledVector(e, s);
}

/** One place a point could snap to. */
export interface SnapCandidate { at: Vector3; kind: SnapKind }

/** A face's snap places: its corners, its edges' middles and its centre. */
export function faceCandidates(corners: readonly Vector3[]): SnapCandidate[] {
  const out: SnapCandidate[] = corners.map((c) => ({ at: c.clone(), kind: 'vertex' as const }));
  corners.forEach((a, i) => { const b = corners[(i + 1) % corners.length]!; out.push({ at: a.clone().add(b).multiplyScalar(0.5), kind: 'midpoint' }); });
  if (corners.length) out.push({ at: corners.reduce((s, c) => s.add(c), new Vector3()).multiplyScalar(1 / corners.length), kind: 'faceCentre' });
  return out;
}

/** A box's snap places: its eight corners and its six faces' centres. */
export function boxCandidates(box: Box3): SnapCandidate[] {
  if (box.isEmpty()) return [];
  const { min, max } = box;
  const out: SnapCandidate[] = [];
  for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) out.push({ at: new Vector3(x, y, z), kind: 'bounds' });
  const c = box.getCenter(new Vector3());
  for (const p of [[min.x, c.y, c.z], [max.x, c.y, c.z], [c.x, min.y, c.z], [c.x, max.y, c.z], [c.x, c.y, min.z], [c.x, c.y, max.z]] as const) out.push({ at: new Vector3(...p), kind: 'bounds' });
  return out;
}

/**
 * The point a hit snaps to among `candidates` and the face's edges: of the kinds `on`, those within `radiusPx` on screen
 * of the hit (of `pointer`, pixels, where given), the first kind of `SNAP_ORDER` with one (the nearest of it); else the
 * hit itself where Surface is on; else null. `toScreen` takes a world point to pixels.
 */
export function chooseSnap(hit: Vector3, candidates: readonly SnapCandidate[], corners: readonly Vector3[], on: Readonly<Record<SnapKind, boolean>>,
  radiusPx: number, toScreen: (p: Vector3) => Vector2, pointer?: Vector2): SnapCandidate | null {
  const h = pointer ?? toScreen(hit);
  const all: SnapCandidate[] = [...candidates];
  if (on.edge) {
    for (let i = 0; i < corners.length; i++) {
      const a = corners[i]!, b = corners[(i + 1) % corners.length]!;
      const ab = b.clone().sub(a);
      const len2 = ab.lengthSq();
      if (!len2) continue;
      const t = Math.min(1, Math.max(0, hit.clone().sub(a).dot(ab) / len2));
      all.push({ at: a.clone().addScaledVector(ab, t), kind: 'edge' });
    }
  }
  for (const kind of SNAP_ORDER) {
    if (!on[kind] || kind === 'surface' || kind === 'grid') continue;
    let best: SnapCandidate | null = null, bestD = radiusPx;
    for (const c of all) {
      if (c.kind !== kind) continue;
      const d = toScreen(c.at).distanceTo(h);
      if (d <= bestD) { bestD = d; best = c; }
    }
    if (best) return { at: best.at.clone(), kind };
  }
  return on.surface ? { at: hit.clone(), kind: 'surface' } : null;
}

/**
 * Whether the camera sees `p`, a point of `box` (Object Bounds): no surface the sight line to it meets (`hits`, each
 * its distance along it) stands before it (`distance` away), save the object's own -- a surface inside its box
 * (2026-12-11: "I only want to snap to bounding boxes that I can see in the viewport"). So a corner behind a wall is not
 * seen; one behind the object it bounds, or on the floor it stands on, is.
 */
export function pointSeen(p: Vector3, box: Box3, distance: number, hits: readonly { point: Vector3; distance: number }[]): boolean {
  const own = box.clone().expandByScalar(Math.max(1e-3, box.getSize(new Vector3()).length() * 0.01));
  const before = distance - Math.max(1e-3, distance * 1e-3);
  return !hits.some((h) => h.distance < before && !own.containsPoint(h.point));
}

/**
 * A saved measurement as the layout keeps it (`@s2u/creator-contracts` `LayoutMeasurement`, 2026-12-11: "is it possible
 * to save measurements, so that they can persist?"): its name, mode, world points (game units), an area's plane, and
 * whether it is hidden.
 */
export interface MeasureRecord {
  name: string;
  mode: MeasureMode;
  points: [number, number, number][];
  plane?: PlaneAxis;
  hidden?: true;
}
/** A new measurement's name: this word and a counter (2026-12-11: "just have a generic name and a counter that counts up"). */
export const MEASURE_NAME = 'Measurement';
const MEASURE_NUMBERED = new RegExp(`^${MEASURE_NAME} (\\d{1,9})$`);
/** The counter's next number: `at`, or past every number `names` already carries, whichever is more. */
export function nextMeasureNumber(names: readonly string[], at = 1): number {
  let next = at;
  for (const n of names) { const m = MEASURE_NUMBERED.exec(n); if (m) next = Math.max(next, Number(m[1]) + 1); }
  return next;
}
const MEASURE_COLOUR = 0xf2c94c;
/** How near its line, on screen, a click picks a saved measurement (pixels). */
export const MEASURE_PICK_PX = 6;
/** How near a selected path's line, on screen (pixels), Alt shows and adds a new point there. A browser adaptation (FG.R2). */
export const MEASURE_ADD_PX = 8;
/** The selected measurement's line: set apart from the rest. */
const MEASURE_PICKED_COLOUR = 0xffffff;
/** A locked line's colour: its axis's, as the workplane grid draws X, Y and Z (`./mapGrid` `AXIS_COLOURS`). */
export const LOCK_COLOURS: Readonly<Partial<Record<AxisLock, number>>> = {
  x: 0xff0000, y: 0x00ff00, z: 0x0000ff,
};

export interface MeasureToolDeps {
  doc: Document;
  /** The viewport: its clicks heard first (capture), its labels drawn in it. */
  viewport: HTMLElement;
  /** The input layer inside it: a click on it is the tool's. */
  input: HTMLElement;
  /** Where the lines are drawn. */
  scene: Object3D;
  camera: () => Camera;
  /** The surface under a point of the viewport (normalized device coordinates). */
  pickSurface: (ndc: Vector2) => Intersection | null;
  /**
   * The workplane's point under `ndc` where the pointer sees the workplane (shown, and no surface in front of it): on its
   * grid when `grid`, else where the ray meets it; null where the pointer does not see it.
   */
  workplanePoint?: (ndc: Vector2, grid: boolean) => Vector3 | null;
  /** The grid's step as it stands (the toolbar's snap, Ctrl's flip in), or null with it off: a locked axis stepped along it. */
  gridStep?: () => number | null;
  /**
   * The whole face under `ndc` where the map's geometry has one (its corners in the world, and the ray's distance to
   * it): Vertex, Edge Midpoint, Edge and Face Centre snap to its own edges, never the diagonal between the triangles it
   * is drawn as. Used only where it is the surface the pointer struck (the same distance); else the triangle's.
   */
  faceAt?: (ndc: Vector2) => { corners: Vector3[]; distance: number } | null;
  /**
   * Every object's box drawn now (Object Bounds; the boxes the Draw menu's Object bounds draws, `./boundsView`): a
   * placement's, one of the map's own props', a shape made in Geometry mode's. Each box's corners and sides' centres
   * near the pointer on screen are offered, whatever is under the pointer -- the object, the floor beside it, the sky.
   */
  objectBoxes?: () => readonly Box3[];
  /**
   * The camera's sight line to `p`: its length, and every surface it meets on the way (each its point and distance
   * along it). Object Bounds offers a box's point only where it is seen (`pointSeen`); without it, every one.
   */
  sightTo?: (p: Vector3) => { distance: number; hits: readonly { point: Vector3; distance: number }[] };
  /** The next surface straight below `p` (Height; `MEASURE_GROUND_GAP` under it first), or null with none. */
  groundBelow?: (p: Vector3) => Vector3 | null;
  /** The map's metres a game unit. */
  metresPerUnit: () => number;
  /** Edits and tools held (a restore, Play, a lobby): the tool does nothing. */
  held: () => boolean;
  /** The settings it starts with, and where a change is kept. */
  settings: MeasureSettings;
  saveSettings: (s: MeasureSettings) => void;
  /** The tool turned on or off (its button lit). */
  onToggle?: (on: boolean) => void;
  /** The settings changed (its dropdown drawn again). */
  onSettings?: (s: MeasureSettings) => void;
  say?: (words: string) => void;
  /** Its key (`view.measure`), heard in every mode. */
  isToggleKey?: (e: KeyboardEvent) => boolean;
  /**
   * The person changed the saved measurements here (one made, a point moved by its handle, the selected one deleted by
   * its key): one undo step, `words` naming it. A change asked of the tool (`load`, `rename`, `remove` ...) is the
   * asker's to record.
   */
  onEdit?: (words: string) => void;
  /**
   * The person changed the selected measurements here (a line or label clicked, a copy made; null: none, else the
   * last picked): the selection is the tool's already (`selectedAll`); the Outliner's rows follow.
   */
  onSelect?: (index: number | null) => void;
  /** How far a duplicate or a paste lands from what it copies (world units; each further paste as far again). Absent: in place. */
  copyOffset?: () => readonly [number, number, number];
}

/** A label of a measurement, and the world point it sits at. */
interface Tag { el: HTMLElement; at: Vector3 }
/**
 * A measurement drawn: its mode, its points (Height: the point, then the ground's), its lines, ends and labels; a kept
 * one's name and whether it is shown (the Outliner's eye).
 */
interface Drawn { mode: MeasureMode; pts: Vector3[]; line: LineSegments; ends: Points; tags: Tag[]; words: string; plane: PlaneAxis; name: string; shown: boolean }
/** A handle's drag under way: the measurement, its point's place in it, and where the point stood at the start. */
interface Drag { d: Drawn; k: number; from: Vector3; before: string; copy?: boolean }

/** What each mode asks for, said as the tool turns on or changes mode. */
const MODE_HINTS: Readonly<Record<MeasureMode, string>> = {
  line: 'click a point, then another',
  path: 'click point after point; double-click or Enter ends the path, Backspace takes the last point back',
  angle: 'click a point, the corner, then a third point',
  height: 'click a point: straight down to the surface below it',
  area: 'click a corner, then the opposite corner: a rectangle on the surface clicked first (a floor, a wall)',
};

export class MeasureTool {
  private on = false;
  private settingsNow: MeasureSettings;
  private readonly group = new Group();
  private readonly kept: Drawn[] = [];
  /** The points of the measurement under way, and its drawing following the pointer (Height: the pointer's own). */
  private pts: Vector3[] = [];
  private live: Drawn | null = null;
  /** The lock of the X, Y or Z key held down (none with none): a measurement under way follows it. */
  private lockNow: AxisLock = 'free';
  /** Shift's lock: the axis the line points along most (`axisAlong`), while Shift is held and no axis key is. */
  private autoLock: AxisLock = 'free';
  private shiftHeld = false;
  /** Play under way (`setHidden`): nothing of the tool drawn, its measurements kept for after. */
  private hidden = false;
  /** The pointer's last place over the viewport: a lock set by key moves the end at once, the pointer still. */
  private lastPointer: PointerEvent | MouseEvent | null = null;
  private readonly ray = new Raycaster();
  /** A locked line's material, by its colour. */
  private readonly lockMaterials = new Map<number, LineBasicMaterial>();
  /** The plane of the area under way: the one the surface first clicked faces. */
  private areaPlane: PlaneAxis = 'y';
  /** Where a click would land, and what it snapped to: marked under the pointer (`marker`). */
  private hover: SnapCandidate | null = null;
  /** The selected measurement (its row, its label clicked): drawn apart, its points handles (`handles`). */
  private readonly picks = new Set<Drawn>();
  /** The one selected measurement (its points handles), or null with none or several selected. */
  private get picked(): Drawn | null {
    if (this.picks.size !== 1) return null;
    for (const d of this.picks) return d;
    return null;
  }
  private readonly handles: HTMLElement[] = [];
  /** Where Alt+click would add a point to the selected path (`placeAddDot`); the pointer's last place over the viewport, and Alt held. */
  private readonly addDot: HTMLElement;
  private lastPx: Vector2 | null = null;
  private altDown = false;
  /** The measurements Ctrl+C copied (null: none, or the page's own copy since), and how many pastes since. */
  private clip: MeasureRecord[] | null = null;
  private pasted = 0;
  private drag: Drag | null = null;
  /** The next new measurement's number (`MEASURE_NAME`): never one used before, a deleted one's neither. */
  private nextNumber = 1;
  /** The Draw menu's Measurements (`setDrawn`): off, no saved one drawn nor picked (the one under way still is). */
  private drawnAll = true;
  /** A pointer-down taken to pick a measurement: its click and pointer-up swallowed too, so the page selects nothing. */
  private swallow = false;
  private readonly pickedMaterial = new LineBasicMaterial({ color: MEASURE_PICKED_COLOUR, depthTest: false, transparent: true });
  private readonly marker: HTMLElement;
  /**
   * Where its labels, handles and snap mark are drawn: over the input layer alone (the active view of a split viewport),
   * clipped to it (2026-12-12: "when I have split views, the measurement ui spills over into the other panel").
   */
  private readonly layer: HTMLElement;
  private layerAt = '';
  private readonly material = new LineBasicMaterial({ color: MEASURE_COLOUR, depthTest: false, transparent: true });
  private readonly endMaterial = new PointsMaterial({ color: MEASURE_COLOUR, size: 7, sizeAttenuation: false, depthTest: false, transparent: true });

  constructor(private readonly deps: MeasureToolDeps) {
    this.settingsNow = measureSettingsOf(deps.settings);
    this.group.name = 'forge-measure';
    this.group.renderOrder = 20;
    this.marker = deps.doc.createElement('div');
    this.marker.className = 'fx-measure-snap';
    this.marker.hidden = true;
    this.layer = deps.doc.createElement('div');
    this.layer.className = 'fx-measure-layer';
    this.addDot = deps.doc.createElement('div');
    this.addDot.className = 'fx-measure-add';
    this.addDot.hidden = true;
    this.layer.append(this.marker, this.addDot);
    deps.viewport.append(this.layer);
    deps.scene.add(this.group);                               // the saved measurements drawn with the tool off too
    const v = deps.viewport;
    v.addEventListener('pointerdown', (e) => this.onDown(e), true);
    v.addEventListener('pointermove', (e) => {
      // Followed with the tool on or off: Alt's preview of a new path point (`placeAddDot`).
      this.lastPx = this.mine(e) ? this.pixels(e) : null;
      this.altDown = e.altKey;
      this.shiftHeld = e.shiftKey;
      this.placeAddDot();
      this.onMove(e);
    }, true);
    v.addEventListener('pointerup', (e) => { if ((this.on || this.swallow) && this.mine(e) && e.button === 0) { e.stopImmediatePropagation(); } }, true);
    v.addEventListener('click', (e) => { if ((this.on || this.swallow) && this.mine(e)) { e.stopImmediatePropagation(); this.swallow = false; } }, true);
    // A double-click on the selected path's line adds a point there (2026-12-16: "make double clicking on a spline path,
    // add a new point. basically it should replace the alt+click, do this for the measure tool as well").
    v.addEventListener('dblclick', (e) => { if (this.addPointClick(e)) return; if (this.on && this.mine(e)) e.stopImmediatePropagation(); }, true);
    v.addEventListener('pointerleave', () => { this.lastPx = null; this.placeAddDot(); this.hover = null; this.marker.hidden = true; this.dropHeightPreview(); });
    // On the window, ahead of the document's listeners (Geometry mode's Esc is its own there).
    const win = deps.doc.defaultView ?? globalThis;
    win.addEventListener('keydown', (e) => this.onKey(e as KeyboardEvent), true);
    win.addEventListener('keyup', (e) => this.onKeyUp(e as KeyboardEvent), true);
    // The window left with a key down: its key-up never comes, so the lock goes now.
    win.addEventListener('blur', () => { this.setLock('free'); this.setShift(false); this.altDown = false; this.placeAddDot(); });
    // A handle's drag (`startDrag`): followed anywhere on the page, let go anywhere.
    win.addEventListener('pointermove', (e) => { if (this.drag) { this.shiftHeld = (e as PointerEvent).shiftKey; this.dragMove(e as PointerEvent); } });
    win.addEventListener('pointerup', (e) => { if (this.drag) this.endDrag(e as PointerEvent); });
  }

  isOn(): boolean { return this.on; }
  settings(): MeasureSettings { return { ...this.settingsNow, snap: { ...this.settingsNow.snap } }; }

  /** Some settings changed (the dropdown's rows): kept, every label redrawn; a new mode drops the measurement under way. */
  setSettings(change: Partial<Omit<MeasureSettings, 'snap'>> & { snap?: Partial<Record<SnapKind, boolean>> }): void {
    const next = measureSettingsOf({ ...this.settingsNow, ...change, snap: { ...this.settingsNow.snap, ...(change.snap ?? {}) } });
    const modeChanged = next.mode !== this.settingsNow.mode;
    this.settingsNow = next;
    if (modeChanged) {
      this.cancel();
      if (this.on) this.deps.say?.(`Measure ${MEASURE_MODES.find(([m]) => m === next.mode)![1]}: ${MODE_HINTS[next.mode]}`);
    }
    this.deps.saveSettings(this.settings());
    this.deps.onSettings?.(this.settings());
    for (const d of this.kept) this.relabel(d);
    if (this.live) this.relabel(this.live);
  }

  setOn(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    if (on) { if (!this.group.parent) this.deps.scene.add(this.group); }
    else { this.cancel(); this.hover = null; this.marker.hidden = true; }   // the saved measurements stay
    this.deps.viewport.classList.toggle('is-measuring', on);
    this.deps.onToggle?.(on);
    if (on) this.deps.say?.(`Measure: ${MODE_HINTS[this.settingsNow.mode]} (hold X / Y / Z: axis lock; Shift: the nearest axis; Backspace takes back; Delete clears; Esc leaves the tool)`);
  }

  /**
   * Hidden through Play (a browser adaptation: the editor's own ruler, no original): its lines, labels and snap mark
   * not drawn over the game; its measurements kept, and drawn again after.
   */
  setHidden(hidden: boolean): void {
    if (hidden === this.hidden) return;
    this.hidden = hidden;
    this.group.visible = !hidden;
    if (!hidden) { this.frame(); return; }
    this.marker.hidden = true;
    for (const d of this.drawn()) for (const t of d.tags) t.el.hidden = true;
  }

  /** A new map: every measurement let go, the one under way too (their points the old map's), the counter from 1. The tool stays on. */
  reset(): void {
    this.cancel();
    this.clear();
    this.nextNumber = 1;
  }

  /** The saved measurements, as the layout keeps them (`MeasureRecord`). */
  records(): MeasureRecord[] {
    return this.kept.map((d) => this.recordOf(d));
  }

  private recordOf(d: Drawn): MeasureRecord {
    return {
      name: d.name, mode: d.mode, points: d.pts.map((p) => [p.x, p.y, p.z] as [number, number, number]),
      ...(d.mode === 'area' ? { plane: d.plane } : {}), ...(d.shown ? {} : { hidden: true as const }),
    };
  }

  /**
   * Copies of `recs` made, `times` the copy offset away (`copyOffset`), each named with the next number: their places
   * among the saved. No edit (the caller's).
   */
  private addCopies(recs: readonly MeasureRecord[], times: number): number[] {
    const o = this.deps.copyOffset?.() ?? [0, 0, 0];
    return recs.map((r) => {
      const pts = r.points.map((p) => new Vector3(p[0] + o[0] * times, p[1] + o[1] * times, p[2] + o[2] * times));
      const d = this.draw(r.mode, pts, r.plane ?? 'y', `${MEASURE_NAME} ${this.nextNumber++}`, r.hidden !== true);
      this.kept.push(d);
      return this.kept.length - 1;
    });
  }

  /**
   * The saved measurements put back as `records` has them (a layout opened, an undo): every one drawn afresh, the
   * selection kept where its place still is, the counter past their numbers. No edit.
   */
  load(records: readonly MeasureRecord[]): void {
    const at = this.selectedAll();
    this.endDragQuietly();
    for (const d of this.kept.splice(0)) this.drop(d);
    if (!this.group.parent) this.deps.scene.add(this.group);
    for (const r of records) {
      const pts = r.points.map((p) => new Vector3(p[0], p[1], p[2]));
      // A height of one point (an agent's `measure.add`): the surface below it found, as a click finds it.
      const d = this.draw(r.mode, r.mode === 'height' && pts.length === 1 ? this.heightPoints(pts[0]!) : pts, r.plane ?? 'y', r.name, r.hidden !== true);
      this.kept.push(d);
    }
    this.nextNumber = nextMeasureNumber(records.map((r) => r.name), this.nextNumber);
    this.picks.clear();
    for (const i of at) { const d = this.kept[i]; if (d) this.picks.add(d); }
    this.refresh();
  }

  /** How many are saved. */
  count(): number { return this.kept.length; }

  /** The `i`th's name set (control characters made spaces, trimmed, at most 48 characters); false where none is left. */
  rename(i: number, name: string): boolean {
    const d = this.kept[i];
    const n = name.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 48);
    if (!d || !n || n === d.name) return false;
    d.name = n;
    this.relabel(d);
    return true;
  }

  /** The `i`th shown or hidden (the Outliner's eye); false where it already was. */
  setShown(i: number, shown: boolean): boolean {
    const d = this.kept[i];
    if (!d || d.shown === shown) return false;
    d.shown = shown;
    this.refresh();
    return true;
  }

  /** The `i`th let go; false where there is none. */
  remove(i: number): boolean {
    const d = this.kept[i];
    if (!d) return false;
    if (this.drag?.d === d) this.endDragQuietly();
    this.kept.splice(i, 1);
    this.picks.delete(d);
    this.drop(d);
    this.refresh();
    return true;
  }

  /** Each of `indices` let go; how many went. */
  removeMany(indices: readonly number[]): number {
    let n = 0;
    for (const i of [...new Set(indices)].sort((a, b) => b - a)) if (this.remove(i)) n++;
    return n;
  }

  /** The `from`th put at `to` (the Outliner's order); false where either is out of the list or they are the same. */
  move(from: number, to: number): boolean {
    const d = this.kept[from];
    if (!d || from === to || to < 0 || to >= this.kept.length) return false;
    this.kept.splice(from, 1);
    this.kept.splice(to, 0, d);
    return true;
  }

  /** The box around `indices`' points (an area its four corners): framing (F, a row's double-click); null with none. */
  bounds(indices: readonly number[]): Box3 | null {
    const box = new Box3();
    for (const i of indices) { const d = this.kept[i]; if (d) for (const p of this.outlineOf(d)) box.expandByPoint(p); }
    return box.isEmpty() ? null : box;
  }

  /** A measurement's points as drawn: an area's four corners, else its own. */
  private outlineOf(d: Drawn): Vector3[] {
    if (d.mode === 'area' && d.pts.length >= 2) return rectangleOf(d.pts[0]!.toArray(), d.pts[1]!.toArray(), d.plane, 1, false).corners.map((c) => new Vector3(c[0], c[1], c[2]));
    return d.pts;
  }

  /** The `i`th's points set (the agent's edit); false where it has none or they are too few or many for its mode. */
  setPoints(i: number, points: readonly (readonly number[])[]): boolean {
    const d = this.kept[i];
    if (!d || points.length < 1) return false;
    const want = d.mode === 'height' ? 1 : d.mode === 'path' ? -1 : POINTS_OF[d.mode];
    if ((want > 0 && points.length !== want) || (want < 0 && points.length < 2)) return false;
    const pts = points.map((p) => new Vector3(p[0], p[1], p[2]));
    this.reshape(d, d.mode === 'height' ? this.heightPoints(pts[0]!) : pts);
    return true;
  }

  /**
   * The Draw menu's Measurements (2026-12-11: "add a new display/draw toggle to show measurements"): off, no saved one
   * drawn, labelled or picked; each one's own eye kept as it was.
   */
  setDrawn(on: boolean): void {
    if (on === this.drawnAll) return;
    this.drawnAll = on;
    if (!on && this.drag) this.endDragQuietly();
    this.refresh();
  }

  /** The saved measurement whose line passes within `MEASURE_PICK_PX` of (x, y) on the input layer (pixels), nearest first; null with none. */
  pickAt(x: number, y: number): number | null {
    const r = this.deps.input.getBoundingClientRect();
    const cam = this.deps.camera();
    const p = new Vector2(x, y);
    let best: number | null = null, bestD = MEASURE_PICK_PX;
    this.kept.forEach((d, i) => {
      if (!this.visible(d)) return;
      const pos = d.line.geometry.getAttribute('position');
      if (!pos) return;
      const a = new Vector3(), b = new Vector3();
      for (let s = 0; s + 1 < pos.count; s += 2) {
        a.fromBufferAttribute(pos, s); b.fromBufferAttribute(pos, s + 1);
        const za = a.clone().project(cam).z, zb = b.clone().project(cam).z;
        if (za < -1 || za > 1 || zb < -1 || zb > 1) continue;   // a leg reaching behind the camera: not picked by its mirror
        const sa = this.toScreen(a, r), sb = this.toScreen(b, r);
        const ab = sb.clone().sub(sa);
        const t = ab.lengthSq() > 0 ? Math.min(1, Math.max(0, p.clone().sub(sa).dot(ab) / ab.lengthSq())) : 0;
        const dist = sa.clone().addScaledVector(ab, t).distanceTo(p);
        if (dist <= bestD) { bestD = dist; best = i; }
      }
    });
    return best;
  }

  /** Drawn now: the one under way always; a saved one where its eye and the Draw menu's Measurements both show it. */
  private visible(d: Drawn): boolean {
    return d === this.live || (d.shown && this.drawnAll);
  }

  /** The one selected measurement's place among the saved, or null with none or several selected. */
  selected(): number | null {
    const i = this.picked ? this.kept.indexOf(this.picked) : -1;
    return i < 0 ? null : i;
  }

  /** Every selected measurement's place, in the list's order. */
  selectedAll(): number[] {
    return this.kept.flatMap((d, i) => (this.picks.has(d) ? [i] : []));
  }

  /** The `i`th alone selected (null: none): drawn apart, its points handles. */
  select(i: number | null): void {
    this.setSelection(i === null ? [] : [i]);
  }

  /** Exactly `indices` selected (several: drawn apart, no handles). */
  setSelection(indices: readonly number[]): void {
    const next = new Set(indices.flatMap((i) => (this.kept[i] ? [this.kept[i]!] : [])));
    if (next.size === this.picks.size && [...next].every((d) => this.picks.has(d))) return;
    if (this.drag) this.endDragQuietly();
    this.picks.clear();
    for (const d of next) this.picks.add(d);
    for (const d of this.kept) this.relabel(d);
    this.refresh();
  }

  /** The `i`th in or out of the selection (Ctrl+click). */
  toggleSelected(i: number): void {
    const now = this.selectedAll();
    this.setSelection(now.includes(i) ? now.filter((x) => x !== i) : [...now, i]);
  }

  /** The `i`th's words (its numbers as its label says them), or null. */
  wordsOf(i: number): string | null { return this.kept[i]?.words ?? null; }

  /** The kept measurements' words, oldest first. */
  keptWords(): string[] {
    return this.kept.map((d) => d.words);
  }

  toggle(): void { this.setOn(!this.on); }

  /** Every measurement let go. */
  clear(): void {
    this.endDragQuietly();
    this.picks.clear();
    for (const d of this.kept.splice(0)) this.drop(d);
    this.refresh();
  }

  /** The last measurement's words (null with none), for Copy. */
  lastWords(): string | null {
    return this.kept[this.kept.length - 1]?.words ?? null;
  }

  /** The labels and the snap mark kept beside what they name: called each frame the viewport draws. */
  frame(): void {
    if (this.hidden) return;
    // Nothing of its own on screen (no measurement, no handle, no snap mark, no Alt dot): no box read. The page calls this
    // after its own DOM writes, so a read here forces style and layout on every frame of the editor (a browser cost,
    // not the game's: measured 2026-12-12 with Chrome's long-animation-frame entries).
    if (!this.drawn().length && !this.hover && !this.handles.length && this.addDot.hidden) {
      if (!this.marker.hidden) this.marker.hidden = true;
      return;
    }
    // The camera as it stands this frame (its world matrix is otherwise refreshed only at the render, after this): the
    // labels, handles and snap mark land where this frame draws the lines, never a frame behind them (2026-12-11: "like
    // jello" on a quick camera move).
    this.deps.camera().updateMatrixWorld();
    const boxes = this.boxes();                               // read once a frame, not once a label
    for (const d of this.drawn()) this.place(d, boxes);
    this.placeHandles(boxes);
    this.placeMarker(boxes);
  }

  /** Every saved one's colour, visibility and labels as they now stand, the handles too. */
  private refresh(): void {
    for (const d of this.kept) { this.colour(d); this.place(d); }
    this.placeHandles();
  }

  /** The points of `d` a handle moves: Height its own point (the ground follows), an area its two corners, else every one. */
  private editable(d: Drawn): number[] {
    if (d.mode === 'height') return [0];
    if (d.mode === 'area') return [0, 1];
    return d.pts.map((_, i) => i);
  }

  /** The selected measurement's handles at its points on screen; none where nothing shown is selected. */
  private placeHandles(boxes = this.boxes()): void {
    const d = this.picked;
    const which = d && this.visible(d) && !this.hidden ? this.editable(d).filter((k) => k < d.pts.length) : [];
    while (this.handles.length > which.length) this.handles.pop()!.remove();
    while (this.handles.length < which.length) {
      const h = this.deps.doc.createElement('div');
      h.className = 'fx-measure-handle';
      const index = this.handles.length;
      h.addEventListener('pointerdown', (e) => this.startDrag(e, index));
      this.layer.append(h);
      this.handles.push(h);
    }
    const cam = this.deps.camera();
    which.forEach((k, i) => {
      const h = this.handles[i]!;
      const p = d!.pts[k]!;
      const z = p.clone().project(cam).z;
      h.hidden = z > 1 || z < -1;
      // No tooltip on a measurement's points (2026-12-16: "remove the tooltip for hovering over measure points"); named
      // for a screen reader.
      h.removeAttribute('title');
      h.setAttribute('aria-label', 'Measurement point');
      h.classList.toggle('is-dragging', this.drag?.d === d && this.drag.k === k);
      if (h.hidden) return;
      const s = this.toScreen(p, boxes.input);
      h.style.left = `${s.x}px`;
      h.style.top = `${s.y}px`;
    });
    this.placeAddDot(boxes);
  }

  /**
   * Where Alt+click adds a point to the selected path (2026-12-12: "alt clicking on a line to add a point there"): the
   * leg whose line passes within `MEASURE_ADD_PX` of `px` on the input layer, and the point of it nearest the pointer's
   * ray (true to the perspective, where the screen's fraction is not). Null off its line, with no path selected, while
   * a point is dragged or a measurement is under way.
   */
  private addPointAt(px: Vector2): { leg: number; at: Vector3 } | null {
    const d = this.picked;
    if (!d || d.mode !== 'path' || !this.visible(d) || this.hidden || this.drag || this.pts.length) return null;
    const r = this.deps.input.getBoundingClientRect();
    const cam = this.deps.camera();
    let leg = -1, best = MEASURE_ADD_PX;
    for (let k = 0; k + 1 < d.pts.length; k++) {
      const a = d.pts[k]!, b = d.pts[k + 1]!;
      const za = a.clone().project(cam).z, zb = b.clone().project(cam).z;
      if (za < -1 || za > 1 || zb < -1 || zb > 1) continue;
      const sa = this.toScreen(a, r), sb = this.toScreen(b, r);
      const ab = sb.clone().sub(sa);
      const t = ab.lengthSq() > 0 ? Math.min(1, Math.max(0, px.clone().sub(sa).dot(ab) / ab.lengthSq())) : 0;
      const dist = sa.clone().addScaledVector(ab, t).distanceTo(px);
      if (dist <= best) { best = dist; leg = k; }
    }
    if (leg < 0) return null;
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2((px.x / r.width) * 2 - 1, 1 - (px.y / r.height) * 2), cam);
    const at = new Vector3();
    ray.ray.distanceSqToSegment(d.pts[leg]!, d.pts[leg + 1]!, undefined, at);
    return { leg, at };
  }

  /** The preview: a dot where a double-click would add the selected path's new point; hidden elsewhere. */
  private placeAddDot(boxes = this.boxes()): void {
    // Shown while the pointer is on the selected path's line: where a double-click adds its point.
    const hit = this.lastPx ? this.addPointAt(this.lastPx) : null;
    this.addDot.hidden = !hit;
    if (!hit) return;
    const s = this.toScreen(hit.at, boxes.input);
    this.addDot.style.left = `${s.x}px`;
    this.addDot.style.top = `${s.y}px`;
  }

  /** A double-click on the selected path's line: a point added there (one edit); true where it was. */
  private addPointClick(e: MouseEvent): boolean {
    if (e.button !== 0 || !this.mine(e) || this.deps.held()) return false;
    const hit = this.addPointAt(this.pixels(e));
    const d = this.picked;
    if (!hit || !d) return false;
    e.preventDefault();
    e.stopImmediatePropagation();
    this.swallow = true;
    this.reshape(d, [...d.pts.slice(0, hit.leg + 1), hit.at, ...d.pts.slice(hit.leg + 1)]);
    this.placeHandles();
    this.deps.onEdit?.('Add measurement point');
    return true;
  }

  /** A handle pressed: its point follows the pointer, snapping as a click does, till let go (`endDrag`). */
  private startDrag(e: PointerEvent, index: number): void {
    const d = this.picked;
    if (e.button !== 0 || !d || this.deps.held()) return;
    const k = this.editable(d)[index];
    if (k === undefined || !d.pts[k]) return;
    e.preventDefault();
    e.stopPropagation();
    this.cancel();
    // Alt+click: a path's point taken away (two kept at least).
    if (e.altKey) {
      if (d.mode === 'path' && d.pts.length > 2) {
        this.reshape(d, d.pts.filter((_, i) => i !== k));
        this.placeHandles();
        this.deps.onEdit?.('Remove measurement point');
      }
      return;
    }
    // Ctrl (Cmd) held: a copy of it made, the copy's point dragged, the copy selected; the original as it was.
    if (e.ctrlKey || e.metaKey) {
      const at = this.addCopies([this.recordOf(d)], 0)[0]!;
      const c = this.kept[at]!;
      this.picks.clear();
      this.picks.add(c);
      for (const x of [d, c]) this.relabel(x);
      this.refresh();
      this.drag = { d: c, k, from: c.pts[k]!.clone(), before: '', copy: true };
      this.placeHandles();
      return;
    }
    this.drag = { d, k, from: d.pts[k]!.clone(), before: JSON.stringify(d.pts) };
    this.placeHandles();
  }

  private dragMove(e: PointerEvent | MouseEvent): void {
    const g = this.drag;
    if (!g) return;
    this.lastPointer = e;
    this.hover = this.pointAt(e);
    this.placeMarker();
    if (!this.hover) return;
    if (g.d.mode === 'height') { this.reshape(g.d, this.heightPoints(this.hover.at)); return; }
    const pts = g.d.pts.map((p) => p.clone());
    pts[g.k] = this.hover.at.clone();
    this.reshape(g.d, pts);
    this.placeHandles();
  }

  /** A handle let go: one edit where its point moved. */
  private endDrag(e: PointerEvent | MouseEvent): void {
    const g = this.drag;
    if (!g) return;
    this.dragMove(e);
    this.drag = null;
    this.hover = null;
    this.marker.hidden = true;
    this.placeHandles();
    if (g.copy) { this.deps.onSelect?.(this.kept.indexOf(g.d)); this.deps.onEdit?.('Copy measurement'); }
    else if (JSON.stringify(g.d.pts) !== g.before) this.deps.onEdit?.('Move measurement point');
  }

  /** A drag under way let go where it stands, no edit (a load, a delete, a new selection). */
  private endDragQuietly(): void {
    if (!this.drag) return;
    this.drag = null;
    this.hover = null;
    this.marker.hidden = true;
  }

  /** Every measurement drawn: the kept, then the one under way. */
  private drawn(): Drawn[] {
    return this.live ? [...this.kept, this.live] : this.kept;
  }

  /** The input layer's and the viewport's boxes on the page. */
  private boxes(): { input: DOMRect; view: DOMRect } {
    const b = { input: this.deps.input.getBoundingClientRect(), view: this.deps.viewport.getBoundingClientRect() };
    // The layer laid over the input layer as it now stands (a split's active view moves and resizes it).
    const at = `${b.input.left - b.view.left},${b.input.top - b.view.top},${b.input.width},${b.input.height}`;
    if (at !== this.layerAt) {
      this.layerAt = at;
      Object.assign(this.layer.style, { left: `${b.input.left - b.view.left}px`, top: `${b.input.top - b.view.top}px`, width: `${b.input.width}px`, height: `${b.input.height}px` });
    }
    return b;
  }

  private mode(): MeasureMode { return this.settingsNow.mode; }

  private mine(e: Event): boolean {
    const t = e.target as Node | null;
    return !!t && (t === this.deps.input || this.deps.input.contains(t));
  }

  private ndc(e: PointerEvent | MouseEvent): Vector2 {
    const r = this.deps.input.getBoundingClientRect();
    return new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  private toScreen = (p: Vector3, r: DOMRect = this.deps.input.getBoundingClientRect()): Vector2 => {
    const v = p.clone().project(this.deps.camera());
    return new Vector2((v.x + 1) / 2 * r.width, (1 - v.y) / 2 * r.height);
  };

  /**
   * Where a click at `e` lands and what it snapped to, or null on nothing. Locked: a point snapped to (a vertex, a
   * midpoint ...) its place on the axis; else the axis's point under the pointer (`onAxisUnder`) -- never the
   * coordinate of whatever surface lies behind the pointer, and over the sky too.
   */
  private pointAt(e: PointerEvent | MouseEvent): SnapCandidate | null {
    // A handle's drag locks along the axis through where its point stood; a measurement under way, through its last point.
    const last = this.drag ? this.drag.from : this.pts[this.pts.length - 1];
    if (!last) { this.autoLock = 'free'; return this.snapAt(e); }
    // An area with Shift held: a square on the corner across from the one placed (no axis key held), not an axis lock.
    const area = this.drag ? (this.drag.d.mode === 'area' ? { from: this.drag.d.pts[1 - this.drag.k], plane: this.drag.d.plane } : null)
      : this.mode() === 'area' ? { from: last, plane: this.areaPlane } : null;
    if (area?.from && this.shiftHeld && this.lockNow === 'free') {
      this.autoLock = 'free';
      const got = this.snapAt(e);
      return got ? { at: squareOf(area.from, got.at, area.plane), kind: 'surface' } : null;
    }
    const got = this.snapPoint(e, last, this.lockNow, this.shiftHeld, this.autoLock);
    this.autoLock = this.lockNow === 'free' && got ? got.lock : this.lockNow === 'free' && this.shiftHeld ? this.autoLock : 'free';
    return got ? { at: got.at, kind: got.kind } : null;
  }

  /**
   * Where a point placed from `last` lands under the pointer, with the Measure tool's snapping (its Snap To settings)
   * and its keys: `held` an axis key held, else Shift's nearest axis (`axisAlong`; `was` the one it chose before), and
   * what it snapped to and the lock it took. Also the Path tool's points (`./pathTool`), so drawing one snaps as
   * measuring does. `last` null: the first point, no lock.
   */
  snapPoint(e: PointerEvent | MouseEvent, last: Vector3 | null, held: AxisLock, shift: boolean, was: AxisLock = 'free'): (SnapCandidate & { lock: AxisLock }) | null {
    if (!last) { const got = this.snapAt(e); return got ? { ...got, lock: 'free' } : null; }
    // Shift held (2026-12-12: "align it to the axis that the line is generally pointing to"): the axis the line points
    // along most on screen, locked as a held X, Y or Z key locks it; a held key wins.
    const lock: AxisLock = held !== 'free' ? held : shift ? this.axisAlong(e, last, was) : 'free';
    const on = (c: SnapCandidate | null): (SnapCandidate & { lock: AxisLock }) | null => (c ? { ...c, lock } : null);
    if (lock === 'free') return on(this.snapAt(e));
    // A point snapped to (a corner, a middle, a box's, a measurement's) taken to its place on the axis. Not an edge's
    // nearest point: that slides with the pointer, so flattened onto the axis it lands off it (the axis's own point).
    const got = this.snapAt(e);
    if (got && got.kind !== 'surface' && got.kind !== 'grid' && got.kind !== 'edge') return on({ at: lockToAxis(last, got.at, lock), kind: got.kind });
    const at = this.onAxisUnder(e, last, lock);
    if (!at) return null;
    // The grid snap along the axis (2026-12-12: "when I hold x/y/z ... it does not seem to snap"): the axis's coordinate
    // on the grid's step, as a free point on the workplane is.
    const step = this.settingsNow.snap.grid ? this.deps.gridStep?.() ?? null : null;
    if (step && step > 0) {
      at[lock] = Math.round(at[lock] / step) * step;
      return on({ at, kind: 'grid' });
    }
    return on({ at, kind: 'surface' });
  }

  /**
   * The axis a line from `a` to the pointer points along most, as the screen draws them: the one whose direction on
   * screen lies nearest the pointer's from `a` (an axis seen end-on passed over). The one before kept while the pointer
   * is still on `a`; 'free' where `a` is behind the camera.
   */
  private axisAlong(e: PointerEvent | MouseEvent, a: Vector3, was: AxisLock): AxisLock {
    const cam = this.deps.camera();
    const r = this.deps.input.getBoundingClientRect();
    const za = a.clone().project(cam).z;
    if (za < -1 || za > 1) return 'free';
    const pa = this.toScreen(a, r);
    const towards = this.pixels(e).sub(pa);
    if (towards.length() < 4) return was;
    towards.normalize();
    const span = Math.max(1, cam.getWorldPosition(new Vector3()).distanceTo(a) * 0.25);
    const dirs = (['x', 'y', 'z'] as const).map((k) => {
      const b = a.clone().addScaledVector(axisOf(k)!, span);
      const zb = b.clone().project(cam).z;
      return { k, dir: zb < -1 || zb > 1 ? new Vector2() : this.toScreen(b, r).sub(pa) };
    });
    const longest = Math.max(...dirs.map((d) => d.dir.length()));
    let best: AxisLock = 'free', score = -1;
    for (const { k, dir } of dirs) {
      const len = dir.length();
      if (len < 1 || len < longest * 0.2) continue;           // seen end-on: no direction to follow
      const s = Math.abs(dir.dot(towards)) / len;
      if (s > score) { score = s; best = k; }
    }
    return best;
  }

  /** Shift pressed or let go: the measurement under way, or the handle dragged, found again under the pointer. */
  private setShift(on: boolean): void {
    if (on === this.shiftHeld) return;
    this.shiftHeld = on;
    if (this.drag) { if (this.lastPointer) this.dragMove(this.lastPointer); return; }
    if (!this.live) return;
    if (!this.rehover()) this.relabel(this.live);
  }

  /**
   * The point of `lock`'s axis through `a` under the pointer: the pointer moved onto the axis as the screen draws it,
   * then the axis's point the ray there meets (`closestOnAxis`). Null where the axis points at the camera (no line on
   * screen to follow).
   */
  private onAxisUnder(e: PointerEvent | MouseEvent, a: Vector3, lock: AxisLock): Vector3 | null {
    const cam = this.deps.camera();
    const r = this.deps.input.getBoundingClientRect();
    const m = new Vector2(e.clientX - r.left, e.clientY - r.top);
    // A second point along the axis, far enough to give the line a direction on screen.
    const span = Math.max(1, cam.getWorldPosition(new Vector3()).distanceTo(a) * 0.25);
    const axis = axisOf(lock);
    if (!axis) return null;
    const b = a.clone().addScaledVector(axis, span);
    const inFront = (p: Vector3): boolean => { const z = p.clone().project(cam).z; return z >= -1 && z <= 1; };
    let target = m;
    if (inFront(a) && inFront(b)) {
      const pa = this.toScreen(a, r), pb = this.toScreen(b, r);
      const dir = pb.clone().sub(pa);
      const len2 = dir.lengthSq();
      if (len2 < 1) return null;
      target = pa.clone().addScaledVector(dir, m.clone().sub(pa).dot(dir) / len2);
    }
    this.ray.setFromCamera(new Vector2((target.x / r.width) * 2 - 1, -(target.y / r.height) * 2 + 1), cam);
    return closestOnAxis(a, lock, this.ray.ray.origin, this.ray.ray.direction);
  }

  /** The lock in force: the measurement under way's. */
  private lock(): AxisLock { return this.lockNow !== 'free' ? this.lockNow : this.autoLock; }

  /** A lock set for the measurement under way: said, its line coloured and labelled, the pointer's point held to it. */
  private setLock(lock: AxisLock): void {
    if (lock === this.lockNow) return;
    this.lockNow = lock;
    if (lock !== 'free') this.deps.say?.(`Axis lock: ${AXIS_LOCKS.find(([a]) => a === lock)![1]}`);
    if (this.drag) { if (this.lastPointer) this.dragMove(this.lastPointer); return; }
    if (!this.live) return;
    if (this.rehover()) return;
    this.relabel(this.live);
  }

  /**
   * The point under the pointer found again where it last was (a lock changed, a point taken back), the measurement
   * under way drawn to it; false where there is none.
   */
  private rehover(): boolean {
    if (!this.lastPointer || !this.pts.length || !this.live) return false;
    this.hover = this.pointAt(this.lastPointer);
    this.placeMarker();
    if (!this.hover) return false;
    this.reshape(this.live, [...this.pts, this.hover.at]);
    return true;
  }

  private snapAt(e: PointerEvent | MouseEvent): SnapCandidate | null {
    const ndc = this.ndc(e);
    const s = this.settingsNow.snap;
    // The workplane, where the pointer sees it (2026-12-08: "what if I want to snap to the workplane grid?"): on its grid while Workplane Grid is on.
    const hit = this.deps.pickSurface(ndc);
    const pointer = this.pixels(e);
    const boxPoints = [...(s.bounds ? this.boxPointsNear(pointer) : []), ...(s.measure ? this.measurePointsNear(pointer) : [])];
    // A box point (or a measurement's) near the pointer where there is no face to weigh it against (the workplane, the sky).
    const nearBox = (): SnapCandidate | null => chooseSnap(new Vector3(), boxPoints, [], { ...s, surface: false }, this.settingsNow.radiusPx, this.toScreen, pointer);
    const onPlane = this.deps.workplanePoint?.(ndc, s.grid) ?? null;
    if (onPlane) return nearBox() ?? { at: onPlane, kind: s.grid ? 'grid' : 'surface' };
    if (!hit) return nearBox();
    // The whole face where the geometry has one and it is what the pointer struck; else the struck triangle's corners.
    const face = this.deps.faceAt?.(ndc) ?? null;
    const sameSurface = !!face && Math.abs(face.distance - hit.distance) <= Math.max(1e-3, hit.distance * 1e-3);
    const corners = sameSurface ? face!.corners : this.cornersOf(hit) ?? [];
    const candidates = [...faceCandidates(corners), ...boxPoints];
    // Nothing caught with Surface off: still the surface, so a click is never lost (the marker says it is a plain surface).
    return chooseSnap(hit.point, candidates, corners, s, this.settingsNow.radiusPx, this.toScreen) ?? { at: hit.point.clone(), kind: 'surface' };
  }

  /** The pointer's place on the input layer, pixels. */
  private pixels(e: PointerEvent | MouseEvent): Vector2 {
    const r = this.deps.input.getBoundingClientRect();
    return new Vector2(e.clientX - r.left, e.clientY - r.top);
  }

  /**
   * Object Bounds: the corners and sides' centres of every object's box within the snap radius of `pointer` on screen
   * (2026-12-11: "sometimes works, sometimes not ... depends on the camera angle"): every box, not the last one under the
   * pointer, and each point weighed alone -- one behind the camera, or hidden behind a wall (`pointSeen`), passed over,
   * the box's others still offered.
   */
  private boxPointsNear(pointer: Vector2): SnapCandidate[] {
    const boxes = this.deps.objectBoxes?.() ?? [];
    if (!boxes.length) return [];
    const cam = this.deps.camera();
    const r = this.deps.input.getBoundingClientRect();
    const reach = this.settingsNow.radiusPx;
    const v = new Vector3();
    const out: SnapCandidate[] = [];
    for (const box of boxes) {
      for (const c of boxCandidates(box)) {
        v.copy(c.at).project(cam);
        if (v.z < -1 || v.z > 1) continue;
        const x = (v.x + 1) / 2 * r.width, y = (1 - v.y) / 2 * r.height;
        if (Math.abs(x - pointer.x) > reach || Math.abs(y - pointer.y) > reach) continue;
        // Seen from the camera, or not offered (a corner behind a wall); only the few near the pointer are asked.
        const sight = this.deps.sightTo?.(c.at);
        if (sight && !pointSeen(c.at, box, sight.distance, sight.hits)) continue;
        out.push(c);
      }
    }
    return out;
  }

  /**
   * Measurement Points (2026-12-12: "snap to an existing measurement's endpoints"): the points of the measurements drawn
   * (an area's four corners), and the points of the one under way, within the snap radius of `pointer` on screen; never
   * the point a handle is dragging.
   */
  private measurePointsNear(pointer: Vector2): SnapCandidate[] {
    const cam = this.deps.camera();
    const r = this.deps.input.getBoundingClientRect();
    const reach = this.settingsNow.radiusPx;
    const v = new Vector3();
    const out: SnapCandidate[] = [];
    const offer = (p: Vector3): void => {
      v.copy(p).project(cam);
      if (v.z < -1 || v.z > 1) return;
      const x = (v.x + 1) / 2 * r.width, y = (1 - v.y) / 2 * r.height;
      if (Math.abs(x - pointer.x) > reach || Math.abs(y - pointer.y) > reach) return;
      out.push({ at: p.clone(), kind: 'measure' });
    };
    for (const d of this.kept) {
      if (!this.visible(d)) continue;
      this.outlineOf(d).forEach((p, k) => { if (!(this.drag?.d === d && (this.drag.k === k || d.mode === 'area' || d.mode === 'height'))) offer(p); });
    }
    for (const p of this.pts) offer(p);
    return out;
  }

  /** The plane a click at `e` starts an area in: the one the surface under it faces; a floor's where it strikes none. */
  private planeAt(e: PointerEvent | MouseEvent): PlaneAxis {
    const hit = this.deps.pickSurface(this.ndc(e));
    if (!hit?.face) return 'y';
    return surfaceAxis(hit.face.normal.clone().transformDirection(hit.object.matrixWorld));
  }

  /** The world corners of the face a hit struck, where its mesh has them. */
  private cornersOf(hit: Intersection): Vector3[] | null {
    const mesh = hit.object as Partial<Mesh>;
    const pos = mesh.geometry?.getAttribute?.('position');
    if (!hit.face || !pos) return null;
    return [hit.face.a, hit.face.b, hit.face.c].map((i) => new Vector3().fromBufferAttribute(pos, i).applyMatrix4(hit.object.matrixWorld));
  }

  /** Height's points from one: the point, then the ground's straight below it where there is ground. */
  private heightPoints(p: Vector3): Vector3[] {
    const g = this.deps.groundBelow?.(p) ?? null;
    return g ? [p.clone(), g] : [p.clone()];
  }

  private onDown(e: PointerEvent): void {
    this.shiftHeld = e.shiftKey;
    // A press on the selected path's line, none under way: the first of a double-click that adds a point there
    // (`addPointClick`), so no new measurement starts on it and the page's click is not made.
    if (e.button === 0 && this.mine(e) && !e.altKey && this.addPointAt(this.pixels(e))) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.swallow = true;
      return;
    }
    // The tool off: a click on a saved measurement's line selects it (2026-12-11: "pick/select measurements from the
    // viewport"), the page's own click not made; anywhere else, the page's.
    if (!this.on) {
      if (!this.mine(e) || e.button !== 0 || e.shiftKey || e.altKey) return;
      const px = this.pixels(e);
      const i = this.pickAt(px.x, px.y);
      if (i === null) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.swallow = true;
      if (e.ctrlKey || e.metaKey) this.toggleSelected(i); else this.select(i);   // Ctrl (Cmd): in or out of the selection
      this.deps.onSelect?.(i);
      return;
    }
    if (!this.mine(e) || e.button !== 0) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (this.deps.held()) return;
    const mode = this.mode();
    // A path's double-click ends it (its first click has already placed the point).
    if (mode === 'path' && e.detail >= 2) { this.finish(); return; }
    const p = this.pointAt(e)?.at ?? null;
    if (!p) return;
    if (mode === 'height') {
      this.cancel();
      this.keep(this.draw('height', this.heightPoints(p)));
      return;
    }
    if (mode === 'area' && !this.pts.length) this.areaPlane = this.planeAt(e);
    const last = this.pts[this.pts.length - 1];
    if (last && last.distanceTo(p) === 0) return;
    this.pts.push(p.clone());
    if (this.pts.length >= POINTS_OF[mode]) {
      const pts = this.pts;
      this.cancel();
      this.keep(this.draw(mode, pts, this.areaPlane));
      return;
    }
    const shown = [...this.pts, p.clone()];
    if (this.live) this.reshape(this.live, shown); else this.live = this.draw(mode, shown, this.areaPlane);
  }

  private onMove(e: PointerEvent): void {
    if (!this.on || !this.mine(e)) return;
    this.lastPointer = e;
    this.hover = e.buttons & ~1 ? null : this.pointAt(e);   // the camera's drag (right or middle): no hover
    this.placeMarker();
    if (this.mode() === 'height' && !this.pts.length) {
      // Height shown under the pointer before the click.
      if (!this.hover) { this.dropHeightPreview(); return; }
      const pts = this.heightPoints(this.hover.at);
      if (this.live) this.reshape(this.live, pts); else this.live = this.draw('height', pts);
      return;
    }
    if (this.pts.length && this.live && this.hover) this.reshape(this.live, [...this.pts, this.hover.at]);
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === 'Alt') { this.altDown = true; this.placeAddDot(); }
    if (e.key === 'Shift' && (this.on || this.drag)) this.setShift(true);
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (!e.repeat && this.deps.isToggleKey?.(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.toggle();
      return;
    }
    const stop = (): void => { e.preventDefault(); e.stopImmediatePropagation(); };
    // Ctrl (Cmd) + C, V, D (2026-12-12: "duplicate and copy"): the selected measurements copied, pasted, duplicated.
    // Ctrl+C with none selected is the page's own copy: the measurements copied before let go, so its paste is the page's.
    const ctrl = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey;
    if (ctrl && !this.pts.length && !this.drag && !e.repeat) {
      if (e.code === 'KeyC') {
        if (!this.picks.size) { this.clip = null; return; }
        stop();
        this.clip = this.selectedAll().map((i) => this.recordOf(this.kept[i]!));
        this.pasted = 0;
        this.deps.say?.(`Copied ${this.clip.length === 1 ? this.clip[0]!.name : `${this.clip.length} measurements`}`);
        return;
      }
      const copies = e.code === 'KeyV' ? this.clip : e.code === 'KeyD' && this.picks.size ? this.selectedAll().map((i) => this.recordOf(this.kept[i]!)) : null;
      if (copies && !this.deps.held()) {
        stop();
        const made = this.addCopies(copies, e.code === 'KeyV' ? ++this.pasted : 1);
        this.setSelection(made);
        const word = e.code === 'KeyV' ? 'Paste' : 'Duplicate';
        this.deps.onSelect?.(made[made.length - 1] ?? null);
        this.deps.onEdit?.(made.length === 1 ? `${word} measurement` : `${word} ${made.length} measurements`);
        return;
      }
    }
    // The selected measurements (the tool on or off): Delete or Backspace deletes them, Esc lets them go; X, Y, Z lock a drag.
    if (this.picks.size && !this.pts.length) {
      if ((e.key === 'Delete' || e.key === 'Backspace') && !this.deps.held()) {
        stop();
        const n = this.removeMany(this.selectedAll());
        if (n) { this.deps.onSelect?.(null); this.deps.onEdit?.(n === 1 ? 'Delete measurement' : `Delete ${n} measurements`); }
        return;
      }
      if (e.key === 'Escape' && !this.drag) { stop(); this.select(null); this.deps.onSelect?.(null); return; }
    }
    if (this.drag && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const axis = axisLockForKey(e.code);
      if (axis) { stop(); this.setLock(axis); return; }
    }
    if (!this.on) return;
    if (e.key === 'Escape') {
      stop();
      if (this.pts.length) this.cancel(); else this.setOn(false);
    } else if (e.key === 'Enter' && this.mode() === 'path' && this.pts.length) {
      stop();
      this.finish();
    } else if (e.key === 'Backspace') {
      // The last point taken back, in every mode (its first: the measurement under way let go). With none under way the
      // selected measurement's (above); a saved one is never taken by a key unselected.
      if (!this.pts.length) return;
      stop();
      this.pts.pop();
      if (!this.pts.length) { this.cancel(); return; }
      if (!this.rehover() && this.live) this.reshape(this.live, [...this.pts]);
    } else if (e.key === 'Delete') {
      // The measurement under way let go; a saved one only selected (above), or by the panel's Clear All.
      if (!this.pts.length) return;
      stop();
      this.cancel();
    } else if (!e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      // X, Y, Z held: that axis's lock until it is let go (`onKeyUp`). Heard before the first point too, so a key held
      // as the measurement starts locks it; kept from the page's own keys only while measuring.
      const axis = axisLockForKey(e.code);
      if (!axis) return;
      if (this.pts.length) stop();
      this.setLock(axis);
    }
  }

  /** The held axis key let go: the lock with it (another axis key since pressed keeps its own). */
  private onKeyUp(e: KeyboardEvent): void {
    if (e.key === 'Alt') {
      // Its preview shown, Alt's own let-go is the tool's (a browser's menu bar not opened by it).
      if (!this.addDot.hidden) e.preventDefault();
      this.altDown = false;
      this.placeAddDot();
    }
    if (e.key === 'Shift') this.setShift(false);
    if (!this.on && !this.drag) return;
    const axis = axisLockForKey(e.code);
    if (axis && axis === this.lockNow) this.setLock('free');
  }

  /** A path ended: kept with two points or more, else let go. */
  private finish(): void {
    const pts = this.pts;
    this.cancel();
    if (pts.length >= 2) this.keep(this.draw('path', pts));
  }

  /** A measurement made: saved, named with the next number (`MEASURE_NAME`), one edit. */
  private keep(d: Drawn): void {
    d.name = `${MEASURE_NAME} ${this.nextNumber++}`;
    this.kept.push(d);
    this.relabel(d);
    this.deps.onEdit?.('Measure');
  }

  /** The snap mark where the pointer's click would land, shaped by what it snapped to. */
  private placeMarker(boxes = this.boxes()): void {
    const h = this.hover;
    // Not over Play, and not for a point behind the camera (its projection lands mirrored on the screen).
    const z = h ? h.at.clone().project(this.deps.camera()).z : 0;
    this.marker.hidden = !h || this.hidden || z > 1 || z < -1;
    if (!h || this.marker.hidden) return;
    const s = this.toScreen(h.at, boxes.input);
    this.marker.style.left = `${s.x}px`;
    this.marker.style.top = `${s.y}px`;
    const cls = `fx-measure-snap is-${h.kind}`;
    if (this.marker.className !== cls) { this.marker.className = cls; this.marker.title = SNAP_LABELS[h.kind]; }
  }

  /** The measurement under way let go. */
  private cancel(): void {
    this.pts = [];
    if (this.live) { this.drop(this.live); this.live = null; }
  }

  private dropHeightPreview(): void {
    if (this.mode() === 'height' && !this.pts.length && this.live) { this.drop(this.live); this.live = null; }
  }

  private draw(mode: MeasureMode, pts: readonly Vector3[], plane: PlaneAxis = 'y', name = '', shown = true): Drawn {
    const line = new LineSegments(new BufferGeometry(), this.material);
    const ends = new Points(new BufferGeometry(), this.endMaterial);
    for (const o of [line, ends]) { o.renderOrder = 20; o.frustumCulled = false; this.group.add(o); }
    const d: Drawn = { mode, pts: [], line, ends, tags: [], words: '', plane, name, shown };
    this.reshape(d, pts);
    return d;
  }

  /**
   * Its points set: a leg between each two in turn (Height: the point to the ground), a dot at each. An area: its second
   * corner brought into its plane, and drawn as its rectangle's four sides and corners.
   */
  private reshape(d: Drawn, pts: readonly Vector3[]): void {
    d.pts = pts.map((p) => p.clone());
    if (d.mode === 'area' && d.pts.length >= 2) d.pts[1] = intoPlane(d.pts[1]!, d.pts[0]!, d.plane);
    const outline = d.mode === 'area' && d.pts.length >= 2
      ? rectangleOf(d.pts[0]!.toArray(), d.pts[1]!.toArray(), d.plane, 1, false).corners.map((c) => new Vector3(c[0], c[1], c[2]))
      : d.pts;
    const ring = d.mode === 'area' && outline.length === 4 ? [...outline, outline[0]!] : outline;
    const legs = new Float32Array(Math.max(0, ring.length - 1) * 6);
    for (let i = 1; i < ring.length; i++) { ring[i - 1]!.toArray(legs, (i - 1) * 6); ring[i]!.toArray(legs, (i - 1) * 6 + 3); }
    const dots = new Float32Array(outline.length * 3);
    outline.forEach((p, i) => p.toArray(dots, i * 3));
    // A new buffer each time: a path's length changes (the drawing's few points, never a hot path).
    for (const [o, data] of [[d.line, legs], [d.ends, dots]] as const) {
      o.geometry.dispose();
      o.geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(data, 3));
      o.geometry.computeBoundingSphere();
    }
    this.relabel(d);
  }

  /**
   * The measurement under way's line in its lock's colour, a dragged point's measurement in the drag's; the selected one
   * apart; the rest the tool's own. A hidden one not drawn.
   */
  private colour(d: Drawn): void {
    d.line.visible = d.ends.visible = this.visible(d);
    const lock = (d === this.live && this.pts.length) || this.drag?.d === d ? this.lock() : 'free';
    const c = LOCK_COLOURS[lock];
    let m = this.picks.has(d) ? this.pickedMaterial : this.material;
    if (c !== undefined) {
      m = this.lockMaterials.get(c) ?? new LineBasicMaterial({ color: c, depthTest: false, transparent: true });
      this.lockMaterials.set(c, m);
    }
    if (d.line.material !== m) d.line.material = m;
  }

  /** Its labels' words and places, by its mode. */
  private relabel(d: Drawn): void {
    this.colour(d);
    const mpu = this.deps.metresPerUnit();
    const units = this.settingsNow.units;
    const len = (v: number): string => lengthWords(v, units, mpu);
    const arr = d.pts.map((p) => p.toArray());
    const tags: [string, Vector3, string?][] = [];
    const mid = (i: number): Vector3 => d.pts[i]!.clone().add(d.pts[i + 1]!).multiplyScalar(0.5);
    if (d.mode === 'line') {
      if (d.pts.length >= 2) {
        d.words = measureWords(measureOf(arr[0]!, arr[1]!, mpu, false), units, mpu);
        tags.push([d.words, mid(0)]);
      }
    } else if (d.mode === 'path') {
      const { total, legs } = pathOf(arr, mpu, false);
      legs.forEach((l, i) => tags.push([len(l), mid(i)]));
      d.words = `Path ${len(total)} (${legs.length} ${legs.length === 1 ? 'leg' : 'legs'}: ${legs.map(len).join(' + ')})`;
      if (legs.length > 1) tags.push([`Σ ${len(total)}`, d.pts[d.pts.length - 1]!, 'is-total']);
    } else if (d.mode === 'angle') {
      const deg = arr.length >= 3 ? angleOf(arr[0]!, arr[1]!, arr[2]!) : null;
      if (deg !== null) {
        d.words = `Angle ${deg.toFixed(1)}°`;
        tags.push([`${deg.toFixed(1)}°`, d.pts[1]!, 'is-total']);
      } else if (d.pts.length >= 2) {
        d.words = len(measureOf(arr[0]!, arr[1]!, mpu, false).distance);
        tags.push([d.words, mid(0)]);
      }
    } else if (d.mode === 'area') {
      if (d.pts.length >= 2) {
        const r = rectangleOf(arr[0]!, arr[1]!, d.plane, mpu, false);
        const c = r.corners.map((p) => new Vector3(p[0], p[1], p[2]));
        const half = (i: number, j: number): Vector3 => c[i]!.clone().add(c[j]!).multiplyScalar(0.5);
        d.words = `Area ${areaWords(r.area, units, mpu)} (${len(r.sides[0])} \u00d7 ${len(r.sides[1])}, perimeter ${len(r.perimeter)})`;
        tags.push([areaWords(r.area, units, mpu), half(0, 2), 'is-total'], [len(r.sides[0]), half(0, 1)], [len(r.sides[1]), half(1, 2)]);
      }
    } else {
      const h = heightAbove(arr[0]!, arr[1] ?? null, mpu, false);
      d.words = h === null ? 'No surface below' : `${len(h)} above the surface below`;
      tags.push([h === null ? 'No surface below' : `↑ ${len(h)}`, d.pts.length >= 2 ? mid(0) : d.pts[0]!]);
    }
    // The labels as many as the words: the spare ones let go, the missing ones made.
    while (d.tags.length > tags.length) d.tags.pop()!.el.remove();
    while (d.tags.length < tags.length) {
      const el = this.deps.doc.createElement('div');
      // A click on a saved one's label selects it (the tool on or off); the one under way's takes none.
      el.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || !this.kept.includes(d)) return;
        e.preventDefault();
        e.stopPropagation();
        const i = this.kept.indexOf(d);
        if (e.ctrlKey || e.metaKey) this.toggleSelected(i); else this.select(i);
        this.deps.onSelect?.(i);
      });
      this.layer.append(el);
      d.tags.push({ el, at: new Vector3() });
    }
    // The measurement under way names its lock on its first label; a saved one its name on its own number's (2026-12-11:
    // "we should be able to see the names in the viewport as well").
    const lock = (d === this.live && this.pts.length) || this.drag?.d === d ? this.lock() : 'free';
    const lockWord = lock === 'free' ? '' : `  [${AXIS_LOCKS.find(([a]) => a === lock)![1]} lock]`;
    const named = Math.max(0, tags.findIndex(([, , extra]) => extra === 'is-total'));
    tags.forEach(([words, at, extra], i) => {
      const t = d.tags[i]!;
      t.el.className = `fx-measure-label${extra ? ` ${extra}` : ''}${d.name ? ' is-saved' : ''}${this.picks.has(d) ? ' is-selected' : ''}`;
      const text = d.name && i === named ? `${d.name} \u00b7 ${words}` : words;
      t.el.textContent = i === 0 ? text + lockWord : text;
      if (d.name && i === named) t.el.title = `${d.name}: click to select it`;
      t.at.copy(at);
    });
    this.place(d);
  }

  /** Each label at its point on screen; hidden where the point is behind the camera. */
  private place(d: Drawn, boxes = this.boxes()): void {
    const single = d.pts.length < 2 && d.mode !== 'height';
    const cam = this.deps.camera();
    for (const t of d.tags) {
      const v = t.at.clone().project(cam);
      t.el.hidden = this.hidden || !this.visible(d) || single || v.z > 1 || v.z < -1;
      t.el.classList.toggle('is-selected', this.picks.has(d));
      if (t.el.hidden) continue;
      const s = this.toScreen(t.at, boxes.input);
      t.el.style.left = `${s.x}px`;
      t.el.style.top = `${s.y}px`;
    }
  }

  private drop(d: Drawn): void {
    this.picks.delete(d);
    for (const o of [d.line, d.ends]) { this.group.remove(o); o.geometry.dispose(); }
    for (const t of d.tags) t.el.remove();
  }
}
