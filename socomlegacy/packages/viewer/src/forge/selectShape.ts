import type { Camera } from 'three';
import { Vector3 } from 'three';
import { pageSettings } from '../pageStore';

/**
 * How a drag with the Select tool selects, in every mode (the Forge's owner (crispy, OT.R112), 2026-12-13: "right now we
 * have this selection brush by default, it would be nice to also have a selection rectangle select option ... for all the
 * modes"; a browser adaptation, FG.R2 -- the game has no editor):
 *
 * - `brush` (the default, as before): what the pointer passes over while held is taken;
 * - `rect`: a rectangle dragged out on screen, and at its release what lies inside it is taken.
 *
 * Shift adds and Ctrl takes out with either, and a plain drag starts the selection afresh. Each mode keeps its own choice
 * (the Forge's owner (crispy, OT.R112), 2026-12-13: "allow selection options to be different per mode. I may want rect
 * select for object mode, but brush select for geometry"): Object, Geometry (with its layers) and AI Navigation, each
 * kept in this browser and shown in that mode's Select section of Tool Properties and its Select gear (`selectShapeRow`).
 */
export type SelectShape = 'brush' | 'rect';
/** The modes that each keep their own selection settings. */
export type SelectScope = 'object' | 'geometry' | 'ai';

/** The settings' keys, a mode's own under each (`<key>.<scope>`). */
export const SELECT_SHAPE_KEY = 'forge.select.shape';
export const SELECT_PARTIAL_KEY = 'forge.select.partial';
const scoped = (key: string, scope: SelectScope): string => `${key}.${scope}`;
export const SELECT_SHAPES: readonly { shape: SelectShape; label: string; title: string }[] = [
  { shape: 'brush', label: 'Brush', title: 'Brush: a drag selects what the pointer passes over (Shift adds, Ctrl takes out)' },
  { shape: 'rect', label: 'Rectangle', title: 'Rectangle: a drag draws a rectangle; what is inside it at the release is selected (Shift adds, Ctrl takes out)' },
];

/** A mode's stored value, or null where it has none yet. */
const stored = (key: string, scope: SelectScope): string | null => pageSettings.get(scoped(key, scope));
/**
 * Each mode's shape until one is chosen (the Forge's owner (crispy, OT.R112), 2026-12-13: "make rect select default for
 * object mode, and brush select default for geometry mode"; AI Navigation keeps its Brush, as it was).
 */
export const SELECT_SHAPE_DEFAULTS: Readonly<Record<SelectScope, SelectShape>> = { object: 'rect', geometry: 'brush', ai: 'brush' };

const shapes = new Map<SelectScope, SelectShape>();
const partials = new Map<SelectScope, boolean>();
const listeners = new Set<(scope: SelectScope) => void>();
const tell = (scope: SelectScope): void => { for (const l of listeners) l(scope); };

/** A mode's selection shape. */
export function selectShape(scope: SelectScope): SelectShape {
  let v = shapes.get(scope);
  if (!v) {
    const kept = stored(SELECT_SHAPE_KEY, scope);
    v = kept === 'rect' || kept === 'brush' ? kept : SELECT_SHAPE_DEFAULTS[scope];
    shapes.set(scope, v);
  }
  return v;
}

/** A mode's selection shape chosen: kept, and every row showing it drawn again. */
export function setSelectShape(scope: SelectScope, v: SelectShape): void {
  if (v === selectShape(scope)) return;
  shapes.set(scope, v);
  pageSettings.set(scoped(SELECT_SHAPE_KEY, scope), v);
  tell(scope);
}

/**
 * Partial select (the Forge's owner (crispy, OT.R112), 2026-12-13: "allow partial select of objects when doing a rectangle
 * selection ... have it on by default. basically if any of the object overlaps the rectangle selection it should
 * select"): on, a Rectangle takes whatever it touches -- any seen part of a prop, placement, object, face, edge or cell
 * inside it; off, only what lies wholly inside it. Points are whole either way. A mode's own, as its shape is.
 */
export function selectPartial(scope: SelectScope): boolean {
  let v = partials.get(scope);
  if (v === undefined) { v = stored(SELECT_PARTIAL_KEY, scope) !== '0'; partials.set(scope, v); }
  return v;
}

export function setSelectPartial(scope: SelectScope, on: boolean): void {
  if (on === selectPartial(scope)) return;
  partials.set(scope, on);
  pageSettings.set(scoped(SELECT_PARTIAL_KEY, scope), on ? '1' : '0');
  tell(scope);
}

