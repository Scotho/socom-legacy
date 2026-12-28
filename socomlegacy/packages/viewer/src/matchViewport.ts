/**
 * PAR-12 (web sprint PARITY-1, audit A.12; web research 255 s2): the pixel ratio the native picture draws at and the
 * events that resize it, as `/testroom`'s `main.ts` runs them (its `RATIO_CAP` .. `ADAPT_EVERY_MS`, `adapt`, the frame's
 * smoothing and its `resize` / `visualViewport` / `orientationchange` listeners), written once for both pages.
 *
 * **A browser adaptation**, every value here: the console drew one 640 x 448 frame on a television (`./renderer`
 * `PS2_FRAME`), so no original value stands behind a ratio, a frame-time threshold or a viewport event. They are
 * `main.ts`'s, moved unchanged, so the two pages trade pixels for frames the same way; none changes the game.
 */

/** A desktop's cap: the device's ratio, at most 2 (`main.ts` `RATIO_CAP`). */
export const PIXEL_RATIO_CAP_ADAPTATION = 2;
/** A touch device's cap: its GPU fills a screen a hand's width away (`main.ts` `RATIO_CAP`'s 1.5). */
export const TOUCH_PIXEL_RATIO_CAP_ADAPTATION = 1.5;
/** @deprecated VS-3: the floor is `ADAPTIVE_V2_ADAPTATION.floorShare` of the cap now. PAR-12's fixed floor (`main.ts` `RATIO_FLOOR`), kept for its readers. */
export const PIXEL_RATIO_FLOOR_ADAPTATION = 0.75;
/** @deprecated VS-3: a step is `ADAPTIVE_V2_ADAPTATION.stepShare` of the cap now. PAR-12's fixed step (`main.ts` `adapt`'s 0.25). */
export const PIXEL_RATIO_STEP_ADAPTATION = 0.25;
/** @deprecated VS-3: the dead band around `ADAPTIVE_V2_ADAPTATION.targetMs` decides now. PAR-12's slow frame (`main.ts` `SLOW_MS`), kept for `tools/perf`'s readers. */
export const SLOW_FRAME_MS_ADAPTATION = 24;
/** @deprecated VS-3: the dead band decides now. PAR-12's fast frame (`main.ts` `FAST_MS`). */
export const FAST_FRAME_MS_ADAPTATION = 12;
/** The least time between two changes (`main.ts` `ADAPT_EVERY_MS`); VS-3 keeps it beside the settle count (the panic alone skips it). */
export const ADAPT_EVERY_MS_ADAPTATION = 2000;
/** @deprecated VS-3: the smoothing is `ADAPTIVE_V2_ADAPTATION.ewma` from its `targetMs` now. PAR-12's (`main.ts`'s `smoothedMs`: 16.7 ms, x 0.08). */
export const FRAME_MS_START_ADAPTATION = 16.7;
export const FRAME_MS_SMOOTHING_ADAPTATION = 0.08;
/** How often the smoothed time is read and the ratio checked (`main.ts`'s readout: "redrawing text every frame is itself a cost"). */
export const RATIO_TICK_MS_ADAPTATION = 200;
/**
 * LATER 917 (a browser adaptation, product track; no original): the most an upward move that follows a raised cap may
 * multiply the pixels by at once -- twice, so the ratio by its square root. Such moves are `ADAPT_EVERY_MS_ADAPTATION`
 * or more apart. A cap raised 0.75 -> 1.5 was met in one change, four times the pixels.
 */
export const RAISED_CAP_PIXELS_ADAPTATION = 2;
/**
 * AQ-17 (a browser adaptation, no original): the longest frame `AdaptiveRatio`'s SIDE TEST reads, ms. The class is
 * handed the frame's REAL time -- not the camera's step, which the pages clamp at 0.1 s and which made every page
 * slower than 10 fps read as 10 fps at its floor and at its cap alike -- and the side test's median bounds it here: a
 * frame over a second is a stall (a hidden tab, a load), not a frame rate.
 */
export const RATIO_FRAME_MAX_MS_ADAPTATION = 1000;
/**
 * AQ-17's fold (a browser adaptation, no original): the longest frame the smoothed time, the step's edge, the panic and
 * the frame counter read, ms -- the camera's clamp they always read under (v0.4.19's behaviour, kept): a longer frame
 * in the smoothed average cost a healthy page a step after a single stall.
 */
export const RATIO_STEP_FRAME_MAX_MS_ADAPTATION = 100;
/**
 * RENDER-SCALE-RETURN (a browser adaptation, product track; no original: the console drew one fixed frame and had no hidden
 * page): how long, ms, `AdaptiveRatio` holds its steps, down and up, after the page is shown again (`pageShown`) or after
 * a stall (a frame at `RATIO_FRAME_MAX_MS_ADAPTATION`), its counts begun again and its smoothed time re-seeded from the
 * first frame after it. The value is `ADAPT_EVERY_MS_ADAPTATION`, the least time the trade already leaves between two
 * changes of its own: a return is waited out as a change is. A waking page's first frames (the page composited again, its
 * GPU resources restored, a collection) are not its rate, and players saw the ratio walk to its floor on them and stay.
 */
export const RENDER_SCALE_RETURN_HOLD_MS_ADAPTATION = ADAPT_EVERY_MS_ADAPTATION;
/**
 * RENDER-SCALE-CLIMB (a browser adaptation, product track; the owner, 2026-12-09, "yes please"; no original: the console drew
 * one fixed frame at a fixed rate): how many of the last unheld frames `AdaptiveRatio` estimates the display's frame
 * interval from (`displayIntervalMs`: their median, step-clamped as the smoothed time reads them). 32 is half a second at
 * 60 Hz and a quarter at 120: long enough that dropped frames under half the window cannot move the median, short enough
 * to follow a window moved to another display within a second. It trades a slower estimate for one no burst moves.
 */
export const DISPLAY_INTERVAL_FRAMES_ADAPTATION = 32;
/**
 * RENDER-SCALE-CLIMB: the shortest interval the estimate accepts, ms -- a 360 Hz display's, the fastest sold. A shorter
 * median is no display's (a page not paced by its display, a clock's error) and gives no estimate, so no probe.
 */
export const DISPLAY_INTERVAL_MIN_MS_ADAPTATION = 1000 / 360;
/**
 * RENDER-SCALE-CLIMB: the longest interval the estimate accepts, a share of the interval aimed at (the target): 60 / 45, so
 * 45 Hz at the default 16.7 ms (22.27 ms) and 44.4 ms under a 30 fps cap. It trades: no display slower than 45 Hz is served
 * (none is sold for play), and a page whose steady frame is slower than that is read as slow, not as paced by its display,
 * and keeps today's rules -- a page between this line and the step down's edge (22.3 to 24.05 ms at 60 Hz) stays where it
 * is, as before. The value is the slowest display the owner's brief names; it is under `downShare` (1.44), never above the
 * step down's line.
 */
export const DISPLAY_INTERVAL_MAX_SHARE_ADAPTATION = 60 / 45;
/**
 * RENDER-SCALE-CLIMB: "keeping up with its display" -- the smoothed frame at most this share over the estimated interval.
 * A page paced by its display smooths to the interval itself; one dropping one frame in twenty sits 5 % over it (one frame
 * of two intervals in twenty). It trades: a wider margin would let a page that is falling behind probe up; a narrower
 * one would refuse a page that drops a frame now and then, which the field's pages at the floor do.
 */
