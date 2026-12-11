import { expect, it } from 'vitest';
import { BOARD_TAP_MS, boardTap } from '../src/xboxPrototype/boardTap';

it('a tap of SELECT shows the board until the next press; a hold shows it until the release', () => {
  const board = boardTap();
  expect(board.step(false, false, 0, false)).toBe(false);
  expect(board.step(true, false, 100, false)).toBe(true);                       // the press shows it
  expect(board.step(false, true, 100 + BOARD_TAP_MS - 1, false)).toBe(true);    // let go in time: it stays
  expect(board.step(false, false, 5000, false)).toBe(true);
  expect(board.step(true, false, 6000, false)).toBe(false);                     // the next press takes it down
  expect(board.step(true, true, 7000, false)).toBe(false);                      // and holding that press does not reopen it
  expect(board.step(false, true, 7100, false)).toBe(false);
  expect(board.step(true, false, 8000, false)).toBe(true);                      // a hold
  expect(board.step(true, true, 8000 + BOARD_TAP_MS, false)).toBe(true);
  expect(board.step(false, true, 8001 + BOARD_TAP_MS, false)).toBe(false);      // closes on its release
});

it('the START menu takes a latched board down', () => {
  const board = boardTap();
  board.step(true, false, 0, false); board.step(false, true, 50, false);
  expect(board.shown()).toBe(true);
  expect(board.step(false, false, 100, true)).toBe(false);
  expect(board.step(false, false, 200, false)).toBe(false);
});
