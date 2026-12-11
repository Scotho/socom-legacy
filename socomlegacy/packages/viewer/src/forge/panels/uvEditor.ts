import { pageSettings } from '../../pageStore';
import { forgeEl } from '../shell/panel';
import type { UvEditorView } from '../geometry/editor';

/**
 * The UV Editor (the Forge's owner (OT.R112), 2026-12-01: "a mini 2d uv editor ... a fast texture tool ... a button that opens a new texture
 * tool panel"; then "add rotating, scaling, also draw a grid ... for scaling allow dragging from any end"; a browser
 * adaptation, FG.R2 -- the game has no editor): the selected faces' texture drawn flat, their uvs over it, in a window of
 * its own beside the viewport. Every gesture is one edit (one undo step), shown live while it is dragged:
 * - **drag a rectangle** on the texture: the faces fitted to fill it (`fitToRect`; Treat as one: together, else each face);
 * - **drag inside the selection's box**: the faces slid across the texture (`moveUvs`);
 * - **drag a handle** of the box -- a corner or an edge's middle -- to scale, the opposite side held (Shift on a corner:
 *   both axes alike); **drag the round handle** above it to turn about the box's centre (the snap's 15 degree steps while
 *   snapping, Shift free) (`transformUvs`);
 * - **Fit to texture**: the rectangle the whole texture, 0..1;
 * - **Snap**: corners, slides and handles on a step of the texture (a half to a sixty-fourth, or a texel);
 * - **pan** with the middle or right button, **zoom** with the wheel, **Frame** (F) the texture and the faces in view.
 * The grid: the snap step's lines, each copy of the texture's edge darker and named by its place (u, v), the u axis red
 * and the v axis green. The view is the texture at its own proportions ("display" space: u across, v times the
 * texture's height over its width up), so a turn turns it on the faces without a skew; each gesture is handed on in the
 * texture's 0..1 (`uv`).
 */
export interface UvEditorHooks {
  view(): UvEditorView | null;
  /** A texture's decoded texels (row 0 at v = 0); null where the map has none. */
  image(name: string | null): { width: number; height: number; data: Uint8Array } | null;
  fit(rect: Rect, together: boolean): void;
  previewFit(rect: Rect | null, together: boolean): void;
  move(du: number, dv: number): void;
  previewMove(delta: readonly [number, number] | null): void;
  /** `uv' = A uv + t`, `A` row by row: one edit named `label`. */
  transform(A: Affine, t: readonly [number, number], label: string): void;
  previewTransform(x: { A: Affine; t: readonly [number, number] } | null): void;
}

export type Rect = readonly [number, number, number, number];
export type Affine = readonly [number, number, number, number];
type P = [number, number];

export interface UvEditor {
  root: HTMLElement;
  /** Drawn again from the selection (the selection or the geometry changed). */
  refresh(): void;
  /** The texture and the faces framed in view. */
  frame(): void;
  dispose(): void;
}

/** The UV Editor's panel id in the docks (`../shell/dockShell`). */
export const UV_EDITOR_PANEL = 'uv-editor';
const SNAP_KEY = 'forge.uvEditor.snap';
/** The texture fields' column: its width kept, its width at first, its least, and the least the canvas keeps beside it (px). */
const SIDE_KEY = 'forge.uvEditor.sideWidth';
export const UV_SIDE_DEFAULT_PX = 380;
const UV_SIDE_MIN_PX = 260;
const UV_STAGE_MIN_PX = 160;
const TREAT_AS_ONE_KEY = 'forge.texture.treatAsOne';             // shared with the Inspector's Modify Texture
/** The snap steps offered, the texture's 0..1 a copy ('texel' one texel of it; '0' none). */
export const UV_SNAP_STEPS: readonly [string, string][] = [
  ['0', 'Off'], ['0.5', '1/2'], ['0.25', '1/4'], ['0.125', '1/8'], ['0.0625', '1/16'], ['0.03125', '1/32'], ['0.015625', '1/64'], ['texel', 'Texel'],
];
/** A turn's step while snapping, degrees. */
export const UV_TURN_STEP = 15;
/** A drag shorter than this, in CSS pixels, is a click (nothing done). */
const CLICK_PX = 3;
/** The least screen pixels between two grid lines drawn; a copy's name drawn where a copy is this wide. */
const GRID_MIN_PX = 6;
const LABEL_MIN_PX = 44;
/** The handles: their half size and how near a press takes one (CSS pixels); the turn handle's distance above the box. */
const HANDLE_PX = 4;
const HANDLE_PICK_PX = 8;
const TURN_HANDLE_PX = 26;

