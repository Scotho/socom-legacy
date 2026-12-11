// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { liveOptions } from '../../src/console/adapters/options';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import { createState, optCategories, REMAP_ROW, type Adapters, type ConsoleState } from '../../src/console/state';
import { decodeLauncherPath, encodeLauncherPath, launcherPathSamples } from '../../src/console/routes';
import { launcherNav, type LauncherNav } from '../../src/console/history';
import type { LauncherState } from '../../src/modern/launcherState';

/**
 * LUI-3 (the launcher submenus plan, "Settings migration" (b); lane UI, product track -- a browser adaptation with no
 * original): every `/settings/<tab>` address from before the Settings rail -- a bookmark, a shared link, a history entry
 * reloaded -- opens the tab its rows moved to, never the first tab by accident and never a blank screen; the rail tabs
 * own addresses encode and decode; the button mapping addresses are unchanged.
 */
const booted: { dispose(): void }[] = [];
let nav: LauncherNav | null = null;
beforeEach(() => { localStorage.clear(); });
afterEach(() => {
  nav?.dispose(); nav = null;
  for (const b of booted.splice(0)) b.dispose();
  window.history.replaceState(null, '', '/');
  localStorage.clear();
});

const launcher = (): LauncherState => ({ disc: () => 'empty', isoInserted: () => false, filename: () => null, assets: () => null, onChange: () => () => {} });

/** The launcher with its live Settings (the rail), as `./settingsRail.test.ts` builds it. */
function live(o: { touch?: boolean } = {}): Adapters {
  const pad = {
    connected: () => true, deadZones: () => [0.15, 0.15] as [number, number], setDeadZone() {}, resetDeadZones() {},
    select() {}, read: () => [], setConnected() {},
  };
  const options = liveOptions(() => {}, { launcher: launcher(), signedIn: () => false, pads: () => [], touch: () => o.touch ?? false, pad: pad as never });
  booted.push(options);
  const sample = sampleAdapters();
  return { ...sample, data: 'live', states: undefined, options, session: { ...sample.session, signedIn: () => false } } as Adapters;
}

const tabOf = (s: ConsoleState, a: Adapters): string | undefined => optCategories(s, a)[s.opt.cat]?.id;

const decoded = (path: string, a: Adapters): ConsoleState => {
  const s = createState(a);
  decodeLauncherPath(path, '/', s, a);
  return s;
};

/** Each old address and the tab it opens now (the plan: display to video, communication to voice, and so on). */
const OLD_PATHS: readonly (readonly [string, string])[] = [
  ['/settings/display', 'video'],
  ['/settings/audio', 'audio'],
  ['/settings/communication', 'voice'],
  ['/settings/controller', 'controller'],
  ['/settings/appearance', 'launcher'],
  ['/settings/app', 'system'],
  ['/settings/account', 'system'],
  ['/settings/mobile', 'mobile'],
];

describe('LUI-3: the Settings addresses from before the rail open the tab their rows moved to', () => {
  it.each(OLD_PATHS)('%s opens the %s tab (touch on, so Mobile is offered)', (path, tab) => {
    const a = live({ touch: true });
    const s = decoded(path, a);
    expect(s.screen).toBe('options');
    expect(s.opt.zone).toBe('rows');
    expect(s.opt.row).toBe(0);
    expect(tabOf(s, a)).toBe(tab);
    expect(encodeLauncherPath(s, a)).toBe(`settings/${tab}`);   // the address bar then reads the new address
  });

  it('every old address also lands on its tab on a device without touch, and /settings/mobile there opens Controller, not a blank screen', () => {
    const a = live();
    for (const [path, tab] of OLD_PATHS) {
      const s = decoded(path, a);
      expect(s.screen, path).toBe('options');
      expect(tabOf(s, a), path).toBe(tab === 'mobile' ? 'controller' : tab);
    }
  });

  it('the button mapping address and its pressure step are unchanged: Controller, on the Button mapping row', () => {
    const a = live();
    for (const [path, screen] of [['/settings/controller/mapping', 'remap'], ['/settings/controller/mapping/pressure', 'pressureSetup']] as const) {
      const s = decoded(path, a);
      expect(s.screen, path).toBe(screen);
      expect(tabOf(s, a), path).toBe('controller');
      expect(optCategories(s, a)[s.opt.cat]!.rows[s.opt.row]?.id, path).toBe(REMAP_ROW);
      expect(encodeLauncherPath(s, a), path).toBe(path.slice(1));
    }
  });

  it('each rail tab address encodes and decodes to itself', () => {
    const a = live({ touch: true });
    const ids = optCategories(createState(a), a).map((c) => c.id);
    expect(ids).toEqual(['controller', 'video', 'hud', 'audio', 'voice', 'launcher', 'system', 'mobile']);
    for (const id of ids) {
      const s = decoded(`/settings/${id}`, a);
      expect(tabOf(s, a), id).toBe(id);
      expect(encodeLauncherPath(s, a), id).toBe(`settings/${id}`);
    }
    for (const id of ids) expect(launcherPathSamples(), id).toContain(`settings/${id}`);
  });

  it('an unknown tab still opens Settings on its first tab (as before the rail)', () => {
    const a = live();
    const s = decoded('/settings/no-such-tab', a);
    expect(s.screen).toBe('options');
    expect(tabOf(s, a)).toBe('controller');
  });

  it('a bookmarked /settings/display loaded by the launcher shows Video and rewrites the address to /settings/video', () => {
    const a = live();
    window.history.replaceState(null, '', '/settings/display');
    const s = createState(a);
    nav = launcherNav(window, '/', { apply: () => {} });
    nav.adopt(s, a);
    nav.sync(s, a);
    expect(s.screen).toBe('options');
    expect(tabOf(s, a)).toBe('video');
    expect(window.location.pathname).toBe('/settings/video');
  });
});
