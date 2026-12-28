import type { ConsoleState } from './state';

/**
 * LATER 335 (Scotho's ask, 2026-10-22: "scroll wheel anywhere on the core launcher ui should go between tabs at a graceful
 * pace (slightly debounced tick i suppose unless there are better conventions) - except for when scrolling scrollable
 * regions that have overflowed content ..., and for areas like settings or any submenus like replays etc."): the wheel
 * on the console launcher's Home moves between its categories, one notch one tab. A browser adaptation with no original
 * (the original has no mouse; OT.R28): it changes nothing the game does, and every figure here is the page's own.
 *
 * Pure, so it is tested without a DOM: `console/input.ts` hands it each wheel event and enters a tab as an L1 / R1 press
 * (the forge seat 02's guidance), so the grammar's shoulders do the rest -- the wrap at the ends, the move cue, the
 * announcement (CX-20, CX.R12) -- with no second tab-switch path. Never a held repeat: a notch is one press.
 *
 * - **The accumulator** (`WheelTabs`): the larger axis's delta in pixels (lines and pages normalised, `wheelPixels`),
 *   down / right positive; at `WHEEL_NOTCH_PX_ADAPTATION` a tab, after which the rest of the gesture -- a fast spin, a
 *   trackpad's inertia -- is swallowed until it ends (no event for `WHEEL_GESTURE_IDLE_MS_ADAPTATION`), and no tab comes
 *   within `WHEEL_COOLDOWN_MS_ADAPTATION` of the last. A wheel with any modifier is never ours (Ctrl is the zoom).
 * - **The exclusions**: a gesture that begins over something that can still scroll that way (`scrollsToward`) or over a
 *   field (`isField`) is the page's for its whole length -- reaching the list's end mid-gesture does not switch a tab;
 *   and only Home's crossbar with nothing open over it takes the wheel (`wheelTabsOpen`): Settings, every pushed screen
 *   (the replays, the rooms, the profile ...), every dialog or layer (the replay viewer, the disc's popover, a field) never.
 *
 * AMENDED by the owner's ask of 2026-12-08 (a browser adaptation, verbatim in part: "scroll should only scroll menu items in
 * the launched game or on the launchers main menu ... when the mouse is over the horizontal row, it should scroll between
 * horizontal items. when the mouse is anywhere else (besides within a popup that has a scrollable region), it should
 * scroll up and down between the menu items in the vertical row"): only the launcher's main menu takes the wheel
 * (`wheelMainMenu`: Home, no dialog or layer, no listen, the Report shut); a nested screen's wheel is the browser's. On
 * the main menu the place under the pointer decides (`wheelPlace`, `wheelZone`): over the crossbar's row a tab (this
 * accumulator, unchanged), anywhere else a step of the vertical list (`../menuWheel` `MenuWheelSteps`, through
 * `./input`), inside a popup that has a scrollable region (`hasScrollRegion`) or a field nothing -- native. A gesture
 * keeps the zone it began in (`WheelRoute`). A plain list on Home that could scroll no longer keeps the wheel
 * (`scrollsToward` is no longer asked there): the owner's one exception is a popup's.
 */

/**
 * One notch's worth: half a Chromium notch (100 px, 3 lines of 33 px), so a mouse's notch in Chromium (100 px) and in
 * Firefox (3 lines, `WHEEL_LINE_PX_ADAPTATION` each: 120 px) is one tab at once, and a trackpad moves a tab per 50 px of
 * travel -- a short deliberate swipe, not a brush.
 */
export const WHEEL_NOTCH_PX_ADAPTATION = 50;
/** A line (`deltaMode` 1, Firefox's notch is 3) in pixels: Chromium's own line step (40 px). */
export const WHEEL_LINE_PX_ADAPTATION = 40;
/** A page (`deltaMode` 2) in pixels: about a launcher's height; any page is past a notch, so it is one tab. */
export const WHEEL_PAGE_PX_ADAPTATION = 800;
/**
 * No tab within this of the last (ms): the brief's 250-350 ms "graceful pace" -- about the shoulders' held repeat once it
 * starts (`./input` `REPEAT_DELAY` 400 ms) and three times its rate (`REPEAT_EVERY` 100 ms), so a wheel never races.
 */
