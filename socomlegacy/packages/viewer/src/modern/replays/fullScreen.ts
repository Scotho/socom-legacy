import { icon } from '../icons';

/**
 * REPLAY-FULLSCREEN (asked 2026-12-09: "the ability to go full screen on the replay", and again 2026-12-12; a browser
 * adaptation, product track, OT.R53: SOCOM II plays no recording back, and nothing of the game is read or changed here).
 * The viewer's picture and its bar in the browser's full screen:
 * - **What goes full screen** is the viewer's main column (`./view`: the world box and the bar under it -- the transport
 *   and the clips panel), so the picture fills the screen and the bar is drawn over its foot (`../../console/replay.css`).
 *   The head and the roster stay behind: the previous and next player are the camera strip's and the viewer's keys.
 * - **The button** (`button`, for the transport's row, `./transport` `TransportOptions.tools`): Full screen, and Leave
 *   full screen while it is on (`aria-pressed`). The browser's own Escape leaves it too and is not this page's key: the
 *   state is read from the document, never kept apart from it. A double click on the picture is the same press
 *   (`./view`'s world surface).
 * - **Shown where the pointer reaches** (asked 2026-12-09: "can the bar in full screen like only show if you hover over
 *   it?"): in full screen the picture is left clear. The bar shows only while the pointer is near it -- within
 *   `REPLAY_FULLSCREEN_REACH_PX_ADAPTATION` above its top (`bar`, measured where it lies) -- or the focus is inside it (a
 *   key's or the pad's walk), or the caller holds it (`holdBar`: a clip exporting, its progress and Cancel in the bar);
 *   else the column is marked `data-bar-hidden`. The camera strip likewise (`top`: within the reach of its box; without
 *   one, of the screen's top edge), else `data-top-hidden`. A key in the page (the viewer's keys are heard on its box,
 *   above the column) and the entry into full screen show both for `REPLAY_FULLSCREEN_SHOW_MS_ADAPTATION`, so a seek or
 *   a camera's key shows where it landed. Paused or playing alike. The pointer, with both hidden and nothing moved for
 *   that long, is not drawn (`data-still`). A pointer leaving the column hides both. Where the caller says to hold
 *   (`hold`: a touch screen, whose taps go to the framed world and are not seen here) both always show.
 * - **The bar over the picture** (`bar`): its height, measured as it changes (a `ResizeObserver`: the clips panel opened
 *   or shut, the window resized), is set on the column as `FULLSCREEN_BAR_VAR` in pixels, so the sheet stands the
 *   overlay's foot just above it -- the bar mixes pixel targets with the console's scaled rem, so no fixed length fits.
 * - **Where it shows**: only where the document allows it (`fullScreenSupported`: `fullscreenEnabled`, `requestFullscreen`
 *   and `exitFullscreen`); the viewer mounts nothing otherwise (an iPhone, a frame without the permission).
 */
export const REPLAY_FULLSCREEN_ADAPTATION = 'the replay viewer\'s picture and bar in the browser\'s full screen, the bar over the picture\'s foot and the camera strip at its head, each shown only while the pointer reaches it' as const;

/** How long a key shows the bar and the strip in full screen, and how long a still pointer is drawn, milliseconds. No original. */
export const REPLAY_FULLSCREEN_SHOW_MS_ADAPTATION = 3000;
/** How far beyond the bar's top, and round the camera strip's box, the pointer shows them, CSS pixels. No original. */
export const REPLAY_FULLSCREEN_REACH_PX_ADAPTATION = 48;

/** The words the button says. The viewer's own, no original. */
export const FULLSCREEN_WORDS = Object.freeze({ enter: 'Full screen', leave: 'Leave full screen' });

/** The custom property, on the target, that holds the bar's height in pixels (`FullScreenOptions.bar`). */
export const FULLSCREEN_BAR_VAR = '--cx-replay-bar-h';

/** Whether `target`'s document lets it go full screen. */
export function fullScreenSupported(target: HTMLElement): boolean {
  const doc = target.ownerDocument as Document & { fullscreenEnabled?: boolean };
  return doc.fullscreenEnabled === true && typeof (target as { requestFullscreen?: unknown }).requestFullscreen === 'function'
    && typeof (doc as { exitFullscreen?: unknown }).exitFullscreen === 'function';
}

