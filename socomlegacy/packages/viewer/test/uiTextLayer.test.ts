// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Rgba } from '@s2u/gs';
import type { UiDrawItem } from '@s2u/ui';
import { brightnessFilter, setBrightness } from '../src/brightness';
import { FrontEndSession } from '../src/frontEnd';
import { FRONT_END_TEXT_ID, FrontEndText, UI_TEXT_YIELD_ADAPTATION, resetFrontEndTextForTest, textView } from '../src/frontEndText';
import { defaultHudPreferences, observeHudSmoothing, writeHudPreferences } from '../src/hudPreferences';
import { screenOriginKeeper } from '../src/screenOrigin';
import { rasterizeUiDrawList, type UiBitmap, type UiTextures } from '../src/uiCompositorView';
import { GpuUiPresenter } from '../src/uiGpuPresenter';
import { createUiGpuBackend } from '../src/uiGpuWebgl2';
import { CpuUiPresenter } from '../src/uiPresenter';
import { GLYPH, GLYPH_STRIDE, TITLE_ATLAS, UiTextPainter, emptyText, splitUiText, textAtlas, type UiTextTarget, type UiTextView } from '../src/uiTextLayer';
import { UiTextUnders } from '../src/uiTextUnder';
import { fakeGl } from './uiGpuFakeGl';

/**
 * MENU-FONT-SMOOTHING (product track, a browser adaptation with no original): the menus' text lifted off the 640 x 448
 * frame and drawn crisp over it. Unit tests over made-up bitmaps: what is lifted, that the frame keeps everything else
 * byte for byte, that the two together are the picture the whole list gives, that only what changed is redrawn, that text
 * leaves the frame only for a canvas that shows it, and that nothing the layer throws reaches the menu. The
 * disc's own dialogs are `./uiTextLayer.disc.test.ts`; no browser or GPU ran here.
 */

const TEXT = 'font_text_01.tif', SYMBOL = 'font_special_01.tif';
const solid = (width: number, height: number, rgba: [number, number, number, number], blend?: 'additive'): UiBitmap => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return { width, height, data, ...(blend ? { blend } : {}) };
};
/** A soft round blob, so the crisp sample and the plain one differ. */
const blob = (size: number): UiBitmap => {
  const b = solid(size, size, [255, 255, 255, 0]);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) b.data[(y * size + x) * 4 + 3] = Math.max(0, Math.min(255, 255 * (size / 2 - Math.hypot(x - size / 2 + 0.5, y - size / 2 + 0.5)) / 2));
  return b;
};
/** Full glyph cells: at one canvas pixel to one frame pixel their crisp coverage is 1, so a composite can be compared exactly. */
const BANK: Record<string, UiBitmap> = {
  [TEXT]: solid(16, 16, [255, 255, 255, 255]), [SYMBOL]: solid(16, 16, [200, 90, 30, 255]), [TITLE_ATLAS]: solid(16, 16, [255, 255, 255, 255]),
  'panel.tif': solid(8, 8, [90, 120, 60, 200]), 'opaque.tif': solid(8, 8, [70, 60, 50, 255]), 'ramp.tif': { width: 8, height: 8, data: new Uint8ClampedArray(256).map((_, i) => (i % 4 === 3 ? 255 : i)) }, 'roller.tif': solid(8, 8, [40, 40, 40, 255], 'additive'), 'art.tif': blob(16),
};
const textures: UiTextures = (n) => BANK[n.toLowerCase()] ?? null;
type Rgb4 = [number, number, number, number];
const glyph = (left: number, top: number, rgba: Rgb4 = [128, 128, 128, 128], texture = TEXT) =>
  ({ code: 65, texture, shadow: false, left, top, right: left + 10, bottom: top + 14, u0: 2, u1: 12, v0: 1, v1: 15, rgba });
const line = (left: number, top: number, n = 3, rgba?: Rgb4, texture?: string, clip: UiClipOf = null): UiDrawItem =>
  ({ kind: 'glyphs', node: 'line', clip, quads: Array.from({ length: n }, (_, i) => glyph(left + i * 11, top, rgba, texture)) });
type UiClipOf = { x0: number; y0: number; x1: number; y1: number } | null;
const sprite = (texture: string | null, x0: number, y0: number, x1: number, y1: number, rgba: Rgb4 = [128, 128, 128, 128]): UiDrawItem =>
  ({ kind: 'sprite', node: 'art', texture, x0, y0, x1, y1, u0: 0, v0: 0, u1: 1, v1: 1, rgba, clip: null });
const clear: UiDrawItem = { kind: 'clear', rgb: [10, 30, 50] };
const triangle = (x: number, y: number): UiDrawItem => {
  const at = (px: number, py: number) => ({ x: px, y: py, invW: 1, u: 0, v: 0, rgba: [128, 128, 128, 128] as Rgb4 });
  return { kind: 'models', triangles: [{ node: 'm', texture: 'roller.tif', cull: false, a: at(x, y), b: at(x, y + 20), c: at(x + 20, y) }] } as UiDrawItem;
};

const lift = (items: readonly UiDrawItem[], hd?: (b: UiBitmap) => Rgba | null) => { const text = emptyText(); return { base: splitUiText(items, textures, text, hd), text }; };

/** A canvas in memory that keeps what is put on it. */
function canvasOf(width: number, height: number) {
  const data = new Uint8ClampedArray(width * height * 4), puts: number[][] = [];
  const target: UiTextTarget = {
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: (img, dx, dy, sx, sy, sw, sh) => {
      puts.push([dx + sx, dy + sy, sw, sh]);
      for (let y = sy; y < sy + sh; y++) data.set(img.data.subarray((y * img.width + sx) * 4, (y * img.width + sx + sw) * 4), ((dy + y) * width + dx + sx) * 4);
    },
  };
  return { target, data, puts, width, height };
}
const ONE: UiTextView = { width: 640, height: 448, x: 0, y: 0, scale: 1, frameScale: 1 };
const FULL_HD = textView(1920, 1080, 1)!;