/** Told of each change of a mode's settings (`scope`, or every mode's without); returns the unsubscribe. */
export function onSelectShape(fn: () => void, scope?: SelectScope): () => void {
  const l = (changed: SelectScope): void => { if (!scope || changed === scope) fn(); };
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/**
 * A mode's Select settings: the Selection row (the word, then Brush and Rectangle as tabs, the one in use lit), and under
 * it, while Rectangle is the shape, Partial select's switch. Its Tool Properties and its gear each build one; both follow
 * the mode's one setting. One element (its rows laid out as the panel's own: `display: contents`).
 */
export function selectShapeRow(doc: Document, scope: SelectScope): HTMLElement {
  const wrap = doc.createElement('div');
  wrap.className = 'fx-select-settings';
  wrap.dataset['selectScope'] = scope;
  const row = doc.createElement('div');
  row.className = 'fx-tool-popup-row fx-shape-setting fx-select-shape';
  row.title = 'How a drag selects in this mode: a brush over what it passes, or a rectangle round what it encloses';
  const word = doc.createElement('span');
  word.textContent = 'Selection';
  const tabs = doc.createElement('div');
  tabs.className = 'fx-asset-tabs fx-geo-layer-tabs';
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Selection shape');
  const buttons = SELECT_SHAPES.map((sh) => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.className = 'fx-asset-tab';
    b.setAttribute('role', 'tab');
    b.dataset['selectShape'] = sh.shape;
    b.textContent = sh.label;
    b.title = sh.title;
    b.addEventListener('click', () => { setSelectShape(scope, sh.shape); b.blur(); });
    tabs.append(b);
    return { b, shape: sh.shape };
  });
  const partialRow = doc.createElement('label');
  partialRow.className = 'fx-tool-popup-row fx-shape-setting fx-select-partial';
  partialRow.title = 'Partial select: on, the rectangle takes anything it touches; off, only what lies wholly inside it';
  const box = doc.createElement('input');
  box.type = 'checkbox';
  box.dataset['forgeSetting'] = 'selectPartial';
  box.setAttribute('aria-label', 'Partial select');
  box.addEventListener('change', () => setSelectPartial(scope, box.checked));
  const partialWord = doc.createElement('span');
  partialWord.textContent = 'Partial select';
  partialRow.append(partialWord, box);
  const draw = (): void => {
    const now = selectShape(scope);
    for (const { b, shape: sh } of buttons) { const on = sh === now; b.classList.toggle('is-on', on); b.setAttribute('aria-selected', String(on)); }
    partialRow.hidden = now !== 'rect';
    const p = selectPartial(scope);
    if (box.checked !== p) box.checked = p;
  };
  draw();
  onSelectShape(draw, scope);
  row.append(word, tabs);
  wrap.append(row, partialRow);
  return wrap;
}

/**
 * A thing's place on screen for a Rectangle select: the box round its projected points (client pixels), or null when
 * none is in front of the camera. A point behind the camera makes the box the whole view (it reaches round the screen).
 */
export function screenBoxOf(points: readonly (readonly [number, number, number] | Vector3)[], camera: Camera, view: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>): ScreenRect | null {
  const scratch = new Vector3();
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity, behind = false, any = false;
  for (const p of points) {
    const c = clientOf(p, camera, view, scratch);
    if (!c) { behind = true; continue; }
    any = true;
    left = Math.min(left, c.x); right = Math.max(right, c.x); top = Math.min(top, c.y); bottom = Math.max(bottom, c.y);
  }
  if (!any) return null;
  return behind ? { left: view.left, top: view.top, right: view.left + view.width, bottom: view.top + view.height } : { left, top, right, bottom };
}

/** The part two rectangles share, or null where they do not meet. */
export function rectOverlap(a: ScreenRect, b: ScreenRect): ScreenRect | null {
  const r = { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) };
  return r.left <= r.right && r.top <= r.bottom ? r : null;
}

/** Whether `inner` lies wholly inside `outer`. */
export const rectWithin = (inner: ScreenRect, outer: ScreenRect): boolean =>
  inner.left >= outer.left && inner.right <= outer.right && inner.top >= outer.top && inner.bottom <= outer.bottom;

/** Points over a rectangle to look at, its middle first, then an even grid `n` by `n` (client pixels). */
export function rectSamples(r: ScreenRect, n: number): { x: number; y: number }[] {
  const out = [{ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) out.push({ x: r.left + ((i + 0.5) / n) * (r.right - r.left), y: r.top + ((j + 0.5) / n) * (r.bottom - r.top) });
  return out;
}

/** A rectangle on screen, in client pixels, its corners ordered. */
export interface ScreenRect { left: number; top: number; right: number; bottom: number }

/** The rectangle between two client points, whichever way it was dragged. */
export const screenRectOf = (ax: number, ay: number, bx: number, by: number): ScreenRect =>
  ({ left: Math.min(ax, bx), top: Math.min(ay, by), right: Math.max(ax, bx), bottom: Math.max(ay, by) });

export const inScreenRect = (r: ScreenRect, x: number, y: number): boolean => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;

/**
 * A world point on screen through `camera` (client pixels over `view`, the viewport's box), or null when it is behind
 * the camera or past its far plane.
 */
export function clientOf(p: readonly [number, number, number] | Vector3, camera: Camera, view: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>, scratch = new Vector3()): { x: number; y: number } | null {
  const v = p instanceof Vector3 ? scratch.copy(p) : scratch.set(p[0], p[1], p[2]);
  v.project(camera);
  if (v.z < -1 || v.z > 1) return null;
  return { x: view.left + ((v.x + 1) / 2) * view.width, y: view.top + ((1 - v.y) / 2) * view.height };
}

/** The client point's viewport coordinates (NDC) over `view`. */
export const ndcOfClient = (x: number, y: number, view: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>): [number, number] =>
  [((x - view.left) / Math.max(1, view.width)) * 2 - 1, -((y - view.top) / Math.max(1, view.height)) * 2 + 1];

/** The rectangle drawn while it is dragged out: one box on the page, fixed over the viewport. */
export class SelectMarquee {
  private box: HTMLElement | null = null;
  constructor(private readonly doc: Document) {}

  show(r: ScreenRect): void {
    if (!this.box) {
      this.box = this.doc.createElement('div');
      this.box.className = 'fx-select-rect';
      this.box.setAttribute('aria-hidden', 'true');
      this.doc.body.append(this.box);
    }
    const s = this.box.style;
    s.left = `${Math.round(r.left)}px`;
    s.top = `${Math.round(r.top)}px`;
    s.width = `${Math.round(r.right - r.left)}px`;
    s.height = `${Math.round(r.bottom - r.top)}px`;
    this.box.hidden = false;
  }

  hide(): void { if (this.box) this.box.hidden = true; }

  dispose(): void { this.box?.remove(); this.box = null; }
}
