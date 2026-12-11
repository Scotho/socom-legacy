// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { remapAdapter } from '../../src/console/adapters/remap';
import { PRESSURE_CONNECT_POINTER_WORDS } from '../../src/console/grammar';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { REMAP_ROW, remapExtras, remapOwnRows, type Adapters } from '../../src/console/state';
import { PRESSURE_SETUP_TITLE } from '../../src/console/render/pressureSetup';
import { PRESSURE_ROW_IDLE_SUB, PRESSURE_SILENT_STEPS, PRESSURE_STATUS_SUB } from '../../src/console/render/remap';
import { encodeLauncherPath, launcherBackLabel, launcherParentKey, launcherPathSamples } from '../../src/console/routes';
import { pressurePad, type PressureLinkStatus } from '../../src/pressurePad';
import { PadBinding } from '../../src/padBinding';
import { pressureDetector } from '../../src/pressureDetect';
import { setControllerStanceMode } from '../../src/startupSettings';
import type { PadLike } from '../../src/gamepad';
import { mountShell } from './shell';

/**
 * DS3-SXS (product track; a browser adaptation, OT.R28 -- nothing of the game): the "Pressure controller setup" screen
 * wired into the console. Reached from an always-present Button mapping row (with no pad, an XInput pad, Firefox) and
 * from the Connect row's aside when it reads silent, unreadable or refused; Back returns to Button mapping; Connect is
 * `pressurePad.connect()`; the meters redraw on the console's frame while the screen is open.
 */
const DS3 = 'Sony PLAYSTATION(R)3 Controller (STANDARD GAMEPAD Vendor: 054c Product: 0268)';
const XINPUT = 'Controller (XBOX 360 For Windows) (STANDARD GAMEPAD Vendor: 045e Product: 02ff)';
const SETUP = 'Pressure controller';   // DS3-SXS UI: the one row (was "Pressure controller setup" beside Connect)
const pad = (id: string, n = 17) => ({
  index: 0, id, connected: true, mapping: 'standard', timestamp: 0,
  axes: [0, 0, 0, 0], buttons: Array.from({ length: n }, () => ({ pressed: false, touched: false, value: 0 })),
});
type Pad = ReturnType<typeof pad>;

let page: ConsolePage | null = null;
let pads: Pad[] = [];
let t = 10_000;
const realRaf = window.requestAnimationFrame;
const realCaf = window.cancelAnimationFrame;
const requestDevice = vi.fn(async () => [] as unknown[]);
const withHid = (on: boolean): void => {
  if (on) Object.defineProperty(navigator, 'hid', { value: { requestDevice, addEventListener() {}, removeEventListener() {} }, configurable: true });
  else delete (navigator as unknown as { hid?: unknown }).hid;
};
beforeEach(() => {
  localStorage.clear();
  pressureDetector.clear();
  requestDevice.mockClear();
  mountShell(document);
  pads = [];
  t = 10_000;
  window.requestAnimationFrame = (() => 1) as typeof window.requestAnimationFrame;
  window.cancelAnimationFrame = (() => undefined) as typeof window.cancelAnimationFrame;
  Object.defineProperty(navigator, 'getGamepads', { value: () => pads, configurable: true });
});
afterEach(async () => {
  page?.dispose(); page = null;
  window.requestAnimationFrame = realRaf;
  window.cancelAnimationFrame = realCaf;
  withHid(false);
  vi.restoreAllMocks();
  await pressurePad.disconnect();
  localStorage.clear();
  pressureDetector.clear();
});

function openMapping(list: Pad[]) {
  pads = list;
  setControllerStanceMode('pop');
  const remap = remapAdapter(() => new PadBinding({ pads: { getGamepads: () => pads }, now: () => t, holdMs: 0 }));
  page = bootConsole(document, window, { ...sampleAdapters(), remap } as Adapters, { keymap: true });
  const ctl = page.ctl;
  ctl.doAct('opt:controller');
  ctl.S.opt.row = ctl.A.options.categories()[ctl.S.opt.cat]!.rows.findIndex((r) => r.id === REMAP_ROW);
  ctl.press('cross');
  ctl.remapFrame(t += 16);
  return ctl;
}
type Ctl = ReturnType<typeof openMapping>;
const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#stage [data-act="remaprow"]')];
const titles = (): string[] => rows().map((r) => r.querySelector('.cx-item__title, .cx-roller__label')!.textContent!);
const setupRow = (ctl: Ctl): number => remapOwnRows('pop') + remapExtras(ctl.A.remap!.current()!).indexOf('pressureSetup');
const asideText = (): string => document.querySelector('#stage .cx-aside')?.textContent ?? '';
const meter = (name: string): string | null => document.querySelector(`#stage [role="meter"][aria-label="${name}"]`)?.getAttribute('aria-valuenow') ?? null;
function openSetup(ctl: Ctl): void {
  ctl.S.rm.row = setupRow(ctl);
  page!.render();
  ctl.press('cross');
}