export const WHEEL_COOLDOWN_MS_ADAPTATION = 300;
/**
 * A gesture ends after this long with no wheel event (ms): longer than the gap between a spin's notches (about 15-60 ms)
 * and an inertial scroll's frames (16 ms), shorter than a deliberate second notch.
 */
export const WHEEL_GESTURE_IDLE_MS_ADAPTATION = 150;

/** A wheel delta in pixels: `deltaMode` 0 pixels, 1 lines, 2 pages. */
export function wheelPixels(delta: number, mode: number): number {
  return mode === 1 ? delta * WHEEL_LINE_PX_ADAPTATION : mode === 2 ? delta * WHEEL_PAGE_PX_ADAPTATION : delta;
}

/** What `console/input.ts` does with a wheel event: a tab (an L1 / R1 press), swallow it (ours, nothing to do), or pass. */
export type WheelAnswer = 'next' | 'prev' | 'swallow' | 'pass';

/** One wheel event as the accumulator reads it. */
export interface WheelInput {
  dx: number;
  dy: number;
  /** `WheelEvent.deltaMode`. */
  mode: number;
  /** The event's time (ms). */
  t: number;
  /** Any of Ctrl, Meta, Alt, Shift held. */
  modified: boolean;
  /** Whether what is under the wheel takes it natively that way (`scrollsToward`, `isField`); asked at a gesture's start. */
  native(axis: 'x' | 'y', sign: 1 | -1): boolean;
}

/** The wheel's state across events: one per attached page. */
export class WheelTabs {
  private acc = 0;
  private last: number | null = null;
  /** Who has the gesture: nobody yet, the page (`native`), the tabs (counting), or the tabs with a tab moved (`spent`). */
  private owner: 'native' | 'tabs' | 'spent' | null = null;
  private switchedAt = Number.NEGATIVE_INFINITY;

  step(e: WheelInput): WheelAnswer {
    if (e.modified) return 'pass';
    if (this.last !== null && e.t - this.last > WHEEL_GESTURE_IDLE_MS_ADAPTATION) { this.owner = null; this.acc = 0; }
    this.last = e.t;
    const x = wheelPixels(e.dx, e.mode), y = wheelPixels(e.dy, e.mode);
    const axis = Math.abs(y) >= Math.abs(x) ? 'y' : 'x';
    const d = axis === 'y' ? y : x;
    if (d === 0) return this.owner === null || this.owner === 'native' ? 'pass' : 'swallow';
    if (this.owner === 'native') return 'pass';
    if (this.owner === null) {
      if (e.native(axis, d > 0 ? 1 : -1)) { this.owner = 'native'; return 'pass'; }
      this.owner = 'tabs';
    }
    if (this.owner === 'spent' || e.t - this.switchedAt < WHEEL_COOLDOWN_MS_ADAPTATION) return 'swallow';
    this.acc += d;
    if (Math.abs(this.acc) < WHEEL_NOTCH_PX_ADAPTATION) return 'swallow';
    const out: WheelAnswer = this.acc > 0 ? 'next' : 'prev';
    this.acc = 0;
    this.owner = 'spent';
    this.switchedAt = e.t;
    return out;
  }

  /**
   * The event `step` last read was handled by `t` (the events' own clock). The idle gap that ends a gesture runs from
   * here, not from when the event was made: a wheel event waits for the page's frame before it is delivered, and a spin's
   * further notches are made only once the page has handled the last (Playwright's wheel; a person's spin is coalesced
   * into the frame's one event), so on a page drawing slowly -- a frame every 350 ms -- their making times are a frame
   * apart, past the idle gap and the cooldown, and each moved a tab (the box's B193 e2e, wheelTabs.spec.ts:54 at
   * a8089b5ef: a six-notch spin walked Experiments to Profile). Counted from the handled time, a spin is one gesture on a
   * slow page as on a fast one; a notch made after a real pause is still the next.
   */
  handled(t: number): void {
    if (this.last !== null && t > this.last) this.last = t;
  }

  /** Forgets the gesture (the wheel left the launcher's tabs: a screen pushed, a dialog opened). */
  reset(): void {
    this.acc = 0;
    this.last = null;
    this.owner = null;
  }
}

