/**
 * MENUS-SURFACE-RETRY (the owner, 2026-12-09, "approved:" over: "Let the menus recover. If the menus' graphics surface is
 * lost while the window is unfocused, the menus fall back to the original low-resolution picture without HD until the page
 * is reloaded."; the scope proposed to him: ONE retry when the player returns to the page or comes back from a match, and
 * if it fails again the menus stay on the fallback as before). PRODUCT TRACK, a browser adaptation with no original: the
 * console had one GPU and no page to leave. It decides WHEN the front end's dead GPU surface is built again, never a byte of
 * a frame (the GPU frame is `./uiGpuPresenter`'s, the software frame the page's, both held to the original elsewhere).
 *
 * - **What it retries**: a surface that died at L3 by a loss -- the loss limit (`UI_GPU_LOSS_LIMIT_ADAPTATION`) or a restore
 *   that never came (`UI_GPU_RESTORE_WAIT_MS_ADAPTATION`), the switch's session kill `loss-limit` / `restore-timeout`
 *   (`UI_GPU_RETRY_REASONS`). A guard trip or a failed self-check (a mis-draw) and every L4 (no WebGL2, a software adapter,
 *   a link failure) are never retried. Nothing of L3 or L4 changes: their thresholds, the hidden-page rule
 *   (`UI_GPU_HIDDEN_LOSS_UNCOUNTED_ADAPTATION`) and the death itself are as before.
 * - **When**: at two moments only -- the page shown or the window focused again (`page-shown`, `focus`), and the front end's
 *   return from a match (`match-return`) -- and then only after `UI_GPU_RETRY_SETTLE_MS_ADAPTATION` with the page still
 *   visible and no match drawing. A moment while the page is hidden or a match is up arms nothing; the page hidden or a
 *   match's leave during the settle cancels it (`pause`); a later moment arms it again.
 * - **How many**: `UI_GPU_RETRY_MAX_ADAPTATION` a page session. The retry is spent when it starts, so a retry that fails, and
 *   a retried surface that presented and later dies again, both leave the menus on the fallback until the page is reloaded.
 * - **How**: `UiGpuRetryTarget.rebuild` (`./uiGpuSurfaceMount` `UiGpuCanvasMount.rebuild`): the dead surface let go, then a
 *   fresh canvas and a fresh surface by the page's own load -- the first surface's path, every check of it. On the fresh
 *   surface's first frame on the GPU canvas the page is told (`presented`): the switch's kill lifted (`revive`), the menus'
 *   down flag cleared and their HD asked again (`up`), in that order, so the HD gate reads the GPU drawer back.
 * - **What it reports** (`report`; the page's HD pack report, `./packs/packReport` `menusSurfaceRetry`): the retry and its
 *   cause, the restore, a failed retry, and a restored surface given up again (its retry spent).
 */

/**
 * UI_GPU_RETRY_MAX_ADAPTATION: no original; bounds the browser's rebuilds of the front end's dead GPU surface in one page
 * session. One, the owner's words (2026-12-09): one retry, and if it fails again the fallback stays. A rebuild makes a new
 * WebGL context; a device that loses contexts again and again would otherwise be asked for one at every tab-in.
 */
export const UI_GPU_RETRY_MAX_ADAPTATION = 1;

/**
 * UI_GPU_RETRY_SETTLE_MS_ADAPTATION: no original; bounds how soon after a moment (the page shown, the window focused, a
 * match's return) the retry may start, ms: the page must still be visible with no match up when it ends. A device just given
 * back is often lost again at once. The value is `UI_GPU_RESTORE_WAIT_MS_ADAPTATION` (`./uiGpuPresenter`, 5000 ms), the
 * presenter's own measure of how long a context is given to come back; it is written here as a number because this module
 * is in the front end's static graph and the presenter is reached by `import()` only (GM.R15). `test/uiGpuLifecycle.test.ts`
 * holds the two equal.
 */
export const UI_GPU_RETRY_SETTLE_MS_ADAPTATION = 5000;

/** The session kills a retry may follow: the surface's own deaths by a loss (L3). A guard trip and a self-check never. */
export const UI_GPU_RETRY_REASONS: ReadonlySet<string> = new Set(['loss-limit', 'restore-timeout']);

/** Why a retry was armed: the page shown again, the window focused again, the front end back from a match. */
export type UiGpuRetryCause = 'page-shown' | 'focus' | 'match-return';

/** What the retry tells the page's report. */
export type UiGpuRetryEvent =
  | { readonly what: 'retry'; readonly cause: UiGpuRetryCause }
  | { readonly what: 'restored' }
  | { readonly what: 'failed'; readonly level: 'L3' | 'L4'; readonly reason: string | null }
  | { readonly what: 'spent'; readonly level: 'L3' | 'L4'; readonly reason: string | null };

