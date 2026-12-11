/**
 * LATER 1798 stage 2a (product track, OT.R53, a browser adaptation): the leaderboard's focus and input model, pure. It
 * speaks the launcher's button grammar (the PlayStation buttons; `console/input.ts` KEYMAP / PADMAP), so a player who
 * knows the launcher knows the board: the D-pad or arrows move, Cross opens, Circle backs out, Square finds, Triangle
 * changes the period, L1 / R1 change the board, L2 / R2 the page. The same for every B variant the owner may pick.
 */
import { describe, expect, it } from 'vitest';
import { KEYMAP, PADMAP } from '../../src/console/input';
import { BOARD_KEYMAP, BOARD_PADMAP, buttonOfKey, buttonOfPad, FOCUS_START, step, type FocusState } from '../../src/leaderboard/focus';

const size = { rails: 10, rows: 25 };
const at = (o: Partial<FocusState>): FocusState => ({ ...FOCUS_START, ...o });

describe('the button maps are the launcher\'s', () => {
  it('every board key means what it means in the launcher; only OPTIONS is left out', () => {
    for (const [k, b] of Object.entries(BOARD_KEYMAP)) expect(KEYMAP[k], k).toBe(b);
    expect(Object.keys(KEYMAP).filter((k) => !(k in BOARD_KEYMAP))).toEqual(['o']);
  });
  it('every pad index means what it means in the launcher; only OPTIONS is left out', () => {
    for (const [i, b] of Object.entries(BOARD_PADMAP)) expect(PADMAP[Number(i)], i).toBe(b);
    expect(Object.keys(PADMAP).filter((i) => !(i in BOARD_PADMAP))).toEqual(['9']);
  });
  it('buttonOfKey reads key, ignores a modified key; buttonOfPad reads an index', () => {
    expect(buttonOfKey({ key: 'ArrowDown' })).toBe('down');
    expect(buttonOfKey({ key: 'Enter' })).toBe('cross');
    expect(buttonOfKey({ key: 'Escape' })).toBe('circle');
    expect(buttonOfKey({ key: 'q' })).toBe('l1');
    expect(buttonOfKey({ key: 'Q' })).toBe('l1');
    expect(buttonOfKey({ key: 'e', ctrlKey: true })).toBeNull();
    expect(buttonOfKey({ key: 'x' })).toBeNull();
    expect(buttonOfPad(0)).toBe('cross');
    expect(buttonOfPad(13)).toBe('down');
    expect(buttonOfPad(9)).toBeNull();
  });
});

describe('step', () => {
  it('starts on the list, first row, the card shut', () => {
    expect(FOCUS_START).toEqual({ region: 'list', rail: 0, row: 0, card: false });
  });

  it('the list: up and down move within the rows, clamped', () => {
    expect(step(at({}), 'down', size).state.row).toBe(1);
    expect(step(at({ row: 24 }), 'down', size).state.row).toBe(24);
    expect(step(at({ row: 0 }), 'up', size).state.row).toBe(0);
  });

  it('the list: Cross opens the card on the row; Circle and left go to the rail', () => {
    expect(step(at({ row: 3 }), 'cross', size)).toEqual({ state: at({ row: 3, card: true, region: 'card' }), effect: { kind: 'open', row: 3 } });
    expect(step(at({}), 'circle', size).state.region).toBe('rail');
    expect(step(at({}), 'left', size).state.region).toBe('rail');
  });

  it('the card follows the row as it moves, and Circle shuts it back to the list', () => {
    const open = at({ row: 3, card: true, region: 'card' });
    expect(step(open, 'down', size)).toEqual({ state: { ...open, row: 4 }, effect: { kind: 'open', row: 4 } });
    expect(step(open, 'circle', size)).toEqual({ state: at({ row: 3 }), effect: { kind: 'close' } });
  });

  it('the rail: up and down move the board choice, Cross or right picks it and goes to the list', () => {
    const rail = at({ region: 'rail', rail: 2 });
    expect(step(rail, 'down', size).state.rail).toBe(3);
    expect(step(at({ region: 'rail', rail: 9 }), 'down', size).state.rail).toBe(9);
    expect(step(rail, 'cross', size)).toEqual({ state: at({ rail: 2, row: 0 }), effect: { kind: 'board', rail: 2 } });
    expect(step(rail, 'right', size).effect).toEqual({ kind: 'board', rail: 2 });
  });

  // LATER 2047 (R550 (i)): Circle on the rail leaves the page for the launcher (the page's last way back); the rail and
  // the row stay as they were, nothing else moves.
  it('the rail: Circle leaves the page for the launcher', () => {
    const rail = at({ region: 'rail', rail: 2, row: 3 });
    expect(step(rail, 'circle', size)).toEqual({ state: rail, effect: { kind: 'leave' } });
    expect(step(at({ row: 3 }), 'circle', size).effect).toEqual({ kind: 'none' });                 // the list: to the rail first
    expect(step(at({ row: 3, card: true, region: 'card' }), 'circle', size).effect).toEqual({ kind: 'close' });
  });

  it('from anywhere: L1 / R1 the board (wrapping), L2 / R2 the page, Triangle the period, Square find', () => {
    expect(step(at({ rail: 0 }), 'l1', size)).toEqual({ state: at({ rail: 9, row: 0 }), effect: { kind: 'board', rail: 9 } });
    expect(step(at({ rail: 9, row: 5 }), 'r1', size)).toEqual({ state: at({ rail: 0, row: 0 }), effect: { kind: 'board', rail: 0 } });
    expect(step(at({ row: 7 }), 'r2', size)).toEqual({ state: at({ row: 0 }), effect: { kind: 'page', delta: 1 } });
    expect(step(at({ region: 'card', card: true, row: 7 }), 'l2', size)).toEqual({ state: at({ row: 0 }), effect: { kind: 'page', delta: -1 } });
    expect(step(at({}), 'triangle', size).effect).toEqual({ kind: 'period' });
    expect(step(at({}), 'square', size).effect).toEqual({ kind: 'find' });
  });

  it('an empty list keeps the row at 0 and Cross opens nothing', () => {
    const none = { rails: 10, rows: 0 };
    expect(step(at({}), 'down', none).state.row).toBe(0);
    expect(step(at({}), 'cross', none)).toEqual({ state: at({}), effect: { kind: 'none' } });
  });

  it('a shorter page pulls the row back inside it', () => {
    expect(step(at({ row: 20 }), 'down', { rails: 10, rows: 5 }).state.row).toBe(4);
  });
});
