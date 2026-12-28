import { UI_FRAME, type UiClip, type UiDrawItem } from '@s2u/ui';
import { crispAtlas } from './hudText';
import { GS_ALPHA_FRAME_START_READING, type UiBitmap, type UiBlend, type UiHdTextures, type UiTextures } from './uiCompositorView';
import { blendAfterBind } from './uiRasterRules';
import { crispColour, crispCoverage, crispSource, type CrispMode, type CrispSource } from './uiTextCrisp';
import { sameUnderIn, UiTextUnders, type UiTextFold, type UiTextUnder } from './uiTextUnder';

/**
 * MENU-FONT-SMOOTHING (a browser adaptation with no original; product track; HQOL.R5 extended to the menus on the owner's
 * "add to menus next"). With Settings > HUD > Font smoothing on, the menus' lettering is drawn by the match's Crisp
 * sample at the display's own pixels. Off, nothing here runs and every frame is the one drawn before it existed.
 *
 * **Why a layer.** The menus' frame is 640 x 448 on every drawer (the GS's rules, held byte for byte), and the browser
 * stretches it over the window; at one texel to one pixel there is no edge left to smooth. So the draw list is split:
 * the frame keeps everything that is not text, drawn by today's drawers and stretched as today, and the text goes to a
 * transparent canvas over it. Position, size, colour, opacity, clip and draw order are the list's own.
 *
 * **What is drawn over a text** is laid on the text's own colour, pixel for pixel as the frame's drawer draws it, so the
 * two together are the picture the whole list gives. A run of flat quads over all of a text (the dialogs' fader) folds
 * into its colour; anything else -- a popup's panel and its dimmed background, a box's art over the foot of a title, a
 * cursor -- is `./uiTextUnder`'s. Text behind a 3D model stays in the frame, as today (on the disc's dialogs, two of the
 * main menu's captions behind its roller, a space each), and so would text under a bitmap that adds its light (none is).
 * Text wholly outside its clip or the frame, a list's lines scrolled away, is nothing: the frame keeps it, undrawn.
 */

/**
 * The text atlases: the match's two (`crispAtlas`: lettering, controller symbols) and the dialogs' title face
 * (`fonts.rdr` `font_titlebar_01`, `@s2u/scene` `uiFont`). 0: not text. The ARMORY's texts are sprites of these atlases,
 * so the atlas decides and not the item's kind.
 */
export const TITLE_ATLAS = 'font_titlebar_01.tif';
export function textAtlas(name: string): 0 | CrispMode {
  const n = name.toLowerCase();
  return n === TITLE_ATLAS ? 1 : crispAtlas(n);
}

/** One glyph's numbers in `UiTextList.data`: the bitmap, the quad, its texels, its clip, the GS colour, the flat draws over it folded, its place in `unders` (-1: none). */
export const GLYPH = { atlas: 0, left: 1, top: 2, right: 3, bottom: 4, u0: 5, v0: 6, u1: 7, v1: 8, cx0: 9, cy0: 10, cx1: 11, cy1: 12, r: 13, g: 14, b: 15, a: 16, keep: 17, addR: 18, addG: 19, addB: 20, under: 21 } as const;
export const GLYPH_STRIDE = 22;

/** A frame's lifted glyphs, in draw order, `GLYPH_STRIDE` numbers each, and the bitmaps and unders they name. */
export interface UiTextList { count: number; data: Float64Array; atlases: { bitmap: UiBitmap; mode: CrispMode }[]; unders: UiTextUnder[] }
export const emptyText = (): UiTextList => ({ count: 0, data: new Float64Array(GLYPH_STRIDE * 256), atlases: [], unders: [] });

interface Box { x0: number; y0: number; x1: number; y1: number }
/** A draw over text: its place in the list; a models pass's triangles as `parts`; `hard` where no text under it is lifted; `adds` one that blends by 0x48. */
interface Cover extends Box { at: number; hard: boolean; adds: boolean; parts: Box[] | null }
type Quad = { left: number; top: number; right: number; bottom: number; rgba: readonly number[] };
/** Text lifted together: one `glyphs` item, or a string of the ARMORY's one-glyph sprites; the draws over all of it. */
interface Run extends Box { items: number[]; node: string; fold: UiTextFold; under: number }

