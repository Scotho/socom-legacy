import { Group, Quaternion, Vector2, Vector3, type Scene } from 'three';
import { brushRing, brushRingPairs, PaintTip } from './brushLook';
import { brushCursor } from './paintCursor';
import { scrubNumber } from './scrub';
import { placeAsRow, propsArea, scatterRng, toggleRow } from './scatterBrush';

/**
 * The Place tool (the Forge's owner (crispy), 2026-12-16: "does it make sense to add back a place tool for object. It is
 * kind of like scatter but it is only for a single object ... Lets try to do another place tool, try to share the same
 * scatter code if needed. Keep the parameters that make sense"; a browser adaptation, FG.R2 -- the game has no editor).
 *
 * A click places one prop under the pointer, a click another: each one of the props chosen (at random where there are
 * several), turned at random about the vertical (Random yaw) or square to the grid's axes, one scale (Scale lock) or a
 * random one between Scale's Min and Max, as clutter or a prop (Place as). Where it lands is the drop's own (`PlaceDeps.place`:
 * the page's `seatPiece`, the one way a placement is seated -- Snap by, Snap to Surface Normal, a wall prop on its wall,
 * the workplane), so it never disagrees with a prop dragged in from the asset browser (the old place tool's trouble,
 * 2026-11-17: "it should be unified and a single code path"). Each click one edit. The props area, Place as and the
 * toggles are the Scatter brush's own (`./scatterBrush`); its radius, density, spacing, overlap and slope rules -- a
 * spread's -- are not a single prop's.
 */
export interface PlaceSettings {
  placeAs: 'clutter' | 'prop';
  /**
   * Which prop a click places where there are several (2026-12-16: "Add a Order field. Similar to the path tool ... We may
   * want to place in order, or random"): Alternate, the props in their order, the first again after the last; Random, one
   * at random each click.
   */
  order: 'alternate' | 'random';
  randomYaw: boolean;
  /** Each prop tilted to stand square on the surface under it (2026-12-16: "add a align to surface field like the scatter tool"). */
  alignToSurface: boolean;
  /** Scale min and max locked together (2026-12-16: "add a lock between scale min and max like the path tool"): one scale for every prop. */
  scaleLock: boolean;
  scaleMin: number;
  scaleMax: number;
}

/** Its settings with nothing kept: a prop as a drop makes it (facing as you look, as made: scale 1, locked). */
export const PLACE_DEFAULTS: PlaceSettings = { placeAs: 'prop', order: 'alternate', randomYaw: false, alignToSurface: false, scaleLock: true, scaleMin: 1, scaleMax: 1 };
/** Random scale's bounds (the Scatter brush's). */
export const PLACE_SCALE_BOUNDS: readonly [number, number] = [0.05, 20];
export const PLACE_SETTINGS_KEY = 'forge.place.settings';
export const PLACE_ASSETS_KEY = 'forge.place.assets';
/** The marker under the pointer: a ring this wide (world units) where the prop would land. A browser adaptation. */
export const PLACE_MARKER_RADIUS = 12;
/**
 * Shift's erase (2026-12-16: "make shift click/drag delete props when place tool is selected. similar to the scatter
 * tool"): the placed props within this many world units of the pointer taken out. The tool has no radius of its own; a
 * browser adaptation, its own named value.
 */
export const PLACE_ERASE_RADIUS = 24;

