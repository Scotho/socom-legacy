// @vitest-environment jsdom
/**
 * LATER 1795 SETTINGS-IMPORT-EXPORT (the owner, 2026-11-29; product track, a browser adaptation): Options > System (the
 * launcher family's tab, its label renamed from App, its id kept) carries Export settings and Import settings; each pushes
 * its panel -- Export's checkboxes all On, Generate saving the checked ones; Import's file chosen, then only its
 * categories, all On, Apply writing the checked ones; leaving a panel writes nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConsoleController, type Host } from '../../src/console/grammar';
import { liveOptions, type LiveOptions } from '../../src/console/adapters/options';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { createState, optRowsNow, SETTINGS_EXPORT_ROW, SETTINGS_IMPORT_ROW, type Adapters } from '../../src/console/state';
import {
  XFER_IN_APPLY_ROW, XFER_IN_CHOOSE_ROW, XFER_IN_PREFIX, XFER_OUT_GENERATE_ROW, XFER_OUT_MODS_ROW, XFER_OUT_PREFIX, CHOOSE_NEEDS_CLICK,
  type TransferFiles,
} from '../../src/console/settingsTransferPanel';
import { TRANSFER_CATEGORIES } from '../../src/settingsTransfer';
import type { OptionStore } from '../../src/modern/settings/store';
import { detailsHidden, resetStreamerCache, streamerModeOn } from '../../src/streamerMode';
import { clanTagsShown, resetClanTagsCache } from '../../src/clanTagOption';

const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };
const card = (): OptionStore => {
  const v = new Map<string, number>([['BOBBING_1ST_PERSON', 1]]);
  const t = new Map<string, number>([['MUSIC_VOLUME', 0.5]]);
  return { usable: () => true, valve: (n) => v.get(n), tuner: (n) => t.get(n), setValve: (n, x) => { v.set(n, x); return true; }, setTuner: (n, x) => { t.set(n, x); return true; } };
};

let live: LiveOptions[] = [];
beforeEach(() => { localStorage.clear(); });
afterEach(() => { for (const o of live.splice(0)) o.dispose(); localStorage.clear(); });

function rig(picked: Awaited<ReturnType<TransferFiles['choose']>> = null) {
  const saved: { name: string; text: string }[] = [];
  const files: TransferFiles = { download: (name, text) => { saved.push({ name, text }); return true; }, choose: vi.fn(async () => picked) };
  const store = card();
  const options = liveOptions(() => {}, { store, signedIn: () => false, pads: () => [], files, settingKeys: () => Object.keys(localStorage) });
  live.push(options);
  return { options, saved, files, store };
}
const valueOf = (o: LiveOptions, id: string): number => o.value(id);

describe('LATER 1795: Options > System', () => {
  it('review F1: an imported Streamer mode and clan tags are in force at once in this tab (no reload)', async () => {
    resetStreamerCache(); resetClanTagsCache();
    expect(streamerModeOn()).toBe(false);                      // read and kept before the import
    expect(clanTagsShown()).toBe(true);
    const text = JSON.stringify({ format: 's2u-settings', version: 1, exportedAt: '', categories: {
      communication: { browser: { 's2u.viewer.streamer.on': 'on', 's2u.viewer.streamer.details': 'hidden' } },
      display: { browser: { 's2u.viewer.clanTagsInLabels': 'hidden' } },
    } });
    const { options } = rig({ name: 's.json', text });
    await options.action(XFER_IN_CHOOSE_ROW);
    await options.action(XFER_IN_APPLY_ROW);
    expect(streamerModeOn()).toBe(true);
    expect(detailsHidden()).toBe(true);
    expect(clanTagsShown()).toBe(false);
    resetStreamerCache(); resetClanTagsCache();
  });

  it("review F7: the two rows are the launcher's only -- the in-match overlay leaves them out", () => {
    const { options } = rig();
    const rows = options.categories().find((c) => c.id === 'system')?.rows ?? [];
    expect(rows.find((r) => r.id === SETTINGS_EXPORT_ROW)?.launcherOnly).toBe(true);
    expect(rows.find((r) => r.id === SETTINGS_IMPORT_ROW)?.launcherOnly).toBe(true);
  });

  it("review F6: after Apply shrinks the panel, the pad's next press is on a row that exists", async () => {
    const text = JSON.stringify({ format: 's2u-settings', version: 1, exportedAt: '', categories: { system: { browser: { 's2u.console.v1.skipMenu': '1' } } } });
    const { options } = rig({ name: 'a.json', text });
    const A: Adapters = { ...sampleAdapters(), options };
    const S = createState(A);
    const c = new ConsoleController(S, A, { render: vi.fn(), announce: vi.fn(), fit: vi.fn() });
    c.doAct('opt:system');   // LUI-2: System (was the tab id app)
    S.opt.zone = 'rows'; S.opt.row = optRowsNow(S, A).findIndex((r) => r.id === SETTINGS_IMPORT_ROW);
    c.press('cross');                                           // the panel pushed
    await options.action(XFER_IN_CHOOSE_ROW);
    S.opt.row = optRowsNow(S, A).findIndex((r) => r.id === XFER_IN_APPLY_ROW);
    await options.action(XFER_IN_APPLY_ROW);                    // the panel is now Choose file + Last import
    c.press('up');
    expect(optRowsNow(S, A)[S.opt.row]).toBeDefined();
    await flush();
  });

  it('the System tab of the rail (LUI-2) carries Export settings and Import settings as links', () => {
    const { options } = rig();
    const sys = options.categories().find((c) => c.id === 'system');
    expect(sys?.label).toBe('System');
    const ids = sys?.rows.map((r) => r.id) ?? [];
    expect(ids).toContain(SETTINGS_EXPORT_ROW);
    expect(ids).toContain(SETTINGS_IMPORT_ROW);
    expect(sys?.rows.find((r) => r.id === SETTINGS_EXPORT_ROW)?.link).toBe(true);
  });

  it('Export: a checkbox per category, all On, says mods are not included; Generate saves the checked ones', async () => {
    localStorage.setItem('s2u.console.v1.skipMenu', '1');
    localStorage.setItem('s2u.viewer.picture', 'ps2');
    localStorage.setItem('s2u.packs.enabled.v1', '1');
    const { options, saved } = rig();
    const rows = options.panel?.('settings-export')?.rows ?? [];
    const boxes = rows.filter((r) => r.id.startsWith(XFER_OUT_PREFIX));
    expect(boxes.map((r) => r.label)).toEqual(TRANSFER_CATEGORIES.map((c) => c.label));
    for (const b of boxes) { expect(b.values).toEqual(['Off', 'On']); expect(valueOf(options, b.id)).toBe(1); }
    expect(rows.find((r) => r.id === XFER_OUT_MODS_ROW)?.label).toMatch(/Mods are not included/);
    options.set(`${XFER_OUT_PREFIX}display`, 0);
    expect(await options.action(XFER_OUT_GENERATE_ROW)).toMatch(/^Settings saved: socom2-legacy-settings-\d{4}-\d\d-\d\d\.json$/);
    const file = JSON.parse(saved[0]!.text);
    expect(file.format).toBe('s2u-settings');
    expect(Object.keys(file.categories)).not.toContain('display');
    expect(file.categories.system.browser['s2u.console.v1.skipMenu']).toBe('1');
    expect(file.categories.audio.memoryCard.tuners.MUSIC_VOLUME).toBe(0.5);
    expect(saved[0]!.text).not.toContain('s2u.packs');
    options.opened?.('settings-export');                       // opened again: every box On
    expect(valueOf(options, `${XFER_OUT_PREFIX}display`)).toBe(1);
  });

  it('Export: with nothing checked Generate is locked', () => {
    const { options } = rig();
    for (const c of TRANSFER_CATEGORIES) options.set(`${XFER_OUT_PREFIX}${c.id}`, 0);
    expect(options.panel?.('settings-export')?.rows.find((r) => r.id === XFER_OUT_GENERATE_ROW)?.locked).toBe('Check a category');
  });

  it('Import: only the file\'s categories, all On; Apply writes only the checked ones', async () => {
    const text = JSON.stringify({ format: 's2u-settings', version: 1, exportedAt: '', categories: {
      system: { browser: { 's2u.console.v1.skipMenu': '1' } }, appearance: { browser: { 's2u.console.v1.theme': '2' } },
    } });
    const { options } = rig({ name: 'mine.json', text });
    expect(options.panel?.('settings-import')?.rows.map((r) => r.id)).toEqual([XFER_IN_CHOOSE_ROW]);
    expect(await options.action(XFER_IN_CHOOSE_ROW)).toMatch(/mine\.json/);
    const rows = options.panel?.('settings-import')?.rows ?? [];
    expect(rows.filter((r) => r.id.startsWith(XFER_IN_PREFIX)).map((r) => r.id)).toEqual([`${XFER_IN_PREFIX}appearance`, `${XFER_IN_PREFIX}system`]);
    expect(valueOf(options, `${XFER_IN_PREFIX}system`)).toBe(1);
    expect(localStorage.getItem('s2u.console.v1.skipMenu')).toBeNull();          // nothing before Apply
    options.set(`${XFER_IN_PREFIX}appearance`, 0);
    expect(await options.action(XFER_IN_APPLY_ROW)).toBe('Imported 1 settings');
    expect(localStorage.getItem('s2u.console.v1.skipMenu')).toBe('1');
    expect(localStorage.getItem('s2u.console.v1.theme')).toBeNull();
  });

  it('Import: a wrong file is refused in words, and nothing is offered or written', async () => {
    const { options } = rig({ name: 'x.json', text: JSON.stringify({ format: 's2u-settings', version: 9, categories: {} }) });
    expect(await options.action(XFER_IN_CHOOSE_ROW)).toMatch(/version 9/);
    expect(options.panel?.('settings-import')?.rows.map((r) => r.id)).toEqual([XFER_IN_CHOOSE_ROW]);
    expect(options.panel?.('settings-import')?.rows[0]?.hint).toMatch(/version 9/);
  });

  it('Import: where the browser opens no picker for a pad press, the row says to click', async () => {
    const { options } = rig('click');
    expect(await options.action(XFER_IN_CHOOSE_ROW)).toBe(CHOOSE_NEEDS_CLICK);
  });

  it('Import: a chosen file left by Circle writes nothing and is forgotten when the panel opens again', async () => {
    const text = JSON.stringify({ format: 's2u-settings', version: 1, exportedAt: '', categories: { system: { browser: { 's2u.console.v1.skipMenu': '1' } } } });
    const { options } = rig({ name: 'a.json', text });
    await options.action(XFER_IN_CHOOSE_ROW);
    options.opened?.('settings-import');
    expect(options.panel?.('settings-import')?.rows.map((r) => r.id)).toEqual([XFER_IN_CHOOSE_ROW]);
    expect(localStorage.getItem('s2u.console.v1.skipMenu')).toBeNull();
  });

  it('the pad: Cross on Export settings pushes its panel (started afresh), Circle returns to the row that pushed it', async () => {
    const { options } = rig();
    const A: Adapters = { ...sampleAdapters(), options };
    const S = createState(A);
    const host: Host = { render: vi.fn(), announce: vi.fn(), fit: vi.fn() };
    const c = new ConsoleController(S, A, host);
    c.doAct('opt:system');   // LUI-2: System (was the tab id app)
    const at = optRowsNow(S, A).findIndex((r) => r.id === SETTINGS_EXPORT_ROW);
    S.opt.zone = 'rows'; S.opt.row = at;
    options.set(`${XFER_OUT_PREFIX}audio`, 0);
    c.press('cross');
    expect(S.opt.panel).toBe('settings-export');
    expect(valueOf(options, `${XFER_OUT_PREFIX}audio`)).toBe(1);   // opened afresh
    c.press('cross');                                             // the first box: a toggle, flipped by Cross
    expect(valueOf(options, `${XFER_OUT_PREFIX}display`)).toBe(0);
    c.press('circle');
    expect(S.opt.panel).toBeUndefined();
    expect(optRowsNow(S, A)[S.opt.row]?.id).toBe(SETTINGS_EXPORT_ROW);
    await flush();
  });
});