/** The largest channel difference between the whole list's frame and the frame with the text laid over it at 1:1. */
function seam(items: readonly UiDrawItem[]): { max: number; lifted: number } {
  const whole = rasterizeUiDrawList(items, textures).frame.data, { base, text } = lift(items), under = rasterizeUiDrawList(base, textures).frame.data;
  const c = canvasOf(640, 448);
  const lifted = text.count;
  new UiTextPainter(c.target).paint(text, ONE);
  let max = 0;
  for (let i = 0; i < whole.length; i += 4) for (let k = 0; k < 3; k++) {
    const a = c.data[i + 3]! / 255;
    max = Math.max(max, Math.abs(c.data[i + k]! * a + under[i + k]! * (1 - a) - whole[i + k]!));
  }
  return { max, lifted };
}

describe('what is text', () => {
  it('the match\'s two atlases and the title face, however cased; nothing else', () => {
    expect([TEXT, 'FONT_TEXT_01.TIF', TITLE_ATLAS].map(textAtlas)).toEqual([1, 1, 1]);
    expect(textAtlas(SYMBOL)).toBe(2);
    for (const n of ['menu_quit_on.tif', 'button_x.tif', 'font_other.tif', '']) expect(textAtlas(n)).toBe(0);
  });

  it('glyph quads and the ARMORY\'s sprites of a text atlas are lifted; every other item stays, the same object, in order', () => {
    const art = sprite('art.tif', 300, 200, 340, 240), panel = sprite('panel.tif', 0, 0, 100, 100);
    const { base, text } = lift([clear, panel, line(10, 10), sprite(TEXT, 200, 20, 210, 34), line(10, 60, 2, undefined, SYMBOL), art]);
    expect(base).toEqual([clear, panel, art]);
    expect([base[0], base[1], base[2]].every((it, i) => it === [clear, panel, art][i])).toBe(true);
    expect(text.count).toBe(6);
    expect(text.atlases.map((a) => a.mode)).toEqual([1, 2]);
    expect([...text.data.slice(3 * GLYPH_STRIDE, 3 * GLYPH_STRIDE + 9)]).toEqual([0, 200, 20, 210, 34, 0, 0, 16, 16]);   // a sprite's 0 .. 1 corners in texels
  });

  it('a list with no text comes back as it is', () => {
    const items = [clear, sprite('art.tif', 0, 0, 40, 40)];
    expect(lift(items).base).toBe(items);
  });

  it('a glyph of a bitmap that is no text atlas, one the page has not read, or past the GS\'s full alpha stays', () => {
    for (const it of [line(10, 10, 2, undefined, 'art.tif'), line(10, 10, 2, undefined, 'missing.tif'), line(10, 10, 2, [128, 128, 128, 200])]) {
      const { base, text } = lift([clear, it]);
      expect(base[1]).toBe(it);
      expect(text.count).toBe(0);
    }
  });

  it('text whose atlas the HD pack replaces stays in the HD frame', () => {
    const big = solid(64, 64, [255, 255, 255, 255]);
    expect(lift([clear, line(10, 10)], (b) => (b === BANK[TEXT] ? big : null)).text.count).toBe(0);
    expect(lift([clear, line(10, 10)], () => null).text.count).toBe(3);
  });
});