export interface FullScreenOptions {
  /** The wall clock in milliseconds, for a key's showing and the still pointer; absent, `Date.now`. */
  now?: () => number;
  /** Whether the bar and the strip always show now (a touch screen); absent, never. */
  hold?: () => boolean;
  /** Whether the bar alone always shows now (a clip exporting); absent, never. */
  holdBar?: () => boolean;
  /**
   * The bar laid over the picture's foot in full screen: its height is set on the target (`FULLSCREEN_BAR_VAR`), and the
   * pointer within reach of its top shows it. Absent: the bar's reach is the screen's foot alone.
   */
  bar?: HTMLElement;
  /** The camera strip at the picture's head: the pointer within reach of its box shows it. Absent: the screen's top edge. */
  top?: HTMLElement;
}

export interface FullScreen {
  /** The button, for the transport's row. */
  readonly button: HTMLButtonElement;
  /** Whether `target` is the document's full-screen element now. */
  active(): boolean;
  /** Full screen on, or off when it is on. */
  toggle(): void;
  /** Draws the state (once a frame): the button's; `data-fullscreen`, `data-bar-hidden`, `data-top-hidden`, `data-still` on the target. */
  render(): void;
  /** Leaves full screen when it is on, and takes the button, the marks and the listeners away. */
  dispose(): void;
}

const MARKS = ['data-fullscreen', 'data-bar-hidden', 'data-top-hidden', 'data-still'] as const;