export const KEEP_UP_MARGIN_ADAPTATION = 0.05;
/**
 * RENDER-SCALE-CLIMB: how long, ms, a page may be out of keeping up and still keep its dwell (and a probe still pass its
 * trial): an isolated spike is forgiven, a run longer than this is a page behind its display. One dropped frame lifts the
 * smoothed time 20 % and it is back inside the margin in about seven frames -- 117 ms at 60 Hz, 233 ms at 30 Hz -- so
 * 500 ms forgives one or two dropped frames in a row at any display the probe serves, and no more. It is the reason a
 * single dropped frame no longer restarts the wait, as it restarts the existing climb's.
 */
export const SPIKE_GRACE_MS_ADAPTATION = 500;
/**
 * RENDER-SCALE-CLIMB: a probe's trial, ms. A step up is watched this long, and stepped back at once (without the 2 s gap)
 * if the page falls behind its display past the spike grace inside it; after it the probe is kept and the ordinary rules
 * judge it (the step down, and the doubled wait of a step down within 10 s of a climb). Twice `ADAPT_EVERY_MS_ADAPTATION`:
 * one gap for the smoothed time to settle at the new size (and a GPU's clocks to answer it), one to watch it.
 */
export const PROBE_TRIAL_MS_ADAPTATION = 2 * ADAPT_EVERY_MS_ADAPTATION;
/**
 * RENDER-SCALE-CLIMB, B (a browser adaptation, product track; LATER 907): how long, ms, a "pixels" verdict stands -- counted
 * at or below the floor it was taken at, held frames not counted -- before the side test may run again from there. Each
 * further "pixels" doubles it, to `PIXELS_RETEST_MAX_MS_ADAPTATION`. Two minutes, the top of the owner's "every minute or
 * two": a re-test returns a page the pixels DO bind to the cap for a few seconds (four times the pixels at a floor of
 * half the cap: a visible hitch), so it waits longer than the first 'not-pixels' retry (`sideRetryMs`, one minute), whose
 * page the cap costs nothing; and the existing cases of a pixel-bound page (judged once in their 120 s) still hold.
 */
export const PIXELS_RETEST_MS_ADAPTATION = 120_000;
/** RENDER-SCALE-CLIMB, B: the "pixels" interval's ceiling, ms -- the 'not-pixels' retry's own (`sideRetryMaxMs`, 8 minutes), so a page truly bound by its pixels is re-tested at most every 8 minutes. */
export const PIXELS_RETEST_MAX_MS_ADAPTATION = 480_000;
/** A touch dock changes the canvas box without a browser viewport change. */
export const PICTURE_RESIZE_EVENT = 's2u-picture-resize';

/** The ratio the native picture may draw at: the device's, at most 2 on a desktop and 1.5 on a touch device. */
export function pixelRatioCap(device: number | undefined, touch: boolean): number {
  return Math.min(device || 1, touch ? TOUCH_PIXEL_RATIO_CAP_ADAPTATION : PIXEL_RATIO_CAP_ADAPTATION);
}

/** A renderer's pixel ratio (`./renderer` `ViewerRenderer`; `./matchRenderer` `ratioTargetOf`). */
export interface RatioTarget {
  setPixelRatio(ratio: number): void;
  pixelRatio(): number;
}

/**
 * B1-RATIO-ORDER (the owner's black-flicker report, 2026-11-21; a browser adaptation, no original: the console drew one
 * fixed frame): a ratio the dynamic resolution picks at a frame's tail is held and put on the renderer at the START of the
 * next frame, before its draw. A drawing-buffer resize clears the canvas, so a resize after the frame's draw handed the
 * browser an empty frame to present -- one black frame per step, and steps come under load (firefights, the opening
 * grenades). `wrap` gives `AdaptiveRatio` a target that keeps its pick (and reads it back, so its next decision sees
 * what it chose); `apply` puts the kept pick on the renderer. Nothing about which ratio is chosen changes.
 */
export function deferredRatio(): { wrap(target: RatioTarget | null): RatioTarget | null; apply(target: RatioTarget | null): void; pending(): number | null } {
  let pending: number | null = null;
  return {
    wrap(target) {
      if (!target) return null;
      return { setPixelRatio: (ratio) => { pending = ratio; }, pixelRatio: () => pending ?? target.pixelRatio() };
    },
    apply(target) {
      if (pending === null) return;
      const ratio = pending;
      pending = null;
      target?.setPixelRatio(ratio);
    },
    pending: () => pending,
  };
}

/**
 * VS-3 (the video settings plan, product track; the spec `docs/specs/2026-11-07-video-settings-design.md` §4.4 item 4):
 * the dynamic render scale's hysteresis. **A browser adaptation, every value**: the console drew one 640 x 448 frame at
 * a fixed rate, so no original value stands behind a frame-time target, a band, a smoothing or a step; none changes the
 * game (the simulation steps real time whatever the ratio, §3). The VS-3 review (the controller, 2026-11-07) amended §4.4
 * item 4: the ±10 % band moved a 60 Hz page on every dropped frame and never climbed at vsync, so the step down keeps
 * today's 24 ms edge (`downShare`) held 8 frames in a row, and the climb reads "at or under the target", with a back-off.
 */
export interface AdaptiveOptions {
  /** The frame time aimed at, ms: 60 fps, or the frame cap's interval (`AdaptiveRatio.setTarget`, VS-4). */
  targetMs: number;
  /** The frame time's smoothing a frame (an EWMA's weight on the newest frame). */
  ewma: number;
  /**
   * The frames before a step: drawn since the last change (or the hold's end), and, for a step down, in a row with the
   * smoothed time over the edge (one frame back under it restarts the count).
   */
  settleFrames: number;
  /** One step: this share of the cap. */
  stepShare: number;
  /** The floor: this share of the cap. */
  floorShare: number;
  /** The panic: this many frames in a row over the panic's frame time (`panicShare`) drop two steps at once, inside the 2 s gap. */
  panicFrames: number;
  /**
   * The panic's frame time, as a multiple of the frame time aimed at (`targetMs`, or `setTarget`'s). AQ-8: **2.5** --
   * between a frame of two refresh intervals (one refresh missed: not a panic) and a frame of three (a panic). So
   * 41.75 ms at 16.7 and 83.25 ms under a 30 fps cap's 33.3; every figure in the tests and the spec is this multiple.
   * It was a fixed 33 ms, which one missed refresh at 60 Hz (33.3 ms) crossed.
   */
  panicShare: number;
  /** The step down's edge: this share of the target (1.44 x 16.7 = 24.05 ms, today's `SLOW_FRAME_MS_ADAPTATION`). */
  downShare: number;
  /** The climb: one step up after this long, ms, with the smoothed frame at or under the target and the ratio under the cap. */
  improveEveryMs: number;
  /**
   * "At or under the target", with this share over it for the frame clock: a frame cap's frames are whole vsync
   * intervals (30 fps on a 60 Hz screen: 33.33 ms against a 33.3 target), and a smoothed time falling to the target
   * comes at it from above and never reaches it exactly.
   */
  climbSlack: number;
  /** The climb's longest wait, ms, its back-off doubling held here. */
  improveMaxMs: number;
  /** A step down this soon after a climb, ms, is a bounce: the next climb's wait doubles. */
  bounceWindowMs: number;
  /**
   * A climb with no step down for this long, ms, resets the climb's wait to `improveEveryMs` -- once it has regained the
   * ratio the last bounce fell from (a climb short of it is not yet the ratio that failed, and holds by being lower).
   */
  holdResetMs: number;
  /**
   * AQ-8, the side test's bar: the frame time at the cap, read after the floor, must be more than the floor's by this
   * share of the cap's (the floor at least this share under it), or fewer pixels bought nothing (`AdaptiveRatio`'s class
   * comment).
   */
  sideGain: number;
  /**
   * AQ-8: no longer read (fold 4, 2026-11-11). It was the share of the cap down to which the ORDINARY steps of a descent
   * read the frame time the trade was judged against; a descent starts because frames are slow, so that reading was biased
   * high, and every descent now has the cap read after the floor instead. Kept in the options while their pin names it.
   */
  sideRefShare: number;
  /**
   * AQ-8: after 'not-pixels' no step down is taken until this long, ms, has passed since the verdict; then the next step
   * down (ordinary or a panic's) opens the test again. Each further 'not-pixels' doubles the wait, to `sideRetryMaxMs`.
   */
  sideRetryMs: number;
  sideRetryMaxMs: number;
  /**
   * AQ-8: how long, ms, the floor and then the cap are read before either is judged; the lowest median in the window is
   * that place's frame time, so a burst that falls on the moment of the check is not the page's rate there.
   */
  sideWindowMs: number;
  /**
   * AQ-18: false, no side test -- a descent stays where the steps leave it, and the ratio never returns to the cap to be
   * judged (`./autoQuality` `CLASS_SIDE_TEST_ADAPTATION`: a software rasteriser). Absent or true: the side test runs.
   */
  sideTest?: boolean;
}