const meets = (a: Box, b: Box): boolean => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
const holds = (a: Box, b: Box): boolean => a.x0 <= b.x0 && a.y0 <= b.y0 && a.x1 >= b.x1 && a.y1 >= b.y1;
const join = (a: Box, b: Box): Box => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) });
const WHOLE: Box = { x0: 0, y0: 0, x1: UI_FRAME.width, y1: UI_FRAME.height };
const UNCHANGED: UiTextFold = [1, 0, 0, 0];
/** A quad the layer can draw: upright, its colour finite and its alpha within the GS's 1.0 (past it the blend overshoots). */
const plain = (q: Quad): boolean => q.right > q.left && q.bottom > q.top && q.rgba.every(Number.isFinite) && q.rgba[3]! >= 0 && q.rgba[3]! <= 128;

/** The part of the frame a run of quads can draw on, within its clip; null where there is none. */
function quadsBox(quads: readonly Quad[], clip: UiClip | null): Box | null {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const q of quads) {
    b.x0 = Math.min(b.x0, q.left, q.right); b.y0 = Math.min(b.y0, q.top, q.bottom);
    b.x1 = Math.max(b.x1, q.left, q.right); b.y1 = Math.max(b.y1, q.top, q.bottom);
  }
  const on = clip ? { x0: Math.max(0, clip.x0), y0: Math.max(0, clip.y0), x1: Math.min(WHOLE.x1, clip.x1 + 1), y1: Math.min(WHOLE.y1, clip.y1 + 1) } : WHOLE;
  const x0 = Math.max(b.x0, on.x0), y0 = Math.max(b.y0, on.y0), x1 = Math.min(b.x1, on.x1), y1 = Math.min(b.y1, on.y1);
  return x0 < x1 && y0 < y1 ? { x0, y0, x1, y1 } : null;
}

const asQuad = (it: Extract<UiDrawItem, { kind: 'sprite' }>): Quad => ({ left: it.x0, top: it.y0, right: it.x1, bottom: it.y1, rgba: it.rgba });

/**
 * The draw list without its text, and that text into `out` (its storage reused). Both drawers are handed the answer, so
 * neither knows of the layer. `hd` is the menus' HD lookup: text whose atlas the pack replaces stays in the frame, which
 * is drawn at the pack's scale. A text's bind still sets the register an untextured quad after it blends by
 * (`GS_MODULATE_BLEND_READING`), so where that matters its last quad stays, at alpha 0. `unders` keeps what is drawn over
 * the text from one frame to the next.
 */
