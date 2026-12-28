// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CARD_SLOT_KEYS } from '@s2u/card';
import { bootConsole, type ConsolePage } from '../src/console/app';
import { captureLauncher } from '../src/console/history';
import { liveControls } from '../src/console/adapters/controls';
import { CONSOLE_KEYS } from '../src/console/adapters/options';
import { sampleAdapters } from '../src/console/sampleAdapters';
import { SKIP_MENU_KEY } from '../src/console/skipMenu';
import type { Adapters } from '../src/console/state';
import { detailDistanceKeeper } from '../src/detailDistance';
import { GRAPHICS_BACKEND_KEY } from '../src/graphicsBackend';
import { GRAPHICS_DEMOTED_KEY } from '../src/graphicsDemotion';
import { SESSION_STORAGE_KEY } from '../src/net/session';
import { FEATURE_BINDS_KEY, START_MENU_BINDS_KEY } from '../src/padExtras';
import { PAGE_SETTING_KEYS } from '../src/pageStore';
import { PICTURE_KEY } from '../src/picture';
import { SHARE_ROW_HINT } from '../src/discShareWords';
import { setXboxSetupForTest, xboxPickWrong, XBOX_PICK_ASKED_KEY, XBOX_PICK_CONFIRM, XBOX_PICK_DONE, XBOX_PICK_DONE_KEPT, type WrongPickWay } from '../src/xboxSetup';
import { videoSettingsKeeperV2, VIDEO_SETTINGS_KEY, VIDEO_SETTINGS_KEY_V2 } from '../src/videoSettings';
import { mountShell } from './console/shell';

/**
 * XBOX-PICK-WRONG (the owner, 2026-12-23, the frame review's improvement 1: "Take PCs, Macs and phones off the Xbox
 * setup"; product track, a browser adaptation with no original): the question a browser with a saved Xbox pick is asked
 * once, only where it names a graphics part no Xbox has.
 */
const PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142 Safari/537.36';
const XBOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; Xbox; Xbox One) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36 Edg/130';
const angle = (part: string): string => `ANGLE (${part} Direct3D11 vs_5_0 ps_5_0, D3D11)`;
const RTX = angle('NVIDIA, NVIDIA GeForce RTX 4070 (0x00002786)');

let page: ConsolePage | null = null;
let adapters: Adapters | null = null;
beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); mountShell(document); });
afterEach(() => { page?.dispose(); page = null; setXboxSetupForTest(null); vi.unstubAllEnvs(); vi.useRealTimers(); localStorage.clear(); window.history.replaceState(null, '', '/'); });

function boot(o: { renderer?: string | null; userAgent?: string; way?: WrongPickWay } = {}): ConsolePage['ctl'] {
  vi.stubEnv('DEV', false);
  setXboxSetupForTest({ signals: () => ({ userAgent: o.userAgent ?? PC, renderer: o.renderer === undefined ? RTX : o.renderer }), way: o.way ?? 'ask' });
  const A: Adapters = { ...sampleAdapters(), controls: liveControls({ connected: () => false }, { touch: () => false, keyboard: () => false }) };
  adapters = A;
  page = bootConsole(document, window, A, { keymap: false });
  return page.ctl;
}
const asked = (ctl: ConsolePage['ctl']): boolean => ctl.S.overlay === 'confirm' && ctl.S.confirmKind === 'xbox-pick';
const pick = (): string | null => localStorage.getItem(GRAPHICS_BACKEND_KEY);

describe('XBOX-PICK-WRONG: which saved picks are wrong', () => {
  it.each([
    RTX, angle('Intel, Intel(R) UHD Graphics 620 (0x00005917)'), angle('AMD, AMD Radeon RX 6700 XT (0x000073DF)'), angle('AMD, AMD Radeon(TM) RX Vega 10 Graphics (0x000015D8)'),
    'Radeon R9 200 Series, or similar', angle('AMD, Radeon (TM) RX 480 Graphics (0x000067DF)'), angle('AMD, AMD Radeon 780M Graphics (0x000015BF)'), 'Immortalis-G720', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)', 'Apple GPU', 'Adreno (TM) 740', 'Mali-G78', 'PowerVR Rogue GE8320',
  ])('a part no Xbox has: %s', (renderer) => {
    expect(xboxPickWrong('xbox', { userAgent: PC, renderer })).toBe(true);
    expect(xboxPickWrong('xbox', { userAgent: XBOX, renderer })).toBe(false);          // the agent says Xbox: kept
    for (const saved of [null, 'auto', 'webgl2', 'webgpu']) expect(xboxPickWrong(saved, { userAgent: PC, renderer })).toBe(false);
  });

  it.each([
    null, '', 'Brave', 'WebKit WebGL', angle('Microsoft, SraKmd_arden (0x0000D000)'), angle('Microsoft, SraKmd (0x0000D002)'), angle('AMD, AMD Custom GPU 0405'),
    angle('AMD, AMD Radeon(TM) Graphics (0x00001638)'), angle('Microsoft, Microsoft Basic Render Driver (0x0000008C)'),
  ])('not certain, so kept: %s', (renderer) => {
    expect(xboxPickWrong('xbox', { userAgent: PC, renderer })).toBe(false);
  });
});