/** The spec §4.4 item 4's values (VS-3; AQ-8's panic edge and side test; a browser adaptation, no original). */
export const ADAPTIVE_V2_ADAPTATION: Readonly<AdaptiveOptions> = {
  targetMs: 16.7, ewma: 0.2, settleFrames: 8, stepShare: 0.05, floorShare: 0.5, panicFrames: 6, panicShare: 2.5,
  downShare: 1.44, improveEveryMs: 4000, climbSlack: 0.01, improveMaxMs: 64000, bounceWindowMs: 10000, holdResetMs: 30000,
  sideGain: 0.15, sideRefShare: 0.8, sideRetryMs: 60000, sideRetryMaxMs: 480000, sideWindowMs: 2000,
};

/** AQ-8: what the side test has found of a match's trade (`AdaptiveRatio.bound`). */
export type RatioBound = 'unknown' | 'pixels' | 'not-pixels';

/**
 * RENDER-SCALE-LINE (a browser adaptation and playtest instrument, product track; no original): what moved the ratio last --
 * the ordinary step down (`slow`), the panic's two steps (`panic`), the climb (`climb`), the side test's return
 * (`side-test`) or a moved cap met (`cap`). RENDER-SCALE-CLIMB: a probe out of the dead band and its step back (`probe`).
 */
export type RatioStepCause = 'slow' | 'panic' | 'climb' | 'side-test' | 'cap' | 'probe';
/** RENDER-SCALE-LINE: one change of the ratio -- its direction, its size in steps of the cap's grid (signed), its cause, when (the governor's clock: `frame`'s `now`), from and to. */
export interface RatioStep { direction: 'down' | 'up'; steps: number; cause: RatioStepCause; at: number; from: number; to: number }
/**
 * RENDER-SCALE-LINE: `AdaptiveRatio.snapshot` -- read-only, for the HD pack report's render-scale line. `ratio`: the ratio
 * last chosen (null before `start`); `startedAt`: the first frame's `now` after `start`; `now`: the last frame's.
 */
export interface RatioSnapshot {
  ratio: number | null; cap: number; floor: number; lastStep: RatioStep | null; side: RatioBound;
  startedAt: number | null; now: number | null;
  /** RENDER-SCALE-RETURN: the frame the last `pageShown` began at, and the end of the last return hold (null: none this match). */
  shownAt: number | null; holdUntil: number | null;
  /** RENDER-SCALE-CLIMB: the Dynamic resolution switch as the governor holds it (false: the cap held, no trade). */
  dynamic: boolean;
}

/**
 * RENDER-SCALE-CLIMB, C (a browser adaptation, product track): Options > Video's read-only line outside a match -- the
 * scale is the match's governor's, and no governor runs outside one.
 */
export const RENDER_SCALE_READOUT_NO_MATCH = 'The scale applies in a match';

/**
 * RENDER-SCALE-CLIMB, C (a browser adaptation, product track; no original): Options > Video's "Rendering at" line from the
 * running match's facts (`./packs/packReport` `PackReport.renderScaleFacts`: the governor's snapshot and the drawing
 * buffer's size) -- the ratio as a percent of the cap and the buffer's size, e.g. "Rendering at 75% (1440 x 810)"; with
 * ", lowered automatically to keep the frame rate" while the governor has traded below the cap, ", fixed" with the switch
 * Off; `RENDER_SCALE_READOUT_NO_MATCH` with no match (or no ratio yet). Pure; it reads, it changes nothing.
 */
export function renderingAtWords(f: { scale: RatioSnapshot; width: number | null; height: number | null } | null): string {
  if (!f || f.scale.ratio === null || !(f.scale.cap > 0)) return RENDER_SCALE_READOUT_NO_MATCH;
  const pct = Math.round((f.scale.ratio / f.scale.cap) * 100);
  const w = f.width, h = f.height;
  const size = typeof w === 'number' && typeof h === 'number' && w > 0 && h > 0 ? ` (${Math.round(w)} x ${Math.round(h)})` : '';
  const base = `Rendering at ${pct}%${size}`;
  if (!f.scale.dynamic) return `${base}, fixed`;
  return f.scale.ratio < f.scale.cap - GRID_EPSILON ? `${base}, lowered automatically to keep the frame rate` : base;
}

/** AQ-8: the frames whose median is the side test's "frame time now" (the smoothing lags a panic's six; one long frame is not the page's rate). */
const RECENT_FRAMES = 8;

/** A ratio this close to a grid line, the floor or the cap is on it (the steps' float sums). */
const GRID_EPSILON = 1e-9;