export function splitUiText(items: readonly UiDrawItem[], textures: UiTextures, out: UiTextList, hd?: UiHdTextures, unders = new UiTextUnders()): readonly UiDrawItem[] {
  out.count = 0; out.atlases.length = 0; out.unders.length = 0;
  unders.start();
  const asked = new Map<string, { bitmap: UiBitmap | null; text: number }>();
  /** A name's bitmap (asked once a frame) and, for text the layer may draw, its place in `out.atlases`; else -1. */
  const look = (name: string): { bitmap: UiBitmap | null; text: number } => {
    let got = asked.get(name);
    if (!got) {
      const mode = textAtlas(name), bitmap = textures(name);
      const lifts = mode !== 0 && bitmap !== null && blendAfterBind(bitmap) === 'source' && !hd?.(bitmap);
      got = { bitmap, text: lifts ? out.atlases.push({ bitmap: bitmap!, mode: mode as CrispMode }) - 1 : -1 };
      asked.set(name, got);
    }
    return got;
  };
  const quadsOf = (it: UiDrawItem): readonly Quad[] => (it.kind === 'glyphs' ? it.quads : it.kind === 'sprite' ? [asQuad(it)] : []);

  // The text, run by run, and the register (`ALPHA_1`) each item meets.
  const runOf: (Run | null)[] = new Array(items.length).fill(null), meetsBlend: UiBlend[] = [], runs: Run[] = [];
  let blend: UiBlend = GS_ALPHA_FRAME_START_READING;
  items.forEach((it, i) => {
    meetsBlend.push(blend);
    if (it.kind === 'sprite' && it.texture !== null) {
      const t = look(it.texture);
      if (t.bitmap) blend = blendAfterBind(t.bitmap);
      if (t.text < 0 || !plain(asQuad(it))) return;
      const before = runOf[i - 1], box = quadsBox([asQuad(it)], it.clip);
      if (!box) return;
      if (before && items[i - 1]!.kind === 'sprite' && before.node === it.node) { Object.assign(before, join(before, box)); before.items.push(i); runOf[i] = before; } else runs.push(runOf[i] = { ...box, items: [i], node: it.node, fold: UNCHANGED, under: -1 });
    } else if (it.kind === 'glyphs') {
      let all = it.quads.length > 0;
      for (const q of it.quads) {
        const t = look(q.texture);
        if (t.bitmap) blend = blendAfterBind(t.bitmap);
        if (t.text < 0 || !plain(q)) all = false;
      }
      const box = all ? quadsBox(it.quads, it.clip) : null;
      if (box) runs.push(runOf[i] = { ...box, items: [i], node: it.node, fold: UNCHANGED, under: -1 });
    } else if (it.kind === 'models') {
      for (const t of it.triangles ?? []) {
        const area = (t.b.x - t.a.x) * (t.c.y - t.a.y) - (t.c.x - t.a.x) * (t.b.y - t.a.y);
        const bitmap = t.texture === null || area === 0 || (t.cull && area > 0) ? null : look(t.texture).bitmap;
        if (bitmap) blend = blendAfterBind(bitmap);
      }
    }
  });
  if (!runs.length) { unders.finish(); return items; }

  // The draws that are not text, last first: every one after a run that touches it is over it.
  const over: Cover[] = [];
  const cover = (at: number): void => {
    const it = items[at]!;
    if (it.kind === 'clear' || it.kind === 'movie') over.push({ ...WHOLE, at, hard: true, adds: false, parts: null });
    else if (it.kind === 'models') {
      const parts = (it.triangles ?? []).map(({ a, b, c }) => ({ x0: Math.min(a.x, b.x, c.x), y0: Math.min(a.y, b.y, c.y), x1: Math.max(a.x, b.x, c.x), y1: Math.max(a.y, b.y, c.y) }));
      if (parts.length) over.push({ ...parts.reduce(join), at, hard: true, adds: false, parts });
    } else if (it.kind === 'sprite' || it.kind === 'glyphs') {
      const quads = quadsOf(it);
      if (quads.every((q) => q.rgba[3] === 0)) return;                                           // draws nothing
      if (it.kind === 'sprite') {
        if (it.texture !== null && !look(it.texture).bitmap) return;                             // nor does a bitmap the page has not read
        if (it.texture === null && meetsBlend[at] === 'additive' && !it.rgba[0] && !it.rgba[1] && !it.rgba[2]) return;   // nor black added: the roller's MENUFADER
      }
      const box = quadsBox(quads, it.clip), name = it.kind === 'sprite' ? [it.texture] : it.quads.map((q) => q.texture);
      const adds = name.some((n) => (n === null ? meetsBlend[at] : look(n).bitmap?.blend) === 'additive');
      if (box) over.push({ ...box, at, hard: false, adds, parts: null });
    }
  };
  for (let i = items.length - 1, r = runs.length - 1; i >= 0 && r >= 0; i--) {
    const run = runs[r]!;
    if (runOf[i] !== run) { cover(i); continue; }
    if (i !== run.items[0]) continue;                                                            // the run's own later glyphs
    r--;
    const mine: Cover[] = [];
    let stays = false, folds = true;
    for (let k = over.length - 1; k >= 0 && !stays; k--) {
      const o = over[k]!, it = items[o.at]!;
      if (!meets(o, run) || (o.parts && !o.parts.some((p) => meets(p, run)))) continue;
      if (o.hard) stays = true;
      mine.push(o);
      if (it.kind !== 'sprite' || it.texture !== null || !holds(o, run) || !plain(asQuad(it))) folds = false;
    }
    // Added light clamps at white where it falls: a fold may end with it, and `./uiTextUnder` has none.
    if (mine.some((o, k) => o.adds && (!folds || k < mine.length - 1))) stays = true;
    if (stays) { for (const at of [...run.items].reverse()) { runOf[at] = null; cover(at); } continue; }
    if (!mine.length) continue;
    if (!folds) {
      const under = unders.of(run, mine.map((o) => items[o.at]!), textures);
      if (under && 'black' in under) run.under = out.unders.push(under) - 1; else if (under) run.fold = under;
      continue;
    }
    let [keep, red, green, blue] = UNCHANGED;
    for (const { at, adds } of mine) {
      const item = items[at]!;
      if (item.kind !== 'sprite') continue;
      const a = item.rgba[3] / 128, m = adds ? 1 : 1 - a;
      keep *= m; red = red * m + item.rgba[0] * a; green = green * m + item.rgba[1] * a; blue = blue * m + item.rgba[2] * a;
    }
    run.fold = [keep, red, green, blue];
  }
  unders.finish();

  const base: UiDrawItem[] = [];
  const put = (atlas: number, q: Quad, uv: readonly [number, number, number, number], clip: UiClip | null, run: Run): void => {
    if (q.rgba[3] === 0 || run.fold[0] === 0) return;                                              // nothing of it shows: the frame is the picture there
    const o = out.count++ * GLYPH_STRIDE;
    if (o + GLYPH_STRIDE > out.data.length) { const grown = new Float64Array(out.data.length * 2); grown.set(out.data); out.data = grown; }
    const d = out.data;
    d[o] = atlas; d[o + 1] = q.left; d[o + 2] = q.top; d[o + 3] = q.right; d[o + 4] = q.bottom;
    d[o + 5] = uv[0]; d[o + 6] = uv[1]; d[o + 7] = uv[2]; d[o + 8] = uv[3];
    d[o + 9] = clip ? Math.max(0, clip.x0) : 0; d[o + 10] = clip ? Math.max(0, clip.y0) : 0;
    d[o + 11] = clip ? Math.min(UI_FRAME.width, clip.x1 + 1) : UI_FRAME.width; d[o + 12] = clip ? Math.min(UI_FRAME.height, clip.y1 + 1) : UI_FRAME.height;
    d[o + 13] = q.rgba[0]!; d[o + 14] = q.rgba[1]!; d[o + 15] = q.rgba[2]!; d[o + 16] = q.rgba[3]!;
    d[o + 17] = run.fold[0]!; d[o + 18] = run.fold[1]!; d[o + 19] = run.fold[2]!; d[o + 20] = run.fold[3]!; d[o + 21] = run.under;
  };
  items.forEach((it, i) => {
    const run = runOf[i];
    if (!run || (it.kind !== 'glyphs' && it.kind !== 'sprite')) { base.push(it); return; }
    if (it.kind === 'glyphs') {
      for (const q of it.quads) put(look(q.texture).text, q, [q.u0, q.v0, q.u1, q.v1], it.clip, run);
      if (meetsBlend[i] !== 'source') base.push({ ...it, quads: [{ ...it.quads[it.quads.length - 1]!, rgba: [0, 0, 0, 0] }] });
    } else {
      const { text: atlas, bitmap } = look(it.texture!), w = bitmap!.width, h = bitmap!.height;
      put(atlas, asQuad(it), [it.u0 * w, it.v0 * h, it.u1 * w, it.v1 * h], it.clip, run);
      if (meetsBlend[i] !== 'source') base.push({ ...it, rgba: [0, 0, 0, 0] });
    }
  });
  return base;
}

