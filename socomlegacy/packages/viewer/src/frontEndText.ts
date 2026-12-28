import type { UiDrawItem } from '@s2u/ui';
import { frameCanvas } from './brightness';
import type { RasterOptions, UiTextures } from './uiCompositorView';
import { UI_GPU_UNDER_CLASS } from './uiGpuSurfaceMount';
import { HD_MENU_SCALE_LIMIT } from './uiRasterRules';
import { emptyText, splitUiText, UiTextPainter, type UiTextList, type UiTextTarget, type UiTextView } from './uiTextLayer';
import { UiTextUnders } from './uiTextUnder';

/**
 * MENU-FONT-SMOOTHING on the page (a browser adaptation, `./uiTextLayer`): `#front-end-text`, the transparent canvas over
 * the menus' frame that holds their text at the display's pixels while Font smoothing is on. One canvas for every drawer:
 * the frame beneath it is the WebGL2 surface's (`#front-end-gpu`) or the software's (`#front-end`), and neither knows of it.
 *
 * - **The text leaves the frame only for a canvas that shows it that tick** -- on the page, not hidden, its pixels kept by
 *   the browser -- and is on that canvas before the frame is drawn without it. In every other case the frame is handed
 *   its own list: Off, a window no larger than the frame (nothing to smooth), a canvas off the page or lost, letters
 *   still being sampled (`UI_TEXT_SAMPLE_MS_ADAPTATION`: all of a screen's text is smoothed or none of it).
 * - **It can never take a menu down.** When anything in here throws, that tick's frame is drawn whole and the layer is
 *   off everywhere until the page is loaded again, with one console line and one row to the page's error beacon.
 * - **It does not make a fade stutter** (`UI_TEXT_YIELD_ADAPTATION`). Where repainting the whole screen's text costs too
 *   much of a tick, the frame keeps its own text until the fade has stopped. A player there sees a dialog fade in with
 *   the plain text of Off, and about a fifth of a second after it stands still its text sharpens, once, in its place.
 * - It takes the frame's CSS box, BRIGHTNESS and SCREEN POSITION, and no pointer: the taps fall to the canvases beneath.
 * - A menu whose text changes nothing puts nothing, but most do not rest: the focused line pulses, and its rectangle is
 *   put again nearly every tick.
 * - The match's `leave` lets its pixels and letters go (`rest`); the next menu frame makes them again.
 * - The in-match Options overlay (`./nativeSettings`) draws the same dialogs and has one of its own while it is open.
 */
export const FRONT_END_TEXT_ID = 'front-end-text';

/**
 * UI_TEXT_SAMPLE_MS_ADAPTATION: no original; bounds the milliseconds of a frame spent sampling letters not seen before at
 * this size: `arriving` while the frame shows its own text, `shown` (one tick whole) while the layer shows: a typed letter,
 * a scrolled list, so it does not blink off for them; `rising` in the fade a screen came up crisp in, where a popup's words
 * may join it. A screen that needs more at once is a new one, and arrives.
 */
export const UI_TEXT_SAMPLE_MS_ADAPTATION = Object.freeze({ arriving: 8, shown: 33, rising: 66 } as const);

/**
 * UI_TEXT_YIELD_ADAPTATION: no original; bounds what a fade, which changes every letter every tick, may cost the page. A
 * menu tick is 33 ms and the menu's own frame is drawn in it too, so a repaint of half the screen and more that takes
 * `costlyMs`, its split with it, is costly; `repaints` of them in a row, and the frame keeps its own text until the text has stood still for
 * `settledMs` (four ticks, so a level a fade holds for a tick or two does not pass for its end). A fast machine never gets
 * here. So that a screen's text sharpens once and does not go back:
 * - a screen coming up is tried out of sight, against the stricter `trialMs` (a paint at a fade's foot takes about two
 *   thirds of one at its top), and on a machine found slow not at all: it waits for its fade's end;
 * - one that came up crisp in the middle of its fade keeps its text to the end, unless a repaint fills the tick (`tickMs`).
 */