/**
 * Trades pixels for frames (`main.ts` `adapt`, PAR-12; VS-3's hysteresis, as the review amended it): the frame time is
 * smoothed every frame; a smoothed time over 1.44 x the target (24 ms at 60 fps) for 8 frames in a row steps the ratio
 * down one step (5 % of the cap), at most once every 2 s; 6 frames in a row over the panic time (2.5 x the target,
 * 41.75 ms at 60 fps: between a two-refresh frame and a three-refresh one) drop it two steps at once, without the 2 s wait; 4 s of smoothed frames at or under the target climb it one step, a wait
 * that doubles (to 64 s) when a step down follows a climb within 10 s and is reset by a climb that holds 30 s. The ratio
 * stays between half the cap and the cap. Never while the page holds it (a map arriving, the PS2 presentation, the
 * loading screen's hold): the hold also restarts the counts. Checked on a 200 ms tick, the panic on every frame.
 *
 * CPS-4a (CPS.R7, a browser adaptation): the cap moves with the page's render scale and the canvas's size
 * (`./videoSettings` `renderCapFor` / `renderCapForV2`, `setCap`); the trade runs under it, its steps and floor shares of
 * the cap now.
 *
 * AQ-8 (the Automatic quality plan's D1, 2026-11-11; a browser adaptation, no original): **the side test**. The panic's
 * edge was 33 ms, which one missed refresh at 60 Hz (33.3 ms) crossed, so a page holding 30 to 40 fps for any reason was
 * at half the cap inside two seconds and stayed (the field: 93 of 98 bad matches ended at the floor). Now a trade that
 * has gone from the cap to the floor without a climb is judged there, once it has settled: the frame time at the floor
 * against the frame time at the cap, read AFTER the floor -- the ratio returns to the cap in one change ('not-pixels'
 * meanwhile) and no step down is taken while the cap is read. A place's frame time is always the LOWEST median of the
 * last eight frames read there over a window of `sideWindowMs` (2 s), so neither one long frame nor a burst that falls
 * on the moment of a check counts as the page's rate. The cap slower than the floor by `sideGain` (15 %) of it: the
 * trade stands ('pixels') -- the ordinary steps take the ratio back down and it stays (RENDER-SCALE-CLIMB, B: until the
 * verdict has stood `PIXELS_RETEST_MS_ADAPTATION` at the floor, doubling, when the side test runs again from there). Not: fewer pixels bought nothing ('not-pixels'), and the ratio stays at the cap. It is judged at the floor and
 * not on the way: under vsync a page the pixels do help shows nothing until its cost crosses a refresh. The cap is read
 * after the floor for EVERY descent (fold 4, 2026-11-11): a reading taken on the way down is taken because frames are
 * slow -- the hub's run of that day read it at a re-test's first ordinary step, inside a burst, and kept a CPU-bound
 * page at the floor for the match. After 'not-pixels' the
 * trade is not lost for the match: once `sideRetryMs` (a minute) has passed since the verdict the next step down
 * opens the test again from the cap, and each further 'not-pixels' doubles that wait (to `sideRetryMaxMs`, 8 minutes),
 * so a CPU-bound page looks at the floor ever more rarely and a page whose load has turned to the pixels gets its
 * trade back. `start` begins afresh; a cap raised by more than a step (more pixels than were judged) does too,
 * keeping a descent on its way so that it is still judged.
 *
 * AQ-19 (the release review of v0.4.20's batch, 2026-11-11; a browser adaptation, no original): the test returns to
 * the ratio its descent LEFT (`sideTop`) -- the cap, unless the cap has been raised more than a step above it since.
 * It went to the new cap: a page the pixels bind, standing at its floor with the trade found to help, took a cap raised
 * 0.75 -> 1.5 as one change from 0.375 to 1.5, sixteen times the pixels (the field row of that day: the context lost
 * seconds later). A step down from that ratio marks a descent as leaving the cap does, so its re-test is judged too.
 *
 * RENDER-SCALE-CLIMB (the owner, 2026-12-09, "yes please"; a browser adaptation, no original): **the probe**. The field's
 * reports at the floor ran a steady 60 fps (median p50 frame 16.7 ms): the climb asks for a smoothed frame at or under the
 * target for its wait, and a page between that line and the step down's edge (a dead band of about 42-59 fps), or one
 * whose 60 Hz frames jitter or drop one now and then (each restarts the wait), never climbed. Now the display's frame
 * interval is ESTIMATED from the page's own frames (`displayIntervalMs`: the median of the last
 * `DISPLAY_INTERVAL_FRAMES_ADAPTATION` unheld frames, read at each tick and accepted between
 * `DISPLAY_INTERVAL_MIN_MS_ADAPTATION` and `DISPLAY_INTERVAL_MAX_SHARE_ADAPTATION` x the target), and a page whose smoothed
 * frame is within `KEEP_UP_MARGIN_ADAPTATION` of it is keeping up -- a lapse shorter than `SPIKE_GRACE_MS_ADAPTATION` (a
 * dropped frame) forgiven. Below the cap, keeping up for the climb's own wait (`improveEveryMs`, doubled by its back-off),
 * and NOT served by the existing climb (its smoothed frame over the climb's line now, or its climb's count restarted by a
 * spike the probe forgave), the ratio PROBES one step up. A probe that falls behind its display past the grace within
 * `PROBE_TRIAL_MS_ADAPTATION` steps back at once and doubles the climb's wait (the existing back-off, to 64 s); one that
 * holds is kept, and the next may follow after the 2 s gap and the wait. The estimate is frozen while a probe is on
 * trial. The step down, the panic, the side test and the return hold are unchanged and come first.
 *
 * LATER 917 (a browser adaptation, no original): **a raised cap is followed, not jumped to**. A ratio at the old cap goes
 * up by at most `RAISED_CAP_PIXELS_ADAPTATION` times the pixels, then again each 2 s until it is at the new cap; a
 * smoothed frame over the step down's edge meanwhile (never at or under the new floor, where no step down could judge
 * it), or any step, ends it and the ordinary trade goes on from there. That ratio is what a descent leaves
 * (`descentFrom`), so its step down is judged by the side test and returns to it. Found 'not-pixels' there, the rise the
 * slow frames ended goes on by the same bounded moves, each new size read against the same floor's frame time: a page
 * slow for another reason gets the whole cap, and the first size that costs frames is 'pixels' and trades down. A climb
 * from under the raised cap's floor is under the same bound. A held page and the switch Off meet the cap in one change.
 */
export class AdaptiveRatio {
  private readonly opts: Readonly<AdaptiveOptions>;
  private target: number;
  private smoothed: number;
  private lastTick = 0;
  private lastChange = 0;
  /** Frames drawn since the last change or the hold. */
  private settled = 0;
  /** Frames in a row over the panic time. */
  private over = 0;
  /** Frames in a row with the smoothed time over the step down's edge. */
  private above = 0;
  /** When the smoothed frame came to or under the target (null: it is over it). */
  private underSince: number | null = null;
  /** The climb's wait now, ms (`improveEveryMs`, doubled by a bounce). */
  private climbWait: number;
  /** When the last climb was, while it has not been undone or held its `holdResetMs` (null: none). */
  private lastClimb: number | null = null;
  /** The ratio the last climb reached. */
  private climbedTo = 0;
  /**
   * The ratio a bounce (a step down soon after a climb) fell from, until a held climb regains it (null: none); read under
   * the cap, so a cap lowered since (`setCap`) is regained at the cap.
   */
  private bouncedFrom: number | null = null;
  /** The cap before a `setCap` the next tick has not met yet (null: none pending). */
  private capWas: number | null = null;
  /** LATER 917: the ratio is on its way up to a raised cap, and when the last such move was (null: none). */
  private following = false;
  private followedAt: number | null = null;
  /** LATER 917: slow frames or a step ended that rise short of the cap: a 'not-pixels' at the ratio takes it up again (`side`). */
  private unmet = false;
  /** AQ-8: the last `RECENT_FRAMES` frame times, ms (a ring: no allocation a frame), and how many are in it. */
  private readonly recent = new Float64Array(RECENT_FRAMES);
  private recentAt = 0;
  private recentCount = 0;
  /** AQ-8: the ring sorted, for its median (scratch: no allocation at a step). */
  private readonly sorted = new Float64Array(RECENT_FRAMES);
  /** AQ-8: the ratio left the cap and has not climbed since: the descent the floor will judge. */
  private descending = false;
  /** AQ-19: the ratio that descent left -- the cap then, or the ratio the test last returned to (null: none yet). */
  private descentFrom: number | null = null;
  /** AQ-8: the frame time at the floor when the trade was found to buy nothing, until the cap has been checked against it. */
  private msAtFloor: number | null = null;
  /** AQ-8: when the last 'not-pixels' was found, ms, and the wait from it before a step down may open the test again (0: none yet). */
  private verdictAt = 0;
  private sideWait = 0;
  /** AQ-8: the lowest median read in the window open now (the floor's, or the cap's check), and when it opened (null: none open). */
  private sideLow: number | null = null;
  private sideSince = 0;
  /** AQ-8: the side test's finding for this match. */
  private verdict: RatioBound = 'unknown';
  /** AQ-8: a verdict was taken back: the trade is not judged again (RENDER-SCALE-CLIMB, B: until a "pixels" verdict's interval is up). */
  private sideDone = false;
  /** RENDER-SCALE-LINE (an instrument): the ratio last chosen, the last change, the first frame's and the last frame's `now`. */
  private ratioNow: number | null = null;
  private lastStep: RatioStep | null = null;
  private startedAt: number | null = null;
  private lastNow: number | null = null;
  /** RENDER-SCALE-RETURN: the page shown again, met at the next frame; that frame's `now`; the return hold's end (null: none). */
  private shownPending = false;
  private shownAt: number | null = null;
  private holdUntil: number | null = null;
  /** RENDER-SCALE-RETURN: the last frame was a stall (a run of stalls holds once, at its first). */
  private stalled = false;
  /** RENDER-SCALE-RETURN: the smoothed time is set from the first frame after the hold, not averaged into it. */
  private reseed = false;
  /** RENDER-SCALE-CLIMB: the last unheld frames, ms (a ring), how many are in it, and its sorted scratch (no allocation a tick). */
  private readonly intervals = new Float64Array(DISPLAY_INTERVAL_FRAMES_ADAPTATION);
  private intervalAt = 0;
  private intervalCount = 0;
  private readonly intervalsSorted = new Float64Array(DISPLAY_INTERVAL_FRAMES_ADAPTATION);
  /** RENDER-SCALE-CLIMB: the display's frame interval as estimated at the last tick, ms (null: none). */
  private interval: number | null = null;
  /** RENDER-SCALE-CLIMB: since when the page has kept up with its display (null: it has not), and since when it has been out of it within the grace (null: it is in it). */
  private keepSince: number | null = null;
  private keepLapse: number | null = null;
  /** RENDER-SCALE-CLIMB: a probe on trial -- the ratio it left (null: none), the trial's end, and since when the page has been behind its display in it. */
  private probeFrom: number | null = null;
  private probeUntil = 0;
  private probeLapse: number | null = null;
  /**
   * RENDER-SCALE-CLIMB, B: the "pixels" verdict's interval now (0: none taken), the time counted toward it at or below the
   * floor it was taken at (`pixelsLevel`), and the tick it was last counted from (null: not counting).
   */
  private pixelsWait = 0;
  private pixelsDwell = 0;
  private pixelsSeen: number | null = null;
  private pixelsLevel = 0;
  /** RENDER-SCALE-CLIMB, C: the Dynamic resolution switch (`setDynamic`): false holds the cap and trades nothing. */
  private dynamic = true;

