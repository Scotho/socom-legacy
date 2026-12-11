/**
 * LOAD-FRAME-REUSE (a browser memory adaptation, product track; no pixel changed): `CpuUiPresenter`'s `reuseFrame` keeps
 * one frame store between presents and draws into it, where a present otherwise makes two frame-sized stores (the
 * raster's and the image put) and lets both go. The loading panel presents every frame of a load: on a Series X that
 * collects seldom, ~65 MiB of those stores stood at a match's start (labelled on the console: `rasterizeUiDrawList <
 * CpuUiPresenter.present < LoadingPanel.draw`, ~100 MiB made and freed every 2 s of a load).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { DialogDesign, UiDrawItem } from '@s2u/ui';
import { FrontEndSession, type FrontEndDisc } from '../src/frontEnd';
import { presentUiFrame, rasterizeUiDrawList, type UiBitmap } from '../src/uiCompositorView';
import { CpuUiPresenter } from '../src/uiPresenter';
import { UI_RASTER_CASES, caseRasterInputs } from './uiRasterCases';

const sha = (d: Uint8ClampedArray): string => createHash('sha256').update(d).digest('hex');
interface Img { width: number; height: number; data: Uint8ClampedArray }
/** A 2D canvas target: each image put (a copy, as a canvas takes one) and each store it was asked to make. */
const fakeTarget = () => {
  const put: Img[] = [], made: Img[] = [];
  return { put, made,
    createImageData: (width: number, height: number) => { const img = { width, height, data: new Uint8ClampedArray(width * height * 4) }; made.push(img); return img; },
    putImageData: (img: Img) => { put.push({ width: img.width, height: img.height, data: img.data.slice() }); } };
};
const cases = UI_RASTER_CASES.filter((k) => k.id !== 15);