describe('the frame and the text over it are the picture the whole list gives', () => {
  const cases: [string, UiDrawItem[], number][] = [
    ['text on art', [clear, sprite('panel.tif', 0, 0, 200, 100), line(20, 20), line(22, 30, 3, [0, 0, 0, 96])], 6],
    ['a tint, a translucent colour and a clip', [clear, line(20, 20, 4, [100, 40, 12, 70], TEXT, { x0: 25, y0: 24, x1: 44, y1: 30 })], 4],
    ['the symbols\' own colours', [clear, line(20, 20, 2, undefined, SYMBOL)], 2],
    ['under the fader, part way', [clear, line(20, 20), sprite(null, 0, 0, 640, 448, [0, 0, 0, 77])], 3],
    ['under two coloured quads', [clear, line(20, 20), sprite(null, 0, 0, 640, 448, [200, 10, 60, 40]), sprite(null, 10, 10, 90, 90, [20, 90, 200, 64])], 3],
    ['under the fader whole', [clear, line(20, 20), sprite(null, 0, 0, 640, 448, [0, 0, 0, 128])], 0],
    ['an additive quad (the register the roller left)', [clear, line(20, 20), sprite('roller.tif', 300, 300, 320, 320), sprite(null, 0, 0, 640, 448, [60, 20, 5, 100])], 3],
    ['a popup: its dimmed background, its panel over part of the dialog\'s text, its own text', [clear, line(20, 20), line(20, 200), sprite('panel.tif', -10, -10, 650, 590, [0, 0, 0, 102]), sprite('panel.tif', 30, 190, 300, 260), line(30, 205)], 9],
    ['art with soft edges over the foot of a title', [clear, line(20, 20, 3, undefined, TITLE_ATLAS), sprite('art.tif', 15, 26, 60, 60)], 3],
    ['a quad over part of a line (a cursor)', [clear, line(20, 20), sprite(null, 0, 0, 30, 448, [0, 0, 0, 90])], 3],
    ['the same under the register the roller left: it adds its light, so the line stays', [clear, line(20, 20), sprite('roller.tif', 300, 300, 320, 320), sprite(null, 0, 0, 30, 448, [60, 20, 5, 90])], 0],
    ['an additive bitmap over grey text: the line stays, for a grey lit so is past the layer', [clear, line(20, 20, 3, [64, 64, 64, 128]), line(20, 60), sprite('roller.tif', 25, 10, 45, 40)], 3],
    ['a flat quad that adds its light, last of all: it folds, clamped as the frame clamps', [clear, line(20, 20, 3, [100, 100, 100, 128]), sprite('roller.tif', 300, 300, 320, 320), sprite(null, 0, 0, 640, 448, [200, 200, 200, 128])], 3],
    ['the same with a dimming quad after it: clamped between the two, so the line stays', [clear, line(20, 20, 3, [100, 100, 100, 128]), sprite('roller.tif', 300, 300, 320, 320), sprite(null, 0, 0, 640, 448, [200, 200, 200, 128]), sprite('panel.tif', 300, 300, 320, 320), sprite(null, 0, 0, 640, 448, [0, 0, 0, 64])], 0],
    ['a flat quad under a panel, both over the text', [clear, line(20, 20), sprite(null, 0, 0, 640, 448, [0, 0, 0, 40]), sprite('panel.tif', 10, 10, 40, 40)], 3],
    ['the ARMORY\'s one-glyph sprites under a highlight', [clear, sprite(TEXT, 20, 20, 30, 34), sprite(TEXT, 31, 20, 41, 34, [0, 0, 0, 96]), sprite(TEXT, 42, 20, 52, 34), sprite('panel.tif', 25, 10, 45, 40)], 3],
    ['a model over a line', [clear, line(20, 20), triangle(22, 22)], 0],
    ['a bitmap the page has not read over a line', [clear, line(20, 20), sprite('missing.tif', 0, 0, 640, 448)], 3],
    ['text under text that stays (its alpha past the GS\'s 1.0)', [clear, line(20, 20), line(24, 24, 3, [100, 100, 100, 160])], 3],
  ];
  for (const [name, items, lifted] of cases) it(name, () => {
    const got = seam(items);
    expect(got.lifted).toBe(lifted);
    expect(got.max).toBeLessThanOrEqual(3);                // bytes' rounding alone: each draw's, the canvas's colour and its alpha
  });

  // The list's lines scrolled away: their box is empty, and a popup's panel lies over where they would have been.
  const gone: [string, UiDrawItem][] = [
    ['under its clip', line(20, 300, 3, undefined, TEXT, { x0: 0, y0: 100, x1: 639, y1: 200 })], ['over its clip', line(20, 40, 3, undefined, TEXT, { x0: 0, y0: 100, x1: 639, y1: 200 })],
    ['beside its clip', line(20, 120, 3, undefined, TEXT, { x0: 100, y0: 100, x1: 200, y1: 200 })], ['below the frame', line(20, 470)], ['above it', line(20, -40)],
    ['left of it', line(-90, 120)], ['right of it', line(660, 120)], ['under a clip of nothing', line(20, 120, 3, undefined, TEXT, { x0: 30, y0: 150, x1: 20, y1: 140 })],
    ['a sprite below the frame', sprite(TEXT, 20, 470, 30, 484)],
  ];
  for (const [name, it_] of gone) it(`a line wholly ${name} is nothing to lift and nothing to cover, whatever lies over it`, () => {
    for (const over of [sprite('panel.tif', 10, -60, 700, 520), sprite(null, 10, -60, 700, 520, [0, 0, 0, 60]), sprite('panel.tif', 10, 130, 60, 320), sprite('panel.tif', -80, 100, 30, 500)]) {
      const items = [clear, line(20, 150), it_, over], unders = new UiTextUnders(), text = emptyText(), base = splitUiText(items, textures, text, undefined, unders);
      expect(text.count).toBe(3);                             // the line at 150 alone
      expect(base).toEqual([clear, it_, over]);
      expect(unders.drawn).toBeLessThanOrEqual(1);
      expect(seam(items).max).toBeLessThanOrEqual(3);
    }
  });

  it('a line part way out of its clip is lifted as far as it shows', () => {
    const got = seam([clear, line(20, 95, 3, undefined, TEXT, { x0: 0, y0: 100, x1: 639, y1: 200 }), line(620, 440), sprite('panel.tif', 10, 90, 45, 104), sprite('panel.tif', 600, 430, 700, 500)]);
    expect(got.lifted).toBe(6);
    expect(got.max).toBeLessThanOrEqual(3);
  });

  it('text wholly behind a popup is nowhere on the layer: the popup is the frame\'s own there, with no ghost', () => {
    for (const art of [sprite('opaque.tif', 0, 0, 200, 100), sprite('ramp.tif', 0, 0, 200, 100)]) {      // of one colour, of many
      const items = [clear, line(20, 20), art], { base, text } = lift(items), c = canvasOf(FULL_HD.width, FULL_HD.height);
      new UiTextPainter(c.target).paint(text, FULL_HD);
      expect(base).toEqual([clear, art]);
      expect(c.data.every((v) => v === 0)).toBe(true);
    }
  });

  it('an additive black quad adds nothing: the main menu\'s text is not faded by it', () => {
    const { text } = lift([clear, sprite('roller.tif', 300, 300, 320, 320), line(20, 20), sprite('roller.tif', 300, 300, 320, 320), sprite(null, 0, 0, 640, 448, [0, 0, 0, 254])]);
    expect([...text.data.slice(GLYPH.keep, GLYPH.keep + 4)]).toEqual([1, 0, 0, 0]);
  });

  it('a text\'s bind still sets the register where the quad after it needs it', () => {
    const items = [clear, sprite('roller.tif', 300, 300, 320, 320), line(20, 20), sprite(null, 100, 100, 200, 200, [10, 200, 10, 90])];
    const { base } = lift(items);
    expect(base).toHaveLength(4);
    const a = rasterizeUiDrawList(items, textures).frame.data, b = rasterizeUiDrawList(base, textures).frame.data;
    const o = (150 * 640 + 150) * 4;
    expect([...b.slice(o, o + 4)]).toEqual([...a.slice(o, o + 4)]);
  });

  it('what no lifted glyph covers is byte for byte the whole frame\'s', () => {
    const items = [clear, sprite('art.tif', 0, 0, 100, 60), line(20, 20), sprite('roller.tif', 60, 60, 90, 90), line(200, 200, 2, undefined, SYMBOL), sprite(null, 0, 0, 640, 448, [0, 0, 0, 30])];
    const { base, text } = lift(items), a = rasterizeUiDrawList(items, textures).frame.data, b = rasterizeUiDrawList(base, textures).frame.data;
    const under = new Uint8Array(640 * 448);
    for (let i = 0; i < text.count; i++) { const g = text.data.subarray(i * GLYPH_STRIDE); for (let y = g[2]!; y < g[4]!; y++) under.fill(1, y * 640 + g[1]!, y * 640 + g[3]!); }
    expect(under.some((v, p) => !v && [0, 1, 2, 3].some((k) => a[p * 4 + k] !== b[p * 4 + k]))).toBe(false);
  });
});

