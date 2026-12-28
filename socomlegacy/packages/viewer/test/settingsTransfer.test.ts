/**
 * LATER 1795 SETTINGS-IMPORT-EXPORT (the owner, 2026-11-29; product track, a browser adaptation with no original):
 * Options > System's Export settings / Import settings -- the file's shape per category, the round trip, the categories
 * left unchecked untouched, the mods (and every key that is not a setting) left out, a malformed file refused.
 */
import { describe, expect, it } from 'vitest';
import { Settings } from '@s2u/card';
import type { OptionStore } from '../src/modern/settings/store';
import {
  SETTINGS_FILE_FORMAT, SETTINGS_FILE_VERSION, TRANSFER_CATEGORIES, exportSettings, importSettings, readSettingsFile,
  settingsFileText, armoryRecord, type TransferCategoryId, type TransferDeps,
} from '../src/settingsTransfer';
import { parseProfile } from '../src/armory';
import {
  PROFANITY_FILTER_DEFAULT_ADAPTATION, PROFANITY_FILTER_KEY, PROFANITY_FILTER_VALUES, readProfanityFilter, saveProfanityFilter,
} from '../src/profanityFilter';

const ALL = TRANSFER_CATEGORIES.map((c) => c.id);

function memory(seed: Record<string, string> = {}): { data: Map<string, string>; settings: Settings; keys: () => string[] } {
  const data = new Map(Object.entries(seed));
  const settings = new Settings(() => ({
    getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, String(v)); }, removeItem: (k: string) => { data.delete(k); },
  }), () => undefined);
  return { data, settings, keys: () => [...data.keys()] };
}

function card(valves: Record<string, number> = {}, tuners: Record<string, number> = {}): OptionStore & { valves: Map<string, number>; tuners: Map<string, number>; layout: number[] } {
  const v = new Map(Object.entries(valves));
  const t = new Map(Object.entries(tuners));
  const layout: number[] = [];
  return {
    valves: v, tuners: t, layout,
    usable: () => true,
    valve: (n) => v.get(n), tuner: (n) => t.get(n),
    setValve: (n, x) => { v.set(n, x); return true; },
    setTuner: (n, x) => { t.set(n, x); return true; },
    setStickPreset: (x) => { v.set('stick_preset', x); return true; },
    setControllerLayout: (x) => { layout.push(x); v.set('SelectedControllerConfig', x); return true; },
  };
}

const PAD = 's2u.startup.v1.pad.["Xbox Controller","standard",17,4]';
const PAD_EXTRAS = 's2u.startup.v1.pad.extras.["Xbox Controller","standard",17,4]';
const ARMORY_SEAL = 's2u.armory.v1.MP2.seal';
const ARMORY_TERR = 's2u.armory.v1.MP2.terrorist';
const PROFILE = JSON.stringify({ version: 1, bindings: [1, 0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], deadZone: 0.2, crouch: -1, prone: -1 });

/** A browser with one value under every category, plus keys that are never settings. */
const SEED: Record<string, string> = {
  's2u.viewer.video2': JSON.stringify({ preset: 'auto', overlay: 'off' }),
  's2u.viewer.picture': 'ps2', 's2u.viewer.shape': '4:3', 's2u.viewer.detailDistance': '3', 's2u.viewer.nameTags': 'original',
  's2u.viewer.clanTagsInLabels': 'hidden', 's2u.viewer.rangeReadout': 'on', 's2u.viewer.joinLeaveLine': 'off', 's2u.viewer.roundScore': 'off', 's2u.viewer.showFps': '1',
  's2u.viewer.graphicsBackend': 'webgl2', 's2u.viewer.glowScale': 'half', 's2u.viewer.mapBrightness': JSON.stringify({ 'MP2.ZAR': 125, 'MP7.ZAR': 60 }),
  's2u.viewer.ambienceVolume': '70', 's2u.viewer.volume': '0.4', 's2u.viewer.muted': '1',
  's2u.startup.v1.stanceMode': 'separate', 's2u.startup.v1.pad.overlay': '17', 's2u.startup.v1.controllerLabels': 'xbox',
  's2u.startup.v1.pad.selection': 'auto', [PAD]: PROFILE, [PAD_EXTRAS]: JSON.stringify({ version: 1, doubles: [{ button: 18, action: 'jump' }], combos: [] }),
  's2u.viewer.mouseLook': JSON.stringify({ mouse: 'raw', sensitivity: 1.5, pitchRatio: 'game', invertPitch: true }),
  's2u.startup.v1.mic.enabled': 'off', 's2u.viewer.streamer.on': 'on', 's2u.viewer.streamer.details': 'hidden',
  's2u.console.v1.theme': '3', 's2u.console.v1.clock': '1', 's2u.console.v1.uiscale': '2', 's2u.console.v1.sounds': '0',
  's2u.console.v1.skipMenu': '1',
  [ARMORY_SEAL]: JSON.stringify({ charSet: 2, items: [3, 7, 0, 11, 12], valid: true }),
  [ARMORY_TERR]: JSON.stringify({ charSet: 6, items: [21, 4, 9, 0, 0], valid: false }),
  // never in a file: mods, the account, the disc, the player's name, a device id, diagnostics
  's2u.packs.enabled.v1': '1', 's2u.packs.models.v1': '1', 's2u.testroom.mods.v1': '1', 's2u.hdTexturePack': 'x',
  's2u.console.agreement.v1': '1', 's2u.mp.name': 'someone', 's2u.startup.v1.mic': 'device-id-abc',
  's2u.card.v1.slot1': '{}', 's2u.xboxDiagnostics.current.v1': '{}', 's2u-forge-layout': '{}',
};
const VALVES = { BOBBING_1ST_PERSON: 1, AutoAim: 0, INVERT_PITCH_CONTROLLER: 1, STEREO_CONTROLLER: 1, EnableExternalWhispers: 0, stick_preset: 3, ScreenOriginX: 40, SelectedControllerConfig: 2, VoiceMask: 1 };
const TUNERS = { BRIGHTNESS: 0.5, MUSIC_VOLUME: 0.25, STICK_SENSITIVITY: 0.6, HEADSET_CONTROLLER: 0.75 };

