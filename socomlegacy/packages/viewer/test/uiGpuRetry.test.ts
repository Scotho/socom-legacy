// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Rgba } from '@s2u/gs';
import type { UiDrawItem } from '@s2u/ui';
import { frameCanvas, setBrightness } from '../src/brightness';
import { resetFrontGpuVerdictForTest } from '../src/frontGpuVerdict';
import { frontGpuMayDraw, menusHdOn } from '../src/frontEnd';
import type { RasterOptions, UiTextures } from '../src/uiCompositorView';
import { FRONT_END_GPU_ID, FrontEndGpu, UI_GPU_STANDBY_CLASS } from '../src/uiGpuFront';
import { UiGpuSurfacePresenter, resetUiGpuFallbackRowsForTest, type UiGpuSurfaceOptions } from '../src/uiGpuPresenter';
import {
  UI_GPU_RETRY_MAX_ADAPTATION, UI_GPU_RETRY_SETTLE_MS_ADAPTATION, UiGpuSurfaceRetry, type UiGpuRetryEvent,
} from '../src/uiGpuRetry';
import { UiGpuSwitch } from '../src/uiGpuSwitch';
import type { UiPresented, UiPresenter } from '../src/uiPresenter';
import { fakeGl, type Fake, type FakeGlOptions } from './uiGpuFakeGl';

// MENUS-SURFACE-RETRY (the owner, 2026-12-09, "approved:" over "Let the menus recover. If the menus graphics surface is
// lost while the window is unfocused, the menus fall back to the original low-resolution picture without HD until the page
// is reloaded."; the scope proposed: ONE retry when the player returns to the page or comes back from a match, the fallback
// kept if it fails again). PRODUCT TRACK, a browser adaptation: it decides when the front end's dead GPU surface is built
// again, never a byte of a frame. Held here on the page's mount (`FrontEndGpu`, jsdom) with real surfaces on the fake
// WebGL2 (`./uiGpuFakeGl.ts`: a model of the WebGL 1.0 section 5.15 rules, not a GPU), driven tick by tick as the front
// end's loop drives them (`drawsOn`, the frame, `drawn`, `commit`). Evidence kind: unit tests and source inspection of
// the page's wiring; a real GPU's loss while the window is unfocused is the box's (the report says what to run).

const GPU = 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)';
const HD_CHOICE = `hd:${'a'.repeat(64)}`;
const clear: UiDrawItem[] = [{ kind: 'clear', rgb: [10, 20, 30] }];
const noTextures: UiTextures = () => null;

/** A clock whose timers run when the test advances it (the surfaces' and the retry's, one clock). */
class TestClock {
  t = 1000;
  private timers: { at: number; fn: () => void; id: number }[] = [];
  private next = 1;
  now = (): number => this.t;
  setTimeout = (fn: () => void, ms: number): number => { const id = this.next++; this.timers.push({ at: this.t + ms, fn, id }); return id; };
  clearTimeout = (id: unknown): void => { this.timers = this.timers.filter((x) => x.id !== id); };
  advance(ms: number): void {
    this.t += ms;
    for (const x of this.timers.filter((y) => y.at <= this.t).sort((a, b) => a.at - b.at)) { this.timers = this.timers.filter((y) => y !== x); x.fn(); }
  }
}

/** The page's document as the surfaces and the retry read it: its visibility and its listeners (a test's own). */
class FakeDocument {
  visibilityState: 'visible' | 'hidden' = 'visible';
  private readonly listeners = new Set<() => void>();
  addEventListener = (type: string, fn: () => void): void => { if (type === 'visibilitychange') this.listeners.add(fn); };
  removeEventListener = (type: string, fn: () => void): void => { if (type === 'visibilitychange') this.listeners.delete(fn); };
  set(state: 'visible' | 'hidden'): void {
    this.visibilityState = state;
    for (const fn of [...this.listeners]) fn();
  }
}

const place = (el: HTMLCanvasElement): void => { el.style.position = 'fixed'; el.style.inset = '0'; el.style.objectFit = 'contain'; el.style.zIndex = '1000'; };

