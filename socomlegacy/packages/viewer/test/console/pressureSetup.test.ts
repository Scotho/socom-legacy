// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  DSHIDMINI_DOWNLOAD_URL, DSHIDMINI_MODES_URL, PRESSURE_SETUP_DS4_WARN, PRESSURE_SETUP_NOT_SXS_WARN, PRESSURE_SETUP_STEP_IDS,
  PRESSURE_SETUP_ORDER_PENDING, PRESSURE_SETUP_XINPUT_WARN, pressureSetupEnv, pressureSetupHtml, pressureSetupKey, pressureSetupScreenHtml, pressureSetupSteps,
  type PressureSetupEnv,
} from '../../src/console/render/pressureSetup';
import type { Adapters, ConsoleState } from '../../src/console/state';
import { PRESSURE_CONNECT_ABOUT, PRESSURE_CONNECT_NOTE, PRESSURE_SILENT_STEPS, PRESSURE_SILENT_WINDOWS, PRESSURE_SXS_FIX, PRESSURE_SXS_UNREADABLE_STEPS } from '../../src/console/render/remap';
import { STANCE_FULL_PRESS_READING } from '../../src/stanceButton';
import { setControllerStanceMode } from '../../src/startupSettings';

/**
 * DS3-SXS (product track; a browser adaptation, OT.R28 -- nothing of the game): the "Pressure controller setup"
 * walkthrough (the owner, 2026-11-29: "a full interactive walkthrough of these steps for a user connecting a pressure
 * sensitive controller. with links to dshidmini to download, and warning them when they're not in sxs mode"). Each step's
 * live check (ok, a warning, or can't tell) is read from what the page can see: WebHID, the platform, the Gamepad API's
 * list, the WebHID reader's state and mode, its Triangle and R1 pressure, and the Stance mode.
 */
const DS3 = 'Sony PLAYSTATION(R)3 Controller (STANDARD GAMEPAD Vendor: 054c Product: 0268)';
const DSHIDMINI_XINPUT = 'Controller (XBOX 360 For Windows) (STANDARD GAMEPAD Vendor: 045e Product: 02ff)';
const XINPUT_WORD = 'Xbox 360 Controller (XInput STANDARD GAMEPAD)';
const DS4 = 'Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 05c4)';
const base: PressureSetupEnv = {
  hid: true, windows: true, padIds: [DS3], status: 'none', mode: null, triangle: null, r1: null, stance: 'pop', diag: '',
  split: 0.3, lastPress: null,   // OT.R177: the player's split at its default, no press yet
};
const env = (o: Partial<PressureSetupEnv> = {}): PressureSetupEnv => ({ ...base, ...o });
const step = (e: PressureSetupEnv, id: (typeof PRESSURE_SETUP_STEP_IDS)[number]) => pressureSetupSteps(e).find((s) => s.id === id)!;
const dom = (html: string): HTMLElement => { const d = document.createElement('div'); d.innerHTML = html; return d; };

it('eight steps, in the brief\'s order', () => {
  expect(PRESSURE_SETUP_STEP_IDS).toEqual(['browser', 'system', 'cable', 'sxs', 'connect', 'mode', 'test', 'stance']);
  expect(pressureSetupSteps(base).map((s) => s.id)).toEqual(PRESSURE_SETUP_STEP_IDS);
});

describe('1. Browser', () => {
  it('WebHID: ok', () => { expect(step(env(), 'browser').check).toBe('ok'); });
  it('no WebHID: a warning that this browser cannot read pressure', () => {
    const s = step(env({ hid: false }), 'browser');
    expect(s.check).toBe('warn');
    expect(s.warn).toMatch(/this browser cannot read pressure/i);
  });
});

