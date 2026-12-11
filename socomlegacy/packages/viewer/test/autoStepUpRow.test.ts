// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CardSlots } from '@s2u/card';
import { liveOptions } from '../src/console/adapters/options';
import { cardOptionStore } from '../src/modern/settings/store';
import { PAGE_SETTING_KEYS } from '../src/pageStore';
import { exportSettings, importSettings } from '../src/settingsTransfer';
import {
  AUTO_STEP_UP_ABOUT, AUTO_STEP_UP_KEY, controllerAutoStepUp, setControllerAutoStepUp, STANCE_MODE_KEY,
} from '../src/startupSettings';

/**
 * AUTO-STEP-UP-SETTING's row (product track: a browser row for the owner's setting, 2026-12-05; the simulation half is
 * `autoStepUpSetting.test.ts`): Options > Controller, the second row under Stance mode, "Automatic step-up", Off / On,
 * On by default (the original's). Stored in this browser under `s2u.startup.v1.autoStepUp`: "off", or absent for On.
 */

beforeEach(() => { localStorage.clear(); });
afterEach(() => { localStorage.clear(); });

function options() {
  const m = new Map<string, string>();
  const storage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)); }, removeItem: (k: string) => { m.delete(k); } };
  const slots = new CardSlots(() => storage as unknown as Storage, () => undefined, { now: () => 5_000 });
  return liveOptions(() => {}, { store: cardOptionStore(slots), signedIn: () => false, pads: () => [], touch: () => true });
}

describe('AUTO-STEP-UP-SETTING: the stored setting (startupSettings)', () => {
  it('the key sits beside the Stance mode\'s and is in the page\'s inventory', () => {
    expect(AUTO_STEP_UP_KEY).toBe('s2u.startup.v1.autoStepUp');
    expect(STANCE_MODE_KEY).toBe('s2u.startup.v1.stanceMode');
    expect(PAGE_SETTING_KEYS).toContain(AUTO_STEP_UP_KEY);
  });

  it('reads On with nothing stored, and with anything but "off"', () => {
    expect(controllerAutoStepUp()).toBe(true);
    localStorage.setItem(AUTO_STEP_UP_KEY, 'garbage');
    expect(controllerAutoStepUp()).toBe(true);
    localStorage.setItem(AUTO_STEP_UP_KEY, 'off');
    expect(controllerAutoStepUp()).toBe(false);
  });

  // The review fold's F3: On is stored explicitly ("on"), so a settings file exported while On carries it and its import
  // undoes an "off"; an absent key still reads On.
  it('the setter stores "off" for Off and "on" for On', () => {
    setControllerAutoStepUp(false);
    expect(localStorage.getItem(AUTO_STEP_UP_KEY)).toBe('off');
    expect(controllerAutoStepUp()).toBe(false);
    setControllerAutoStepUp(true);
    expect(localStorage.getItem(AUTO_STEP_UP_KEY)).toBe('on');
    expect(controllerAutoStepUp()).toBe(true);
  });

  it('the settings file carries it under Controls, as the reader takes it', () => {
    const data = new Map<string, string>([[AUTO_STEP_UP_KEY, 'off']]);
    const settings = { get: (k: string) => data.get(k) ?? null, set: (k: string, v: string) => { data.set(k, v); return { ok: true } as never; } };
    const f = exportSettings({ settings, keys: () => [...data.keys()], card: null }, ['controls'], new Date('2026-12-05T00:00:00Z'));
    expect(f.categories.controls?.browser?.[AUTO_STEP_UP_KEY]).toBe('off');
    data.set(AUTO_STEP_UP_KEY, 'on');
    const g = exportSettings({ settings, keys: () => [...data.keys()], card: null }, ['controls'], new Date('2026-12-05T00:00:00Z'));
    expect(g.categories.controls?.browser?.[AUTO_STEP_UP_KEY], "an explicit On is exported").toBe('on');
  });

  it("a file exported while On undoes this browser's Off on import (the review fold's F3)", () => {
    const from = new Map<string, string>([[AUTO_STEP_UP_KEY, 'on']]);
    const fromSettings = { get: (k: string) => from.get(k) ?? null, set: (k: string, v: string) => { from.set(k, v); return { ok: true } as never; } };
    const file = exportSettings({ settings: fromSettings, keys: () => [...from.keys()], card: null }, ['controls'], new Date('2026-12-05T00:00:00Z'));
    const to = new Map<string, string>([[AUTO_STEP_UP_KEY, 'off']]);
    const toSettings = { get: (k: string) => to.get(k) ?? null, set: (k: string, v: string) => { to.set(k, v); return { ok: true } as never; } };
    importSettings({ settings: toSettings, keys: () => [...to.keys()], card: null }, file, ['controls']);
    expect(to.get(AUTO_STEP_UP_KEY)).toBe('on');
  });
});

describe('AUTO-STEP-UP-SETTING: the row (Options > Controller)', () => {
  it('sits second, directly under Stance mode, labelled "Automatic step-up", Off / On, On by default', () => {
    const o = options();
    try {
      const rows = o.categories().find((c) => c.id === 'controller')!.rows;
      expect(rows.map((r) => r.id).slice(0, 2)).toEqual(['stance-mode', 'auto-step-up']);
      const row = rows[1]!;
      expect(row.label).toBe('Automatic step-up');
      expect(row.values).toEqual(['Off', 'On']);
      expect(row.about).toBe(AUTO_STEP_UP_ABOUT);
      // The review fold's F2: the owner's meaning for Off ("Press Action to step up"), in plain words.
      expect(AUTO_STEP_UP_ABOUT).toBe("Off: press Action to step up. On: step up automatically.");
      expect(row.note).toBe('Saved to this browser. Applies now.');
      expect(o.value('auto-step-up')).toBe(1);
    } finally { o.dispose(); }
  });

  it('get and set: Off stores "off", On stores "on"; a stored "off" reads Off', () => {
    const o = options();
    try {
      o.set('auto-step-up', 0);
      expect(localStorage.getItem(AUTO_STEP_UP_KEY)).toBe('off');
      expect(o.value('auto-step-up')).toBe(0);
      expect(controllerAutoStepUp()).toBe(false);
      o.set('auto-step-up', 1);
      expect(localStorage.getItem(AUTO_STEP_UP_KEY)).toBe('on');
      expect(o.value('auto-step-up')).toBe(1);
    } finally { o.dispose(); }
  });
});