  constructor(private cap: number, opts: Readonly<AdaptiveOptions> = ADAPTIVE_V2_ADAPTATION) {
    this.opts = opts;
    this.target = opts.targetMs;
    this.smoothed = opts.targetMs;
    this.climbWait = opts.improveEveryMs;
  }

  /** The ceiling the ratio is held under now. */
  ratioCap(): number { return this.cap; }

  /**
   * CPS-4a: a new ceiling, met at the next 200 ms tick, held page or not (it is a ceiling, not a trade): a ratio above
   * it comes down to it; a ratio standing at the old cap (the frames had not lowered it) follows a raised one up
   * (LATER 917: by bounded moves, `meetCap`); one the frames had lowered climbs back by the steps. Not a positive number: ignored.
   */
  setCap(cap: number): void {
    if (!(cap > 0) || cap === this.cap) return;
    if (this.capWas === null) this.capWas = this.cap;
    // AQ-8: more pixels than were judged -- by more than a step; a resize of a pixel under a ceiling is not -- begins the
    // side test afresh; a descent on its way is kept, so it is still judged.
    if (cap > this.cap * (1 + this.opts.stepShare)) this.sideReset(true);
    this.cap = cap;
  }

  /**
   * RENDER-SCALE-CLIMB, C (Options > Video's "Dynamic resolution", a browser adaptation): Off holds the cap -- a ratio the
   * trade had lowered goes back to the cap at the next tick (named 'cap'), a moved cap is still followed, and nothing
   * trades, down or up (no step, panic, climb, probe or side test). On (the default) trades as before, its counts begun
   * afresh. The frame cap and every other setting are not this switch's.
   */
  setDynamic(on: boolean): void {
    if (on === this.dynamic) return;
    this.dynamic = on;
    this.probeFrom = null;
    this.probeLapse = null;
    this.restart();
  }

  /** AQ-8: what the side test has found of this match's trade: nothing yet, the pixels help, or they do not. */
  bound(): RatioBound { return this.verdict; }

  /** RENDER-SCALE-LINE (a playtest instrument): where the ratio stands and what moved it last; reading it changes nothing. */
  snapshot(): RatioSnapshot {
    return {
      ratio: this.ratioNow, cap: this.cap, floor: this.cap * this.opts.floorShare, lastStep: this.lastStep ? { ...this.lastStep } : null,
      side: this.verdict, startedAt: this.startedAt, now: this.lastNow, shownAt: this.shownAt, holdUntil: this.holdUntil,
      dynamic: this.dynamic,
    };
  }

  /**
   * RENDER-SCALE-RETURN: the page was shown again (`visibilitychange` to visible; `./matchMount` tells it, so the class
   * stays free of the page). Met at the next frame, on its clock: the counts begin again and the steps hold for
   * `RENDER_SCALE_RETURN_HOLD_MS_ADAPTATION`; the ratio stays where it was.
   */
  pageShown(): void { this.shownPending = true; }

  /** RENDER-SCALE-RETURN: the return's hold from `now` -- the counts and the side test's ring begun again, the smoothing re-seeded after it. */
  private returnHold(now: number): void {
    this.holdUntil = now + RENDER_SCALE_RETURN_HOLD_MS_ADAPTATION;
    this.reseed = true;
  }

  /** RENDER-SCALE-LINE: a change of the ratio put on the target and kept for the snapshot (its size in steps of the cap's grid). */
  private chose(target: RatioTarget, from: number, to: number, cause: RatioStepCause, now: number): void {
    target.setPixelRatio(to);
    this.ratioNow = to;
    this.lastStep = { direction: to < from ? 'down' : 'up', steps: Math.round((to - from) / (this.cap * this.opts.stepShare)), cause, at: now, from, to };
  }

  /** AQ-8: the side test begun afresh (a start; a raised cap, which keeps a descent on its way). */
  private sideReset(keepDescent = false): void {
    this.verdict = 'unknown';
    this.msAtFloor = null;
    this.sideDone = false;
    this.sideWait = 0;
    this.sideLow = null;
    this.pixelsWait = 0;                               // RENDER-SCALE-CLIMB, B: the "pixels" interval begun afresh too
    this.pixelsDwell = 0;
    this.pixelsSeen = null;
    if (!keepDescent) this.descending = false;
  }

  /**
   * VS-3: the frame time aimed at, ms -- VS-4's frame cap: its interval (`1000 / cap`); 0, the cap Off: the default
   * `targetMs` (16.7) back. Anything else not a finite positive number (NaN, a negative, Infinity): ignored.
   */
  setTarget(ms: number): void {
    if (ms === 0) this.target = this.opts.targetMs;
    else if (ms > 0 && Number.isFinite(ms)) this.target = ms;
  }

  /** The smoothed frame time, ms (`main.ts`'s frame counter reads it). */
  smoothedMs(): number { return this.smoothed; }

  /**
   * RENDER-SCALE-CLIMB: the display's frame interval as the governor estimates it, ms -- the median of the last
   * `DISPLAY_INTERVAL_FRAMES_ADAPTATION` unheld frames, read at each tick (frozen while a probe is on trial); null before
   * the window is full, while held, or when the median is outside the bounds (the class comment).
   */
  displayIntervalMs(): number | null { return this.interval; }

  /** The renderer at the cap (`main.ts`: `created.setPixelRatio(RATIO_CAP)` once the renderer is up). */
  start(target: RatioTarget): void {
    this.capWas = null;
    this.following = false;
    this.followedAt = null;
    this.unmet = false;
    this.restart();
    this.sideReset();
    this.descentFrom = null;
    this.recentCount = 0;
    this.recentAt = 0;
    target.setPixelRatio(this.cap);
    this.ratioNow = this.cap;                          // RENDER-SCALE-LINE: the start is not a step; the clock begins at the next frame
    this.lastStep = null;
    this.startedAt = null;
    this.lastNow = null;
    this.shownPending = false;                         // RENDER-SCALE-RETURN: a start begins its counts afresh anyway
    this.shownAt = null;
    this.holdUntil = null;
    this.stalled = false;
    this.reseed = false;
    this.intervalCount = 0;                            // RENDER-SCALE-CLIMB: the estimate and any probe begun afresh
    this.intervalAt = 0;
    this.interval = null;
    this.probeFrom = null;
    this.probeLapse = null;
  }