describe('the Button mapping row: always present', () => {
  it('with no pad', () => {
    const ctl = openMapping([]);
    expect(titles()).toContain(SETUP);
    expect(remapExtras(ctl.A.remap!.current()!)).toContain('pressureSetup');
  });
  it('with an XInput pad (the Connect row hidden), with and without WebHID', () => {
    withHid(true);
    openMapping([pad(XINPUT)]);
    expect(titles()).toContain(SETUP);
    expect(titles()).not.toContain('Connect USB pressure controller');
    page!.dispose(); page = null; mountShell(document); withHid(false);
    openMapping([pad(XINPUT)]);
    expect(titles()).toContain(SETUP);
  });
  it('just before Finish, which stays the last row', () => {
    openMapping([pad(DS3)]);
    expect(titles().slice(-2)).toEqual([SETUP, 'Finish']);
  });
});

describe('opening and leaving the screen', () => {
  it('Cross on the row opens it', () => {
    const ctl = openMapping([]);
    openSetup(ctl);
    expect(ctl.S.screen).toBe('pressureSetup');
    expect(document.querySelector('#stage h1')?.textContent).toBe(PRESSURE_SETUP_TITLE);
    expect(document.querySelectorAll('#stage .cx-pss__rail [data-act="pssrow"]')).toHaveLength(8);
    expect(document.querySelector('#stage .cx-pss__detail')).not.toBeNull();
  });
  it('a click on the row opens it', () => {
    const ctl = openMapping([]);
    rows().find((r) => r.querySelector('.cx-item__title')?.textContent === SETUP)!.click();
    expect(ctl.S.screen).toBe('pressureSetup');
  });
  it('Circle returns to Button mapping, on the setup row, the binding machine still open', () => {
    const ctl = openMapping([pad(DS3)]);
    openSetup(ctl);
    ctl.press('circle');
    expect(ctl.S.screen).toBe('remap');
    expect(ctl.A.remap!.current()).not.toBeNull();
    expect(titles()[ctl.S.rm.row]).toBe(SETUP);
  });
  it('the header\'s Back does the same', () => {
    const ctl = openMapping([]);
    openSetup(ctl);
    document.querySelector<HTMLElement>('#stage [data-fk="back"]')!.click();
    expect(ctl.S.screen).toBe('remap');
  });
  it('its route, its parent and its Back label', () => {
    const ctl = openMapping([]);
    openSetup(ctl);
    expect(encodeLauncherPath(ctl.S, ctl.A)).toBe('settings/controller/mapping/pressure');
    expect(launcherParentKey(ctl.S, ctl.A)).toBe('remap');
    expect(launcherBackLabel(ctl.S)).toBe('Button mapping');
    expect(launcherPathSamples()).toContain('settings/controller/mapping/pressure');
  });
});

describe('pad, keyboard and mouse on the screen', () => {
  it('the d-pad walks the steps and stops at the ends', () => {
    const ctl = openMapping([]);
    openSetup(ctl);
    expect(ctl.S.ps.row).toBe(0);
    for (let i = 0; i < 12; i++) ctl.press('down');
    expect(ctl.S.ps.row).toBe(7);
    ctl.press('up');
    expect(document.querySelector('#stage [data-act="pssrow"].is-focused')?.getAttribute('data-i')).toBe('6');
  });
  it('Connect: a key\'s Cross on the Connect step calls pressurePad.connect()', async () => {
    withHid(true);
    const connect = vi.spyOn(pressurePad, 'connect').mockResolvedValue(false);
    const ctl = openMapping([pad(DS3)]);
    openSetup(ctl);
    ctl.S.ps.row = 4;
    ctl.keyGesture = true;
    try { ctl.press('cross'); } finally { ctl.keyGesture = false; }
    await Promise.resolve();
    expect(connect).toHaveBeenCalledTimes(1);
  });
  it('Connect: a click on the Connect button calls it', async () => {
    withHid(true);
    const connect = vi.spyOn(pressurePad, 'connect').mockResolvedValue(false);
    openMapping([pad(DS3)]);
    openSetup(page!.ctl);
    page!.ctl.S.ps.row = 4; page!.render();   // the Connect step's detail holds the button
    document.querySelector<HTMLElement>('#stage [data-act="pssconnect"]')!.click();
    await Promise.resolve();
    expect(connect).toHaveBeenCalledTimes(1);
  });
  it('Connect: a pad\'s Cross is no user gesture -- no chooser, the legend says how', async () => {
    withHid(true);
    const connect = vi.spyOn(pressurePad, 'connect').mockResolvedValue(false);
    const ctl = openMapping([pad(DS3)]);
    openSetup(ctl);
    ctl.S.ps.row = 4;
    ctl.S.input = 'pad';
    ctl.press('cross');
    await Promise.resolve();
    expect(connect).not.toHaveBeenCalled();
    expect(ctl.S.legendError).toBe(PRESSURE_CONNECT_POINTER_WORDS);
  });
  it('a step\'s click focuses it', () => {
    const ctl = openMapping([]);
    openSetup(ctl);
    document.querySelector<HTMLElement>('#stage [data-act="pssrow"][data-i="5"]')!.click();
    expect(ctl.S.ps.row).toBe(5);
  });
  it('the legend: Back, and Connect on the Connect step', () => {
    withHid(true);
    const ctl = openMapping([pad(DS3)]);
    openSetup(ctl);
    expect(document.querySelector('#legend')!.textContent).toContain('Back');
    ctl.S.ps.row = 4; page!.render();
    expect(document.querySelector('#legend')!.textContent).toContain('Connect');
  });
});

