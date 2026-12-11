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
 *   line, in `SNAP_ORDER`: a vertex, an edge's midpoint, a corner or face centre of the object's box, its pivot, the
 *   face's centre, then the nearest point of an edge; the workplane's grid where the pointer sees the workplane; else
 *   the surface itself. Shift places a point free. The kind about to be taken is marked under the pointer.
 * - Axis Lock: the next point kept on a line along X, Y (straight up or down) or Z through the last point. Every
 *   measurement starts unlocked (2026-12-08: "by default when using the measure tool it should default to non lock each time"); while
 *   measuring (2026-12-08: "what would be the best way to snap along a direction in say x/y/z quickly without having to open the panel?"),
 *   X, Y or Z locks to that axis (2026-12-08: "just remove the plane locks, just keep the x/y/z ones"), the same key again letting go;
 *   Tab steps through them. That lock is the measurement's alone, ended with it; the line takes the axis's colour and its label names the lock.
 * - Units, and Clear All / Copy (the last measurement's words to the clipboard).
 * - Mode (the second batch, 2026-12-08: "build the second batch of measure settings"): Line, the two points above; Path, a point a
 *   click, each leg's length and the whole at the last point, ended by a double-click or Enter (Backspace takes the
 *   last point back); Angle, three clicks, the angle at the middle one; Height, one click, straight down from it to the
 *   next surface below (the height above the ground), shown under the pointer before the click.
 *
 * Its clicks are heard on the viewport itself, ahead of what lies inside it (each mode's own tools listen on the input
 * layer), so the tool takes the left button in any mode; the camera's buttons stay the camera's.
 */
import { Box3, BufferAttribute, BufferGeometry, Group, LineBasicMaterial, LineSegments, Mesh, Points, PointsMaterial, Vector2, Vector3,
  type Camera, type Intersection, type Object3D } from 'three';

/** The three numbers, metres: straight, height (to minus from; up positive), flat (across the ground). */
export interface Measure { distance: number; height: number; flat: number }

/** The measure between `a` and `b` (game units, y up) at `metresPerUnit`, each to the centimetre. */
export function measureOf(a: readonly number[], b: readonly number[], metresPerUnit: number): Measure {
  const dx = (b[0]! - a[0]!) * metresPerUnit, dy = (b[1]! - a[1]!) * metresPerUnit, dz = (b[2]! - a[2]!) * metresPerUnit;
  const cm = (v: number): number => Math.round(v * 100) / 100;
  return { distance: cm(Math.hypot(dx, dy, dz)), height: cm(dy), flat: cm(Math.hypot(dx, dz)) };
}

export type MeasureUnits = 'm' | 'units' | 'both';
export const MEASURE_UNITS: readonly (readonly [MeasureUnits, string])[] = [['m', 'Metres'], ['units', 'Game units'], ['both', 'Both']];

/** A length's words, `v` in metres: "3.20 m", "32.0 u" at `metresPerUnit`, or both; `sign` puts + before a rise. */
export function lengthWords(v: number, units: MeasureUnits = 'm', metresPerUnit = 1, sign = false): string {
  const s = sign && v > 0 ? '+' : '';
  const metres = `${s}${v.toFixed(2)} m`;
  const u = `${s}${(v / (metresPerUnit || 1)).toFixed(1)} u`;
  return units === 'm' ? metres : units === 'units' ? u : `${metres} (${u})`;
}

/** A measure's words: "3.20 m  ↕ +1.10 m  ↔ 3.00 m"; in game units (`u`) at `metresPerUnit`, or both. */
export function measureWords(m: Measure, units: MeasureUnits = 'm', metresPerUnit = 1): string {
  const one = (v: number, sign = false): string => lengthWords(v, units, metresPerUnit, sign);
  return `${one(m.distance)}  ↕ ${one(m.height, true)}  ↔ ${one(m.flat)}`;
}

/** A path's legs and its whole length, metres, each to the centimetre (game units in, y up). */
export function pathOf(points: readonly (readonly number[])[], metresPerUnit: number): { total: number; legs: number[] } {
  const legs: number[] = [];
  for (let i = 1; i < points.length; i++) legs.push(measureOf(points[i - 1]!, points[i]!, metresPerUnit).distance);
  return { total: Math.round(legs.reduce((s, l) => s + l, 0) * 100) / 100, legs };
}