/** Settings kept (`text`), each held to its bounds, Min never over Max; text that will not read, the defaults. */
export function placeSettingsOf(text: string | null): PlaceSettings {
  let raw: Record<string, unknown> = {};
  try { const v = JSON.parse(text ?? '{}') as unknown; if (v && typeof v === 'object' && !Array.isArray(v)) raw = v as Record<string, unknown>; } catch { return { ...PLACE_DEFAULTS }; }
  const out: PlaceSettings = { ...PLACE_DEFAULTS };
  for (const k of ['scaleMin', 'scaleMax'] as const) {
    const v = raw[k];
    if (typeof v === 'number' && Number.isFinite(v)) out[k] = Math.min(PLACE_SCALE_BOUNDS[1], Math.max(PLACE_SCALE_BOUNDS[0], v));
  }
  for (const k of ['randomYaw', 'alignToSurface'] as const) if (typeof raw[k] === 'boolean') out[k] = raw[k];
  out.placeAs = raw['placeAs'] === 'clutter' ? 'clutter' : 'prop';
  out.order = raw['order'] === 'random' ? 'random' : 'alternate';
  if (out.scaleMin > out.scaleMax) [out.scaleMin, out.scaleMax] = [out.scaleMax, out.scaleMin];
  // The lock as kept; else (settings kept before it) on where Random scale was off or Min and Max are one value.
  out.scaleLock = typeof raw['scaleLock'] === 'boolean' ? raw['scaleLock'] : raw['randomScale'] !== true || out.scaleMin === out.scaleMax;
  if (out.scaleLock) {
    if (raw['scaleLock'] === undefined && raw['randomScale'] !== true) out.scaleMin = 1;   // Random scale off was scale 1
    out.scaleMax = out.scaleMin;
  }
  return out;
}

/**
 * One click's draw: which prop (Alternate: the `turn`th click's, in order; Random: one at random), its yaw (radians;
 * 0, square to the grid's axes, with Random yaw off: the owner, 2026-12-17, "when random yaw is turned off, don't align
 * it towards the camera, align it towards the grid axis") and its scale.
 */
export function placeDraw(s: PlaceSettings, count: number, rng: () => number, turn = 0): { pick: number; yaw: number; scale: number } {
  const drawn = Math.min(count - 1, Math.floor(rng() * count));
  const pick = s.order === 'random' ? drawn : ((turn % count) + count) % count;
  const yaw = s.randomYaw ? rng() * Math.PI * 2 : 0;
  const scale = s.scaleLock ? s.scaleMin : s.scaleMin + (s.scaleMax - s.scaleMin) * rng();
  return { pick, yaw, scale };
}

/** Where a click places: under the pointer (`ndc`), or at a world point (an agent's), stood on what is below it. */
export type PlaceTarget = { ndc: Vector2 } | { at: Vector3 };

export interface PlaceDeps {
  doc: Document;
  input: HTMLElement;
  scene: Scene;
  say(text: string, warn?: boolean): void;
  /** The tool in use now (Object mode, its tool on, no match nor Play, edits not held). */
  active(): boolean;
  /** Where a prop would land under the pointer at `ndc` (the drop's own seat point) and the surface's normal there, or null (nothing there). */
  landing(ndc: Vector2): { at: Vector3; normal: Vector3 } | null;
  /**
   * One prop of `asset` placed at `target` as a drop places it (`seatPiece`), its yaw `yaw` (radians; 0: square to
   * the grid's axes) and its scale, as clutter where `asClutter` and it can be; tilted onto the surface under it where `align`
   * (as Snap to Surface Normal tilts a drop); one edit. False where none was placed.
   */
  place(asset: string, target: PlaceTarget, yaw: number, scale: number, asClutter: boolean, align: boolean): Promise<boolean>;
  /** The props the layout placed (the map's own never) within `radius` of `at`, as the Scatter brush's erase finds them. */
  nearby(at: Vector3, radius: number): readonly import('three').Object3D[];
  /** Those props taken out of the scene (a drag's; its edit made by `commitErase`). */
  erase(rs: readonly import('three').Object3D[]): void;
  /** An erase ended: one edit for the `erased` props it took out. */
  commitErase(erased: number): void;
  /** Where its settings panel goes: the Tool panel. */
  panelHost(): HTMLElement;
  /** The layout's pieces placed now and the most its record holds. */
  pieces(): { used: number; limit: number };
  thumbnail?(asset: string): Promise<string | null>;
  browse?(anchor: HTMLElement, take: (asset: string) => void): void;
  dragAsset?(): string | null;
  /** The Transform's reset icon (an SVG's markup), for each row's Reset. */
  resetIcon?: string;
  read(key: string): string | null;
  write(key: string, value: string): void;
}