describe('the live meters', () => {
  it('redraw on the console\'s frame with a changing pad, no explicit render', () => {
    vi.spyOn(pressurePad, 'status').mockReturnValue('pressure');
    vi.spyOn(pressurePad, 'mode').mockReturnValue('sxs');
    let triangle = 0;
    const frame = (): PadLike => ({ id: 'x', index: 0, connected: true, mapping: 'standard', axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 3 && triangle > 0, value: i === 3 ? triangle : 0 })) });
    vi.spyOn(pressurePad, 'peek').mockImplementation(() => frame());
    const ctl = openMapping([pad(DS3)]);
    openSetup(ctl);
    ctl.S.ps.row = 6; page!.render();   // the Test step's detail holds the meters
    expect(meter('Triangle pressure')).toBe('0');
    triangle = 0x27 / 255;
    ctl.remapFrame(t += 16);
    expect(meter('Triangle pressure')).toBe('15');
    triangle = 1;
    ctl.remapFrame(t += 16);
    expect(meter('Triangle pressure')).toBe('100');
  });
});

describe('one row: the old Connect row is gone, its status on the Pressure controller row', () => {
  const sub = (ctl: Ctl): string => rows()[setupRow(ctl)]!.querySelector('.cx-item__sub')?.textContent ?? '';
  it('no "Connect USB pressure controller" row, even with WebHID and a DS3', () => {
    withHid(true);
    const ctl = openMapping([pad(DS3)]);
    expect(titles()).not.toContain('Connect USB pressure controller');
    expect(remapExtras(ctl.A.remap!.current()!)).not.toContain('pressureConnect');
    expect(titles().filter((x) => x === SETUP)).toHaveLength(1);
  });
  it('its sub line: "set up step by step" when not connected, the live link status once it is', () => {
    withHid(true);
    const status = vi.spyOn(pressurePad, 'status').mockReturnValue('none');
    const ctl = openMapping([pad(DS3)]);
    expect(sub(ctl)).toBe(PRESSURE_ROW_IDLE_SUB);
    for (const st of ['waiting', 'silent', 'reports', 'refused'] as PressureLinkStatus[]) {
      status.mockReturnValue(st);
      ctl.remapFrame(t += 16);
      expect(sub(ctl)).toBe(PRESSURE_STATUS_SUB[st]);
    }
  });
  it('its aside gives the status\'s next steps (silent off Windows), with no pointer to another row', () => {
    withHid(true);
    vi.spyOn(pressurePad, 'status').mockReturnValue('silent');
    const ctl = openMapping([pad(DS3)]);
    ctl.S.rm.row = setupRow(ctl); page!.render();
    expect(asideText()).toContain(PRESSURE_SILENT_STEPS);
    expect(asideText()).not.toMatch(/next row down/);
    expect(document.querySelector('#stage .cx-aside__diag')).toBeNull();   // the readout lives on the screen's Mode step
  });
  it('its legend says Open', () => {
    const ctl = openMapping([]);
    ctl.S.rm.row = setupRow(ctl); page!.render();
    expect(document.querySelector('#legend')!.textContent).toContain('Open');
  });
});

describe('the reviewer\'s point 5: a pad of another layout connecting over the walkthrough', () => {
  it('does not pull the player out of it, nor close Button mapping\'s machine under it', () => {
    const ctl = openMapping([pad(DS3)]);
    openSetup(ctl);
    const odd = { ...pad('Twin USB Joystick (Vendor: 0810 Product: 0001)'), mapping: '' };
    pads = [odd];
    window.dispatchEvent(Object.assign(new Event('gamepadconnected'), { gamepad: odd }));
    expect(ctl.S.screen).toBe('pressureSetup');
    expect(ctl.A.remap!.current()).not.toBeNull();
  });
});
