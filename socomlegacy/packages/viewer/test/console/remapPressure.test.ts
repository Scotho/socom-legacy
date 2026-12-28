// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { remapAdapter } from '../../src/console/adapters/remap';
import { PRESSURE_CONNECT_ABOUT, PRESSURE_SILENT_STEPS, REMAP_CROUCH_ROW, REMAP_PRONE_ROW, pressureConnectWords, pressureConnectedToast } from '../../src/console/render/remap';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { REMAP_ROW, remapDeadRow, remapExtras, remapOwnRows, type Adapters } from '../../src/console/state';
import { pressurePad, type PressureLinkStatus } from '../../src/pressurePad';
import { PadBinding } from '../../src/padBinding';
import { PRESSURE_SEPARATE_TOAST, pendingPressureDefault, pressureDetector } from '../../src/pressureDetect';
import { GamePad } from '../../src/setupPad';
import { SETUP_KEY, controllerStanceMode, defaultController, setControllerStanceMode, type ControllerConfig } from '../../src/startupSettings';
import { mountShell } from './shell';

/**
 * PS2P (the owner, 2026-11-01, via seat 5d): the Button mapping with a pressure pad. Phil's "Triangle pressure" toggle row
 * is gone (shown for every pad, it sent a DualSense's every Triangle press prone); "Connect USB pressure controller" is
 * offered only where WebHID is (Chromium) and a 054c:0268 pad is connected. SEPARATE's Crouch and Prone on one pressure
 * button say which press is which (light / firm); the auto default's toast reaches the console. A browser adaptation.
 */
const DS3_ID = 'Sony PLAYSTATION(R)3 Controller (STANDARD GAMEPAD Vendor: 054c Product: 0268)';
const DS4_ID = 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)';
const pad = (id = DS3_ID, n = 17) => ({
  index: 0, id, connected: true, mapping: 'standard', timestamp: 0,
  axes: [0, 0, 0, 0], buttons: Array.from({ length: n }, () => ({ pressed: false, touched: false, value: 0 })),
});
type Pad = ReturnType<typeof pad>;
const profileKey = (p: Pad): string => `${SETUP_KEY}.pad.${JSON.stringify([p.id, p.mapping, p.buttons.length, p.axes.length])}`;
const CONNECT = 'Pressure controller';   // DS3-SXS UI: the one row (Connect is on its screen)

let page: ConsolePage | null = null;
let pads: Pad[] = [];
let t = 10_000;
const realRaf = window.requestAnimationFrame;
const realCaf = window.cancelAnimationFrame;
const withHid = (on: boolean): void => {
  if (on) Object.defineProperty(navigator, 'hid', { value: {}, configurable: true });
  else delete (navigator as unknown as { hid?: unknown }).hid;
};
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  pressureDetector.clear();
  mountShell(document);
  pads = [];
  t = 10_000;
  window.requestAnimationFrame = (() => 1) as typeof window.requestAnimationFrame;
  window.cancelAnimationFrame = (() => undefined) as typeof window.cancelAnimationFrame;
  Object.defineProperty(navigator, 'getGamepads', { value: () => pads, configurable: true });
});
afterEach(() => {
  page?.dispose(); page = null;
  window.requestAnimationFrame = realRaf;
  window.cancelAnimationFrame = realCaf;
  withHid(false);
  localStorage.clear();
  pressureDetector.clear();
  vi.useRealTimers();
});

function openMapping(p: Pad, o: { mode?: 'pop' | 'separate'; profile?: Partial<ControllerConfig>; console?: 'page' | 'overlay' } = {}) {
  pads = [p];
  if (o.profile) localStorage.setItem(profileKey(p), JSON.stringify({ ...defaultController(), ...o.profile }));
  if (o.mode) setControllerStanceMode(o.mode);
  const remap = remapAdapter(() => new PadBinding({ pads: { getGamepads: () => pads }, now: () => t, holdMs: 0 }));
  page = bootConsole(document, window, { ...sampleAdapters(), remap } as Adapters, { keymap: true, ...(o.console ? { mode: o.console } : {}) });
  const ctl = page.ctl;
  ctl.doAct('opt:controller');
  ctl.S.opt.row = ctl.A.options.categories()[ctl.S.opt.cat]!.rows.findIndex((r) => r.id === REMAP_ROW);
  ctl.press('cross');
  ctl.remapFrame(t += 16);
  return { ctl };
}
/** The match's reader saw the pad pressed lightly (`main.ts`'s `GamePad`): the default recorded, not applied. */
function seenInMatch(p: Pad): void {
  const g = new GamePad({ waitForRest: false });
  const src = { getGamepads: () => [p] };
  g.poll(src);
  p.buttons[3] = { pressed: true, touched: true, value: 0.5 };
  g.poll(src);
  p.buttons[3] = { pressed: false, touched: false, value: 0 };
  g.poll(src);
}
const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#stage [data-act="remaprow"]')];
const titles = (): string[] => rows().map((r) => r.querySelector('.cx-item__title, .cx-roller__label')!.textContent!);
const sub = (i: number): string => rows()[i]!.querySelector('.cx-item__sub')?.textContent ?? '';
const glyph = (i: number): Element => rows()[i]!.querySelector('.cx-item__state')!;

