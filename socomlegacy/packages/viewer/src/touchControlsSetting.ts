import type { Settings } from '@s2u/card';
import { pageSettings } from './pageStore';

/**
 * Browser adaptation (a player's request, Samsung DeX with a controller: an Android browser reports its touch screen to
 * the page while the picture is on a monitor, so the touch pad stays over the game): Options > Mobile > Touch controls.
 * `Auto` (absent) is the layer as it was -- shown on a touch device, hidden while the game reads a connected pad
 * (`./matchTouch`, FI.R4). `Hidden` hides the sticks and buttons always, as a read pad does; the page's Menu button
 * stays, so the setting can be turned back from a touch screen (hidden only after a press on a connected pad that
 * has the opening button, and back at any pointer on the page -- touch, pen or mouse -- `./modern/overlay`
 * `followPad`). No rule of the game is touched.
 */
export const TOUCH_CONTROLS_KEY = 's2u.viewer.touchControls';
export const TOUCH_CONTROLS_ROW = 'touch-controls';
export const TOUCH_CONTROLS_VALUES = ['Auto', 'Hidden'] as const;

let cached: boolean | null = null;
const read = (settings: Pick<Settings, 'get'>): boolean => {
  try { return settings.get(TOUCH_CONTROLS_KEY) === 'off'; } catch { return false; }
};

/** Whether the touch sticks and buttons are hidden by the setting. Read once, then kept in step with every write and with another tab's. */
export function touchControlsHidden(settings: Pick<Settings, 'get'> = pageSettings): boolean {
  if (settings !== pageSettings) return read(settings);
  if (cached === null) {
    cached = read(settings);
    try {
      globalThis.addEventListener?.('storage', (e) => {
        const key = (e as StorageEvent).key;
        if (key === TOUCH_CONTROLS_KEY || key === null) cached = read(pageSettings);
      });
    } catch { /* no window: the value read stands */ }
  }
  return cached;
}

/** Saves the setting in this browser; the layers read it at their next frame. */
export function setTouchControlsHidden(hidden: boolean, settings: Pick<Settings, 'get' | 'set'> = pageSettings): boolean {
  const result = settings.set(TOUCH_CONTROLS_KEY, hidden ? 'off' : 'auto');
  if (settings === pageSettings) cached = hidden;   // held for this visit even where the browser refuses the write
  return result.ok;
}

/** Tests only: forget the value read. */
export function resetTouchControlsSetting(): void { cached = null; }
