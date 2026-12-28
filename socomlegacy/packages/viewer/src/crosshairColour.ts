import type { Settings } from '@s2u/card';
import { pageSettings } from './pageStore';

/**
 * CROSSHAIR-COLOUR (product track, **a browser adaptation** with no original; proposed for the owner's ruling, not ruled):
 * the reticle's resting colour, a setting kept in this browser.
 *
 * The original draws the reticle's four arms -- white bitmaps -- in a colour of its own (`./reticle` `GAME_COLOUR`,
 * `FUN_00215c10`): (200, 200, 24) at rest, green on a teammate, red on an identified enemy, grey over a blocked muzzle, a
 * climb or a rocket not yet armed, dark grey (24, 24, 24; LATER 2040) with nothing left to fire. This setting replaces
 * the resting colour alone, by the same tint (`Reticle.setRestTint`): every other colour is the game's signal and is
 * drawn as the game draws it, whichever colour is chosen. `original`, the default, hands the reticle no tint of its own
 * -- the game's picture, unchanged.
 *
 * What it does not touch: the ring and the dot (untinted in the original), the scope's and the binoculars' bitmaps, the
 * throw meter (its own colours, `./reticle` `meterTint`), the target's name and bar, and anything a room or another player
 * is sent -- it is this page's own draw, nothing on the wire. A texture pack's replacement of an arm bitmap is tinted as
 * the original bitmap is (the tint is the material's, the pack swaps the image).
 *
 * The choices are a short list of named colours, red and green among them, and `custom`: the player's own colour, typed
 * as a hex code and kept under its own key (`CROSSHAIR_CUSTOM_KEY`), so leaving Custom for a named colour and coming back
 * keeps it. With red or green at rest the player gives up telling the resting colour from the enemy's red or the
 * teammate's green, which is the player's own choice to make (as its pull request asks, 2026-12-01). The firearm mount
 * (`./matchFirearm`) reads the tint where it makes the reticle and follows a change live, so the front end's match, the
 * test room and the Forge's Play all draw it.
 */
export const CROSSHAIR_COLOUR_ADAPTATION = "the reticle's resting colour as this browser chooses it; every other reticle colour is the game's own" as const;

export const CROSSHAIR_COLOUR_KEY = 's2u.viewer.crosshairColour';
export type CrosshairColour = 'original' | 'white' | 'cyan' | 'blue' | 'purple' | 'pink' | 'orange' | 'red' | 'green' | 'custom';
/** The choices in the launcher row's order (Display > This browser > Crosshair colour): the game's own, the named ones, the player's own. */
export const CROSSHAIR_COLOUR_VALUES: readonly CrosshairColour[] = ['original', 'white', 'cyan', 'blue', 'purple', 'pink', 'orange', 'red', 'green', 'custom'];
export const CROSSHAIR_COLOUR_WORDS: Readonly<Record<CrosshairColour, string>> = {
  original: 'Original', white: 'White', cyan: 'Cyan', blue: 'Blue', purple: 'Purple', pink: 'Pink', orange: 'Orange', red: 'Red', green: 'Green', custom: 'Custom',
};
/** Unset: Original -- the game's own (200, 200, 24), so a player who never opens the row sees no change. A browser adaptation. */
export const CROSSHAIR_COLOUR_DEFAULT_ADAPTATION: CrosshairColour = 'original';
/**
 * Each named colour as the frame's own bytes (a browser adaptation: the page's picks, no original behind any of them).
 * Drawn as chosen, at full strength -- not scaled to the measured brightness of the game's resting colour (`./reticle`
 * `ARM_TINT`, 204 of 255), so White is white.
 */
export const CROSSHAIR_COLOUR_BYTES_ADAPTATION: Readonly<Record<Exclude<CrosshairColour, 'original' | 'custom'>, readonly [number, number, number]>> = {
  white: [255, 255, 255], cyan: [0, 255, 255], blue: [48, 128, 255], purple: [176, 80, 255], pink: [255, 64, 208],
  orange: [255, 136, 0], red: [255, 32, 32], green: [32, 255, 64],
};

/** The player's own colour (`custom`): its key, a hex code `#rrggbb` in lower case, and white while none is typed. */
export const CROSSHAIR_CUSTOM_KEY = 's2u.viewer.crosshairCustom';
export const CROSSHAIR_CUSTOM_DEFAULT_ADAPTATION = '#ffffff';
/** The reticle's tint: 0..1 a channel, the frame's own values. */
export type CrosshairTint = [number, number, number];

const isColour = (v: unknown): v is CrosshairColour => (CROSSHAIR_COLOUR_VALUES as readonly unknown[]).includes(v);

/**
 * A typed hex code as the key keeps it -- `#rrggbb`, lower case -- or null when it is not one. Six digits or the short
 * three (`f0a` is `ff00aa`), with or without the `#` (the launcher's on-screen keyboard has none), any case, spaces about
 * it dropped. Nothing else is a colour here: no names, no `rgb()`, no alpha.
 */