/** Where the 640 x 448 frame lies on the layer's canvas: its corner and its scale in the canvas's pixels, the base frame's own scale. */
export interface UiTextView { width: number; height: number; x: number; y: number; scale: number; frameScale: number }

/** A 2D context as the layer uses it (`CanvasRenderingContext2D` fits; a test passes a fake). */
export interface UiTextTarget {
  createImageData(width: number, height: number): { width: number; height: number; data: Uint8ClampedArray };
  putImageData(image: { width: number; height: number; data: Uint8ClampedArray }, dx: number, dy: number, sx: number, sy: number, sw: number, sh: number): void;
}

/** Browser budgets, not game values: the rows composited at a time, the kept glyph masks' bytes, a glyph's sub-pixel steps. */
export const UI_TEXT_BAND_ROWS_ADAPTATION = 128;
export const UI_TEXT_MASK_BYTES_ADAPTATION = 8 * 1024 * 1024;
/** A glyph's corner is taken to a quarter of a display pixel, so one mask serves a letter wherever it stands (an eighth of a pixel at most). */
export const UI_TEXT_PHASES_ADAPTATION = 4;

/** A glyph sampled at the display's pixels, cut to its ink: where that starts in its quad, its coverage (0 .. 255) and, for a bitmap of many colours, its RGB. */
interface Mask { x: number; y: number; width: number; height: number; alpha: Uint8ClampedArray; rgb: Uint8ClampedArray | null }
interface Rect { x0: number; y0: number; x1: number; y1: number }

/**
 * The text drawn onto its canvas: only what changed since the last frame. An unchanged list puts nothing and samples
 * nothing; a changed one redraws the one rectangle round its changed glyphs, from kept masks. Most menus are never
 * unchanged for long: the focused line pulses, and that line's rectangle is put again nearly every tick.
 */