/** The marker's colour: the Scatter brush's painting gold; erasing (Shift), its red. */
const MARKER_COLOUR = 0xe0b44c;
const ERASE_COLOUR = 0xe05050;

export class PlaceTool {
  private settings: PlaceSettings;
  private readonly assets: string[];
  private on = false;
  private readonly marker = new Group();
  private readonly ring = brushRing(brushRingPairs(), MARKER_COLOUR);
  private readonly eraseRing = brushRing(brushRingPairs(), ERASE_COLOUR);
  private shiftHeld = false;
  /** A Shift drag under way: its pointer and how many it took out. */
  private erasing: { pointerId: number; erased: number } | null = null;
  private lastNdc: Vector2 | null = null;
  private readonly tip: PaintTip;
  private pointerAt: { x: number; y: number } | null = null;
  private seed = Date.now() >>> 0;
  /** Alternate's place in the props: the next click's prop. */
  private turn = 0;
  /** A click's prop on its way (made, then seated): the next click waits for it. */
  private busy = false;
  readonly button: HTMLButtonElement;
  private panel: HTMLElement | null = null;
  onToggle: ((on: boolean) => void) | null = null;
  private readonly listening = new AbortController();

  constructor(private readonly deps: PlaceDeps) {
    const { doc, input } = deps;
    this.settings = placeSettingsOf(deps.read(PLACE_SETTINGS_KEY));
    this.assets = ((): string[] => {
      try { const v = JSON.parse(deps.read(PLACE_ASSETS_KEY) ?? '[]') as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; } catch { return []; }
    })();
    this.tip = new PaintTip(doc);
    this.eraseRing.visible = false;
    this.marker.add(this.ring, this.eraseRing);
    this.marker.visible = false;
    deps.scene.add(this.marker);
    this.button = doc.createElement('button');
    this.button.type = 'button';
    this.button.className = 'fx-tool';
    this.button.textContent = 'Place';
    this.button.title = 'Place: click to place a prop where the pointer is, a click each -- the props chosen (click prop tiles in the asset browser to add them), snapped as a drop is; Shift+click or drag to erase placed props; Esc ends';
    this.button.setAttribute('aria-pressed', 'false');
    this.button.addEventListener('click', () => { this.setOn(!this.on); this.button.blur(); });
    const signal = this.listening.signal;
    input.addEventListener('pointerdown', (e) => this.onDown(e), { capture: true, signal });
    input.addEventListener('pointermove', (e) => this.onMove(e), { capture: true, signal });
    input.addEventListener('pointerup', (e) => this.onUp(e), { capture: true, signal });
    input.addEventListener('pointercancel', (e) => this.onUp(e), { capture: true, signal });
    input.addEventListener('pointerleave', () => { if (!this.erasing) this.hideMarker(); }, { signal });
    doc.addEventListener('keydown', (e) => {
      if (e.key === 'Shift') this.setShift(true);
      if (e.key === 'Escape' && this.on && !this.erasing && this.deps.active()) this.setOn(false);
    }, { capture: true, signal });
    doc.addEventListener('keyup', (e) => { if (e.key === 'Shift') this.setShift(false); }, { capture: true, signal });
    doc.defaultView?.addEventListener('blur', () => this.setShift(false), { signal });
  }

  dispose(): void { this.listening.abort(); this.deps.scene.remove(this.marker); }

  /** The tool on or off (its button, Esc, the mode left): its panel shown with it. */
  setOn(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    if (!on) { this.endErase(); this.hideMarker(); }
    this.button.classList.toggle('is-on', on);
    this.button.setAttribute('aria-pressed', String(on));
    if (on) this.drawPanel(); else if (this.panel) this.panel.hidden = true;
    this.onToggle?.(on);
    if (on) this.deps.say(this.assets.length ? `Place: click to place ${this.assets.length === 1 ? this.assets[0]! : `one of ${this.assets.length} props`}, Shift+click or drag to erase` : 'Place: click prop tiles in the asset browser to choose what it places');
  }
  isOn(): boolean { return this.on; }

