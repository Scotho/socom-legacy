// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mountTouch } from '../src/matchTouch';
import { mountMenuTouch } from '../src/menuTouch';
import { resetTouchControlsSetting, setTouchControlsHidden, TOUCH_CONTROLS_KEY, touchControlsHidden } from '../src/touchControlsSetting';

/**
 * Options > Mobile > Touch controls (a browser adaptation; a player's request for Samsung DeX with a controller): at
 * Hidden the touch layer is left as a read pad leaves it -- hidden and inert -- with no pad connected; at Auto it is as
 * it was.
 */
beforeEach(() => { localStorage.clear(); resetTouchControlsSetting(); document.body.className = ''; document.body.innerHTML = ''; });
afterEach(() => { localStorage.clear(); resetTouchControlsSetting(); });

it('is Auto unless saved Hidden, and a save is read at once', () => {
  expect(touchControlsHidden()).toBe(false);
  expect(setTouchControlsHidden(true)).toBe(true);
  expect(localStorage.getItem(TOUCH_CONTROLS_KEY)).toBe('off');
  expect(touchControlsHidden()).toBe(true);
  setTouchControlsHidden(false);
  expect(localStorage.getItem(TOUCH_CONTROLS_KEY)).toBe('auto');
  expect(touchControlsHidden()).toBe(false);
});

it('follows a write from another tab (the storage event)', () => {
  expect(touchControlsHidden()).toBe(false);
  localStorage.setItem(TOUCH_CONTROLS_KEY, 'off');
  window.dispatchEvent(new StorageEvent('storage', { key: TOUCH_CONTROLS_KEY }));
  expect(touchControlsHidden()).toBe(true);
});

it('the match layer: Hidden with no pad hides it as a read pad does; Auto brings it back', () => {
  const root = document.createElement('div');
  document.body.append(root);
  const touch = mountTouch(root, {
    lane: { setStick: () => {}, setLook: () => {}, setLift: () => {}, setStickBoost: () => {} },
    stance: () => {}, fire: () => {}, cancelAction: () => {},
    exchange: { refresh: () => {}, gate: () => ({}) as never, menu: { touchButton: () => {}, tap: () => false } as never },
  } as never);
  touch.padConnected(false);
  expect(root.classList.contains('pad-on')).toBe(false);
  setTouchControlsHidden(true);
  touch.padConnected(false);                             // the frame's call, no pad read
  expect(root.classList.contains('pad-on')).toBe(true);
  expect(touch.touchShown()).toBe(false);
  setTouchControlsHidden(false);
  touch.padConnected(false);
  expect(root.classList.contains('pad-on')).toBe(false);
  touch.dispose();
});

it('the menu layer: Hidden with no pad hides its sticks and buttons', () => {
  const canvas = document.createElement('canvas');
  document.body.append(canvas);
  window.dispatchEvent(new Event('touchstart'));         // not yet mounted: nothing hears it
  const touch = mountMenuTouch(canvas, window);
  window.dispatchEvent(new Event('touchstart'));         // a touch seen: the layer shows
  const layer = document.querySelector<HTMLElement>('#menu-touch #touch') ?? document.querySelector<HTMLElement>('#touch')!;
  touch.padConnected(false);
  expect(layer.hidden).toBe(false);
  setTouchControlsHidden(true);
  touch.padConnected(false);
  expect(layer.hidden).toBe(true);
  setTouchControlsHidden(false);
  touch.padConnected(false);
  expect(layer.hidden).toBe(false);
  touch.dispose();
});