describe('the painter draws what changed and nothing else', () => {
  const at = (n: number, rgba?: Rgb4): UiDrawItem[] => [clear, line(20, 20, 3), line(300, 300, n, rgba)];
  const popup = (dim: number): UiDrawItem[] => [...at(3), sprite('panel.tif', 10, 10, 320, 330, [60, 60, 60, dim]), line(40, 60)];
  const listOf = (items: UiDrawItem[]) => lift(items).text;

  it('the same text again puts nothing and samples nothing', () => {
    const c = canvasOf(FULL_HD.width, FULL_HD.height), p = new UiTextPainter(c.target);
    p.paint(listOf(at(3)), FULL_HD);
    const { sampled, puts } = p.stats;
    expect(puts).toBeGreaterThan(0);
    for (let i = 0; i < 5; i++) p.paint(listOf(at(3)), FULL_HD);
    expect(p.stats).toEqual({ sampled, puts });
  });

  it('a pulsing line redraws its own rectangle from the masks it has', () => {
    const c = canvasOf(FULL_HD.width, FULL_HD.height), p = new UiTextPainter(c.target);
    p.paint(listOf(at(3)), FULL_HD);
    const { sampled } = p.stats;
    c.puts.length = 0;
    p.paint(listOf(at(3, [128, 100, 90, 128])), FULL_HD);
    expect(p.stats.sampled).toBe(sampled);
    expect(c.puts).toHaveLength(1);
    const [x, y, w, h] = c.puts[0]! as [number, number, number, number], s = FULL_HD.scale;
    expect(x).toBeGreaterThan(FULL_HD.x + 298 * s); expect(y).toBeGreaterThan(298 * s);
    expect(w).toBeLessThan(36 * s); expect(h).toBeLessThan(16 * s);
  });

  it('what is drawn over a text is drawn once: again only when it changes, and put again only when it changes under the text', () => {
    const c = canvasOf(FULL_HD.width, FULL_HD.height), p = new UiTextPainter(c.target), unders = new UiTextUnders();
    const frame = (arrow: number, dim: number) => {
      const text = emptyText();
      splitUiText([clear, line(20, 20), sprite('panel.tif', 0, 0, 640, 448, [0, 0, 0, dim]), sprite('art.tif', 48, 30, 80, 62, [128, 128, 128, arrow])], textures, text, undefined, unders);
      p.paint(text, FULL_HD);
    };
    frame(100, 60);
    const { puts } = p.stats;
    frame(100, 60);
    expect([unders.drawn, p.stats.puts]).toEqual([1, puts]);
    frame(90, 60);                                        // an arrow pulsing over the line's box, its corner clear there
    expect([unders.drawn, p.stats.puts]).toEqual([2, puts]);
    frame(90, 80);                                        // the background dims further
    expect(unders.drawn).toBe(3);
    expect(p.stats.puts).toBeGreaterThan(puts);
  });

  it('any run of changes leaves the canvas a fresh draw would', () => {
    const c = canvasOf(FULL_HD.width, FULL_HD.height), p = new UiTextPainter(c.target);
    const steps: UiDrawItem[][] = [at(3), at(5), at(2, [60, 60, 0, 90]), [clear, line(300, 300, 4)], popup(20), popup(90), [clear], at(4), [clear, line(24, 24), line(20, 20, 3, undefined, SYMBOL)]];
    for (const items of steps) {
      p.paint(listOf(items), FULL_HD);
      const fresh = canvasOf(FULL_HD.width, FULL_HD.height);
      new UiTextPainter(fresh.target).paint(listOf(items), FULL_HD);
      expect(Buffer.compare(Buffer.from(c.data.buffer), Buffer.from(fresh.data.buffer))).toBe(0);
    }
  });
});

