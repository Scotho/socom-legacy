import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Settings } from '@s2u/card';
import type { OptionStore } from '../src/modern/settings/store';
import {
  SETTINGS_FILE_FORMAT, SETTINGS_FILE_VERSION, TRANSFER_CATEGORIES, exportSettings, importSettings, readSettingsFile,
  settingsFileText, type SettingsFile, type TransferDeps,
} from '../src/settingsTransfer';
import { settingsTransferPanels, XFER_OUT_PREFIX } from '../src/console/settingsTransferPanel';

/**
 * LUI-4 (the launcher submenus plan, "Settings migration" (a); LUI.R6; lane UI, product track -- a browser adaptation with
 * no original): a settings file exported before the Settings rail (`s2u-settings` version 1, its categories keyed by the
 * ids display, audio, controls, communication, voice, loadouts, appearance, system) still imports whole into the new
 * build; the Export panel words follow the rail tabs while the ids stay; a file the new build exports carries the same
 * version 1 ids, so an older launcher reads it too.
 *
 * The fixture `./fixtures/settings-v1.json` is a version 1 file in the shape `exportSettings` writes on agent/next before
 * this lane (browser keys under `browser`, a JSON-valued key as its object, the card under `memoryCard`), made of test
 * values only (the values `./settingsTransfer.test.ts` already uses), nothing of a player.
 */
const FIXTURE_TEXT = readFileSync(resolve(import.meta.dirname, 'fixtures/settings-v1.json'), 'utf8');
const FIXTURE = JSON.parse(FIXTURE_TEXT) as SettingsFile;

/** The version 1 ids, in the order a version 1 file lists them. */
const V1_IDS = ['display', 'audio', 'controls', 'communication', 'voice', 'loadouts', 'appearance', 'system'] as const;

/** Each id and the words the panel shows for it now: the rail tab the values sit under, where there is one. */
const LABELS_NOW: readonly (readonly [string, string])[] = [
  ['display', 'Video and HUD'],
  ['audio', 'Audio'],
  ['controls', 'Controller and bindings'],
  ['communication', 'Voice & chat'],
  ['voice', 'Voice modulation'],
  ['loadouts', 'Armory loadouts'],
  ['appearance', 'Launcher'],
  ['system', 'System'],
];

function memory(seed: Record<string, string> = {}): { data: Map<string, string>; settings: Settings; keys: () => string[] } {
  const data = new Map(Object.entries(seed));
  const settings = new Settings(() => ({
    getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, String(v)); }, removeItem: (k: string) => { data.delete(k); },
  }), () => undefined);
  return { data, settings, keys: () => [...data.keys()] };
}

function card(valves: Record<string, number> = {}, tuners: Record<string, number> = {}): OptionStore & { valves: Map<string, number>; tuners: Map<string, number> } {
  const v = new Map(Object.entries(valves));
  const t = new Map(Object.entries(tuners));
  return {
    valves: v, tuners: t,
    usable: () => true,
    valve: (n) => v.get(n), tuner: (n) => t.get(n),
    setValve: (n, x) => { v.set(n, x); return true; },
    setTuner: (n, x) => { t.set(n, x); return true; },
    setStickPreset: (x) => { v.set('stick_preset', x); return true; },
    setControllerLayout: (x) => { v.set('SelectedControllerConfig', x); return true; },
  };
}

type Deps = TransferDeps & { data: Map<string, string>; c: ReturnType<typeof card> };
function deps(seed: Record<string, string> = {}, c = card()): Deps {
  const m = memory(seed);
  return { settings: m.settings, keys: m.keys, card: c, data: m.data, c };
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Every browser value of the fixture, as this browser stores it (a JSON-valued key as its text). */
function storedOf(file: SettingsFile): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of V1_IDS) {
    for (const [k, v] of Object.entries(file.categories[id]?.browser ?? {})) out[k] = isObject(v) ? JSON.stringify(v) : String(v);
  }
  return out;
}
/** Every card valve and tuner of the fixture. */
function cardOf(file: SettingsFile): { valves: Record<string, number>; tuners: Record<string, number> } {
  const valves: Record<string, number> = {};
  const tuners: Record<string, number> = {};
  for (const id of V1_IDS) {
    Object.assign(valves, file.categories[id]?.memoryCard?.valves ?? {});
    Object.assign(tuners, file.categories[id]?.memoryCard?.tuners ?? {});
  }
  return { valves, tuners };
}