  /** A prop tile chosen while the tool is on: added to the props it places, or taken out if it is there. */
  toggleAsset(asset: string): void {
    const at = this.assets.indexOf(asset);
    if (at >= 0) this.assets.splice(at, 1); else this.assets.push(asset);
    this.turn = 0;                                             // Alternate starts again at the first
    this.deps.write(PLACE_ASSETS_KEY, JSON.stringify(this.assets));
    if (this.on) this.drawPanel();
    this.deps.say(at >= 0 ? `${asset} taken out of Place` : `${asset} added to Place (${this.assets.length})`);
  }
  hasAsset(asset: string): boolean { return this.assets.includes(asset); }
  assetList(): string[] { return [...this.assets]; }
  settingsNow(): PlaceSettings { return { ...this.settings }; }

  /**
   * An agent's clicks (`./agent/brushes` `place.click`): a prop placed at each world point as a click there places it,
   * each one edit. `assets` and `settings` are these clicks' alone. Null where there is no prop to place.
   */
  async agentPlace(points: readonly Vector3[], opts: { erase?: boolean; assets?: readonly string[]; settings?: Partial<PlaceSettings> } = {}): Promise<{ placed: number; erased?: number } | null> {
    if (opts.erase) {
      // Shift's erase at each point, as a Shift drag through them: one edit for all of it.
      let erased = 0;
      for (const p of points) { const gone = this.deps.nearby(p, PLACE_ERASE_RADIUS); if (gone.length) { this.deps.erase(gone); erased += gone.length; } }
      if (erased) this.deps.commitErase(erased);
      if (this.on) this.drawPanel();
      return { placed: 0, erased };
    }
    const assets = opts.assets ? [...opts.assets] : [...this.assets];
    if (!assets.length) return null;
    const s = opts.settings ? placeSettingsOf(JSON.stringify({ ...this.settings, ...opts.settings })) : this.settings;
    let placed = 0;
    const turn = this.turn;
    this.turn = 0;                                             // Alternate from the first prop, these clicks' alone
    for (const p of points) if (await this.placeOne({ at: p.clone() }, assets, s)) placed++;
    this.turn = turn;
    return { placed };
  }

