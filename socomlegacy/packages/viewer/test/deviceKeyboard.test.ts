// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasDeviceKeyboard, onDeviceKeyboardChange, onDeviceKeyboardClosed, plainDeviceText } from '../src/deviceKeyboard';
import { wantsTouchControls } from '../src/touch';

/**
 * DEVICE_KEYBOARD_ADAPTATION (LATER 3236): which devices are offered their own keyboard. No browser answers the question
 * itself, so the page asks whether touch is the PRIMARY input, `(pointer: coarse)`, and never on an Xbox. `known` rows are
 * what the platform documents for its primary pointer; `assumed` rows were read nowhere and measured on no device here.
 */
interface Device { name: string; primary: 'coarse' | 'fine' | 'none'; anyCoarse: boolean; agent?: string; xbox?: boolean; own: boolean; basis: 'known' | 'assumed' }
const DEVICES: Device[] = [
  { name: 'iPhone', primary: 'coarse', anyCoarse: true, own: true, basis: 'known' },
  { name: 'iPad, fingers only', primary: 'coarse', anyCoarse: true, own: true, basis: 'known' },
  // iPadOS keeps touch as the primary input with a case attached; the field then takes the case's keys as any field does.
  { name: 'iPad in a keyboard case', primary: 'coarse', anyCoarse: true, own: true, basis: 'assumed' },
  { name: 'Android phone', primary: 'coarse', anyCoarse: true, own: true, basis: 'known' },
  { name: 'Android tablet', primary: 'coarse', anyCoarse: true, own: true, basis: 'known' },
  { name: 'Windows laptop with a touch screen', primary: 'fine', anyCoarse: true, own: false, basis: 'known' },
  // A Windows tablet with nothing attached is touch first, and Windows raises a keyboard of its own.
  { name: 'Windows tablet, no mouse or touchpad', primary: 'coarse', anyCoarse: true, own: true, basis: 'assumed' },
  { name: 'Desktop with a mouse', primary: 'fine', anyCoarse: false, own: false, basis: 'known' },
  // What Edge on Xbox answers for its pointer was read nowhere: the rule leaves it out whatever it says.
  { name: 'Xbox, Edge, if it says coarse', primary: 'coarse', anyCoarse: true, agent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; Xbox; Xbox Series X) Edge/44', own: false, basis: 'assumed' },
  { name: 'Xbox, the packaged app', primary: 'coarse', anyCoarse: true, xbox: true, own: false, basis: 'assumed' },
];
function be(d: Device): void {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: q === '(pointer: coarse)' ? d.primary === 'coarse' : q === '(any-pointer: coarse)' ? d.anyCoarse : false,
  }));
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(d.agent ?? 'Mozilla/5.0');
  if (d.xbox) vi.stubGlobal('__socomXboxGameHost', true);
}
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('hasDeviceKeyboard', () => {
  for (const d of DEVICES) {
    it(`${d.name}: ${d.own ? 'offered its own keyboard' : 'as before'} (${d.basis})`, () => {
      be(d);
      expect(hasDeviceKeyboard()).toBe(d.own);
      // One rule with the page's touch controls: never the device's keyboard where those say no.
      if (d.own) expect(wantsTouchControls()).toBe(true);
    });
  }
  it('no matchMedia at all: as before', () => {
    vi.stubGlobal('matchMedia', undefined);
    expect(hasDeviceKeyboard()).toBe(false);
  });
});

const pointer = (type: string, pointerType: string): void => { window.dispatchEvent(Object.assign(new Event(type), { pointerType })); };
describe('onDeviceKeyboardChange', () => {
  it('follows the primary input while the page is open, and a mouse coming and going, until detached', () => {
    vi.useFakeTimers();
    const list = new EventTarget();
    let coarse = true;
    vi.stubGlobal('matchMedia', (q: string) => Object.assign(list, { matches: q === '(pointer: coarse)' && coarse }));
    const seen: boolean[] = [];
    const off = onDeviceKeyboardChange(window, () => { seen.push(hasDeviceKeyboard()); });
    pointer('pointermove', 'mouse');
    pointer('pointermove', 'mouse');
    expect(seen, 'a mouse in use: told once').toEqual([false]);
    pointer('pointerup', 'touch');
    expect(seen, 'nothing moves under the finger before its click').toEqual([false]);
    vi.advanceTimersByTime(1);
    pointer('pointerup', 'pen');
    expect(seen).toEqual([false, true]);
    coarse = false;
    list.dispatchEvent(new Event('change'));
    expect(seen).toEqual([false, true, false]);
    off();
    list.dispatchEvent(new Event('change'));
    pointer('pointermove', 'mouse');
    expect(seen).toHaveLength(3);
    vi.useRealTimers();
  });
});

class Viewport extends EventTarget { height = 700; width = 390; size(w: number, h: number): void { this.width = w; this.height = h; this.dispatchEvent(new Event('resize')); } }
describe('onDeviceKeyboardClosed', () => {
  let vv: Viewport, field: HTMLInputElement, closed: ReturnType<typeof vi.fn>, off: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    vv = new Viewport();
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
    document.body.innerHTML = '<div><input><button></button></div><button id="out"></button>';
    field = document.querySelector('input')!;
    field.focus();
    closed = vi.fn();
    off = onDeviceKeyboardClosed(window, field, () => document.querySelector('div'), closed);
  });
  afterEach(() => { off(); delete (window as { visualViewport?: unknown }).visualViewport; vi.useRealTimers(); });

  it('Android\'s Back: the page grows back with the focus still in the field', () => {
    vv.size(390, 360); vv.size(390, 330); vv.size(390, 375);
    expect(closed, 'the keyboard rising, and its word row coming and going').not.toHaveBeenCalled();
    vv.size(390, 700); vv.size(390, 700);
    expect(closed).toHaveBeenCalledTimes(1);
  });
  it('the phone turned with the keyboard up is not a close; the close after it is', () => {
    vv.size(390, 360); vv.size(844, 150); vv.size(390, 360);
    expect(closed).not.toHaveBeenCalled();
    vv.size(390, 700);
    expect(closed).toHaveBeenCalledTimes(1);
  });
  it('iOS\'s Done: the focus gone to nothing; a control beside the field is not that', () => {
    document.querySelector<HTMLElement>('div button')!.focus();
    vi.advanceTimersByTime(1);
    expect(closed).not.toHaveBeenCalled();
    field.focus(); field.blur();
    vi.advanceTimersByTime(1);
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

describe('plainDeviceText', () => {
  it('what a phone puts for a plain key is that key; everything else is left', () => {
    expect(plainDeviceText('\u2018a\u2019 \u201cb\u201d \u2013 \u2014\u2026\u00a0c \u00e9 \u201e')).toBe("'a' \"b\" - -... c \u00e9 \u201e");
  });
});
