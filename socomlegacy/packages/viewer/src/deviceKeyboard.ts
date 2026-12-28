import { XBOX_AGENT_TOKEN_ADAPTATION } from './deviceClass';
import { wantsTouchControls } from './touch';
import { xboxGameHost } from './xboxGameHost';

/**
 * DEVICE_KEYBOARD_ADAPTATION (LATER 3236; a browser adaptation, no original). The owner, 2026-12-22T05:12:34Z: "Anytime that
 * we would be displaying the on-screen keyboard while a mobile device is detected, render another button above ... make that
 * open their native keyboard".
 *
 * No browser says whether a device has a keyboard of its own. What this decides on is **touch being the primary input**:
 * `(pointer: coarse)`, the page's one touch rule (`./touch` `wantsTouchControls`); never an Xbox; and not while a mouse is
 * the pointer in use (`onDeviceKeyboardChange` hears it). Not `any-pointer` or `maxTouchPoints`: a laptop with a touch
 * screen answers those and has no keyboard to raise, and a phone with a stylus answers `any-pointer: fine`. Not
 * `(hover: none)` either: some Android phones say they hover. `test/deviceKeyboard.test.ts` holds the table of devices.
 *
 * A pad in use is each keyboard's own question (the launcher's `data-input`, the menus' pad).
 */
export function hasDeviceKeyboard(): boolean {
  return wantsTouchControls() && !mouse && !xboxGameHost() && !XBOX_AGENT_TOKEN_ADAPTATION.test(globalThis.navigator?.userAgent ?? '');
}

/** The last pointer heard was a mouse (a tablet with one attached). */
let mouse = false;

/**
 * Keeps `hasDeviceKeyboard` true to what is in use, and calls `changed` when it may answer otherwise: the primary input
 * changed while the page is open, a mouse moved, or a finger came back to the screen -- told once that tap's click has
 * landed, so nothing moves under the finger. Answers the detach.
 */
export function onDeviceKeyboardChange(win: Window, changed: () => void): () => void {
  let list: MediaQueryList | undefined;
  try { list = win.matchMedia?.('(pointer: coarse)'); } catch { list = undefined; }
  const seen = (e: Event): void => {
    const now = (e as PointerEvent).pointerType === 'mouse';
    if (now === mouse) return;
    mouse = now;
    if (now) changed(); else win.setTimeout(changed, 0);
  };
  list?.addEventListener?.('change', changed);
  win.addEventListener('pointermove', seen, { capture: true, passive: true });
  win.addEventListener('pointerup', seen, { capture: true, passive: true });
  return () => {
    list?.removeEventListener?.('change', changed);
    win.removeEventListener('pointermove', seen, { capture: true });
    win.removeEventListener('pointerup', seen, { capture: true });
    mouse = false;
  };
}

/**
 * How far the visible page must grow back, in CSS px, to say the device's keyboard closed. A phone's keyboard takes well over
 * this and a browser's own bars well under it; chosen, not measured (a browser adaptation's bound).
 */
export const DEVICE_KEYBOARD_CLOSED_PX_ADAPTATION = 120;

/**
 * Calls `closed` once when the device's keyboard over `field` has gone: the focus left the field for nothing else of `keep`
 * (iOS's own Done), or the visible page grew back (Android's Back leaves the focus). A keyboard that never covered the page
 * (a tablet's keyboard case) is only ever closed by the focus. Answers the detach.
 */
export function onDeviceKeyboardClosed(win: Window, field: HTMLElement, keep: () => Element | null, closed: () => void): () => void {
  const vv = win.visualViewport;
  let low = vv?.height ?? 0, width = vv?.width ?? 0;
  const done = (): void => { off(); closed(); };
  const size = (): void => {
    if (!vv) return;
    if (Math.abs(vv.width - width) > 1) { width = vv.width; low = vv.height; return; }   // turned round
    low = Math.min(low, vv.height);
    if (vv.height - low >= DEVICE_KEYBOARD_CLOSED_PX_ADAPTATION) done();
  };
  let wait: number | undefined;
  const blur = (): void => {
    win.clearTimeout(wait);
    wait = win.setTimeout(() => {
      const at = win.document.activeElement;
      if (at !== field && !(at && keep()?.contains(at))) done();
    }, 0);
  };
  const off = (): void => {
    win.clearTimeout(wait);
    vv?.removeEventListener('resize', size);
    field.removeEventListener('blur', blur);
  };
  vv?.addEventListener('resize', size);
  field.addEventListener('blur', blur);
  return off;
}

/** Attributes for a text field the device's keyboard types into: no corrected words, no capitals of its own. */
export const PLAIN_TEXT_FIELD = 'autocapitalize="none" autocorrect="off" spellcheck="false"';

/** What a phone's keyboard puts for a plain key: curly quotes, long dashes, the ellipsis, a fixed space. */
const PLAIN: Readonly<Record<string, string>> = {
  '\u2018': "'", '\u2019': "'", '\u201c': '"', '\u201d': '"', '\u2013': '-', '\u2014': '-', '\u2026': '...', '\u00a0': ' ',
};
/** A device keyboard's text with those as the keys they stand for. */
export const plainDeviceText = (s: string): string => s.replace(/[\u2018\u2019\u201c\u201d\u2013\u2014\u2026\u00a0]/g, (c) => PLAIN[c]!);

/** The id of the line the device's keyboard types on over the game's menus (`./deviceTextEntry`; here so what asks of it takes no stylesheet). */
export const DEVICE_TEXT_ID = 'device-text';

/** Whether an event is aimed at the line: its keys are the field's own, never the USB queue's or the menus'. */
export function inDeviceText(target: EventTarget | null): boolean {
  const el = target as Element | null;
  return typeof el?.closest === 'function' && el.closest(`#${DEVICE_TEXT_ID}`) !== null;
}