describe('PS2P: the Button mapping\'s pressure rows', () => {
  it('no "Triangle pressure" row, in either mode, for any pad', () => {
    withHid(true);
    for (const id of [DS3_ID, DS4_ID]) for (const mode of ['pop', 'separate'] as const) {
      openMapping(pad(id, id === DS4_ID ? 18 : 17), { mode });
      expect(titles()).not.toContain('Triangle pressure');
      page!.dispose(); page = null; mountShell(document);
    }
  });

  it('one Pressure controller row before Finish, with WebHID and a 054c:0268 pad; no Connect row of its own', () => {
    withHid(true);
    openMapping(pad(), { mode: 'pop' });
    expect(titles().slice(-2)).toEqual([CONNECT, 'Finish']);
    expect(titles()).not.toContain('Connect USB pressure controller');
  });

  it('the row stays without WebHID (not Chromium) and for a pad that is not 054c:0268 (its screen says why)', () => {
    openMapping(pad(), { mode: 'pop' });
    expect(titles().slice(-2)).toEqual([CONNECT, 'Finish']);
    page!.dispose(); page = null; mountShell(document);
    withHid(true);
    openMapping(pad(DS4_ID, 18), { mode: 'pop' });
    expect(titles().slice(-2)).toEqual([CONNECT, 'Finish']);
  });

  it('SEPARATE on a pressure pad: Crouch and Prone both show Triangle, light and firm', () => {
    openMapping(pad(), { mode: 'separate', profile: { prone: 3, crouch: 3, nativePressure: true } });
    expect(glyph(REMAP_CROUCH_ROW).querySelector('.cx-btn--triangle')).not.toBeNull();
    expect(glyph(REMAP_PRONE_ROW).querySelector('.cx-btn--triangle')).not.toBeNull();
    expect(sub(REMAP_CROUCH_ROW)).toBe('Light press');
    expect(sub(REMAP_PRONE_ROW)).toBe('Firm press');
  });

  it('the auto default, detected on the mapping screen: SEPARATE set and the toast said', () => {
    const p = pad();
    const { ctl } = openMapping(p);
    expect(controllerStanceMode()).toBe('pop');                 // none stored: COMBINED, read
    ctl.S.toast = '';
    p.buttons[3] = { pressed: true, touched: true, value: 0.5 };
    ctl.remapFrame(t += 16);
    ctl.remapFrame(t += 16);
    expect(controllerStanceMode()).toBe('separate');
    expect(ctl.S.toast).toBe(PRESSURE_SEPARATE_TOAST);
    expect(titles()).toContain('Crouch');
  });
});

/**
 * PAD-DS3 (a browser adaptation, OT.R28): the Connect row says in plain words where the connection stands, gives next steps
 * when nothing arrives, and carries one help line for players. The status is the reader's (`pressurePad.status()`), read
 * on each console frame (`ConsoleController.remapFrame` redraws when it changes).
 */
