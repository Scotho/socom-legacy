import { wheelPixels } from './console/wheelTabs';

/**
 * The mouse wheel as the menus' stick: a browser adaptation with no original (the PS2 had no mouse; OT.R28), the owner's
 * order (2026-12-05): "allow scroll wheel to move selections through the in game menus as an analog stick would, gated
 * so you don't fly but go every few scroll wheel ticks"; and "3 notches for scroll". It changes nothing the menus do
 * with a button: a step is one DOWN or UP press through the page's one-read latch (`./menuInput` `attachMenuPointer`),
 * so it lands exactly where a stick flick or a d-pad press lands, list ends included. Every figure here is the page's
 * own and the owner's dial.
 *
 * Pure, so it is tested without a DOM (`test/menuWheel.test.ts`): `take` reads one wheel event at a time.
 * - Lines and pages are normalised to pixels by the launcher's `wheelPixels` (`./console/wheelTabs`); a trackpad's pixel
 *   deltas accumulate the same way.
 * - At `MENU_WHEEL_NOTCH_PX_ADAPTATION * MENU_WHEEL_NOTCHES_PER_STEP_ADAPTATION` a step, at most one an event; the
 *   accumulator is then zeroed and every delta inside `MENU_WHEEL_STEP_MIN_MS_ADAPTATION` of the step dropped (a fling's
 *   inertia cannot fly the focus).
 * - A change of direction starts again from zero; so does a gap over `MENU_WHEEL_IDLE_RESET_MS_ADAPTATION`.
 * - A horizontal-dominant wheel, or one with Ctrl, Meta or Alt held, is not ours (`menuWheelOurs`): 0, and its caller
 *   leaves its default alone (the browser's zoom survives).
 */

/**
 * One mouse notch in pixels (a browser adaptation, the owner's dial): Chromium's notch is 100 px, Firefox's 3 lines of
 * `wheelPixels`' 40 px (120 px).
 */
export const MENU_WHEEL_NOTCH_PX_ADAPTATION = 100;
/**
 * Notches a step (a browser adaptation, the owner's dial; his words: "3 notches for scroll"): every few ticks a step,
 * not one a tick.
 */
export const MENU_WHEEL_NOTCHES_PER_STEP_ADAPTATION = 3;
/**
 * A gap with no wheel event longer than this (ms) drops what was gathered (a browser adaptation, the owner's dial): a
 * lone notch now and another later never add up to a step.
 */
export const MENU_WHEEL_IDLE_RESET_MS_ADAPTATION = 500;
/**
 * After a step, every delta for this long (ms) is dropped (a browser adaptation, the owner's dial): a spin's or a
 * trackpad's inertia cannot fly the focus; it is also several of the menus' reads, so the latched press is let go
 * between two steps.
 */
export const MENU_WHEEL_STEP_MIN_MS_ADAPTATION = 100;

/** What `take` reads of a `WheelEvent`. */
export type MenuWheelEvent = Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'ctrlKey' | 'metaKey' | 'altKey'>;

/** Whether a wheel event is the menus' (vertical-dominant, moving, no Ctrl / Meta / Alt): only then is it prevented. */
export function menuWheelOurs(e: MenuWheelEvent): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  const x = wheelPixels(e.deltaX, e.deltaMode), y = wheelPixels(e.deltaY, e.deltaMode);
  return y !== 0 && Math.abs(y) >= Math.abs(x);
}

/** The wheel's state across events: one per attached canvas. */
export class MenuWheelSteps {
  private acc = 0;
  private last: number | null = null;
  private steppedAt = Number.NEGATIVE_INFINITY;

  /** One wheel event at `now` (ms): +1 a step DOWN (`deltaY` > 0), -1 a step UP, 0 none. */
  take(e: MenuWheelEvent, now: number): -1 | 0 | 1 {
    if (!menuWheelOurs(e)) return 0;
    const y = wheelPixels(e.deltaY, e.deltaMode);
    if (this.last !== null && now - this.last > MENU_WHEEL_IDLE_RESET_MS_ADAPTATION) this.acc = 0;
    this.last = now;
    if (now - this.steppedAt < MENU_WHEEL_STEP_MIN_MS_ADAPTATION) { this.acc = 0; return 0; }
    if (this.acc !== 0 && Math.sign(this.acc) !== Math.sign(y)) this.acc = 0;
    this.acc += y;
    if (Math.abs(this.acc) < MENU_WHEEL_NOTCH_PX_ADAPTATION * MENU_WHEEL_NOTCHES_PER_STEP_ADAPTATION) return 0;
    this.acc = 0;
    this.steppedAt = now;
    return y > 0 ? 1 : -1;
  }

  /** Nothing gathered (a menu closed or reopened). */
  reset(): void { this.acc = 0; this.last = null; this.steppedAt = Number.NEGATIVE_INFINITY; }
}