describe('the canvas on the page', () => {
  let ctxs: Map<HTMLCanvasElement, ReturnType<typeof canvasOf>>, box = { width: 1920, height: 1080 }, warned: { mock: { calls: unknown[][] } }, throws = false;
  beforeEach(() => {
    ctxs = new Map(); box = { width: 1920, height: 1080 }; throws = false; told = [];
    warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('devicePixelRatio', 1);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      const c = canvasOf(2400, 1350); ctxs.set(this, c); return c.target as never;
    } as never);
    // As a browser has it: an element off the page or hidden has no box.
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLCanvasElement) {
      return (this.isConnected && !this.hidden ? box : { width: 0, height: 0 }) as DOMRect;
    });
    resetFrontEndTextForTest();
  });
  afterEach(() => {
    const said = warned.mock.calls.filter(([m]) => String(m).includes('[menu text]')).length;
    writeHudPreferences(defaultHudPreferences()); document.body.replaceChildren(); setBrightness(0.5); vi.unstubAllGlobals(); vi.restoreAllMocks();
    expect(said, 'the guard catches nothing but what a test throws into it').toBe(throws ? 1 : 0);
  });
  let told: string[] = [];
  const page = (now = () => 0, over?: () => HTMLCanvasElement) => {
    const twin = document.createElement('canvas'), gpu = document.createElement('canvas');
    twin.id = 'front-end'; gpu.id = 'front-end-gpu';
    document.body.append(twin, gpu, document.createElement('div'));
    const origin = screenOriginKeeper(document, window);
    const text = new FrontEndText({ doc: document, twin, over: over ?? (() => gpu), place: (el) => { el.style.position = 'fixed'; el.style.zIndex = '1000'; }, laid: () => origin.lay(), now, report: (row) => { told.push(row); } });
    const off = observeHudSmoothing((on) => { text.set(on); });
    return { twin, gpu, text, origin, stop: () => { off(); text.stop(); origin.stop(); } };
  };
  const items: UiDrawItem[] = [clear, line(20, 20), sprite('art.tif', 200, 200, 240, 240)];

  it('where the frame lies: as object-fit contain lays it, no more than four pixels to one, none when it is not enlarged', () => {
    expect(FULL_HD).toMatchObject({ width: 1920, height: 1080, y: 0 });
    expect(FULL_HD.scale).toBeCloseTo(1080 / 448, 9);
    expect(FULL_HD.x).toBeCloseTo((1920 - 640 * 1080 / 448) / 2, 9);
    expect(textView(3840, 2160, 1)!.scale).toBeLessThanOrEqual(4.001);
    expect(textView(640, 448, 1)).toBeNull();
    expect(textView(0, 0, 1)).toBeNull();
  });

  it('on by default: over the menus\' topmost canvas, under the touch layer, out of the pointer\'s way; its brightness the frame\'s', () => {
    const p = page();
    p.twin.className = 'mobile-game-frame';
    const base = p.text.lift(items, textures);
    const el = document.getElementById(FRONT_END_TEXT_ID) as HTMLCanvasElement;
    expect(base).toEqual([items[0], items[2]]);
    expect(el.previousElementSibling).toBe(p.gpu);
    expect([el.hidden, el.width, el.height, el.className, el.style.pointerEvents, el.style.objectFit]).toEqual([false, 1920, 1080, 'mobile-game-frame', 'none', 'fill']);
    setBrightness(0.1);
    expect(el.style.filter).toBe(brightnessFilter(0.1));
    expect(ctxs.get(el)!.data.some((v) => v !== 0)).toBe(true);
    p.stop();
    expect(document.getElementById(FRONT_END_TEXT_ID)).toBeNull();
  });

  it('off: the list itself, no canvas made; live both ways, from this tab or another', () => {
    writeHudPreferences({ ...defaultHudPreferences(), smoothing: false });
    const p = page();
    expect(p.text.lift(items, textures)).toBe(items);
    expect(document.getElementById(FRONT_END_TEXT_ID)).toBeNull();
    writeHudPreferences(defaultHudPreferences());
    expect(p.text.lift(items, textures)).not.toBe(items);
    const el = p.text.canvas!;
    expect(el.hidden).toBe(false);
    writeHudPreferences({ ...defaultHudPreferences(), smoothing: false });
    expect(p.text.lift(items, textures)).toBe(items);
    expect([el.hidden, el.width]).toEqual([true, 1]);
    p.stop();
  });

  it('a new screen\'s letters are sampled a few milliseconds a frame, the frame whole until all are there: never a part', () => {
    let t = 0;
    const p = page(() => (t += 5));                       // each look at the clock finds 5 ms gone: two letters a frame arriving, seven shown
    const words = (n: number, from = 0): UiDrawItem[] => [clear, { kind: 'glyphs', node: 'words', clip: null, quads: Array.from({ length: n }, (_, i) => ({ ...glyph(20 + i * 12, 20), u0: (from + i) / 8, u1: (from + i) / 8 + 10 })) }];
    const frames = (list: UiDrawItem[]) => { const whole: boolean[] = []; for (let k = 0; k < 8; k++) { whole.push(p.text.lift(list, textures) === list); expect(p.text.canvas!.hidden).toBe(whole.at(-1)); } return whole; };
    expect(frames(words(6))).toEqual([true, true, true, false, false, false, false, false]);   // all sampled in the third, put in the fourth
    expect(frames(words(7)), 'one letter typed').not.toContain(true);
    const next = frames(words(14, 20));
    expect(next[0], 'another screen').toBe(true);
    expect(next.at(-1)).toBe(false);
    p.stop();
  });

  it('a new screen gets the small budget whatever came before it: a blank frame, or a screen long still', () => {
    let t = 0;
    const p = page(() => (t += 5)), words = (from: number): UiDrawItem[] => [clear, { kind: 'glyphs', node: 'w', clip: null, quads: Array.from({ length: 30 }, (_, i) => ({ ...glyph(20 + (i % 10) * 12, 20 + Math.floor(i / 10) * 190), u0: (from + i) / 8, u1: (from + i) / 8 + 10 })) }];
    const blank: UiDrawItem[] = [clear];
    expect(p.text.lift(blank, textures)).toBe(blank);
    p.text.lift(words(0), textures);
    expect(p.text.stats.sampled, 'after a blank frame: 8 ms of letters').toBe(2);
    for (let k = 0; k < 30; k++) p.text.lift(words(0), textures);
    expect([p.text.canvas!.hidden, p.text.stats.sampled]).toEqual([false, 30]);
    t += 1000;                                                // it stands a while
    p.text.lift(words(40), textures);
    expect(p.text.stats.sampled - 30, 'a screen that was shown: one tick of them').toBe(7);
    p.stop();
  });

  it('while a screen\'s letters arrive its list is split once, not every tick', () => {
    let t = 0;
    const p = page(() => (t += 5)), split = vi.spyOn(UiTextUnders.prototype, 'start');
    const list: UiDrawItem[] = [clear, { kind: 'glyphs', node: 'w', clip: null, quads: Array.from({ length: 12 }, (_, i) => ({ ...glyph(20 + i * 12, 20), u0: i / 8, u1: i / 8 + 10 })) }];
    let ticks = 0;
    while (p.text.lift(list, textures) === list) ticks++;
    expect(ticks).toBeGreaterThan(4);
    expect(split, 'for the letters, then for the frame they are all ready for').toHaveBeenCalledTimes(2);
    expect(p.text.stats.sampled).toBe(12);
    p.stop();
  });

  it('a small window, then a larger one: the frame whole, then its text apart', () => {
    box = { width: 600, height: 400 };
    const p = page();
    expect(p.text.lift(items, textures)).toBe(items);
    box = { width: 1280, height: 896 };
    expect(p.text.lift(items, textures), 'the box is read again only when the page says it changed').toBe(items);
    window.dispatchEvent(new Event('resize'));
    expect(p.text.lift(items, textures)).not.toBe(items);
    p.stop();
  });

  it('the match\'s leave lets the pixels go; the next frame draws them all again', () => {
    const p = page(), frame = () => { p.text.lift(items, textures); };
    frame();
    const el = p.text.canvas!, { puts } = p.text.stats;
    p.text.rest();
    expect([el.hidden, el.width, el.height]).toEqual([true, 1, 1]);
    frame();
    expect([el.hidden, el.width]).toEqual([false, 1920]);
    expect(p.text.stats.puts).toBeGreaterThan(puts);
    p.stop();
  });

  const moved = (el: HTMLElement) => [el.style.getPropertyValue('--s2u-origin-x'), el.style.getPropertyValue('--s2u-origin-y')];
  it('SCREEN POSITION: the text stands where the frame does, at its first show, after an arrival, after a match', () => {
    let t = 0, step = 0;
    const p = page(() => (t += step)), show = () => { for (let k = 0; k < 20 && p.text.canvas?.hidden !== false; k++) p.text.lift(items, textures); };
    p.origin.set(20, -10);
    const want = moved(p.twin);
    expect(want.map((v) => Math.round(parseFloat(v) * 10) / 10)).toEqual([48.2, -24.1]);
    show();
    expect(moved(p.text.canvas!)).toEqual(want);
    // The match: both hidden, the origin laid on boxes of nothing; then the menus back, the letters arriving over frames.
    p.text.rest(); p.twin.hidden = true; p.origin.lay();
    expect(moved(p.text.canvas!)).toEqual(['0px', '0px']);
    p.twin.hidden = false; step = 5; p.origin.lay();
    p.text.lift(items, textures);
    expect(p.text.canvas!.hidden, 'still arriving').toBe(true);
    show();
    expect(moved(p.text.canvas!)).toEqual(want);
    p.origin.set(-4, 6);                                      // moved while it shows
    expect(moved(p.text.canvas!)).toEqual(moved(p.twin));
    p.stop();
  });

  it('text leaves the frame only for a canvas on the page: the topmost gone, it lies on the frame\'s own; that gone too, the frame keeps it', () => {
    const away = document.createElement('canvas'), p = page(undefined, () => away);       // a GPU canvas let go for the session
    expect(p.text.lift(items, textures)).not.toBe(items);
    expect(p.text.canvas!.isConnected).toBe(true);
    expect(p.twin.nextElementSibling).toBe(p.text.canvas);
    p.text.canvas!.remove();                                  // taken off by someone: put back, the filter with it
    setBrightness(0.1);
    expect(p.text.lift(items, textures)).not.toBe(items);
    expect([p.text.canvas!.isConnected, p.text.canvas!.style.filter]).toEqual([true, brightnessFilter(0.1)]);
    p.twin.hidden = true;
    expect(p.text.lift(items, textures), 'the menus hidden').toBe(items);
    expect(p.text.canvas!.hidden).toBe(true);
    p.twin.hidden = false; p.twin.remove(); p.text.canvas!.remove();
    expect(p.text.lift(items, textures), 'nothing on the page').toBe(items);
    p.stop();
  });

  it('the browser takes the canvas\'s pixels and gives them back: the frame whole meanwhile, then every letter put again', () => {
    const p = page();
    p.text.lift(items, textures);
    const el = p.text.canvas!, c = ctxs.get(el)!, drawn = c.data.slice(), { sampled } = p.text.stats;
    c.data.fill(0);
    el.dispatchEvent(new Event('contextlost'));
    expect(p.text.lift(items, textures)).toBe(items);
    expect(el.hidden).toBe(true);
    el.dispatchEvent(new Event('contextrestored'));
    expect(p.text.lift(items, textures)).not.toBe(items);
    expect(el.hidden).toBe(false);
    expect(Buffer.compare(Buffer.from(c.data), Buffer.from(drawn))).toBe(0);
    expect(p.text.stats.sampled, 'from the letters it has').toBe(sampled);
    p.stop();
  });

  it('a match that starts while a screen\'s letters arrive finds none of them held', () => {
    let t = 0;
    const p = page(() => (t += 5));
    const arriving: UiDrawItem[] = [clear, { kind: 'glyphs', node: 'w', clip: null, quads: Array.from({ length: 12 }, (_, i) => ({ ...glyph(20 + i * 12, 20), u0: i / 8, u1: i / 8 + 10 })) }];
    for (const round of ['before the first screen', 'after a match']) {
      p.text.lift(arriving, textures);
      expect(p.text.stats.held, round).toBeGreaterThan(0);
      p.text.rest();
      expect(p.text.stats.held, round).toBe(0);
    }
    p.stop();
  });

  it('another display\'s pixel ratio, with no resize said, is read at the next frame', () => {
    const p = page();
    p.text.lift(items, textures);
    expect(p.text.canvas!.width).toBe(1920);
    vi.stubGlobal('devicePixelRatio', 1.25);
    p.text.lift(items, textures);
    expect([p.text.canvas!.width, p.text.canvas!.height]).toEqual([2400, 1350]);
    p.stop();
  });

  // The guard, apart from any bug it may one day meet: each part made to throw by the test.
  for (const [what, breaks] of [
    ['the split', () => vi.spyOn(UiTextUnders.prototype, 'start').mockImplementation(() => { throw new RangeError('made up'); })],
    ['the letters', () => vi.spyOn(UiTextPainter.prototype, 'ready').mockImplementation(() => { throw new RangeError('made up'); })],
    ['the painting', () => vi.spyOn(UiTextPainter.prototype, 'paint').mockImplementation(() => { throw new RangeError('made up'); })],
    ['the making', () => vi.spyOn(HTMLCanvasElement.prototype, 'setAttribute').mockImplementation(() => { throw new RangeError('made up'); })],
  ] as const) it(`${what} throwing never reaches the menu: that frame and every later one whole, one console line, off for the page`, () => {
    throws = true;
    const p = page(), other = page();
    const shown = canvasOf(640, 448), target = { createImageData: shown.target.createImageData, putImageData: (img: { width: number; height: number; data: Uint8ClampedArray }) => { shown.data.set(img.data); } };
    const s = session(p.text, items), whole = Buffer.from(rasterizeUiDrawList(items, textures).frame.data);
    const spy = breaks();
    s.render(target);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(Buffer.compare(Buffer.from(shown.data), whole)).toBe(0);
    for (let k = 0; k < 5; k++) { s.render(target); expect(other.text.lift(items, textures)).toBe(items); }
    expect(spy, 'not tried again').toHaveBeenCalledTimes(1);
    expect(Buffer.compare(Buffer.from(shown.data), whole)).toBe(0);
    expect(document.getElementById(FRONT_END_TEXT_ID)).toBeNull();
    expect(told.map((row) => JSON.parse(row) as unknown), 'one row for the error beacon').toEqual([{ v: 1, s: 'menu-text', lv: 'off', why: 'RangeError: made up' }]);
    p.stop(); other.stop();
  });

  it('the beacon\'s row carries an engine\'s own words, never those of an error that could quote a player or his files', () => {
    throws = true;
    const p = page();
    vi.spyOn(UiTextPainter.prototype, 'paint').mockImplementation(() => { throw new Error('no such file: Marlin.iso'); });
    expect(p.text.lift(items, textures)).toBe(items);
    expect(told).toEqual([JSON.stringify({ v: 1, s: 'menu-text', lv: 'off', why: 'Error' })]);
    p.stop();
  });

  // A fade changes every letter every tick. The clock is the test's: each paint over the whole screen takes `cost`
  // milliseconds, any other `small`; a menu tick is 33.
  describe('a fade on a slow machine: the frame keeps its text until the fade has stopped', () => {
    const { trialMs, costlyMs, settledMs, tickMs } = UI_TEXT_YIELD_ADAPTATION;
    const screen = (dim: number, pulse = 0): UiDrawItem[] => [clear, line(20, 20), line(600, 420), line(300, 200, 3, [128, 128 - pulse, 128, 128]), sprite(null, 0, 0, 640, 448, [0, 0, 0, dim])];
    function run(cost: (paint: number) => number, small = 1) {
      let t = 1000, paints = 0;
      const p = page(() => t), paint = UiTextPainter.prototype.paint, shown: boolean[] = [];
      vi.spyOn(UiTextPainter.prototype, 'paint').mockImplementation(function (this: UiTextPainter, ...a) { const r = paint.apply(this, a); t += this.last === 'wide' ? cost(paints++) : small; return r; });
      /** One tick: whether the layer showed the text (and the frame had none), or the frame kept it. */
      const tick = (list: UiDrawItem[], ms = 33): boolean => {
        const from = t, crisp = p.text.lift(list, textures) !== list;
        expect(p.text.canvas!.hidden).toBe(!crisp);
        shown.push(crisp); t = Math.max(t, from + ms);
        return crisp;
      };
      return { p, tick, shown, paints: () => paints, switches: () => shown.filter((v, i) => i > 0 && v !== shown[i - 1]).length };
    }
    const fade = (n: number) => Array.from({ length: n }, (_, k) => 120 - Math.round((120 * k) / n));

    it('a fast one shows crisp text from the first tick to the last', () => {
      const r = run(() => trialMs - 1);
      for (const dim of fade(42)) r.tick(screen(dim));
      for (let k = 0; k < 10; k++) r.tick(screen(0));
      expect(r.shown).not.toContain(false);
      expect(r.paints()).toBe(43);                               // 42 levels, and the last
      r.p.stop();
    });

    it('a slow one opening a screen: two paints tried out of sight, then none; crisp once, after the fade', () => {
      const r = run(() => costlyMs);
      for (const dim of fade(42)) r.tick(screen(dim));
      expect(r.shown).not.toContain(true);
      expect(r.paints()).toBe(2);
      let after = 0;
      while (!r.tick(screen(0, after % 5))) after++;               // the focused line pulses on
      expect(after * 33).toBeLessThanOrEqual(2 * settledMs + 33);
      for (let k = 0; k < 60; k++) r.tick(screen(0, k % 5));
      expect(r.switches()).toBe(1);
      expect(r.paints()).toBe(3);
      r.p.stop();
    });

    it('a screen is tried by a stricter limit than it is kept by: paints grow as a fade lifts, and a few crisp ticks and back would show', () => {
      const r = run((n) => (n < 2 ? trialMs : tickMs + 5));          // this hub at 4K: 22 ms at the fade's foot, 35 at its top
      for (const dim of fade(42)) r.tick(screen(dim));
      expect(r.shown).not.toContain(true);
      expect(r.paints()).toBe(2);
      r.p.stop();
    });

    it('a popup\'s letters in the middle of a screen\'s own fade do not take its text away', () => {
      const r = run(() => 5), sample = UiTextPainter.prototype.ready;
      for (const dim of fade(42).slice(0, 10)) r.tick(screen(dim));
      let t = 0;
      vi.spyOn(UiTextPainter.prototype, 'ready').mockImplementation(function (this: UiTextPainter, list, view, _spent, on) { t = 0; return sample.call(this, list, view, () => (t += 10) >= 60, on); });   // nine letters, 10 ms each
      const words: UiDrawItem = { kind: 'glyphs', node: 'popup', clip: null, quads: Array.from({ length: 5 }, (_, i) => ({ ...glyph(200 + i * 12, 100), u0: 1 + i / 8, u1: 11 + i / 8 })) };
      for (const dim of fade(42).slice(10)) r.tick([...screen(dim), words]);
      expect(r.shown).not.toContain(false);
      r.p.stop();
    });

    it('a machine so slow that one paint outlasts the settling time still tries only two', () => {
      const r = run(() => settledMs + 40);
      for (const dim of fade(42)) r.tick(screen(dim));
      expect(r.paints()).toBe(2);
      for (let k = 0; k < 12; k++) r.tick(screen(0, k % 5));
      expect([r.shown.at(-1), r.switches(), r.paints()]).toEqual([true, 1, 3]);
      r.p.stop();
    });

    it('the next screens on a machine found slow: no paint tried, each crisp once, after its fade', () => {
      const r = run(() => costlyMs * 4);
      for (const round of [1, 2, 3]) {
        const before = r.paints();
        for (const dim of fade(42)) r.tick(screen(dim, round));
        for (let k = 0; k < 12; k++) r.tick(screen(0, round));
        expect(r.shown.at(-1), `screen ${round}`).toBe(true);
        expect(r.paints() - before, `screen ${round}`).toBe(3);     // the first: two tried and the one shown; then two seen as the fade begins and the one shown
      }
      r.p.text.rest();                                           // a match between: a screen coming up again, nothing of it on view
      const before = r.paints();
      for (const dim of fade(42)) expect(r.tick(screen(dim))).toBe(false);
      for (let k = 0; k < 12; k++) r.tick(screen(0));
      expect([r.shown.at(-1), r.paints() - before]).toEqual([true, 1]);
      r.p.stop();
    });

    it('a screen that came up crisp stays so while its fade runs, though its paints grow dear; not where one fills the tick', () => {
      const dear = run((n) => (n < 4 ? 8 : costlyMs + 6));
      for (const dim of fade(42)) dear.tick(screen(dim));
      expect(dear.shown).not.toContain(false);
      for (let k = 0; k < 10; k++) dear.tick(screen(0, k % 5));
      for (const dim of fade(30).reverse()) dear.tick(screen(dim));   // the next fade is weighed by the common rule
      expect(dear.switches()).toBe(1);
      dear.p.stop();
      const full = run((n) => (n < 4 ? 8 : tickMs + 1));
      for (const dim of fade(42)) full.tick(screen(dim));
      expect(full.shown.slice(0, 8)).toEqual([true, true, true, true, true, false, false, false]);
      expect(full.switches()).toBe(1);
      full.p.stop();
    });

    it('a slow one with the text shown when a fade begins: one change to the frame\'s text, one back', () => {
      const r = run((n) => (n === 0 ? 1 : costlyMs * 3));           // the screen came up cheaply
      for (let k = 0; k < 5; k++) expect(r.tick(screen(0))).toBe(true);
      const list = [...fade(30).reverse(), ...Array.from({ length: 30 }, () => 120)];
      for (const dim of list) r.tick(screen(dim));
      expect(r.shown.slice(5, 8)).toEqual([true, false, false]);
      expect(r.shown.at(-1)).toBe(true);
      expect(r.switches()).toBe(2);
      r.p.stop();
    });

    it('a fade that holds a level for three ticks is one fade', () => {
      const r = run(() => costlyMs);
      for (const dim of fade(20)) for (let k = 0; k < 3; k++) r.tick(screen(dim));
      expect(r.shown).not.toContain(true);
      r.p.stop();
    });

    it('one slow paint alone, a hiccup, changes nothing that shows and holds an opening screen one tick', () => {
      const r = run((n) => (n === 0 || n === 10 ? costlyMs * 2 : 5));
      for (const dim of fade(42)) r.tick(screen(dim));
      expect(r.shown.indexOf(true)).toBe(1);
      expect(r.switches()).toBe(1);
      r.p.stop();
    });

    it('a pulsing line never takes the text away, however slow the machine', () => {
      const r = run(() => 1, costlyMs * 2);
      for (let k = 0; k < 40; k++) expect(r.tick(screen(0, k % 7))).toBe(true);
      r.p.stop();
    });

    it('a still screen on a slow machine comes up, its letters painted once', () => {
      const r = run(() => costlyMs * 4);
      for (let k = 0; k < 20; k++) r.tick(screen(0));
      expect(r.shown.at(-1)).toBe(true);
      expect([r.switches(), r.paints()]).toEqual([1, 1]);
      r.p.stop();
    });

    it('the in-match Options, asked several times a menu tick, does not take a repeated frame for the fade\'s end', () => {
      const r = run(() => costlyMs);
      for (const dim of fade(42)) for (let k = 0; k < 5; k++) r.tick(screen(dim), 7);
      expect(r.shown).not.toContain(true);
      r.p.stop();
    });
  });

  // The session's own `render`, over each of the menus' two drawers.
  const session = (text: FrontEndText, last: UiDrawItem[]) => Object.assign(Object.create(FrontEndSession.prototype), { text, last, textures, lobbyArmory: null, moviePicture: () => null, perf: null, presenter: null }) as FrontEndSession;
  const smooth = (smoothing: boolean) => writeHudPreferences({ ...defaultHudPreferences(), smoothing });

  it('the GPU path: an unchanged frame is still skipped with the text lifted, and a toggle is never left on the canvas', () => {
    const p = page(), f = fakeGl(), gpu = new GpuUiPresenter(createUiGpuBackend(f.canvas as unknown as HTMLCanvasElement, { transparent: false })!);
    const s = session(p.text, items), draw = () => { s.render(gpu); return gpu.last!; };
    const whole = rasterizeUiDrawList(items, textures).frame, bare = rasterizeUiDrawList([items[0]!, items[2]!], textures).frame;
    // The GPU's f32 blend against the software's, within the twin's recorded 3 levels; text gone or left behind is far past it.
    const same = (a: Rgba | null, b: Rgba) => a!.data.every((v, i) => Math.abs(v - b.data[i]!) <= 3);
    expect(same(whole, bare)).toBe(false);
    expect(draw().unchanged).toBeUndefined();
    expect(same(gpu.readFrame(), bare)).toBe(true);
    const { puts } = p.text.stats;
    expect(draw().unchanged).toBe(true);
    expect(p.text.stats.puts).toBe(puts);
    smooth(false);
    expect(draw().unchanged).toBeUndefined();
    expect(same(gpu.readFrame(), whole)).toBe(true);
    expect(p.text.canvas!.hidden).toBe(true);
    expect(draw().unchanged).toBe(true);
    smooth(true);
    expect(draw().unchanged).toBeUndefined();
    expect(same(gpu.readFrame(), bare)).toBe(true);
    expect(p.text.canvas!.hidden).toBe(false);
    p.stop();
  });

  it('the software path: the same frame and the same text over it', () => {
    const p = page(), c = canvasOf(640, 448), s = session(p.text, items);
    const target = { createImageData: c.target.createImageData, putImageData: (img: { width: number; height: number; data: Uint8ClampedArray }) => { c.data.set(img.data); } };
    const shown = (list: UiDrawItem[]) => Buffer.compare(Buffer.from(c.data), Buffer.from(rasterizeUiDrawList(list, textures).frame.data));
    s.render(target);
    expect(s.presenter).toBeInstanceOf(CpuUiPresenter);
    expect(shown([items[0]!, items[2]!])).toBe(0);
    const text = p.text.canvas!;
    expect(text.hidden).toBe(false);
    smooth(false);
    s.render(target);
    expect(shown(items)).toBe(0);
    expect(text.hidden).toBe(true);
    p.stop();
  });
});