  /**
   * One frame of `dt` seconds at `now` ms: the smoothing and the panic's count, then on the 200 ms tick the check. True
   * on the tick (`main.ts` redraws its frame counter then). No frame time (`dt` 0), no smoothing and no tick.
   *
   * AQ-17: `dt` is the frame's real seconds (`frameTime.real()`) -- never the camera's step clamped at 0.1 s, under
   * which a page slower than 10 fps at its floor read the same at the floor and at the cap, and the side test sent a
   * page the pixels do help to the cap (the rendered runs of 2026-11-11). Its fold: only the side test's reading (the
   * ring of the last frames, `recentMedian`) takes the real time, up to `RATIO_FRAME_MAX_MS_ADAPTATION`; the smoothed
   * time, the step's edge and the panic read it up to `RATIO_STEP_FRAME_MAX_MS_ADAPTATION`, as they did in v0.4.19.
   *
   * RENDER-SCALE-RETURN: the page shown again (`pageShown`, met here) and a stall -- a frame whose real time reaches
   * `RATIO_FRAME_MAX_MS_ADAPTATION`, the first of a run of them (a page whose every frame is over a second is a rate, and
   * a hold at each would never let it trade) -- hold the steps for `RENDER_SCALE_RETURN_HOLD_MS_ADAPTATION` as the page's
   * own hold does (the counts and the side test's ring begun again each frame, `adapt` skipped; a moved cap is still met),
   * and the first frame after the hold sets the smoothed time instead of joining its average. The stall's own frame is
   * smoothed as before (the frame counter reads it), and the ratio is not touched.
   */
  frame(dt: number, now: number, target: RatioTarget | null, hold: boolean): boolean {
    if (!(dt > 0)) return false;
    const real = Math.min(dt * 1000, RATIO_FRAME_MAX_MS_ADAPTATION), ms = Math.min(real, RATIO_STEP_FRAME_MAX_MS_ADAPTATION), o = this.opts;
    this.startedAt ??= now;                            // RENDER-SCALE-LINE: the governor's clock, for the snapshot
    this.lastNow = now;
    if (this.shownPending) { this.shownPending = false; this.shownAt = now; this.returnHold(now); }   // RENDER-SCALE-RETURN: the page shown again
    const stall = real >= RATIO_FRAME_MAX_MS_ADAPTATION;
    if (stall && !this.stalled) this.returnHold(now);  // RENDER-SCALE-RETURN: a stall, the first of its run
    this.stalled = stall;
    const back = this.holdUntil !== null && now < this.holdUntil;
    if (this.reseed && !back) { this.smoothed = ms; this.reseed = false; }   // RENDER-SCALE-RETURN: the first frame after the hold
    else this.smoothed += (ms - this.smoothed) * o.ewma;
    const held = hold || back;
    if (held) {
      this.restart(); this.recentCount = 0; this.recentAt = 0;
      this.intervalCount = 0; this.intervalAt = 0; this.interval = null;   // RENDER-SCALE-CLIMB: the estimate begun again after a hold
      if (this.probeFrom !== null) { this.probeUntil = Math.max(this.probeUntil, now + PROBE_TRIAL_MS_ADAPTATION); this.probeLapse = null; }   // a trial judges unheld frames
    } else {
      this.recent[this.recentAt] = real;               // AQ-8: the last frames, the side test's reading (AQ-17: their real time)
      this.recentAt = (this.recentAt + 1) % RECENT_FRAMES;
      if (this.recentCount < RECENT_FRAMES) this.recentCount++;
      this.settled++;
      this.over = ms > this.target * o.panicShare ? this.over + 1 : 0;
      this.above = this.smoothed > this.target * o.downShare ? this.above + 1 : 0;
      if (this.smoothed <= this.target * (1 + o.climbSlack)) this.underSince ??= now;
      else this.underSince = null;
      this.intervals[this.intervalAt] = ms;            // RENDER-SCALE-CLIMB: the display interval's window, and keeping up with it
      this.intervalAt = (this.intervalAt + 1) % DISPLAY_INTERVAL_FRAMES_ADAPTATION;
      if (this.intervalCount < DISPLAY_INTERVAL_FRAMES_ADAPTATION) this.intervalCount++;
      this.keepUp(now);
      if (target && this.dynamic && this.over >= o.panicFrames && this.settled >= o.settleFrames) this.step(now, target, -2, 'panic');
    }
    if (now - this.lastTick <= RATIO_TICK_MS_ADAPTATION) return false;
    this.lastTick = now;
    if (!held && this.probeFrom === null) this.interval = this.displayEstimate();   // RENDER-SCALE-CLIMB: frozen on a trial
    if (target && !this.meetCap(now, target, hold, back)) this.adapt(now, target, held);
    return true;
  }

  /**
   * The counts begun again: a hold, a change, a start (AQ-8: and the side test's window, which reads one place;
   * RENDER-SCALE-CLIMB: and the probe's dwell).
   */
  private restart(): void { this.settled = 0; this.over = 0; this.above = 0; this.underSince = null; this.sideLow = null; this.keepSince = null; this.keepLapse = null; }

  /**
   * RENDER-SCALE-CLIMB: one unheld frame of keeping up -- the smoothed frame within `KEEP_UP_MARGIN_ADAPTATION` of the
   * estimated interval. A lapse keeps the dwell until it has lasted `SPIKE_GRACE_MS_ADAPTATION`, then ends it; a probe on
   * trial notes since when the page has been behind.
   */
  private keepUp(now: number): void {
    const keeping = this.interval !== null && this.smoothed <= this.interval * (1 + KEEP_UP_MARGIN_ADAPTATION);
    if (keeping) { this.keepLapse = null; this.keepSince ??= now; }
    else if (this.keepSince !== null) {
      this.keepLapse ??= now;
      if (now - this.keepLapse > SPIKE_GRACE_MS_ADAPTATION) { this.keepSince = null; this.keepLapse = null; }
    }
    if (this.probeFrom !== null) this.probeLapse = keeping ? null : (this.probeLapse ?? now);
  }

  /**
   * RENDER-SCALE-CLIMB: the display interval's estimate from the window -- its median (the mean of the middle two of an
   * even count), or null with the window not full or the median outside `DISPLAY_INTERVAL_MIN_MS_ADAPTATION` .. the
   * target x min(`DISPLAY_INTERVAL_MAX_SHARE_ADAPTATION`, `downShare`).
   */
  private displayEstimate(): number | null {
    const n = this.intervalCount, s = this.intervalsSorted;
    if (n < DISPLAY_INTERVAL_FRAMES_ADAPTATION) return null;
    for (let i = 0; i < n; i++) {                      // an insertion sort of 32, once a tick
      const v = this.intervals[i]!;
      let j = i;
      while (j > 0 && s[j - 1]! > v) { s[j] = s[j - 1]!; j--; }
      s[j] = v;
    }
    const m = n % 2 ? s[n >> 1]! : (s[(n >> 1) - 1]! + s[n >> 1]!) / 2;
    const max = this.target * Math.min(DISPLAY_INTERVAL_MAX_SHARE_ADAPTATION, this.opts.downShare);
    return m >= DISPLAY_INTERVAL_MIN_MS_ADAPTATION && m <= max ? m : null;
  }