function deps(seed = SEED, c = card(VALVES, TUNERS)): TransferDeps & { data: Map<string, string>; c: ReturnType<typeof card> } {
  const m = memory(seed);
  return { settings: m.settings, keys: m.keys, card: c, data: m.data, c };
}

describe('LATER 1795: settings export', () => {
  it('writes a versioned file of the checked categories, each value under its category', () => {
    const f = exportSettings(deps(), ALL, new Date('2026-11-29T06:00:00Z'));
    expect(f.format).toBe(SETTINGS_FILE_FORMAT);
    expect(f.version).toBe(SETTINGS_FILE_VERSION);
    expect(f.exportedAt).toBe('2026-11-29T06:00:00.000Z');
    expect(Object.keys(f.categories).sort()).toEqual([...ALL].sort());
    const c = f.categories;
    expect(c.display?.browser?.['s2u.viewer.picture']).toBe('ps2');
    expect(c.display?.browser?.['s2u.viewer.video2']).toEqual({ preset: 'auto', overlay: 'off' });   // JSON kept readable
    expect(c.display?.memoryCard?.tuners?.BRIGHTNESS).toBe(0.5);
    expect(c.display?.browser?.['s2u.viewer.mapBrightness']).toEqual({ 'MP2.ZAR': 125, 'MP7.ZAR': 60 });   // LATER 1666
    expect(c.display?.memoryCard?.valves?.BOBBING_1ST_PERSON).toBe(1);
    expect(c.display?.memoryCard?.valves?.ScreenOriginX).toBe(40);
    expect(c.audio?.browser?.['s2u.viewer.ambienceVolume']).toBe('70');
    expect(c.audio?.memoryCard?.tuners?.MUSIC_VOLUME).toBe(0.25);
    expect(c.audio?.memoryCard?.valves?.STEREO_CONTROLLER).toBe(1);
    expect(c.controls?.browser?.[PAD]).toEqual(JSON.parse(PROFILE));
    expect(c.controls?.browser?.[PAD_EXTRAS]).toBeDefined();
    expect(c.controls?.browser?.['s2u.startup.v1.stanceMode']).toBe('separate');
    expect(c.controls?.memoryCard?.valves?.SelectedControllerConfig).toBe(2);
    expect(c.controls?.memoryCard?.valves?.stick_preset).toBe(3);
    expect(c.controls?.memoryCard?.tuners?.STICK_SENSITIVITY).toBe(0.6);
    expect(c.communication?.browser?.['s2u.viewer.streamer.on']).toBe('on');
    expect(c.audio?.memoryCard?.tuners?.HEADSET_CONTROLLER).toBe(0.75);
    expect(c.communication?.memoryCard?.valves?.EnableExternalWhispers).toBe(0);
    expect(c.appearance?.browser?.['s2u.console.v1.theme']).toBe('3');
    expect(c.system?.browser?.['s2u.console.v1.skipMenu']).toBe('1');
    expect(c.voice).toEqual({ memoryCard: { valves: { VoiceMask: 1 } } });
    expect(c.loadouts?.browser?.[ARMORY_SEAL]).toEqual({ charSet: 2, items: [3, 7, 0, 11, 12], valid: true });
    expect(c.loadouts?.browser?.[ARMORY_TERR]).toEqual({ charSet: 6, items: [21, 4, 9, 0, 0], valid: false });
    expect(c.loadouts?.memoryCard).toBeUndefined();
  });

  it("the owner's fold: Voice modulation and Armory loadouts are categories of their own, each its own checkbox", () => {
    const ids = TRANSFER_CATEGORIES.map((c) => c.id);
    expect(ids).toContain('voice');
    expect(ids).toContain('loadouts');
    const f = exportSettings(deps(), ['voice']);
    expect(Object.keys(f.categories)).toEqual(['voice']);
    expect(settingsFileText(f)).not.toContain('s2u.armory');
    for (const other of ALL.filter((id) => id !== 'voice')) expect(JSON.stringify(exportSettings(deps(), [other]).categories)).not.toContain('VoiceMask');
    for (const other of ALL.filter((id) => id !== 'loadouts')) expect(JSON.stringify(exportSettings(deps(), [other]).categories)).not.toContain('s2u.armory');
  });

  it('leaves out every category not checked', () => {
    const f = exportSettings(deps(), ['audio']);
    expect(Object.keys(f.categories)).toEqual(['audio']);
  });

  it('never carries mods, the account, the player\'s name, a device id, the disc or diagnostics', () => {
    const text = settingsFileText(exportSettings(deps(), ALL));
    for (const k of ['s2u.packs', 's2u.testroom.mods', 's2u.hdTexturePack', 'agreement', 's2u.mp.name', 'someone', 'device-id-abc', 's2u.card.v1', 'xboxDiagnostics', 's2u-forge']) {
      expect(text).not.toContain(k);
    }
  });

  it('is human-readable JSON', () => {
    const text = settingsFileText(exportSettings(deps(), ['system']));
    expect(text).toContain('\n  "format": "s2u-settings"');
  });
});

