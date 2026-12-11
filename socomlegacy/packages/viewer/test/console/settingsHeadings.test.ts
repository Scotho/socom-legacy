// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootConsole, type ConsolePage } from '../../src/console/app';
import { liveOptions, OVERLAY_BUTTON_ROW } from '../../src/console/adapters/options';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { REMAP_ROW, type Adapters, type OptCat } from '../../src/console/state';
import type { LauncherState } from '../../src/modern/launcherState';
import { mountShell } from './shell';
import { MODS_LINK_ROW, TEXTURE_PACK_ROW, TEXTURES_SECTION } from '../../src/console/texturePackSetting';

/**
 * LATER 294, slice 3 of `docs/specs/2026-10-28-settings-organisation.md` (product track, a browser adaptation): a heading
 * is the row `section` field Theme & background already uses -- drawn above its row, never a stop of the pad or the
 * pointer. LUI-2 (the launcher submenus plan, the Settings rail): the headings are the plan ones -- Controller's "Layout and
 * aiming", Video's Quality, Renderer, Picture and Textures, System's "This device"; "saved to the card or this browser" is
 * the help panel's, not a heading ("This browser" and the owner headings are gone). No row is renamed, no id changes.
 */
/** The edge cases below empty a card group (`CONTROLS` filtered by `group`); every other test sees the real list. */
const empty = vi.hoisted(() => ({ groups: new Set<string>() }));
vi.mock('../../src/modern/settings/model', async (orig) => {
  const m = await orig<typeof import('../../src/modern/settings/model')>();
  return { ...m, get CONTROLS() { return m.CONTROLS.filter((c) => !empty.groups.has(c.group)); } };
});

let page: ConsolePage | null = null;
beforeEach(() => { localStorage.clear(); mountShell(document); });
afterEach(() => { page?.dispose(); page = null; localStorage.clear(); empty.groups.clear(); });

const launcher = (): LauncherState => ({ disc: () => 'empty', isoInserted: () => false, filename: () => null, assets: () => null, onChange: () => () => {} });

function boot(o: { touch?: boolean; overlay?: boolean } = {}) {
  let button = 16;
  const pad = { connected: () => true, deadZones: () => [0.15, 0.15], setDeadZone() {}, resetDeadZones() {}, select() {}, read: () => [], setConnected() {} };   // LATER 1962: per stick
  const options = liveOptions(() => { page?.render(); }, {
    launcher: launcher(), signedIn: () => false, pads: () => [], touch: () => o.touch ?? false, pad: pad as never,
    ...(o.overlay ? { overlayButton: { home: 16, read: () => button, save: (b: number) => { button = b; }, name: (b: number) => `B${b}` } } : {}),
  });
  const sample = sampleAdapters();
  page = bootConsole(document, window, { ...sample, data: 'live', states: undefined, options, session: { ...sample.session, signedIn: () => false } } as Adapters, { keymap: true });
  return { ctl: page.ctl, options };
}

const cat = (options: { categories(): readonly OptCat[] }, id: string) => options.categories().find((c) => c.id === id)!;
const ids = (options: { categories(): readonly OptCat[] }, id: string) => cat(options, id).rows.map((r) => r.id);
const headings = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#stage [data-key="options"] .cx-rows [role="heading"]')];

/**
 * LUI-2: the Video tab under Automatic (the Custom-only rows hidden): Preset and the resolution rows unheaded, then Quality
 * (the schema's detail group), Renderer, Picture (the card's Brightness and its own rows, Saturation, Sharpness, Shape, the
 * colour filter, the card's screen position and Head bob), the Textures rows, Restore video defaults last.
 */
const VIDEO = [
  'video-preset', 'render-scale', 'video-ceiling', 'dynamic-resolution', 'rendering-at', 'video-frame-cap',
  'shadows', 'detail-distance', 'video-antialias', 'graphics-backend',
  'BRIGHTNESS', 'map-brightness-list', 'picture-saturation', 'video-picture', 'video-shape', 'video-colour-filter', 'ScreenOriginX', 'ScreenOriginY', 'BOBBING_1ST_PERSON',
  TEXTURE_PACK_ROW, MODS_LINK_ROW, 'video-restore',
];
/** The Video tab's group headings after its first group, each heading its group's first row. */
const VIDEO_GROUPS: readonly (readonly [string, string])[] = [['graphics-backend', 'Renderer'], ['BRIGHTNESS', 'Picture'], [TEXTURE_PACK_ROW, TEXTURES_SECTION]];
const CARD_CONTROLS = ['SelectedControllerConfig', 'VIBRATION_CONTROLLER', 'AutoAim', 'INVERT_PITCH_CONTROLLER', 'FIREMODESWAP_CONTROLLER', 'stick_preset', 'STICK_SENSITIVITY', 'STICK_INERTIA', 'STICK_DEADZONE'];
const ROWS = {
  video: VIDEO,
  // LATER 1962: the dead zone a row per stick, 'pad-dead' (left) then 'pad-dead-right'
  // AUTO-STEP-UP-SETTING (the owner's setting, 2026-12-05; a browser row): 'auto-step-up' second, under the Stance mode
  controller: ['stance-mode', 'auto-step-up', 'pad-device', 'pad-dead', 'pad-dead-right', REMAP_ROW, 'controller-labels', ...CARD_CONTROLS],
  controllerOverlay: ['stance-mode', 'auto-step-up', 'pad-device', 'pad-dead', 'pad-dead-right', REMAP_ROW, 'controller-labels', OVERLAY_BUTTON_ROW, ...CARD_CONTROLS],
  system: ['install-app', 'settings-export', 'settings-import', 'disc-kept', 'version', 'remember', 'signout', 'device-memory', 'device-detected', 'perf-line'],
};

