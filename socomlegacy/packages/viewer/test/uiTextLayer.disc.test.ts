import { describe, expect, it, vi } from 'vitest';
import type { UiDrawItem } from '@s2u/ui';
import type { RasterOptions, UiTextures } from '../src/uiCompositorView';
import * as compositor from '../src/uiCompositorView';
import { planFrame } from '../src/uiFramePlan';
import { UI_GPU_TWIN_CORPUS_B, executeFramePlanOnTwin, twinStats } from '../src/uiGpuTwin';
import type { crispCoverage } from '../src/uiTextCrisp';
import { GLYPH, GLYPH_STRIDE, UiTextPainter, emptyText, splitUiText, textAtlas, type UiTextList, type UiTextTarget, type UiTextView } from '../src/uiTextLayer';
import { UiTextUnders } from '../src/uiTextUnder';
import { CORPUS_SKIP, HAVE_CORPUS_DISC, walkMenuCorpus, yieldToEventLoop, type CorpusEntry, type RecordedFrame } from './uiGpuCorpus';
import { filledScreens } from './uiTextFilled';

/**
 * MENU-FONT-SMOOTHING (a browser adaptation) on the disc's own screens: every frame of every entry of GM-04's corpus
 * (`./uiGpuCorpus`: the dialogs, the main menu, CREATE GAME, the ARMORY, the Settings overlay, the loader), and of the
 * lobby's screens with people and words in them (`./uiTextFilled`), a popup over each.
 *
 * - **Every frame is split**, as the page splits it, one after the other: nothing throws. (The first cut was checked on
 *   last frames only; thirteen dialogs threw while opening and a long notice threw on every frame.)
 * - **No screen is part crisp, part soft**: every letter is lifted. What stays in the frame is blank: the captions of two
 *   of the main menu's buttons, a space each, behind its roller.
 * - **The frame without its text** is the whole frame byte for byte wherever no lifted glyph stands, and the GPU's twin
 *   draws it within the tolerance it is held to on whole ones. This and the next on a sample (`STRIDE`) and each last frame.
 * - **The geometry**: with the plain sample in place of the Crisp one, the frame and the layer over it at one pixel to
 *   one are the whole frame, popups and fades over the text included.
 * - **Where the letters stand**, letter by letter, by font and by screen, at the scales windows have: the plain sample's ink
 *   centred where the frame's own is (the geometry at a scale), and the Crisp letter's edge, its half coverage, where
 *   the plain letter's is (the treatment moves none). The Crisp ink's own centre is held too, where the layer runs
 *   (past 1x): its contrast thins a capital's faint foot row, so it stands some hundredths higher with no edge moved.
 *   The first form of this test took one centroid over a whole screen's text. It read -0.262, -0.215 for Crisp letters and
 *   0.011, 0.020 for plain ones in the same places: one line's gain of ink against another's, 300 pixels away.
 *
 * A dev-disc test: no browser or GPU ran here. It skips without the disc, naming it.
 */
const rec = vi.hoisted(() => ({ on: false, frames: [] as { items: readonly UiDrawItem[]; textures: UiTextures; transparent: boolean }[] }));
vi.mock('../src/uiCompositorView', async (importOriginal) => {
  const actual = await importOriginal<typeof compositor>();
  return { ...actual, rasterizeUiDrawList: (items: readonly UiDrawItem[], textures: UiTextures, o?: RasterOptions) => {
    if (rec.on) rec.frames.push({ items: items.slice(), textures, transparent: o?.transparent === true });
    return actual.rasterizeUiDrawList(items, textures, o);
  } };
});
const recorder = { start: (): void => { rec.frames.length = 0; rec.on = true; }, stop: (): RecordedFrame[] => { rec.on = false; return rec.frames.splice(0); } };

