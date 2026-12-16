import { Box3, Group, Quaternion, Vector2, Vector3, type Object3D, type Scene } from 'three';
import { brushRing, brushRingPairs, brushSliderRow, linearScale, logScale, PaintTip, squareScale, type SliderScale } from './brushLook';
import { brushCursor } from './paintCursor';

/**
 * The scatter brush (the Forge's owner (OT.R112), 2026-12-01, then "call it the scatter brush/tool"; "add a paint clutter brush, it is a new tool in object mode. It allows us to
 * scatter props/clutter, Similar to vertex painting where there is a circle, we can define the radius, spacing, density,
 * etc. Toggle random yaw, random scale, align to surface, etc."; a browser adaptation, FG.R2 -- the game has no editor,
 * and what it places is ordinary placed props, `Layout.pieces`, as a drop from the asset browser makes them).
 *
 * A circle under the pointer (a ring, the ground inside it filled faintly), `radius` across, on the surface. A press and a drag dab as it goes -- a dab every
 * `spacing` (at least half the radius) along the stroke -- each dab scattering up to `density` props in the ring, none
 * nearer than `spacing` to another of the brush's props (those placed before included), each stood on the surface
 * straight under it: turned at random about the vertical (Random yaw), sized at random between `scaleMin` and
 * `scaleMax` (Random scale), its up the surface's normal (Align to surface), none on a surface steeper than `maxSlope`.
 * Shift held, the brush erases: the brush's props in the ring taken out. The props are the list chosen (a prop tile's
 * click while the brush is on adds it, or takes it out), one at random for each. A whole stroke is one edit.
 */
export interface ScatterSettings {
  /** The ring's radius, world units. */
  radius: number;
  /** The most props a dab scatters. */
  density: number;
  /** The least distance between two of the brush's props, world units (0: none). */
  spacing: number;
  randomYaw: boolean;
  randomScale: boolean;
  scaleMin: number;
  scaleMax: number;
  alignToSurface: boolean;
  /**
   * No prop overlapping another of the scatter's (the Forge's owner (OT.R112), 2026-12-04: "add a setting in scatter, to prevent collisions with other objects in the scatter. right now we can place objects and they can collide/overlap with other placed objects in the same scatter"): each one's footprint -- its model's ground extent at its turn and
   * scale, a circle -- kept clear of every placed prop of the brush's props; one that would overlap is not placed.
   */
  noOverlap: boolean;
  /** The steepest surface a prop stands on, degrees from level. */
  maxSlope: number;
  /**
   * What each is placed as (the Forge's owner (OT.R112), 2026-12-01: "a toggle in the window to place as prop or clutter. by default it
   * should be clutter"): the game's clutter (`Piece.clutter`: an instance of its model, no node, colliding as its model
   * does -- the disc's own trees and ground cover), or a prop (a node of its own).
   */
  placeAs: 'clutter' | 'prop';
}

/** Its settings with nothing kept: a browser adaptation's own values, a few props across a few metres. */
export const SCATTER_DEFAULTS: ScatterSettings = {
  radius: 40, density: 6, spacing: 12, randomYaw: true, randomScale: false, scaleMin: 0.8, scaleMax: 1.2, alignToSurface: false, noOverlap: true, maxSlope: 40,
  placeAs: 'clutter',
};
/** Each number's bounds. */
const BOUNDS: Record<'radius' | 'density' | 'spacing' | 'scaleMin' | 'scaleMax' | 'maxSlope', [number, number]> = {
  radius: [1, 2000], density: [1, 50], spacing: [0, 1000], scaleMin: [0.05, 20], scaleMax: [0.05, 20], maxSlope: [0, 90],
};
export const SCATTER_SETTINGS_KEY = 'forge.scatter.settings';
/**
 * How far above and below an agent's stroke point the surface is looked for (game units; a browser adaptation's own
 * value): a point "on or near the surface", as `geometry.sculpt`'s brush points are.
 */
export const AGENT_SCATTER_REACH = 4000;
export const SCATTER_ASSETS_KEY = 'forge.scatter.assets';