describe('PAD-DS3: the Connect row\'s states and help line', () => {
  const SUBS: Readonly<Record<PressureLinkStatus, string>> = {
    none: 'Set up step by step: DualShock 3 pressure',   // DS3-SXS UI: not connected, the row's own line
    connecting: 'Connecting... allow the controller in the browser',
    starting: 'Connected: waking the controller...',
    waiting: 'Connected: waiting for the controller...',
    silent: 'Connected, but no input yet',
    reports: 'Connected: press Triangle firmly once',   // LATER 2018: the order not known yet (no device here); never 'lightly'
    pressure: 'Pressure seen: light = crouch, firm = prone',
    unreadable: 'Connected, but its reports cannot be read',
    refused: 'Connected, but its pressure reads are refused',   // DS3-SXS
  };
  const connectIndex = (): number => titles().indexOf(CONNECT);
  const asideText = (): string => document.querySelector('#stage .cx-aside')?.textContent ?? '';
  // DS3-PRESSURE (d): "Pressure seen (light = crouch ...)" is said in both Stance modes, which both read the pressure (LATER 3598);
  // The line at 'pressure' is the same in both modes (remapPressureDs3.test.ts).
  function withStatus(status: PressureLinkStatus, mode: 'pop' | 'separate' = 'pop') {
    withHid(true);
    const spy = vi.spyOn(pressurePad, 'status').mockReturnValue(status);
    const { ctl } = openMapping(pad(), { mode });
    ctl.S.rm.row = remapOwnRows(mode) + (remapExtras(ctl.A.remap!.current()!).indexOf('pressureSetup'));
    // the review's finding 1: remapFrame redraws only when its key changes, and the focused row is not in it -- render
    // the focus change directly, as remapStanceModes.test.ts does
    page!.render();
    return { ctl, spy };
  }
  afterEach(() => vi.restoreAllMocks());

  // LATER 2018: the button order already known (the SXS preset, or a saved order restored): the row asks for no press.
  it('LATER 2018: with the button order known, the reports line asks for no Triangle press', () => {
    vi.spyOn(pressurePad, 'ordered').mockReturnValue(true);
    withStatus('reports');
    expect(sub(connectIndex())).toBe('Connected: reading the controller');
    expect(pressureConnectWords('reports', 'pop', false, 'sxs', true).sub).not.toMatch(/Triangle/);
    expect(pressureConnectWords('reports', 'pop', false, 'native', false).sub).toBe('Connected: press Triangle firmly once');
  });
  it('LATER 2018: the connect toast asks for the firm press only while the order is unknown; no word says lightly', () => {
    expect(pressureConnectedToast(true)).toBe('USB pressure connected.');
    expect(pressureConnectedToast(false)).toBe('USB pressure connected. Press Triangle firmly once to finish.');
    for (const words of [pressureConnectedToast(false), pressureConnectedToast(true), PRESSURE_CONNECT_ABOUT, ...Object.values(SUBS)]) expect(words).not.toMatch(/lightly/);
  });
  for (const status of Object.keys(SUBS) as PressureLinkStatus[]) {
    it(`the sub line says "${SUBS[status]}" when the status is ${status}`, () => {
      withStatus(status, status === 'pressure' ? 'separate' : 'pop');
      expect(sub(connectIndex())).toBe(SUBS[status]);
    });
  }

  it('the row redraws when the status changes under it', () => {
    const { ctl, spy } = withStatus('waiting');
    expect(sub(connectIndex())).toBe(SUBS.waiting);
    spy.mockReturnValue('silent');
    ctl.remapFrame(t += 16);
    expect(sub(connectIndex())).toBe(SUBS.silent);
    spy.mockReturnValue('pressure');
    ctl.remapFrame(t += 16);
    expect(sub(connectIndex())).toBe(SUBS.pressure);   // LATER 3598: COMBINED here, which reads the pressure too
  });

  it('silent: the aside gives the next steps, and claims no cause it does not know', () => {
    withStatus('silent');
    const text = asideText();
    expect(text).toContain('Nothing has arrived from the controller.');
    // DS3-SXS: off Windows (jsdom's user agent) the native path's steps -- no longer "close DsHidMini", which is now
    // Windows' supported way (remapPressureSxs.test.ts holds the Windows words).
    for (const step of ['plug it straight in with a USB cable', 'Steam Input', 'Chrome or Edge', 'Untested on this system']) expect(text).toContain(step);
    expect(text).not.toMatch(/close[^.]*DsHidMini/);
    expect(text).not.toMatch(/start report/i);
    expect(text).not.toMatch(/needs a start/i);
  });

  it('silent: the next steps are exactly the approved words', () => {
    withStatus('silent');
    const words = 'Nothing has arrived from the controller. Try: plug it straight in with a USB cable; '
      + 'close Steam Input or any tool that holds the pad; use Chrome or Edge; then choose Connect again. Untested on this system.';
    expect(asideText()).toContain(words);
    expect(PRESSURE_SILENT_STEPS).toBe(words);
  });

  it('no row or aside promises R1 pressure, in any status (that waits for another seat)', () => {
    for (const status of Object.keys(SUBS) as PressureLinkStatus[]) {
      withStatus(status);
      const subs = rows().map((r) => r.querySelector('.cx-item__sub')?.textContent ?? '').join('|');
      expect(subs).not.toMatch(/R1|grenade|throw/i);
      expect(asideText()).not.toMatch(/R1|grenade|throw/i);
      page!.dispose(); page = null; mountShell(document); vi.restoreAllMocks();
    }
  });

  it('the help line is on the row in every status, and says nothing of R1 pressure', () => {
    for (const status of Object.keys(SUBS) as PressureLinkStatus[]) {
      withStatus(status);
      const text = asideText();
      expect(text).toContain('Pressure needs a DualShock 3 on a USB cable, in Chrome or Edge.');
      expect(text).toContain('On Windows, install DsHidMini and set the controller to SXS mode; other systems need no driver (untested).');
      expect(text).toContain('Bluetooth is untested; Firefox, Safari, DS4 and DualSense give no pressure.');
      expect(text).not.toMatch(/no driver wrapper/);
      expect(text).toContain('The stance button\'s light (crouch) and firm (prone) press uses it, in COMBINED and in SEPARATE.');
      expect(text).not.toMatch(/R1/);
      expect(text).not.toMatch(/start report/i);
      page!.dispose(); page = null; mountShell(document); vi.restoreAllMocks();
    }
  });
});

