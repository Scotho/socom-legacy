// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { liveOptions, VIDEO_RESTORE_ABOUT, VIDEO_RESTORE_HINT, VIDEO_RESTORE_LABEL, VIDEO_RESTORE_ROW } from '../../src/console/adapters/options';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { homeItems, OPT_FAMILY_ORDER, optCatIndex, OPT_TAB_MOVED, optTabs, type Adapters, type OptCat } from '../../src/console/state';
import { optRowKind } from '../../src/console/render/options';
import { DETAIL_DISTANCE_ROW } from '../../src/console/adapters/options';
import { PICTURE_SATURATION_ROW } from '../../src/pictureSaturation';
import type { LauncherState } from '../../src/modern/launcherState';
import { mountShell } from './shell';

/**
 * LUI-2 (the launcher submenus plan, Settings option A; lane UI, product track -- a browser adaptation with no original):
 * one Settings rail of seven tabs, grouped by what a player changes -- Controller, Video, HUD, Audio, Voice and chat,
 * Launcher, System -- with Mobile after them where touch exists. L1 / R1 walk every tab and wrap; Preset is Video's first
 * row; each row sits in its mapped tab; the main menu's Settings column lists the tabs (LUI.R7); Saturation and Detail
 * distance are sliders; Restore defaults says what it resets. The stored values are `./settingsRailStored.test.ts`'s.
 */
let page: ConsolePage | null = null;
const booted: { dispose(): void }[] = [];
beforeEach(() => { localStorage.clear(); mountShell(document); });
afterEach(() => { page?.dispose(); page = null; for (const b of booted.splice(0)) b.dispose(); localStorage.clear(); });

const launcher = (): LauncherState => ({ disc: () => 'empty', isoInserted: () => false, filename: () => null, assets: () => null, onChange: () => () => {} });

function boot(o: { touch?: boolean } = {}) {
  const pad = {
    connected: () => true, deadZones: () => [0.15, 0.15] as [number, number], setDeadZone() {}, resetDeadZones() {},
    select() {}, read: () => [], setConnected() {},
  };
  const options = liveOptions(() => { page?.render(); }, { launcher: launcher(), signedIn: () => false, pads: () => [], touch: () => o.touch ?? false, pad: pad as never });
  booted.push(options);
  const sample = sampleAdapters();
  page = bootConsole(document, window, { ...sample, data: 'live', states: undefined, options, session: { ...sample.session, signedIn: () => false } } as Adapters, { keymap: true });
  return { ctl: page.ctl, options };
}

const tabs = (): string[] => [...document.querySelectorAll('#stage .cx-tab__label')].map((e) => e.textContent ?? '');
const title = (): string => document.querySelector('#stage h1.cx-title')?.textContent ?? '';
const cat = (options: { categories(): readonly OptCat[] }, id: string): OptCat => options.categories().find((c) => c.id === id)!;
const ids = (options: { categories(): readonly OptCat[] }, id: string): string[] => cat(options, id).rows.map((r) => r.id);

const RAIL = ['Controller', 'Video', 'HUD', 'Audio', 'Voice & chat', 'Launcher', 'System'];

