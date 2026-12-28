// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { saveFeatureRow, START_MENU_BINDS_KEY } from '../src/padExtras';
import { body } from './replayFixture';
import { SpectatorView } from '../src/spectatorView';
import { StartMenuKeys } from '../src/startMenuKeys';

// Product adaptation. Development spectator shortcuts act on release, even before the next frame.
describe('START owns both edges of a captured match shortcut', () => {
  let enabled: boolean;
  let start: StartMenuKeys;
  const seen: string[] = [];
  const hear = (e: KeyboardEvent) => { seen.push(e.type + ' ' + e.code); };
  const send = (type: 'keydown' | 'keyup', code: string, init: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent(type, { code, bubbles: true, cancelable: true, ...init });
    document.body.dispatchEvent(e);
    return e.defaultPrevented;
  };
  beforeEach(() => {
    enabled = true;
    seen.length = 0;
    saveFeatureRow('startMenu', [{ kind: 'key', code: 'KeyV' }, { kind: 'key', code: 'KeyU', shift: true }]);
    start = new StartMenuKeys(() => enabled);
    start.bind(window);
    document.addEventListener('keyup', hear);
    document.addEventListener('keydown', hear);
  });
  afterEach(() => {
    start.unbind();
    document.removeEventListener('keyup', hear);
    document.removeEventListener('keydown', hear);
    localStorage.removeItem(START_MENU_BINDS_KEY);
  });

  it('lets an editor check a fresh chord without consuming it or queuing START', () => {
    saveFeatureRow('startMenu', [{ kind: 'key', code: 'KeyX', alt: true }, null]);
    const chord = (extra: KeyboardEventInit = {}) => new KeyboardEvent('keydown', {
      code: 'KeyX', altKey: true, bubbles: true, cancelable: true, ...extra,
    });
    const e = chord();
    expect(start.takes(e)).toBe(true);
    expect(e.defaultPrevented).toBe(false);
    expect(start.take()).toBe(false);
    expect(start.takes(chord({ repeat: true }))).toBe(false);
    expect(start.takes(chord({ altKey: false }))).toBe(false);
    enabled = false;
    expect(start.takes(e)).toBe(false);
    enabled = true;
    document.body.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(start.takes(e)).toBe(false);
    expect(start.take()).toBe(true);
    start.unbind();
    expect(start.takes(chord())).toBe(false);
  });

  it('a quick tap before a frame cannot also advance a spectator camera', () => {
    expect(send('keydown', 'KeyV')).toBe(true);
    expect(send('keyup', 'KeyV')).toBe(true);
    expect(seen).toEqual([]);
    expect(start.take()).toBe(true);
    expect(start.take()).toBe(false);
    expect(send('keyup', 'KeyV')).toBe(false);   // only the claimed release
  });

  it('leaves the spectator view unchanged only when START claims the tap', () => {
    const camera = new SpectatorView({
      bodies: () => [body(1, 0)], views: () => [], escortee: () => false, pitchSign: () => 1,
      seat: () => ({ role: 'spectator', self: null, team: null, teams: new Map(), rules: 'classic', ghost: false }),
      spectate: () => {}, magnify: () => {}, leaveSelf: () => {}, returnSelf: () => {},
    });
    const release = (e: KeyboardEvent) => { camera.key(e); };
    document.addEventListener('keyup', release);
    try {
      send('keyup', 'ArrowRight');
      expect(camera.mode).toBe('follow');
      send('keydown', 'KeyV');
      send('keyup', 'KeyV');
      expect(camera.mode).toBe('follow');
      expect(start.take()).toBe(true);
      enabled = false;
      send('keydown', 'KeyV');
      send('keyup', 'KeyV');
      expect(camera.mode).toBe('free');
      expect(start.take()).toBe(false);
    } finally { document.removeEventListener('keyup', release); }
  });

  it('keeps a claimed key through a frame, modifier release, repeat and a menu hold', () => {
    expect(send('keydown', 'KeyU', { shiftKey: true })).toBe(true);
    expect(start.take()).toBe(true);
    enabled = false;
    start.clear();
    expect(send('keydown', 'KeyU', { repeat: true })).toBe(true);
    expect(send('keyup', 'KeyU')).toBe(true);
    expect(seen).toEqual([]);
    enabled = true;
    expect(start.take()).toBe(false);
  });

  it('never claims a release without the original press and drops ownership on blur or detach', () => {
    enabled = false;
    expect(send('keydown', 'KeyV')).toBe(false);
    enabled = true;
    expect(send('keyup', 'KeyV')).toBe(false);
    expect(send('keydown', 'KeyV')).toBe(true);
    window.dispatchEvent(new Event('blur'));
    expect(send('keyup', 'KeyV')).toBe(false);
    expect(start.take()).toBe(false);
    expect(send('keydown', 'KeyV')).toBe(true);
    start.unbind();
    start.bind(window);
    expect(send('keyup', 'KeyV')).toBe(false);
    expect(start.take()).toBe(false);
  });
});