const viewAt = (scale: number): UiTextView => ({ width: Math.round(640 * scale), height: Math.round(448 * scale), x: 0, y: 0, scale, frameScale: 1 });
const SCALES = [1, 2, 1080 / 448, 3];
/** Of the frames split, the ones drawn and compared: one in so many, and the last. */
const STRIDE = 10;
/** Whether any of a quad can be seen: in its clip and the frame. */
const seen = (x0: number, y0: number, x1: number, y1: number, c: { x0: number; y0: number; x1: number; y1: number } | null): boolean =>
  Math.max(x0, c?.x0 ?? 0, 0) < Math.min(x1, c ? c.x1 + 1 : 640, 640) && Math.max(y0, c?.y0 ?? 0, 0) < Math.min(y1, c ? c.y1 + 1 : 448, 448);
/** The software's frame; a transparent one premultiplied (what the page composites) unless `straight`. */
const raster = (items: readonly UiDrawItem[], e: CorpusEntry, straight = false): Uint8ClampedArray =>
  compositor.rasterizeUiDrawList(items, e.textures, { transparent: e.transparent, preDivide: !straight, quadCache: new compositor.UiQuadRasterCache(0) }).frame.data;
/** The frame's own sample: bilinear, the bitmap repeating (`UI_TEXTURE_FILTER_READING`). */
const plainCoverage: typeof crispCoverage = (s, u, v) => {
  const x = u - 0.5, y = v - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const at = (i: number, j: number): number => s.alpha[(((j % s.height) + s.height) % s.height) * s.width + (((i % s.width) + s.width) % s.width)]!;
  return (at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx) * (1 - fy) + (at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx) * fy;
};
/** A canvas in memory of a view's size. */
function canvasOf(v: UiTextView) {
  const data = new Uint8ClampedArray(v.width * v.height * 4);
  const target: UiTextTarget = {
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: (img, _dx, dy, sx, sy, sw, sh) => { for (let y = sy; y < sy + sh; y++) data.set(img.data.subarray((y * img.width + sx) * 4, (y * img.width + sx + sw) * 4), ((dy + y) * v.width + sx) * 4); },
  };
  return { data, target };
}
/** A letter's ink as put: its centre, and the centre of what is at least half covered, in frame pixels. */
function inkOf(v: UiTextView, sample?: typeof crispCoverage) {
  const ink = { n: 0, x: 0, y: 0, half: 0, hx: 0, hy: 0 };
  const painter = new UiTextPainter({
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: (img, _dx, dy, sx, sy, sw, sh) => {
      for (let y = sy; y < sy + sh; y++) for (let x = sx; x < sx + sw; x++) { const a = img.data[(y * img.width + x) * 4 + 3]!; ink.n += a; ink.x += a * (x + 0.5); ink.y += a * (dy + y + 0.5); if (a >= 128) { ink.half++; ink.hx += x + 0.5; ink.hy += dy + y + 0.5; } }
    },
  }, sample, 64);
  return (list: UiTextList): number[] | null => {
    painter.paint(emptyText(), v);
    Object.assign(ink, { n: 0, x: 0, y: 0, half: 0, hx: 0, hy: 0 });
    painter.paint(list, v);
    return ink.half ? [ink.x / ink.n, ink.y / ink.n, ink.hx / ink.half, ink.hy / ink.half].map((c) => c / v.scale) : null;
  };
}
/** Letters' offsets, each weighed by its ink. */
interface Letter { ink: number; crisp: number[]; plain: number[]; edge: number[] }
interface Offset { n: number; sum: number[]; worst: number }
const offset = (): Offset => ({ n: 0, sum: SCALES.flatMap(() => [0, 0]), worst: 0 });
const add = (o: Offset, d: readonly number[], ink: number): void => { o.n += ink; d.forEach((v, i) => { o.sum[i]! += v * ink; o.worst = Math.max(o.worst, Math.abs(v)); }); };
const mean = (o: Offset): number[] => o.sum.map((v) => v / o.n);
const say = (o: Offset): string => SCALES.map((s, i) => `${s === Math.round(s) ? s : s.toFixed(2)}x ${mean(o)[i * 2]!.toFixed(3)},${mean(o)[i * 2 + 1]!.toFixed(3)}`).join(' ');

