import { SWITCH_POINTS_MAX, SWITCH_REACH_MAX } from '@s2u/creator-contracts';

/**
 * A switch's Reach, Height reach or Points as typed, wheeled or scrubbed in the Inspector, held to what a layout's file
 * takes BEFORE it is stored (the Forge review of 2026-12-22, row 13; a browser adaptation, the editor's own field -- the
 * limits are the file's, `creator-contracts` `switchFieldsOk`: a Reach above 0 up to `SWITCH_REACH_MAX`, a Height reach
 * of -1 or the same, Points a whole number from 0 to `SWITCH_POINTS_MAX`). The fields kept any number, and one out of
 * range made every autosave refuse while it stood, whatever else was edited: Height reach normally shows -1, so one
 * wheel notch gave 0 or -2, both refused.
 *
 * - `undefined`: not a number -- the option is cleared, the action's own value shows again (as before);
 * - `null`: a Reach of 0 or less, which no switch can have -- the value before it stays;
 * - else the number to store: a Height reach of 0 or less is -1 (no height test); too much is the most a file takes.
 */
export function heldSwitchNumber(field: 'range' | 'elevation' | 'points', v: unknown): number | null | undefined {
  const n = Number(v);
  if (v === '' || v === null || !Number.isFinite(n)) return undefined;
  if (field === 'points') return Math.min(SWITCH_POINTS_MAX, Math.max(0, Math.round(n)));
  if (n <= 0) return field === 'elevation' ? -1 : null;
  return Math.min(SWITCH_REACH_MAX, n);
}