/** Settings kept (`text`), each number held to its bounds, Min never over Max; text that will not read, the defaults. */
export function settingsOf(text: string | null): ScatterSettings {
  let raw: Record<string, unknown> = {};
  try { const v = JSON.parse(text ?? '{}') as unknown; if (v && typeof v === 'object' && !Array.isArray(v)) raw = v as Record<string, unknown>; } catch { return { ...SCATTER_DEFAULTS }; }
  const out: ScatterSettings = { ...SCATTER_DEFAULTS };
  for (const k of Object.keys(BOUNDS) as (keyof typeof BOUNDS)[]) {
    const v = raw[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.min(BOUNDS[k][1], Math.max(BOUNDS[k][0], v));
  }
  for (const k of ['randomYaw', 'randomScale', 'alignToSurface', 'noOverlap'] as const) if (typeof raw[k] === 'boolean') out[k] = raw[k];
  out.placeAs = raw['placeAs'] === 'prop' ? 'prop' : 'clutter';
  out.density = Math.round(out.density);
  if (out.scaleMin > out.scaleMax) [out.scaleMin, out.scaleMax] = [out.scaleMax, out.scaleMin];
  return out;
}

/** A small seeded random source (mulberry32): the same seed, the same scatter. */
export function scatterRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Up to `count` points in a disc of `radius` about the origin (x, z), each at least `spacing` from every other and from
 * `taken` (points already there, the same frame): darts thrown, a few tries a point, the ones too near dropped.
 */
export function scatterInDisk(rng: () => number, count: number, radius: number, spacing: number, taken: readonly (readonly [number, number])[]): [number, number][] {
  const out: [number, number][] = [];
  const near = (x: number, z: number): boolean => {
    if (spacing <= 0) return false;
    for (const [a, b] of taken) if (Math.hypot(a - x, b - z) < spacing) return true;
    for (const [a, b] of out) if (Math.hypot(a - x, b - z) < spacing) return true;
    return false;
  };
  for (let tries = 0; out.length < count && tries < count * 12; tries++) {
    // Uniform over the disc's area: the square root of the radius's share.
    const r = radius * Math.sqrt(rng()), t = rng() * Math.PI * 2;
    const x = r * Math.cos(t), z = r * Math.sin(t);
    if (!near(x, z)) out.push([x, z]);
  }
  return out;
}

/**
 * How many more pieces a layout takes: its record's limit (`RECORD_LIMITS.pieces`; a record past its bounds is never
 * written, so neither saved nor autosaved) less the pieces placed and those a stroke has on their way. Never below none.
 */
export function piecesRoom(limit: number, used: number, queued: number): number {
  return Math.max(0, limit - used - queued);
}

/** Whether a surface of normal `n` is no steeper than `maxDeg` from level. */
export function slopeOk(n: Vector3, maxDeg: number): boolean {
  return Math.acos(Math.min(1, Math.max(-1, n.y / (n.length() || 1)))) * (180 / Math.PI) <= maxDeg + 1e-9;
}

/** A prop's turn and size: its yaw (random or none), tilted so its up is `normal` where it aligns; its scale. */
export function scatterPose(s: ScatterSettings, normal: Vector3, rng: () => number): { q: Quaternion; scale: number } {
  const yaw = s.randomYaw ? rng() * Math.PI * 2 : 0;
  const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw);
  if (s.alignToSurface) q.premultiply(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), normal.clone().normalize()));
  const scale = s.randomScale ? s.scaleMin + (s.scaleMax - s.scaleMin) * rng() : 1;
  return { q, scale };
}

/** A placed prop's footprint: the circle round its centre (x, z) its world box's wider half spans, on the ground plane. */
export function footprintOf(box: Box3): { x: number; z: number; r: number } {
  return { x: (box.min.x + box.max.x) / 2, z: (box.min.z + box.max.z) / 2, r: Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2 };
}

/** Whether footprint `a` overlaps any of `others` (circles; touching is not overlapping). */
export function footprintOverlaps(a: { x: number; z: number; r: number }, others: readonly { x: number; z: number; r: number }[]): boolean {
  return others.some((o) => Math.hypot(o.x - a.x, o.z - a.z) < a.r + o.r - 1e-6);
}

/** What a surface under a point is: where, and which way it faces. */
export interface ScatterSurface { point: Vector3; normal: Vector3 }

export interface ScatterDeps {
  doc: Document;
  input: HTMLElement;
  scene: Scene;
  say(text: string, warn?: boolean): void;
  /** The brush in use now (Object mode, its tool on, no match nor Play). */
  active(): boolean;
  /** The surface under the pointer at `ndc`, past `skip` (the stroke's own props). */
  surfaceAt(ndc: Vector2, skip: readonly Object3D[]): ScatterSurface | null;
  /** The surface straight down from (x, y, z), within `reach`, past the brush's own props (`isClutter`). */
  surfaceBelow(x: number, y: number, z: number, reach: number, isClutter: (asset: string) => boolean): ScatterSurface | null;
  /** The placed props within `radius` of `at` (the layout's own, never the map's; none locked): of `assets`, or every one (null). */
  nearby(at: Vector3, radius: number, assets: ReadonlySet<string> | null): { r: Object3D; at: Vector3 }[];
  /**
   * A prop of `asset` made and placed there, turned and sized (the page's own piece), as clutter where `asClutter` and
   * it can be (a disc prop), else as a prop; null when none was made. `fits`, given: asked of the prop seated, before it is
   * added -- false, it is dropped (No overlap).
   */
  place(asset: string, at: Vector3, q: Quaternion, scale: number, asClutter: boolean, fits?: (r: Object3D) => boolean): Promise<Object3D | null>;
  /** Props taken out. */
  erase(rs: readonly Object3D[]): void;
  /** Everything in the Outliner's Scatter folder (where every scattered prop goes), its folders' contents too; none: empty. */
  scattered?(): Object3D[];
  /** A stroke ended: one edit, `placed` props placed and `erased` taken out. */
  commit(placed: number, erased: number): void;
  /** Where its settings panel goes: the Tool panel (`./toolSettingsDock`, 2026-12-04), with Geometry mode's Create panel's. */
  panelHost(): HTMLElement;
  /** The layout's pieces placed now and the most its record holds (`RECORD_LIMITS.pieces`). */
  pieces(): { used: number; limit: number };
  /** A prop's picture (the asset browser's thumbnail: a URL), or null where it has none. */
  thumbnail?(asset: string): Promise<string | null>;
  /** The asset browser's props opened at `anchor` (the mini browser), a pick handed to `take`. */
  browse?(anchor: HTMLElement, take: (asset: string) => void): void;
  /** The prop an asset browser tile's drag carries now, or null (none, or not a prop): the props area takes it on release. */
  dragAsset?(): string | null;
  /** A setting's kept value, and one kept. */
  read(key: string): string | null;
  write(key: string, value: string): void;
}