export class UiTextPainter {
  private list = emptyText();
  private view: UiTextView | null = null;
  private whole = true;
  private reached = 0;
  private readonly ink = { key: '', words: new Uint32Array(256) };
  private store: ReturnType<UiTextTarget['createImageData']> | null = null;
  private sources = new WeakMap<UiBitmap, CrispSource>();
  private ids = new WeakMap<UiBitmap, number>();
  private nextId = 0;
  private masks = new Map<string, Mask>();
  private bytes = 0;
  /** What the last paint put: nothing, a part of the screen, or half of it and more (a new screen, a fade). */
  last: null | 'part' | 'wide' = null;
  /** Glyph masks sampled and rectangles put since the start (a test's and a measurement's counts). */
  readonly stats = { sampled: 0, puts: 0 };

  /** `sample`: the glyphs' coverage, the match's Crisp one; a test hands in the plain one, at finer `phases`, to hold the geometry by itself. */
  constructor(private readonly target: UiTextTarget, private readonly sample: typeof crispCoverage = crispCoverage, private readonly phases = UI_TEXT_PHASES_ADAPTATION) {}

  /** Draws `list` at `view`; returns the list the caller may fill next (the two are swapped, nothing is copied). */
  paint(list: UiTextList, view: UiTextView): UiTextList {
    const was = this.list, dirty = this.dirty(list, view);
    this.list = list;
    this.whole = false;
    this.last = !dirty ? null : this.isWide(dirty) ? 'wide' : 'part';
    if (dirty) this.draw(dirty);
    return was;
  }

  /**
   * Samples the glyphs `list` needs and has not, one at least, until `spent` says the frame's time is gone; whether all
   * are there now. Nothing is put: a new screen's letters are made ready over a few frames, then painted in one. `on`
   * goes on from the glyph the last call stopped at, for the same list.
   */
  ready(list: UiTextList, view: UiTextView, spent: () => boolean, on = false): boolean {
    if (!this.dirty(list, view)) return true;
    for (let i = on ? this.reached : 0, from = this.stats.sampled; i < list.count; i++) {
      if (this.stats.sampled > from && spent()) { this.reached = i; return false; }
      this.maskAt(list, i * GLYPH_STRIDE);
    }
    return true;
  }

  /** Whether `b` differs from `a` (null: what was painted last) over half the screen and more. */
  moved(a: UiTextList | null, b: UiTextList, view: UiTextView): boolean {
    this.dirty(b, view);                                           // the view taken up
    const r = this.changed(a ?? this.list, b);
    return r !== null && this.isWide(r);
  }
  private isWide(r: Rect): boolean { const s = this.view!.scale; return (r.x1 - r.x0) * (r.y1 - r.y0) * 2 >= UI_FRAME.width * UI_FRAME.height * s * s; }

  /** The rectangle `list` would change on the canvas as it stands; all of it at a new view. */
  private dirty(list: UiTextList, view: UiTextView): Rect | null {
    const v = this.view;
    if (!v || v.width !== view.width || v.height !== view.height || v.x !== view.x || v.y !== view.y || v.scale !== view.scale || v.frameScale !== view.frameScale) {
      this.view = { ...view }; this.masks.clear(); this.bytes = 0; this.store = null; this.whole = true;
    }
    return this.whole ? { x0: 0, y0: 0, x1: view.width, y1: view.height } : this.changed(this.list, list);
  }

  /** The kept masks' bytes. */
  get held(): number { return this.bytes; }

  /** The canvas lost its pixels (a new size, the browser's): the next paint draws everything, from the masks it has. */
  redraw(): void { this.whole = true; }

  /** The kept masks, pixels and list let go; the next paint draws everything. */
  release(): void { this.masks.clear(); this.bytes = 0; this.store = null; this.view = null; this.whole = true; this.list = emptyText(); this.sources = new WeakMap(); }

  /** The canvas rectangle of the glyphs that differ between two lists, or null. */
  private changed(a: UiTextList, b: UiTextList): Rect | null {
    let out: Rect | null = null;
    const add = (l: UiTextList, i: number): void => {
      const r = this.place(l.data, i * GLYPH_STRIDE);
      if (r.x0 >= r.x1 || r.y0 >= r.y1) return;
      out = out ? { x0: Math.min(out.x0, r.x0), y0: Math.min(out.y0, r.y0), x1: Math.max(out.x1, r.x1), y1: Math.max(out.y1, r.y1) } : r;
    };
    const same = (i: number, j: number): boolean => {
      const p = i * GLYPH_STRIDE, q = j * GLYPH_STRIDE;
      for (let k = GLYPH.left; k < GLYPH.under; k++) if (a.data[p + k] !== b.data[q + k]) return false;
      return a.atlases[a.data[p]!]!.bitmap === b.atlases[b.data[q]!]!.bitmap
        && sameUnderIn(a.unders[a.data[p + GLYPH.under]!], b.unders[b.data[q + GLYPH.under]!], a.data[p + GLYPH.left]!, a.data[p + GLYPH.top]!, a.data[p + GLYPH.right]!, a.data[p + GLYPH.bottom]!);
    };
    if (a.count === b.count) {
      for (let i = 0; i < a.count; i++) if (!same(i, i)) { add(a, i); add(b, i); }
      return out;
    }
    let head = 0, tail = 0;
    const n = Math.min(a.count, b.count);
    while (head < n && same(head, head)) head++;
    while (tail < n - head && same(a.count - 1 - tail, b.count - 1 - tail)) tail++;
    for (let i = head; i < a.count - tail; i++) add(a, i);
    for (let i = head; i < b.count - tail; i++) add(b, i);
    return out;
  }