describe('2. System', () => {
  it('Windows: DsHidMini, both links, as Administrator, restart if asked', () => {
    const s = step(env(), 'system');
    expect(s.line).toMatch(/DsHidMini/);
    expect(s.line).toMatch(/as Administrator/);
    expect(s.line).toMatch(/restart if the installer asks/);
    expect(s.links.map((l) => l.href)).toEqual([DSHIDMINI_DOWNLOAD_URL, DSHIDMINI_MODES_URL]);
  });
  it('the links are the brief\'s, and open in a new tab with no opener', () => {
    expect(DSHIDMINI_DOWNLOAD_URL).toBe('https://github.com/nefarius/DsHidMini/releases/latest');
    expect(DSHIDMINI_MODES_URL).toBe('https://docs.nefarius.at/projects/DsHidMini/v3/HID-Device-Modes-Explained/');
    const links = [...dom(pressureSetupHtml(env(), 1)).querySelectorAll('a')];   // the System step's detail
    expect(links.map((a) => a.getAttribute('href'))).toEqual(expect.arrayContaining([DSHIDMINI_DOWNLOAD_URL, DSHIDMINI_MODES_URL]));
    for (const a of links) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    }
  });
  it('another system: no driver, plug in by USB, untested; no DsHidMini link', () => {
    const s = step(env({ windows: false }), 'system');
    expect(s.line).toMatch(/no driver/i);
    expect(s.line).toMatch(/untested/i);
    expect(s.links).toEqual([]);
    expect(s.check).toBe('unknown');
  });
});

describe('3. Cable', () => {
  it('a USB cable; Bluetooth said untested, never blocked on', () => {
    const s = step(env(), 'cable');
    expect(s.line).toMatch(/USB cable/);
    expect(s.line).toMatch(/Bluetooth \(BthPS3\) is untested/);
    expect(s.check).not.toBe('warn');
  });
});

describe('4. SXS mode (Windows), from the Gamepad API list', () => {
  it('the instruction: DsHidMini Control, select, HID Device Mode SXS, Apply, restart if it asks', () => {
    const l = step(env(), 'sxs').line;
    for (const w of ['DsHidMini Control', 'select the controller', 'HID Device Mode to SXS', 'Apply', 'restart Windows if it asks']) expect(l).toContain(w);
  });
  // Review F1: a DS3 on Windows' stock HidUsb driver lists as 054c:0268 too (NOTES.md section 3), so the id alone cannot
  // tell SXS from no DsHidMini: before Connect, can't tell; after, the reader's mode decides.
  it('a 054c:0268 pad listed, not yet connected: can\'t tell, with the SXS instruction', () => {
    const s = step(env(), 'sxs');
    expect(s.check).toBe('unknown');
    expect(s.line).toContain('HID Device Mode to SXS');
  });
  it('connected on Windows: sxs is ok; native (the stock driver) and other get the not-SXS warning with the fix', () => {
    expect(step(env({ status: 'reports', mode: 'sxs' }), 'sxs').check).toBe('ok');
    for (const [status, mode] of [['silent', 'native'], ['reports', 'native'], ['unreadable', 'other']] as const) {
      const s = step(env({ status, mode }), 'sxs');
      expect(s.check).toBe('warn');
      expect(s.warn).toContain(PRESSURE_SETUP_NOT_SXS_WARN);
      expect(s.warn).toContain(PRESSURE_SXS_FIX);
    }
  });
  it('connected off Windows: still nothing to do, can\'t tell', () => {
    expect(step(env({ windows: false, status: 'reports', mode: 'native' }), 'sxs')).toMatchObject({ check: 'unknown', warn: '' });
  });
  it('an XInput pad (045e:02ff, DsHidMini\'s default) and no DS3: the XInput warning', () => {
    for (const id of [DSHIDMINI_XINPUT, XINPUT_WORD]) {
      const s = step(env({ padIds: [id] }), 'sxs');
      expect(s.check).toBe('warn');
      expect(s.warn).toBe(PRESSURE_SETUP_XINPUT_WARN);
    }
    expect(PRESSURE_SETUP_XINPUT_WARN).toBe('Your controller looks like it is in XInput mode (DsHidMini\'s default): switch it to SXS.');
  });
  it('an XInput pad beside a DS3: no XInput warning (the DS3 is listed); can\'t tell before Connect', () => { expect(step(env({ padIds: [DSHIDMINI_XINPUT, DS3] }), 'sxs').check).toBe('unknown'); });
  it('a DualShock 4 id: the DS4Windows warning', () => {
    const s = step(env({ padIds: [DS4] }), 'sxs');
    expect(s.check).toBe('warn');
    expect(s.warn).toBe(PRESSURE_SETUP_DS4_WARN);
    expect(PRESSURE_SETUP_DS4_WARN).toMatch(/DS4Windows mode/);
  });
  it('no pad: can\'t tell', () => { expect(step(env({ padIds: [] }), 'sxs').check).toBe('unknown'); });
  it('off Windows: nothing to do, can\'t tell', () => {
    const s = step(env({ windows: false, padIds: [DSHIDMINI_XINPUT] }), 'sxs');
    expect(s.check).toBe('unknown');
    expect(s.warn).toBe('');
  });
});