/** What the retry needs of a surface's mount (`./uiGpuSurfaceMount` `UiGpuCanvasMount`). */
export interface UiGpuRetryTarget {
  /** The surface is dead by a reason the retry covers (`UI_GPU_RETRY_REASONS`) and no rebuild is under way. */
  readonly retryable: boolean;
  /** The dead surface let go and a fresh one asked for by the page's own load; false when nothing was begun. */
  rebuild(): boolean;
}

export interface UiGpuRetryOptions {
  target: UiGpuRetryTarget;
  /** The page's timers (a test's own). */
  clock: { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void };
  /** The page is hidden (`document.hidden`). */
  hidden: () => boolean;
  /** A match is up: from the front end's `leave` to its `returned` (the match's renderer has the GPU). */
  matchUp: () => boolean;
  /** The switch's kill lifted for the surface (`UiGpuSwitch.revive`), at the fresh surface's first frame on the GPU. */
  revive?: () => void;
  /** The page's down flag cleared and the menus' HD asked again, after `revive`. */
  up?: () => void;
  /** Each event, for the page's report; a throw here never stops the retry. */
  report?: (event: UiGpuRetryEvent) => void;
}

/** The front end's one retry of its dead GPU surface (see the module's comment). */
export class UiGpuSurfaceRetry {
  private used = 0;
  private timer: unknown = null;
  private armedBy: UiGpuRetryCause | null = null;
  private trying = false;          // a rebuild begun, its first frame on the GPU not yet seen
  private restoredOnce = false;    // the retried surface presented; a later death spends nothing more, it is told once
  private stopped = false;         // the page stopped: nothing armed again

  constructor(private readonly o: UiGpuRetryOptions) {}

  /** The retries begun this page session. */
  get retries(): number { return this.used; }
  /** The cause a settle is armed for, or null. */
  get armed(): UiGpuRetryCause | null { return this.armedBy; }
  /** A rebuild begun whose surface has not drawn on the GPU yet. */
  get inFlight(): boolean { return this.trying; }

  /** The page shown again (`visibilitychange` to visible). */
  pageShown(): void { this.moment('page-shown'); }
  /** The window focused again (`focus`): a showing's settle already armed stands. */
  focused(): void { this.moment('focus'); }
  /** The front end back from a match (its `returned`). */
  matchReturned(): void { this.moment('match-return'); }
  /** The page hidden, or a match's `leave`: an armed settle is cancelled (a later moment arms it again). */
  pause(): void { this.cancel(); }

  /** The rebuilt surface's first frame went to the GPU canvas: the kill lifted, the menus told, the restore reported. */
  presented(): void {
    if (!this.trying) return;
    this.trying = false;
    this.restoredOnce = true;
    this.call(this.o.revive);
    this.call(this.o.up);
    this.tell({ what: 'restored' });
  }

  /** The surface told down (L3 or L4): a rebuild in flight failed; a restored surface given up again spent its retry. */
  down(level: 'L3' | 'L4', reason: string | null): void {
    if (this.trying) { this.trying = false; this.tell({ what: 'failed', level, reason }); return; }
    if (this.restoredOnce) { this.restoredOnce = false; this.tell({ what: 'spent', level, reason }); }
  }

  /** The page's stop: nothing armed after it. */
  dispose(): void { this.cancel(); this.stopped = true; }

  private moment(cause: UiGpuRetryCause): void {
    if (!this.allowed()) return;
    if (cause === 'focus' && this.timer !== null) return;
    this.cancel();
    this.armedBy = cause;
    this.timer = this.o.clock.setTimeout(() => { this.fire(); }, UI_GPU_RETRY_SETTLE_MS_ADAPTATION);
  }

  private allowed(): boolean {
    return !this.stopped && this.used < UI_GPU_RETRY_MAX_ADAPTATION && !this.trying && !this.o.hidden() && !this.o.matchUp() && this.o.target.retryable;
  }

  private fire(): void {
    this.timer = null;
    const cause = this.armedBy;
    this.armedBy = null;
    if (cause === null || !this.allowed()) return;
    this.used++;
    this.trying = true;
    this.tell({ what: 'retry', cause });
    if (!this.o.target.rebuild()) { this.trying = false; this.tell({ what: 'failed', level: 'L3', reason: 'not rebuilt' }); }
  }

  private cancel(): void {
    if (this.timer !== null) { this.o.clock.clearTimeout(this.timer); this.timer = null; }
    this.armedBy = null;
  }

  private call(f: (() => void) | undefined): void {
    try { f?.(); } catch { /* the page's own fault; the retry's record stands */ }
  }

  private tell(e: UiGpuRetryEvent): void {
    try { this.o.report?.(e); } catch { /* an instrument never stops the retry */ }
  }
}