/** The brush's look: gold painting, red erasing (Shift) -- a ring at its edge, the ground it scatters on filled faintly. */
const PAINT_COLOUR = 0xe0b44c;
const ERASE_COLOUR = 0xe05050;

/** A number setting's row: its word, its bounds' key, its step, its unit (none: a count). */
const NUMBER_ROWS: readonly { key: keyof typeof BOUNDS; label: string; step: number; unit?: string; note: string; scaled?: true }[] = [
  { key: 'radius', label: 'Radius', step: 1, unit: 'units', note: 'The brush\'s radius: the circle the props are scattered in' },
  { key: 'spacing', label: 'Spacing', step: 1, unit: 'units', note: 'The least distance between two props (those placed before too)' },
  { key: 'density', label: 'Density', step: 1, unit: 'props', note: 'The most props each dab scatters in the circle' },
  { key: 'scaleMin', label: 'Scale min', step: 0.05, note: 'The smallest a random scale makes a prop', scaled: true },
  { key: 'scaleMax', label: 'Scale max', step: 0.05, note: 'The largest a random scale makes a prop', scaled: true },
  { key: 'maxSlope', label: 'Max slope', step: 1, unit: '°', note: 'No prop on a surface steeper than this' },
];
/** Each number's slider (`./brushLook`): the radius and the scale on a log scale, the spacing fine near 0. */
const SLIDER_SCALES: Record<keyof typeof BOUNDS, SliderScale> = {
  radius: logScale(BOUNDS.radius[0], BOUNDS.radius[1]),
  spacing: squareScale(BOUNDS.spacing[1]),
  density: linearScale(BOUNDS.density[0], BOUNDS.density[1]),
  scaleMin: logScale(BOUNDS.scaleMin[0], BOUNDS.scaleMin[1]),
  scaleMax: logScale(BOUNDS.scaleMax[0], BOUNDS.scaleMax[1]),
  maxSlope: linearScale(BOUNDS.maxSlope[0], BOUNDS.maxSlope[1]),
};
const TOGGLE_ROWS: readonly { key: 'randomYaw' | 'randomScale' | 'alignToSurface' | 'noOverlap'; label: string; note: string }[] = [
  { key: 'noOverlap', label: 'No overlap', note: 'No prop placed where its footprint would overlap another of the scatter\u2019s props (their models\u2019 size, turn and scale); Spacing still adds room' },
  { key: 'randomYaw', label: 'Random yaw', note: 'Each prop turned at random about the vertical' },
  { key: 'randomScale', label: 'Random scale', note: 'Each prop sized at random between Scale min and Scale max' },
  { key: 'alignToSurface', label: 'Align to surface', note: 'Each prop tilted to stand square on the surface under it (and the brush laid on it)' },
];

export class ScatterBrush {
  private settings: ScatterSettings;
  private readonly assets: string[];
  private on = false;
  private shiftHeld = false;
  /**
   * The brush in the world, laid on the surface under the pointer: the ring every brush draws (`./brushLook`; the Forge's owner (OT.R112),
   * 2026-12-04: "make the scatter brush have the same look and feel as the vertex paint brush"), the unit circle scaled to
   * the radius -- gold painting, red erasing.
   */
  private readonly brush = new Group();
  private readonly paintRing = brushRing(brushRingPairs(), PAINT_COLOUR);
  private readonly eraseRing = brushRing(brushRingPairs(), ERASE_COLOUR);
  /** The tip beside the pointer (`./brushLook` `PaintTip`): PAINT or ERASE, then what. */
  private readonly tip: PaintTip;
  /** The pointer's client point, for the tip. */
  private pointerAt: { x: number; y: number } | null = null;
  private stroke: { pointerId: number; last: Vector3 | null; placed: Object3D[]; erased: number; pending: Promise<unknown>[]; taken: [number, number][]; full: boolean } | null = null;
  /** The pieces a stroke has asked for and not yet placed (counted against the record's limit). */
  private queued = 0;
  private seed = Date.now() >>> 0;
  /** The tool's button (Object mode's Tools). */
  readonly button: HTMLButtonElement;
  /** Its settings, in the Tool panel (as Geometry mode's Create panel), while the brush is on. */
  private panel: HTMLElement | null = null;
  /** Told when the brush turns on or off. */
  onToggle: ((on: boolean) => void) | null = null;
  /** Its document's and window's listeners, taken off together at `dispose` (LATER 2197). */
  private readonly listening = new AbortController();

