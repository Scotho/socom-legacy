/**
 * One look for every Forge brush (the Forge's owner (OT.R112), 2026-12-04: "make the scatter brush have the same look and feel as the
 * vertex paint brush ... all brushes should have the same look and feel"; a browser adaptation, FG.R2: an editor's
 * brushes, the game has none): the ring under the pointer, the tip beside it, and the settings' slider rows -- the
 * Vertex brush's, made the shared ones.
 *
 * - **The ring:** a screen-space line `BRUSH_RING_PX` wide whatever the range, over a dark edge so a dark brush still
 *   shows, drawn over the world (no depth test); a dashed variant (white and the colour, every other run) for a channel
 *   that is not a colour (Vertex alpha); a thin inner ring at half the radius where the brush has a falloff.
 * - **The tip:** a line of words just past the pointer (`.fx-paint-tip`), a badge before them naming what the brush lays
 *   (`data-channel`: COLOUR, ALPHA, PAINT, ERASE).
 * - **The rows:** a slider and its value read out beside it, in the settings panel's two columns (`.fx-shape-setting`,
 *   `.fx-shape-num`, `.fx-shape-unit`); a range that spans orders of magnitude on a log scale, as fine near its least as
 *   near its most.
 */
import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, type Object3D } from 'three';
import { Line2NodeMaterial, MeshBasicNodeMaterial } from 'three/webgpu';
import { LineSegments2 } from 'three/examples/jsm/lines/webgpu/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';

/** The ring's width, CSS pixels (the geometry editor's outline's, `OUTLINE_PX`). */
export const BRUSH_RING_PX = 3;
/** The segments round a ring. */
export const BRUSH_RING_SEGMENTS = 64;
/** A slider's steps (a browser adaptation): fine enough that a step is never a jump. */
export const BRUSH_SLIDER_STEPS = 1000;

/** Line segments `pairs` (xyz xyz each), `px` CSS pixels wide whatever the range, drawn over the world unless `depth`. */
export function thickLines(pairs: ArrayLike<number>, color: number, px: number, depth = false, opacity = 1): Object3D {
  const g = new LineSegmentsGeometry();
  g.setPositions(Float32Array.from(pairs));
  const m = new Line2NodeMaterial({ color, linewidth: px, worldUnits: false, transparent: true, opacity, depthTest: depth, depthWrite: false });
  const l = new LineSegments2(g, m);
  l.frustumCulled = false;
  l.renderOrder = 12;
  return l;
}

/**
 * A circle's segments (xyz xyz each) about `centre`, `radius` across, in the plane of the unit vectors `u` and `w`;
 * by default the unit circle in the ground plane (x, z), for an object scaled and turned into place.
 */
export function brushRingPairs(radius = 1, centre: readonly number[] = [0, 0, 0], u: readonly number[] = [1, 0, 0], w: readonly number[] = [0, 0, 1], segments = BRUSH_RING_SEGMENTS): number[] {
  const out: number[] = [];
  const at = (a: number): number[] => [0, 1, 2].map((k) => centre[k]! + u[k]! * Math.cos(a) * radius + w[k]! * Math.sin(a) * radius);
  for (let i = 0; i < segments; i++) out.push(...at((i / segments) * Math.PI * 2), ...at(((i + 1) / segments) * Math.PI * 2));
  return out;
}

/**
 * The brush's ring from `pairs` (`brushRingPairs`): the dark edge, then the colour -- solid, or `dashed` (white and the
 * colour, every other run of four segments) -- and the falloff's thin inner ring (`inner`, the pairs at half the
 * radius) where there is one.
 */
export function brushRing(pairs: readonly number[], colour: number, opts: { dashed?: boolean; inner?: readonly number[] | null; bold?: boolean } = {}): Group {
  const g = new Group();
  // Bold: the value being changed (Shift + middle drag's radius) drawn heavier.
  const px = BRUSH_RING_PX + (opts.bold ? BRUSH_BOLD_EXTRA_PX : 0);
  g.add(thickLines(pairs, 0x000000, px + 2, false, 0.6));
  if (!opts.dashed) g.add(thickLines(pairs, colour, px + 1, false, 1));
  else {
    const even: number[] = [], odd: number[] = [];
    for (let i = 0; i < pairs.length / 6; i++) (Math.floor(i / 4) % 2 ? odd : even).push(...pairs.slice(i * 6, i * 6 + 6));
    g.add(thickLines(even, 0xffffff, BRUSH_RING_PX + 1, false, 1));
    g.add(thickLines(odd, colour, BRUSH_RING_PX + 1, false, 1));
  }
  if (opts.inner) g.add(thickLines(opts.inner, colour, 1, false, 0.6));
  g.renderOrder = 20;
  return g;
}

/** How much heavier a brush mark being changed is drawn (CSS pixels; a browser adaptation). */
const BRUSH_BOLD_EXTRA_PX = 2;

/**
 * The sculpt brush's strength mark (the Forge's owner (crispy, OT.R112), 2026-12-07: "i thougt the line length sticking out of the normal was
 * the strength"): its segments as the ring is drawn -- a dark edge, the colour -- heavier while the strength is changed.
 */
export function brushStick(pairs: readonly number[], colour: number, bold = false): Group {
  const g = new Group();
  const px = BRUSH_RING_PX + (bold ? BRUSH_BOLD_EXTRA_PX : 0);
  g.add(thickLines(pairs, 0x000000, px + 2, false, 0.6));
  g.add(thickLines(pairs, colour, px + 1, false, 1));
  g.renderOrder = 20;
  return g;
}