/** What the old surface held at the moment the fresh surface was asked for (the load's call). */
interface AtLoad { oldState: string; oldLost: boolean; oldListening: number; contexts: number; oldCanvasOnPage: boolean; oldCanvasSize: [number, number] }

const harness = (byLoad: FakeGlOptions[] = []) => {
  const clock = new TestClock();
  const page = new FakeDocument();
  const swi = new UiGpuSwitch({ search: '', storage: () => null, devTools: false });
  const twin = document.createElement('canvas');
  twin.id = 'front-end'; twin.width = 640; twin.height = 448;
  place(twin);
  document.body.append(twin);
  frameCanvas(twin);
  const fakes: Fake[] = [];
  const surfaces: UiGpuSurfacePresenter[] = [];
  const canvases: HTMLCanvasElement[] = [];
  const atLoad: AtLoad[] = [];
  const events: UiGpuRetryEvent[] = [];
  const remade: HTMLCanvasElement[] = [];
  const frames: ('page' | 'surface-software' | 'gpu')[] = [];
  let pageFrames = 0;
  let down = false;
  let matchUp = false;
  const software: UiPresenter = {
    kind: 'cpu', present(_i: readonly UiDrawItem[], _t: UiTextures, o: RasterOptions = {}): UiPresented { const k = o.scale ?? 1; return { undrawn: [], width: 640 * k, height: 448 * k }; },
    readFrame: (): Rgba | null => null, undrawn: () => [],
  };
  // The page's own load (`frontEnd.ts`'s `load`): a new surface on the canvas it is handed, here on a new fake context.
  const load = (canvas: HTMLCanvasElement): Promise<UiGpuSurfacePresenter> => {
    const prev = fakes.at(-1), prevSurface = surfaces.at(-1), prevCanvas = canvases.at(-1);
    if (prev && prevSurface && prevCanvas) {
      atLoad.push({
        oldState: prevSurface.state, oldLost: prev.st.lost, oldListening: prev.listening('webglcontextlost') + prev.listening('webglcontextrestored'),
        contexts: swi.readout().contexts, oldCanvasOnPage: prevCanvas.isConnected, oldCanvasSize: [prevCanvas.width, prevCanvas.height],
      });
    }
    const f = fakeGl({ unmaskedRenderer: GPU, ...(byLoad[fakes.length] ?? {}) });
    fakes.push(f);
    canvases.push(canvas);
    const s = new UiGpuSurfacePresenter({
      canvas: f.canvas as unknown as UiGpuSurfaceOptions['canvas'], software, transparent: false, surface: 'front', clock, host: swi,
      document: page, shown: (w) => { g.want(w); }, fallback: () => {}, report: () => {},
    });
    surfaces.push(s);
    return Promise.resolve(s);
  };
  const g = FrontEndGpu.mount({
    doc: document, twin, sw: swi, place, load,
    down: (level, reason) => { down = true; retry.down(level, reason); },
    remade: (c) => { remade.push(c); },
    restored: () => { retry.presented(); },
  })!;
  const retry = new UiGpuSurfaceRetry({
    target: g, clock, hidden: () => page.visibilityState === 'hidden', matchUp: () => matchUp,
    revive: () => { swi.revive('front'); }, up: () => { down = false; }, report: (e) => { events.push(e); },
  });
  page.addEventListener('visibilitychange', () => { if (page.visibilityState === 'hidden') retry.pause(); else retry.pageShown(); });
  /** One tick of the front end's loop: the path chosen, the frame drawn on it, the swap at the boundary. */
  const tick = (scale = 1, rgb?: [number, number, number]): void => {
    const gpu = g.drawsOn(scale);
    if (gpu) {
      g.surface!.present(rgb ? [{ kind: 'clear', rgb }] : clear, noTextures, { scale });
      frames.push(g.surface!.lastPath === 'gpu' ? 'gpu' : 'surface-software');
    } else { pageFrames++; frames.push('page'); }
    g.drawn(gpu);
    g.commit();
  };
  const settle = async (): Promise<void> => { await Promise.resolve(); await Promise.resolve(); };
  /** The menus' HD gate as the page asks it (`menusHd`): the HD pack chosen, the GPU drawer allowed and the front not down. */
  const menusHd = (): boolean => menusHdOn({ uiPerfHd: false, choice: HD_CHOICE, gpu: !down && frontGpuMayDraw(swi, false) });
  return {
    clock, page, swi, twin, g, retry, fakes, surfaces, canvases, atLoad, events, remade, frames, tick, settle, menusHd,
    get down() { return down; }, get pageFrames() { return pageFrames; },
    setMatchUp: (on: boolean) => { matchUp = on; },
  };
};
type Harness = ReturnType<typeof harness>;