  /**
   * RENDER-SCALE-CLIMB: a probe may go up now -- below the cap, no probe on trial, an estimate, keeping up (no lapse open)
   * for the climb's wait, and the existing climb not serving the page: its smoothed frame over the climb's line, or its
   * count restarted after the dwell began by more than the grace (a spike the probe forgave).
   */
  private probeReady(now: number, target: RatioTarget): boolean {
    const k = this.keepSince;
    if (k === null || this.keepLapse !== null || this.interval === null || this.probeFrom !== null) return false;
    if (!(target.pixelRatio() < this.cap - GRID_EPSILON) || now - k < this.climbWait) return false;
    return this.underSince === null || this.underSince > k + SPIKE_GRACE_MS_ADAPTATION;
  }

  /**
   * RENDER-SCALE-CLIMB, B: one tick of the "pixels" verdict's clock -- the time since the last tick counted while the
   * verdict stands, the page is not held and the ratio is at or below the floor it was taken at; anything else stops it.
   */
  private pixelsClock(now: number, ratio: number, hold: boolean): void {
    if (!this.sideDone || this.verdict !== 'pixels' || hold || ratio > this.pixelsLevel + GRID_EPSILON) { this.pixelsSeen = null; return; }
    if (this.pixelsSeen !== null) this.pixelsDwell += now - this.pixelsSeen;
    this.pixelsSeen = now;
  }

  /** RENDER-SCALE-CLIMB, B: the "pixels" verdict has stood its interval at the floor, and the page is at the floor now: the side test may run again. */
  private pixelsDue(target: RatioTarget): boolean {
    return this.sideDone && this.verdict === 'pixels' && this.pixelsWait > 0 && this.pixelsDwell >= this.pixelsWait && this.opts.sideTest !== false
      && target.pixelRatio() <= this.cap * this.opts.floorShare + GRID_EPSILON;
  }

  /** RENDER-SCALE-CLIMB: a probe that fell behind its display goes back to the ratio it left, at once, and doubles the climb's wait (a bounce). */
  private probeBack(now: number, target: RatioTarget): void {
    const from = this.probeFrom!, ratio = target.pixelRatio();
    this.probeFrom = null;
    this.probeLapse = null;
    this.chose(target, ratio, Math.min(from, this.cap), 'probe', now);
    this.climbWait = Math.min(this.opts.improveMaxMs, this.climbWait * 2);
    this.bouncedFrom = ratio;
    this.lastClimb = null;
    this.lastChange = now;
    this.restart();
  }

  /**
   * CPS-4a: the ratio put under a moved cap (`setCap`); true when it changed it (the trade waits its 2 s from here).
   * LATER 917: down at once; up by bounded moves -- the first at once, one within 2 s of the last or after it only while
   * the frames keep under the step down's edge or the ratio is not over the floor, a return hold (`back`) waited out.
   * The page's `hold` and Off: in one.
   */
  private meetCap(now: number, target: RatioTarget, hold: boolean, back: boolean): boolean {
    const was = this.capWas, ratio = target.pixelRatio(), begun = this.following;
    this.capWas = null;
    if (was !== null && (ratio >= was || this.unmet)) this.following = true;
    if (!(ratio < this.cap)) { this.following = false; this.unmet = false; }
    if (!(ratio > this.cap) && !this.following) return false;
    let to = this.cap;
    if (this.following && !hold && this.dynamic) {
      const early = this.followedAt !== null && now - this.followedAt < ADAPT_EVERY_MS_ADAPTATION;
      if (begun || early) {
        const slow = this.smoothed > this.target * this.opts.downShare;
        if (!back && slow && ratio > this.cap * this.opts.floorShare + GRID_EPSILON) { this.following = false; this.unmet = true; }
        if (!this.following || early || back) return false;
      }
      to = this.raised(ratio, to);
    }
    if (this.following) { this.followedAt = now; this.descentFrom = to; }   // a step down from here is a descent the floor judges
    else this.followedAt = null;                       // down to a lowered cap: a raise after it begins its own follow
    this.following = this.following && to < this.cap;
    this.unmet = false;
    this.chose(target, ratio, to, 'cap', now);
    this.lastChange = now;
    this.probeFrom = null;                             // RENDER-SCALE-CLIMB: a moved cap ends a trial
    this.restart();
    return true;
  }

  /** LATER 917: `to`, or as far toward it from `ratio` as `RAISED_CAP_PIXELS_ADAPTATION` lets one change go. */
  private raised(ratio: number, to: number): number {
    const most = ratio * Math.sqrt(RAISED_CAP_PIXELS_ADAPTATION);
    return to > most + GRID_EPSILON ? most : to;
  }

  private adapt(now: number, target: RatioTarget, hold: boolean): void {
    const o = this.opts;
    if (!this.dynamic) {                               // RENDER-SCALE-CLIMB, C: the switch Off -- the cap held, no trade
      const ratio = target.pixelRatio();
      if (Math.abs(ratio - this.cap) > GRID_EPSILON) { this.chose(target, ratio, this.cap, 'cap', now); this.lastChange = now; this.restart(); }
      this.unmet = false;                              // LATER 917: met
      return;
    }
    if (this.lastClimb !== null && now - this.lastClimb >= o.holdResetMs) {
      if (this.bouncedFrom === null || this.climbedTo >= Math.min(this.bouncedFrom, this.cap) - GRID_EPSILON) { this.climbWait = o.improveEveryMs; this.bouncedFrom = null; }
      this.lastClimb = null;
    }
    if (this.probeFrom !== null && !hold) {            // RENDER-SCALE-CLIMB: the probe's trial -- back at once if behind past the grace
      if (this.probeLapse !== null && now - this.probeLapse > SPIKE_GRACE_MS_ADAPTATION) { this.probeBack(now, target); return; }
      if (now >= this.probeUntil) this.probeFrom = null;   // held its trial: kept
    }
    this.pixelsClock(now, target.pixelRatio(), hold);   // RENDER-SCALE-CLIMB, B: the "pixels" verdict's time at its floor
    if (hold || now - this.lastChange < ADAPT_EVERY_MS_ADAPTATION || this.settled < o.settleFrames) return;
    if (this.pixelsDue(target)) { this.sideDone = false; this.descending = true; this.pixelsSeen = null; this.sideLow = null; }   // B: the side test again, from the floor
    if (this.side(now, target)) return;
    if (this.above >= o.settleFrames) this.step(now, target, -1, 'slow');
    else if (this.underSince !== null && now - this.underSince >= this.climbWait) this.step(now, target, 1, 'climb');
    else if (this.probeReady(now, target)) {           // RENDER-SCALE-CLIMB: the dead band's path up
      const from = target.pixelRatio();
      this.step(now, target, 1, 'probe');
      if (target.pixelRatio() > from) { this.probeFrom = from; this.probeUntil = now + PROBE_TRIAL_MS_ADAPTATION; this.probeLapse = null; }
    }
  }