/** The viewer's full screen on `target` (the module's doc); the caller places the button and calls `render` each frame. */
export function mountFullScreen(target: HTMLElement, o: FullScreenOptions = {}): FullScreen {
  const doc = target.ownerDocument;
  const now = o.now ?? ((): number => Date.now());
  const button = doc.createElement('button');
  button.className = 'cx-replay-btn cx-replay-tool';
  button.type = 'button';
  button.dataset['fullscreen'] = '';
  button.addEventListener('mousedown', (e) => { e.preventDefault(); });   // as the transport's: a mouse press takes no focus

  const active = (): boolean => doc.fullscreenElement === target;
  /** When the pointer last moved or pressed, and when a key (or the entry) last showed the bar and the strip. */
  let lastMove = now();
  let lastKey = -Infinity;
  const keyed = (): void => { lastKey = now(); lastMove = lastKey; };
  let disposed = false;
  let shown: boolean | null = null;

  // A controller click may lack the browser activation required to enter full screen.
  const hint = doc.createElement('span');
  hint.dataset['fullscreenHint'] = '';
  hint.setAttribute('role', 'status');
  hint.className = 'cx-replay__camera-note';
  let hintUntil = 0;
  let attempt = 0;

  function toggle(): void {
    if (disposed) return;
    const id = ++attempt;
    const leaving = active();
    hint.remove();
    const refused = (): void => {
      if (disposed || id !== attempt || active() !== leaving) return;
      hint.textContent = leaving ? 'Press Esc to leave full screen.' : 'Click or tap Full screen to try again.';
      hintUntil = now() + REPLAY_FULLSCREEN_SHOW_MS_ADAPTATION;
      target.append(hint);
    };
    try {
      const asked = leaving ? doc.exitFullscreen() : target.requestFullscreen();
      void Promise.resolve(asked).catch(refused);
    } catch { refused(); }
  }
  button.addEventListener('click', toggle);

  /**
   * Where the pointer is on the column, null once it has left. A `pointermove` at the place of the last one is the
   * browser's own, sent when what lies under a resting pointer changes (the bar fading out from under it), and is no
   * movement -- or the pointer would never be left undrawn.
   */
  let at: { x: number; y: number; hit: Node | null } | null = null;
  const moved = (e: Event): void => {
    const { clientX: x, clientY: y } = e as PointerEvent;
    if (!at || at.x !== x || at.y !== y) lastMove = now();
    at = { x, y, hit: e.target as Node | null };
  };
  const left = (): void => { at = null; };
  target.addEventListener('pointermove', moved, { passive: true });
  target.addEventListener('pointerdown', moved, { passive: true });
  target.addEventListener('pointerleave', left, { passive: true });
  const keyHost = target.closest<HTMLElement>('[data-viewer]') ?? target;
  keyHost.addEventListener('keydown', keyed, true);
  doc.addEventListener('fullscreenchange', keyed);

  /** Whether the pointer is within reach of the bar (the column's foot) and of the strip, read where they lie now. */
  function reach(): { bottom: boolean; top: boolean } {
    if (!at) return { bottom: false, top: false };
    const R = REPLAY_FULLSCREEN_REACH_PX_ADAPTATION;
    const box = target.getBoundingClientRect();
    // Arc floats above the foot. The clip and camera pickers can extend beyond the bar's own box.
    const barTop = o.bar?.getBoundingClientRect().top ?? box.bottom;
    const bottom = at.y >= barTop - R || o.bar?.contains(at.hit) === true;
    let top: boolean;
    if (o.top) {
      const r = o.top.getBoundingClientRect();
      top = at.y <= r.bottom + R && at.x >= r.left - R && at.x <= r.right + R;
    } else {
      top = at.y <= box.top + R;
    }
    return { bottom, top };
  }

  const mark = (name: string, on: boolean): void => { if (target.hasAttribute(name) !== on) target.toggleAttribute(name, on); };

  function render(): void {
    if (disposed) return;
    const on = active();
    if (on !== shown) {
      shown = on;
      const words = on ? FULLSCREEN_WORDS.leave : FULLSCREEN_WORDS.enter;
      button.setAttribute('aria-label', words);
      button.title = words;
      button.setAttribute('aria-pressed', String(on));
      button.replaceChildren(icon(on ? 'fullscreen-exit' : 'fullscreen', { className: 'cx-replay__icon' }, doc));
      mark('data-fullscreen', on);
    }
    const t = now();
    if (hint.parentNode && t >= hintUntil) hint.remove();
    const free = !on || (o.hold?.() ?? false);
    const keyShown = t - lastKey < REPLAY_FULLSCREEN_SHOW_MS_ADAPTATION;
    const near = free ? { bottom: true, top: true } : reach();
    const focus = doc.activeElement;
    const barShown = free || keyShown || near.bottom || (o.holdBar?.() ?? false) || (focus !== null && o.bar?.contains(focus) === true);
    const topShown = free || keyShown || near.top || (focus !== null && o.top?.contains(focus) === true);
    mark('data-bar-hidden', !barShown);
    mark('data-top-hidden', !topShown);
    mark('data-still', !barShown && !topShown && t - lastMove >= REPLAY_FULLSCREEN_SHOW_MS_ADAPTATION);
  }

  // the bar's height on the target, as it changes (the module's doc, "The bar over the picture")
  const RO = (doc.defaultView as (Window & { ResizeObserver?: typeof ResizeObserver }) | null)?.ResizeObserver;
  const bar = o.bar;
  const observer = bar && typeof RO === 'function'
    ? new RO(() => { target.style.setProperty(FULLSCREEN_BAR_VAR, `${Math.round(bar.getBoundingClientRect().height)}px`); })
    : null;
  if (bar) observer?.observe(bar);

  render();
  return {
    button,
    active,
    toggle,
    render,
    dispose(): void {
      if (disposed) return;
      const on = active();
      disposed = true;
      target.removeEventListener('pointermove', moved);
      target.removeEventListener('pointerdown', moved);
      target.removeEventListener('pointerleave', left);
      keyHost.removeEventListener('keydown', keyed, true);
      doc.removeEventListener('fullscreenchange', keyed);
      hint.remove();
      for (const name of MARKS) target.removeAttribute(name);
      observer?.disconnect();
      target.style.removeProperty(FULLSCREEN_BAR_VAR);
      button.remove();
      if (on) { try { void Promise.resolve(doc.exitFullscreen()).catch(() => {}); } catch { /* already left */ } }
    },
  };
}