describe('LATER 1795: settings import', () => {
  it('review F3: an install holding only the v1 video value exports and restores it', () => {
    const from = deps({ 's2u.viewer.video': JSON.stringify({ renderScale: 'performance', shadows: false }) }, card());
    const f = exportSettings(from, ['display']);
    expect(f.categories.display?.browser?.['s2u.viewer.video']).toEqual({ renderScale: 'performance', shadows: false });
    const to = deps({}, card());
    importSettings(to, f, ['display']);
    expect(to.data.get('s2u.viewer.video')).toBe(JSON.stringify({ renderScale: 'performance', shadows: false }));
  });

  it('review F4: a pad profile the reader repairs (a menu button unbound) is taken, written as the reader reads it', () => {
    // Cross (0) bound nowhere: valid to parseController, which repairs the menu binding on read
    const repaired = { version: 1, bindings: [-1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], deadZone: 0.1, crouch: -1, prone: -1 };
    const file = { format: SETTINGS_FILE_FORMAT, version: 1, exportedAt: 'x', categories: { controls: { browser: { [PAD]: repaired } } } };
    const r = readSettingsFile(JSON.stringify(file));
    if (!r.ok) throw new Error(r.error);
    const to = deps({}, card());
    const report = importSettings(to, r.file, ['controls']);
    expect(report.refused).toEqual([]);
    const written = JSON.parse(to.data.get(PAD) ?? 'null');
    expect(written.deadZone).toBe(0.1);
    expect(written.bindings).toHaveLength(16);
  });

  it("lists the keys it wrote (the page tells this tab's readers of each)", () => {
    const file = { format: SETTINGS_FILE_FORMAT, version: 1, exportedAt: 'x', categories: { system: { browser: { 's2u.console.v1.skipMenu': '1' } } } };
    const r = readSettingsFile(JSON.stringify(file));
    if (!r.ok) throw new Error(r.error);
    expect(importSettings(deps({}, card()), r.file, ['system']).written).toEqual(['s2u.console.v1.skipMenu']);
  });

  it('round trip: an export imported into an empty browser and card restores every value', () => {
    const from = deps();
    const text = settingsFileText(exportSettings(from, ALL));
    const to = deps({}, card());
    const r = readSettingsFile(text);
    if (!r.ok) throw new Error(r.error);
    expect([...r.categories].sort()).toEqual([...ALL].sort());
    const report = importSettings(to, r.file, ALL);
    expect(report.refused).toEqual([]);
    expect(report.ignored).toEqual([]);
    for (const [k, v] of from.data) {
      if (exportedKey(k)) expect(to.data.get(k), k).toBe(v);
    }
    for (const [n, v] of Object.entries(VALVES)) expect(to.c.valves.get(n), n).toBe(v);
    for (const [n, v] of Object.entries(TUNERS)) expect(to.c.tuners.get(n), n).toBe(Math.fround(v));
    expect(to.c.layout).toEqual([2]);
  });

  it('writes only the checked categories; the others are untouched', () => {
    const text = settingsFileText(exportSettings(deps(), ALL));
    const before = { 's2u.viewer.picture': 'modern', 's2u.console.v1.theme': '1' };
    const to = deps(before, card({ BOBBING_1ST_PERSON: 0 }, { MUSIC_VOLUME: 0.9 }));
    const r = readSettingsFile(text);
    if (!r.ok) throw new Error(r.error);
    importSettings(to, r.file, ['system', 'controls']);
    expect(to.data.get('s2u.viewer.picture')).toBe('modern');
    expect(to.data.get('s2u.console.v1.theme')).toBe('1');
    expect(to.c.valves.get('BOBBING_1ST_PERSON')).toBe(0);
    expect(to.c.tuners.get('MUSIC_VOLUME')).toBe(0.9);
    expect(to.data.get('s2u.console.v1.skipMenu')).toBe('1');
    expect(to.data.get('s2u.startup.v1.stanceMode')).toBe('separate');
    // review F3 of the owner's fold: Voice modulation and the loadouts unchecked, so left unset
    expect(to.c.valves.has('VoiceMask')).toBe(false);
    expect([...to.data.keys()].filter((k) => k.startsWith('s2u.armory.'))).toEqual([]);
  });

  it('ignores and lists a key no category owns -- a mod\'s included -- and writes nothing for it', () => {
    const file = { format: SETTINGS_FILE_FORMAT, version: 1, exportedAt: 'x', categories: {
      system: { browser: { 's2u.console.v1.skipMenu': '1', 's2u.packs.enabled.v1': '1', 'evil.key': 'x' } },
      mods: { browser: { 's2u.testroom.mods.v1': '1' } },
    } };
    const r = readSettingsFile(JSON.stringify(file));
    if (!r.ok) throw new Error(r.error);
    expect(r.categories).toEqual(['system']);
    expect(r.unknownCategories).toEqual(['mods']);
    const to = deps({}, card());
    const report = importSettings(to, r.file, ALL);
    expect(report.ignored.sort()).toEqual(['evil.key', 's2u.packs.enabled.v1']);
    expect(to.data.has('s2u.packs.enabled.v1')).toBe(false);
    expect(to.data.has('s2u.testroom.mods.v1')).toBe(false);
    expect(to.data.get('s2u.console.v1.skipMenu')).toBe('1');
  });

  it('refuses a value its setting would not take, and lists it; the rest is written', () => {
    const file = { format: SETTINGS_FILE_FORMAT, version: 1, exportedAt: 'x', categories: {
      display: { browser: { 's2u.viewer.picture': 'experimental', 's2u.viewer.shape': '4:3', 's2u.viewer.detailDistance': '9' }, memoryCard: { valves: {}, tuners: { BRIGHTNESS: 99 } } },
      controls: { browser: { [PAD]: { version: 1, bindings: [1, 1] } }, memoryCard: { tuners: { STICK_SENSITIVITY: 4 } } },
    } };
    const r = readSettingsFile(JSON.stringify(file));
    if (!r.ok) throw new Error(r.error);
    const to = deps({}, card());
    const report = importSettings(to, r.file, ALL);
    expect(report.refused.sort()).toEqual(['BRIGHTNESS', PAD, 's2u.viewer.picture', 'STICK_SENSITIVITY'].sort());
    expect(to.data.get('s2u.viewer.shape')).toBe('4:3');
    expect(to.data.get('s2u.viewer.detailDistance')).toBe('4');        // clamped, as the slider's reader clamps
    expect(to.data.has('s2u.viewer.picture')).toBe(false);
    expect(to.c.tuners.has('BRIGHTNESS')).toBe(false);
  });

  it("the owner's fold: a loadout its reader would not take, an odd loadout key and a VoiceMask not 0 or 1 are refused or ignored", () => {
    const file = { format: SETTINGS_FILE_FORMAT, version: 1, exportedAt: 'x', categories: {
      voice: { memoryCard: { valves: { VoiceMask: 2 } } },
      loadouts: { browser: {
        's2u.armory.v1.MP3.seal': { charSet: 1, items: [1, 2] },
        's2u.armory.v1.MP3.terrorist': { charSet: 5, items: [1, 2, 3, 4, 5], valid: true },
        's2u.armory.v1.MP3.other': { charSet: 5, items: [1, 2, 3, 4, 5] },
        's2u.armory.v1.MY-MAP_2.seal': { charSet: 1, items: [1, 2, 3, 4, 5], valid: true },   // review F2: a dash in the stem
      } },
    } };
    const r = readSettingsFile(JSON.stringify(file));
    if (!r.ok) throw new Error(r.error);
    const to = deps({}, card());
    const report = importSettings(to, r.file, ALL);
    expect(report.refused.sort()).toEqual(['VoiceMask', 's2u.armory.v1.MP3.seal'].sort());
    expect(report.ignored).toEqual(['s2u.armory.v1.MP3.other']);
    expect(to.c.valves.has('VoiceMask')).toBe(false);
    expect(JSON.parse(to.data.get('s2u.armory.v1.MP3.terrorist') ?? 'null')).toEqual({ charSet: 5, items: [1, 2, 3, 4, 5], valid: true });
    expect(to.data.has('s2u.armory.v1.MP3.seal')).toBe(false);
    expect(to.data.has('s2u.armory.v1.MY-MAP_2.seal')).toBe(true);
  });

  it("armoryRecord gives the armory reader's own answer on every shape", () => {
    const cases = [
      { charSet: 2, items: [3, 7, 0, 11, 12], valid: true }, { charSet: 2, items: [3, 7, 0, 11, 12] }, { charSet: 2, items: [3, 7, 0, 11, 12], valid: 'yes' },
      { charSet: 2.5, items: [1, 2, 3, 4, 5] }, { charSet: 2, items: [1, 2, 3, 4] }, { charSet: 2, items: [1, 2, 3, 4, 5.5] }, { items: [1, 2, 3, 4, 5] },
      { charSet: 2, items: 'x' }, [], null, 'text', 4,
    ];
    for (const c of cases) {
      const raw = JSON.stringify(c);
      const p = parseProfile(raw);
      expect(armoryRecord(raw), raw).toBe(p ? JSON.stringify(p) : null);
    }
    expect(armoryRecord('{not json')).toBe(parseProfile('{not json'));
  });

  it('HS-080: a day version\'s own brightness goes with the settings, its 100% too', () => {
    const file = { format: SETTINGS_FILE_FORMAT, version: 1, exportedAt: 'x', categories: { display: { browser: { 's2u.viewer.mapBrightness': { MP5: 130, 'MP5-day': 100 } } } } };
    const r = readSettingsFile(JSON.stringify(file));
    if (!r.ok) throw new Error(r.error);
    const to = deps({}, card());
    importSettings(to, r.file, ['display']);
    expect(JSON.parse(to.data.get('s2u.viewer.mapBrightness') ?? 'null')).toEqual({ MP5: 130, 'MP5-day': 100 });
  });

  it("LATER 1666: a map brightness off the reader's steps is dropped, the rest written", () => {
    const file = { format: SETTINGS_FILE_FORMAT, version: 1, exportedAt: 'x', categories: { display: { browser: { 's2u.viewer.mapBrightness': { 'MP2.ZAR': 125, 'MP3.ZAR': 123, 'MP4.ZAR': 'x' } } } } };
    const r = readSettingsFile(JSON.stringify(file));
    if (!r.ok) throw new Error(r.error);
    const to = deps({}, card());
    importSettings(to, r.file, ['display']);
    expect(JSON.parse(to.data.get('s2u.viewer.mapBrightness') ?? 'null')).toEqual({ 'MP2.ZAR': 125 });
  });

  it('refuses a file that is not JSON, not ours, or of another version, with a clear message', () => {
    expect(readSettingsFile('not json')).toEqual({ ok: false, error: expect.stringMatching(/not a settings file/i) });
    expect(readSettingsFile(JSON.stringify({ format: 'other', version: 1, categories: {} }))).toEqual({ ok: false, error: expect.stringMatching(/not a SOCOM II Legacy settings file/i) });
    expect(readSettingsFile(JSON.stringify({ format: SETTINGS_FILE_FORMAT, version: 2, categories: {} }))).toEqual({ ok: false, error: expect.stringMatching(/version 2/) });
    expect(readSettingsFile(JSON.stringify({ format: SETTINGS_FILE_FORMAT, version: 1, categories: [] }))).toEqual({ ok: false, error: expect.stringMatching(/no settings/i) });
  });

  it('a card that cannot be written refuses its values and leaves the browser\'s written', () => {
    const text = settingsFileText(exportSettings(deps(), ['audio']));
    const broken = { ...card(), usable: () => false };
    const to = deps({}, broken);
    const r = readSettingsFile(text);
    if (!r.ok) throw new Error(r.error);
    const report = importSettings(to, r.file, ['audio']);
    expect(report.refused).toContain('MUSIC_VOLUME');
    expect(to.data.get('s2u.viewer.ambienceVolume')).toBe('70');
  });
});