/** What `scrollsToward` reads of an element (an `HTMLElement`'s shape). */
export interface ScrollBox {
  parentElement: ScrollBox | null;
  scrollTop: number;
  scrollLeft: number;
  scrollHeight: number;
  scrollWidth: number;
  clientHeight: number;
  clientWidth: number;
}

const SCROLLS = new Set(['auto', 'scroll', 'overlay']);

/**
 * Whether the wheel's target or a box above it can still scroll on `axis` toward `sign`: its overflow scrolls on that
 * axis, its content is taller (wider) than it by more than a pixel, and it is not at that end. `style` is the window's
 * `getComputedStyle` (a test's stand-in), asked only of an element (a box with its scroll fields).
 */
export function scrollsToward(
  target: ScrollBox | null, axis: 'x' | 'y', sign: 1 | -1, style: (el: ScrollBox) => { overflowX: string; overflowY: string },
): boolean {
  for (let el = target; el; el = el.parentElement) {
    // A target that is no element -- a wheel dispatched at the document -- has no scroll box and no computed style.
    if (typeof el.scrollHeight !== 'number') continue;
    const s = style(el);
    if (axis === 'y') {
      if (!SCROLLS.has(s.overflowY) || el.scrollHeight <= el.clientHeight + 1) continue;
      if (sign > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0) return true;
    } else {
      if (!SCROLLS.has(s.overflowX) || el.scrollWidth <= el.clientWidth + 1) continue;
      if (sign > 0 ? el.scrollLeft + el.clientWidth < el.scrollWidth - 1 : el.scrollLeft > 0) return true;
    }
  }
  return false;
}

/** The controls that keep their own wheel: a text field, a select, an editable region. */
export const FIELD_SELECTOR = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

/** Whether the wheel's target is (in) a field (`FIELD_SELECTOR`); a target with no `closest` (a text node) is not. */
export function isField(target: unknown): boolean {
  const t = target as { closest?: (sel: string) => unknown } | null;
  return !!t && typeof t.closest === 'function' && t.closest(FIELD_SELECTOR) !== null;
}

/**
 * Whether the launcher's main menu takes the wheel now (the owner's ask of 2026-12-08): the launcher's page (not the
 * console over a game page, whose game menus keep their own wheel, `../menuWheel`), Home, no dialog or layer (`overlay`),
 * no binding listened for, the Report shut. Read from the console's own state (`ConsoleState`, the controller's
 * `capturing`), never the DOM. Was `wheelTabsOpen` (LATER 335), which shut it for the disc source dropdown too: the
 * dropdown is a popup over the main menu now, under the owner's one exception (a popup WITH a scrollable region).
 */
export function wheelMainMenu(
  S: Pick<ConsoleState, 'mode' | 'screen' | 'overlay'>,
  ctl: { capturing(): boolean; A: { report?: { isOpen(): boolean } } },
): boolean {
  return S.mode === 'page' && S.screen === 'home' && S.overlay === null && !ctl.capturing() && !(ctl.A.report?.isOpen() ?? false);
}

/** The crossbar's row as Home draws it (`./render/home` `homeHtml`: `nav.cx-crossbar`, holding `.cx-crossbar__strip`). */
export const CROSSBAR_SELECTOR = '.cx-crossbar';

/**
 * LUI-2 (the real render at f31f580234: a notched wheel never scrolled the long Settings column): a page Home list taller
 * than its room is a scroll box (`./render/home` `fitHomeList` marks it `data-long`); over it the wheel is the browser's
 * own scroll -- `./input` hands it on unprevented, as a field's or a popup's scrollable region's.
 */
export const LONG_LIST_SELECTOR = '.cx-list[data-long]';
/** Whether the wheel's target sits inside a long page list (`LONG_LIST_SELECTOR`). */
export function overLongList(target: unknown): boolean {
  const t = target as { closest?: (sel: string) => unknown } | null;
  return !!t && typeof t.closest === 'function' && t.closest(LONG_LIST_SELECTOR) !== null;
}

/**
 * A popup over the main menu: a dialog (`role="dialog"`, a scrim's), Play's launch check (`.cx-launchcheck`), the Theme
 * drop-up (`.cx-dropup`), the disc source dropdown (`.cx-srcmenu`), the account menu (`#cx-account-actions`).
 */