/**
 * PAD-DS3 (a browser adaptation, OT.R28), the approved mock's sections 2 and 3: the stance rows say light and firm only on a
 * pressure-capable pad with Crouch and Prone on one button (`PadBinding.pressureSplit`, built by PS2P); a pad with no pressure
 * gets one hint on the Stance mode row's aside.
 */
describe('PAD-DS3: the stance hints and the no-pressure hint', () => {
  const NO_PRESSURE = 'No pressure on this controller: COMBINED taps or holds Triangle; SEPARATE gives Crouch and Prone their own buttons.';
  const asideText = (): string => document.querySelector('#stage .cx-aside')?.textContent ?? '';
  // the review's finding 1: the focus change is rendered directly (remapFrame's key does not hold the focused row)
  const focusStance = (ctl: { S: { rm: { row: number } }; remapFrame(t: number): void }): void => { ctl.S.rm.row = 0; page!.render(); };

  it('light on Crouch and firm on Prone only when both share one button on a pressure pad', () => {
    openMapping(pad(), { mode: 'separate', profile: { prone: 3, crouch: 3, nativePressure: true } });
    expect(sub(REMAP_CROUCH_ROW).toLowerCase()).toBe('light press');
    expect(sub(REMAP_PRONE_ROW).toLowerCase()).toBe('firm press');
  });

  it('no hints when Crouch and Prone are on different buttons', () => {
    openMapping(pad(), { mode: 'separate', profile: { prone: 3, crouch: 11, nativePressure: true } });
    expect(sub(REMAP_CROUCH_ROW)).toBe('');
    expect(sub(REMAP_PRONE_ROW)).toBe('');
  });

  it('no hints on a pad with no pressure, even on one shared button', () => {
    openMapping(pad(DS4_ID, 18), { mode: 'separate', profile: { prone: 3, crouch: 3 } });
    expect(sub(REMAP_CROUCH_ROW)).toBe('');
    expect(sub(REMAP_PRONE_ROW)).toBe('');
  });

  it('the Stance mode row\'s aside carries the no-pressure hint on a pad with no pressure', () => {
    const { ctl } = openMapping(pad(DS4_ID, 18), { mode: 'pop' });
    focusStance(ctl);
    expect(asideText()).toContain(NO_PRESSURE);
  });

  it('and not on a pressure-capable pad', () => {
    const { ctl } = openMapping(pad(), { mode: 'pop', profile: { nativePressure: true } });
    focusStance(ctl);
    expect(asideText()).not.toContain('No pressure on this controller');
  });

  it("and not while the Connect row is offered for this pad (a DS3 listed, WebHID on offer, not connected: the review's finding 5)", () => {
    withHid(true);
    const { ctl } = openMapping(pad(), { mode: 'pop' });
    expect(titles()).toContain(CONNECT);   // DS3-SXS UI: the one row, always; the hint follows pressureConnectable
    focusStance(ctl);
    expect(asideText()).not.toContain('No pressure on this controller');
  });

  it('and not on any other row', () => {
    const { ctl } = openMapping(pad(DS4_ID, 18), { mode: 'pop' });
    ctl.S.rm.row = remapDeadRow('pop');
    page!.render();   // the review's finding 1: render the focus change directly
    expect(asideText()).not.toContain('No pressure on this controller');
  });
});

