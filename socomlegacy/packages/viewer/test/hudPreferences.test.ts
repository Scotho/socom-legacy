// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Settings } from '@s2u/card';
import {
  defaultHudPreferences, globalPercent, hudSmoothing, HUD_PREFERENCES_KEY, observeHudPreferences,
  readHudPreferences, resetHudPositions, writeHudPreferences, type HudPreferences,
} from '../src/hudPreferences';
import { liveOptions } from '../src/console/adapters/options';
import { optRowKind } from '../src/console/render/options';
import { announceWritten } from '../src/console/settingsTransferPanel';
import { exportSettings, importSettings } from '../src/settingsTransfer';
import { pageSettings } from '../src/pageStore';

const saved: HudPreferences = {
  version: 1, enabled: true, percent: 125,
  groups: { compass: { s: 1.2, x: 1, y: 0 }, feed: { s: 1, x: 0.25, y: 0.1 }, help: { s: 0.5, x: 0, y: 1 } },
};
const positionsReset = { ...saved, groups: { compass: { s: 1.2 }, help: { s: 0.5 } } };
afterEach(() => { localStorage.clear(); });

describe('HUD editor preferences (browser adaptation)', () => {
  it('has no overrides until edited and restores only the requested positions', () => {
    expect(readHudPreferences()).toEqual({ version: 1, enabled: false, percent: 100, groups: {} });
    expect(localStorage.length).toBe(0);
    expect(resetHudPositions(saved, 'compass')).toEqual({ ...saved, groups: { ...saved.groups, compass: { s: 1.2 } } });
    expect(resetHudPositions(saved)).toEqual(positionsReset);
    expect(saved.groups.compass!.x).toBe(1);
    expect(globalPercent({ ...saved, enabled: false })).toBe(100);
    expect(globalPercent(saved)).toBe(125);
  });

  it('smooths new and existing HUDs by default and only stores an explicit opt-out', () => {
    expect(hudSmoothing(readHudPreferences())).toBe(true);
    localStorage.setItem(HUD_PREFERENCES_KEY, JSON.stringify(saved));
    expect(hudSmoothing(readHudPreferences())).toBe(true);
    expect(readHudPreferences()).toEqual(saved);
    const original = { ...saved, smoothing: false };
    expect(writeHudPreferences(original)).toBe(true);
    expect(hudSmoothing(readHudPreferences())).toBe(false);
    expect(resetHudPositions(readHudPreferences())).toEqual({ ...positionsReset, smoothing: false });
    expect(writeHudPreferences({ ...original, smoothing: true })).toBe(true);
    expect(JSON.parse(localStorage.getItem(HUD_PREFERENCES_KEY)!)).toEqual(saved);
  });

  it('round-trips the opt-out in display transfers and rejects malformed imports without losing it', () => {
    const deps = { keys: () => [], settings: pageSettings };
    const original = { ...saved, smoothing: false };
    writeHudPreferences(original);
    const file = exportSettings(deps, ['display']);
    expect(file.categories.display!.browser![HUD_PREFERENCES_KEY]).toEqual(original);
    localStorage.clear();
    expect(importSettings(deps, file, ['display']).written).toEqual([HUD_PREFERENCES_KEY]);
    for (const smoothing of [0, 'false', null, {}, []]) {
      file.categories.display!.browser![HUD_PREFERENCES_KEY] = { ...saved, smoothing };
      expect(importSettings(deps, file, ['display']).refused).toEqual([HUD_PREFERENCES_KEY]);
      expect(readHudPreferences()).toEqual(original);
    }
  });

  it('rejects corrupt records, unknown versions and bad coordinates without rewriting storage', () => {
    for (const raw of [
      '[', 'null', '[]', JSON.stringify({ ...saved, version: 2 }), JSON.stringify({ ...saved, enabled: 0 }),
      ...[0, 'false', null, {}, []].map(smoothing => JSON.stringify({ ...saved, smoothing })),
      ...[49, 51, 201, '100', null].map(percent => JSON.stringify({ ...saved, percent })),
      ...[null, [], { compass: { s: 1, x: 0 } }, { feed: { s: 1, x: -1, y: 0 } }, { timer: { s: 1, x: 1, y: 1.02 } },
        { voice: { s: '1' } }, { zoom: { s: 2.1 } }, { stance: { s: 0.49 } }].map(groups => JSON.stringify({ ...saved, groups })),
    ]) {
      localStorage.setItem(HUD_PREFERENCES_KEY, raw);
      expect(readHudPreferences(), raw).toEqual(defaultHudPreferences());
      expect(localStorage.getItem(HUD_PREFERENCES_KEY)).toBe(raw);
    }
  });

  it('keeps a failed write in this visit and reports the failure', () => {
    const onFailure = vi.fn();
    const settings = new Settings(() => null, onFailure);
    expect(writeHudPreferences(saved, settings)).toBe(false);
    expect(onFailure).toHaveBeenCalledTimes(1);
    expect(readHudPreferences(settings)).toEqual(saved);
    expect(readHudPreferences()).toEqual(defaultHudPreferences());
  });

  it('shares live updates across the page, storage changes and imports, then unsubscribes', () => {
    const notify = vi.fn();
    const stop = observeHudPreferences(notify);
    try {
      expect(writeHudPreferences(saved)).toBe(true);
      expect(readHudPreferences()).toEqual(saved);
      expect(notify).toHaveBeenCalledWith(saved);
      announceWritten(['s2u.viewer.video2']);
      expect(notify).toHaveBeenCalledTimes(1);
      localStorage.clear();
      window.dispatchEvent(new StorageEvent('storage', { key: null }));
      expect(notify).toHaveBeenLastCalledWith(defaultHudPreferences());
      const deps = { keys: () => [], settings: pageSettings };
      const file = exportSettings(deps, ['display']);
      file.categories.display!.browser = { [HUD_PREFERENCES_KEY]: saved };
      const report = importSettings(deps, file, ['display']);
      expect(report.written).toEqual([HUD_PREFERENCES_KEY]);
      announceWritten(report.written);
      expect(notify).toHaveBeenLastCalledWith(saved);
    } finally { stop(); }
    writeHudPreferences(defaultHudPreferences());
    announceWritten([HUD_PREFERENCES_KEY]);
    expect(notify).toHaveBeenCalledTimes(3);
  });

  it('only transfers validated HUD choices under Video and HUD, never feed contents or arbitrary keys', () => {
    const deps = { keys: () => [], settings: pageSettings };
    const unsafe = { ...saved, lines: ['private'], groups: { ...saved.groups, unknown: { s: 1 }, feed: { ...saved.groups.feed, message: 'private' } } };
    localStorage.setItem(HUD_PREFERENCES_KEY, JSON.stringify(unsafe));
    const file = exportSettings(deps, ['display']);
    expect(file.categories.display!.browser![HUD_PREFERENCES_KEY]).toEqual(saved);
    expect(exportSettings(deps, ['audio']).categories).toEqual({ audio: {} });
    localStorage.clear();
    file.categories.display!.browser![HUD_PREFERENCES_KEY] = unsafe;
    expect(importSettings(deps, file, ['display']).applied).toBe(1);
    expect(JSON.parse(localStorage.getItem(HUD_PREFERENCES_KEY)!)).toEqual(saved);
    file.categories.display!.browser![HUD_PREFERENCES_KEY] = { ...saved, percent: -1 };
    expect(importSettings(deps, file, ['display']).refused).toEqual([HUD_PREFERENCES_KEY]);
    expect(readHudPreferences()).toEqual(saved);
  });

  it('offers a toggle, stepped scale and positions-only reset on the launcher HUD tab', async () => {
    const options = liveOptions(() => {}, { signedIn: () => false, pads: () => [] });
    try {
      const row = (id: string) => options.categories().find(c => c.id === 'hud')!.rows.find(r => r.id === id)!;
      const toggle = 'hud-scale-enabled', scale = 'hud-scale', reset = 'hud-reset-positions';
      expect(row(toggle)).toMatchObject({ label: 'Use custom HUD scale', values: ['Off', 'On'] });
      expect(row(scale).locked).toBeTruthy();
      expect(row(reset)).toMatchObject({ label: 'Reset HUD positions', action: 'Reset' });
      writeHudPreferences(saved);
      expect(optRowKind(row(scale), options.value(scale), null)).toMatchObject({ kind: 'slider', value: 125, min: 50, max: 200, step: 5, unit: '%' });
      options.set(toggle, 0);
      options.set(scale, 0);
      expect(readHudPreferences()).toEqual({ ...saved, enabled: false });
      options.set(toggle, 1);
      expect(globalPercent(readHudPreferences())).toBe(125);
      options.step!(scale, 1);
      expect(globalPercent(readHudPreferences())).toBe(130);
      await options.action(reset);
      expect(readHudPreferences()).toEqual({ ...positionsReset, percent: 130 });
      options.reset(scale);
      expect(readHudPreferences()).toEqual({ ...positionsReset, percent: 100 });
    } finally { options.dispose(); }
  });
});