/** The page booted: the first software frame asks the load, the surface lands, its first frame on the GPU. */
const boot = async (h: Harness): Promise<void> => {
  h.tick();
  await h.settle();
  h.tick();
  expect(h.surfaces[0]!.state).toBe('ready');
  expect(h.g.shown).toBe('gpu');
};

/** Three losses with the page visible (the window unfocused or covered: a visible page) inside the window: L3, loss-limit. */
const killByVisibleLosses = (h: Harness): void => {
  const f = h.fakes.at(-1)!;
  for (let i = 0; i < 2; i++) { f.loss.lose(); f.events.flush(); f.loss.restore(); f.events.flush(); h.tick(); h.clock.advance(60_000); }
  f.loss.lose(); f.events.flush();
  h.tick();                                                  // the page draws its 1x software; the mount tells the death
  expect(h.surfaces.at(-1)!.state).toBe('dead');
  expect(h.down).toBe(true);
};

afterEach(() => { document.body.replaceChildren(); setBrightness(0.5); vi.restoreAllMocks(); resetFrontGpuVerdictForTest(); resetUiGpuFallbackRowsForTest(); });

describe('MENUS-SURFACE-RETRY: one retry after a death by a loss', () => {
  it('three visible losses kill the surface; the page shown again; a fresh surface built once, and on its first present the menus read GPU-drawn with HD on', async () => {
    const h = harness([{}, { parallelCompile: true }]);
    await boot(h);
    expect(h.menusHd()).toBe(true);
    killByVisibleLosses(h);
    expect(h.menusHd()).toBe(false);                          // the fallback: the original 1x picture, no HD
    expect(h.swi.resolve('front', 4).mode).toBe('off');
    const oldCanvas = h.g.canvas;
    h.page.set('hidden'); h.page.set('visible');              // the player comes back to the page
    expect(h.retry.armed).toBe('page-shown');
    h.clock.advance(UI_GPU_RETRY_SETTLE_MS_ADAPTATION - 1);
    expect(h.fakes).toHaveLength(1);                          // inside the settle: nothing built
    h.clock.advance(1);
    expect(h.fakes).toHaveLength(2);                          // built once
    expect(h.events).toEqual([{ what: 'retry', cause: 'page-shown' }]);
    expect(h.retry.retries).toBe(1);
    // A fresh canvas in the old one's place, in standby, with the page's taps on it.
    expect(oldCanvas.isConnected).toBe(false);
    expect(h.g.canvas).not.toBe(oldCanvas);
    expect(h.g.canvas.id).toBe(FRONT_END_GPU_ID);
    expect(h.twin.nextElementSibling).toBe(h.g.canvas);
    expect(document.querySelectorAll(`#${FRONT_END_GPU_ID}`)).toHaveLength(1);
    expect(h.g.canvas.classList.contains(UI_GPU_STANDBY_CLASS)).toBe(true);
    expect(h.remade).toEqual([h.g.canvas]);
    // The hand-over: the page's 1x software until the fresh surface lands, its own 1x software while its links run, the
    // GPU canvas shown only at the commit after its first frame on the GPU.
    h.tick();
    expect(h.frames.at(-1)).toBe('page');
    expect(h.g.shown).toBe('software');
    await h.settle();
    h.tick();
    expect(h.frames.at(-1)).toBe('surface-software');
    expect(h.surfaces[1]!.state).toBe('compiling');
    expect(h.g.shown).toBe('software');
    expect(h.g.canvas.classList.contains(UI_GPU_STANDBY_CLASS)).toBe(true);
    expect(h.events).toHaveLength(1);
    expect(h.down).toBe(true);
    h.fakes[1]!.compile.finish();
    h.tick();
    expect(h.frames.at(-1)).toBe('gpu');
    expect(h.g.shown).toBe('gpu');
    expect(h.g.canvas.classList.contains(UI_GPU_STANDBY_CLASS)).toBe(false);
    expect(h.events).toEqual([{ what: 'retry', cause: 'page-shown' }, { what: 'restored' }]);
    expect(h.down).toBe(false);
    expect(h.swi.resolve('front', 4).mode).toBe('on');        // the kill lifted
    expect(h.menusHd()).toBe(true);                           // the HD lookup asked again
    h.tick(2);                                                // an HD frame, on the GPU
    expect(h.frames.at(-1)).toBe('gpu');
    expect(h.surfaces[1]!.stats.frames.L0).toBeGreaterThan(0);
    expect(h.swi.readout().contexts).toBe(1);
    // Every tick since the retry drew a frame, on the canvas then shown: the page 1x software, the fresh surface 1x
    // software while it linked, then the GPU -- no tick without a frame, no black frame through the hand-over.
    expect(h.frames.slice(-4)).toEqual(['page', 'surface-software', 'gpu', 'gpu']);
  });

  it('the dead surface is released before the fresh one is asked for: disposed, its context lost and uncounted, no listener, its canvas off the page at one pixel', async () => {
    const h = harness();
    await boot(h);
    killByVisibleLosses(h);
    h.retry.pageShown();
    h.clock.advance(UI_GPU_RETRY_SETTLE_MS_ADAPTATION);
    expect(h.atLoad).toEqual([{ oldState: 'disposed', oldLost: true, oldListening: 0, contexts: 0, oldCanvasOnPage: false, oldCanvasSize: [1, 1] }]);
    await h.settle();
    h.tick();
    expect(h.fakes[1]!.calls.filter((c) => c[0] === 'getContext')).toHaveLength(1);
    expect(h.fakes[0]!.calls.filter((c) => c[0] === 'getContext')).toHaveLength(1);
    expect(h.swi.readout().contexts).toBe(1);
  });

  it('a death by GL errors: the creates and the deletes on the old fake device balance before the fresh one allocates', async () => {
    const h = harness();
    await boot(h);
    const f = h.fakes[0]!;
    // Each frame a new colour, as the lifecycle test does: an unchanged plan is neither drawn nor presented (the dirty check
    // by plan hash, GM-12a), so a repeated frame would never reach the clear the fault is set on. At 2x, as there.
    for (let i = 0; i < 3; i++) { f.failNext('clear'); h.tick(2, [i, 1, 2]); h.tick(2, [i, 3, 4]); }
    h.tick();
    expect(h.surfaces[0]!.state).toBe('dead');
    h.retry.focused();
    h.clock.advance(UI_GPU_RETRY_SETTLE_MS_ADAPTATION);
    expect(h.events).toEqual([{ what: 'retry', cause: 'focus' }]);
    // Every object the old device made (each `create*` call is one entry) is deleted: the creates and destroys balance.
    expect(f.names().filter((x) => x === 'createProgram')).toHaveLength(f.programs.length);
    expect(f.names().filter((x) => x === 'createTexture')).toHaveLength(f.textures.length);
    expect(f.programs.length).toBeGreaterThan(0);
    expect(f.textures.length).toBeGreaterThan(0);
    expect(f.programs.filter((p) => p.deleted)).toHaveLength(f.programs.length);
    expect(f.textures.filter((t) => t.deleted)).toHaveLength(f.textures.length);
    expect(h.atLoad[0]).toMatchObject({ oldState: 'disposed', oldLost: true, oldListening: 0, contexts: 0 });
    expect(h.fakes[1]!.names()).toHaveLength(0);               // nothing asked of the fresh context before the old was let go
  });

  it('a failed retry leaves the fallback and starts no further retry', async () => {
    const h = harness([{}, { noContext: true }]);
    await boot(h);
    killByVisibleLosses(h);
    h.retry.pageShown();
    h.clock.advance(UI_GPU_RETRY_SETTLE_MS_ADAPTATION);
    await h.settle();
    h.tick();                                                  // the fresh surface: no WebGL2 (L4), its 1x software
    h.tick();                                                  // the mount tells it down
    expect(h.surfaces[1]!.state).toBe('unavailable');
    expect(h.events).toEqual([{ what: 'retry', cause: 'page-shown' }, { what: 'failed', level: 'L4', reason: 'no-webgl2' }]);
    expect(h.down).toBe(true);
    expect(h.menusHd()).toBe(false);
    expect(h.swi.resolve('front', 4).mode).toBe('off');        // the kill not lifted
    h.page.set('hidden'); h.page.set('visible');
    h.retry.focused();
    h.retry.matchReturned();
    expect(h.retry.armed).toBeNull();
    h.clock.advance(UI_GPU_RETRY_SETTLE_MS_ADAPTATION * 4);
    expect(h.fakes).toHaveLength(2);
    expect(h.retry.retries).toBe(1);
    h.tick();
    expect(h.frames.at(-1)).toBe('page');                      // the fallback, as before
  });

  it('a retried surface that dies again by L3 spends the retry: told once, nothing more built', async () => {
    const h = harness();
    await boot(h);
    killByVisibleLosses(h);
    h.retry.pageShown();
    h.clock.advance(UI_GPU_RETRY_SETTLE_MS_ADAPTATION);
    await h.settle();
    h.tick();
    expect(h.events.at(-1)).toEqual({ what: 'restored' });
    h.clock.advance(10 * 60_000);
    killByVisibleLosses(h);
    expect(h.events.at(-1)).toEqual({ what: 'spent', level: 'L3', reason: 'loss-limit' });
    expect(h.menusHd()).toBe(false);
    h.page.set('hidden'); h.page.set('visible');
    h.retry.matchReturned();
    h.clock.advance(UI_GPU_RETRY_SETTLE_MS_ADAPTATION * 4);
    expect(h.fakes).toHaveLength(2);
    expect(h.events.filter((e) => e.what === 'retry')).toHaveLength(UI_GPU_RETRY_MAX_ADAPTATION);
  });
});