/** The angle at `b` between `a` and `c`, degrees to the tenth; null where a side has no length. */
export function angleOf(a: readonly number[], b: readonly number[], c: readonly number[]): number | null {
  const u = [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!], v = [c[0]! - b[0]!, c[1]! - b[1]!, c[2]! - b[2]!];
  const lu = Math.hypot(u[0]!, u[1]!, u[2]!), lv = Math.hypot(v[0]!, v[1]!, v[2]!);
  if (!lu || !lv) return null;
  const cos = Math.min(1, Math.max(-1, (u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!) / (lu * lv)));
  return Math.round(Math.acos(cos) * 1800 / Math.PI) / 10;
}

/** How far `p` stands above `ground` (the surface straight below it), metres to the centimetre; null with no ground. */
export function heightAbove(p: readonly number[], ground: readonly number[] | null, metresPerUnit: number): number | null {
  return ground ? Math.round((p[1]! - ground[1]!) * metresPerUnit * 100) / 100 : null;
}

/** What a measurement is: a line, a path of legs, an angle at a middle point, a height above the ground. */
export type MeasureMode = 'line' | 'path' | 'angle' | 'height';
export const MEASURE_MODES: readonly (readonly [MeasureMode, string])[] = [['line', 'Line'], ['path', 'Path'], ['angle', 'Angle'], ['height', 'Height']];
/** The points a measurement takes before it is kept (a path: until it is ended). */
const POINTS_OF: Readonly<Record<MeasureMode, number>> = { line: 2, path: Infinity, angle: 3, height: 1 };
/**
 * Height's ray starts this far (game units) under the clicked point, so it passes the surface the point lies on and
 * finds the next one below (a browser adaptation, FG.R2: the editor's own measure, no original).
 */
export const MEASURE_GROUND_GAP = 0.5;

/** What a point snapped to. */
export type SnapKind = 'vertex' | 'midpoint' | 'bounds' | 'pivot' | 'faceCentre' | 'edge' | 'grid' | 'surface';
/** The kinds a point may snap to, nearest-first by kind: a point before a line, the object's before the face's. */
export const SNAP_ORDER: readonly SnapKind[] = ['vertex', 'midpoint', 'bounds', 'pivot', 'faceCentre', 'edge', 'grid', 'surface'];
export const SNAP_LABELS: Readonly<Record<SnapKind, string>> = {
  vertex: 'Vertex', midpoint: 'Edge Midpoint', bounds: 'Object Bounds', pivot: 'Object Pivot', faceCentre: 'Face Centre',
  edge: 'Edge', grid: 'Workplane Grid', surface: 'Surface',
};

/** None, or an axis (Y the vertical). */
export type AxisLock = 'free' | 'x' | 'y' | 'z';
export const AXIS_LOCKS: readonly (readonly [AxisLock, string])[] = [
  ['free', 'None'], ['x', 'X axis'], ['y', 'Y axis (vertical)'], ['z', 'Z axis'],
];

/**
 * The lock a key asks for while measuring: X, Y or Z its axis; the lock already on asked again, none. Null for any
 * other key (Shift, Ctrl, Alt or Meta held: none).
 */
export function axisLockForKey(code: string, now: AxisLock): AxisLock | null {
  const axis: AxisLock | null = code === 'KeyX' ? 'x' : code === 'KeyY' ? 'y' : code === 'KeyZ' ? 'z' : null;
  if (!axis) return null;
  return axis === now ? 'free' : axis;
}

/** The Measure tool's keys, in words: its button's, its dropdown's and its rows' tooltips (2026-12-08: "it was hard to discover the tab"). */
export const MEASURE_KEYS_HELP = [
  'Click: a point (Shift held: no snapping)',
  'While measuring: X / Y / Z lock to that axis, the same key again lets go; Tab steps through the locks',
  'Path: double-click or Enter ends it, Backspace takes the last point back',
  'Esc: drop the measurement under way, then leave the tool; Delete: clear them all',
].join('\n');

export interface MeasureSettings {
  snap: Record<SnapKind, boolean>;
  /** How near on screen a point (or a line) must be to catch the pointer, pixels. */
  radiusPx: number;
  units: MeasureUnits;
  mode: MeasureMode;
}
export const MEASURE_RADIUS_MIN = 4;
export const MEASURE_RADIUS_MAX = 40;
export const DEFAULT_MEASURE_SETTINGS: MeasureSettings = {
  snap: { vertex: true, midpoint: true, bounds: true, pivot: false, faceCentre: false, edge: true, grid: true, surface: true },
  radiusPx: 12, units: 'm', mode: 'line',
};