/** The seed's keys a file carries (the rest are never settings). */
function exportedKey(k: string): boolean {
  return !/^s2u\.(packs|testroom\.mods|hdTexturePack|console\.agreement|mp\.name|card\.|xboxDiagnostics)|^s2u-forge|^s2u\.startup\.v1\.mic$/.test(k);
}

// the type is used in the signatures above
void (null as unknown as TransferCategoryId);

/**
 * BIND-COLUMN's review fold N1 (OT.R169; a browser adaptation): Button mapping's binds are version 2 now, and the page
 * features' binds are one record of their own (`../src/padExtras` `FEATURE_BINDS_KEY`) -- both carried by an export and
 * written back by an import, as the reader reads them; a version 1 record still imports (the reader migrates it).
 */
describe('BIND-COLUMN N1: the second column and the page features\' binds travel', () => {
  const V2 = JSON.stringify({ version: 2, second: [null, null, null, null, null, { kind: 'key', code: 'KeyF' }, ...Array(10).fill(null)],
    primaryKeys: [null, null, null, null, { kind: 'key', code: 'KeyQ' }, ...Array(11).fill(null)], notCarried: [{ button: 18, action: 'crouch' }] });
  const FEATURES = JSON.stringify({ version: 1, slots: { streamer: [null, { kind: 'key', code: 'F7' }], mic: [{ kind: 'key', code: 'KeyM', ctrl: true }, null] } });
  const FEATURE_KEY = 's2u.startup.v1.pad.extras.features';
  it('keeps a local inline clear when an older Controls file arrives before the first binding read', () => {
    const to = deps({ [FEATURE_KEY]: JSON.stringify({ version: 1, slots: { startMenu: [null, null] } }) });
    const file = exportSettings(deps({ [FEATURE_KEY]: FEATURES }), ['controls']);
    expect(importSettings(to, file, ['controls']).refused).toEqual([]);
    expect(exportSettings(to, ['controls']).categories.controls?.browser?.[FEATURE_KEY]).toMatchObject({
      slots: { startMenu: [null, null], ...JSON.parse(FEATURES).slots },
    });
  });
  it('preserves START in Controls after an older page rewrites features, and imports a later clear', () => {
    const custom = [{ kind: 'key', code: 'KeyP' }, null];
    const file = (startMenu: unknown[]) => exportSettings(deps({
      [FEATURE_KEY]: JSON.stringify({ version: 1, slots: { startMenu } }),
    }), ['controls']);
    const to = deps({}, card());
    const exported = () => exportSettings(to, ['controls']).categories.controls?.browser?.[FEATURE_KEY];
    expect(importSettings(to, file(custom), ['controls']).refused).toEqual([]);
    to.data.set(FEATURE_KEY, FEATURES);
    expect(exported()).toMatchObject({ slots: { startMenu: custom, ...JSON.parse(FEATURES).slots } });
    importSettings(to, exportSettings(deps({ [FEATURE_KEY]: FEATURES }), ['controls']), ['controls']);
    expect(exported()).toMatchObject({ slots: { startMenu: custom } });
    expect(importSettings(to, file([null, null]), ['controls']).refused).toEqual([]);
    to.data.set(FEATURE_KEY, FEATURES);
    expect(exported()).toMatchObject({ slots: { startMenu: [null, null] } });
  });
  it('a version 2 record and the feature record round-trip through export and import', () => {
    const from = deps({ ...SEED, [PAD_EXTRAS]: V2, [FEATURE_KEY]: FEATURES, 's2u.startup.v1.stanceSplit': '0.5' });   // DS3-SXS's OT.R177 split beside the binds
    const text = settingsFileText(exportSettings(from, ['controls']));
    const r = readSettingsFile(text);
    if (!r.ok) throw new Error(r.error);
    expect(r.file.categories.controls?.browser?.[PAD_EXTRAS]).toBeDefined();
    expect(r.file.categories.controls?.browser?.[FEATURE_KEY]).toBeDefined();
    const to = deps({}, card());
    const report = importSettings(to, r.file, ['controls']);
    expect(report.refused).toEqual([]);
    expect(JSON.parse(to.data.get(PAD_EXTRAS) ?? 'null')).toEqual(JSON.parse(V2));
    const f = JSON.parse(to.data.get(FEATURE_KEY) ?? 'null') as { slots: Record<string, unknown> };
    expect(f.slots.streamer).toEqual([null, { kind: 'key', code: 'F7' }]);
    expect(f.slots.mic).toEqual([{ kind: 'key', code: 'KeyM', ctrl: true }, null]);
    expect(to.data.get('s2u.startup.v1.stanceSplit')).toBe('0.5');                    // the same Controls part carries both
  });
  it('a version 1 record still imports as it was (the reader migrates it at its first read)', () => {
    const v1 = { version: 1, doubles: [{ button: 18, action: 'jump' }], combos: [] };
    const file = { format: SETTINGS_FILE_FORMAT, version: 1, exportedAt: 'x', categories: { controls: { browser: { [PAD_EXTRAS]: v1 } } } };
    const r = readSettingsFile(JSON.stringify(file));
    if (!r.ok) throw new Error(r.error);
    const to = deps({}, card());
    importSettings(to, r.file, ['controls']);
    expect(JSON.parse(to.data.get(PAD_EXTRAS) ?? 'null')).toEqual(v1);
  });

  /**
   * C98-7 (GUARDED, stored data): the import secures START in its own key before it replaces the feature record. A
   * browser that takes that first write and refuses the second (a full or locked store) keeps the binding set it had --
   * START's key as it was, absent or holding what it held -- so neither Watch nor a live match reads a mixed set.
   */
  const MENU_KEY = 's2u.startup.v1.pad.extras.startMenu';
  const CUSTOM = [{ kind: 'key', code: 'KeyP' }, null];
  const OTHER = [{ kind: 'key', code: 'KeyO' }, null];
  /** A browser whose storage refuses the feature record, and every write after the `after`th. */
  function refusing(seed: Record<string, string>, after = Infinity): TransferDeps & { data: Map<string, string> } {
    const data = new Map(Object.entries(seed));
    let writes = 0;
    const full = (): never => { throw new DOMException('the store is full', 'QuotaExceededError'); };
    const settings = new Settings(() => ({
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => { if (++writes > after || k === FEATURE_KEY) full(); data.set(k, String(v)); },
      removeItem: (k: string) => { if (++writes > after) full(); data.delete(k); },
    }), () => undefined);
    return { settings, keys: () => [...data.keys()], card: null, data };
  }
  const fileOf = (slots: Record<string, unknown>) => exportSettings(deps({ [FEATURE_KEY]: JSON.stringify({ version: 1, slots }) }, card()), ['controls']);
  const startRow = (to: TransferDeps) => (exportSettings(to, ['controls']).categories.controls?.browser?.[FEATURE_KEY] as { slots: Record<string, unknown> } | undefined)?.slots.startMenu;
  const OLDER = { [FEATURE_KEY]: JSON.stringify({ version: 1, slots: { startMenu: CUSTOM, ...JSON.parse(FEATURES).slots } }) };
  const NEWER = { [FEATURE_KEY]: FEATURES, [MENU_KEY]: JSON.stringify({ version: 1, slots: { startMenu: CUSTOM } }) };
  const CORRUPT = { [FEATURE_KEY]: FEATURES, [MENU_KEY]: '{"version":1,"slots":' };
  for (const [name, seed] of [['an older build\'s inline START', OLDER], ['a newer build\'s own START key', NEWER], ['a corrupt START value', CORRUPT]] as const) {
    it(`C98-7: a refused feature record leaves ${name} as it was, from a file with START and from one without`, () => {
      for (const file of [fileOf({ startMenu: OTHER, streamer: [null, null] }), fileOf({ streamer: [null, null] })]) {
        const to = refusing(seed);
        const before = startRow(to);
        const report = importSettings(to, file, ['controls']);
        expect(Object.fromEntries(to.data)).toEqual(seed);              // byte for byte: an older build reads what it read
        expect(startRow(to)).toEqual(before);                           // and this build's START is the one it had
        expect(report).toMatchObject({ applied: 0, refused: [FEATURE_KEY], written: [] });
      }
    });
  }
  it('C98-7: a restore the store also refuses is reported as written, START holding the file\'s row', () => {
    const to = refusing(NEWER, 1);
    const report = importSettings(to, fileOf({ startMenu: OTHER }), ['controls']);
    expect(JSON.parse(to.data.get(MENU_KEY) ?? 'null')).toMatchObject({ slots: { startMenu: OTHER } });
    expect(report).toMatchObject({ applied: 1, refused: [FEATURE_KEY], written: [MENU_KEY] });
  });
});