describe('MENUS-SURFACE-RETRY: never while hidden, during a match, or inside the settle', () => {
  it('a moment on a hidden page or during a match arms nothing', async () => {
    const h = harness();
    await boot(h);
    killByVisibleLosses(h);
    h.page.visibilityState = 'hidden';
    h.retry.pageShown(); h.retry.focused(); h.retry.matchReturned();
    expect(h.retry.armed).toBeNull();
    h.page.visibilityState = 'visible';
    h.setMatchUp(true);
    h.retry.pageShown(); h.retry.focused(); h.retry.matchReturned();
    expect(h.retry.armed).toBeNull();
    h.clock.advance(UI_GPU_RETRY_SETTLE_MS_ADAPTATION * 4);
    expect(h.fakes).toHaveLength(1);
    expect(h.retry.retries).toBe(0);
  });

  it('the page hidden or a match leave during the settle cancels it; a match up at its end builds nothing and spends nothing', async () => {
    const h = harness();
    await boot(h);
    killByVisibleLosses(h);
    h.retry.pageShown();
    h.page.set('hidden');                                      // the page listener pauses it
    expect(h.retry.armed).toBeNull();
    h.clock.advance(UI_GPU_RETRY_SETTLE_MS_ADAPTATION * 2);
    expect(h.fakes).toHaveLength(1);
    h.page.set('visible');
    expect(h.retry.armed).toBe('page-shown');
    h.setMatchUp(true); h.retry.pause();                       // the front end's leave
    h.clock.advance(UI_GPU_RETRY_SETTLE_MS_ADAPTATION * 2);
    expect(h.fakes).toHaveLength(1);
    h.setMatchUp(false);
    h.retry.pageShown();
    h.setMatchUp(true);                                        // a match up without a pause: the end of the settle checks again
    h.clock.advance(UI_GPU_RETRY_SETTLE_MS_ADAPTATION);
    expect(h.fakes).toHaveLength(1);
    expect(h.retry.retries).toBe(0);
    expect(h.events).toEqual([]);
  });

  it('inside the settle nothing is built; a new showing starts the settle again', async () => {
    const h = harness();
    await boot(h);
    killByVisibleLosses(h);
    h.retry.pageShown();
    h.clock.advance(UI_GPU_RETRY_SETTLE_MS_ADAPTATION - 1);
    expect(h.fakes).toHaveLength(1);
    h.page.set('hidden'); h.page.set('visible');               // shown again: a fresh settle from now
    h.clock.advance(1);
    expect(h.fakes).toHaveLength(1);
    h.clock.advance(UI_GPU_RETRY_SETTLE_MS_ADAPTATION - 2);
    expect(h.fakes).toHaveLength(1);
    h.clock.advance(1);
    expect(h.fakes).toHaveLength(2);
  });

  it('a focus beside a showing keeps the showing settle; a showing after a focus starts it again', async () => {
    const h = harness();
    await boot(h);
    killByVisibleLosses(h);
    h.retry.pageShown();
    h.clock.advance(1000);
    h.retry.focused();                                         // a tab-in fires both: the focus does not move the settle
    expect(h.retry.armed).toBe('page-shown');
    h.clock.advance(UI_GPU_RETRY_SETTLE_MS_ADAPTATION - 1000);
    expect(h.events).toEqual([{ what: 'retry', cause: 'page-shown' }]);
    const k = harness();
    await boot(k);
    killByVisibleLosses(k);
    k.retry.focused();
    k.clock.advance(1000);
    k.page.set('hidden'); k.page.set('visible');
    expect(k.retry.armed).toBe('page-shown');
    k.clock.advance(UI_GPU_RETRY_SETTLE_MS_ADAPTATION);
    expect(k.events).toEqual([{ what: 'retry', cause: 'page-shown' }]);
  });
});

