import { UI_FRAME, type UiClip, type UiDrawItem } from '@s2u/ui';
import { rasterizeUiDrawList, UiQuadRasterCache, type UiTextures } from './uiCompositorView';

/**
 * MENU-FONT-SMOOTHING (a browser adaptation with no original): what the frame draws over a text, for the text the layer
 * draws (`./uiTextLayer`): a popup's panel, its dimmed background, a box's art over the foot of a title.
 *
 * Every draw here is `C (1 - a) + S a`, so a run of them turns a colour C into `B + (W - B) C / 255`, where B and W are
 * what the same run leaves of black and of white. Both are drawn here by the menus' own software drawer
 * (`rasterizeUiDrawList`, its rules untouched), clipped to the text, at 640 x 448 whatever the HD pack: no second set of
 * raster rules. Where W is B the text is wholly covered. Not for a draw that adds (`C + S a`): W clamps at white, and
 * a grey so seen comes out up to 63 levels too dark, so the split leaves a text under one in the frame.
 */
export interface UiTextUnder {
  /** The frame pixels held: the text's box and a pixel round it. */
  readonly x: number; readonly y: number; readonly width: number; readonly height: number;
  readonly black: Uint8ClampedArray; readonly white: Uint8ClampedArray;
}

const within = (a: UiClip | null, b: UiClip): UiClip => (a ? { x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) } : b);
/** No quad kept between frames: each is a text's width. */
const NO_CACHE = new UiQuadRasterCache(0);

/** One change of colour for the whole text -- what is kept of it, then what is added to its red, green and blue. */
export type UiTextFold = readonly [number, number, number, number];
interface Kept { numbers: number[]; refs: unknown[]; under: UiTextUnder; seen: UiTextUnder | UiTextFold | null }

/** The frames' unders, each drawn again only when something over its text changes (a fade, a pulsing arrow). */
export class UiTextUnders {
  private kept: Kept[] = [];
  private used = 0;
  private store: Uint8ClampedArray | null = null;
  /** Runs drawn since the start (a test's and a measurement's count). */
  drawn = 0;

  start(): void { this.used = 0; }
  finish(): void { this.kept.length = this.used; }
  release(): void { this.kept = []; this.used = 0; this.store = null; }

  /**
   * The under of the text in `box`, drawn over by `covers` (sprites and texts, in draw order): one fold where they are the
   * same all over it (a popup's dimmed background), null where they change nothing (the clear corner of a box's art).
   */
  of(box: { x0: number; y0: number; x1: number; y1: number }, covers: readonly UiDrawItem[], textures: UiTextures): UiTextUnder | UiTextFold | null {
    const clip: UiClip = {
      x0: Math.max(0, Math.floor(box.x0) - 1), y0: Math.max(0, Math.floor(box.y0) - 1),
      x1: Math.min(UI_FRAME.width - 1, Math.ceil(box.x1)), y1: Math.min(UI_FRAME.height - 1, Math.ceil(box.y1)),
    };
    const numbers = [clip.x0, clip.y0, clip.x1, clip.y1], refs: unknown[] = [];
    for (const item of covers) {
      if (item.kind === 'sprite') {
        numbers.push(item.x0, item.y0, item.x1, item.y1, item.u0, item.v0, item.u1, item.v1, ...item.rgba);
        refs.push(item.texture === null ? null : textures(item.texture));
      } else if (item.kind === 'glyphs') for (const q of item.quads) { numbers.push(q.left, q.top, q.right, q.bottom, q.u0, q.v0, q.u1, q.v1, ...q.rgba); refs.push(textures(q.texture)); }
      if ((item.kind === 'sprite' || item.kind === 'glyphs') && item.clip) numbers.push(item.clip.x0, item.clip.y0, item.clip.x1, item.clip.y1);
    }
    const at = this.used++, was = this.kept[at];
    if (was && was.numbers.length === numbers.length && was.refs.length === refs.length && was.numbers.every((v, i) => v === numbers[i]) && was.refs.every((v, i) => v === refs[i])) return was.seen;
    let under = this.draw(clip, covers, textures);
    // The run changed where no text of it stands (a pulsing arrow beside it): the same pixels are the same under.
    if (was && sameUnder(was.under, under)) under = was.under;
    const seen = foldOf(under);
    this.kept[at] = { numbers, refs, under, seen };
    return seen;
  }

  private draw(clip: UiClip, covers: readonly UiDrawItem[], textures: UiTextures): UiTextUnder {
    this.drawn++;
    // Every one blends by `source`, the register a frame starts with and these bitmaps bind, so none needs its own bind.
    const list = covers.map((item) => (item.kind === 'sprite' || item.kind === 'glyphs' ? { ...item, clip: within(item.clip, clip) } : item));
    const width = clip.x1 - clip.x0 + 1, height = clip.y1 - clip.y0 + 1;
    const over = (level: number): Uint8ClampedArray => {
      const store = this.store ??= new Uint8ClampedArray(UI_FRAME.width * UI_FRAME.height * 4);
      const { frame } = rasterizeUiDrawList([{ kind: 'clear', rgb: [level, level, level] }, ...list], textures, { into: store, quadCache: NO_CACHE });
      const out = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y++) { const o = ((clip.y0 + y) * frame.width + clip.x0) * 4; out.set(frame.data.subarray(o, o + width * 4), y * width * 4); }
      return out;
    };
    return { x: clip.x0, y: clip.y0, width, height, black: over(0), white: over(255) };
  }
}

/** An under of one colour change as that change, null for none; itself otherwise. */
function foldOf(u: UiTextUnder): UiTextUnder | UiTextFold | null {
  const { black: b, white: w } = u, span = w[0]! - b[0]!;
  if (w[1]! - b[1]! !== span || w[2]! - b[2]! !== span) return u;
  for (let i = 4; i < b.length; i++) if (b[i] !== b[i & 3] || w[i] !== w[i & 3]) return u;
  return span === 255 ? null : [span / 255, b[0]!, b[1]!, b[2]!];
}
const equal = (a: Uint8ClampedArray, b: Uint8ClampedArray): boolean => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
function sameUnder(a: UiTextUnder, b: UiTextUnder): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height && equal(a.black, b.black) && equal(a.white, b.white);
}

/**
 * Whether two unders (undefined: none) give the same colours over a letter's frame pixels: one they leave as it was is not
 * drawn again. Past an under's own pixels its edge is read, as the painter reads it.
 */
export function sameUnderIn(a: UiTextUnder | undefined, b: UiTextUnder | undefined, x0: number, y0: number, x1: number, y1: number): boolean {
  if (a === b) return true;
  const at = (u: UiTextUnder, x: number, y: number): number => (Math.max(0, Math.min(u.height - 1, y - u.y)) * u.width + Math.max(0, Math.min(u.width - 1, x - u.x))) * 4;
  for (let y = Math.floor(y0) - 1; y <= Math.ceil(y1); y++) for (let x = Math.floor(x0) - 1; x <= Math.ceil(x1); x++) {
    const i = a ? at(a, x, y) : 0, j = b ? at(b, x, y) : 0;
    for (let k = 0; k < 3; k++) if ((a ? a.black[i + k] : 0) !== (b ? b.black[j + k] : 0) || (a ? a.white[i + k] : 255) !== (b ? b.white[j + k] : 255)) return false;
  }
  return true;
}
