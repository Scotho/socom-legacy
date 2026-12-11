import { describe, expect, it } from 'vitest';
import {
  MENU_WHEEL_IDLE_RESET_MS_ADAPTATION, MENU_WHEEL_NOTCHES_PER_STEP_ADAPTATION, MENU_WHEEL_NOTCH_PX_ADAPTATION,
  MENU_WHEEL_STEP_MIN_MS_ADAPTATION, MenuWheelSteps, menuWheelOurs, type MenuWheelEvent,
} from '../src/menuWheel';

/**
 * The wheel as the menus' stick (a browser adaptation, the owner's order: "allow scroll wheel to move selections through
 * the in game menus as an analog stick would, gated so you don't fly but go every few scroll wheel ticks"; "3 notches
 * for scroll"). Pure: no DOM, the clock passed in.
 */
const wheel = (deltaY: number, init: Partial<MenuWheelEvent> = {}): MenuWheelEvent =>
  ({ deltaX: 0, deltaY, deltaMode: 0, ctrlKey: false, metaKey: false, altKey: false, ...init });
/** A Chromium mouse notch: 100 px, `deltaMode` 0. */
const NOTCH = 100;

describe('MenuWheelSteps: every few notches one step, never a fling', () => {
  it('the dials are the owner\'s: 3 notches of 100 px a step, 500 ms idle, 100 ms between steps', () => {
    expect(MENU_WHEEL_NOTCH_PX_ADAPTATION).toBe(100);
    expect(MENU_WHEEL_NOTCHES_PER_STEP_ADAPTATION).toBe(3);
    expect(MENU_WHEEL_IDLE_RESET_MS_ADAPTATION).toBe(500);
    expect(MENU_WHEEL_STEP_MIN_MS_ADAPTATION).toBe(100);
  });

  it('three notches down are one DOWN (+1); two are none', () => {
    const w = new MenuWheelSteps();
    expect(w.take(wheel(NOTCH), 0)).toBe(0);
    expect(w.take(wheel(NOTCH), 50)).toBe(0);
    expect(w.take(wheel(NOTCH), 100)).toBe(1);
    const two = new MenuWheelSteps();
    expect([two.take(wheel(NOTCH), 0), two.take(wheel(NOTCH), 50)]).toEqual([0, 0]);
  });

  it('three notches up are one UP (-1)', () => {
    const w = new MenuWheelSteps();
    expect([w.take(wheel(-NOTCH), 0), w.take(wheel(-NOTCH), 50), w.take(wheel(-NOTCH), 100)]).toEqual([0, 0, -1]);
  });

  it('a 2000 px fling is ONE step: at most one an event, and its inertia inside the minimum interval is dropped', () => {
    const w = new MenuWheelSteps();
    expect(w.take(wheel(2000), 0)).toBe(1);
    const inertia: number[] = [];
    for (let t = 16; t < MENU_WHEEL_STEP_MIN_MS_ADAPTATION; t += 16) inertia.push(w.take(wheel(2000), t));
    expect(inertia.every((s) => s === 0)).toBe(true);
    // Past the interval the accumulator starts from zero: three more notches for the next step.
    expect(w.take(wheel(NOTCH), 200)).toBe(0);
    expect(w.take(wheel(NOTCH), 250)).toBe(0);
    expect(w.take(wheel(NOTCH), 300)).toBe(1);
  });

  it('Firefox\'s line deltas (deltaMode 1, 3 lines a notch) go through wheelPixels: three notches a step, two none', () => {
    const w = new MenuWheelSteps();
    const line = (n: number) => wheel(n, { deltaMode: 1 });
    expect([w.take(line(3), 0), w.take(line(3), 50)]).toEqual([0, 0]);
    expect(w.take(line(3), 100)).toBe(1);
  });

  it('a page delta (deltaMode 2) is at most one step', () => {
    const w = new MenuWheelSteps();
    expect(w.take(wheel(1, { deltaMode: 2 }), 0)).toBe(1);
    expect(w.take(wheel(1, { deltaMode: 2 }), 20)).toBe(0);
  });

  it('a trackpad\'s small pixel deltas accumulate the same way', () => {
    const w = new MenuWheelSteps();
    const steps: number[] = [];
    for (let i = 0; i < 30; i++) steps.push(w.take(wheel(10), i * 16));   // 300 px over 30 frames
    expect(steps.filter((s) => s !== 0)).toEqual([1]);
    expect(steps[29]).toBe(1);
  });

  it('a reversal resets the accumulator', () => {
    const w = new MenuWheelSteps();
    expect([w.take(wheel(NOTCH), 0), w.take(wheel(NOTCH), 50), w.take(wheel(-NOTCH), 100), w.take(wheel(NOTCH), 150)]).toEqual([0, 0, 0, 0]);
    expect(w.take(wheel(NOTCH), 200)).toBe(0);
    expect(w.take(wheel(NOTCH), 250)).toBe(1);
  });

  it('an idle gap over the reset drops the accumulator', () => {
    const w = new MenuWheelSteps();
    expect([w.take(wheel(NOTCH), 0), w.take(wheel(NOTCH), 50)]).toEqual([0, 0]);
    const later = 50 + MENU_WHEEL_IDLE_RESET_MS_ADAPTATION + 1;
    expect(w.take(wheel(NOTCH), later)).toBe(0);
    expect(w.take(wheel(NOTCH), later + 50)).toBe(0);
    expect(w.take(wheel(NOTCH), later + 100)).toBe(1);
  });

  it('Ctrl, Meta or Alt + wheel is not ours (0, and not to be prevented: the browser\'s zoom survives)', () => {
    for (const mod of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      const w = new MenuWheelSteps();
      expect(menuWheelOurs(wheel(NOTCH, mod))).toBe(false);
      expect([w.take(wheel(NOTCH, mod), 0), w.take(wheel(NOTCH, mod), 50), w.take(wheel(NOTCH, mod), 100)]).toEqual([0, 0, 0]);
    }
    expect(menuWheelOurs(wheel(NOTCH))).toBe(true);
  });

  it('a horizontal-dominant wheel is not ours and returns 0', () => {
    const w = new MenuWheelSteps();
    const side = wheel(10, { deltaX: 400 });
    expect(menuWheelOurs(side)).toBe(false);
    expect([w.take(side, 0), w.take(side, 50), w.take(side, 100)]).toEqual([0, 0, 0]);
    expect(menuWheelOurs(wheel(0))).toBe(false);
  });
});