describe('5. Connect', () => {
  it('a Connect action, and the reader\'s status live', () => {
    const d = dom(pressureSetupHtml(env({ status: 'waiting' }), 4));
    expect(d.querySelector('[data-act="pssconnect"]')).not.toBeNull();
    expect(d.textContent).toContain('Connected: waiting for the controller...');
  });
  it('not connected: can\'t tell; connected: ok', () => {
    expect(step(env(), 'connect').check).toBe('unknown');
    expect(step(env({ status: 'reports', mode: 'sxs' }), 'connect').check).toBe('ok');
  });
  it('no WebHID: no Connect action', () => {
    expect(dom(pressureSetupHtml(env({ hid: false }), 4)).querySelector('[data-act="pssconnect"]')).toBeNull();
  });
  // LATER 2013 (i): the page now re-opens a pad it was already allowed on each load (`pressurePad.reopen`), so the note no
  // longer tells the player to reconnect after a reload.
  it('LATER 2013 (i): the note says an allowed pad reconnects by itself on load, not "reconnect after reload"', () => {
    const note = dom(pressureSetupHtml(env(), 4)).querySelector('[data-step="connect"] .cx-pss__note')?.textContent ?? '';
    expect(note).toBe(PRESSURE_CONNECT_NOTE);
    expect(PRESSURE_CONNECT_NOTE).not.toMatch(/reconnect after reload|lasts for this page/i);
    expect(PRESSURE_CONNECT_NOTE).toMatch(/054c:0268/);
    expect(PRESSURE_CONNECT_NOTE).toMatch(/reconnects by itself/);
  });
});