/**
 * The vertex brush's fill: a disc of `radius` about `centre` in the plane of `u` and `w`, the colour being painted, as
 * solid as the brush is strong (`opacity`) -- its strength seen on the brush.
 */
export function brushDisc(centre: readonly number[], u: readonly number[], w: readonly number[], radius: number, colour: number, opacity: number, segments = BRUSH_RING_SEGMENTS): Mesh {
  const pos = new Float32Array((segments + 1) * 3);
  pos.set(centre.slice(0, 3), 0);
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    for (let k = 0; k < 3; k++) pos[(i + 1) * 3 + k] = centre[k]! + u[k]! * Math.cos(a) * radius + w[k]! * Math.sin(a) * radius;
  }
  const index: number[] = [];
  for (let i = 0; i < segments; i++) index.push(0, i + 1, ((i + 1) % segments) + 1);
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setIndex(index);
  const mat = new MeshBasicNodeMaterial({ color: colour, transparent: true, opacity, depthTest: false, depthWrite: false, side: DoubleSide });
  const mesh = new Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 19;
  return mesh;
}

/** What a brush's tip badge says. */
export type BrushBadge = 'COLOUR' | 'ALPHA' | 'PAINT' | 'ERASE' | 'PLACE';

/** The tip beside the pointer: one per brush, made on its first showing. */
export class PaintTip {
  private el: HTMLElement | null = null;
  constructor(private readonly doc: Document) {}
  /** `text` just past the client point `at`, its badge before it; null text (or no point) hides it. */
  show(text: string | null, at: { x: number; y: number } | null, badge?: BrushBadge): void {
    if (!text || !at) { if (this.el) this.el.hidden = true; return; }
    if (!this.el) {
      this.el = this.doc.createElement('div');
      this.el.className = 'fx-paint-tip';
      this.doc.body.append(this.el);
    }
    this.el.hidden = false;
    this.el.textContent = text;
    if (badge) this.el.dataset['channel'] = badge; else delete this.el.dataset['channel'];
    this.el.style.left = `${Math.round(at.x + 18)}px`;
    this.el.style.top = `${Math.round(at.y + 18)}px`;
  }
  hide(): void { this.show(null, null); }
}

/** A slider's scale: a value from the slider's step (0 .. `BRUSH_SLIDER_STEPS`) and back. */
export interface SliderScale { value(step: number): number; step(value: number): number }

/** Rounded as a brush's values read: tenths under 10, whole numbers above. */
export const brushRound = (v: number): number => (Math.abs(v) < 10 ? Math.round(v * 10) / 10 : Math.round(v));

/** `min` .. `max` on a log scale (`min` above 0): as fine at the least as at the most. */
export function logScale(min: number, max: number): SliderScale {
  const span = Math.log(max / min);
  return {
    value: (t) => brushRound(min * Math.exp((t / BRUSH_SLIDER_STEPS) * span)),
    step: (v) => Math.round((Math.log(Math.min(max, Math.max(min, v)) / min) / span) * BRUSH_SLIDER_STEPS),
  };
}

/** `min` .. `max` evenly, each value a multiple of `by` from `min`. */
export function linearScale(min: number, max: number, by = 1): SliderScale {
  return {
    value: (t) => Math.round((min + (t / BRUSH_SLIDER_STEPS) * (max - min)) / by) * by,
    step: (v) => Math.round(((Math.min(max, Math.max(min, v)) - min) / (max - min)) * BRUSH_SLIDER_STEPS),
  };
}

/** 0 .. `max` on a square scale: fine near 0 (a spacing of a few units), coarse near the most. */
export function squareScale(max: number): SliderScale {
  return {
    value: (t) => brushRound(max * (t / BRUSH_SLIDER_STEPS) ** 2),
    step: (v) => Math.round(Math.sqrt(Math.min(max, Math.max(0, v)) / max) * BRUSH_SLIDER_STEPS),
  };
}

/**
 * A setting's row as the Vertex brush's: its word, then a slider and the value read out beside it (`unit` after it).
 * `set` is told each value the slider passes.
 */
export function brushSliderRow(doc: Document, o: { label: string; note: string; scale: SliderScale; value: number; unit?: string; set: (v: number) => void }): HTMLElement {
  const row = doc.createElement('label');
  row.className = 'fx-tool-popup-row fx-shape-setting';
  row.title = o.note;
  const word = doc.createElement('span');
  word.textContent = o.label;
  const wrap = doc.createElement('span');
  wrap.className = 'fx-shape-num';
  const range = doc.createElement('input');
  range.type = 'range';
  range.min = '0'; range.max = String(BRUSH_SLIDER_STEPS); range.step = '1';
  range.value = String(o.scale.step(o.value));
  range.setAttribute('aria-label', o.label);
  const read = doc.createElement('span');
  read.className = 'fx-shape-unit';
  const say = (v: number): void => { read.textContent = `${brushRound(v)}${o.unit ? ` ${o.unit}` : ''}`; };
  say(o.value);
  range.addEventListener('input', () => { const v = o.scale.value(Number(range.value)); say(v); o.set(v); });
  wrap.append(range, read);
  row.append(word, wrap);
  return row;
}