  /**
   * AQ-8, the side test, on a settled tick (the class comment). True when it changed the ratio.
   * - A descent from the cap with no climb, now settled at the floor: the floor's reading is kept, the ratio returns to
   *   the cap ('not-pixels' meanwhile) and the check at the cap decides -- for every descent (fold 4).
   * - That check: the cap slower than the floor was, by the bar, turns the verdict to 'pixels' (judged again only after
   *   its interval at the floor, RENDER-SCALE-CLIMB B) and the trade resumes at this tick; not, 'not-pixels' stands, with its wait.
   * Each is read over `sideWindowMs` first (`sideRead`): the lowest median in the window is the place's frame time.
   * AQ-18: never with `sideTest` false -- the verdict stays 'unknown' and the steps alone move the ratio.
   */
  private side(now: number, target: RatioTarget): boolean {
    const o = this.opts;
    if (o.sideTest === false) return false;            // AQ-18: no side test for this page (a software rasteriser)
    if (this.msAtFloor !== null) {
      const capNow = this.sideRead(now);
      if (capNow === null) return false;
      const floorMs = this.msAtFloor;
      this.msAtFloor = null;
      if (capNow * (1 - o.sideGain) > floorMs) {
        this.verdict = 'pixels'; this.sideDone = true;
        // RENDER-SCALE-CLIMB, B: not final -- re-tested after its interval at or below this floor, doubled at each "pixels"
        this.pixelsWait = this.pixelsWait === 0 ? PIXELS_RETEST_MS_ADAPTATION : Math.min(PIXELS_RETEST_MAX_MS_ADAPTATION, this.pixelsWait * 2);
        this.pixelsDwell = 0;
        this.pixelsSeen = null;
        this.pixelsLevel = this.cap * o.floorShare;
        this.unmet = false;
      } else if (this.unmet) {                         // LATER 917: the pixels cost nothing here -- on toward the raised cap
        const ratio = target.pixelRatio(), to = this.raised(ratio, this.cap);
        this.unmet = to < this.cap;
        if (!(to > ratio + GRID_EPSILON)) return false;
        this.msAtFloor = floorMs;                      // the new size is read against the same floor
        this.descentFrom = to;
        this.followedAt = now;
        this.chose(target, ratio, to, 'cap', now);
        this.lastChange = now;
        this.restart();
        return true;
      }
      return false;
    }
    if (!this.descending || this.sideDone || target.pixelRatio() > this.cap * o.floorShare + GRID_EPSILON) { this.sideLow = null; return false; }
    const nowMs = this.sideRead(now);
    if (nowMs === null) return false;
    this.descending = false;
    this.verdict = 'not-pixels';
    this.msAtFloor = nowMs;
    this.verdictAt = now;
    this.sideWait = this.sideWait === 0 ? o.sideRetryMs : Math.min(o.sideRetryMaxMs, this.sideWait * 2);
    this.chose(target, target.pixelRatio(), this.sideTop(), 'side-test', now);   // AQ-19: the ratio the descent left -- the cap, unless raised since
    this.probeFrom = null;                             // RENDER-SCALE-CLIMB: no trial survives the return
    this.lastChange = now;
    this.lastClimb = null;
    this.bouncedFrom = null;
    this.climbWait = o.improveEveryMs;
    this.restart();
    return true;
  }

  /**
   * AQ-19: where the side test returns to, and the ratio a step down from which is a descent it judges: the cap -- or,
   * with the cap raised more than a step above the ratio the descent left, that ratio (a size this match has drawn at).
   */
  private sideTop(): number {
    const from = this.descentFrom;
    return from !== null && this.cap > from * (1 + this.opts.stepShare) ? from : this.cap;
  }

  /**
   * AQ-8: one settled tick of a window's reading -- the lowest median so far, and null until the window (`sideWindowMs`
   * from its first tick) is over; then the reading, and the window is closed.
   */
  private sideRead(now: number): number | null {
    const ms = this.recentMedian();
    if (this.sideLow === null) { this.sideLow = ms; this.sideSince = now; }
    else if (ms < this.sideLow) this.sideLow = ms;
    if (now - this.sideSince < this.opts.sideWindowMs) return null;
    const low = this.sideLow;
    this.sideLow = null;
    return low;
  }

  /** AQ-8: the median of the last frames, ms (the smoothed time when none is in the ring): one long frame is not the page's rate. */
  private recentMedian(): number {
    const n = this.recentCount, s = this.sorted;
    if (n === 0) return this.smoothed;
    for (let i = 0; i < n; i++) {                      // an insertion sort of at most eight
      const v = this.recent[i]!;
      let j = i;
      while (j > 0 && s[j - 1]! > v) { s[j] = s[j - 1]!; j--; }
      s[j] = v;
    }
    return n % 2 ? s[n >> 1]! : (s[(n >> 1) - 1]! + s[n >> 1]!) / 2;
  }

  /**
   * `steps` steps of `stepShare` x cap on the cap's grid (cap - k x step), held between `floorShare` x cap and the cap;
   * a ratio off the grid (a cap moved under it) goes to the next line in the step's direction. Down never raises a
   * ratio already at or under the floor; up never lowers one above the cap. A step down within `bounceWindowMs` of a
   * climb doubles the climb's wait (at most `improveMaxMs`) and records the ratio it fell from; a climb is remembered
   * for that and for the reset.
   */
  private step(now: number, target: RatioTarget, steps: number, cause: RatioStepCause): void {
    const ratio = target.pixelRatio(), cap = this.cap, size = cap * this.opts.stepShare, floor = cap * this.opts.floorShare;
    if (steps < 0 && this.verdict === 'not-pixels') {
      // AQ-8: fewer pixels bought nothing -- no step down until the wait is up; then the test opens again.
      if (now - this.verdictAt < this.sideWait) return;
      this.verdict = 'unknown';
      this.msAtFloor = null;
    }
    if (steps < 0 ? !(ratio > floor + GRID_EPSILON) : !(ratio < cap - GRID_EPSILON)) return;
    if (steps > 0) this.descending = false;                                // AQ-8: a climb ends the descent the side test would judge
    else if (ratio >= this.sideTop() - GRID_EPSILON) {                     // AQ-8: leaving the cap (AQ-19: or the ratio the test returned to)
      this.descending = true;
      this.descentFrom = ratio >= cap - GRID_EPSILON ? cap : ratio;
    }
    const n = (cap - ratio) / size;
    const k = steps < 0 ? Math.floor(n + GRID_EPSILON) - steps : Math.ceil(n - GRID_EPSILON) - steps;
    let next = cap - Math.max(0, k) * size;
    if (next < floor + GRID_EPSILON) next = floor;
    if (next > cap - GRID_EPSILON) next = cap;
    if (steps > 0) next = this.raised(ratio, next);                        // LATER 917: from under a raised cap's floor
    if (this.following) { this.following = false; this.unmet = true; }     // LATER 917: any step ends the follow of a raised cap
    if (next >= cap) this.unmet = false;
    this.chose(target, ratio, next, cause, now);
    this.probeFrom = null;                             // RENDER-SCALE-CLIMB: any change ends a trial (a probe sets its own after)
    this.probeLapse = null;
    if (steps > 0) { this.lastClimb = now; this.climbedTo = next; }
    else {
      if (this.lastClimb !== null && now - this.lastClimb <= this.opts.bounceWindowMs) {
        this.climbWait = Math.min(this.opts.improveMaxMs, this.climbWait * 2);
        this.bouncedFrom = ratio;
      }
      this.lastClimb = null;
    }
    this.lastChange = now;
    this.restart();
  }
}

/** What `watchViewport` listens on: the page's window and its visual viewport (absent on the tests' fakes). */
export interface ViewportWindow {
  addEventListener(type: string, fn: EventListener): void;
  removeEventListener(type: string, fn: EventListener): void;
  visualViewport?: { addEventListener(type: string, fn: EventListener): void; removeEventListener(type: string, fn: EventListener): void } | null;
}

/**
 * `fit` on every change of the canvas's size (`main.ts` 1507-1512): the window's `resize`; the visual viewport's, which
 * a phone's browser bar changes without a window resize; and the rotation. Returns the teardown, which takes all off.
 */
export function watchViewport(win: ViewportWindow, fit: () => void): () => void {
  const fn: EventListener = () => { fit(); };
  const visual = win.visualViewport ?? null;
  win.addEventListener('resize', fn);
  win.addEventListener(PICTURE_RESIZE_EVENT, fn);
  visual?.addEventListener('resize', fn);
  win.addEventListener('orientationchange', fn);
  return () => {
    win.removeEventListener('resize', fn);
    win.removeEventListener(PICTURE_RESIZE_EVENT, fn);
    visual?.removeEventListener('resize', fn);
    win.removeEventListener('orientationchange', fn);
  };
}