export function parseCrosshairHex(text: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim());
  if (!m) return null;
  const d = m[1]!.toLowerCase();
  return `#${d.length === 3 ? [...d].map((c) => c + c).join('') : d}`;
}

/** A kept hex code as the launcher shows it: `#FF00AA`. */
export const crosshairHexLabel = (hex: string): string => hex.toUpperCase();

/**
 * A choice as the reticle's tint; null for Original: the game's own stands. `custom` is the hex code handed in (the kept
 * one, `readCrosshairCustom`), white when that is not a code.
 */
export function crosshairTint(colour: CrosshairColour, custom: string = CROSSHAIR_CUSTOM_DEFAULT_ADAPTATION): CrosshairTint | null {
  if (colour === 'original') return null;
  if (colour === 'custom') {
    const hex = parseCrosshairHex(custom) ?? CROSSHAIR_CUSTOM_DEFAULT_ADAPTATION;
    return [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255];
  }
  const [r, g, b] = CROSSHAIR_COLOUR_BYTES_ADAPTATION[colour];
  return [r / 255, g / 255, b / 255];
}

/**
 * The game's own resting colour as the frame draws it (`./reticle` `ARM_TINT`, (204, 204, 31); held equal by
 * `crosshairColour.test.ts`): Original's chip in the launcher. Written here, not read from `./reticle`, so the launcher's
 * Settings do not load the reticle's module for one colour.
 */
export const CROSSHAIR_ORIGINAL_SWATCH = '#cccc1f';

/** A choice as the launcher's chip, `#rrggbb`: Original the game's own, a named colour its bytes, Custom the code handed in. */
export function crosshairSwatch(colour: CrosshairColour, custom: string = CROSSHAIR_CUSTOM_DEFAULT_ADAPTATION): string {
  const tint = crosshairTint(colour, custom);
  if (!tint) return CROSSHAIR_ORIGINAL_SWATCH;
  return `#${tint.map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** The choice this browser keeps; unset or unknown, the default. */
export function readCrosshairColour(settings: Pick<Settings, 'get'> = pageSettings): CrosshairColour {
  const v = settings.get(CROSSHAIR_COLOUR_KEY);
  return isColour(v) ? v : CROSSHAIR_COLOUR_DEFAULT_ADAPTATION;
}

/** The player's own colour this browser keeps, `#rrggbb`; unset or not a code, white. */
export function readCrosshairCustom(settings: Pick<Settings, 'get'> = pageSettings): string {
  return parseCrosshairHex(settings.get(CROSSHAIR_CUSTOM_KEY) ?? '') ?? CROSSHAIR_CUSTOM_DEFAULT_ADAPTATION;
}

/** What the reticle is handed now: the kept choice's tint (the kept code's under Custom), null for Original. */
export function readCrosshairTint(settings: Pick<Settings, 'get'> = pageSettings): CrosshairTint | null {
  return crosshairTint(readCrosshairColour(settings), readCrosshairCustom(settings));
}

const heard = new Set<(tint: CrosshairTint | null) => void>();
const tell = (tint: CrosshairTint | null): void => { for (const f of [...heard]) f(tint ? [tint[0], tint[1], tint[2]] : null); };

/** Saves a choice and tells the observers its tint; false, and nobody told, when the store refuses it (as `./pictureSaturation`). */
export function saveCrosshairColour(colour: CrosshairColour, settings: Pick<Settings, 'get' | 'set'> = pageSettings): boolean {
  if (!settings.set(CROSSHAIR_COLOUR_KEY, colour).ok) return false;
  tell(readCrosshairTint(settings));
  return true;
}

/**
 * Saves the player's own colour from a typed hex code and tells the observers the tint now drawn (unchanged while the
 * choice is not Custom); false, nothing kept and nobody told, when it is not a code or the store refuses it.
 */
export function saveCrosshairCustom(text: string, settings: Pick<Settings, 'get' | 'set'> = pageSettings): boolean {
  const hex = parseCrosshairHex(text);
  if (hex === null || !settings.set(CROSSHAIR_CUSTOM_KEY, hex).ok) return false;
  tell(readCrosshairTint(settings));
  return true;
}

/**
 * Called with the tint to draw (null: the game's own) at each save in this tab, and at a `storage` event for either key
 * or for a cleared storage (another tab, Import settings' announcement); the returned function stops it (as
 * `./pictureSaturation` `observeSaturation`).
 */
export function observeCrosshairColour(f: (tint: CrosshairTint | null) => void, win: Pick<Window, 'addEventListener' | 'removeEventListener'> | undefined = globalThis.window): () => void {
  heard.add(f);
  const onStorage = (e: Event): void => {
    const k = (e as StorageEvent).key;
    if (k === CROSSHAIR_COLOUR_KEY || k === CROSSHAIR_CUSTOM_KEY || k === null) f(readCrosshairTint());
  };
  win?.addEventListener('storage', onStorage);
  return () => { heard.delete(f); win?.removeEventListener('storage', onStorage); };
}