/** `v` on the nearest multiple of `step` (`step` 0: as it is). */
export function snapTo(v: number, step: number): number {
  return step > 0 ? Math.round(v / step) * step : v;
}

/** Whether `p` lies inside polygon `poly` (even-odd). */
export function insidePoly(p: readonly [number, number], poly: readonly (readonly [number, number])[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!, [xj, yj] = poly[j]!;
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The view: `scale` screen pixels a unit, `centre` the point at the canvas's middle; x right, y up. */
export interface UvCamera { scale: number; centre: [number, number] }
export const toScreen = (c: UvCamera, w: number, h: number, u: number, v: number): [number, number] =>
  [w / 2 + (u - c.centre[0]) * c.scale, h / 2 - (v - c.centre[1]) * c.scale];
export const toUv = (c: UvCamera, w: number, h: number, x: number, y: number): [number, number] =>
  [c.centre[0] + (x - w / 2) / c.scale, c.centre[1] - (y - h / 2) / c.scale];

/** The camera framing one copy (0..1 across, 0..`aspect` up) and every polygon, with a margin, in a `w` by `h` canvas. */
export function framed(polys: readonly (readonly [number, number])[][], w: number, h: number, aspect = 1): UvCamera {
  let u0 = 0, v0 = 0, u1 = 1, v1 = aspect;
  for (const p of polys) for (const [u, v] of p) { u0 = Math.min(u0, u); v0 = Math.min(v0, v); u1 = Math.max(u1, u); v1 = Math.max(v1, v); }
  const pad = 0.1 * Math.max(u1 - u0, v1 - v0);
  const scale = Math.max(1, Math.min((w || 1) / (u1 - u0 + 2 * pad), (h || 1) / (v1 - v0 + 2 * pad)));
  return { scale, centre: [(u0 + u1) / 2, (v0 + v1) / 2] };
}

/**
 * A 2D transform drawn in display space (`d' = M d + td`, the texture at its proportions, `aspect` its height over its
 * width) as the same transform on the texture's 0..1: `v = d.y / aspect`.
 */
export function displayToUv(M: Affine, td: readonly [number, number], aspect: number): { A: Affine; t: [number, number] } {
  return { A: [M[0], M[1] * aspect, M[2] / aspect, M[3]], t: [td[0], td[1] / aspect] };
}

/** A scale about `anchor` by `sx`, `sy`, and a turn of `deg` degrees (anticlockwise, y up) about `centre`, as `M`, `td`. */
export function scaleAbout(anchor: P, sx: number, sy: number): { M: Affine; td: P } {
  return { M: [sx, 0, 0, sy], td: [anchor[0] - sx * anchor[0], anchor[1] - sy * anchor[1]] };
}
export function turnAbout(centre: P, deg: number): { M: Affine; td: P } {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return { M: [c, -s, s, c], td: [centre[0] - (c * centre[0] - s * centre[1]), centre[1] - (s * centre[0] + c * centre[1])] };
}

/** The selection box's handles: the corners and the edges' middles, each with the side it moves (-1, 0 or 1 an axis). */
export const UV_HANDLES: readonly { id: string; sx: -1 | 0 | 1; sy: -1 | 0 | 1; cursor: string }[] = [
  { id: 'nw', sx: -1, sy: 1, cursor: 'nwse-resize' }, { id: 'n', sx: 0, sy: 1, cursor: 'ns-resize' }, { id: 'ne', sx: 1, sy: 1, cursor: 'nesw-resize' },
  { id: 'e', sx: 1, sy: 0, cursor: 'ew-resize' }, { id: 'se', sx: 1, sy: -1, cursor: 'nwse-resize' }, { id: 's', sx: 0, sy: -1, cursor: 'ns-resize' },
  { id: 'sw', sx: -1, sy: -1, cursor: 'nesw-resize' }, { id: 'w', sx: -1, sy: 0, cursor: 'ew-resize' },
];

/**
 * `side`: the Inspector's texturing sections (Texture State, Modify Texture; the Forge's owner (OT.R112), 2026-12-01: "add all the modify
 * texture fields inside the uv editor as well, it should be the same thing"), drawn in a column beside the canvas;
 * `refreshSide` reads them again with the canvas.
 */
export function buildUvEditor(doc: Document, hooks: UvEditorHooks, side: HTMLElement[] = [], refreshSide?: () => void): UvEditor {
  const root = forgeEl(doc, 'div', 'fx-uv-editor');
  /* ---------- the toolbar ---------- */
  const bar = forgeEl(doc, 'div', 'fx-uv-bar');
  const button = (label: string, title: string, press: () => void): HTMLButtonElement => {
    const b = forgeEl(doc, 'button', 'fx-tool fx-uv-btn', label) as HTMLButtonElement;
    b.type = 'button';
    b.title = title;
    b.addEventListener('click', () => { press(); b.blur(); });
    return b;
  };
  const fitAll = button('Fit to texture', 'Fit the selected faces to the whole texture, once across (Treat as one: together)', () => {
    hooks.fit([0, 0, 1, 1], treat.checked);
    draw();
  });
  const frameBtn = button('Frame', 'Frame the texture and the selected faces (F)', () => frame());
  const treat = forgeEl(doc, 'input', 'fx-uv-treat') as HTMLInputElement;
  treat.type = 'checkbox';
  treat.checked = pageSettings.get(TREAT_AS_ONE_KEY) === '1';
  treat.addEventListener('change', () => { pageSettings.set(TREAT_AS_ONE_KEY, treat.checked ? '1' : '0'); treat.blur(); });
  const treatLabel = forgeEl(doc, 'label', 'fx-toggle fx-uv-toggle');
  treatLabel.append(treat, forgeEl(doc, 'span', '', 'Treat as one'));
  treatLabel.title = 'A rectangle fits the selected faces as one surface; off, each face fills it on its own';
  const snapSel = forgeEl(doc, 'select', 'fx-select fx-uv-snap') as HTMLSelectElement;
  for (const [v, w] of UV_SNAP_STEPS) { const o = forgeEl(doc, 'option', '', w) as HTMLOptionElement; o.value = v; snapSel.append(o); }
  snapSel.value = UV_SNAP_STEPS.some(([v]) => v === pageSettings.get(SNAP_KEY)) ? pageSettings.get(SNAP_KEY)! : '0.125';
  snapSel.setAttribute('aria-label', 'Snap');
  snapSel.title = `Snap: rectangles, slides and handles on this step of the texture; turns by ${UV_TURN_STEP}° (Shift: free)`;
  snapSel.addEventListener('change', () => { pageSettings.set(SNAP_KEY, snapSel.value); draw(); });
  const snapLabel = forgeEl(doc, 'label', 'fx-uv-field');
  snapLabel.append(forgeEl(doc, 'span', 'fx-dim', 'Snap'), snapSel);
  bar.append(fitAll, treatLabel, snapLabel, frameBtn);
  /* ---------- the canvas ---------- */
  const stage = forgeEl(doc, 'div', 'fx-uv-stage');
  const canvas = forgeEl(doc, 'canvas', 'fx-uv-canvas') as HTMLCanvasElement;
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', 'UV Editor: drag a rectangle to fit the selected faces into it, drag inside their box to move them, its handles to scale or turn them');
  stage.append(canvas);
  const main = forgeEl(doc, 'div', 'fx-uv-main');
  main.append(stage);
  if (side.length) {
    const column = forgeEl(doc, 'div', 'fx-uv-side fx-inspector');
    column.append(...side);
    // Its width the viewer's (the Forge's owner (OT.R112), 2026-12-01: "make inspector in the uv editor resizable ... the controls feel
    // squished"): a sash between the canvas and it, dragged or stepped with the arrow keys; kept in this browser.
    const kept = Number(pageSettings.get(SIDE_KEY));
    const setWidth = (px: number): number => {
      const room = main.clientWidth > 0 ? main.clientWidth - UV_STAGE_MIN_PX : Infinity;
      const w = Math.round(Math.max(UV_SIDE_MIN_PX, Math.min(room, px)));
      column.style.flexBasis = `${w}px`;
      return w;
    };
    setWidth(Number.isFinite(kept) && kept > 0 ? kept : UV_SIDE_DEFAULT_PX);
    const sash = forgeEl(doc, 'div', 'fx-uv-sash');
    sash.setAttribute('role', 'separator');
    sash.setAttribute('aria-orientation', 'vertical');
    sash.setAttribute('aria-label', 'Resize the texture fields: drag, or the arrow keys');
    sash.tabIndex = 0;
    sash.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const x0 = e.clientX, w0 = column.getBoundingClientRect().width;
      try { sash.setPointerCapture(e.pointerId); } catch { /* the sash still hears it */ }
      sash.classList.add('is-resizing');
      const move = (ev: PointerEvent): void => { setWidth(w0 - (ev.clientX - x0)); draw(); };
      const up = (): void => {
        sash.removeEventListener('pointermove', move);
        sash.classList.remove('is-resizing');
        pageSettings.set(SIDE_KEY, String(Math.round(column.getBoundingClientRect().width)));
      };
      sash.addEventListener('pointermove', move);
      sash.addEventListener('pointerup', up, { once: true });
      sash.addEventListener('pointercancel', up, { once: true });
    });
    sash.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const step = (e.shiftKey ? 40 : 10) * (e.key === 'ArrowLeft' ? 1 : -1);
      pageSettings.set(SIDE_KEY, String(setWidth(column.getBoundingClientRect().width + step)));
      draw();
    });
    main.append(sash, column);
  }
  const status = forgeEl(doc, 'div', 'fx-uv-status');
  const help = forgeEl(doc, 'div', 'fx-uv-help', 'Drag a rectangle: fit · Inside the box: move · Square handles: scale (Shift: even) · Round handle: rotate (Shift: free) · Middle or right drag: pan · Wheel: zoom · F: frame');
  root.append(bar, main, status, help);

  let cam: UvCamera | null = null;
  let view: UvEditorView | null = null;
  /** The texture's height over its width: display space's v scale (1 with no texture). */
  const aspect = (): number => (view?.size && view.size[0] > 0 ? view.size[1] / view.size[0] : 1);
  const disp = (p: readonly [number, number]): P => [p[0], p[1] * aspect()];
  const uvOf = (d: readonly [number, number]): P => [d[0], d[1] / aspect()];
  const polysD = (): P[][] => (view?.polys ?? []).map((p) => p.map(disp));
  /** The selection's box in display space, or null with nothing. */
  const box = (): [number, number, number, number] | null => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of polysD()) for (const [x, y] of p) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return Number.isFinite(x0) ? [x0, y0, x1, y1] : null;
  };
  /** The textures drawn once each (a canvas of their texels, rows turned over), by name. */
  const pictures = new Map<string, HTMLCanvasElement | null>();
  const pictureOf = (name: string | null): HTMLCanvasElement | null => {
    if (!name) return null;
    if (pictures.has(name)) return pictures.get(name)!;
    const img = hooks.image(name);
    let c: HTMLCanvasElement | null = null;
    if (img) {
      c = doc.createElement('canvas');
      c.width = img.width; c.height = img.height;
      const g = c.getContext('2d');
      if (g) {
        const data = g.createImageData(img.width, img.height);
        // Row 0 of the texels is v = 0, the picture's foot: turned over into the canvas's top-down rows.
        for (let y = 0; y < img.height; y++) data.data.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), (img.height - 1 - y) * img.width * 4);
        g.putImageData(data, 0, 0);
      } else c = null;
    }
    pictures.set(name, c);
    return c;
  };
  /** The snap step in display space, x and y (0 none). */
  const stepD = (): P => {
    const a = aspect();
    if (snapSel.value === 'texel') return view?.size ? [1 / view.size[0], a / view.size[1]] : [0, 0];
    const s = Number(snapSel.value) || 0;
    return [s, s * a];
  };
  const snapD = (p: P): P => { const [sx, sy] = stepD(); return [snapTo(p[0], sx), snapTo(p[1], sy)]; };
  const snapping = (): boolean => snapSel.value !== '0';
  /** The window the editor is in now: the page's, or a popped-out window's (`../shell/dockShell` `popOut`). */
  const view_ = (): Window | null => root.ownerDocument.defaultView;
  const css = (name: string, fallback: string): string => (view_()?.getComputedStyle(root).getPropertyValue(name).trim() || fallback);

  type Drag =
    | { kind: 'pan'; x: number; y: number; centre: P }
    | { kind: 'rect'; x: number; y: number; from: P; to: P }
    | { kind: 'move'; x: number; y: number; from: P; to: P }
    | { kind: 'scale'; x: number; y: number; handle: (typeof UV_HANDLES)[number]; anchor: P; start: P; last: { M: Affine; td: P } | null }
    | { kind: 'rotate'; x: number; y: number; centre: P; start: number; deg: number };
  let drag: Drag | null = null;

  function size(): { w: number; h: number } {
    const w = stage.clientWidth, h = stage.clientHeight;
    const dpr = view_()?.devicePixelRatio ?? 1;
    watchSize();
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    return { w, h };
  }
  /** The handles' places on screen for box `b`: the eight, and the turn handle with the edge middle it hangs from. */
  const handlesOn = (b: [number, number, number, number], w: number, h: number): { pts: P[]; turn: P; stem: P } => {
    const mid = (s: -1 | 0 | 1, lo: number, hi: number): number => (s < 0 ? lo : s > 0 ? hi : (lo + hi) / 2);
    const pts = UV_HANDLES.map((hd) => toScreen(cam!, w, h, mid(hd.sx, b[0], b[2]), mid(hd.sy, b[1], b[3])));
    const stem = toScreen(cam!, w, h, (b[0] + b[2]) / 2, b[3]);
    return { pts, turn: [stem[0], stem[1] - TURN_HANDLE_PX], stem };
  };

  function draw(): void {
    view = hooks.view();
    const tex = view?.texture ?? null;
    status.textContent = !view ? 'Select faces (or objects) in Geometry mode to see and edit their texture coordinates'
      : `${view.polys.length} face${view.polys.length === 1 ? '' : 's'} · ${view.mixed ? 'mixed textures' : tex ? `${tex}${view.size ? ` (${view.size[0]}×${view.size[1]})` : ''}` : 'no texture'}`;
    fitAll.disabled = !view;
    const { w, h } = size();
    const g = canvas.getContext('2d');
    if (!g || !w || !h) return;
    const a = aspect();
    cam ??= framed(polysD(), w, h, a);
    const dpr = canvas.width / w;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = css('--fx-bg', '#1b1d20');
    g.fillRect(0, 0, w, h);
    const S = (x: number, y: number): P => toScreen(cam!, w, h, x, y);
    const [xa, ya] = toUv(cam, w, h, 0, h), [xb, yb] = toUv(cam, w, h, w, 0);
    // Every copy of the texture in view (at most a few dozen a side).
    const i0 = Math.max(Math.floor(xa), -32), i1 = Math.min(Math.floor(xb), 32), j0 = Math.max(Math.floor(ya / a), -32), j1 = Math.min(Math.floor(yb / a), 32);
    const pic = pictureOf(tex);
    g.imageSmoothingEnabled = cam.scale / Math.max(1, view?.size?.[0] ?? 1) < 4;   // texels drawn as squares close up
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const [x0, y1] = S(i, j * a), [x1, y0] = S(i + 1, (j + 1) * a);
      if (pic) g.drawImage(pic, x0, y0, x1 - x0, y1 - y0);
      else { g.fillStyle = (i + j) % 2 ? '#8a8c90' : '#7c7e82'; g.fillRect(x0, y0, x1 - x0, y1 - y0); }
    }
    const line = (x0: number, y0: number, x1: number, y1: number): void => { g.moveTo(x0, y0); g.lineTo(x1, y1); };
    const px = (v: number): number => Math.round(v) + 0.5;
    // The snap grid's lines, where they are far enough apart to read.
    const [sx, sy] = stepD();
    if (sx > 0 && sy > 0 && sx * cam.scale >= GRID_MIN_PX && sy * cam.scale >= GRID_MIN_PX) {
      g.strokeStyle = 'rgba(255,255,255,0.16)';
      g.lineWidth = 1;
      g.beginPath();
      for (let x = Math.ceil(xa / sx) * sx; x <= xb; x += sx) { const [X] = S(x, 0); line(px(X), 0, px(X), h); }
      for (let y = Math.ceil(ya / sy) * sy; y <= yb; y += sy) { const [, Y] = S(0, y); line(0, px(Y), w, px(Y)); }
      g.stroke();
    }
    // Each copy's edge, darker.
    g.strokeStyle = 'rgba(0,0,0,0.6)';
    g.lineWidth = 2;
    g.beginPath();
    for (let i = i0; i <= i1 + 1; i++) { const [X] = S(i, 0); line(Math.round(X), 0, Math.round(X), h); }
    for (let j = j0; j <= j1 + 1; j++) { const [, Y] = S(0, j * a); line(0, Math.round(Y), w, Math.round(Y)); }
    g.stroke();
    // The axes: u red (v = 0), v green (u = 0).
    g.lineWidth = 2;
    { const [, Y] = S(0, 0); g.strokeStyle = '#d23a3a'; g.beginPath(); line(0, Math.round(Y), w, Math.round(Y)); g.stroke(); }
    { const [X] = S(0, 0); g.strokeStyle = '#3ab04a'; g.beginPath(); line(Math.round(X), 0, Math.round(X), h); g.stroke(); }
    // Each copy named by its place, at its top left.
    if (cam.scale >= LABEL_MIN_PX && cam.scale * a >= 24) {
      g.font = '11px ui-monospace, monospace';
      g.textBaseline = 'top';
      g.lineWidth = 3;
      g.strokeStyle = 'rgba(0,0,0,0.75)';
      g.fillStyle = '#ffffff';
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const [X, Y] = S(i, (j + 1) * a);
        g.strokeText(`${i},${j}`, X + 4, Y + 4);
        g.fillText(`${i},${j}`, X + 4, Y + 4);
      }
    }
    // The faces' uvs.
    const gold = css('--fx-gold', '#e0b44c');
    g.lineWidth = 1;
    for (const poly of polysD()) {
      if (poly.length < 2) continue;
      g.beginPath();
      poly.forEach(([x, y], k) => { const [X, Y] = S(x, y); if (k) g.lineTo(X, Y); else g.moveTo(X, Y); });
      g.closePath();
      g.globalAlpha = 0.2; g.fillStyle = '#ffffff'; g.fill();
      g.globalAlpha = 1; g.strokeStyle = gold; g.stroke();
    }
    // The selection's box and its handles.
    const b = box();
    if (b) {
      const [x0, y1] = S(b[0], b[1]), [x1, y0] = S(b[2], b[3]);
      g.strokeStyle = '#ffe600';
      g.lineWidth = 2;
      g.strokeRect(x0, y0, x1 - x0, y1 - y0);
      const hs = handlesOn(b, w, h);
      g.beginPath(); line(hs.stem[0], hs.stem[1], hs.turn[0], hs.turn[1]); g.stroke();
      g.fillStyle = '#ffe600';
      g.strokeStyle = 'rgba(0,0,0,0.8)';
      g.lineWidth = 1;
      for (const [X, Y] of hs.pts) { g.fillRect(X - HANDLE_PX, Y - HANDLE_PX, 2 * HANDLE_PX, 2 * HANDLE_PX); g.strokeRect(X - HANDLE_PX + 0.5, Y - HANDLE_PX + 0.5, 2 * HANDLE_PX - 1, 2 * HANDLE_PX - 1); }
      g.beginPath(); g.arc(hs.turn[0], hs.turn[1], HANDLE_PX + 1, 0, Math.PI * 2); g.fill(); g.stroke();
    }
    // The rectangle being dragged; the turn being made.
    if (drag?.kind === 'rect') {
      const [X0, Y0] = S(drag.from[0], drag.from[1]), [X1, Y1] = S(drag.to[0], drag.to[1]);
      g.setLineDash([5, 4]);
      g.strokeStyle = '#ffffff';
      g.lineWidth = 1.5;
      g.strokeRect(Math.min(X0, X1), Math.min(Y0, Y1), Math.abs(X1 - X0), Math.abs(Y1 - Y0));
      g.setLineDash([]);
    }
    if (drag?.kind === 'rotate') {
      const [X, Y] = S(drag.centre[0], drag.centre[1]);
      g.font = '12px ui-monospace, monospace';
      g.textBaseline = 'bottom';
      g.lineWidth = 3;
      g.strokeStyle = 'rgba(0,0,0,0.75)';
      g.fillStyle = '#ffe600';
      const words = `${Math.round(drag.deg * 10) / 10}°`;
      g.strokeText(words, X + 8, Y - 8);
      g.fillText(words, X + 8, Y - 8);
    }
  }

  function frame(): void {
    view = hooks.view();
    const { w, h } = size();
    cam = framed(polysD(), w, h, aspect());
    draw();
  }

  /* ---------- the gestures ---------- */
  const local = (e: MouseEvent): P => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const at = (e: MouseEvent): P => { const { w, h } = size(); const [x, y] = local(e); return toUv(cam ?? { scale: 100, centre: [0.5, 0.5] }, w, h, x, y); };
  /** What a press at `e` would take: a handle, the turn handle, the inside of the box, or nothing. */
  const hitOf = (e: MouseEvent): { kind: 'scale'; handle: (typeof UV_HANDLES)[number] } | { kind: 'rotate' } | { kind: 'move' } | null => {
    const b = box();
    if (!b || !cam) return null;
    const { w, h } = size();
    const [x, y] = local(e);
    const hs = handlesOn(b, w, h);
    if (Math.hypot(x - hs.turn[0], y - hs.turn[1]) <= HANDLE_PICK_PX) return { kind: 'rotate' };
    let best = -1, bestD = HANDLE_PICK_PX;
    hs.pts.forEach(([X, Y], k) => { const d = Math.max(Math.abs(x - X), Math.abs(y - Y)); if (d <= bestD) { bestD = d; best = k; } });
    if (best >= 0) return { kind: 'scale', handle: UV_HANDLES[best]! };
    const p = at(e);
    return p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3] ? { kind: 'move' } : null;
  };
  const far = (d: { x: number; y: number }, e: MouseEvent): boolean => Math.hypot(e.clientX - d.x, e.clientY - d.y) >= CLICK_PX;
  const rectUv = (d: { from: P; to: P }): Rect => { const a0 = uvOf(d.from), a1 = uvOf(d.to); return [a0[0], a0[1], a1[0], a1[1]]; };
  const okRect = (r: Rect): boolean => Math.abs(r[2] - r[0]) > 1e-6 && Math.abs(r[3] - r[1]) > 1e-6;
  const cancel = (): void => {
    const d = drag;
    drag = null;
    if (d?.kind === 'rect') hooks.previewFit(null, treat.checked);
    if (d?.kind === 'move') hooks.previewMove(null);
    if (d?.kind === 'scale' || d?.kind === 'rotate') hooks.previewTransform(null);
    draw();
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (drag) return;
    canvas.focus();
    view = hooks.view();
    const p = at(e);
    if (e.button === 1 || e.button === 2) {
      drag = { kind: 'pan', x: e.clientX, y: e.clientY, centre: [...(cam?.centre ?? [0.5, 0.5])] as P };
    } else if (e.button === 0 && view) {
      const hit = hitOf(e);
      const b = box()!;
      if (hit?.kind === 'scale') {
        const hd = hit.handle;
        const anchor: P = [hd.sx < 0 ? b[2] : hd.sx > 0 ? b[0] : (b[0] + b[2]) / 2, hd.sy < 0 ? b[3] : hd.sy > 0 ? b[1] : (b[1] + b[3]) / 2];
        const start: P = [hd.sx < 0 ? b[0] : hd.sx > 0 ? b[2] : anchor[0], hd.sy < 0 ? b[1] : hd.sy > 0 ? b[3] : anchor[1]];
        drag = { kind: 'scale', x: e.clientX, y: e.clientY, handle: hd, anchor, start, last: null };
      } else if (hit?.kind === 'rotate') {
        const centre: P = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
        drag = { kind: 'rotate', x: e.clientX, y: e.clientY, centre, start: Math.atan2(p[1] - centre[1], p[0] - centre[0]), deg: 0 };
      } else if (hit?.kind === 'move') {
        drag = { kind: 'move', x: e.clientX, y: e.clientY, from: p, to: p };
      } else {
        drag = { kind: 'rect', x: e.clientX, y: e.clientY, from: snapD(p), to: snapD(p) };
      }
    } else return;
    e.preventDefault();
    const id = (e as Partial<PointerEvent>).pointerId;
    if (id !== undefined) { try { canvas.setPointerCapture(id); } catch { /* the canvas still hears it */ } }
  });
  canvas.addEventListener('pointermove', (e) => {
    const d = drag;
    if (!d) {
      // The cursor says what a press would do.
      const hit = hitOf(e);
      canvas.style.cursor = !hit ? 'crosshair' : hit.kind === 'scale' ? hit.handle.cursor : hit.kind === 'rotate' ? 'grab' : 'move';
      return;
    }
    if (d.kind === 'pan') {
      if (!cam) return;
      cam.centre = [d.centre[0] - (e.clientX - d.x) / cam.scale, d.centre[1] + (e.clientY - d.y) / cam.scale];
      draw();
      return;
    }
    if (!far(d, e)) return;
    const p = at(e);
    const a = aspect();
    if (d.kind === 'rect') {
      d.to = snapD(p);
      const r = rectUv(d);
      if (okRect(r)) hooks.previewFit(r, treat.checked);
    } else if (d.kind === 'move') {
      const [sx, sy] = stepD();
      d.to = [d.from[0] + snapTo(p[0] - d.from[0], sx), d.from[1] + snapTo(p[1] - d.from[1], sy)];
      hooks.previewMove([d.to[0] - d.from[0], (d.to[1] - d.from[1]) / a]);
    } else if (d.kind === 'scale') {
      const q = snapD(p);
      const hd = d.handle;
      const along = (k: 0 | 1, s: number): number => (s === 0 ? 1 : Math.abs(d.start[k] - d.anchor[k]) < 1e-9 ? 1 : (q[k] - d.anchor[k]) / (d.start[k] - d.anchor[k]));
      let fx = along(0, hd.sx), fy = along(1, hd.sy);
      // Shift on a corner: both axes alike, by the larger, each its own sign.
      if (e.shiftKey && hd.sx !== 0 && hd.sy !== 0) { const k = Math.max(Math.abs(fx), Math.abs(fy)); fx = Math.sign(fx || 1) * k; fy = Math.sign(fy || 1) * k; }
      if (Math.abs(fx) < 1e-4 || Math.abs(fy) < 1e-4) return;     // collapsed to a line: no area to map
      d.last = scaleAbout(d.anchor, fx, fy);
      hooks.previewTransform(displayToUv(d.last.M, d.last.td, a));
    } else {
      const raw = ((Math.atan2(p[1] - d.centre[1], p[0] - d.centre[0]) - d.start) * 180) / Math.PI;
      const wrapped = ((raw + 540) % 360) - 180;
      d.deg = snapping() && !e.shiftKey ? snapTo(wrapped, UV_TURN_STEP) : wrapped;
      const tr = turnAbout(d.centre, d.deg);
      hooks.previewTransform(displayToUv(tr.M, tr.td, a));
    }
    draw();
  });
  const release = (e: Event): void => {
    const d = drag;
    if (!d) return;
    drag = null;
    const id = (e as Partial<PointerEvent>).pointerId;
    if (id !== undefined) { try { canvas.releasePointerCapture(id); } catch { /* not captured */ } }
    const a = aspect();
    if (d.kind === 'rect') {
      const r = rectUv(d);
      if (okRect(r)) hooks.fit(r, treat.checked); else hooks.previewFit(null, treat.checked);
    } else if (d.kind === 'move') {
      const du = d.to[0] - d.from[0], dv = (d.to[1] - d.from[1]) / a;
      if (du || dv) hooks.move(du, dv); else hooks.previewMove(null);
    } else if (d.kind === 'scale') {
      if (d.last) { const x = displayToUv(d.last.M, d.last.td, a); hooks.transform(x.A, x.t, 'Scale texture'); } else hooks.previewTransform(null);
    } else if (d.kind === 'rotate') {
      if (Math.abs(d.deg) > 1e-6) { const tr = turnAbout(d.centre, d.deg); const x = displayToUv(tr.M, tr.td, a); hooks.transform(x.A, x.t, 'Rotate texture'); } else hooks.previewTransform(null);
    }
    draw();
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', () => cancel());
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && drag) { e.preventDefault(); e.stopPropagation(); cancel(); return; }
    if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); frame(); }
  });
  canvas.addEventListener('wheel', (e) => {
    if (!cam) return;
    e.preventDefault();
    const { w, h } = size();
    const [x, y] = local(e);
    const before = toUv(cam, w, h, x, y);
    cam.scale = Math.min(1e5, Math.max(4, cam.scale * Math.pow(1.0015, -e.deltaY)));
    const after = toUv(cam, w, h, x, y);
    cam.centre = [cam.centre[0] + before[0] - after[0], cam.centre[1] + before[1] - after[1]];
    draw();
  }, { passive: false });
  /**
   * Its size watched in the window it is in (a popped-out window has its own observer and its own resize; the page's
   * would not hear it): watched again whenever it is drawn in another.
   */
  let watching: { win: Window; off: () => void } | null = null;
  function watchSize(): void {
    const win = view_();
    if (!win || watching?.win === win) return;
    watching?.off();
    const RO = (win as unknown as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    const ro = typeof RO === 'function' ? new RO(() => draw()) : null;
    ro?.observe(stage);
    const onResize = (): void => draw();
    win.addEventListener('resize', onResize);
    watching = { win, off: () => { ro?.disconnect(); win.removeEventListener('resize', onResize); } };
  }
  watchSize();

  return {
    root,
    refresh: () => { if (!drag) draw(); refreshSide?.(); },
    frame,
    dispose: () => { if (drag) cancel(); watching?.off(); watching = null; pictures.clear(); root.remove(); },
  };
}