describe('MENUS-SURFACE-RETRY: the moments and the deaths it covers', () => {
  it('a return from a match retries once', async () => {
    const h = harness();
    await boot(h);
    killByVisibleLosses(h);
    h.setMatchUp(true); h.retry.pause();                       // the front end's leave
    h.g.release();                                             // the dead surface: nothing to let go
    h.retry.matchReturned();                                   // still up: nothing
    expect(h.retry.armed).toBeNull();
    h.setMatchUp(false); h.g.returned(); h.retry.matchReturned();
    expect(h.retry.armed).toBe('match-return');
    h.clock.advance(UI_GPU_RETRY_SETTLE_MS_ADAPTATION);
    await h.settle();
    h.tick();
    expect(h.events).toEqual([{ what: 'retry', cause: 'match-return' }, { what: 'restored' }]);
    h.setMatchUp(true); h.retry.pause(); h.setMatchUp(false); h.retry.matchReturned();
    expect(h.retry.armed).toBeNull();                          // nothing dead now, and the retry is spent
    expect(h.fakes).toHaveLength(2);
  });

  it('a restore timeout on a visible page is retried as the loss limit is', async () => {
    const h = harness();
    await boot(h);
    const f = h.fakes[0]!;
    f.loss.lose(); f.events.flush();
    h.clock.advance(5000);                                     // UI_GPU_RESTORE_WAIT_MS_ADAPTATION, the page visible
    expect(h.surfaces[0]!.state).toBe('dead');
    expect(h.swi.readout().kills).toEqual([{ reason: 'restore-timeout', surface: 'front' }]);
    expect(h.g.retryable).toBe(true);
    h.retry.focused();
    h.clock.advance(UI_GPU_RETRY_SETTLE_MS_ADAPTATION);
    await h.settle();
    h.tick();
    expect(h.events).toEqual([{ what: 'retry', cause: 'focus' }, { what: 'restored' }]);
  });

  it('an L4 surface, a guard trip and a self-check kill are never retried', async () => {
    const l4 = harness([{ noContext: true }]);
    l4.tick(); await l4.settle(); l4.tick(); l4.tick();
    expect(l4.surfaces[0]!.state).toBe('unavailable');
    expect(l4.g.retryable).toBe(false);
    l4.retry.pageShown();
    expect(l4.retry.armed).toBeNull();
    for (const reason of ['guard-trip', 'self-check'] as const) {
      const h = harness();
      await boot(h);
      if (reason === 'guard-trip') h.swi.kill(reason, 'front'); else h.swi.kill(reason);   // the switch kill first: it keeps that reason
      killByVisibleLosses(h);
      expect(h.g.retryable).toBe(false);
      h.retry.pageShown(); h.retry.focused(); h.retry.matchReturned();
      expect(h.retry.armed).toBeNull();
      expect(h.g.rebuild()).toBe(true);                        // the mount itself would: the retry is what refuses
      expect(h.events).toEqual([]);
    }
  });

  it('the mount rebuilds only a dead surface on the page, once at a time', async () => {
    const h = harness();
    await boot(h);
    expect(h.g.rebuild()).toBe(false);                         // ready: not dead
    killByVisibleLosses(h);
    expect(h.g.rebuild()).toBe(true);
    expect(h.g.rebuild()).toBe(false);                         // under way
    expect(h.g.retryable).toBe(false);
    expect(h.fakes).toHaveLength(2);
    h.g.dispose();
    expect(h.g.rebuild()).toBe(false);
  });
});

