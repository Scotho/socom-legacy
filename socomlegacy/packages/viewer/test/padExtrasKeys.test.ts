// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOUND_KEYS_MARKER, ControllerInput, boundKeys, takeBindsNotice } from '../src/controllerInput';
import { noInput, PAD_BUTTON } from '../src/gamepad';
import { FEATURE_BINDS_KEY, parseFeatureBinds, featureBindsRecord, FEATURE_DEFAULT_BINDS, padBindsRecord, padExtrasKeyOf, parsePadBinds, type PadBinds, type Trigger } from '../src/padExtras';
import { MIC_ENABLED_KEY } from '../src/gameMicrophone';
import { installStreamerHotkey, readStreamer, STREAMER_KEYS } from '../src/streamerMode';
import { StartMenuKeys } from '../src/startMenuKeys';
import { SETUP_KEY } from '../src/startupSettings';

/**
 * BIND-COLUMN (product track; a browser adaptation, OT.R169): the bound-key reader and the match's reader. The required
 * test (seat-merge, at next 5a05d1bc8c): **a keyboard alone never drives a match** -- with no controller connected, bound
 * game-action keys feed no lane, while a feature bind such as Streamer mode still toggles. Besides: a migrated record is
 * written back as version 2 and its not-carried extras said once; a key in a text field, the overlay's neutral pad and a
 * menu feed nothing; a feature's pad trigger fires once a press in a match.
 */
const pad = () => ({
  index: 0, id: 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)', connected: true, mapping: 'standard', timestamp: 0,
  axes: [0, 0, 0, 0], buttons: Array.from({ length: 18 }, () => ({ pressed: false, touched: false, value: 0 })),
  stanceCancelled: undefined as boolean | undefined,
});
type Pad = ReturnType<typeof pad>;
const profileKey = (p: Pad): string => `${SETUP_KEY}.pad.${JSON.stringify([p.id, p.mapping, p.buttons.length, p.axes.length])}`;
const R1 = PAD_BUTTON.R1, CROSS = PAD_BUTTON.Cross;
const binds = (second: Partial<Record<number, Trigger>>, keys: Partial<Record<number, Trigger>> = {}): PadBinds => ({
  second: Array.from({ length: 16 }, (_, i) => second[i] ?? null),
  primaryKeys: Array.from({ length: 16 }, (_, i) => (keys[i] as never) ?? null),
  notCarried: [],
});
const key = (type: 'keydown' | 'keyup', code: string, o: KeyboardEventInit = {}, target: EventTarget = document): void => {
  target.dispatchEvent(new KeyboardEvent(type, { code, key: code, bubbles: true, cancelable: true, ...o }));
};

let pads: Pad[] = [];
const source = { getGamepads: () => pads };
const reader = (): ControllerInput => { const c = new ControllerInput(); c.waitForRest = false; return c; };
beforeEach(() => { localStorage.clear(); pads = []; boundKeys.clear(); while (takeBindsNotice()); });
afterEach(() => { localStorage.clear(); boundKeys.clear(); document.body.innerHTML = ''; });

describe('OT.R169, the required test: a keyboard alone never drives a match', () => {
  it('with no controller connected, bound game-action keys feed no lane, while Streamer mode\'s feature bind still toggles', () => {
    const p = pad();
    localStorage.setItem(padExtrasKeyOf(profileKey(p)), padBindsRecord(binds({ [R1]: { kind: 'key', code: 'KeyF' } }, { [CROSS]: { kind: 'key', code: 'Space' } })));
    const c = reader();
    pads = [p];
    c.poll(source);                                         // the profile's binds read (with the pad)
    key('keydown', 'KeyF');
    c.poll(source);
    expect(c.applyExtras(noInput(), false).fire).toBe(true);   // with the controller: the key holds Fire
    pads = [];                                              // the controller gone
    c.poll(source);
    const base = noInput();
    const out = c.applyExtras(base, false);
    expect(out).toBe(base);                                 // no lane fed: the input untouched
    expect(out.fire).toBe(false);
    const toast = vi.fn();
    const off = installStreamerHotkey(window, toast);
    key('keydown', 'KeyS', { ctrlKey: true, shiftKey: true });
    expect(readStreamer().on).toBe(true);                   // the feature bind works with no controller
    expect(toast).toHaveBeenCalledWith('Streamer mode on', expect.any(Number));
    off();
  });
  it('a pad that is no controller read (another layout, not taught) feeds no key either', () => {
    const p = { ...pad(), mapping: '' };
    localStorage.setItem(padExtrasKeyOf(profileKey(p as Pad)), padBindsRecord(binds({ [R1]: { kind: 'key', code: 'KeyF' } })));
    const c = reader();
    pads = [p as Pad];
    c.poll(source);
    key('keydown', 'KeyF');
    c.poll(source);
    const base = noInput();
    expect(c.applyExtras(base, false)).toBe(base);
  });
});