describe('LUI-2: one Settings rail', () => {
  it('the rail lists the seven tabs in order, and Mobile last only where touch exists', () => {
    const { ctl, options } = boot();
    expect(options.categories().map((c) => c.id)).toEqual(['controller', 'video', 'hud', 'audio', 'voice', 'launcher', 'system']);
    expect(OPT_FAMILY_ORDER.settings).toEqual(['controller', 'video', 'hud', 'audio', 'voice', 'launcher', 'system', 'mobile']);
    ctl.doAct('opt:hud');
    page!.render();
    expect(tabs()).toEqual(RAIL);
    page!.dispose(); page = null; mountShell(document);
    const touch = boot({ touch: true });
    touch.ctl.doAct('opt:controller');
    page!.render();
    expect(tabs()).toEqual([...RAIL, 'Mobile']);
  });

  it('R1 walks every tab in order and wraps to the first; L1 walks back and wraps to the last', () => {
    const { ctl } = boot();
    ctl.doAct('opt:controller');
    page!.render();
    const seen: string[] = [title()];
    for (let i = 0; i < RAIL.length; i++) { ctl.press('r1'); page!.render(); seen.push(title()); }
    expect(seen).toEqual([...RAIL, 'Controller']);
    ctl.press('l1'); page!.render();
    expect(title()).toBe('System');
    ctl.press('l1'); page!.render();
    expect(title()).toBe('Launcher');
  });

  it('each row is in its mapped tab, in the plan order', () => {
    const { options } = boot();
    expect(ids(options, 'controller')).toEqual([
      'stance-mode', 'auto-step-up', 'pad-device', 'pad-dead', 'pad-dead-right', 'remap', 'controller-labels',
      'SelectedControllerConfig', 'VIBRATION_CONTROLLER', 'AutoAim', 'INVERT_PITCH_CONTROLLER', 'FIREMODESWAP_CONTROLLER',
      'stick_preset', 'STICK_SENSITIVITY', 'STICK_INERTIA', 'STICK_DEADZONE',
    ]);
    expect(ids(options, 'video')).toEqual([
      'video-preset', 'render-scale', 'video-ceiling', 'dynamic-resolution', 'rendering-at', 'video-frame-cap',
      'shadows', 'detail-distance', 'video-antialias',
      'graphics-backend',
      'BRIGHTNESS', 'map-brightness-list', 'picture-saturation', 'video-picture', 'video-shape', 'video-colour-filter', 'ScreenOriginX', 'ScreenOriginY', 'BOBBING_1ST_PERSON',
      'texture-pack', 'texture-pack-mods',
      'video-restore',
    ]);
    expect(ids(options, 'hud')).toEqual(['DISPLAY_MP_TEAM_NAMES', 'name-tags', 'clan-tags', 'crosshair-colour', 'range-readout', 'join-leave-line', 'round-score', 'show-fps', 'hud-font-smoothing', 'hud-scale-enabled', 'hud-scale', 'hud-reset-positions']);
    expect(ids(options, 'audio')).toEqual(['MUSIC_VOLUME', 'SOUND_VOLUME', 'DIALOG_VOLUME', 'STEREO_CONTROLLER', 'ambience-volume', 'sounds', 'soundVolume']);
    expect(ids(options, 'voice')).toEqual(['mic-on', 'mic-device', 'HEADSET_CONTROLLER', 'EnableExternalWhispers', 'profanity-filter', 'streamer-mode']);
    expect(ids(options, 'launcher')).toEqual(['theme-panel', 'drift', 'clock', 'uiscale', 'scan', 'skip-menu']);
    expect(ids(options, 'system')).toEqual(['install-app', 'settings-export', 'settings-import', 'disc-kept', 'version', 'remember', 'signout', 'device-memory', 'device-detected', 'perf-line']);
  });

  it('Preset is the first row of Video, and the headings are the plan ones', () => {
    const { options } = boot();
    const video = cat(options, 'video').rows;
    expect(video[0]!.id).toBe('video-preset');
    expect(video[0]!.section).toBeUndefined();
    const headed = (id: string): [string, string][] => cat(options, id).rows.filter((r) => r.section !== undefined).map((r) => [r.id, r.section!]);
    expect(headed('video')).toEqual([['shadows', 'Quality'], ['graphics-backend', 'Renderer'], ['BRIGHTNESS', 'Picture'], ['texture-pack', 'Textures']]);
    expect(headed('controller')).toEqual([['SelectedControllerConfig', 'Layout and aiming']]);
    expect(headed('system')).toEqual([['device-memory', 'This device']]);
    for (const id of ['hud', 'audio', 'voice', 'launcher']) expect(headed(id), id).toEqual([]);
  });

  it('Saturation and Detail distance are drawn as sliders, each value in its own word', () => {
    const { ctl, options } = boot();
    for (const id of [PICTURE_SATURATION_ROW, DETAIL_DISTANCE_ROW]) {
      const row = cat(options, 'video').rows.find((r) => r.id === id)!;
      expect(row.values!.length, id).toBeGreaterThan(5);
      expect(optRowKind(row, options.value(id), null).kind, id).toBe('slider');
    }
    ctl.doAct('opt:video');
    page!.render();
    const sat = document.querySelector<HTMLElement>(`#stage [data-id="${PICTURE_SATURATION_ROW}"]`)!;
    expect(sat.getAttribute('role')).toBe('slider');
    expect(sat.querySelector('.cx-r__value')!.textContent).toBe('1.00');
    expect(sat.getAttribute('aria-valuetext')).toBe('1.00');
    const detail = document.querySelector<HTMLElement>(`#stage [data-id="${DETAIL_DISTANCE_ROW}"]`)!;
    expect(detail.getAttribute('role')).toBe('slider');
    expect(detail.querySelector('.cx-r__value')!.textContent).toMatch(/^\d\.\d×$/);
  });

  it('a whole-number slider still reads as before (Music volume 74%)', () => {
    const row = { id: 'MUSIC_VOLUME', label: 'Music volume', about: '', note: '', values: Array.from({ length: 101 }, (_, i) => `${i}%`) };
    expect(optRowKind(row, 74, null)).toMatchObject({ kind: 'slider', value: 74, min: 0, max: 100, step: 1, unit: '%' });
  });

  it('Restore defaults is worded for the video settings it resets, not every row above it', () => {
    const { options } = boot();
    const row = cat(options, 'video').rows.find((r) => r.id === VIDEO_RESTORE_ROW)!;
    expect(row.label).toBe(VIDEO_RESTORE_LABEL);
    expect(row.label).toBe('Restore video defaults');
    expect(row.hint).toBe(VIDEO_RESTORE_HINT);
    expect(row.about).toBe(VIDEO_RESTORE_ABOUT);
    expect(row.about).not.toMatch(/every (video )?row above/i);
    expect(row.hint).not.toMatch(/every row above/i);
  });

  it('the main menu Settings column lists the rail tabs in order, each opening its tab, then Theme', () => {
    const { ctl } = boot();
    const items = homeItems('options', ctl.S, ctl.A);
    expect(items.map((x) => x.title)).toEqual([...RAIL, 'Theme']);
    expect(items.map((x) => x.act)).toEqual(['opt:controller', 'opt:video', 'opt:hud', 'opt:audio', 'opt:voice', 'opt:launcher', 'opt:system', 'themes']);
    for (const x of items.slice(0, -1)) expect(x.sub, x.title).not.toBe('');
    ctl.doAct('opt:voice');
    page!.render();
    expect(title()).toBe('Voice & chat');
  });

  it('no two items of the Settings column share an icon (the real render at f31f580234: Launcher and Theme both drew the palette)', () => {
    const { ctl } = boot({ touch: true });
    const icons = homeItems('options', ctl.S, ctl.A).map((x) => x.icon);
    expect(new Set(icons).size, icons.join(', ')).toBe(icons.length);
    expect(homeItems('options', ctl.S, ctl.A).find((x) => x.act === 'opt:launcher')!.icon).toBe('tune');
  });

  it('Circle on the tabs goes back to the Settings column item that opens the tab', () => {
    const { ctl } = boot();
    ctl.doAct('opt:hud');
    ctl.S.opt.zone = 'cats';
    ctl.press('circle');
    expect(ctl.S.screen).toBe('home');
    const items = homeItems('options', ctl.S, ctl.A);
    expect(items[ctl.S.item[ctl.S.cat]!]!.act).toBe('opt:hud');
  });

  it('a tab id from before the rail opens the tab it moved to', () => {
    const { ctl, options } = boot();
    expect(OPT_TAB_MOVED).toEqual({ display: 'video', communication: 'voice', appearance: 'launcher', app: 'system', account: 'system' });
    for (const [from, to] of Object.entries(OPT_TAB_MOVED)) {
      ctl.doAct(`opt:${from}`);
      expect(options.categories()[ctl.S.opt.cat]!.id, from).toBe(to);
    }
    expect(optCatIndex(options.categories(), 'nothing')).toBe(-1);
    const sample: Pick<OptCat, 'id'>[] = [{ id: 'display' }, { id: 'video' }];
    expect(optCatIndex(sample, 'display')).toBe(0);   // a tab of that id is its own
  });

  it('the sample adapters keep their own one strip', () => {
    const sample = sampleAdapters();
    page = bootConsole(document, window, sample, { keymap: true });
    page.ctl.doAct('opt:audio');
    expect(optTabs(page.ctl.S, page.ctl.A).map((c) => c.id)).toEqual(sample.options.categories().map((c) => c.id));
  });
});