describe('codex F3: the crouch / prone split (OT.R177) travels with Controls and bindings', () => {
  const SPLIT = 's2u.startup.v1.stanceSplit';
  it('export then import keeps it', () => {
    const from = deps({ [SPLIT]: '0.5' }, card());
    const f = exportSettings(from, ['controls']);
    const to = deps({}, card());
    const report = importSettings(to, f, ['controls']);
    expect(report.refused).toEqual([]);
    expect(to.data.get(SPLIT)).toBe('0.5');
  });
  it('an out-of-bounds or off-grid split is refused, as the setting itself reads it as the default', () => {
    for (const bad of ['0.33', '0.99', '0', '2', '-1', 'abc', '']) {
      const file = { format: SETTINGS_FILE_FORMAT, version: 1, exportedAt: 'x', categories: { controls: { browser: { [SPLIT]: bad } } } };
      const r = readSettingsFile(JSON.stringify(file));
      if (!r.ok) throw new Error(r.error);
      const to = deps({}, card());
      const report = importSettings(to, r.file, ['controls']);
      expect(report.refused).toContain(SPLIT);
      expect(to.data.has(SPLIT)).toBe(false);
    }
  });
});

describe('R386 / LATER 1962: the per-stick dead zones travel with the pad profile, both shapes accepted', () => {
  const profile = (extra: Record<string, unknown>) => ({ version: 1, bindings: [1, 0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], deadZone: 0.2, crouch: -1, prone: -1, ...extra });
  const carry = (p: Record<string, unknown>) => {
    const file = { format: SETTINGS_FILE_FORMAT, version: 1, exportedAt: 'x', categories: { controls: { browser: { [PAD]: p } } } };
    const r = readSettingsFile(JSON.stringify(file));
    if (!r.ok) throw new Error(r.error);
    const to = deps({}, card());
    const report = importSettings(to, r.file, ['controls']);
    return { refused: report.refused, written: JSON.parse(to.data.get(PAD) ?? 'null') as Record<string, unknown> };
  };
  it('a new profile round-trips its two fields, deadZone kept beside them', () => {
    const { refused, written } = carry(profile({ deadZoneLeft: 0.1, deadZoneRight: 0.3 }));
    expect(refused).toEqual([]);
    expect([written.deadZone, written.deadZoneLeft, written.deadZoneRight]).toEqual([0.2, 0.1, 0.3]);
  });
  it('an old profile is taken as before and gains no field', () => {
    const { refused, written } = carry(profile({}));
    expect(refused).toEqual([]);
    expect(written.deadZone).toBe(0.2);
    expect('deadZoneLeft' in written || 'deadZoneRight' in written).toBe(false);
  });
  it('an invalid per-stick field refuses nothing that was taken before: the profile is taken, the field dropped', () => {
    const { refused, written } = carry(profile({ deadZoneRight: 9 }));
    expect(refused).toEqual([]);
    expect(written.deadZone).toBe(0.2);
    expect('deadZoneRight' in written).toBe(false);
  });
});

