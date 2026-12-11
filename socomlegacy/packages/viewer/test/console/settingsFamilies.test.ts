// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { liveOptions } from '../../src/console/adapters/options';
import { remapAdapter } from '../../src/console/adapters/remap';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { REMAP_ROW, type Adapters, type OptCat } from '../../src/console/state';
import { PadBinding } from '../../src/padBinding';
import type { LauncherState } from '../../src/modern/launcherState';
import { optRowEls, optRowLabel } from './optRows';
import { mountShell } from './shell';

/**
 * LATER 294, layout A, the first player-visible slice (Dustin, 2026-10-28): Controller leads with the device, the browser
 * dead zone, Button mapping and Stance. LUI-2 (the launcher submenus plan) replaced its Game and Launcher doors with one
 * rail. Ids, keys and what a row writes stay as they were.
 */
let page: ConsolePage | null = null;
beforeEach(() => { localStorage.clear(); mountShell(document); });
afterEach(() => { page?.dispose(); page = null; localStorage.clear(); });

const launcher = (): LauncherState => ({ disc: () => 'empty', isoInserted: () => false, filename: () => null, assets: () => null, onChange: () => () => {} });

function boot(o: { touch?: boolean } = {}) {
  // LATER 1962: the pad's dead zone is one per stick, [left, right]; a reset sets both to the default
  let zones: [number, number] = [0.15, 0.15];
  const pad = {
    connected: () => true,
    deadZones: () => zones,
    setDeadZone(side: 'left' | 'right', v: number) { zones = side === 'left' ? [v, zones[1]] : [zones[0], v]; },
    resetDeadZones() { zones = [0.05, 0.05]; },
    select() {},
    read: () => [],
    setConnected() {},
  };
  const options = liveOptions(() => { page?.render(); }, {
    launcher: launcher(), signedIn: () => false, pads: () => [], touch: () => o.touch ?? false, pad: pad as never,
  });
  const sample = sampleAdapters();
  const remap = remapAdapter(() => new PadBinding({ pads: { getGamepads: () => [] }, now: () => 0, holdMs: 0 }));
  page = bootConsole(document, window, { ...sample, data: 'live', states: undefined, options, remap, session: { ...sample.session, signedIn: () => false } } as Adapters, { keymap: true });
  return { ctl: page.ctl, options, zones: () => zones };
}

const tabs = (): string[] => [...document.querySelectorAll('#stage .cx-tab__label')].map((e) => e.textContent ?? '');
const cat = (options: { categories(): readonly OptCat[] }, id: string) => options.categories().find((c) => c.id === id)!;

describe('LATER 294, LUI-2: the Controller tab of the rail', () => {
  // LUI-2 (the launcher submenus plan): the Game and Launcher doors are gone -- one rail, the Settings list naming each
  // tab (`./settingsRail.test.ts` holds the rail, its order and the list). What this file held of layout A that stays:
  // Controller leads with Stance mode, the device, the dead zones and Button mapping; ids, keys and writes unchanged.
  it('Controller opens on the Stance mode (STANCE-TOP), then the device, dead zone and Button mapping (STM.R1)', () => {
    const { ctl, options } = boot();
    ctl.doAct('opt:controller');
    page!.render();
    expect(tabs()).toEqual(['Controller', 'Video', 'HUD', 'Audio', 'Voice & chat', 'Launcher', 'System']);
    // STANCE-TOP (the owner, 2026-11-02: "move stance mode to the top"): the Stance mode is the tab's first row.
    // AUTO-STEP-UP-SETTING (the owner's setting, 2026-12-05; a browser row): 'Automatic step-up' second, under it.
    expect(optRowEls().map(optRowLabel).slice(0, 6)).toEqual(['Stance mode', 'Automatic step-up', 'Controller', 'Left stick dead zone (this browser)', 'Right stick dead zone (this browser)', 'Button mapping']);   // SS-1 D2; LATER 1962: a row per stick
    const ids = cat(options, 'controller').rows.map((r) => r.id);
    expect(ids[0]).toBe('stance-mode');                 // STM-1: offered again (OBF-11 retired); STANCE-TOP: first
    expect(ids[1]).toBe('auto-step-up');                // AUTO-STEP-UP-SETTING
    expect(ids.slice(2, 6)).toEqual(['pad-device', 'pad-dead', 'pad-dead-right', REMAP_ROW]);   // LATER 1962: the right stick's row after the left's
    expect(ids).toContain('VIBRATION_CONTROLLER');
    expect(cat(options, 'video').rows.map((r) => r.id)).toContain('detail-distance');
    expect(cat(options, 'voice').rows.map((r) => r.id)).toEqual(['mic-on', 'mic-device', 'HEADSET_CONTROLLER', 'EnableExternalWhispers', 'profanity-filter', 'streamer-mode']);   // STREAMER-P1: the master row last
  });

  it('R1 from Controller moves to Video, the next tab of the one rail', () => {
    const { ctl } = boot();
    ctl.doAct('opt:controller');
    ctl.press('r1');
    page!.render();
    expect(document.querySelector('#stage h1.cx-title')!.textContent).toBe('Video');
    expect(tabs()[0]).toBe('Controller');
  });

  it('Button mapping still opens the remap screen, and the browser dead zone still writes and reads back', () => {
    const { ctl, options, zones } = boot();
    ctl.doAct('opt:controller');
    ctl.S.opt.row = cat(options, 'controller').rows.findIndex((r) => r.id === REMAP_ROW);
    ctl.press('cross');
    expect(ctl.S.screen).toBe('remap');
    expect(document.querySelector('#stage h1.cx-title')!.textContent).toBe('Button mapping');
    ctl.press('circle');
    expect(ctl.S.screen).toBe('options');
    expect(cat(options, 'controller').rows[ctl.S.opt.row]?.id).toBe(REMAP_ROW);
    expect(options.value('pad-dead')).toBe(15);
    expect(options.value('pad-dead-right')).toBe(15);
    options.set('pad-dead-right', 30);                          // LATER 1962: the right row writes the right stick only
    expect(zones()).toEqual([0.15, 0.3]);
    options.reset('pad-dead');                                  // WM-PAD-DEADZONE: the row's reset writes the default, 5 percent (LATER 1962: both sticks)
    expect(zones()).toEqual([0.05, 0.05]);
    options.set('pad-dead', 22);                                // LATER 1962: the left row writes the left stick only
    expect(zones()[0]).toBeCloseTo(0.22);
    expect(zones()[1]).toBeCloseTo(0.05);
    expect(options.value('pad-dead')).toBe(22);
    expect(options.value('pad-dead-right')).toBe(5);
  });

  it('Mobile is the last tab of the rail, and only when the browser has touch', () => {
    const off = boot({ touch: false });
    off.ctl.doAct('opt:controller');
    page!.render();
    expect(tabs()).not.toContain('Mobile');
    page!.dispose(); page = null; mountShell(document);
    const on = boot({ touch: true });
    on.ctl.doAct('opt:video');
    page!.render();
    expect(tabs().at(-1)).toBe('Mobile');
    on.ctl.doAct('opt:controller');
    page!.render();
    expect(tabs().at(-1)).toBe('Mobile');
  });
});
