// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { liveOptions } from '../../src/console/adapters/options';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { CATS, deployChecks, LAUNCH_PADSET_ROW, optCategories, REMAP_ROW, type Adapters } from '../../src/console/state';
import { encodeLauncherPath } from '../../src/console/routes';
import { MODS_LINK_ROW } from '../../src/console/texturePackSetting';
import { PAD_DEAD_ZONE_ABOUT } from '../../src/console/render/remap';
import { SETTINGS_ADVANCED_ANIMATION, SETTINGS_ADVANCED_DIALOGS, SETTINGS_ADVANCED_TABS, settingsAdvancedGate } from '../../src/settingsAdvanced';
import { ceilingWords } from '../../src/shape';
import type { LauncherState } from '../../src/modern/launcherState';
import { mountShell } from './shell';

/**
 * LUI-5 (the launcher submenus plan, "Settings migration" (c); lane UI): every link into Settings lands on the rail tab
 * that now holds its rows. The game own ADVANCED entries (WM-6A, OT.R131) change only the tab they name -- OPTIONS and
 * VIDEO open Video, AUDIO Audio, CONTROLLER PRESETS Controller -- the disc rows and prompts untouched
 * (`../settingsAdvanced.test.ts`). The launcher links are browser adaptations with no original: Before you deploy and
 * the Home controller item to Controller, the microphone mark to Voice and chat, Add or remove packs in Mods to the MODS
 * screen under Experiments, Button mapping Back to Controller, the words that name a Settings place.
 */
let page: ConsolePage | null = null;
const booted: { dispose(): void }[] = [];
beforeEach(() => { localStorage.clear(); mountShell(document); });
afterEach(() => { page?.dispose(); page = null; for (const b of booted.splice(0)) b.dispose(); localStorage.clear(); });

const launcher = (): LauncherState => ({ disc: () => 'empty', isoInserted: () => false, filename: () => null, assets: () => null, onChange: () => () => {} });

/** The launcher with its live Settings rail, as `./settingsRail.test.ts` boots it. */
function boot() {
  const pad = {
    connected: () => true, deadZones: () => [0.15, 0.15] as [number, number], setDeadZone() {}, resetDeadZones() {},
    select() {}, read: () => [], setConnected() {},
  };
  const options = liveOptions(() => { page?.render(); }, { launcher: launcher(), signedIn: () => false, pads: () => [], touch: () => false, pad: pad as never });
  booted.push(options);
  const sample = sampleAdapters();
  page = bootConsole(document, window, { ...sample, data: 'live', states: undefined, options, session: { ...sample.session, signedIn: () => false } } as Adapters, { keymap: true });
  return { ctl: page.ctl, S: page.ctl.S, A: page.ctl.A };
}

type Booted = ReturnType<typeof boot>;
const tab = (b: Booted): string | undefined => optCategories(b.S, b.A)[b.S.opt.cat]?.id;
const rowId = (b: Booted): string | undefined => optCategories(b.S, b.A)[b.S.opt.cat]?.rows[b.S.opt.row]?.id;

describe('LUI-5: the game ADVANCED entries open the rail tab of their rows (OT.R131: the tab only)', () => {
  it('OPTIONS and VIDEO open Video, AUDIO Audio, CONTROLLER PRESETS Controller', () => {
    expect(SETTINGS_ADVANCED_TABS).toEqual({ options: 'video', video: 'video', audio: 'audio', controller: 'controller' });
    expect(Object.keys(SETTINGS_ADVANCED_TABS).sort()).toEqual(Object.keys(SETTINGS_ADVANCED_DIALOGS).sort());
  });

  it('each tab it names is a rail tab, and the launcher opens there (the overlay runs the same opt act)', () => {
    const b = boot();
    const ids = optCategories(b.S, b.A).map((c) => c.id);
    for (const [screen, id] of Object.entries(SETTINGS_ADVANCED_TABS)) {
      expect(ids, screen).toContain(id);
      b.ctl.doAct(`opt:${id}`);
      expect(b.S.screen, screen).toBe('options');
      expect(tab(b), screen).toBe(id);
    }
  });

  it('the gate passes each tab the map names on to the launcher', () => {
    const opened: string[] = [];
    const gate = settingsAdvancedGate((t) => { opened.push(t); });
    const design = { controls: [], objects: [], bindings: [] } as never;
    for (const [screen, id] of Object.entries(SETTINGS_ADVANCED_TABS)) {
      const dialog = SETTINGS_ADVANCED_DIALOGS[screen as keyof typeof SETTINGS_ADVANCED_DIALOGS];
      expect(gate({ dialog, design, animation: SETTINGS_ADVANCED_ANIMATION, argument: id }), screen).toBe(true);
    }
    expect(opened).toEqual(Object.values(SETTINGS_ADVANCED_TABS));
  });
});