describe('6. Mode check', () => {
  it('sxs or native and reading, the button order known: ok', () => {
    expect(step(env({ status: 'reports', mode: 'sxs', ordered: true }), 'mode').check).toBe('ok');
    expect(step(env({ status: 'pressure', mode: 'native', windows: false, ordered: true }), 'mode').check).toBe('ok');
  });
  // LATER 2013 (ii): until a Triangle or R1 press settles the button order the reader gives no pressure (B251: the normal
  // pad is read meanwhile, `../../src/controllerInput` `connectedPads`). The Mode check neither ticks nor says the
  // page can read it then, and the screen says what finishes it.
  it('LATER 2013 (ii): reports with the button order not yet known: no tick, no "can read", and "press Triangle once to finish"', () => {
    for (const mode of ['sxs', 'native'] as const) {
      const e = env({ status: 'reports', mode, ordered: false, windows: mode === 'sxs' });
      const s = step(e, 'mode');
      expect(s.check).toBe('unknown');
      expect(s.line).not.toMatch(/can read/);
      expect(s.line).toContain(PRESSURE_SETUP_ORDER_PENDING);
      expect(dom(pressureSetupHtml(e, 5)).querySelector('[data-step="mode"] .cx-pss__line')?.textContent).toContain(PRESSURE_SETUP_ORDER_PENDING);
    }
    expect(PRESSURE_SETUP_ORDER_PENDING).toMatch(/press Triangle firmly once to finish/i);   // LATER 2018: firmly, never lightly
    // B251: the normal pad is read until then, so the words no longer say that no button works.
    expect(PRESSURE_SETUP_ORDER_PENDING).not.toMatch(/no button/i);
    expect(PRESSURE_SETUP_ORDER_PENDING).toMatch(/pressure is not on yet/i);
  });
  // LATER 2018: the order already known (the SXS preset, or a saved order restored) -- the Mode step and the Connect step's
  // "Now:" line ask for no press at all; the one remaining press is the Mode step's, only while the order is unknown.
  it('LATER 2018: with the order known, neither the Mode step nor the Connect step asks for a Triangle press', () => {
    for (const mode of ['sxs', 'native'] as const) {
      const e = env({ status: 'reports', mode, ordered: true, windows: mode === 'sxs' });
      expect(step(e, 'mode').line).not.toMatch(/Triangle/);
      expect(step(e, 'mode').check).toBe('ok');
      expect(step(e, 'connect').line).not.toMatch(/Triangle/);
    }
    const pending = env({ status: 'reports', mode: 'native', ordered: false, windows: false });
    expect(step(pending, 'connect').line).toMatch(/press Triangle firmly once/);
  });
  it('LATER 2013 (ii): an env with no word on the order reads it as known only at pressure (a pressure press needs the order)', () => {
    expect(step(env({ status: 'reports', mode: 'sxs' }), 'mode').check).toBe('unknown');
    expect(step(env({ status: 'pressure', mode: 'sxs' }), 'mode').check).toBe('ok');
  });
  it('LATER 2013 (ii): the env takes the order from the reader, and the redraw key follows it', () => {
    const reader = (ordered: boolean) => ({ status: () => 'reports' as const, mode: () => 'sxs' as const, peek: () => null, ordered: () => ordered });
    expect(pressureSetupEnv({ nav: { hid: {} }, pads: [], reader: reader(false), stance: 'separate' }).ordered).toBe(false);
    expect(pressureSetupEnv({ nav: { hid: {} }, pads: [], reader: reader(true), stance: 'separate' }).ordered).toBe(true);
    expect(pressureSetupKey(env({ status: 'reports', ordered: false }), 0)).not.toBe(pressureSetupKey(env({ status: 'reports', ordered: true }), 0));
  });
  it('other: "Not in SXS mode: switch it to SXS", with the fix', () => {
    const s = step(env({ status: 'unreadable', mode: 'other' }), 'mode');
    expect(s.check).toBe('warn');
    expect(s.warn).toContain(PRESSURE_SETUP_NOT_SXS_WARN);
    expect(PRESSURE_SETUP_NOT_SXS_WARN).toBe('Not in SXS mode: switch it to SXS.');
    expect(s.warn).toContain('HID Device Mode to SXS');
  });
  it('silent on Windows: no DsHidMini (the stock driver cannot wake the pad)', () => {
    const s = step(env({ status: 'silent', mode: 'native' }), 'mode');
    expect(s.check).toBe('warn');
    expect(s.warn).toBe(PRESSURE_SILENT_WINDOWS);
    expect(PRESSURE_SILENT_WINDOWS).toMatch(/needs DsHidMini/);
  });
  it('silent elsewhere: the native path\'s steps', () => {
    expect(step(env({ status: 'silent', mode: 'native', windows: false }), 'mode').warn).toBe(PRESSURE_SILENT_STEPS);
  });
  it('refused under SXS: a warning', () => { expect(step(env({ status: 'refused', mode: 'sxs' }), 'mode').check).toBe('warn'); });
  // Review F2: the words follow the mode, and "SXS mode: can read" never sits beside a warning.
  it('unreadable under SXS: reports arrive in SXS mode but cannot be read, with the Diagnostics line to copy', () => {
    const e = env({ status: 'unreadable', mode: 'sxs', diag: 'Diagnostics: mode sxs · report ID 0 · 12 bytes · 00 · state unreadable' });
    const s = step(e, 'mode');
    expect(s.check).toBe('warn');
    expect(s.warn).toBe(PRESSURE_SXS_UNREADABLE_STEPS);
    expect(s.warn).not.toMatch(/Not in SXS mode/);
    expect(s.line).not.toMatch(/can read/);
    expect(dom(pressureSetupHtml(e, 5)).querySelector('[data-step="mode"] code')?.textContent).toBe(e.diag);
  });
  it('no warning row ever says the page can read it', () => {
    for (const status of ['silent', 'unreadable', 'refused'] as const) for (const mode of ['sxs', 'native', 'other'] as const) {
      const s = step(env({ status, mode }), 'mode');
      if (s.check === 'warn') expect(s.line).not.toMatch(/can read/);
    }
  });
  it('not connected: can\'t tell', () => { expect(step(env(), 'mode').check).toBe('unknown'); });
});