  /**
   * A glyph's corner on the canvas in steps of one over `phases`. The GS samples at a pixel's integer point and
   * the browser shows that pixel centred half a pixel further on, so the frame's own drawing of a point stands half a
   * (frame) pixel right and down of it: the layer's text stands where the frame's text stood.
   */
  private corner(at: number, origin: number): number {
    const v = this.view!, p = this.phases;
    return Math.round((origin + (at + 0.5 / v.frameScale) * v.scale) * p) / p;
  }

  /**
   * The canvas pixels a glyph covers: centres inside its quad, and inside the frame pixels the GS's fill rule gives it
   * (`GS_SPRITE_COVERAGE_READING`: from its first whole corner up to, not with, its last), its clip and the frame. So a
   * symbol that fills its cell ends where the frame ends it, not half a pixel further right and down.
   */
  private place(d: Float64Array, o: number): Rect {
    const v = this.view!, left = this.corner(d[o + GLYPH.left]!, v.x), top = this.corner(d[o + GLYPH.top]!, v.y);
    const right = left + (d[o + GLYPH.right]! - d[o + GLYPH.left]!) * v.scale, bottom = top + (d[o + GLYPH.bottom]! - d[o + GLYPH.top]!) * v.scale;
    const first = (p: number): number => Math.ceil(p - 0.5);
    const from = (origin: number, corner: number, clip: number): number => first(origin + Math.max(Math.ceil(corner), clip) * v.scale);
    const to = (origin: number, corner: number, clip: number): number => first(origin + Math.min(Math.ceil(corner), clip) * v.scale);
    return {
      x0: Math.max(0, first(left), from(v.x, d[o + GLYPH.left]!, d[o + GLYPH.cx0]!)), y0: Math.max(0, first(top), from(v.y, d[o + GLYPH.top]!, d[o + GLYPH.cy0]!)),
      x1: Math.min(v.width, first(right), to(v.x, d[o + GLYPH.right]!, d[o + GLYPH.cx1]!)), y1: Math.min(v.height, first(bottom), to(v.y, d[o + GLYPH.bottom]!, d[o + GLYPH.cy1]!)),
    };
  }

  /** The glyph at `o`'s mask. */
  private maskAt(list: UiTextList, o: number): Mask {
    const left = this.corner(list.data[o + GLYPH.left]!, this.view!.x), top = this.corner(list.data[o + GLYPH.top]!, this.view!.y);
    return this.mask(list, o, left, top, Math.ceil(left - 0.5), Math.ceil(top - 0.5));
  }