export const UI_TEXT_YIELD_ADAPTATION = Object.freeze({ trialMs: 16, costlyMs: 25, tickMs: 33, repaints: 2, settledMs: 133 } as const);

/** What the session's `render` asks of the layer: its text drawn, and the list the frame is then drawn from. Never throws. */
export interface FrontEndTextLayer {
  lift(items: readonly UiDrawItem[], textures: UiTextures, options?: Pick<RasterOptions, 'scale' | 'hd'>): readonly UiDrawItem[];
}

export interface FrontEndTextOptions {
  doc: Document;
  /** The canvas's id; `#front-end-text` when absent, none when empty. */
  id?: string;
  /** `#front-end`: its box, its `hidden` and its classes are this canvas's. */
  twin: HTMLCanvasElement;
  /** The canvas this one lies on: the topmost of the menus' (`#front-end-gpu` where the page has one); the twin where that one is off the page. */
  over(): HTMLCanvasElement;
  /** The page's placement of the front end's canvases. */
  place(el: HTMLCanvasElement): void;
  /** SCREEN POSITION laid again each time the canvas is shown: hidden, it has no box to lay the origin by (`./screenOrigin`). */
  laid?(): void;
  /** The page's clock, ms (a test's own). */
  now?(): number;
  /** Where the row of a throw goes; the page's client error beacon when absent (a test's own). */
  report?(row: string): void;
}

/**
 * The frame's place on a canvas over a box of `width` x `height` display pixels: as `object-fit: contain` lays the
 * 640 x 448 frame in it. Past HD_MENU_SCALE_LIMIT (a 4K window) the canvas holds fewer pixels and the browser stretches
 * it the rest of the way, as it does the HD menus. Null where the frame is not enlarged.
 */
export function textView(width: number, height: number, frameScale: number): UiTextView | null {
  const fit = Math.min(width / 640, height / 448);
  if (!(fit > 1)) return null;
  const k = Math.min(1, HD_MENU_SCALE_LIMIT / fit), w = Math.round(width * k), h = Math.round(height * k);
  const scale = Math.min(w / 640, h / 448);
  return { width: w, height: h, x: (w - 640 * scale) / 2, y: (h - 448 * scale) / 2, scale, frameScale };
}

/** Set by the first throw inside any layer of the page: none draws again until the page is loaded anew. */
let failed = false;
/** A test's reset of the page's word. */
export function resetFrontEndTextForTest(): void { failed = false; }

/**
 * The beacon's row for a throw, as the GPU surfaces' fallbacks send theirs (`./uiGpuPresenter`): the error's name, and its
 * message only where the engine wrote it. Any other could quote what a player typed or a path on his disk.
 */
function failureRow(e: unknown): string {
  const engine = e instanceof RangeError || e instanceof TypeError || e instanceof ReferenceError;
  return JSON.stringify({ v: 1, s: 'menu-text', lv: 'off', why: e instanceof Error ? `${e.name}${engine ? `: ${e.message.slice(0, 120)}` : ''}` : 'not an error' });
}

export class FrontEndText implements FrontEndTextLayer {
  private on = false;
  private el: HTMLCanvasElement | null = null;
  private painter: UiTextPainter | null = null;
  private spare = emptyText();
  private readonly unders = new UiTextUnders();
  /** Letters, unders or pixels are held: what `rest` has to let go. */
  private holds = false;
  /** The browser took the canvas's pixels (`contextlost`) and has not given them back. */
  private lost = false;
  /** The list in `spare` has letters still to sample: they are, a few a tick, and nothing is split meanwhile. */
  private sampling = false;
  /** Costly repaints of the whole screen in a row, and when the last whole repaint was, costly or not. */
  private costly = 0;
  private wideAt = -Infinity;
  /** The last whole repaints were too dear to run a fade by. */
  private slow = false;
  /** The text was shown in the middle of the fade that brought its screen up, and that fade still runs. */
  private rising = false;
  /** The frame keeps its text until the text stands still: looked at again at `at`, against the list `seen` then (null: the last painted). */
  private waits: { at: number; seen: UiTextList | null } | null = null;
  /** The box in display pixels at the pixel ratio it was read at; null until read, and whenever the layout says it changed. */
  private box: { width: number; height: number; dpr: number } | null = null;
  private readonly unwatch: () => void;

