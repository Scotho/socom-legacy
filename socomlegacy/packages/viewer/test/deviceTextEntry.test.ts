// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readSoftKeyboards, setUiVarDisplayMask, type SoftKeyboardFrontEnd, type TextInputRequest } from '@s2u/ui';
import { uiParams } from '../../ui/test/keyboard/fixtures';
import { STEP, pad as noPad, request, rig, type Rig } from '../../ui/test/keyboard/walk';
import { DEVICE_TEXT_ID } from '../src/deviceKeyboard';
import { DeviceTextEntry } from '../src/deviceTextEntry';
import { SoftKeyboardKeys } from '../src/softKeyboardKeys';

/**
 * DEVICE_TEXT_ENTRY_ADAPTATION (LATER 3236): the button over the game's keyboard and the line the device's own types on, on
 * the real keyboard object (`SoftKeyboard`) over the synthetic `UiParams.rdr`. jsdom: the logic only; the look is
 * `e2e/deviceKeyboard.spec.ts`.
 */
const params = readSoftKeyboards(uiParams());
let r: Rig, front: SoftKeyboardFrontEnd, entry: DeviceTextEntry, keys: SoftKeyboardKeys, coarse: boolean, pad: boolean, detach: () => void;
beforeEach(() => {
  vi.useFakeTimers();
  coarse = true; pad = false;
  vi.stubGlobal('CSS', { supports: (k: string, v: string) => k === '-webkit-text-security' && v === 'disc' });
  vi.stubGlobal('matchMedia', (q: string) => Object.assign(new EventTarget(), { matches: q === '(pointer: coarse)' && coarse }));
  r = rig(params);
  front = { keyboard: r.kb, shelved: false, titleText: 'Enter Player Name' } as unknown as SoftKeyboardFrontEnd;
  keys = new SoftKeyboardKeys();
  detach = keys.attach(window, r.kb);
  entry = new DeviceTextEntry(document, window, front, { press: keys.press, padInUse: () => pad, picture: () => ({ left: 0, top: 100, width: 320, height: 224 }) });
});
afterEach(() => { setUiVarDisplayMask(null); entry.dispose(); detach(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const line = (): HTMLFormElement | null => document.querySelector(`#${DEVICE_TEXT_ID}`);
const field = (): HTMLInputElement => line()!.querySelector('input')!;
const button = (): HTMLButtonElement => line()!.querySelector('[data-key="toggle"]')!;
const reveal = (): HTMLButtonElement => line()!.querySelector('[data-key="reveal"]')!;
/** One page frame: the keyboard's own input and tick, then the line's. */
const frame = (n = 1): void => { for (let i = 0; i < n; i++) { r.kb.input(noPad({}), keys.next); r.kb.tick(STEP, true); entry.frame(); } };
const open = (o: Partial<TextInputRequest> = {}): void => { r.kb.open(request(o), o.uiVar ?? 'PLAYERNAMEVAR'); frame(10); };
const own = (o: Partial<TextInputRequest> = {}): void => { open(o); button().click(); };
/** The style sheet's rules that draw an element's text as discs: their selectors, asked of the field as it was made. */
const DISCS = [...readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/deviceTextEntry.css'), 'utf8').replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter((m) => /-webkit-text-security:\s*disc/.test(m[2]!)).map((m) => m[1]!.trim());
/** Whether anything hides the field's text: its own type, or one of those rules where the browser draws them. */
const hidden = (): boolean => field().type === 'password' || (typeof CSS !== 'undefined' && CSS.supports('-webkit-text-security', 'disc') && DISCS.some((s) => field().matches(s)));
const type = (s: string): void => { field().value = s; field().dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true })); };

describe('the button over the game\'s keyboard', () => {
  it('the game\'s keyboard comes up as ever, the button on its top edge; nothing before it, nothing after', () => {
    entry.frame();
    expect(line()).toBeNull();
    open();
    expect([front.shelved, field().hidden, button().textContent]).toEqual([false, true, 'Use device keyboard']);
    // the fixture's keyboard at (15, 200) of the 640 x 448 frame, drawn at half size from y 100
    expect([line()!.style.getPropertyValue('--device-text-x'), line()!.style.getPropertyValue('--device-text-y')]).toEqual(['8px', '200px']);
    keys.press(0x29);
    frame(12);
    expect(line()).toBeNull();
  });

  it('pressed: the field has the focus inside the press, titled, uncorrected, and the game\'s keyboard is put away', () => {
    own();
    expect(document.activeElement).toBe(field());
    expect([front.shelved, field().hidden, button().textContent, line()!.querySelector('label')!.textContent]).toEqual([true, false, 'Game keyboard', 'Enter Player Name']);
    expect(['autocapitalize', 'autocorrect', 'autocomplete', 'spellcheck', 'enterkeyhint'].map((a) => field().getAttribute(a))).toEqual(['none', 'off', 'off', 'false', 'done']);
  });

  it('text typed, swiped, corrected or pasted goes through the keyboard\'s rules and the field shows what it kept', () => {
    own({ maxChars: 5 });
    type('Bob\u2019s\u{1f600} long');
    expect([r.kb.text, field().value]).toEqual(["Bob's", "Bob's"]);
  });

  it('a letter typed while the keyboard is still scaling up is kept, not lost', () => {
    r.kb.open(request(), 'PLAYERNAMEVAR');
    entry.frame();
    button().click();
    type('a');
    expect(r.kb.text).toBe('');
    frame(10);
    expect([r.kb.text, field().value]).toEqual(['a', 'a']);
  });

  it('Done is the game\'s ENTER: the variable is written and the line goes with the keyboard', () => {
    own();
    type('abc');
    line()!.dispatchEvent(new Event('submit', { cancelable: true }));
    frame(12);
    expect(r.vars.find('PLAYERNAMEVAR')?.value).toEqual({ type: 'string', value: 'abc' });
    expect([r.kb.isOpen, line(), front.shelved]).toEqual([false, null, false]);
  });

  it('Done that also closes the phone\'s keyboard still confirms', () => {
    own();
    type('abc');
    line()!.dispatchEvent(new Event('submit', { cancelable: true }));
    field().blur();
    vi.advanceTimersByTime(1);
    frame(12);
    expect([r.vars.find('PLAYERNAMEVAR')?.value, r.kb.isOpen]).toEqual([{ type: 'string', value: 'abc' }, false]);
  });

  it('a second press, or the device\'s keyboard closed, brings the game\'s back with the text kept', () => {
    own();
    type('ab');
    button().click();
    expect([front.shelved, field().hidden, r.kb.text, button().textContent]).toEqual([false, true, 'ab', 'Use device keyboard']);
    button().click();
    expect([front.shelved, field().value]).toEqual([true, 'ab']);
    type('abc');
    field().blur();
    vi.advanceTimersByTime(1);
    expect([front.shelved, field().hidden, r.kb.text]).toEqual([false, true, 'abc']);
  });

  it('the account\'s password: a password field with its own autocomplete, hidden, and Show; a name has neither', () => {
    own({ uiVar: 'PLAYERPASSWORD' });
    expect([field().type, field().getAttribute('autocomplete'), reveal().hidden, reveal().getAttribute('aria-label')]).toEqual(['password', 'current-password', false, 'Show password']);
    reveal().click();
    expect([field().type, reveal().getAttribute('aria-label')]).toEqual(['text', 'Hide password']);
    expect(document.activeElement, 'the device\'s keyboard stays up').toBe(field());
    reveal().click();
    expect(field().type).toBe('password');
    r.kb.input(noPad({}), keys.next);
    keys.press(0x29); frame(12);
    own();
    expect([field().type, hidden(), field().getAttribute('autocomplete'), reveal().hidden]).toEqual(['text', false, 'off', true]);
  });

  it.each(['PlayerGamePassword', 'SpectatorGamePassword', 'Clan_Password'])('%s: hidden, but never a password field a browser would fill or save the account\'s in', (uiVar) => {
    open({ uiVar });
    expect(hidden(), 'from the moment it is made').toBe(true);
    button().click();
    const seen = (): unknown[] => [field().type, field().getAttribute('autocomplete'), hidden()];
    expect(seen()).toEqual(['text', 'off', true]);
    type('abc');
    expect([r.kb.text, hidden()]).toEqual(['abc', true]);
    reveal().click();
    expect(seen(), 'shown').toEqual(['text', 'off', false]);
    reveal().click();
    expect(seen(), 'hidden again').toEqual(['text', 'off', true]);
  });

  it('a browser that cannot draw the discs: a password field, so the text is never in clear', () => {
    vi.stubGlobal('CSS', undefined);
    own({ uiVar: 'PlayerGamePassword' });
    const seen = (): unknown[] => [field().type, field().getAttribute('autocomplete'), hidden()];
    expect(seen()).toEqual(['password', 'one-time-code', true]);
    reveal().click();
    expect(seen(), 'shown').toEqual(['text', 'off', false]);
    reveal().click();
    expect(seen(), 'hidden again').toEqual(['password', 'one-time-code', true]);
  });

  it('Streamer mode hides the variable: no Show, and the field follows the setting while it is open', () => {
    let masked = true;
    setUiVarDisplayMask((name) => masked && name === 'PlayerGamePassword');
    own({ uiVar: 'PlayerGamePassword' });
    expect([hidden(), reveal().hidden]).toEqual([true, true]);
    reveal().click();
    expect(hidden(), 'a press on a control not shown').toBe(true);
    masked = false; frame();
    expect([hidden(), reveal().hidden]).toEqual([true, false]);
    reveal().click();
    expect(hidden()).toBe(false);
    masked = true; frame();
    expect([hidden(), reveal().hidden, reveal().getAttribute('aria-label')], 'turned on while shown').toEqual([true, true, 'Show password']);
    masked = false; frame();
    expect(hidden(), 'turned off: hidden until Show is pressed again').toBe(true);
  });

  it('text put into the field before the device\'s keyboard is switched on (a browser\'s fill) is not taken', () => {
    open({ uiVar: 'PLAYERPASSWORD' });
    type('saved');
    frame();
    expect(r.kb.text).toBe('');
    button().click();
    expect([field().value, r.kb.text]).toEqual(['', '']);
    type('mine');
    expect(r.kb.text).toBe('mine');
  });

  it.each(['PLAYERPASSWORD', 'PlayerGamePassword'])('%s: the field taken off the page lets the typed text go', (uiVar) => {
    own({ uiVar });
    type('abc');
    const was = field();
    line()!.dispatchEvent(new Event('submit', { cancelable: true }));
    frame(12);
    expect([line(), r.vars.find(uiVar)?.value, was.value]).toEqual([null, { type: 'string', value: 'abc' }, '']);
  });

  it('back on the game\'s keyboard by its button, the button has not kept the focus: a physical key types', () => {
    own();
    button().focus();
    button().click();
    expect([front.shelved, line()!.contains(document.activeElement)]).toEqual([false, false]);
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', bubbles: true, cancelable: true }));
    frame();
    expect(r.kb.text).toBe('a');
  });

  it('Show ends with the device\'s keyboard: back on it, the password is hidden again', () => {
    own({ uiVar: 'PlayerGamePassword' });
    reveal().click();
    expect(hidden()).toBe(false);
    button().click();
    button().click();
    expect([front.shelved, hidden(), reveal().getAttribute('aria-label')]).toEqual([true, true, 'Show password']);
  });

  it('a character the game cannot hold is dropped whole: no letters from a flag, no digit from a keycap', () => {
    own();
    const flag = `\u{1f3f4}${[...'gbeng'].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join('')}\u{e007f}`;
    type(`a${flag}b1\ufe0f\u20e3c`);
    expect([r.kb.text, field().value]).toEqual(['abc', 'abc']);
  });

  it('a key in the field is the field\'s: not queued twice, never a menu key; Esc is the game\'s', () => {
    own();
    const menu = vi.fn();
    document.addEventListener('keydown', menu, true);
    const press = (key: string, code: string): KeyboardEvent => {
      const e = new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true });
      field().dispatchEvent(e);
      return e;
    };
    expect(press('w', 'KeyW').defaultPrevented).toBe(false);
    expect(keys.next()).toBeNull();
    press('Escape', 'Escape');
    document.removeEventListener('keydown', menu, true);
    expect(menu).not.toHaveBeenCalled();
    frame(12);
    expect(r.kb.isOpen).toBe(false);
  });

  it('a pad in use, a mouse, or a device without its own: the game\'s keyboard alone, and it follows a change while open', () => {
    pad = true;
    open();
    expect([line(), front.shelved]).toEqual([null, false]);
    pad = false; frame();
    button().click();
    expect(front.shelved).toBe(true);
    pad = true; frame();
    expect([line(), front.shelved], 'a pad picked up: its keyboard back').toEqual([null, false]);
    pad = false; coarse = false; frame();
    expect(line()).toBeNull();
    coarse = true; frame();
    expect(line()).not.toBeNull();
    window.dispatchEvent(Object.assign(new Event('pointermove'), { pointerType: 'mouse' })); frame();
    expect(line()).toBeNull();
  });
});