describe('LUI-5: the launcher links into Settings land on their tab', () => {
  it('Before you deploy: Controller settings opens Controller, and its line names Settings then Controller', () => {
    const b = boot();
    b.ctl.openCheck();
    page!.render();
    const text = document.querySelector('#stage')?.textContent ?? '';
    expect(text).toContain('Settings › Controller');
    expect(text).not.toContain('Settings › Launcher › Controller');
    b.ctl.checkAct(LAUNCH_PADSET_ROW);
    expect(b.S.chk.open).toBe(false);
    expect(b.S.screen).toBe('options');
    expect(tab(b)).toBe('controller');
  });

  it('the Home controller item says Controller settings and opens Controller', () => {
    const b = boot();
    const item = deployChecks(b.S, b.A).find((x) => x.title === 'Controller')!;
    expect(item.verb).toBe('Controller settings');
    expect(item.act).toBe('opt:controller');
    b.ctl.doAct(item.act!);
    expect(tab(b)).toBe('controller');
  });

  it('the controller mark opens Controller; the microphone mark opens Voice and chat on its microphone row', () => {
    const b = boot();
    b.S.screen = 'home'; b.S.overlay = null;
    b.ctl.pointer('markpad', {} as DOMStringMap);
    expect(b.S.screen).toBe('options');
    expect(tab(b)).toBe('controller');
    b.ctl.pointer('markmic', {} as DOMStringMap);
    expect(tab(b)).toBe('voice');
    expect(rowId(b)).toBe('mic-on');
  });

  it('a Settings link that names a tab id from before the rail still lands on the tab it moved to', () => {
    const b = boot();
    const open = (b.ctl as unknown as { openSettings(catId: string, rowIds?: readonly string[]): void }).openSettings.bind(b.ctl);
    for (const [from, to] of [['communication', 'voice'], ['display', 'video'], ['appearance', 'launcher'], ['app', 'system'], ['account', 'system']] as const) {
      open(from);
      expect(b.S.screen, from).toBe('options');
      expect(tab(b), from).toBe(to);
    }
  });

  it('Video: Add or remove packs in Mods opens the MODS screen under Experiments, and Back lands on Experiments', () => {
    const b = boot();
    b.ctl.doAct('opt:video');
    b.S.overlay = null;
    b.S.opt.zone = 'rows';
    b.S.opt.row = optCategories(b.S, b.A)[b.S.opt.cat]!.rows.findIndex((r) => r.id === MODS_LINK_ROW);
    expect(b.S.opt.row).toBeGreaterThan(0);
    b.ctl.press('cross');
    expect(b.S.screen).toBe('mods');
    expect(encodeLauncherPath(b.S, b.A)).toBe('experiments/mods');
    b.ctl.press('circle');
    expect(b.S.screen).toBe('home');
    expect(CATS[b.S.cat]?.id).toBe('experiments');
  });

  it('Button mapping Back returns to Controller on the Button mapping row', () => {
    const b = boot();
    b.ctl.doAct('opt:controller');
    b.S.opt.row = optCategories(b.S, b.A)[b.S.opt.cat]!.rows.findIndex((r) => r.id === REMAP_ROW);
    b.S.screen = 'remap';                                            // as `openRemap` leaves it (the sample adapters have no mapping machine)
    b.ctl.closeRemap();
    expect(b.S.screen).toBe('options');
    expect(tab(b)).toBe('controller');
    expect(rowId(b)).toBe(REMAP_ROW);
  });

  it('the stick dead zone help names Settings, Controller, Layout and aiming', () => {
    expect(PAD_DEAD_ZONE_ABOUT).toContain('Settings › Controller › Layout and aiming');
    expect(PAD_DEAD_ZONE_ABOUT).not.toContain('Options >');
  });
});

describe('LUI-5: the Video Max resolution words read plainly (a real render: "1440p (1920 x 1080)" was the cap beside the size drawn)', () => {
  it('a height cap reads Up to, then the size drawn', () => {
    expect(ceilingWords(1440, 'fill', { width: 1920, height: 1080 }, 1)).toBe('Up to 1440p (drawing 1920 x 1080)');
    expect(ceilingWords(1080, 'fill', { width: 1280, height: 720 }, 2)).toBe('Up to 1080p (drawing 1280 x 720)');
  });

  it('Native and Device keep their name, then the size drawn', () => {
    expect(ceilingWords(0, 'fill', { width: 1280, height: 720 }, 3)).toBe('Native (drawing 2560 x 1440)');
  });
});