  /** A glyph's mask at its size and sub-pixel corner, kept (least recently used out first). */
  private mask(list: UiTextList, o: number, left: number, top: number, x: number, y: number): Mask {
    const d = list.data, { bitmap, mode } = list.atlases[d[o]!]!, scale = this.view!.scale;
    const w = d[o + GLYPH.right]! - d[o + GLYPH.left]!, h = d[o + GLYPH.bottom]! - d[o + GLYPH.top]!;
    let id = this.ids.get(bitmap);
    if (id === undefined) this.ids.set(bitmap, id = this.nextId++);
    const key = `${id} ${w} ${h} ${d[o + GLYPH.u0]} ${d[o + GLYPH.v0]} ${d[o + GLYPH.u1]} ${d[o + GLYPH.v1]} ${left - x} ${top - y}`;
    const kept = this.masks.get(key);
    if (kept) { this.masks.delete(key); this.masks.set(key, kept); return kept; }
    let source = this.sources.get(bitmap);
    if (!source) this.sources.set(bitmap, source = crispSource(bitmap));
    const width = Math.max(0, Math.ceil(left + w * scale - 0.5) - x), height = Math.max(0, Math.ceil(top + h * scale - 0.5) - y);
    const du = (d[o + GLYPH.u1]! - d[o + GLYPH.u0]!) / (w * scale), dv = (d[o + GLYPH.v1]! - d[o + GLYPH.v0]!) / (h * scale);
    const full = new Uint8ClampedArray(width * height), us = new Float64Array(width);
    for (let k = 0; k < width; k++) us[k] = d[o + GLYPH.u0]! + (x + k + 0.5 - left) * du;
    let x0 = width, x1 = 0, y0 = height, y1 = 0;
    for (let j = 0; j < height; j++) {
      const v = d[o + GLYPH.v0]! + (y + j + 0.5 - top) * dv, row = Math.max(0, Math.min(source.height - 1, Math.floor(v))) * source.width;
      for (let k = 0; k < width; k++) {
        const u = us[k]!;
        if (!source.inked[row + Math.max(0, Math.min(source.width - 1, Math.floor(u)))]) continue;
        if ((full[j * width + k] = this.sample(source, u, v, du, dv) * 255) < 0.5) continue;
        x0 = Math.min(x0, k); x1 = Math.max(x1, k + 1); y0 = Math.min(y0, j); y1 = j + 1;
      }
    }
    const w1 = Math.max(0, x1 - x0), h1 = Math.max(0, y1 - y0), alpha = new Uint8ClampedArray(w1 * h1), rgb = source.flat ? null : new Uint8ClampedArray(w1 * h1 * 3), c = [0, 0, 0];
    for (let j = 0, i = 0; j < h1; j++) for (let k = 0; k < w1; k++, i++) {
      alpha[i] = full[(y0 + j) * width + x0 + k]!;
      if (rgb && alpha[i]) { crispColour(source, us[x0 + k]!, d[o + GLYPH.v0]! + (y + y0 + j + 0.5 - top) * dv, mode, c); for (let n = 0; n < 3; n++) rgb[i * 3 + n] = c[n]! * 255; }
    }
    this.stats.sampled++;
    const mask = { x: x0, y: y0, width: w1, height: h1, alpha, rgb }, size = alpha.byteLength + (rgb?.byteLength ?? 0);
    this.masks.set(key, mask);
    this.bytes += size;
    for (const [old, m] of this.masks) {
      if (this.bytes <= UI_TEXT_MASK_BYTES_ADAPTATION || m === mask) break;
      this.masks.delete(old);
      this.bytes -= m.alpha.byteLength + (m.rgb?.byteLength ?? 0);
    }
    return mask;
  }

  /** The rectangle composited from nothing, in bands of rows, and put. */
  private draw(r: Rect): void {
    const v = this.view!, rows = Math.min(UI_TEXT_BAND_ROWS_ADAPTATION, v.height);
    const store = this.store ??= this.target.createImageData(v.width, rows), words = new Uint32Array(store.data.buffer, store.data.byteOffset, v.width * rows);
    for (let y0 = r.y0; y0 < r.y1; y0 += rows) {
      const y1 = Math.min(r.y1, y0 + rows);
      for (let y = y0; y < y1; y++) store.data.fill(0, ((y - y0) * v.width + r.x0) * 4, ((y - y0) * v.width + r.x1) * 4);
      for (let i = 0; i < this.list.count; i++) this.blend(store.data, words, i * GLYPH_STRIDE, { x0: r.x0, x1: r.x1, y0, y1 });
      this.target.putImageData(store, 0, y0, r.x0, 0, r.x1 - r.x0, y1 - y0);
      this.stats.puts++;
    }
  }

  /** A colour's pixel at each coverage, as the byte view would store it: for where nothing is under the glyph yet. */
  private inkOf(r: number, g: number, b: number, opacity: number): Uint32Array {
    const key = `${r} ${g} ${b} ${opacity}`;
    if (this.ink.key === key) return this.ink.words;
    const { words } = this.ink, bytes = new Uint8ClampedArray(words.buffer);
    for (let cover = 0; cover < 256; cover++) { bytes[cover * 4] = r; bytes[cover * 4 + 1] = g; bytes[cover * 4 + 2] = b; bytes[cover * 4 + 3] = cover * opacity * 255; }
    this.ink.key = key;
    return words;
  }

