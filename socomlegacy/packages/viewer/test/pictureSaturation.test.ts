// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Settings } from '@s2u/card';
import { EXPERIMENTAL_DEFAULTS, EXPERIMENTAL_GROUPS } from '../src/experimentalGraphics';
import { matchExperimentalOf, MATCH_EXPERIMENTAL_OFF } from '../src/picture';
import {
  observeSaturation, parseSaturation, PICTURE_SATURATION_ADAPTATION, PICTURE_SATURATION_DEFAULT, PICTURE_SATURATION_KEY,
  PICTURE_SATURATION_ROW, PICTURE_SATURATION_VALUES, readSaturation, saturationLabel, saveSaturation,
} from '../src/pictureSaturation';
import { PAGE_SETTING_KEYS, reportOnce } from '../src/pageStore';
import { liveOptions } from '../src/console/adapters/options';
import { setMapInPlay, MAP_BRIGHTNESS_ROW } from '../src/mapBrightness';
import { exportSettings, importSettings, readSettingsFile, SETTINGS_FILE_FORMAT, TRANSFER_CATEGORIES } from '../src/settingsTransfer';

/**
 * LATER 1899 PICTURE-SATURATION-SETTING (product track, a browser adaptation with no original; the owner via the main
 * controller, R151: "include saturation as a graphics setting in the launcher where sensible, using the one from the test
 * room and its ranges with the default where the game exists"): the test room's Saturation slider (`../src/experimentalGraphics`
 * :277, 0..1.6 in 0.02), at 1.00 -- the game's own picture, the renderer's experiment off -- by default.
 */
function memory(initial: Record<string, string> = {}): { data: Map<string, string>; settings: Settings } {
  const data = new Map(Object.entries(initial));
  return { data, settings: new Settings(() => ({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: (k) => { data.delete(k); } }), reportOnce(() => {})) };
}

beforeEach(() => { localStorage.clear(); setMapInPlay(null); });
afterEach(() => { localStorage.clear(); setMapInPlay(null); });

describe('LATER 1899: the setting', () => {
  it('is the test room\'s slider: 0..1.6 in 0.02 (81 values), 1.00 the default; labelled an adaptation', () => {
    const slider = EXPERIMENTAL_GROUPS.flatMap((g) => g.controls).find((c) => 'id' in c && c.id === 'saturation') as { min: number; max: number; step: number };
    expect([slider.min, slider.max, slider.step]).toEqual([0, 1.6, 0.02]);
    expect(PICTURE_SATURATION_VALUES).toHaveLength(81);
    expect(PICTURE_SATURATION_VALUES[0]).toBe(0);
    expect(PICTURE_SATURATION_VALUES.at(-1)).toBe(1.6);
    expect(PICTURE_SATURATION_VALUES[50]).toBe(1);
    expect(PICTURE_SATURATION_DEFAULT).toBe(1);
    expect(EXPERIMENTAL_DEFAULTS.saturation).toBe(1.04);                   // the test room's own default, NOT the launcher's
    expect(PICTURE_SATURATION_ADAPTATION).toMatch(/R151/);
    expect(PAGE_SETTING_KEYS).toContain(PICTURE_SATURATION_KEY);
  });

  it('an unset store reads 1.00; a bad string reads 1.00; the range clamps and the value snaps to 0.02', () => {
    expect(readSaturation(memory().settings)).toBe(1);
    for (const bad of ['', 'abc', 'NaN', 'Infinity', '1.2.3', ' ']) expect(parseSaturation(bad), bad).toBe(1);
    expect(parseSaturation(null)).toBe(1);
    expect(parseSaturation('-1')).toBe(0);
    expect(parseSaturation('9')).toBe(1.6);
    expect(parseSaturation('1.215')).toBe(1.22);
    expect(parseSaturation('1.209')).toBe(1.2);
    expect(parseSaturation('0.333')).toBe(0.34);
    expect(readSaturation(memory({ [PICTURE_SATURATION_KEY]: '1.2' }).settings)).toBe(1.2);
    expect(saturationLabel(1)).toBe('1.00');
    expect(saturationLabel(1.2)).toBe('1.20');
  });

  it('saves the snapped value in this browser and tells its observers; a stop ends it', () => {
    const m = memory();
    const heard: number[] = [];
    const off = observeSaturation((v) => heard.push(v));
    saveSaturation(1.234, m.settings);
    expect(m.data.get(PICTURE_SATURATION_KEY)).toBe('1.24');
    expect(readSaturation(m.settings)).toBe(1.24);
    saveSaturation(9, m.settings);
    expect(m.data.get(PICTURE_SATURATION_KEY)).toBe('1.60');
    off();
    saveSaturation(0.5, m.settings);
    expect(heard).toEqual([1.24, 1.6]);
  });

  it('a storage event for the key (another tab, an import) is heard as the stored value', () => {
    const heard: number[] = [];
    const off = observeSaturation((v) => heard.push(v));
    localStorage.setItem(PICTURE_SATURATION_KEY, '0.8');
    window.dispatchEvent(new StorageEvent('storage', { key: PICTURE_SATURATION_KEY }));
    window.dispatchEvent(new StorageEvent('storage', { key: 's2u.viewer.other' }));
    off();
    window.dispatchEvent(new StorageEvent('storage', { key: PICTURE_SATURATION_KEY }));
    expect(heard).toEqual([0.8]);
  });

  it('the review fold (Codex F1): storage cleared in another tab (a storage event with key null) is heard as the stored value', () => {
    const heard: number[] = [];
    const off = observeSaturation((v) => heard.push(v));
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    off();
    expect(heard).toEqual([1]);
  });

  it('the review fold (F3): a save the store refuses tells no observer, so a match never shows a value not kept', () => {
    const heard: number[] = [];
    const off = observeSaturation((v) => heard.push(v));
    saveSaturation(1.2, { set: () => { throw new Error('quota'); } });
    off();
    expect(heard).toEqual([]);
  });
});

