// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { spectatorInfoText, type HudSpectatorView } from '../../../src/hudLayout';
import type { CameraChoiceStore } from '../../../src/modern/replays/cameraChoice';
import {
  REPLAY_STATS_KEY, STATS_WORDS, keepStatsShown, mountStatsSwitch, readStatsShown, replayStatsView,
} from '../../../src/modern/replays/statsSwitch';
import { PAGE_SETTING_KEYS } from '../../../src/pageStore';

/**
 * REPLAY-STATS (`src/modern/replays/statsSwitch.ts`; a browser adaptation, product track): the replay viewer's switch for
 * the game page's spectator panel -- the watched player's kills, deaths, headshots and score, and the name bar over them.
 * The choice is kept in this browser; off, the page's spectator view over a replay says "no panel" and the HUD draws none
 * (`test/hud.test.ts` holds the drawing); the followed player's name and health bar stay.
 */

const src = (f: string): string => readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../../src', f), 'utf-8');

function memory(kept: Record<string, string> = {}): CameraChoiceStore & { kept: Record<string, string> } {
  return { kept, get: (k) => kept[k] ?? null, set: (k, v) => { kept[k] = v; } };
}
const broken: CameraChoiceStore = { get: () => { throw new Error('no storage'); }, set: () => { throw new Error('no storage'); } };

describe('the kept choice', () => {
  it('shown unless `off` is kept: nothing kept, another value, a storage that throws', () => {
    expect(readStatsShown(memory())).toBe(true);
    expect(readStatsShown(memory({ [REPLAY_STATS_KEY]: 'on' }))).toBe(true);
    expect(readStatsShown(memory({ [REPLAY_STATS_KEY]: 'banana' }))).toBe(true);
    expect(readStatsShown(memory({ [REPLAY_STATS_KEY]: 'off' }))).toBe(false);
    expect(readStatsShown(broken)).toBe(true);
  });

  it('kept as `on` or `off`; a failing write is dropped', () => {
    const store = memory();
    keepStatsShown(false, store);
    expect(store.kept).toEqual({ [REPLAY_STATS_KEY]: 'off' });
    keepStatsShown(true, store);
    expect(store.kept).toEqual({ [REPLAY_STATS_KEY]: 'on' });
    expect(() => keepStatsShown(false, broken)).not.toThrow();
  });

  it('its key is one the page lists', () => {
    expect(PAGE_SETTING_KEYS).toContain(REPLAY_STATS_KEY);
  });
});

describe('the Stats button', () => {
  let apply: ReturnType<typeof vi.fn<(on: boolean) => void>>;
  beforeEach(() => { document.body.innerHTML = ''; apply = vi.fn<(on: boolean) => void>(); });

  it('pressed while the stats show; a click flips it, keeps it and tells the stage -- once a change, and once at the mount', () => {
    const store = memory();
    const s = mountStatsSwitch(document, { apply, store });
    document.body.append(s.button);
    expect(s.button.type).toBe('button');
    expect(s.button.hasAttribute('data-stats-toggle')).toBe(true);
    expect(s.button.getAttribute('aria-label')).toBe(STATS_WORDS.label);
    expect(s.button.getAttribute('aria-pressed')).toBe('true');
    expect(s.button.title).toBe(STATS_WORDS.shown);
    expect(s.shown()).toBe(true);
    expect(apply.mock.calls).toEqual([[true]]);
    s.button.click();
    expect(s.shown()).toBe(false);
    expect(s.button.getAttribute('aria-pressed')).toBe('false');
    expect(s.button.title).toBe(STATS_WORDS.hidden);
    expect(store.kept).toEqual({ [REPLAY_STATS_KEY]: 'off' });
    expect(apply.mock.calls).toEqual([[true], [false]]);
    s.button.click();
    expect(store.kept).toEqual({ [REPLAY_STATS_KEY]: 'on' });
    expect(apply.mock.calls).toEqual([[true], [false], [true]]);
  });

  it('a kept `off` is told to the stage at the mount', () => {
    const s = mountStatsSwitch(document, { apply, store: memory({ [REPLAY_STATS_KEY]: 'off' }) });
    expect(s.shown()).toBe(false);
    expect(s.button.getAttribute('aria-pressed')).toBe('false');
    expect(apply.mock.calls).toEqual([[false]]);
  });

  it('a mouse press takes no focus, as the transport\'s buttons', () => {
    const s = mountStatsSwitch(document, { apply, store: memory() });
    const press = new MouseEvent('mousedown', { cancelable: true });
    s.button.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
  });

  it('dispose takes the button away; a click after it tells nothing', () => {
    const store = memory();
    const s = mountStatsSwitch(document, { apply, store });
    document.body.append(s.button);
    s.dispose();
    expect(s.button.isConnected).toBe(false);
    s.button.click();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(store.kept).toEqual({});
  });
});

describe('replayStatsView: the page\'s spectator view over a replay', () => {
  const live: HudSpectatorView = { path: 'spectator', followed: { name: 'hpbotb15502', health: 0.62 }, stats: { kills: 3, deaths: 1, headshots: null, score: 3 } };

  it('shown: the view as the page made it, the same object', () => {
    expect(replayStatsView(live, true)).toBe(live);
    expect(spectatorInfoText(replayStatsView(live, true)!).rows).toHaveLength(4);
  });

  it('hidden: no panel at all -- its stats nor its name bar -- the followed name and health kept', () => {
    expect(replayStatsView(live, false)).toEqual({ path: 'spectator', followed: { name: 'hpbotb15502', health: 0.62 }, stats: null, panel: false });
    expect(live.stats).not.toBeNull();                        // the page's own view is not changed
  });

  it('no view stays none; a free camera\'s view keeps its title', () => {
    expect(replayStatsView(null, true)).toBeNull();
    expect(replayStatsView(null, false)).toBeNull();
    expect(replayStatsView({ followed: null, stats: null, title: 'Tower' }, false)).toEqual({ followed: null, stats: null, title: 'Tower', panel: false });
  });
});

describe('main.ts: the switch reaches the page only in the replay viewer\'s world', () => {
  const main = src('main.ts');
  it('the spectator view is passed through the switch where the viewer framed the page, and is the page\'s own everywhere else', () => {
    expect(main).toContain("import { replayStatsView } from './modern/replays/statsSwitch';");
    expect(main).toMatch(/const spectating = REPLAY_WORLD \? replayStatsView\(seen, REPLAY_WORLD\.stats\?\.\(\) \?\? true\) : seen, scoreboard = /);
    expect(main.match(/replayStatsView\(/g)?.length).toBe(1);
    expect(main.match(/REPLAY_WORLD\.stats\b/g)?.length).toBe(1);
  });
});