/** Each headed tab: its first heading and the row it sits above, then its other headings (`more`). */
const CASES: readonly { tab: string; heading: string; first: string; rows: readonly string[]; o: { touch?: boolean; overlay?: boolean }; more: readonly (readonly [string, string])[] }[] = [
  { tab: 'video', heading: 'Quality', first: 'shadows', rows: ROWS.video, o: {}, more: VIDEO_GROUPS },
  { tab: 'controller', heading: 'Layout and aiming', first: 'SelectedControllerConfig', rows: ROWS.controller, o: {}, more: [] },
  { tab: 'controller', heading: 'Layout and aiming', first: 'SelectedControllerConfig', rows: ROWS.controllerOverlay, o: { overlay: true, touch: true }, more: [] },
  { tab: 'system', heading: 'This device', first: 'device-memory', rows: ROWS.system, o: {}, more: [] },
];

describe('LUI-2: the headings on Video, Controller and System', () => {
  for (const c of CASES) {
    const name = `${c.tab}${'overlay' in c.o ? ' (with Overlay button and Mobile)' : ''}`;

    it(`${name}: the rows and their order are unchanged, and one row carries the "${c.heading}" heading`, () => {
      const { options } = boot(c.o);
      expect(ids(options, c.tab)).toEqual([...c.rows]);
      const headed = cat(options, c.tab).rows.filter((r) => r.section !== undefined).map((r) => [r.id, r.section]);
      expect(headed).toEqual([[c.first, c.heading], ...c.more.map(([id, h]) => [id, h])]);
    });

    it(`${name}: the heading is drawn once, just above ${c.first} (and each group heading above its row), and is not a row the grammar acts on`, () => {
      const { ctl, options } = boot(c.o);
      ctl.doAct(`opt:${c.tab}`);
      page!.render();
      const hs = headings();
      expect(hs.map((h) => h.textContent)).toEqual([c.heading, ...c.more.map(([, h]) => h)]);
      const h = hs[0]!;
      expect(h.dataset.act).toBeUndefined();
      // an info row (This device's readouts) carries no data-id: its index (`data-row`) names it
      const rowIds = ids(options, c.tab);
      const named = (el: Element | null): string | undefined => { const e = el as HTMLElement | null; return e?.dataset.id ?? (e?.dataset.row !== undefined ? rowIds[Number(e.dataset.row)] : undefined); };
      expect(named(h.nextElementSibling)).toBe(c.first);
      c.more.forEach(([id], i) => { expect(hs[i + 1]!.dataset.act).toBeUndefined(); expect(named(hs[i + 1]!.nextElementSibling)).toBe(id); });
    });

    it(`${name}: Down from the row above the heading lands on ${c.first}, Up goes back, and a click on the heading moves nothing`, () => {
      const { ctl, options } = boot(c.o);
      ctl.doAct(`opt:${c.tab}`);
      const rows = ids(options, c.tab);
      const at = rows.indexOf(c.first);
      ctl.S.opt.zone = 'rows';
      ctl.S.opt.row = at - 1;
      page!.render();
      ctl.press('down');
      expect(rows[ctl.S.opt.row]).toBe(c.first);
      ctl.press('up');
      expect(ctl.S.opt.row).toBe(at - 1);
      page!.render();
      headings()[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(ctl.S.opt.row).toBe(at - 1);
      expect(ctl.S.opt.zone).toBe('rows');
    });
  }

  it('HUD, Audio, Voice and chat, Launcher and Mobile carry no heading; the Theme panel keeps its own two', () => {
    const { options } = boot({ touch: true });
    for (const id of ['hud', 'audio', 'voice', 'launcher', 'mobile']) {
      expect(cat(options, id).rows.filter((r) => r.section !== undefined), id).toEqual([]);
    }
    expect(options.panel?.('theme')?.rows.filter((r) => r.section !== undefined).map((r) => r.section)).toEqual(['Theme', 'Background picture']);
  });
});

describe('LUI-2: a tab whose card rows are absent keeps its rows and headings', () => {
  const EMPTY = [
    { tab: 'voice', groups: ['communication'], rows: ['mic-on', 'mic-device', 'HEADSET_CONTROLLER', 'profanity-filter', 'streamer-mode'], more: [] as readonly (readonly [string, string])[] },
    // No Brightness: the Picture heading sits above the group's next row, Brightness per map.
    { tab: 'video', groups: ['display', 'console'], rows: VIDEO.filter((id) => !['BRIGHTNESS', 'ScreenOriginX', 'ScreenOriginY', 'BOBBING_1ST_PERSON'].includes(id)),
      more: [['shadows', 'Quality'], ['graphics-backend', 'Renderer'], ['map-brightness-list', 'Picture'], [TEXTURE_PACK_ROW, TEXTURES_SECTION]] as readonly (readonly [string, string])[] },
  ];
  for (const c of EMPTY) {
    it(`${c.tab} with no ${c.groups.join(' or ')} card rows: the other rows, in order, with the tab headings`, () => {
      for (const g of c.groups) empty.groups.add(g);
      const { ctl, options } = boot();
      expect(ids(options, c.tab)).toEqual([...c.rows]);
      expect(cat(options, c.tab).rows.filter((r) => r.section !== undefined).map((r) => [r.id, r.section])).toEqual(c.more.map(([id, h]) => [id, h]));
      ctl.doAct(`opt:${c.tab}`);
      page!.render();
      expect(headings().map((h) => h.textContent)).toEqual(c.more.map(([, h]) => h));
    });
  }
});