/** Settings read back from storage: each field kept where it is the right kind, else the default's. */
export function measureSettingsOf(raw: unknown): MeasureSettings {
  const d = DEFAULT_MEASURE_SETTINGS;
  const v = raw && typeof raw === 'object' ? raw as Partial<MeasureSettings> : {};
  const snap = { ...d.snap };
  for (const k of SNAP_ORDER) if (typeof v.snap?.[k] === 'boolean') snap[k] = v.snap[k];
  const radius = typeof v.radiusPx === 'number' && Number.isFinite(v.radiusPx) ? Math.min(MEASURE_RADIUS_MAX, Math.max(MEASURE_RADIUS_MIN, Math.round(v.radiusPx))) : d.radiusPx;
  return {
    snap, radiusPx: radius,
    units: MEASURE_UNITS.some(([u]) => u === v.units) ? v.units as MeasureUnits : d.units,
    mode: MEASURE_MODES.some(([m]) => m === v.mode) ? v.mode as MeasureMode : d.mode,
  };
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
 * of the hit, the first kind of `SNAP_ORDER` with one (the nearest of it); else the hit itself where Surface is on;
 * else null. `toScreen` takes a world point to pixels.
 */
export function chooseSnap(hit: Vector3, candidates: readonly SnapCandidate[], corners: readonly Vector3[], on: Readonly<Record<SnapKind, boolean>>,
  radiusPx: number, toScreen: (p: Vector3) => Vector2): SnapCandidate | null {
  const h = toScreen(hit);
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

/** The measurements kept drawn at once; the oldest goes first. */
export const MEASURE_KEPT = 6;
const MEASURE_COLOUR = 0xf2c94c;
/** A locked line's colour: its axis's, as the workplane grid draws X, Y and Z (`./mapGrid` `AXIS_COLOURS`). */
const LOCK_COLOURS: Readonly<Partial<Record<AxisLock, number>>> = {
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
  /** The box and pivot of the object a hit struck (a placement, a geometry object), where it is one. */
  objectAt?: (hit: Intersection, ndc: Vector2) => { box: Box3; pivot: Vector3 } | null;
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
}

/** A label of a measurement, and the world point it sits at. */
interface Tag { el: HTMLElement; at: Vector3 }
/** A measurement drawn: its mode, its points (Height: the point, then the ground's), its lines, ends and labels. */
interface Drawn { mode: MeasureMode; pts: Vector3[]; line: LineSegments; ends: Points; tags: Tag[]; words: string }

/** What each mode asks for, said as the tool turns on or changes mode. */
const MODE_HINTS: Readonly<Record<MeasureMode, string>> = {
  line: 'click a point, then another',
  path: 'click point after point; double-click or Enter ends the path, Backspace takes the last point back',
  angle: 'click a point, the corner, then a third point',
  height: 'click a point: straight down to the surface below it',
};

export class MeasureTool {
  private on = false;
  private settingsNow: MeasureSettings;
  private readonly group = new Group();
  private readonly kept: Drawn[] = [];
  /** The points of the measurement under way, and its drawing following the pointer (Height: the pointer's own). */
  private pts: Vector3[] = [];
  private live: Drawn | null = null;
  /** The measurement under way's lock (its keys, Tab): none at its start, let go with it. */
  private lockNow: AxisLock = 'free';
  /** A locked line's material, by its colour. */
  private readonly lockMaterials = new Map<number, LineBasicMaterial>();
  /** Where a click would land, and what it snapped to: marked under the pointer (`marker`). */
  private hover: SnapCandidate | null = null;
  private readonly marker: HTMLElement;
  private readonly material = new LineBasicMaterial({ color: MEASURE_COLOUR, depthTest: false, transparent: true });
  private readonly endMaterial = new PointsMaterial({ color: MEASURE_COLOUR, size: 7, sizeAttenuation: false, depthTest: false, transparent: true });

  constructor(private readonly deps: MeasureToolDeps) {
    this.settingsNow = measureSettingsOf(deps.settings);
    this.group.name = 'forge-measure';
    this.group.renderOrder = 20;
    this.marker = deps.doc.createElement('div');
    this.marker.className = 'fx-measure-snap';
    this.marker.hidden = true;
    deps.viewport.append(this.marker);
    const v = deps.viewport;
    v.addEventListener('pointerdown', (e) => this.onDown(e), true);
    v.addEventListener('pointermove', (e) => this.onMove(e), true);
    v.addEventListener('pointerup', (e) => { if (this.on && this.mine(e) && e.button === 0) { e.stopImmediatePropagation(); } }, true);
    v.addEventListener('click', (e) => { if (this.on && this.mine(e)) e.stopImmediatePropagation(); }, true);
    v.addEventListener('dblclick', (e) => { if (this.on && this.mine(e)) e.stopImmediatePropagation(); }, true);
    v.addEventListener('pointerleave', () => { this.hover = null; this.marker.hidden = true; this.dropHeightPreview(); });
    // On the window, ahead of the document's listeners (Geometry mode's Esc is its own there).
    (deps.doc.defaultView ?? globalThis).addEventListener('keydown', (e) => this.onKey(e as KeyboardEvent), true);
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
    else { this.cancel(); this.clear(); this.hover = null; this.marker.hidden = true; }
    this.deps.viewport.classList.toggle('is-measuring', on);
    this.deps.onToggle?.(on);
    if (on) this.deps.say?.(`Measure: ${MODE_HINTS[this.settingsNow.mode]} (Shift: no snapping; X / Y / Z: axis lock; Delete clears; Esc leaves the tool)`);
  }

  toggle(): void { this.setOn(!this.on); }

  /** Every measurement let go. */
  clear(): void {
    for (const d of this.kept.splice(0)) this.drop(d);
  }

  /** The last measurement's words (null with none), for Copy. */
  lastWords(): string | null {
    return this.kept[this.kept.length - 1]?.words ?? null;
  }

  /** The labels and the snap mark kept beside what they name: called each frame the viewport draws. */
  frame(): void {
    if (!this.on) return;
    for (const d of this.kept) this.place(d);
    if (this.live) this.place(this.live);
    this.placeMarker();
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

  private toScreen = (p: Vector3): Vector2 => {
    const r = this.deps.input.getBoundingClientRect();
    const v = p.clone().project(this.deps.camera());
    return new Vector2((v.x + 1) / 2 * r.width, (1 - v.y) / 2 * r.height);
  };

  /** Where a click at `e` lands and what it snapped to (held to the axis lock from the last point), or null on nothing. */
  private pointAt(e: PointerEvent | MouseEvent): SnapCandidate | null {
    const got = this.snapAt(e);
    const last = this.pts[this.pts.length - 1];
    const lock = this.lock();
    if (!got || !last || lock === 'free') return got;
    return { at: lockToAxis(last, got.at, lock), kind: got.kind };
  }

  /** The lock in force: the measurement under way's. */
  private lock(): AxisLock { return this.lockNow; }

  /** A lock set for the measurement under way: said, its line coloured and labelled, the pointer's point held to it. */
  private setLock(lock: AxisLock): void {
    this.lockNow = lock;
    this.deps.say?.(`Axis lock: ${AXIS_LOCKS.find(([a]) => a === lock)![1]}`);
    if (!this.live) return;
    if (this.hover && this.pts.length) {
      const last = this.pts[this.pts.length - 1]!;
      this.hover = { ...this.hover, at: lock === 'free' ? this.hover.at : lockToAxis(last, this.hover.at, lock) };
      this.reshape(this.live, [...this.pts, this.hover.at]);
    } else {
      this.relabel(this.live);
    }
  }

  private snapAt(e: PointerEvent | MouseEvent): SnapCandidate | null {
    const ndc = this.ndc(e);
    const s = this.settingsNow.snap;
    // The workplane, where the pointer sees it (2026-12-08: "what if I want to snap to the workplane grid?"): on its grid while Workplane Grid is on.
    const onPlane = this.deps.workplanePoint?.(ndc, s.grid && !e.shiftKey) ?? null;
    if (onPlane) return { at: onPlane, kind: s.grid && !e.shiftKey ? 'grid' : 'surface' };
    const hit = this.deps.pickSurface(ndc);
    if (!hit) return null;
    if (e.shiftKey) return { at: hit.point.clone(), kind: 'surface' };
    const corners = this.cornersOf(hit) ?? [];
    const candidates = faceCandidates(corners);
    const obj = s.bounds || s.pivot ? this.deps.objectAt?.(hit, ndc) ?? null : null;
    if (obj) {
      candidates.push(...boxCandidates(obj.box));
      candidates.push({ at: obj.pivot.clone(), kind: 'pivot' });
    }
    // Nothing caught with Surface off: still the surface, so a click is never lost (the marker says it is a plain surface).
    return chooseSnap(hit.point, candidates, corners, s, this.settingsNow.radiusPx, this.toScreen) ?? { at: hit.point.clone(), kind: 'surface' };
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
    if (!this.on || !this.mine(e) || e.button !== 0) return;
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
    const last = this.pts[this.pts.length - 1];
    if (last && last.distanceTo(p) === 0) return;
    this.pts.push(p.clone());
    if (this.pts.length >= POINTS_OF[mode]) {
      const pts = this.pts;
      this.cancel();
      this.keep(this.draw(mode, pts));
      return;
    }
    const shown = [...this.pts, p.clone()];
    if (this.live) this.reshape(this.live, shown); else this.live = this.draw(mode, shown);
  }

  private onMove(e: PointerEvent): void {
    if (!this.on || !this.mine(e)) return;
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
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (!e.repeat && this.deps.isToggleKey?.(e)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.toggle();
      return;
    }
    if (!this.on) return;
    const stop = (): void => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (e.key === 'Escape') {
      stop();
      if (this.pts.length) this.cancel(); else this.setOn(false);
    } else if (e.key === 'Enter' && this.mode() === 'path' && this.pts.length) {
      stop();
      this.finish();
    } else if (e.key === 'Backspace' && this.mode() === 'path' && this.pts.length) {
      // A path's last point taken back; its first, the path.
      stop();
      this.pts.pop();
      if (!this.pts.length) { this.cancel(); return; }
      if (this.live) this.reshape(this.live, this.hover ? [...this.pts, this.hover.at] : [...this.pts]);
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      stop();
      this.cancel();
      this.clear();
    } else if (e.key === 'Tab' && this.pts.length) {
      // The axis lock stepped on (Shift+Tab back) while measuring: this measurement's.
      stop();
      const i = AXIS_LOCKS.findIndex(([a]) => a === this.lock());
      this.setLock(AXIS_LOCKS[(i + (e.shiftKey ? AXIS_LOCKS.length - 1 : 1)) % AXIS_LOCKS.length]![0]);
    } else if (this.pts.length && !e.repeat && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      // X, Y, Z while measuring.
      const next = axisLockForKey(e.code, this.lock());
      if (next) { stop(); this.setLock(next); }
    }
  }

  /** A path ended: kept with two points or more, else let go. */
  private finish(): void {
    const pts = this.pts;
    this.cancel();
    if (pts.length >= 2) this.keep(this.draw('path', pts));
  }

  private keep(d: Drawn): void {
    this.kept.push(d);
    while (this.kept.length > MEASURE_KEPT) this.drop(this.kept.shift()!);
  }

  /** The snap mark where the pointer's click would land, shaped by what it snapped to. */
  private placeMarker(): void {
    const h = this.hover;
    this.marker.hidden = !h;
    if (!h) return;
    const s = this.toScreen(h.at);
    const inputBox = this.deps.input.getBoundingClientRect(), viewBox = this.deps.viewport.getBoundingClientRect();
    this.marker.style.left = `${s.x + inputBox.left - viewBox.left}px`;
    this.marker.style.top = `${s.y + inputBox.top - viewBox.top}px`;
    const cls = `fx-measure-snap is-${h.kind}`;
    if (this.marker.className !== cls) { this.marker.className = cls; this.marker.title = SNAP_LABELS[h.kind]; }
  }

  /** The measurement under way let go. */
  private cancel(): void {
    this.pts = [];
    this.lockNow = 'free';
    if (this.live) { this.drop(this.live); this.live = null; }
  }

  private dropHeightPreview(): void {
    if (this.mode() === 'height' && !this.pts.length && this.live) { this.drop(this.live); this.live = null; }
  }

  private draw(mode: MeasureMode, pts: readonly Vector3[]): Drawn {
    const line = new LineSegments(new BufferGeometry(), this.material);
    const ends = new Points(new BufferGeometry(), this.endMaterial);
    for (const o of [line, ends]) { o.renderOrder = 20; o.frustumCulled = false; this.group.add(o); }
    const d: Drawn = { mode, pts: [], line, ends, tags: [], words: '' };
    this.reshape(d, pts);
    return d;
  }

  /** Its points set: a leg between each two in turn (Height: the point to the ground), a dot at each. */
  private reshape(d: Drawn, pts: readonly Vector3[]): void {
    d.pts = pts.map((p) => p.clone());
    const legs = new Float32Array(Math.max(0, d.pts.length - 1) * 6);
    for (let i = 1; i < d.pts.length; i++) { d.pts[i - 1]!.toArray(legs, (i - 1) * 6); d.pts[i]!.toArray(legs, (i - 1) * 6 + 3); }
    const dots = new Float32Array(d.pts.length * 3);
    d.pts.forEach((p, i) => p.toArray(dots, i * 3));
    // A new buffer each time: a path's length changes (the drawing's few points, never a hot path).
    for (const [o, data] of [[d.line, legs], [d.ends, dots]] as const) {
      o.geometry.dispose();
      o.geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(data, 3));
      o.geometry.computeBoundingSphere();
    }
    this.relabel(d);
  }

  /** The measurement under way's line in its lock's colour (a kept one, and an unlocked one, the tool's own). */
  private colour(d: Drawn): void {
    const lock = d === this.live && this.pts.length ? this.lock() : 'free';
    const c = LOCK_COLOURS[lock];
    let m = this.material;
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
        d.words = measureWords(measureOf(arr[0]!, arr[1]!, mpu), units, mpu);
        tags.push([d.words, mid(0)]);
      }
    } else if (d.mode === 'path') {
      const { total, legs } = pathOf(arr, mpu);
      legs.forEach((l, i) => tags.push([len(l), mid(i)]));
      d.words = `Path ${len(total)} (${legs.length} ${legs.length === 1 ? 'leg' : 'legs'}: ${legs.map(len).join(' + ')})`;
      if (legs.length > 1) tags.push([`Σ ${len(total)}`, d.pts[d.pts.length - 1]!, 'is-total']);
    } else if (d.mode === 'angle') {
      const deg = arr.length >= 3 ? angleOf(arr[0]!, arr[1]!, arr[2]!) : null;
      if (deg !== null) {
        d.words = `Angle ${deg.toFixed(1)}°`;
        tags.push([`${deg.toFixed(1)}°`, d.pts[1]!, 'is-total']);
      } else if (d.pts.length >= 2) {
        d.words = len(measureOf(arr[0]!, arr[1]!, mpu).distance);
        tags.push([d.words, mid(0)]);
      }
    } else {
      const h = heightAbove(arr[0]!, arr[1] ?? null, mpu);
      d.words = h === null ? 'No surface below' : `${len(h)} above the surface below`;
      tags.push([h === null ? 'No surface below' : `↑ ${len(h)}`, d.pts.length >= 2 ? mid(0) : d.pts[0]!]);
    }
    // The labels as many as the words: the spare ones let go, the missing ones made.
    while (d.tags.length > tags.length) d.tags.pop()!.el.remove();
    while (d.tags.length < tags.length) {
      const el = this.deps.doc.createElement('div');
      this.deps.viewport.append(el);
      d.tags.push({ el, at: new Vector3() });
    }
    // The measurement under way names its lock on its first label.
    const lock = d === this.live && this.pts.length ? this.lock() : 'free';
    const lockWord = lock === 'free' ? '' : `  [${AXIS_LOCKS.find(([a]) => a === lock)![1]} lock]`;
    tags.forEach(([words, at, extra], i) => {
      const t = d.tags[i]!;
      t.el.className = `fx-measure-label${extra ? ` ${extra}` : ''}`;
      t.el.textContent = i === 0 ? words + lockWord : words;
      t.at.copy(at);
    });
    this.place(d);
  }

  /** Each label at its point on screen; hidden where the point is behind the camera. */
  private place(d: Drawn): void {
    const inputBox = this.deps.input.getBoundingClientRect(), viewBox = this.deps.viewport.getBoundingClientRect();
    const single = d.pts.length < 2 && d.mode !== 'height';
    for (const t of d.tags) {
      const v = t.at.clone().project(this.deps.camera());
      t.el.hidden = single || v.z > 1 || v.z < -1;
      if (t.el.hidden) continue;
      const s = this.toScreen(t.at);
      t.el.style.left = `${s.x + inputBox.left - viewBox.left}px`;
      t.el.style.top = `${s.y + inputBox.top - viewBox.top}px`;
    }
  }

  private drop(d: Drawn): void {
    for (const o of [d.line, d.ends]) { this.group.remove(o); o.geometry.dispose(); }
    for (const t of d.tags) t.el.remove();
  }
}
