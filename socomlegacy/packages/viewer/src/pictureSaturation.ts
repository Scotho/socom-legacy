import type { Settings } from '@s2u/card';
import { pageSettings } from './pageStore';

/**
 * LATER 1899 PICTURE-SATURATION-SETTING (product track, **a browser adaptation** with no original): the picture's colour
 * strength, a launcher graphics setting on Options > Display, directly after BRIGHTNESS. It is the test room's own Saturation
 * slider (`./experimentalGraphics` `EXPERIMENTAL_GROUPS`' Colour group, `slider('saturation', 'Saturation', 0, 1.6, 0.02)`,
 * :277) and its range, at 1.00 by default -- the game's own picture: the renderer's experiment off, its graph the original's
 * (`./picture` `matchExperimentalOf`) -- not the test room's 1.04 (`EXPERIMENTAL_DEFAULTS`, :84). The front end's match
 * hands it to the renderer under both pictures, Modern and PS2 (`./matchMount`, `./renderer`), and follows a change live.
 * Kept in this browser under `PICTURE_SATURATION_KEY` as its value to two decimal places (`1.20`).
 */
export const PICTURE_SATURATION_ADAPTATION = 'LATER 1899, the owner via the main controller (R151): "include saturation as a graphics setting in the launcher where sensible, using the one from the test room and its ranges with the default where the game exists" -- the test room\'s Saturation, 0..1.6 in 0.02, 1.00 (the game\'s own picture) by default' as const;

export const PICTURE_SATURATION_KEY = 's2u.viewer.saturation';
/** The Options row's id (Display, after BRIGHTNESS and the map's brightness row when it shows). */
export const PICTURE_SATURATION_ROW = 'picture-saturation';
/** The test room's slider's range and step (`./experimentalGraphics` :277). */
export const PICTURE_SATURATION_MIN = 0;
export const PICTURE_SATURATION_MAX = 1.6;
export const PICTURE_SATURATION_STEP = 0.02;
/** The game's own picture: the renderer's experiment off. */
export const PICTURE_SATURATION_DEFAULT = 1;
const STEPS = Math.round((PICTURE_SATURATION_MAX - PICTURE_SATURATION_MIN) / PICTURE_SATURATION_STEP);
/** The row's 81 values, lowest first, each exact to two places. */
export const PICTURE_SATURATION_VALUES: readonly number[] = Array.from({ length: STEPS + 1 }, (_, i) => snap(PICTURE_SATURATION_MIN + i * PICTURE_SATURATION_STEP));

/** A value clamped to the range and snapped to the step, exact to two places. */
function snap(v: number): number {
  const c = Math.min(PICTURE_SATURATION_MAX, Math.max(PICTURE_SATURATION_MIN, v));
  return Number((Math.round((c - PICTURE_SATURATION_MIN) / PICTURE_SATURATION_STEP) * PICTURE_SATURATION_STEP + PICTURE_SATURATION_MIN).toFixed(2));
}

/** A value as the row shows it and the key stores it: `1.00`. */
export const saturationLabel = (v: number): string => snap(v).toFixed(2);

/** A stored value: clamped and snapped; missing, empty or not a finite number, 1.00. */
export function parseSaturation(raw: string | null): number {
  if (raw === null || raw.trim() === '') return PICTURE_SATURATION_DEFAULT;
  const n = Number(raw);
  return Number.isFinite(n) ? snap(n) : PICTURE_SATURATION_DEFAULT;
}

/** This browser's saturation. */
export function readSaturation(settings: Pick<Settings, 'get'> = pageSettings): number {
  let raw: string | null;
  try { raw = settings.get(PICTURE_SATURATION_KEY); } catch { return PICTURE_SATURATION_DEFAULT; }
  return parseSaturation(raw);
}

const heard = new Set<(v: number) => void>();

/**
 * Saves a value (clamped and snapped) and tells the observers; false, and nobody told, when the store refuses it (the
 * review fold, F3: a match never shows a value this browser did not keep).
 */
export function saveSaturation(v: number, settings: Pick<Settings, 'set'> = pageSettings): boolean {
  const s = parseSaturation(String(v));
  try { settings.set(PICTURE_SATURATION_KEY, saturationLabel(s)); } catch { return false; }
  for (const f of [...heard]) f(s);
  return true;
}

/**
 * Called at each save in this tab, and at a `storage` event for the key (another tab, or Import settings' announcement,
 * `./console/settingsTransferPanel` `announceWritten`) with the stored value -- or a storage event with no key (another tab
 * cleared this origin's storage; the review fold, Codex F1) -- with the stored value; the returned function stops it.
 */
export function observeSaturation(f: (v: number) => void, win: Pick<Window, 'addEventListener' | 'removeEventListener'> | undefined = globalThis.window): () => void {
  heard.add(f);
  const onStorage = (e: Event): void => { const k = (e as StorageEvent).key; if (k === PICTURE_SATURATION_KEY || k === null) f(readSaturation()); };
  win?.addEventListener('storage', onStorage);
  return () => { heard.delete(f); win?.removeEventListener('storage', onStorage); };
}