describe('LATER 1899: the match\'s renderer settings', () => {
  it('at exactly 1.00 the off settings themselves -- the renderer\'s experiment stays off', () => {
    expect(matchExperimentalOf(1)).toBe(MATCH_EXPERIMENTAL_OFF);
    expect(matchExperimentalOf(PICTURE_SATURATION_DEFAULT)).toBe(MATCH_EXPERIMENTAL_OFF);
    expect(MATCH_EXPERIMENTAL_OFF.enabled).toBe(false);
  });

  it('another value: the experiment on with the grade alone -- exposure 0, contrast 1, the saturation; every other group off', () => {
    const s = matchExperimentalOf(1.2);
    expect(s).not.toBe(MATCH_EXPERIMENTAL_OFF);
    expect(s).toMatchObject({ enabled: true, grade: true, exposure: 0, contrast: 1, saturation: 1.2 });
    expect(s).toMatchObject({
      worldAnisotropy: false, worldTrilinear: false, worldLodBias: false, fxaa: false, resolveFiltering: false,
      sharpen: false, renderScale: 1, localTexturePack: null, hdPack: false, hudSampling: false, menuSampling: false,
      bloom: false, textureBias: false, detailAdjust: false, characterLight: false, highlightRollOff: false,
      whiteBalance: false, toneBalance: false, bloomTint: false,
    });
    // every boolean switch but the two named on is off
    const on = Object.entries(s).filter(([, v]) => v === true).map(([k]) => k).sort();
    expect(on).toEqual(['enabled', 'grade']);
    expect(matchExperimentalOf(0).saturation).toBe(0);
  });

  it('the match hands its renderer the setting\'s settings and follows a change (the source)', () => {
    const src = readFileSync(resolve(import.meta.dirname, '../src/matchMount.ts'), 'utf8');
    expect(src).toMatch(/renderer\?\.setExperimental\?\.\(matchExperimentalOf\(readSaturation\(\)\)\);/);
    expect(src).toMatch(/const offSaturation = observeSaturation\(/);
    expect(src).toMatch(/offSaturation\(\);/);
    // the review fold (F2): a live change hands the renderer its settings alone, never the whole picture's setup (fit and all)
    expect(src).toMatch(/const offSaturation = observeSaturation\(\(\) => \{ if \(!gone\) renderer\?\.setExperimental\?\.\(matchExperimentalOf\(readSaturation\(\)\)\); \}\);/);
    // the stale "off under both" invariant is said for 1.00 alone
    expect(src).not.toMatch(/so the experimental renderer is off under both\./);
  });
});

describe('LATER 1899: the launcher\'s Display row', () => {
  const make = () => liveOptions(() => {}, { signedIn: () => false, pads: () => [], touch: () => false });
  const display = (o: ReturnType<typeof make>) => o.categories().find((c) => c.id === 'video')!.rows;   // LUI-2: the Video tab

  it("after BRIGHTNESS and Brightness per map: 81 values shown as 1.00, the default at 1.00, saved here and read back", () => {
    const o = make();
    const ids = display(o).map((r) => r.id);
    expect(ids.indexOf(PICTURE_SATURATION_ROW)).toBe(ids.indexOf('map-brightness-list') + 1);   // LUI-2: the plan order, after Brightness per map
    expect(ids.indexOf('map-brightness-list')).toBe(ids.indexOf('BRIGHTNESS') + 1);
    const row = display(o).find((r) => r.id === PICTURE_SATURATION_ROW)!;
    expect(row.label).toBe('Saturation');
    const values = row.values ?? [];
    expect(values).toHaveLength(81);
    expect(values[0]).toBe('0.00');
    expect(values[50]).toBe('1.00');
    expect(values.at(-1)).toBe('1.60');
    expect(row.def).toBe(50);
    expect(row.locked).toBeUndefined();
    expect(row.about).toMatch(/1\.00/);
    expect(row.about).toMatch(/A browser option, not part of the game\./);
    expect(row.note).toBe('Saved to this browser. Applies now.');
    expect(o.value(PICTURE_SATURATION_ROW)).toBe(50);
    o.set(PICTURE_SATURATION_ROW, 60);
    expect(localStorage.getItem(PICTURE_SATURATION_KEY)).toBe('1.20');
    expect(readSaturation()).toBe(1.2);
    expect(o.value(PICTURE_SATURATION_ROW)).toBe(60);
    o.reset(PICTURE_SATURATION_ROW);
    expect(readSaturation()).toBe(1);
    o.dispose();
  });

  it('after the map\'s brightness row while a map is in play', () => {
    setMapInPlay('frost');
    const o = make();
    const ids = display(o).map((r) => r.id);
    expect(ids.indexOf(MAP_BRIGHTNESS_ROW)).toBe(ids.indexOf('BRIGHTNESS') + 1);
    expect(ids.indexOf(PICTURE_SATURATION_ROW)).toBe(ids.indexOf('BRIGHTNESS') + 3);   // LUI-2: Brightness on this map, Brightness per map, then Saturation
    o.dispose();
  });
});

describe('LATER 1899: settings export and import', () => {
  const deps = (seed: Record<string, string>) => {
    const m = memory(seed);
    return { settings: m.settings, keys: () => [...m.data.keys()], card: null, data: m.data };
  };
  it('the key travels in Display only', () => {
    const f = exportSettings(deps({ [PICTURE_SATURATION_KEY]: '1.20' }), TRANSFER_CATEGORIES.map((c) => c.id));
    expect(f.categories.display?.browser?.[PICTURE_SATURATION_KEY]).toBe('1.20');
    for (const c of TRANSFER_CATEGORIES.filter((x) => x.id !== 'display')) expect(f.categories[c.id]?.browser?.[PICTURE_SATURATION_KEY], c.id).toBeUndefined();
    const to = deps({});
    const report = importSettings(to, f, ['display']);
    expect(report.written).toContain(PICTURE_SATURATION_KEY);
    expect(to.data.get(PICTURE_SATURATION_KEY)).toBe('1.20');
  });
  it('a value off the range is clamped and snapped as the setting reads it; one that is not a number is refused', () => {
    for (const [given, written] of [['9', '1.60'], ['-1', '0.00'], ['1.215', '1.22']] as const) {
      const file = { format: SETTINGS_FILE_FORMAT, version: 1, exportedAt: 'x', categories: { display: { browser: { [PICTURE_SATURATION_KEY]: given } } } };
      const r = readSettingsFile(JSON.stringify(file));
      if (!r.ok) throw new Error(r.error);
      const to = deps({});
      importSettings(to, r.file, ['display']);
      expect(to.data.get(PICTURE_SATURATION_KEY), given).toBe(written);
    }
    const file = { format: SETTINGS_FILE_FORMAT, version: 1, exportedAt: 'x', categories: { display: { browser: { [PICTURE_SATURATION_KEY]: 'vivid' } } } };
    const r = readSettingsFile(JSON.stringify(file));
    if (!r.ok) throw new Error(r.error);
    const to = deps({});
    const report = importSettings(to, r.file, ['display']);
    expect(report.refused).toContain(PICTURE_SATURATION_KEY);
    expect(to.data.has(PICTURE_SATURATION_KEY)).toBe(false);
  });
});