describe('PS2P fold (5d, 2026-11-01): "The mode must never change under the player in a match"', () => {
  it('detected in a match, applied at the front end\'s next console frame: SEPARATE and the toast', () => {
    const p = pad();
    seenInMatch(p);
    expect(controllerStanceMode()).toBe('pop');
    expect(pendingPressureDefault()).not.toBeNull();
    const { ctl } = openMapping(p);
    expect(controllerStanceMode()).toBe('separate');
    expect(ctl.S.toast).toBe(PRESSURE_SEPARATE_TOAST);
    expect(titles()).toContain('Crouch');
  });

  it('the overlay\'s console over a match never applies it: the mode stays, the default stays pending', () => {
    const p = pad();
    seenInMatch(p);
    const { ctl } = openMapping(p, { console: 'overlay' });
    ctl.remapFrame(t += 16);
    expect(controllerStanceMode()).toBe('pop');
    expect(ctl.S.toast).not.toBe(PRESSURE_SEPARATE_TOAST);
    expect(pendingPressureDefault()).not.toBeNull();
  });

  it('a mode stored before the front end\'s frame is kept: no SEPARATE, no toast', () => {
    const p = pad();
    seenInMatch(p);
    setControllerStanceMode('pop');
    const { ctl } = openMapping(p);
    expect(controllerStanceMode()).toBe('pop');
    expect(ctl.S.toast).not.toBe(PRESSURE_SEPARATE_TOAST);
  });
});

describe('PS2P fold (5d, 2026-11-01): Crouch unbound while pressure is active says where its light press is', () => {
  it('SEPARATE, a detected pad, Prone on Triangle, Crouch unbound: Crouch reads "Light press (Triangle)"', () => {
    openMapping(pad(), { mode: 'separate', profile: { prone: 3, crouch: -1, nativePressure: true } });
    expect(glyph(REMAP_CROUCH_ROW).textContent).toBe('Light press (Triangle)');
    expect(rows()[REMAP_CROUCH_ROW]!.getAttribute('aria-label')).toBe('Crouch: Light press (Triangle)');
  });

  it('Prone on another button: the light press is that button\'s', () => {
    openMapping(pad(), { mode: 'separate', profile: { prone: 5, crouch: -1, nativePressure: true } });
    expect(glyph(REMAP_CROUCH_ROW).textContent).toBe('Light press (R1)');
  });

  // LATER 3598: Start, Select and the stick clicks give no pressure (`../../src/controllerInput` `PRESSURE_BUTTONS`), so the
  // game reads no light or firm press there, whatever the pad.
  it.each([[8, 'Select'], [9, 'Start'], [10, 'L3'], [11, 'R3']] as const)('Prone on a button without pressure (%i, %s): no light press is claimed, bound to both or to Prone alone', (button, _name) => {
    openMapping(pad(), { mode: 'separate', profile: { prone: button, crouch: -1, nativePressure: true } });
    expect(glyph(REMAP_CROUCH_ROW).textContent).toBe('Unbound');
    page!.dispose(); page = null; mountShell(document);
    openMapping(pad(), { mode: 'separate', profile: { prone: button, crouch: button, nativePressure: true } });
    expect(rows()[REMAP_CROUCH_ROW]!.textContent).not.toMatch(/Light press/);
    expect(rows()[REMAP_PRONE_ROW]!.textContent).not.toMatch(/Firm press/);
  });

  it('no pressure (a digital pad), or COMBINED, or Crouch bound: the row is as B193\'s', () => {
    openMapping(pad(DS4_ID, 18), { mode: 'separate', profile: { prone: 3, crouch: -1 } });
    expect(glyph(REMAP_CROUCH_ROW).textContent).toBe('Unbound');
    page!.dispose(); page = null; mountShell(document);
    openMapping(pad(), { mode: 'separate', profile: { prone: 3, crouch: 11, nativePressure: true } });
    expect(glyph(REMAP_CROUCH_ROW).textContent).not.toContain('Light press');
  });
});