  constructor(private readonly deps: ScatterDeps) {
    const { doc, input } = deps;
    this.settings = settingsOf(deps.read(SCATTER_SETTINGS_KEY));
    this.assets = ((): string[] => {
      try { const v = JSON.parse(deps.read(SCATTER_ASSETS_KEY) ?? '[]') as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
    })();
    this.tip = new PaintTip(doc);
    this.eraseRing.visible = false;
    this.brush.add(this.paintRing, this.eraseRing);
    this.brush.visible = false;
    deps.scene.add(this.brush);
    this.button = doc.createElement('button');
    this.button.type = 'button';
    this.button.className = 'fx-tool';
    this.button.textContent = 'Scatter';
    this.button.title = 'Scatter: paint props across the surface -- the circle scatters the props chosen (click prop tiles in the asset browser to add them); drag to paint, Shift+drag to erase; Esc ends';
    this.button.setAttribute('aria-pressed', 'false');
    this.button.addEventListener('click', () => { this.setOn(!this.on); this.button.blur(); });
    input.addEventListener('pointerdown', (e) => this.onDown(e), true);
    input.addEventListener('pointermove', (e) => this.onMove(e), true);
    input.addEventListener('pointerup', (e) => this.onUp(e), true);
    input.addEventListener('pointercancel', (e) => this.onUp(e), true);
    input.addEventListener('pointerleave', () => { if (!this.stroke) this.hideBrush(); });
    doc.addEventListener('keydown', (e) => {
      if (e.key === 'Shift') this.setShift(true);
      if (e.key === 'Escape' && this.on && !this.stroke && this.deps.active()) this.setOn(false);
    }, { capture: true, signal: this.listening.signal });
    doc.addEventListener('keyup', (e) => { if (e.key === 'Shift') this.setShift(false); }, { capture: true, signal: this.listening.signal });
    doc.defaultView?.addEventListener('blur', () => this.setShift(false), { signal: this.listening.signal });
  }

  /**
   * LATER 2197 (OT.R207 (1): a Forge key listener lives only while the Forge page is mounted, or is removed at its unmount):
   * the brush's document and window listeners taken off; the page's teardown calls it.
   */
  dispose(): void { this.listening.abort(); }

  /** The brush on or off (its button, Esc, the mode left): its panel shown with it. */
  setOn(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    if (!on) { this.hideBrush(); void this.endStroke(); }
    this.button.classList.toggle('is-on', on);
    this.button.setAttribute('aria-pressed', String(on));
    if (on) this.drawPanel(); else if (this.panel) this.panel.hidden = true;
    this.onToggle?.(on);
    if (on) this.deps.say(this.assets.length ? `Scatter: drag to paint ${this.assets.length} prop${this.assets.length === 1 ? '' : 's'}, Shift+drag to erase` : 'Scatter: click prop tiles in the asset browser to choose what it paints');
  }
  isOn(): boolean { return this.on; }

  /** A prop tile chosen while the brush is on: added to the props it paints, or taken out if it is there. */
  toggleAsset(asset: string): void {
    const at = this.assets.indexOf(asset);
    if (at >= 0) this.assets.splice(at, 1); else this.assets.push(asset);
    this.deps.write(SCATTER_ASSETS_KEY, JSON.stringify(this.assets));
    if (this.on) this.drawPanel();
    this.deps.say(at >= 0 ? `${asset} taken out of the scatter` : `${asset} added to the scatter (${this.assets.length})`);
  }
  hasAsset(asset: string): boolean { return this.assets.includes(asset); }
  /** The props it paints now, a copy. */
  assetList(): string[] { return [...this.assets]; }
  /** Its settings now, a copy. */
  settingsNow(): ScatterSettings { return { ...this.settings }; }

  /**
   * An agent's stroke (`./agent/brushes` `scatter.stroke`, 2026-12-13: "Yes, add them"; FG.R2): the brush's own dabs (or,
   * erasing, its own erase) at the points a drag through `points` makes -- each world point stood on the surface straight
   * below it -- then one edit, as a drag's release makes. `assets` and `settings` are this stroke's alone: the brush's
   * own list and panel are left as they are. Null where painting has no prop to paint.
   */
  async agentStroke(points: readonly Vector3[], opts: { erase?: boolean; assets?: readonly string[]; settings?: Partial<ScatterSettings> } = {}): Promise<{ placed: number; erased: number } | null> {
    const keptAssets = [...this.assets], keptSettings = this.settings;
    if (opts.assets) this.assets.splice(0, this.assets.length, ...opts.assets);
    if (opts.settings) this.settings = settingsOf(JSON.stringify({ ...this.settings, ...opts.settings }));
    const erase = opts.erase === true;
    try {
      if (!erase && !this.assets.length) return null;
      if (this.stroke) await this.endStroke();
      const st = { pointerId: -1, last: null as Vector3 | null, placed: [] as Object3D[], erased: 0, pending: [] as Promise<unknown>[], taken: [] as [number, number][], full: false };
      this.stroke = st;
      const s = this.settings;
      // A drag's own spacing between dabs (`at`): a quarter radius erasing, else the spacing (at least half the radius).
      const step = erase ? s.radius * 0.25 : Math.max(s.spacing, s.radius * 0.5);
      const own = new Set(this.assets);
      const reach = AGENT_SCATTER_REACH;
      const visit = (p: Vector3): void => {
        const hit = this.deps.surfaceBelow(p.x, p.y + reach / 2, p.z, reach, (a) => own.has(a));
        if (!hit) return;
        if (st.last && st.last.distanceTo(hit.point) < step) return;
        st.last = hit.point.clone();
        if (erase) this.eraseAt(hit.point); else this.dab(hit);
      };
      for (let i = 0; i < points.length; i++) {
        const a = points[i]!, b = points[i + 1];
        visit(a);
        if (!b) break;
        const n = Math.max(1, Math.ceil(a.distanceTo(b) / Math.max(1e-6, step * 0.5)));
        for (let k = 1; k < n; k++) visit(a.clone().lerp(b, k / n));
      }
      await this.endStroke();
      return { placed: st.placed.length, erased: st.erased };
    } finally {
      this.assets.splice(0, this.assets.length, ...keptAssets);
      this.settings = keptSettings;
    }
  }

  /* ---------- the stroke ---------- */
  private ndcOf(e: PointerEvent): Vector2 {
    const r = this.deps.input.getBoundingClientRect();
    return new Vector2(((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1, -((e.clientY - r.top) / Math.max(1, r.height)) * 2 + 1);
  }
  private live(): boolean { return this.on && this.deps.active(); }
  private onDown(e: PointerEvent): void {
    // The camera's own (Alt orbits, the right button looks) left to it; a left press is the brush's alone.
    if (!this.live() || e.button !== 0 || e.altKey) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (!this.shiftHeld && !e.shiftKey && !this.assets.length) { this.deps.say('Choose what to scatter first: click prop tiles in the asset browser while the brush is on', true); return; }
    try { this.deps.input.setPointerCapture(e.pointerId); } catch { /* still heard on the surface */ }
    this.pointerAt = { x: e.clientX, y: e.clientY };
    this.stroke = { pointerId: e.pointerId, last: null, placed: [], erased: 0, pending: [], taken: [], full: false };
    this.at(this.ndcOf(e), e.shiftKey);
  }
  private onMove(e: PointerEvent): void {
    if (!this.live()) { this.hideBrush(); return; }
    if (this.stroke && e.pointerId !== this.stroke.pointerId) return;
    this.pointerAt = { x: e.clientX, y: e.clientY };
    this.at(this.ndcOf(e), e.shiftKey);
  }
  private onUp(e: PointerEvent): void {
    if (!this.stroke || e.pointerId !== this.stroke.pointerId) return;
    try { this.deps.input.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
    void this.endStroke();
  }
  /** The pointer at `ndc`: the brush there; a stroke going on, a dab where it has gone far enough. */
  private at(ndc: Vector2, erase: boolean): void {
    const hit = this.deps.surfaceAt(ndc, this.stroke?.placed ?? []);
    if (!hit) { this.hideBrush(); return; }
    this.drawBrush(hit, erase || this.shiftHeld);
    const st = this.stroke;
    if (!st) return;
    // Erasing goes over the ground closely (a quarter of the radius a step), so nothing the circle passes is missed;
    // painting dabs a spacing (at least half the radius) apart.
    const erasing = erase || this.shiftHeld;
    const step = erasing ? this.settings.radius * 0.25 : Math.max(this.settings.spacing, this.settings.radius * 0.5);
    if (st.last && st.last.distanceTo(hit.point) < step) return;
    st.last = hit.point.clone();
    if (erasing) this.eraseAt(hit.point); else this.dab(hit);
  }
  /** The brush laid on the surface: level (the scatter is straight down), or on the surface where Align is on. */
  private drawBrush(hit: ScatterSurface, erase: boolean): void {
    const n = this.settings.alignToSurface ? hit.normal : new Vector3(0, 1, 0);
    this.brush.position.copy(hit.point).addScaledVector(hit.normal, 0.2);
    this.brush.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), n.clone().normalize());
    this.brush.scale.setScalar(this.settings.radius);
    this.paintColour(erase);
    this.brush.visible = true;
  }
  /** Painting or erasing, as every brush shows what it lays: the ring's colour, the cursor's and the tip's badge and words. */
  private paintColour(erase: boolean): void {
    this.paintRing.visible = !erase;
    this.eraseRing.visible = erase;
    this.deps.input.style.cursor = brushCursor(erase ? ERASE_COLOUR : PAINT_COLOUR);
    this.ownsCursor = true;
    const n = this.assets.length;
    const what = erase ? `the scattered props in ${Math.round(this.settings.radius)} units`
      : n ? `${n === 1 ? this.assets[0]! : `${n} props`} · ${Math.round(this.settings.radius)} units · ${this.settings.density} a dab`
      : 'no props chosen -- add one with + in the Tool panel';
    this.tip.show(what, this.pointerAt, erase ? 'ERASE' : 'PAINT');
  }
  /**
   * The brush out of sight: its ring, its tip, and the cursor it set -- only its own: every pointer move while it is off
   * comes here, and clearing the cursor there took the other brushes' (Texture, Collision, Vertex paint) away under
   * the pointer (the Forge's owner (OT.R112), 2026-12-04: "surface/collision paint brush is gone/broken").
   */
  private hideBrush(): void {
    this.brush.visible = false;
    this.tip.hide();
    if (this.ownsCursor) { this.deps.input.style.cursor = ''; this.ownsCursor = false; }
  }
  /** Whether the viewport's cursor is the one this brush set. */
  private ownsCursor = false;
  /** A dab: props scattered in the circle, each stood on the surface under it. */
  private dab(hit: ScatterSurface): void {
    const st = this.stroke!;
    const s = this.settings;
    const set = new Set(this.assets);
    const c = hit.point;
    const there = this.deps.nearby(c, s.radius + s.spacing, set).map(({ at }) => [at.x - c.x, at.z - c.z] as [number, number]);
    const mine = st.taken.map(([x, z]) => [x - c.x, z - c.z] as [number, number]);
    const rng = scatterRng(this.seed++);
    // No more than the layout's record holds (the Forge's owner (OT.R112), 2026-12-01): past it nothing is saved, so the brush stops there.
    const { used, limit } = this.deps.pieces();
    const room = piecesRoom(limit, used, this.queued);
    if (room <= 0) {
      if (!st.full) { st.full = true; this.deps.say(`The layout holds at most ${limit} pieces: it is full, nothing more is scattered (erase some, Shift+drag, or delete others)`, true); }
      return;
    }
    for (const [dx, dz] of scatterInDisk(rng, Math.min(s.density, room), s.radius, s.spacing, [...there, ...mine])) {
      if (piecesRoom(limit, used, this.queued) <= 0) break;
      const x = c.x + dx, z = c.z + dz;
      const under = this.deps.surfaceBelow(x, c.y + s.radius, z, s.radius * 2, (a) => set.has(a));
      if (!under || !slopeOk(under.normal, s.maxSlope)) continue;
      const asset = this.assets[Math.floor(rng() * this.assets.length)]!;
      const pose = scatterPose(s, under.normal, rng);
      st.taken.push([x, z]);
      this.queued++;
      st.pending.push(this.deps.place(asset, under.point, pose.q, pose.scale, s.placeAs === 'clutter', s.noOverlap ? (r) => this.clearOfOthers(r, set) : undefined)
        .then((r) => { if (r) st.placed.push(r); }, () => undefined)
        .finally(() => { this.queued--; }));
    }
  }
  /**
   * No overlap: whether `r`, seated, keeps clear of every placed prop of `set` (the brush's props; the stroke's own placed
   * ones already among them, each added as it resolves). Each footprint read off its world box.
   */
  private clearOfOthers(r: Object3D, set: ReadonlySet<string>): boolean {
    const mine = footprintOf(new Box3().setFromObject(r));
    if (mine.r <= 0) return true;
    const others = this.deps.nearby(r.position, Number.POSITIVE_INFINITY, set)
      .filter(({ r: o }) => o !== r)
      .map(({ r: o }) => footprintOf(new Box3().setFromObject(o)));
    return !footprintOverlaps(mine, others);
  }
  /**
   * Shift: every prop the layout placed in the circle taken out (the Forge's owner (OT.R112), 2026-12-01: "shift dragging deletes, should
   * delete all the user placed ones"), whatever placed it and whatever the list holds now; the map's own and a locked
   * one stay.
   */
  private eraseAt(at: Vector3): void {
    const st = this.stroke!;
    const gone = this.deps.nearby(at, this.settings.radius, null).map(({ r }) => r);
    if (!gone.length) return;
    this.deps.erase(gone);
    st.erased += gone.length;
  }
  /**
   * Clear (the Forge's owner (OT.R112), 2026-12-16: "add a button that clears/removes all the objects in the scatter ...
   * remove all the scattered objects in the scene in the folder"): everything in the Outliner's Scatter folder taken out,
   * one edit (undone as a stroke is). How many went.
   */
  async clearAll(): Promise<number> {
    if (this.stroke) await this.endStroke();
    const gone = this.deps.scattered?.() ?? [];
    if (!gone.length) { this.deps.say('Nothing scattered to clear'); return 0; }
    this.deps.erase(gone);
    this.deps.commit(0, gone.length);
    if (this.on) this.drawPanel();
    return gone.length;
  }
  /** The stroke ended: its props made, then one edit for all of it. */
  private async endStroke(): Promise<void> {
    const st = this.stroke;
    this.stroke = null;
    if (!st) return;
    await Promise.all(st.pending);
    if (st.placed.length || st.erased) this.deps.commit(st.placed.length, st.erased);
    if (this.on) this.drawPanel();                            // its count of the layout's pieces
  }
  private setShift(on: boolean): void {
    if (on === this.shiftHeld) return;
    this.shiftHeld = on;
    if (this.brush.visible) this.paintColour(on);
  }

  /* ---------- the settings panel (as Geometry mode's Create panel: `.fx-create-panel`, its rows `.fx-shape-setting`) ---------- */
  private keep(): void { this.deps.write(SCATTER_SETTINGS_KEY, JSON.stringify(this.settings)); }
  private set(patch: Partial<ScatterSettings>): void {
    this.settings = settingsOf(JSON.stringify({ ...this.settings, ...patch }));
    this.keep();
    if (this.brush.visible) this.brush.scale.setScalar(this.settings.radius);
  }
  /** The panel's Clear button. */
  private clearButton: HTMLButtonElement | null = null;
  /** Clear's word and state: how many objects are scattered now, off with none. */
  private countScattered(): void {
    const b = this.clearButton;
    if (!b) return;
    const n = this.deps.scattered?.().length ?? 0;
    b.textContent = n ? `Clear (${n})` : 'Clear';
    b.disabled = n === 0;
    b.title = n ? `Remove all ${n} scattered object${n === 1 ? '' : 's'} (the Outliner's Scatter folder) · Ctrl+Z brings them back` : 'Nothing scattered yet';
  }
  /** The panel drawn again (the brush turned on, a toggle that shows or hides a row, Reset, a prop added or taken out). */
  private drawPanel(): void {
    const doc = this.deps.doc;
    let panel = this.panel;
    if (!panel) {
      panel = doc.createElement('div');
      panel.className = 'fx-ai-legend fx-create-panel fx-tool-panel fx-scatter-panel fx-brush-panel';
      panel.setAttribute('role', 'group');
      panel.setAttribute('aria-label', 'Scatter brush settings');
      panel.dataset['toolName'] = 'Scatter';
      // Clear's count read again as the pointer comes over (an undo, a delete in the Outliner, change it unseen).
      panel.addEventListener('pointerenter', () => this.countScattered());
      this.panel = panel;
    }
    const host = this.deps.panelHost();
    if (panel.parentElement !== host) host.append(panel);
    panel.hidden = false;
    panel.replaceChildren();
    const head = doc.createElement('div');
    head.className = 'fx-shape-settings-head';
    const title = doc.createElement('span');
    title.className = 'fx-create-panel-shape fx-tool-panel-title';
    title.textContent = 'Scatter brush';
    const reset = doc.createElement('button');
    reset.type = 'button';
    reset.className = 'fx-shape-reset';
    reset.textContent = 'Reset';
    reset.title = 'Every scatter setting back to where it starts';
    reset.addEventListener('click', () => { this.settings = { ...SCATTER_DEFAULTS }; this.keep(); this.drawPanel(); });
    head.append(title, reset);
    panel.append(head);
    // First, seen without scrolling (the Forge's owner (OT.R112), 2026-12-04: "move the props area above the place as row. It
    // should be first"). The props it scatters (the Forge's owner (OT.R112), 2026-12-01: "show the prop/clutter img preview. and also a way to pick assets"):
    // each its picture and its name, its ✕; the + tile opens the asset browser's props to pick more (a tile's click in the
    // asset browser itself adds one too).
    const props = doc.createElement('div');
    props.className = 'fx-scatter-props';
    const head2 = doc.createElement('div');
    head2.className = 'fx-scatter-props-head';
    const label = doc.createElement('span');
    label.className = 'fx-scatter-props-label';
    label.textContent = `Props (${this.assets.length})`;
    head2.append(label);
    props.append(head2);
    // The layout's pieces against what its record holds: a record past it is never saved.
    const { used, limit } = this.deps.pieces();
    const count = doc.createElement('span');
    count.className = `fx-scatter-count${used >= limit ? ' is-full' : used >= limit * 0.9 ? ' is-near' : ''}`;
    count.textContent = `Pieces ${used} of ${limit}${used >= limit ? ' · full' : ''}`;
    count.title = `A layout holds at most ${limit} placed pieces (props and clutter); past that it cannot be saved, so the brush stops there`;
    props.append(count);
    // Empty: a darker, dashed well asking for props (the Forge's owner (OT.R112), 2026-12-04: "when the prop area is empty ... make it more obvious that I need to add a prop ... a button to add a prop. Or add a little darker area to indicate that a user can drop a prop there from the asset browser") -- a + button (the mini browser), and the asset browser's
    // tiles dropped in it, or clicked there. The well stays with props in it, the tiles inside (2026-12-04: "keep the black
    // background area, even if there is props in there").
    const well = doc.createElement('div');
    well.className = `fx-scatter-well${this.assets.length ? '' : ' is-empty'}`;
    props.append(well);
    // The mini browser opened at `anchor` (the + tile; the head's Browse gone, 2026-12-04: "remove the browse
    // button from the row, we have a add props button inside anyway").
    const openPicker = (anchor: HTMLButtonElement): void => {
      this.deps.browse?.(anchor, (a) => { if (!this.assets.includes(a)) this.toggleAsset(a); });
      anchor.blur();
    };
    // The whole area takes a prop tile dragged onto it (the asset browser's pointer drag, as an Inspector row takes one).
    const mark = (on: boolean): void => { props.classList.toggle('is-drop', on); };
    props.addEventListener('pointermove', () => mark(!!this.deps.dragAsset?.()));
    props.addEventListener('pointerleave', () => mark(false));
    props.addEventListener('pointerup', () => {
      mark(false);
      const a = this.deps.dragAsset?.();
      if (a && !this.assets.includes(a)) this.toggleAsset(a);
    });
    const tiles = doc.createElement('div');
    tiles.className = 'fx-scatter-tiles';
    for (const a of this.assets) {
      const chip = doc.createElement('span');
      chip.className = 'fx-scatter-chip';
      chip.title = a;
      const pic = doc.createElement('span');
      pic.className = 'fx-scatter-pic';
      const img = doc.createElement('img');
      img.alt = '';
      img.setAttribute('aria-hidden', 'true');
      img.draggable = false;
      img.hidden = true;
      pic.append(img);
      void this.deps.thumbnail?.(a).then((url) => { if (url) { img.src = url; img.hidden = false; } }, () => undefined);
      const w = doc.createElement('span');
      w.className = 'fx-scatter-name';
      w.textContent = a.split('/').pop() ?? a;
      const x = doc.createElement('button');
      x.type = 'button';
      x.className = 'fx-scatter-chip-x';
      x.textContent = '✕';
      x.setAttribute('aria-label', `Take ${a} out of the scatter`);
      x.addEventListener('click', () => this.toggleAsset(a));
      chip.append(pic, w, x);
      tiles.append(chip);
    }
    // The + tile at the row's left, outside the scrolling tiles, so it always shows -- empty or not, the same button (2026-12-04:
    // "when we have props, there should be a placeholder + button"; "move the + button to the left of the row"; "when empty, still
    // show the default text, but make the button the same as when we have items"). Empty, the hint beside it; else the tiles.
    if (this.deps.browse) {
      const more = doc.createElement('button');
      more.type = 'button';
      more.className = 'fx-scatter-chip fx-scatter-more';
      more.textContent = '+';
      more.title = this.assets.length ? 'Add another prop to scatter (or drag one here from the asset browser)' : 'Add a prop to scatter (or drag one here from the asset browser)';
      more.setAttribute('aria-label', this.assets.length ? 'Add another prop' : 'Add a prop');
      more.addEventListener('click', () => openPicker(more));
      well.append(more);
    }
    if (this.assets.length) well.append(tiles);
    else {
      const hint = doc.createElement('span');
      hint.className = 'fx-scatter-hint';
      hint.textContent = 'No props yet. Drag props here from the asset browser, or click their tiles there';
      well.append(hint);
    }
    panel.append(props);
    {
      const row = doc.createElement('label');
      row.className = 'fx-tool-popup-row fx-shape-setting';
      row.title = 'Clutter: the game clutter -- an instance of its model with no node, colliding as its model does, out of reach of scripts (as the trees and ground cover on the disc). Prop: a node of its own, which scripts, switches and triggers can reach';
      const word = doc.createElement('span');
      word.textContent = 'Place as';
      const sel = doc.createElement('select');
      sel.className = 'fx-select';
      sel.setAttribute('aria-label', 'Place as');
      for (const [v, w] of [['clutter', 'Clutter'], ['prop', 'Prop']] as const) { const o = doc.createElement('option'); o.value = v; o.textContent = w; sel.append(o); }
      sel.value = this.settings.placeAs;
      sel.addEventListener('change', () => { this.set({ placeAs: sel.value === 'prop' ? 'prop' : 'clutter' }); sel.blur(); });
      row.append(word, sel);
      panel.append(row);
    }
    for (const d of NUMBER_ROWS) {
      if (d.scaled && !this.settings.randomScale) continue;
      // A slider and its value, as the Vertex brush's (`./brushLook` `brushSliderRow`, 2026-12-04).
      panel.append(brushSliderRow(doc, { label: d.label, note: d.note, scale: SLIDER_SCALES[d.key], value: this.settings[d.key], unit: d.unit, set: (v) => this.set({ [d.key]: v }) }));
    }
    for (const d of TOGGLE_ROWS) {
      const row = doc.createElement('label');
      row.className = 'fx-tool-popup-row fx-shape-setting';
      row.title = d.note;
      const word = doc.createElement('span');
      word.textContent = d.label;
      const box = doc.createElement('input');
      box.type = 'checkbox';
      box.checked = this.settings[d.key];
      box.setAttribute('aria-label', d.label);
      box.addEventListener('change', () => { this.set({ [d.key]: box.checked }); if (d.key === 'randomScale') this.drawPanel(); });
      row.append(word, box);
      panel.append(row);
    }
    // Clear, under the last row in the accent's colour (the owner, 2026-12-16: "add the clear button at the bottom as a
    // button under the last row ... the same color as the accent color"): everything scattered (the Outliner's Scatter
    // folder) taken out, one undo step; off while there is none.
    const clear = doc.createElement('button');
    clear.type = 'button';
    clear.className = 'fx-tool fx-primary fx-scatter-clear';
    clear.dataset['scatterClear'] = '';
    clear.addEventListener('click', () => { void this.clearAll(); clear.blur(); });
    this.clearButton = clear;
    this.countScattered();
    panel.append(clear);
  }
}