describe('LOAD-FRAME-REUSE: one frame store, the same pixels', () => {
  it('every raster case in turn through ONE reusing presenter, opaque and transparent, at 1 and 2: each image put is today\'s', { timeout: 120_000 }, () => {
    for (const scale of [1, 2] as const) {
      const t = fakeTarget(), p = new CpuUiPresenter(t, { reuseFrame: true });
      let n = 0;
      // Each case after the last on the same store: what one frame leaves must not show in the next, either mode.
      for (const mode of ['opaque', 'transparent', 'opaque'] as const) for (const c of cases) {
        const a = caseRasterInputs(c, scale, mode), b = caseRasterInputs(c, scale, mode);
        const got = p.present(a.items, a.textures, a.options);
        const want = fakeTarget(), fresh = rasterizeUiDrawList(b.items, b.textures, b.options);
        presentUiFrame(want, fresh.frame);
        const k = `${c.key}@${scale}x/${mode}`;
        expect(sha(t.put[n]!.data), k).toBe(sha(want.put[0]!.data));
        expect(got.undrawn, k).toEqual(fresh.undrawn);
        expect([got.width, got.height], k).toEqual([640 * scale, 448 * scale]);
        n++;
      }
      expect(n).toBeGreaterThan(20);        // non-vacuity
      expect(t.made).toHaveLength(1);       // one store for all of them
    }
  });

  it('without reuseFrame a present makes a store each time (as before)', () => {
    const t = fakeTarget(), p = new CpuUiPresenter(t);
    for (let i = 0; i < 3; i++) p.present([], () => null, {});
    expect(t.made).toHaveLength(3);
  });

  it('a new size makes a new store; letGo drops it, and the next present makes one again', () => {
    const t = fakeTarget(), p = new CpuUiPresenter(t, { reuseFrame: true });
    p.present([], () => null, {}); p.present([], () => null, {});
    expect(t.made.map((i) => i.width)).toEqual([640]);
    p.present([], () => null, { scale: 2 }); p.present([], () => null, { scale: 2 });
    expect(t.made.map((i) => i.width)).toEqual([640, 1280]);
    p.letGo();
    p.present([], () => null, { scale: 2 });
    expect(t.made.map((i) => i.width)).toEqual([640, 1280, 1280]);
  });

  it('a kept frame (retainNext) and a retained one are fresh, never the reused store', () => {
    const t = fakeTarget(), p = new CpuUiPresenter(t, { reuseFrame: true });
    p.present([], () => null, {});
    p.retainNext();
    p.present([], () => null, {});
    const kept = p.takeFrame()!;
    const before = sha(kept.data);
    const c = cases.find((k) => k.id === 10)!, { items, textures, options } = caseRasterInputs(c, 1, 'opaque');
    p.present(items, textures, options);
    expect(sha(kept.data)).toBe(before);                     // the next present did not draw over it
    expect(t.made.some((i) => i.data === kept.data)).toBe(false);
    const r = new CpuUiPresenter(fakeTarget(), { reuseFrame: true, retain: true });
    r.present([], () => null, {});
    const held = r.readFrame()!, was = sha(held.data);
    r.present(items, textures, options);
    expect(sha(held.data)).toBe(was);
  });

  it('`into` of another size is ignored (a fresh frame)', () => {
    const wrong = new Uint8ClampedArray(16);
    const { frame } = rasterizeUiDrawList([], () => null, { into: wrong });
    expect(frame.data).not.toBe(wrong);
    expect(frame.data.length).toBe(640 * 448 * 4);
  });

  it('the loading panel asks for it and lets the store go when it hides', () => {
    const panel = readFileSync(resolve(fileURLToPath(import.meta.url), '../../src/loadingPanel.ts'), 'utf8');
    expect(panel).toMatch(/new CpuUiPresenter\(ctx, \{ reuseFrame: true,/);
    expect(panel).toMatch(/hide\(\): void \{[\s\S]*?this\.presenter\.letGo\(\);/);
  });
});

/**
 * FRONT-FRAME-REUSE (a browser memory adaptation, product track; no pixel changed): the front end's own software
 * presenter (`FrontEndSession.render` on a 2D canvas target) reuses its frame store too. In the game lobby on a Series X
 * the menus made 50-85 MiB of frame stores in each 2 s (labelled on the console: `rasterizeUiDrawList <
 * CpuUiPresenter.present < FrontEndSession.render`), up to the match's launch.
 */
describe('FRONT-FRAME-REUSE: the menus draw into one kept store', { timeout: 30_000 }, () => {
  const design = (): DialogDesign => ({ libraries: [], usesMemcard: false, font: null, fontLib: true, background: null, bindings: [], controls: [], objects: [], scripts: [], models: [], dropped: [] });
  const disc: FrontEndDisc = { dialog: (n) => (n === 'dlgMenu.rdr' ? design() : null), sets: [], faces: [], captions: null, loader: {}, missing: [] };
  const quad = (texture: string, x1: number): UiDrawItem => ({ kind: 'sprite', node: 'n', texture, x0: 0, y0: 0, x1, y1: 2, u0: 0, v0: 0, u1: 1, v1: 1, rgba: [128, 128, 128, 128], clip: null });
  const bitmap: UiBitmap = { width: 1, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255]) };
  const textures = (n: string): UiBitmap | null => (n === 'x.tif' ? bitmap : null);

  it('three different frames on one target: one store made, each image put that of a fresh raster; a let-go store is made again', () => {
    const s = new FrontEndSession({ disc, loader: false, textures });
    const t = fakeTarget();
    const lists = [[quad('x.tif', 300)], [quad('x.tif', 2)], [] as UiDrawItem[]];
    lists.forEach((list, n) => {
      s.last = list;
      s.render(t);
      const want = fakeTarget();
      presentUiFrame(want, rasterizeUiDrawList(list, textures, {}).frame);
      expect(sha(t.put[n]!.data), `frame ${n}`).toBe(sha(want.put[0]!.data));
    });
    expect(t.made).toHaveLength(1);                           // not two a frame
    s.letFrameGo();
    s.render(t);
    expect(t.made).toHaveLength(2);
    expect(sha(t.put[3]!.data)).toBe(sha(t.put[2]!.data));
  });

  it('a presenter handed in is not asked to let go; the page lets the store go when a match takes over', () => {
    const s = new FrontEndSession({ disc, loader: false });
    s.last = [];
    s.render({ kind: 'cpu', present: () => ({ undrawn: [], width: 1, height: 1 }), readFrame: () => null, undrawn: () => [] });
    expect(() => { s.letFrameGo(); }).not.toThrow();
    const page = readFileSync(resolve(fileURLToPath(import.meta.url), '../../src/frontEnd.ts'), 'utf8');
    expect(page).toMatch(/leave: \(\) => \{[^\n]*session_\?\.letFrameGo\(\);/);
  });
});