describe('7. Test: Triangle and R1 meters, light and firm marked', () => {
  it('a light Triangle press shows between the ends; the firm point at the stance reader\'s full press', () => {
    const d = dom(pressureSetupHtml(env({ status: 'pressure', mode: 'sxs', triangle: 0x27 / 255, r1: 0 }), 6));
    const meters = [...d.querySelectorAll<HTMLElement>('[role="meter"]')];
    expect(meters.map((m) => m.getAttribute('aria-label'))).toEqual(['Triangle pressure', 'R1 pressure']);
    expect(meters[0]!.getAttribute('aria-valuenow')).toBe('15');
    expect(Number(meters[0]!.getAttribute('aria-valuenow'))).toBeGreaterThan(0);
    expect(Number(meters[0]!.getAttribute('aria-valuenow'))).toBeLessThan(100);
    expect(meters[1]!.getAttribute('aria-valuenow')).toBe('0');
    const firm = meters[0]!.querySelector<HTMLElement>('.cx-pss__mark.is-firm')!;
    expect(firm.getAttribute('style')).toContain(`left:${Math.round(STANCE_FULL_PRESS_READING * 100)}%`);
    expect(meters[0]!.querySelector('.cx-pss__mark.is-light')).not.toBeNull();
    expect(step(env({ status: 'pressure', mode: 'sxs', triangle: 0x27 / 255 }), 'test').check).toBe('ok');
  });
  it('no reading yet: can\'t tell, the meters at 0', () => {
    expect(step(env(), 'test').check).toBe('unknown');
    const d = dom(pressureSetupHtml(env(), 6));
    for (const m of d.querySelectorAll('[role="meter"]')) expect(m.getAttribute('aria-valuenow')).toBe('0');
  });
});