  private ndcOf(e: PointerEvent): Vector2 {
    const r = this.deps.input.getBoundingClientRect();
    return new Vector2(((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1, -((e.clientY - r.top) / Math.max(1, r.height)) * 2 + 1);
  }
  private live(): boolean { return this.on && this.deps.active(); }
  private onDown(e: PointerEvent): void {
    // The camera's own (Alt orbits, the right button looks) left to it; a left press is the tool's alone.
    if (!this.live() || e.button !== 0 || e.altKey) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (e.shiftKey || this.shiftHeld) {
      // Shift: an erase, the drag's every step taking out the placed props in the ring; one edit at its end.
      this.erasing = { pointerId: e.pointerId, erased: 0 };
      try { this.deps.input.setPointerCapture(e.pointerId); } catch { /* not capturable: the input's own events still end it */ }
      this.eraseAt(this.ndcOf(e));
      return;
    }
    if (!this.assets.length) { this.deps.say('Choose what to place first: click prop tiles in the asset browser while Place is on', true); return; }
    void this.placeOne({ ndc: this.ndcOf(e) }, this.assets, this.settings);
  }
  private onMove(e: PointerEvent): void {
    if (!this.live()) { this.hideMarker(); return; }
    this.pointerAt = { x: e.clientX, y: e.clientY };
    this.lastNdc = this.ndcOf(e);
    if (this.erasing && e.pointerId === this.erasing.pointerId) { this.eraseAt(this.lastNdc); return; }
    this.drawMarker(this.lastNdc);
  }
  private onUp(e: PointerEvent): void {
    if (!this.erasing || e.pointerId !== this.erasing.pointerId) return;
    e.stopImmediatePropagation();
    this.endErase();
  }
  /** The placed props in the ring under the pointer taken out (Shift's erase); the marker drawn there. */
  private eraseAt(ndc: Vector2): void {
    const land = this.drawMarker(ndc, true);
    const st = this.erasing;
    if (!land || !st) return;
    const gone = this.deps.nearby(land.at, PLACE_ERASE_RADIUS);
    if (!gone.length) return;
    this.deps.erase(gone);
    st.erased += gone.length;
  }
  /** The erase ended: one edit for all it took out. */
  private endErase(): void {
    const st = this.erasing;
    this.erasing = null;
    if (!st) return;
    try { this.deps.input.releasePointerCapture(st.pointerId); } catch { /* already let go */ }
    if (st.erased) this.deps.commitErase(st.erased);
    if (this.on) this.drawPanel();                            // its count of the layout's pieces
  }
  private setShift(on: boolean): void {
    if (on === this.shiftHeld) return;
    this.shiftHeld = on;
    if (this.marker.visible && this.lastNdc && this.live()) this.drawMarker(this.lastNdc);
  }
  /** The marker under the pointer: gold where a click places, red (Shift) where it erases; the landing, or null. */
  private drawMarker(ndc: Vector2, erase = this.shiftHeld): { at: Vector3; normal: Vector3 } | null {
    const land = this.deps.landing(ndc);
    if (!land) { this.hideMarker(); return null; }
    this.ring.visible = !erase;
    this.eraseRing.visible = erase;
    this.deps.input.style.cursor = brushCursor(erase ? ERASE_COLOUR : MARKER_COLOUR);
    if (erase) {
      this.marker.quaternion.identity();
      this.marker.position.copy(land.at).add(new Vector3(0, 0.2, 0));
      this.marker.scale.setScalar(PLACE_ERASE_RADIUS);
      this.marker.visible = true;
      this.tip.show(`the placed props in ${PLACE_ERASE_RADIUS} units`, this.pointerAt, 'ERASE');
      return land;
    }
    // Aligned, the ring laid on the surface, as the Scatter brush's; else flat.
    const up = this.settings.alignToSurface ? land.normal.clone().normalize() : new Vector3(0, 1, 0);
    this.marker.quaternion.copy(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), up));
    this.marker.position.copy(land.at).addScaledVector(up, 0.2);
    this.marker.scale.setScalar(PLACE_MARKER_RADIUS);
    this.marker.visible = true;
    const n = this.assets.length;
    this.tip.show(n ? (n === 1 ? this.assets[0]! : `one of ${n} props`) : 'no props chosen -- add one with + in the Tool panel', this.pointerAt, 'PLACE');
    return land;
  }
  private hideMarker(): void {
    this.marker.visible = false;
    this.tip.hide();
    this.deps.input.style.cursor = '';
  }
  /** One prop placed (a click's, or an agent's), its draw from the tool's seed; the layout's limit kept. */
  private async placeOne(target: PlaceTarget, assets: readonly string[], s: PlaceSettings): Promise<boolean> {
    if (this.busy) return false;
    const { used, limit } = this.deps.pieces();
    if (used >= limit) { this.deps.say(`The layout holds at most ${limit} pieces: it is full, nothing more is placed`, true); return false; }
    const d = placeDraw(s, assets.length, scatterRng(this.seed++), this.turn++);
    this.busy = true;
    try {
      return await this.deps.place(assets[d.pick]!, target, d.yaw, d.scale, s.placeAs === 'clutter', s.alignToSurface);
    } finally {
      this.busy = false;
      if (this.on) this.drawPanel();                          // its count of the layout's pieces
    }
  }