export const POPUP_SELECTOR = '[role="dialog"], .cx-scrim, .cx-launchcheck, .cx-dropup, .cx-srcmenu, #cx-account-actions';

/** Where a wheel on the main menu goes: the crossbar's row (a tab), the vertical row (Up / Down), or the page (native). */
export type WheelZone = 'row' | 'column' | 'native';

/** What is under the wheel, as `wheelZone` reads it. */
export interface WheelPlace {
  /** In a field (`isField`). */
  field: boolean;
  /** Over the crossbar's row (`CROSSBAR_SELECTOR`). */
  crossbar: boolean;
  /** Inside a popup (`POPUP_SELECTOR`). */
  popup: boolean;
  /** That popup has a scrollable region (`hasScrollRegion`). */
  popupScrolls: boolean;
}

/**
 * The owner's rule of 2026-12-08, pure: a field keeps its wheel; inside a popup that has a scrollable region the wheel is
 * native and steps nothing (over the crossbar too); a popup with none is no exception; over the crossbar the row's items;
 * anywhere else the vertical row's.
 */
export function wheelZone(p: WheelPlace): WheelZone {
  if (p.field) return 'native';
  if (p.popup && p.popupScrolls) return 'native';
  return p.crossbar && !p.popup ? 'row' : 'column';
}

/**
 * The facts `wheelZone` reads off the wheel's target: `closest` asked for a field, the crossbar and a popup; the popup
 * found asked `scrolls` (the page's `hasScrollRegion`) and nothing else. A target with no `closest` (the document, a text
 * node) is anywhere else.
 */
export function wheelPlace(target: unknown, scrolls: (popup: unknown) => boolean): WheelPlace {
  const t = target as { closest?: (sel: string) => unknown } | null;
  if (!t || typeof t.closest !== 'function') return { field: false, crossbar: false, popup: false, popupScrolls: false };
  const popup = t.closest(POPUP_SELECTOR);
  return { field: isField(t), crossbar: t.closest(CROSSBAR_SELECTOR) !== null, popup: popup !== null, popupScrolls: popup !== null && scrolls(popup) };
}

/** What `hasScrollRegion` reads of an element and its children (an `HTMLElement`'s shape). */
export interface ScrollTree {
  scrollHeight: number;
  scrollWidth: number;
  clientHeight: number;
  clientWidth: number;
  children?: ArrayLike<ScrollTree>;
}

/**
 * Whether a popup has a scrollable region: it, or a box inside it, scrolls on an axis (its overflow) and its content
 * overflows it by more than a pixel -- at either end (the owner's words: the popup's region scrolls, the wheel inside it
 * never steps). `style` is the window's `getComputedStyle` (a test's stand-in).
 */
export function hasScrollRegion(el: ScrollTree, style: (el: ScrollTree) => { overflowX: string; overflowY: string }): boolean {
  if (typeof el.scrollHeight === 'number') {
    const s = style(el);
    if (SCROLLS.has(s.overflowY) && el.scrollHeight > el.clientHeight + 1) return true;
    if (SCROLLS.has(s.overflowX) && el.scrollWidth > el.clientWidth + 1) return true;
  }
  const kids = el.children;
  if (kids) for (let i = 0; i < kids.length; i++) if (hasScrollRegion(kids[i]!, style)) return true;
  return false;
}

/**
 * A gesture keeps the zone it began in: a spin begun in a popup's list stays the list's when the pointer leaves it, one
 * begun over the crossbar stays the row's over the list. The gesture ends after `WHEEL_GESTURE_IDLE_MS_ADAPTATION` with no
 * event, counted from when the last was handled (`handled`, as `WheelTabs.handled`).
 */
export class WheelRoute {
  private zone: WheelZone | null = null;
  private last: number | null = null;

  route(zone: WheelZone, t: number): WheelZone {
    if (this.zone === null || this.last === null || t - this.last > WHEEL_GESTURE_IDLE_MS_ADAPTATION) this.zone = zone;
    this.last = t;
    return this.zone;
  }

  handled(t: number): void {
    if (this.last !== null && t > this.last) this.last = t;
  }

  reset(): void {
    this.zone = null;
    this.last = null;
  }
}