describe('8. Stance mode', () => {
  it('COMBINED: fine as it is, with pressure and without (LATER 3598; was a warning to set SEPARATE)', () => {
    const s = step(env({ stance: 'pop', pressureCapable: true }), 'stance'), t = step(env({ stance: 'pop', pressureCapable: false }), 'stance');
    expect([s.check, t.check]).toEqual(['ok', 'ok']);
    expect([s.warn, t.warn].filter(Boolean)).toEqual([]);
    expect(s.line).toMatch(/COMBINED reads the pressure of your stance button \(Triangle unless you moved it\): light = crouch, firm = prone\. Start, Select and the stick clicks give none/);
    expect(t.line).toMatch(/tap your stance button \(Triangle unless you moved it\) = crouch, hold = prone/);
  });
  it('SEPARATE: ok', () => { expect(step(env({ stance: 'separate' }), 'stance').check).toBe('ok'); });
  // LATER 2013 DS3-SXS-ROWS, R507 (3): the words say what the pad does in each state (`../../src/controllerInput`: the
  // Prone bind's pressure only while Prone is bound; unbound, Triangle keeps the original's tap and hold).
  // The last fold (review F1): light / firm only where the reader takes its pressure branch -- SEPARATE, Prone bound, the
  // pad pressure-capable (`ControllerInput.poll`, `pressureCapable()`); else its plain branch: Prone's button held = prone.
  it("SEPARATE, Prone bound, a pad read by pressure: the light / firm press of Prone's button", () => {
    const s = step(env({ stance: 'separate', proneBound: true, pressureCapable: true }), 'stance');
    expect(s.check).toBe('ok');
    expect(s.line).toMatch(/Prone's button/);
    expect(s.line).toMatch(/light = crouch, firm = prone/);
    expect(s.line.split('. ')[0]).not.toMatch(/tap|hold/);   // the button's own rule; the exceptions follow
  });
  it("SEPARATE, Prone bound, a pad not read by pressure: pressing Prone's button = prone, never light / firm", () => {
    for (const e of [env({ stance: 'separate', proneBound: true, pressureCapable: false, status: 'pressure' }), env({ stance: 'separate', proneBound: true, status: 'none' })]) {
      const s = step(e, 'stance');
      expect(s.check).toBe('ok');
      expect(s.line).toMatch(/Prone's button/);
      expect(s.line).toMatch(/pressing it = prone at once/);
      expect(s.line).not.toMatch(/light|firm/);
    }
  });
  it("SEPARATE, Prone bound, no machine (pressure unknown): the reader's status decides -- light / firm at 'pressure' only", () => {
    expect(step(env({ stance: 'separate', proneBound: true, status: 'pressure' }), 'stance').line).toMatch(/light = crouch, firm = prone/);
    expect(step(env({ stance: 'separate', proneBound: true, status: 'reports' }), 'stance').line).not.toMatch(/light|firm/);
  });
  it("SEPARATE, Prone unbound: Triangle's tap and hold where the pad gives no pressure, never light / firm there", () => {
    expect(step(env({ stance: 'separate', proneBound: false, pressureCapable: true }), 'stance').line).toMatch(/pressure of your stance button \(Triangle unless you moved it\): light = crouch, firm = prone\. Start, Select and the stick clicks give none: there, tap = crouch, hold = prone/);
    for (const pressureCapable of [false, null]) {
      const s = step(env({ stance: 'separate', proneBound: false, pressureCapable }), 'stance');
      expect(s.check).toBe('ok');
      expect(s.line).toMatch(/Triangle/);
      expect(s.line).toMatch(/tap = crouch, hold = prone/);
      expect(s.line).not.toMatch(/light|firm/);
    }
  });
  it("SEPARATE, no pad read (Prone unknown), the reader at 'pressure': both states said", () => {
    const s = step(env({ stance: 'separate', proneBound: null, status: 'pressure' }), 'stance');
    expect(s.check).toBe('ok');
    expect(s.line).toMatch(/Prone's button, or of your stance button with Prone unmapped: light = crouch, firm = prone/);
  });
  it('SEPARATE, no pad read (Prone unknown), no pressure read: both states, the plain one for a mapped Prone', () => {
    const s = step(env({ stance: 'separate', proneBound: null, status: 'none' }), 'stance');
    expect(s.line).toMatch(/with Prone mapped, pressing its button = prone at once/);
    expect(s.line).toMatch(/tap = crouch, hold = prone/);
    expect(s.line).not.toMatch(/light|firm/);
  });
  it("the screen reads Prone and the pressure from Button mapping's pad (remap.current()), unknown with none", () => {
    const s = { ps: { row: 7 } } as ConsoleState;
    const a = (prone: number | null, capable = true) => ({ remap: { current: () => (prone === null ? null : { prone: () => prone, pressureCapable: () => capable }) } }) as unknown as Adapters;
    const words = (html: string) => dom(html).textContent ?? '';
    expect(words(pressureSetupScreenHtml(s, a(3)))).toMatch(/COMBINED reads the pressure of your stance button/);   // LATER 3598: the default mode
    setControllerStanceMode('separate');
    expect(words(pressureSetupScreenHtml(s, a(3)))).toMatch(/reads the pressure of Prone's button: light = crouch, firm = prone\. Start, Select and the stick clicks give none: with Prone on one of them, pressing it = prone at once; with Crouch on it too, tap = crouch, hold = prone/);
    expect(words(pressureSetupScreenHtml(s, a(3, false)))).toMatch(/Prone's button[^.]*pressing it = prone at once\. With Crouch on the same button, tap = crouch, hold = prone/);
    expect(words(pressureSetupScreenHtml(s, a(3, false)))).not.toMatch(/reads the pressure of Prone's button/);
    expect(words(pressureSetupScreenHtml(s, a(-1, false)))).toMatch(/Prone is not mapped, so your stance button \(Triangle unless you moved it\) keeps its tap and hold/);
    expect(words(pressureSetupScreenHtml(s, a(-1)))).toMatch(/reads the pressure of your stance button/);   // LATER 3598
    expect(words(pressureSetupScreenHtml(s, a(null)))).toMatch(/with Prone mapped/);
    setControllerStanceMode('pop');
    const reader = { status: () => 'none' as const, mode: () => null, peek: () => null };
    expect(pressureSetupEnv({ nav: {}, pads: [], reader, stance: 'separate', proneBound: false }).proneBound).toBe(false);
    expect(pressureSetupEnv({ nav: {}, pads: [], reader, stance: 'separate', pressureCapable: true }).pressureCapable).toBe(true);
  });
  // review F2: the words follow Prone's bind and the pressure on the frame they change (`pressureSetupKey`).
  it('two states differing only in proneBound, or only in the pressure, give different redraw keys', () => {
    for (const row of [0, 5, 7]) {
      expect(pressureSetupKey(env({ stance: 'separate', proneBound: false }), row)).not.toBe(pressureSetupKey(env({ stance: 'separate', proneBound: true }), row));
      expect(pressureSetupKey(env({ stance: 'separate', proneBound: null }), row)).not.toBe(pressureSetupKey(env({ stance: 'separate', proneBound: true }), row));
      expect(pressureSetupKey(env({ stance: 'separate', proneBound: true, pressureCapable: false }), row)).not.toBe(pressureSetupKey(env({ stance: 'separate', proneBound: true, pressureCapable: true }), row));
    }
  });
});

describe('the screen', () => {
  it('a row per step, each a focus key of its own; the focused one marked', () => {
    const d = dom(pressureSetupHtml(env(), 3));
    const rows = [...d.querySelectorAll<HTMLElement>('[data-act="pssrow"]')];
    expect(rows.map((r) => r.dataset.i)).toEqual(['0', '1', '2', '3', '4', '5', '6', '7']);
    expect(rows.map((r) => r.dataset.fk)).toEqual(rows.map((_, i) => `pss-${i}`));
    expect(rows.filter((r) => r.classList.contains('is-focused')).map((r) => r.dataset.i)).toEqual(['3']);
    expect(d.querySelector('h1')?.textContent).toBe('Pressure controller setup');
  });
  it('each row\'s check is drawn and named for a reader (ok, warning, can\'t tell)', () => {
    const d = dom(pressureSetupHtml(env({ hid: false, padIds: [DSHIDMINI_XINPUT] }), 0));
    const states = [...d.querySelectorAll<HTMLElement>('[data-act="pssrow"] .cx-pss__check')].map((c) => c.getAttribute('aria-label'));
    expect(states[0]).toBe('Warning');
    expect(states).toContain('Can\'t tell');
    expect(states[3]).toBe('Warning');
  });
  it('the live env from the page: WebHID, the platform, the pads and the reader', () => {
    const e = pressureSetupEnv({
      nav: { hid: {}, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      pads: [{ id: DS3 }, { id: 'PlayStation USB · native pressure' }],
      reader: { status: () => 'pressure' as const, mode: () => 'sxs' as const, peek: () => ({ buttons: [{ value: 0 }, { value: 0 }, { value: 0 }, { value: 0.2 }, { value: 0 }, { value: 0.5 }] }) },
      stance: 'separate',
    });
    expect(e).toEqual({ hid: true, windows: true, padIds: [DS3], status: 'pressure', mode: 'sxs', triangle: 0.2, r1: 0.5, stance: 'separate', diag: '', split: 0.3, lastPress: null, ordered: true, proneBound: null, pressureCapable: null });   // LATER 2013 (ii): a reader with no ordered(): known at 'pressure'
  });
});

/**
 * DS3-SXS UI (the owner, 2026-11-29 ~23:00Z: "polish the nested screen though, it only uses a bit of the left side of the
 * screen and text overflows and cramps. Make better use of the nested page for instructions"): two panes -- a step rail
 * (number, short title, check) and a detail pane for the focused step with its whole text. Structure only: the look is the
 * controller's browser check.
 */
describe('the layout: a step rail and a detail pane', () => {
  it('the rail holds every step (number, title, check); the detail pane the focused one, and follows the focus', () => {
    const e = env({ hid: false, padIds: [DSHIDMINI_XINPUT] });
    for (let i = 0; i < 8; i++) {
      const d = dom(pressureSetupHtml(e, i));
      const rail = d.querySelector('.cx-pss__rail')!;
      const items = [...rail.querySelectorAll<HTMLElement>('[data-act="pssrow"]')];
      expect(items).toHaveLength(8);
      expect(items.map((r) => r.querySelector('.cx-pss__num')?.textContent)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
      for (const r of items) expect(r.querySelector('.cx-pss__check')).not.toBeNull();
      const st = pressureSetupSteps(e)[i]!;
      const detail = d.querySelector<HTMLElement>('.cx-pss__detail')!;
      expect(detail.dataset.step).toBe(st.id);
      expect(detail.querySelector('h2')?.textContent).toContain(st.title);
      expect(detail.textContent).toContain(st.line);
      if (st.warn) expect(detail.textContent).toContain(st.warn);
      // the rail carries no instruction text: the detail pane does
      expect(rail.textContent).not.toContain(st.line);
    }
  });
  it('no inline width, white-space or overflow on any prose', () => {
    for (let i = 0; i < 8; i++) {
      const d = dom(pressureSetupHtml(env({ status: 'unreadable', mode: 'sxs', diag: 'Diagnostics: x' }), i));
      for (const el of d.querySelectorAll<HTMLElement>('p, h2, .cx-pss__warn, .cx-pss__line, .cx-pss__title, code')) {
        expect(el.getAttribute('style') ?? '').toBe('');
      }
      expect(d.innerHTML).not.toMatch(/white-space|nowrap|text-overflow/);
    }
  });
  it('the Connect button is in the Connect step\'s detail only', () => {
    expect(dom(pressureSetupHtml(env(), 4)).querySelector('.cx-pss__detail [data-act="pssconnect"]')).not.toBeNull();
    expect(dom(pressureSetupHtml(env(), 3)).querySelector('[data-act="pssconnect"]')).toBeNull();
  });
  it('the Mode step shows the Diagnostics readout once connected, in any mode', () => {
    const e = env({ status: 'reports', mode: 'native', diag: 'Diagnostics: mode native · report ID 1 · 48 bytes · 00 · state reports' });
    expect(dom(pressureSetupHtml(e, 5)).querySelector('[data-step="mode"] code')?.textContent).toBe(e.diag);
    expect(dom(pressureSetupHtml(env({ diag: 'Diagnostics: no report yet · state none' }), 5)).querySelector('[data-step="mode"] code')).toBeNull();
  });
  it('the Connect step carries the old Connect row\'s words', () => {
    expect(dom(pressureSetupHtml(env(), 4)).querySelector('.cx-pss__detail')!.textContent).toContain(PRESSURE_CONNECT_ABOUT);
  });
});

describe('review F3: the redraw key and the Diagnostics bytes', () => {
  // two readouts of one idle SXS pad, a stick byte jittering (7c -> 7d), as the owner's probe showed
  const a = env({ status: 'reports', mode: 'sxs', diag: 'Diagnostics: mode sxs · report ID 0 · 12 bytes · 00 00 00 08 80 7c 7b 85 · state reports' });
  const b = env({ status: 'reports', mode: 'sxs', diag: 'Diagnostics: mode sxs · report ID 0 · 12 bytes · 00 00 00 08 80 7d 7b 85 · state reports' });
  it('on a step that does not show it, a changed stick byte does not change the key', () => {
    for (const row of [0, 1, 2, 3, 4, 6, 7]) expect(pressureSetupKey(a, row)).toBe(pressureSetupKey(b, row));
  });
  it('on the Mode step, which shows it, it does', () => {
    expect(pressureSetupKey(a, 5)).not.toBe(pressureSetupKey(b, 5));
  });
});