/**
 * LATER 1987 (product track, a browser adaptation): the chat's profanity filter (`../src/profanityFilter`, PSR-6,
 * R4P.R11) travels with Communication -- its stored value carried as stored (nothing rewritten), an older file without
 * it still imports and leaves the default.
 */
describe('LATER 1987: the chat-filter choice travels with Communication', () => {
  // the file's own `memory()` store, kept as the whole `Settings` the filter's reader and writer take (`deps()` narrows it)
  const whole = (): TransferDeps & { settings: Settings; data: Map<string, string> } => {
    const m = memory();
    return { settings: m.settings, keys: m.keys, card: card(), data: m.data };
  };
  for (const choice of PROFANITY_FILTER_VALUES) {
    it(`export, clear, import keeps '${choice}'`, () => {
      const from = whole();
      saveProfanityFilter(choice, from.settings);
      const stored = from.data.get(PROFANITY_FILTER_KEY);
      const r = readSettingsFile(settingsFileText(exportSettings(from, ['communication'])));
      if (!r.ok) throw new Error(r.error);
      expect(r.file.categories.communication?.browser?.[PROFANITY_FILTER_KEY]).toBe(stored);   // as stored ('on' for all)
      const to = whole();
      const report = importSettings(to, r.file, ['communication']);
      expect(report.refused).toEqual([]);
      expect(report.written).toContain(PROFANITY_FILTER_KEY);
      expect(to.data.get(PROFANITY_FILTER_KEY)).toBe(stored);
      expect(readProfanityFilter(to.settings)).toBe(choice);
    });
  }
  it('an older file without the key still imports and leaves the default', () => {
    const file = { format: SETTINGS_FILE_FORMAT, version: 1, exportedAt: 'x', categories: { communication: { browser: { 's2u.viewer.streamer.on': 'on' } } } };
    const r = readSettingsFile(JSON.stringify(file));
    if (!r.ok) throw new Error(r.error);
    const to = whole();
    const report = importSettings(to, r.file, ['communication']);
    expect(report.refused).toEqual([]);
    expect(to.data.has(PROFANITY_FILTER_KEY)).toBe(false);
    expect(readProfanityFilter(to.settings)).toBe(PROFANITY_FILTER_DEFAULT_ADAPTATION);
  });
  it('a value the filter would not read is refused and not written', () => {
    const file = { format: SETTINGS_FILE_FORMAT, version: 1, exportedAt: 'x', categories: { communication: { browser: { [PROFANITY_FILTER_KEY]: 'loud' } } } };
    const r = readSettingsFile(JSON.stringify(file));
    if (!r.ok) throw new Error(r.error);
    const to = whole();
    expect(importSettings(to, r.file, ['communication']).refused).toContain(PROFANITY_FILTER_KEY);
    expect(to.data.has(PROFANITY_FILTER_KEY)).toBe(false);
  });
});