describe('OT.R169: the bound-key reader', () => {
  it('ships its marker; a key in a text field is not held; a menu or the overlay\'s neutral pad feeds nothing', () => {
    expect(BOUND_KEYS_MARKER).toBe('s2u-bound-keys');
    const p = pad();
    localStorage.setItem(padExtrasKeyOf(profileKey(p)), padBindsRecord(binds({ [R1]: { kind: 'key', code: 'KeyF' } })));
    const c = reader();
    pads = [p];
    c.poll(source);
    const field = document.createElement('input');
    document.body.append(field);
    key('keydown', 'KeyF', {}, field);
    c.poll(source);
    expect(c.applyExtras(noInput(), false).fire).toBe(false);   // typed into a field: no key held
    key('keydown', 'KeyF');
    c.poll(source);
    expect(c.applyExtras(noInput(), true).fire).toBe(false);    // a menu open
    p.stanceCancelled = true;                                   // the overlay's untouched pad (`../modern/overlay`)
    c.poll(source);
    expect(c.applyExtras(noInput(), false).fire).toBe(false);
    p.stanceCancelled = undefined;
    c.poll(source);
    expect(c.applyExtras(noInput(), false).fire).toBe(true);
    key('keyup', 'KeyF');
    c.poll(source);
    expect(c.applyExtras(noInput(), false).fire).toBe(false);
  });
  it('a slot\'s key listen takes the key first and stops it there', () => {
    const seen = vi.fn();
    window.addEventListener('keydown', seen);
    boundKeys.capture = (e) => e.code === 'KeyG';
    key('keydown', 'KeyG');
    expect(seen).not.toHaveBeenCalled();
    key('keydown', 'KeyH');
    expect(seen).toHaveBeenCalledTimes(1);
    boundKeys.capture = null;
    window.removeEventListener('keydown', seen);
  });
});

describe('BIND-COLUMN: the reader migrates today\'s extras', () => {
  it('a version 1 record is written back as version 2 at the first read; what was not carried is said once', () => {
    const p = pad();
    const k = padExtrasKeyOf(profileKey(p));
    localStorage.setItem(k, JSON.stringify({ version: 1, doubles: [{ button: 2, action: 'fire' }, { button: 2, action: 'crouch' }], combos: [] }));
    const c = reader();
    pads = [p];
    c.poll(source);
    const now = JSON.parse(localStorage.getItem(k)!) as { version: number; notCarried: unknown[] };
    expect(now.version).toBe(2);
    expect(now.notCarried).toEqual([{ button: 2, action: 'crouch' }]);
    expect(parsePadBinds(localStorage.getItem(k), () => []).binds.second.filter(Boolean)).toHaveLength(1);
    const n = takeBindsNotice();
    expect(n).toMatch(/not carried/i);
    expect(n).toMatch(/Square: Crouch/);
    expect(takeBindsNotice()).toBeNull();
    reader().poll(source);
    expect(takeBindsNotice()).toBeNull();                   // never twice
  });
});