  constructor(private readonly o: FrontEndTextOptions) {
    const changed = (): void => { this.box = null; };
    const win = o.doc.defaultView;
    win?.addEventListener('resize', changed);                      // the window, and the browser's zoom
    const watch = win && 'ResizeObserver' in win ? new win.ResizeObserver(changed) : null;
    watch?.observe(o.twin);                                        // the touch layer's and the safe area's box
    this.unwatch = () => { win?.removeEventListener('resize', changed); watch?.disconnect(); };
  }

  /** The canvas, once a frame needed it. */
  get canvas(): HTMLCanvasElement | null { return this.el; }
  /** Glyphs sampled, rectangles put and the letters' bytes held (a test's and a measurement's counts). */
  get stats(): { sampled: number; puts: number; held: number } { return this.painter ? { ...this.painter.stats, held: this.painter.held } : { sampled: 0, puts: 0, held: 0 }; }

  /** Font smoothing, live: the next frame is drawn by it. */
  set(on: boolean): void { this.on = on; }
  get smooths(): boolean { return this.on; }

  lift(items: readonly UiDrawItem[], textures: UiTextures, options: Pick<RasterOptions, 'scale' | 'hd'> = {}): readonly UiDrawItem[] {
    if (failed) { this.el?.remove(); this.el = null; return items; }
    try {
      const view = this.on ? this.measure(options.scale ?? 1) : null;
      if (!view) { this.rest(); return items; }
      const base = this.o.twin.hidden || !this.onPage() || this.lost ? null : this.smooth(items, textures, view, options.hd);
      if (!base && this.el) this.el.hidden = true;
      return base ?? items;
    } catch (e) {
      failed = true;
      console.warn('[menu text] Font smoothing is off in the menus until the page is loaded again:', e);
      try { this.el?.remove(); this.rest(); } catch { /* the canvas is gone already: the frame has its text */ }
      try {
        (this.o.report ?? ((row: string) => { void import('./clientErrorBeacon').then((b) => { b.pageClientErrorBeacon().reportDiag('uigpufallback', row); }).catch(() => undefined); }))(failureRow(e));
      } catch { /* the telling's own failure: nothing more */ }
      return items;
    }
  }