  private keep(): void { this.deps.write(PLACE_SETTINGS_KEY, JSON.stringify(this.settings)); }
  private set(patch: Partial<PlaceSettings>): void {
    this.settings = placeSettingsOf(JSON.stringify({ ...this.settings, ...patch }));
    this.keep();
  }
  /** The panel drawn again (the tool turned on, Random scale turned, Reset, a prop added or taken out, a prop placed). */
  private drawPanel(): void {
    const doc = this.deps.doc;
    let panel = this.panel;
    if (!panel) {
      panel = doc.createElement('div');
      panel.className = 'fx-ai-legend fx-create-panel fx-tool-panel fx-scatter-panel fx-brush-panel fx-place-panel';
      panel.setAttribute('role', 'group');
      panel.setAttribute('aria-label', 'Place tool settings');
      panel.dataset['toolName'] = 'Place';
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
    title.textContent = 'Place';
    const reset = doc.createElement('button');
    reset.type = 'button';
    reset.className = 'fx-shape-reset';
    reset.textContent = 'Reset';
    reset.title = 'Every Place setting back to where it starts';
    reset.addEventListener('click', () => { this.settings = { ...PLACE_DEFAULTS }; this.keep(); this.drawPanel(); });
    head.append(title, reset);
    panel.append(head);
    panel.append(propsArea(doc, {
      assets: this.assets, word: 'place', pieces: this.deps.pieces(), thumbnail: this.deps.thumbnail?.bind(this.deps), browse: this.deps.browse?.bind(this.deps),
      dragAsset: this.deps.dragAsset?.bind(this.deps), toggle: (a) => this.toggleAsset(a),
    }));
    panel.append(placeAsRow(doc, this.settings.placeAs, (v) => this.set({ placeAs: v })));
    panel.append(this.orderRow(doc));                         // below Place as (2026-12-16)
    panel.append(toggleRow(doc, 'Random yaw', 'Each prop turned at random about the vertical; off, it stands square to the grid axes',
      this.settings.randomYaw, (on) => this.set({ randomYaw: on })));
    panel.append(toggleRow(doc, 'Align to surface', 'Each prop tilted to stand square on the surface under it (and the marker laid on it); off, upright',
      this.settings.alignToSurface, (on) => this.set({ alignToSurface: on })));
    panel.append(this.scaleRows(doc));
  }

  /** Order, as the Path tool's: disabled with fewer than two props (nothing to order). */
  private orderRow(doc: Document): HTMLElement {
    const few = this.assets.length < 2;
    const row = doc.createElement('label');
    row.className = 'fx-tool-popup-row fx-shape-setting';
    row.title = few
      ? 'Order: with two props or more, placed in their order or picked at random'
      : 'Alternate: the props in their order, a click each, the first again after the last. Random: each click one picked at random';
    const word = doc.createElement('span');
    word.textContent = 'Order';
    const sel = doc.createElement('select');
    sel.className = 'fx-select';
    sel.setAttribute('aria-label', 'Order');
    for (const [v, w] of [['alternate', 'Alternate'], ['random', 'Random']] as const) { const o = doc.createElement('option'); o.value = v; o.textContent = w; sel.append(o); }
    sel.value = this.settings.order;
    sel.disabled = few;
    sel.addEventListener('change', () => { this.set({ order: sel.value === 'random' ? 'random' : 'alternate' }); this.turn = 0; sel.blur(); });
    row.append(word, sel);
    return row;
  }

  /**
   * Scale as the Path tool's Spacing (2026-12-16: "add a lock between scale min and max like the path tool, dont make
   * them sliders though"): a lock row, then one Scale row of Min and Max number fields (scrubbed as the Transform's are),
   * its Reset at its end. Locked, Max disabled and following Min as it is scrubbed or typed: one scale for every prop;
   * unlocked, each prop a random scale between them -- a Min raised past Max takes Max with it, a Max lowered past Min
   * takes Min.
   */
  private scaleRows(doc: Document): DocumentFragment {
    const out = doc.createDocumentFragment();
    const s = this.settings;
    out.append(toggleRow(doc, 'Scale lock', 'Lock: one scale for every prop (Max follows Min); off, each prop a random scale between Min and Max',
      s.scaleLock, (on) => { this.set(on ? { scaleLock: true, scaleMax: s.scaleMin } : { scaleLock: false }); this.drawPanel(); }));
    const row = doc.createElement('div');
    row.className = 'fx-tool-popup-row fx-shape-setting';
    const note = s.scaleLock ? 'Every prop\u2019s scale (1: as made)' : 'Each prop a random scale between Min and Max (1: as made)';
    row.title = note;
    const word = doc.createElement('span');
    word.textContent = 'Scale';
    const box = doc.createElement('div');
    box.className = 'fx-inspect-xyz fx-path-xyz is-pair';
    const [lo, hi] = PLACE_SCALE_BOUNDS;
    const field = (name: 'Min' | 'Max', value: number, disabled: boolean): HTMLInputElement => {
      const f = doc.createElement('input');
      f.type = 'number';
      f.className = 'fx-num fx-stepper';
      f.step = '0.05';
      f.value = String(value);
      f.disabled = disabled;
      f.setAttribute('aria-label', `Scale ${name}`);
      f.title = disabled ? 'Locked to Min: turn the lock off for a Max, each prop then a random scale between them' : `${note} \u00b7 drag to change, click to type`;
      scrubNumber(f, { rate: 0.01, digits: 2 });
      const chip = doc.createElement('label');
      chip.className = 'fx-field';
      const w = doc.createElement('span');
      w.textContent = name;
      chip.append(w, f);
      box.append(chip);
      return f;
    };
    const minF = field('Min', s.scaleMin, false);
    const maxF = field('Max', s.scaleMax, s.scaleLock);
    const read = (f: HTMLInputElement): number | null => { const v = f.value.trim() === '' ? NaN : Number(f.value); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null; };
    // Locked, Max shows Min's value as it is scrubbed or typed, not only on the release (as the Path tool's).
    minF.addEventListener('input', () => { if (s.scaleLock) maxF.value = minF.value; });
    minF.addEventListener('change', () => {
      const v = read(minF);
      if (v === null) { minF.value = String(this.settings.scaleMin); return; }
      this.set(this.settings.scaleLock ? { scaleMin: v, scaleMax: v } : { scaleMin: v, scaleMax: Math.max(v, this.settings.scaleMax) });
      this.drawPanel();
    });
    maxF.addEventListener('change', () => {
      const v = read(maxF);
      if (v === null) { maxF.value = String(this.settings.scaleMax); return; }
      this.set({ scaleMax: v, scaleMin: Math.min(v, this.settings.scaleMin) });
      this.drawPanel();
    });
    // Its Reset at its end, the Transform's icon, unseen at the default (its room kept, so the rows line up).
    const line = doc.createElement('span');
    line.className = 'fx-path-seed fx-path-spacing';
    const reset = doc.createElement('button');
    reset.type = 'button';
    reset.className = 'fx-field-reset fx-path-row-reset';
    if (this.deps.resetIcon) reset.innerHTML = this.deps.resetIcon; else reset.textContent = '\u21ba';
    reset.setAttribute('aria-label', 'Reset scale');
    reset.title = `Reset scale (${PLACE_DEFAULTS.scaleMin}, ${PLACE_DEFAULTS.scaleMax})`;
    const idle = s.scaleMin === PLACE_DEFAULTS.scaleMin && s.scaleMax === PLACE_DEFAULTS.scaleMax;
    reset.disabled = idle;
    reset.hidden = idle;
    reset.addEventListener('click', () => { this.set({ scaleMin: PLACE_DEFAULTS.scaleMin, scaleMax: PLACE_DEFAULTS.scaleMax }); this.drawPanel(); });
    line.append(box, reset);
    row.append(word, line);
    out.append(row);
    return out;
  }
}