describe('BIND-COLUMN: the page features\' binds', () => {
  it('a key bound to Microphone in game toggles it, not while a text field has the focus; Streamer mode\'s does there', () => {
    localStorage.setItem(FEATURE_BINDS_KEY, featureBindsRecord({ ...FEATURE_DEFAULT_BINDS, mic: [{ kind: 'key', code: 'KeyM' }, null] }));
    const toast = vi.fn();
    const off = installStreamerHotkey(window, toast);
    const field = document.createElement('input');
    document.body.append(field);
    key('keydown', 'KeyM', {}, field);
    expect(localStorage.getItem(MIC_ENABLED_KEY)).toBeNull();
    key('keydown', 'KeyM');
    expect(localStorage.getItem(MIC_ENABLED_KEY)).toBe('off');
    expect(toast).toHaveBeenLastCalledWith('Microphone in game off', expect.any(Number));
    key('keydown', 'KeyS', { ctrlKey: true, shiftKey: true }, field);
    expect(localStorage.getItem(STREAMER_KEYS.on)).toBe('on');
    off();
  });
  it('a feature cleared from its slot no longer fires (Streamer mode\'s chord unbound)', () => {
    localStorage.setItem(FEATURE_BINDS_KEY, featureBindsRecord({ ...FEATURE_DEFAULT_BINDS, streamer: [null, { kind: 'key', code: 'F7' }] }));
    const off = installStreamerHotkey(window, vi.fn());
    key('keydown', 'KeyS', { ctrlKey: true, shiftKey: true });
    expect(readStreamer().on).toBe(false);
    key('keydown', 'F7');
    expect(readStreamer().on).toBe(true);
    off();
  });
  it('a feature\'s pad trigger fires once a press in a match (the match\'s reader), never under a menu', () => {
    localStorage.setItem(FEATURE_BINDS_KEY, featureBindsRecord({ ...FEATURE_DEFAULT_BINDS, mic: [null, { kind: 'button', button: 17 }] }));
    const off = installStreamerHotkey(window, vi.fn());
    const p = pad();
    const c = reader();
    pads = [p];
    c.poll(source); c.applyExtras(noInput(), false);
    const press = (on: boolean, menu = false): void => { p.buttons[17]!.pressed = on; p.buttons[17]!.value = on ? 1 : 0; c.poll(source); c.applyExtras(noInput(), menu); };
    press(true);
    expect(localStorage.getItem(MIC_ENABLED_KEY)).toBe('off');
    press(true);                                            // held: no second toggle
    expect(localStorage.getItem(MIC_ENABLED_KEY)).toBe('off');
    press(false);
    press(true, true);                                      // under a menu: nothing
    expect(localStorage.getItem(MIC_ENABLED_KEY)).toBe('off');
    press(false);
    press(true);
    expect(localStorage.getItem(MIC_ENABLED_KEY)).toBe('on');
    off();
  });
});

/**
 * Fix round 3 (RED 2, `test/xboxExchangeRelease.test.ts`): the reader adds no listener to the window (a disposed match
 * leaves none of its own there), yet a key held when the page loses the focus is dropped -- read through the document's
 * focus (`Document.hasFocus`) where it had the focus at the key's press.
 */
describe('fix round 3: the reader and the window\'s focus', () => {
  it('attaching adds no listener to the window: only the document\'s own listeners (keys, visibility)', () => {
    const win = { addEventListener: vi.fn() };
    const fakeDoc = { addEventListener: vi.fn(), defaultView: win, hasFocus: () => true } as unknown as Document;
    boundKeys.attach(fakeDoc);
    expect(win.addEventListener).not.toHaveBeenCalled();
    expect((fakeDoc.addEventListener as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0])).toEqual(['keydown', 'keyup', 'visibilitychange']);   // round 4: the document's own
  });
  it('a key held, then the document losing the focus: no key down (and none after the focus is back, until pressed again)', () => {
    const p = pad();
    localStorage.setItem(padExtrasKeyOf(profileKey(p)), padBindsRecord(binds({ [R1]: { kind: 'key', code: 'KeyF' } })));
    const c = reader();
    pads = [p];
    c.poll(source);
    let focus = true;
    const spy = vi.spyOn(document, 'hasFocus').mockImplementation(() => focus);
    try {
      key('keydown', 'KeyF');
      c.poll(source);
      expect(c.applyExtras(noInput(), false).fire).toBe(true);
      focus = false;                                        // the window lost the focus: no keyup will come
      c.poll(source);
      expect(c.applyExtras(noInput(), false).fire).toBe(false);
      focus = true;
      c.poll(source);
      expect(c.applyExtras(noInput(), false).fire).toBe(false);
      key('keydown', 'KeyF');
      c.poll(source);
      expect(c.applyExtras(noInput(), false).fire).toBe(true);
    } finally { spy.mockRestore(); }
  });
});

