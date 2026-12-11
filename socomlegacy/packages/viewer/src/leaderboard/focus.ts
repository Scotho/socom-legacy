/**
 * LATER 1798 stage 2a (product track, OT.R53; a browser adaptation with no original): the leaderboard's focus and input
 * model, pure. Three regions -- the board rail, the list, the player's card -- moved by the launcher's own button
 * grammar (the PlayStation buttons of `console/input.ts` KEYMAP / PADMAP, held equal by `test/leaderboard/focus.test.ts`;
 * copied, not imported, because the stats pages take no console module): the D-pad or arrows move, Cross opens, Circle
 * backs out (on the rail, to the launcher: LATER 2047), Square finds, Triangle changes the period, L1 / R1 change the
 * board, L2 / R2 the page. OPTIONS does nothing here. The page wires keys and the Gamepad API to `step` and draws what it
 * returns; a key typed in a text field is the field's, never the board's (the page's DOM layer skips them). A leaf: no
 * imports.
 */

/** The launcher's buttons (`console/state.ts` `Button`) less OPTIONS. */
export type BoardButton = 'up' | 'down' | 'left' | 'right' | 'cross' | 'circle' | 'square' | 'triangle' | 'l1' | 'r1' | 'l2' | 'r2';

/** The launcher's keyboard map (`console/input.ts` KEYMAP) less OPTIONS (`o`). */
export const BOARD_KEYMAP: Readonly<Record<string, BoardButton>> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Enter: 'cross', ' ': 'cross', Escape: 'circle', Backspace: 'circle',
  w: 'up', s: 'down', a: 'left', d: 'right',
  f: 'square', t: 'triangle', q: 'l1', e: 'r1', z: 'l2', c: 'r2',
};

/** The W3C standard pad mapping, as the launcher reads it (`console/input.ts` PADMAP) less OPTIONS (9). */
export const BOARD_PADMAP: Readonly<Record<number, BoardButton>> = {
  0: 'cross', 1: 'circle', 2: 'square', 3: 'triangle', 4: 'l1', 5: 'r1', 6: 'l2', 7: 'r2', 12: 'up', 13: 'down', 14: 'left', 15: 'right',
};

/** The button a key press means, or null (a key held with Ctrl, Alt or Meta is the browser's). */
export function buttonOfKey(e: { key: string; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean }): BoardButton | null {
  if (e.ctrlKey || e.altKey || e.metaKey) return null;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  return BOARD_KEYMAP[k] ?? null;
}

/** The button a pad's standard-mapping index means, or null. */
export function buttonOfPad(index: number): BoardButton | null {
  return BOARD_PADMAP[index] ?? null;
}

export type Region = 'rail' | 'list' | 'card';
/** Where focus is: the region, the rail's board, the list's row (on the page shown), and whether the card is open. */
export interface FocusState { region: Region; rail: number; row: number; card: boolean }
/** How many boards the rail holds and how many rows the page shows now. */
export interface FocusSize { rails: number; rows: number }

/** What the page must do beside redrawing focus. */
export type FocusEffect =
  | { kind: 'none' }
  | { kind: 'board'; rail: number }
  | { kind: 'page'; delta: -1 | 1 }
  | { kind: 'period' }
  | { kind: 'find' }
  | { kind: 'open'; row: number }
  | { kind: 'close' }
  /** LATER 2047 (R550 (i)): Circle on the rail -- leave the page for the launcher. */
  | { kind: 'leave' };

export const FOCUS_START: Readonly<FocusState> = { region: 'list', rail: 0, row: 0, card: false };

const NONE: FocusEffect = { kind: 'none' };
const clamp = (v: number, n: number): number => (n <= 0 ? 0 : Math.max(0, Math.min(n - 1, v)));
const wrap = (v: number, n: number): number => (n <= 0 ? 0 : ((v % n) + n) % n);

/** One button press: the next focus and the effect, for a rail of `size.rails` boards and a page of `size.rows` rows. */
export function step(s: Readonly<FocusState>, b: BoardButton, size: FocusSize): { state: FocusState; effect: FocusEffect } {
  const row = clamp(s.row, size.rows);
  const list = (o: Partial<FocusState> = {}): FocusState => ({ region: 'list', rail: s.rail, row, card: false, ...o });

  // the presses that mean the same in every region
  if (b === 'l1' || b === 'r1') {
    const rail = wrap(s.rail + (b === 'r1' ? 1 : -1), size.rails);
    return { state: list({ rail, row: 0 }), effect: { kind: 'board', rail } };
  }
  if (b === 'l2' || b === 'r2') return { state: list({ row: 0 }), effect: { kind: 'page', delta: b === 'r2' ? 1 : -1 } };
  if (b === 'triangle') return { state: { ...s, row }, effect: { kind: 'period' } };
  if (b === 'square') return { state: { ...s, row }, effect: { kind: 'find' } };

  if (s.region === 'rail') {
    if (b === 'up' || b === 'down') return { state: { ...s, row, rail: clamp(s.rail + (b === 'down' ? 1 : -1), size.rails) }, effect: NONE };
    if (b === 'cross' || b === 'right') return { state: list({ row: 0 }), effect: { kind: 'board', rail: s.rail } };
    if (b === 'circle') return { state: { ...s, row }, effect: { kind: 'leave' } };   // LATER 2047: back to the launcher
    return { state: { ...s, row }, effect: NONE };
  }

  if (s.region === 'card') {
    if (b === 'up' || b === 'down') {
      const next = clamp(row + (b === 'down' ? 1 : -1), size.rows);
      return { state: { ...s, row: next }, effect: { kind: 'open', row: next } };
    }
    if (b === 'circle') return { state: list(), effect: { kind: 'close' } };
    return { state: { ...s, row }, effect: NONE };
  }

  // the list
  if (b === 'up' || b === 'down') return { state: list({ row: clamp(row + (b === 'down' ? 1 : -1), size.rows) }), effect: NONE };
  if (b === 'circle' || b === 'left') return { state: { ...list(), region: 'rail' }, effect: NONE };
  if (b === 'cross' && size.rows > 0) return { state: { ...list(), region: 'card', card: true }, effect: { kind: 'open', row } };
  return { state: list(), effect: NONE };
}