describe.skipIf(!HAVE_CORPUS_DISC)(`the menus' text layer on the disc's dialogs${CORPUS_SKIP}`, () => {
  it('every screen\'s text is lifted, the rest is drawn as it was, and the letters stand where they stood', async () => {
    const inks = new Set<string>(), strayed: string[] = [], twin: string[] = [], seams: string[] = [], staying = new Map<string, number>();
    const fonts = new Map<string, Record<'crisp' | 'plain' | 'edge', Offset>>(), screens = new Map<string, Record<'crisp' | 'plain' | 'edge', Offset>>(), letters = new Map<string, Letter | null>();
    const crispInk = SCALES.map((s) => inkOf(viewAt(s))), plainInk = SCALES.map((s) => inkOf(viewAt(s), plainCoverage));
    let entries = 0, frames = 0, drawn = 0, most = 0, lifted = 0, pixels = 0, off = 0, worst = 0, covered = 0, seam = 0;

    const whites = new Map<compositor.UiBitmap, compositor.UiBitmap>();
    const white = (b: compositor.UiBitmap): compositor.UiBitmap => { let w = whites.get(b); if (!w) whites.set(b, w = { width: b.width, height: b.height, data: b.data.map((v, i) => (i % 4 === 3 ? v : 255)) as Uint8ClampedArray }); return w; };

    /** A letter's ink against the frame's own drawing of it, at each scale: across, down; null for one of no ink. */
    const letter = (list: UiTextList, o: number): Letter | null => {
      const g = list.data.slice(o, o + GLYPH_STRIDE), { bitmap } = list.atlases[g[0]!]!;
      const key = `${bitmap.width}x${bitmap.height} ${[...g.slice(GLYPH.u0, GLYPH.v1 + 1)].join(',')} ${g[3]! - g[1]!} ${g[4]! - g[2]!} ${g[1]! % 1} ${g[2]! % 1}`;
      const known = letters.get(key);
      if (known !== undefined) return known;
      // The letter alone, white and whole, well inside the frame.
      const left = 100 + (g[1]! % 1), top = 100 + (g[2]! % 1);
      g.set([0, left, top, left + g[3]! - g[1]!, top + g[4]! - g[2]!]); g.set([0, 0, 640, 448, 128, 128, 128, 128, 1, 0, 0, 0, -1], GLYPH.cx0);
      const quad = { code: 0, texture: 'it', shadow: false, left: g[1]!, top: g[2]!, right: g[3]!, bottom: g[4]!, u0: g[5]!, v0: g[6]!, u1: g[7]!, v1: g[8]!, rgba: [128, 128, 128, 128] as [number, number, number, number] };
      const frame = compositor.rasterizeUiDrawList([{ kind: 'clear', rgb: [0, 0, 0] }, { kind: 'glyphs', node: '', clip: null, quads: [quad] }], () => white(bitmap)).frame.data;
      let n = 0, x = 0, y = 0;
      for (let j = 99; j < 180; j++) for (let i = 99; i < 180; i++) { const a = frame[(j * 640 + i) * 4]!; n += a; x += a * (i + 0.5); y += a * (j + 0.5); }
      const one: UiTextList = { count: 1, data: Float64Array.from(g), atlases: [list.atlases[list.data[o]!]!], unders: [] };
      const centres = (inks: typeof crispInk): (number[] | null)[] => inks.map((ink) => ink({ ...one, data: one.data.slice() }));
      const crisp = centres(crispInk), plain = centres(plainInk);
      const kept = n > 500 && [...crisp, ...plain].every((c) => c !== null) ? {
        ink: n, crisp: crisp.flatMap((c) => [c![0]! - x / n, c![1]! - y / n]), plain: plain.flatMap((c) => [c![0]! - x / n, c![1]! - y / n]),
        edge: crisp.flatMap((c, i) => [c![2]! - plain[i]![2]!, c![3]! - plain[i]![3]!]),
      } : null;
      letters.set(key, kept);
      return kept;
    };

    const check = async (e: CorpusEntry): Promise<void> => {
      entries++;
      const unders = new UiTextUnders(), text = emptyText();
      for (const [i, items] of e.frames.entries()) {
        frames++;
        let base: readonly UiDrawItem[];
        try { base = splitUiText(items, e.textures, text, undefined, unders); } catch (cause) { throw new Error(`${e.name}, frame ${i}: the split threw`, { cause }); }
        let left = 0;
        for (const it of base) {
          if (it.kind === 'glyphs') for (const q of it.quads) { if (q.rgba[3] === 0 || !textAtlas(q.texture) || !seen(q.left, q.top, q.right, q.bottom, it.clip)) continue; left++; if (q.code !== 32) inks.add(`${e.name} ${it.node} ${q.code}`); }
          else if (it.kind === 'sprite' && it.texture && it.rgba[3] !== 0 && textAtlas(it.texture) && seen(it.x0, it.y0, it.x1, it.y1, it.clip)) { left++; inks.add(`${e.name} ${it.node}`); }
        }
        most = Math.max(most, text.count);
        const last = i === e.frames.length - 1;
        if (last) { lifted += text.count; if (text.unders.length) covered++; if (left) staying.set(e.name, left); }
        if (last || i % STRIDE === 0) { drawn++; compare(e, items, base, text, last); }
        if (i % 50 === 49) await yieldToEventLoop();
      }
    };
    /** One frame drawn whole, and as the frame and the layer over it. */
    const compare = (e: CorpusEntry, items: readonly UiDrawItem[], base: readonly UiDrawItem[], text: UiTextList, last: boolean): void => {
      const whole = raster(items, e), under = raster(base, e), stands = new Uint8Array(640 * 448);
      for (let i = 0; i < text.count; i++) {
        const g = text.data.subarray(i * GLYPH_STRIDE);
        const x0 = Math.max(g[GLYPH.left]!, g[GLYPH.cx0]!), x1 = Math.min(g[GLYPH.right]!, g[GLYPH.cx1]!), y1 = Math.min(g[GLYPH.bottom]!, g[GLYPH.cy1]!);
        if (x1 > x0) for (let y = Math.max(0, Math.floor(Math.max(g[GLYPH.top]!, g[GLYPH.cy0]!))); y < y1; y++) stands.fill(1, y * 640 + Math.floor(x0), y * 640 + Math.ceil(x1));
      }
      if (stands.some((v, p) => !v && [0, 1, 2, 3].some((k) => whole[p * 4 + k] !== under[p * 4 + k]))) strayed.push(e.name);

      const plan = planFrame(base, e.textures, { transparent: e.transparent, blend: 'exact' });
      if (plan.verdict !== 'gpu') twin.push(`${e.name}: ${plan.why[0]}`);
      else {
        const got = executeFramePlanOnTwin(plan), st = twinStats(got.frame, { width: 640, height: 448, data: raster(base, e, true) }, got.exact, got.models);
        if (st.exactDiffering) twin.push(`${e.name}: ${st.exactDiffering} exact-class pixels differ`);
        pixels += st.pixels; off += st.quads.atLeast[0]!; worst = Math.max(worst, ...st.quads.maxAbs);
      }

      // The geometry: the plain sample at 1:1 over the frame (its corners unrounded: the ARMORY's are fractional).
      {
        const c = canvasOf(viewAt(1));
        new UiTextPainter(c.target, plainCoverage, 1 << 20).paint({ ...text, data: text.data.slice(), atlases: text.atlases.map((a) => ({ ...a, mode: 1 as const })) }, viewAt(1));   // the symbols' markings plain too
        let most = 0, at = 0;
        for (let p = 0; p < whole.length; p += 4) { const a = c.data[p + 3]! / 255; for (let k = 0; k < 3; k++) { const d = Math.abs(c.data[p + k]! * a + under[p + k]! * (1 - a) - whole[p + k]!); if (d > most) { most = d; at = p / 4; } } }
        seam = Math.max(seam, most);
        if (most > 4) seams.push(`${e.name}: ${most.toFixed(1)} at ${at % 640},${Math.floor(at / 640)}`);
      }

      if (!last) return;
      const sums = (): Record<'crisp' | 'plain' | 'edge', Offset> => ({ crisp: offset(), plain: offset(), edge: offset() }), screen = sums();
      for (let i = 0; i < text.count; i++) {
        const o = i * GLYPH_STRIDE, d = letter(text, o);
        if (!d) continue;
        const bitmap = text.atlases[text.data[o]!]!.bitmap, name = `${bitmap.width}x${bitmap.height}`;
        let f = fonts.get(name);
        if (!f) fonts.set(name, f = sums());
        for (const k of ['crisp', 'plain', 'edge'] as const) { add(f[k], d[k], d.ink); add(screen[k], d[k], d.ink); }
      }
      if (screen.crisp.n) screens.set(e.name, screen);
    };
    await walkMenuCorpus(recorder, check);
    for (const f of await filledScreens()) await check({ ...f, transparent: false });

    // eslint-disable-next-line no-console
    console.info([
      `MENU-FONT-SMOOTHING corpus: ${entries} screens, ${frames} frames split, ${drawn} drawn and compared, at most ${most} glyphs a frame; on the last frames ${lifted} glyphs lifted, ${covered} screens with something drawn over text; in the frame as before: ${[...staying].map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`,
      `  the twin on the lifted frames: outside the models max |d| ${worst}, ${(1e6 * off / pixels).toFixed(2)} ppm; the plain sample at 1:1 against the whole frame: max |d| ${seam.toFixed(2)}`,
      `  each letter's ink against the frame's own, mean across,down in frame pixels (${letters.size} distinct letters):`,
      ...[...fonts].map(([k, f]) => `  font ${k}: crisp ink ${say(f.crisp)} (one letter at most ${f.crisp.worst.toFixed(3)}); plain ink ${say(f.plain)} (at most ${f.plain.worst.toFixed(3)}); crisp edge against plain ${say(f.edge)} (at most ${f.edge.worst.toFixed(3)})`),
      ...[...screens].map(([k, o]) => `  screen ${k}: crisp ink ${say(o.crisp)}; plain ink ${say(o.plain)}; edge ${say(o.edge)}`),
    ].join('\n'));
    expect(entries, 'the corpus and the filled screens').toBe(116 + 4);
    expect(frames).toBeGreaterThan(8_000);
    expect(lifted).toBeGreaterThan(30_000);
    expect([...inks], 'letters left in the frame, on any frame').toEqual([]);
    expect(staying, 'blanks left in the frame: two of the main menu\'s captions, behind its roller').toEqual(new Map([['dlgMenu.rdr', 4], ['dlgMenu + MENULOOP (300 frames)', 4]]));
    expect(strayed, 'entries with a pixel changed where no lifted glyph stands').toEqual([]);
    expect(twin, 'the GPU draws every one, its exact class byte for byte').toEqual([]);
    const bound = UI_GPU_TWIN_CORPUS_B['1x exact'];
    expect(worst).toBeLessThanOrEqual(bound.quadsMaxAbs);
    expect(1e6 * off / pixels).toBeLessThanOrEqual(bound.quadsPpm);
    expect(seams, 'the frame and the layer together are not the whole frame').toEqual([]);
    for (const [k, f] of fonts) for (const what of ['crisp', 'plain', 'edge'] as const) for (const v of mean(f[what])) expect(Math.abs(v), `font ${k}, ${what}: ${say(f[what])}`).toBeLessThan(0.1);
    for (const [k, o] of screens) for (const what of ['crisp', 'plain', 'edge'] as const) for (const v of mean(o[what]).slice(what === 'crisp' ? 2 : 0)) expect(Math.abs(v), `screen ${k}, ${what}: ${say(o[what])}`).toBeLessThan(0.1);
  }, 1_800_000);
});