/**
 * Fix round 4 (the delta review of d9dd71cc66, F1, and Codex 3): a key released while the page is hidden or unfocused
 * has no keyup here, and frames stop while a page is hidden. So the reader clears every held key when its document goes
 * hidden (a DOCUMENT listener, never the window's), and drops each held key whose own document had the focus at its
 * press and has none at a read -- per key, so a later press elsewhere or unfocused keeps no earlier key held.
 */
describe('fix round 4: a key released out of sight is never held on', () => {
  const firing = (c: ControllerInput): boolean => { c.poll(source); return c.applyExtras(noInput(), false).fire; };
  function fireOnF(): ControllerInput {
    const p = pad();
    localStorage.setItem(padExtrasKeyOf(profileKey(p)), padBindsRecord(binds({ [R1]: { kind: 'key', code: 'KeyF' }, [CROSS]: { kind: 'key', code: 'KeyB' } })));
    const c = reader();
    pads = [p];
    c.poll(source);
    return c;
  }
  it('(a) held, then the page hidden with no read between, then visible and focused again: the key reads up', () => {
    const c = fireOnF();
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    let state: DocumentVisibilityState = 'visible';
    const vis = vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => state);
    try {
      key('keydown', 'KeyF');
      state = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));    // Ctrl+Tab away; F let go there
      state = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      expect(firing(c)).toBe(false);
    } finally { focus.mockRestore(); vis.mockRestore(); }
  });
  it('(b) A pressed in focus, then B pressed while unfocused, then the focus lost: A is dropped', () => {
    const c = fireOnF();
    let focus = true;
    const spy = vi.spyOn(document, 'hasFocus').mockImplementation(() => focus);
    try {
      key('keydown', 'KeyF');                                // A, focused
      expect(firing(c)).toBe(true);
      focus = false;
      key('keydown', 'KeyB');                                // B, pressed unfocused
      expect(firing(c)).toBe(false);                         // A's document lost the focus since A's press: A dropped
    } finally { spy.mockRestore(); }
  });
  it('(c) attaching adds a visibilitychange listener to the document, none to the window', () => {
    const win = { addEventListener: vi.fn() };
    const fakeDoc = { addEventListener: vi.fn(), defaultView: win, hasFocus: () => true } as unknown as Document;
    boundKeys.attach(fakeDoc);
    expect(win.addEventListener).not.toHaveBeenCalled();
    expect((fakeDoc.addEventListener as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0])).toEqual(['keydown', 'keyup', 'visibilitychange']);
  });
});


it('BXR-2: Escape defaults to Open start menu, survives storage only there and can be rebound', () => {
  const esc = { kind: 'key', code: 'Escape' } as const;
  expect(parseFeatureBinds(null).startMenu).toEqual([esc, null]);
  const slots = { ...FEATURE_DEFAULT_BINDS, scoreboard: [esc, null], startMenu: [{ kind: 'key', code: 'KeyP' }, esc] } as const;
  const binds = parseFeatureBinds(featureBindsRecord(slots));
  expect(binds.startMenu).toEqual(slots.startMenu);
  expect(binds.scoreboard).toEqual([null, null]);
});

it('BXR-2: the match consumes one keyboard START on the next frame and leaves editing, blur and blocked input alone', () => {
  let enabled = true;
  const keys = new StartMenuKeys(() => enabled);
  keys.bind(window);
  try {
    key('keydown', 'Escape');
    key('keyup', 'Escape');
    expect(keys.take()).toBe(true);
    expect(keys.take()).toBe(false);
    key('keydown', 'Escape', { repeat: true });
    key('keydown', 'Escape', { isComposing: true });
    key('keydown', 'Escape', {}, document.body.appendChild(document.createElement('input')));
    expect(keys.take()).toBe(false);
    key('keydown', 'Escape');
    window.dispatchEvent(new Event('blur'));
    expect(keys.take()).toBe(false);
    key('keydown', 'Escape');
    enabled = false;
    expect(keys.take()).toBe(false);
    enabled = true;
    localStorage.setItem(FEATURE_BINDS_KEY, featureBindsRecord({ ...FEATURE_DEFAULT_BINDS, startMenu: [{ kind: 'key', code: 'KeyP' }, null] }));
    key('keydown', 'Escape');
    expect(keys.take()).toBe(false);
    key('keydown', 'KeyP');
    expect(keys.take()).toBe(true);
  } finally { keys.unbind(); }
  key('keydown', 'KeyP');
  expect(keys.take()).toBe(false);
});