describe('XBOX-PICK-WRONG: the question', () => {
  it('is asked on Home, No focused; Yes drops the pick, keeps what was set by hand, and it is not asked again', () => {
    localStorage.setItem(GRAPHICS_BACKEND_KEY, 'xbox');
    localStorage.setItem(PICTURE_KEY, 'ps2');
    let ctl = boot();
    expect(asked(ctl)).toBe(true);
    expect(ctl.S.confirmRow).toBe(0);
    expect(document.body.textContent).toContain(XBOX_PICK_CONFIRM.title);
    // The owner, 24 December 2026: no words on the page call it "the Xbox picture".
    expect(Object.values(XBOX_PICK_CONFIRM).join(' ')).not.toMatch(/Xbox (?:picture|graphics)/i);
    expect(SHARE_ROW_HINT).not.toMatch(/Xbox (?:picture|graphics)/i);
    expect(pick()).toBe('xbox');                                                       // nothing changes before the answer
    ctl.press('down');
    ctl.press('cross');
    expect(ctl.S.overlay).toBeNull();
    expect(pick()).toBe('auto');
    expect(localStorage.getItem(PICTURE_KEY)).toBe('ps2');                             // the small picture chosen on purpose
    page!.dispose();
    localStorage.setItem(GRAPHICS_BACKEND_KEY, 'xbox');
    ctl = boot();
    expect(asked(ctl)).toBe(false);
  });

  it.each(['cross', 'circle'] as const)('No (%s) keeps the pick, and it is not asked again', (button) => {
    localStorage.setItem(GRAPHICS_BACKEND_KEY, 'xbox');
    let ctl = boot();
    ctl.press(button);
    expect(ctl.S.overlay).toBeNull();
    expect(pick()).toBe('xbox');
    page!.dispose();
    ctl = boot();
    expect(asked(ctl)).toBe(false);
    expect(pick()).toBe('xbox');
  });

  it('a page closed before the answer asks again', () => {
    localStorage.setItem(GRAPHICS_BACKEND_KEY, 'xbox');
    boot();
    page!.dispose();
    expect(localStorage.getItem(XBOX_PICK_ASKED_KEY)).toBeNull();
    expect(asked(boot())).toBe(true);
  });

  it.each([
    ['an Xbox that names its driver', { renderer: angle('Microsoft, SraKmd_arden (0x0000D000)') }], ['an Xbox by its agent', { userAgent: XBOX }], ['a browser that names no part', { renderer: null }],
  ])('is never asked on %s, in either way', (_name, o) => {
    for (const way of ['ask', 'quiet'] as const) {
      localStorage.setItem(GRAPHICS_BACKEND_KEY, 'xbox');
      expect(asked(boot({ ...o, way }))).toBe(false);
      expect(pick()).toBe('xbox');
      page!.dispose();
    }
  });

  it.each(['cross', 'circle'] as const)('an answered question (%s) does not come back with browser Back; an open one does', (button) => {
    localStorage.setItem(GRAPHICS_BACKEND_KEY, 'xbox');
    const ctl = boot();
    const entry = captureLauncher(ctl.S, sampleAdapters());
    expect(entry).toMatchObject({ overlay: 'confirm', confirmKind: 'xbox-pick' });
    ctl.applySnap(entry);
    expect(asked(ctl)).toBe(true);
    if (button === 'cross') ctl.press('down');
    ctl.press(button);
    if (button === 'cross') localStorage.setItem(GRAPHICS_BACKEND_KEY, 'webgl2');      // a renderer chosen by hand since
    const chosen = pick();
    ctl.applySnap(entry);
    expect(ctl.S.overlay).toBeNull();
    expect(pick()).toBe(chosen);
  });

  // The main controller's condition (2026-12-23). The note on why WebGL2 was chosen goes with the choice; under Automatic the
  // two values derived from the device are written again.
  it.each(['performance', 'auto'] as const)('Yes under %s clears the graphics choice and nothing else kept in the browser: controls, sound, name, sign-in, saves, game files', async (preset) => {
    localStorage.setItem(GRAPHICS_BACKEND_KEY, 'xbox');
    if (preset !== 'auto') videoSettingsKeeperV2().set({ preset, frameCap: 60 });
    detailDistanceKeeper().set(3);                                                     // the Forge's row: under Automatic too
    const ctl = boot();
    const kept = [
      ...PAGE_SETTING_KEYS, ...CARD_SLOT_KEYS, ...Object.values(CONSOLE_KEYS), SKIP_MENU_KEY, FEATURE_BINDS_KEY, START_MENU_BINDS_KEY,
      `${SESSION_STORAGE_KEY}:https://a.server`, 's2u.mp.name', 's2u.replay.names.v1', 's2u.startup.v1.pad.a pad', 's2u.startup.v1.stanceSplit',
      's2u.armory.v1.MP2.seal', 's2u.operatorSay.closed',
    ];
    const value = (k: string): string => (k.startsWith('s2u.console.v1.') ? '1' : `kept ${k}`);
    for (const s of [localStorage, sessionStorage]) for (const k of kept) if (s.getItem(k) === null && k !== XBOX_PICK_ASKED_KEY) s.setItem(k, value(k));
    const all = (s: Storage): Record<string, string> => Object.fromEntries(Array.from({ length: s.length }, (_, i) => [s.key(i)!, s.getItem(s.key(i)!)!]));
    const expected: Record<string, string> = { ...all(localStorage), [GRAPHICS_BACKEND_KEY]: 'auto', [XBOX_PICK_ASKED_KEY]: '1' };
    delete expected[GRAPHICS_DEMOTED_KEY];
    const session = all(sessionStorage);
    // the disc's copy, the extracted files and their records, and the sign-in: the answer opens none of the stores that hold
    // them, asks no server and signs nobody out
    const touched = vi.fn();
    const store = new Proxy({}, { get: (_t, name) => { touched(name); return undefined; } });
    vi.stubGlobal('indexedDB', store);
    vi.stubGlobal('caches', store);
    vi.stubGlobal('fetch', touched);
    Object.defineProperty(navigator, 'storage', { configurable: true, value: store });
    const signOut = vi.spyOn(adapters!.session, 'signOut');
    try {
      expect(asked(ctl)).toBe(true);
      ctl.press('down');
      ctl.press('cross');
      await vi.advanceTimersByTimeAsync(0);
      const now = all(localStorage);
      if (preset === 'auto') for (const k of [VIDEO_SETTINGS_KEY, VIDEO_SETTINGS_KEY_V2]) { delete now[k]; delete expected[k]; }
      expect(now).toEqual(expected);
      expect(videoSettingsKeeperV2().get()).toMatchObject(preset === 'auto' ? { preset: 'auto', detailDistance: 3 } : { frameCap: 60, detailDistance: 3 });
      expect(all(sessionStorage)).toEqual(session);
      expect(touched).not.toHaveBeenCalled();
      expect(signOut).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(navigator, 'storage');
      vi.unstubAllGlobals();
      sessionStorage.clear();
    }
  });

  it('says that the settings set by hand stay, where there are some', () => {
    const yes = (): string => {
      localStorage.removeItem(XBOX_PICK_ASKED_KEY);
      localStorage.setItem(GRAPHICS_BACKEND_KEY, 'xbox');
      const ctl = boot();
      ctl.press('down');
      ctl.press('cross');
      const said = ctl.S.toast;
      page!.dispose();
      return said;
    };
    expect(yes()).toBe(XBOX_PICK_DONE);
    localStorage.setItem(PICTURE_KEY, 'ps2');
    expect(yes()).toBe(XBOX_PICK_DONE_KEPT);
    localStorage.removeItem(PICTURE_KEY);
    videoSettingsKeeperV2().set({ preset: 'performance', frameCap: 60 });
    expect(yes()).toBe(XBOX_PICK_DONE_KEPT);
  });

  it.each(['xbox', 'webgl2'])('an address that names the renderer (?renderer=%s) decides that load: nothing asked, nothing dropped', (renderer) => {
    for (const way of ['ask', 'quiet'] as const) {
      window.history.replaceState(null, '', `/?renderer=${renderer}`);
      localStorage.setItem(GRAPHICS_BACKEND_KEY, 'xbox');
      expect(asked(boot({ way }))).toBe(false);
      expect(pick()).toBe('xbox');
      page!.dispose();
    }
  });

  it('is never asked with no Xbox pick saved', () => {
    expect(asked(boot())).toBe(false);
    expect(pick()).toBeNull();
  });

  it('the quiet way drops the pick with no question', () => {
    localStorage.setItem(GRAPHICS_BACKEND_KEY, 'xbox');
    expect(asked(boot({ way: 'quiet' }))).toBe(false);
    expect(pick()).toBe('auto');
  });
});