describe('MENUS-SURFACE-RETRY: the front end wiring (source inspection: the page needs a 2D canvas and a disc)', () => {
  const src = readFileSync(resolve(fileURLToPath(import.meta.url), '../../src/frontEnd.ts'), 'utf8');
  const retrySrc = readFileSync(resolve(fileURLToPath(import.meta.url), '../../src/uiGpuRetry.ts'), 'utf8');

  it('the mount tells the retry of a death and of the fresh surface first GPU frame, and the fresh canvas gets the taps', () => {
    expect(src).toMatch(/down: \(level, reason\) => \{ frontGpuDown = true; applyHdMenus\(\); frontRetry\?\.down\(level, reason\); \},/);
    expect(src).toMatch(/remade: \(c\) => \{ menuInput\?\.also\(c\); \},/);
    expect(src).toMatch(/restored: \(\) => \{ frontRetry\?\.presented\(\); \},/);
  });

  it('the retry lifts the kill, then clears the down flag and asks the menus HD again; it reports to the page report', () => {
    expect(src).toMatch(/revive: \(\) => \{ uiGpu\.revive\('front'\); \}, up: \(\) => \{ frontGpuDown = false; applyHdMenus\(\); \},/);
    expect(src).toMatch(/hidden: \(\) => doc\.hidden, matchUp: \(\) => matchUp,/);
    expect(src).toMatch(/report: \(e\) => \{ pagePackReport\(\)\.menusSurfaceRetry\('front', e\.what,/);
  });

  it('the moments: the page shown or hidden, the window focus, a match leave and return; all taken off at the stop', () => {
    expect(src).toMatch(/const onRetryShown = \(\): void => \{ if \(doc\.hidden\) retry\.pause\(\); else retry\.pageShown\(\); \};/);
    expect(src).toMatch(/doc\.addEventListener\('visibilitychange', onRetryShown\);/);
    expect(src).toMatch(/win\.addEventListener\('focus', onRetryFocus\);/);
    expect(src).toMatch(/doc\.removeEventListener\('visibilitychange', onRetryShown\); win\.removeEventListener\('focus', onRetryFocus\);/);
    expect(src).toMatch(/leave: \(\) => \{[^\n]*matchUp = true; frontRetry\?\.pause\(\);/);
    expect(src).toMatch(/returned: \(\) => \{[^\n]*matchUp = false; loadingHide\.release\(\); menuTextures\.returned\(\); frontRetry\?\.matchReturned\(\); \},/);
    const stop = src.slice(src.indexOf('stop: () => {'), src.indexOf('if (!source) {'));
    expect(stop).toMatch(/frontRetryOff\?\.\(\); frontRetryOff = null; frontRetry\?\.dispose\(\);/);
  });

  it('the retry module imports nothing, so the front end static graph stays free of the GPU modules (GM.R15)', () => {
    expect(retrySrc).not.toMatch(/^import /m);
    expect(src).not.toMatch(/^import [^;]*uiGpuPresenter/m);
  });
});