describe('LUI-4: a version 1 settings file from before the rail', () => {
  it('the fixture is a version 1 file naming all eight version 1 ids', () => {
    expect(FIXTURE.format).toBe('s2u-settings');
    expect(FIXTURE.version).toBe(1);
    expect(Object.keys(FIXTURE.categories)).toEqual([...V1_IDS]);
    expect(SETTINGS_FILE_FORMAT).toBe('s2u-settings');
    expect(SETTINGS_FILE_VERSION).toBe(1);
  });

  it('imports whole: every browser value and every card value written, none refused, none ignored', () => {
    const r = readSettingsFile(FIXTURE_TEXT);
    if (!r.ok) throw new Error(r.error);
    expect(r.categories).toEqual([...V1_IDS]);
    expect(r.unknownCategories).toEqual([]);
    const to = deps();
    const report = importSettings(to, r.file, r.categories);
    expect(report.refused).toEqual([]);
    expect(report.ignored).toEqual([]);
    const stored = storedOf(FIXTURE);
    const { valves, tuners } = cardOf(FIXTURE);
    expect(report.applied).toBe(Object.keys(stored).length + Object.keys(valves).length + Object.keys(tuners).length);
    for (const [k, v] of Object.entries(stored)) {
      const got = to.data.get(k);
      expect(got, k).toBeDefined();
      if (v.startsWith('{')) expect(JSON.parse(got!), k).toEqual(JSON.parse(v));
      else expect(got, k).toBe(v);
    }
    for (const [n, v] of Object.entries(valves)) expect(to.c.valves.get(n), n).toBe(v);
    for (const [n, v] of Object.entries(tuners)) expect(to.c.tuners.get(n), n).toBe(Math.fround(v));
  });

  it('the panel ids are still the version 1 ids, in their order (LUI.R6)', () => {
    expect(TRANSFER_CATEGORIES.map((c) => c.id)).toEqual([...V1_IDS]);
  });

  it('the Export panel words follow the rail tabs; each checkbox row id is still its version 1 id', () => {
    expect(TRANSFER_CATEGORIES.map((c) => [c.id, c.label])).toEqual(LABELS_NOW.map(([id, label]) => [id, label]));
    const panels = settingsTransferPanels(() => {}, { transfer: () => deps(), files: { download: () => true, choose: async () => null } });
    const boxes = (panels.rows('settings-export') ?? []).filter((s) => s.row.id.startsWith(XFER_OUT_PREFIX));
    expect(boxes.map((s) => [s.row.id, s.row.label])).toEqual(LABELS_NOW.map(([id, label]) => [`${XFER_OUT_PREFIX}${id}`, label]));
  });

  it('a file the new build exports holds the version 1 ids and the same values as the version 1 file', () => {
    const { valves, tuners } = cardOf(FIXTURE);
    const from = deps(storedOf(FIXTURE), card(valves, tuners));
    const out = exportSettings(from, TRANSFER_CATEGORIES.map((c) => c.id), new Date('2026-12-09T12:00:00Z'));
    expect(out.format).toBe('s2u-settings');
    expect(out.version).toBe(1);
    expect(Object.keys(out.categories)).toEqual([...V1_IDS]);
    expect(out.categories).toEqual(FIXTURE.categories);
  });

  it('and that new export imports into the new build with every value back', () => {
    const { valves, tuners } = cardOf(FIXTURE);
    const from = deps(storedOf(FIXTURE), card(valves, tuners));
    const r = readSettingsFile(settingsFileText(exportSettings(from, TRANSFER_CATEGORIES.map((c) => c.id))));
    if (!r.ok) throw new Error(r.error);
    const to = deps();
    const report = importSettings(to, r.file, r.categories);
    expect(report.refused).toEqual([]);
    expect(report.ignored).toEqual([]);
    for (const [k, v] of Object.entries(storedOf(FIXTURE))) {
      if (v.startsWith('{')) expect(JSON.parse(to.data.get(k) ?? 'null'), k).toEqual(JSON.parse(v));
      else expect(to.data.get(k), k).toBe(v);
    }
    for (const [n, v] of Object.entries(valves)) expect(to.c.valves.get(n), n).toBe(v);
    for (const [n, v] of Object.entries(tuners)) expect(to.c.tuners.get(n), n).toBe(Math.fround(v));
  });
});