  /** One glyph over the band: straight colour and alpha, as a 2D canvas holds them. */
  private blend(data: Uint8ClampedArray, words: Uint32Array, o: number, band: Rect): void {
    const d = this.list.data, v = this.view!, p = this.place(d, o);
    if (Math.max(p.x0, band.x0) >= Math.min(p.x1, band.x1) || Math.max(p.y0, band.y0) >= Math.min(p.y1, band.y1)) return;
    const mask = this.maskAt(this.list, o), mx = Math.ceil(this.corner(d[o + GLYPH.left]!, v.x) - 0.5) + mask.x, my = Math.ceil(this.corner(d[o + GLYPH.top]!, v.y) - 0.5) + mask.y;
    const x0 = Math.max(p.x0, band.x0, mx), x1 = Math.min(p.x1, band.x1, mx + mask.width), y0 = Math.max(p.y0, band.y0, my), y1 = Math.min(p.y1, band.y1, my + mask.height);
    if (x0 >= x1 || y0 >= y1) return;
    const { bitmap } = this.list.atlases[d[o]!]!, flat = this.sources.get(bitmap)!.flat;
    const keep = d[o + GLYPH.keep]!, opacity = d[o + GLYPH.a]! / 128 / 255;
    /** The GS's modulate, then the later draws (`splitUiText`), clamped as the frame's store clamps. */
    const tint = (texel: number, c: number): number => Math.max(0, Math.min(255, Math.min(255, (texel * d[o + GLYPH.r + c]!) / 128) * keep + d[o + GLYPH.addR + c]!));
    let r = flat ? tint(flat[0], 0) : 0, g = flat ? tint(flat[1], 1) : 0, b = flat ? tint(flat[2], 2) : 0;
    const under = this.list.unders[d[o + GLYPH.under]!] ?? null, seen = [0, 0, 0];
    const alone = mask.rgb || under ? null : this.inkOf(r, g, b, opacity);
    for (let y = y0; y < y1; y++) {
      for (let x = x0, m = (y - my) * mask.width + x0 - mx, i = ((y - band.y0) * v.width + x0) * 4; x < x1; x++, m++, i += 4) {
        const cover = mask.alpha[m]!;
        if (cover === 0) continue;
        if (alone && words[i >> 2] === 0) { words[i >> 2] = alone[cover]!; continue; }
        if (mask.rgb) { r = tint(mask.rgb[m * 3]!, 0); g = tint(mask.rgb[m * 3 + 1]!, 1); b = tint(mask.rgb[m * 3 + 2]!, 2); }
        let sr = r, sg = g, sb = b;
        if (under) {
          seen[0] = r; seen[1] = g; seen[2] = b;
          if (!throughUnder(under, (x + 0.5 - v.x) / v.scale - 0.5, (y + 0.5 - v.y) / v.scale - 0.5, seen)) continue;
          sr = seen[0]!; sg = seen[1]!; sb = seen[2]!;
        }
        const a = cover * opacity;
        if (data[i + 3] === 0) { data[i] = sr; data[i + 1] = sg; data[i + 2] = sb; data[i + 3] = a * 255; continue; }
        const below = (data[i + 3]! / 255) * (1 - a), sum = a + below;
        data[i] = (sr * a + data[i]! * below) / sum;
        data[i + 1] = (sg * a + data[i + 1]! * below) / sum;
        data[i + 2] = (sb * a + data[i + 2]! * below) / sum;
        data[i + 3] = sum * 255;
      }
    }
  }
}

/**
 * A text's colour `c` seen through what is drawn over it, at frame pixel (x, y) -- between pixels as the browser's
 * stretch of the frame blends them. False where nothing of it shows: the frame beneath is the picture there.
 */
function throughUnder(u: UiTextUnder, x: number, y: number, c: number[]): boolean {
  const px = Math.max(0, Math.min(u.width - 1, x - u.x)), py = Math.max(0, Math.min(u.height - 1, y - u.y));
  const x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0;
  const i = (y0 * u.width + x0) * 4, e = x0 + 1 < u.width ? i + 4 : i, s = y0 + 1 < u.height ? u.width * 4 : 0;
  const p = (1 - fx) * (1 - fy), q = fx * (1 - fy), r = (1 - fx) * fy, t = fx * fy, { black: b, white: w } = u;
  let shows = false;
  for (let k = 0; k < 3; k++) {
    const black = b[i + k]! * p + b[e + k]! * q + b[i + s + k]! * r + b[e + s + k]! * t;
    const span = w[i + k]! * p + w[e + k]! * q + w[i + s + k]! * r + w[e + s + k]! * t - black;
    if (span > 0.5 || span < -0.5) shows = true;
    c[k] = black + (span * c[k]!) / 255;
  }
  return shows;
}