  /** The list's text drawn on the canvas and shown: the list without it; null while its letters are sampled or a costly fade runs. */
  private smooth(items: readonly UiDrawItem[], textures: UiTextures, view: UiTextView, hd: RasterOptions['hd']): readonly UiDrawItem[] | null {
    const el = this.el!, painter = this.painter!, now = this.o.now ?? ((): number => performance.now()), { trialMs, costlyMs, tickMs, repaints, settledMs } = UI_TEXT_YIELD_ADAPTATION;
    this.holds = true;
    const start = now(), waits = this.waits;
    if (waits && start < waits.at) return null;                    // nothing is even split meanwhile
    if (start - this.wideAt >= settledMs) { this.rising = false; this.costly = 0; }   // what moves next is another fade, weighed by itself
    const most = UI_TEXT_SAMPLE_MS_ADAPTATION[el.hidden ? 'arriving' : this.rising ? 'rising' : 'shown'];
    if (this.sampling) { this.sampling = !painter.ready(this.spare, view, () => now() - start >= most, true); return null; }
    const base = splitUiText(items, textures, this.spare, hd, this.unders), split = now() - start;
    if (!this.spare.count) return null;                            // a blank frame shows no text: the next screen's comes up anew
    if (waits) {
      if (painter.moved(waits.seen, this.spare, view)) {
        this.waits = { at: start + settledMs, seen: this.spare };
        this.spare = waits.seen ?? emptyText();
        return null;
      }
      this.waits = null;
    }
    const from = now();
    if (!painter.ready(this.spare, view, () => now() - from >= most)) { this.sampling = true; return null; }
    if (el.hidden && this.slow && !waits) {                        // no paint tried: the fade's end is waited for
      [this.waits, this.spare] = [{ at: start + settledMs, seen: this.spare }, emptyText()];
      return null;
    }
    if (el.width !== view.width || el.height !== view.height) { el.width = view.width; el.height = view.height; painter.redraw(); }
    const before = now();
    this.spare = painter.paint(this.spare, view);
    const at = now();
    if (painter.last === 'wide') {
      const cost = split + at - before;
      this.wideAt = at;
      this.costly = cost >= (el.hidden && !waits ? trialMs : this.rising ? tickMs : costlyMs) ? this.costly + 1 : 0;
      if (cost < costlyMs) this.slow = false;
    } else if (painter.last) this.costly = 0;
    if (this.costly >= repaints) { this.costly = 0; this.slow = true; this.waits = { at: at + settledMs, seen: null }; return null; }
    // Coming up, after a wait at once; else once a cheaper paint follows a costly one, or nothing more moves.
    if (el.hidden && !waits && this.costly && at - this.wideAt < settledMs) return null;
    if (el.hidden) this.rising = !waits;
    const classes = [...this.o.twin.classList].filter((k) => k !== UI_GPU_UNDER_CLASS).join(' ');   // that one hides the twin alone
    if (el.className !== classes) el.className = classes;
    if (el.hidden) { el.hidden = false; this.o.laid?.(); }
    return base;
  }

  /** Everything held let go and the canvas off the screen, until the next frame that has text to smooth. */
  rest(): void {
    if (!this.holds) return;
    this.holds = false;
    this.painter?.release();
    this.unders.release();
    this.spare = emptyText();
    this.waits = null; this.costly = 0; this.sampling = false; this.rising = false;
    if (this.el) { this.el.hidden = true; this.el.width = this.el.height = 1; }
  }

  stop(): void {
    this.unwatch();
    this.on = false;
    this.rest();
    this.el?.remove();
    this.el = null; this.painter = null;
  }

  private measure(frameScale: number): UiTextView | null {
    const dpr = this.o.doc.defaultView?.devicePixelRatio || 1;     // another display's, with no resize said
    if (!this.box || this.box.dpr !== dpr) {
      const r = this.o.twin.getBoundingClientRect();
      const box = { width: Math.round(r.width * dpr), height: Math.round(r.height * dpr), dpr };
      if (!box.width || !box.height) return null;                  // hidden, or not laid out yet: read again next time
      this.box = box;
    }
    return textView(this.box.width, this.box.height, frameScale);
  }

  /** The canvas made at its first need and on the page, over the menus' topmost canvas that is; whether it is there. */
  private onPage(): boolean {
    if (!this.el && !this.make()) return false;
    const el = this.el!;
    if (!el.isConnected) {
      const over = this.o.over();
      (over.isConnected ? over : this.o.twin).after(el);
      frameCanvas(el);                                             // BRIGHTNESS, as on the frame beneath
    }
    return el.isConnected;
  }

  private make(): boolean {
    const el = this.o.doc.createElement('canvas'), ctx = el.getContext('2d');
    if (!ctx) { this.on = false; return false; }                   // no 2D canvas: the frame keeps its text
    if (this.o.id !== '') el.id = this.o.id ?? FRONT_END_TEXT_ID;
    el.hidden = true;
    el.setAttribute('aria-hidden', 'true');
    this.o.place(el);
    el.style.objectFit = 'fill';                                   // its pixels are the box's own
    el.style.pointerEvents = 'none';
    const painter = this.painter = new UiTextPainter(ctx as unknown as UiTextTarget);
    el.addEventListener('contextlost', () => { this.lost = true; });
    el.addEventListener('contextrestored', () => { this.lost = false; painter.redraw(); });   // given back blank
    this.el = el;
    return true;
  }
}
