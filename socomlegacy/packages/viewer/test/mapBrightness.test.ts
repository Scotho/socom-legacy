// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Settings } from '@s2u/card';
import { brightnessFilter, frameCanvas, setBrightness, setMapBrightnessScale } from '../src/brightness';
import {
  MAP_BRIGHTNESS_KEY, MAP_BRIGHTNESS_LIST_ADAPTATION, MAP_BRIGHTNESS_LIST_ORDER, MAP_BRIGHTNESS_NEUTRAL_ADAPTATION, MAP_BRIGHTNESS_PERCENTS_ADAPTATION,
  MAP_BRIGHTNESS_ROW, mapBrightnessArchive, mapBrightnessKey, mapBrightnessList, mapInPlay, readMapBrightness, resetAllMapBrightness,
  saveMapBrightness, setMapInPlay,
} from '../src/mapBrightness';
import { FIRST_RELEASE_MAPS, PLAY_LIST_FIRST_RELEASE_READING } from '@s2u/ui';
import { mapDisplayName } from '@s2u/archive/mapNames';
import { missionMapPath } from '../src/lobbyMatch';
import { stemOf } from '../src/simMap';
import { PAGE_SETTING_KEYS, reportOnce } from '../src/pageStore';
import { liveOptions } from '../src/console/adapters/options';

/**
 * LATER 1666 BRIGHTNESS-PER-MAP (product track, a browser adaptation; the owner, 2026-11-23: "in game brightness slider
 * should map to the default. perhaps an easy route to per map brightness below it or via square if it's easy."): a value
 * per map, kept in this browser, layered over the original's one BRIGHTNESS factor (`../src/brightness`); neutral (100%)
 * is the map's own picture, the global factor unchanged. Shown as one row under BRIGHTNESS while a map is in play.
 */
function memory(initial: Record<string, string> = {}): Settings {
  const data = new Map(Object.entries(initial));
  return new Settings(() => ({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: (k) => { data.delete(k); } }), reportOnce(() => {}));
}

beforeEach(() => { localStorage.clear(); setMapInPlay(null); setBrightness(0.5); });
afterEach(() => { localStorage.clear(); setMapInPlay(null); setMapBrightnessScale(1); setBrightness(0.5); });

describe('LATER 1666: the per-map value, saved per map in this browser', () => {
  it('the key is one of the page\'s; the values run 50%-150% in fives with 100% neutral', () => {
    expect(PAGE_SETTING_KEYS).toContain(MAP_BRIGHTNESS_KEY);
    expect(MAP_BRIGHTNESS_NEUTRAL_ADAPTATION).toBe(1);
    expect(MAP_BRIGHTNESS_PERCENTS_ADAPTATION[0]).toBe(50);
    expect(MAP_BRIGHTNESS_PERCENTS_ADAPTATION.at(-1)).toBe(150);
    expect(MAP_BRIGHTNESS_PERCENTS_ADAPTATION).toContain(100);
    expect(MAP_BRIGHTNESS_PERCENTS_ADAPTATION.length).toBe(21);
  });

  it('saved and restored per map key; another map stays neutral', () => {
    const s = memory();
    expect(readMapBrightness('frost', s)).toBe(1);
    saveMapBrightness('frost', 1.25, s);
    saveMapBrightness('night', 0.8, s);
    expect(readMapBrightness('frost', s)).toBe(1.25);
    expect(readMapBrightness('night', s)).toBe(0.8);
    expect(readMapBrightness('crossroads', s)).toBe(1);
    saveMapBrightness('frost', 1, s);                                  // back to neutral: the map's entry dropped
    expect(readMapBrightness('frost', s)).toBe(1);
    expect(JSON.parse(s.get(MAP_BRIGHTNESS_KEY)!)).toEqual({ night: 80 });
  });

  it('a missing, corrupt or off-grid store reads as neutral', () => {
    expect(readMapBrightness('frost', memory())).toBe(1);
    expect(readMapBrightness('frost', memory({ [MAP_BRIGHTNESS_KEY]: '{not json' }))).toBe(1);
    expect(readMapBrightness('frost', memory({ [MAP_BRIGHTNESS_KEY]: '[1,2]' }))).toBe(1);
    expect(readMapBrightness('frost', memory({ [MAP_BRIGHTNESS_KEY]: '{"frost":"bright"}' }))).toBe(1);
    expect(readMapBrightness('frost', memory({ [MAP_BRIGHTNESS_KEY]: '{"frost":101}' }))).toBe(1);
    expect(readMapBrightness('frost', memory({ [MAP_BRIGHTNESS_KEY]: '{"frost":900}' }))).toBe(1);
    const broken = new Settings(() => { throw new Error('blocked'); }, reportOnce(() => {}));
    expect(readMapBrightness('frost', broken)).toBe(1);
  });

  it('the map in play takes its own value on the screens; no map in play is neutral', () => {
    const a = document.createElement('canvas');
    document.body.append(a);
    frameCanvas(a);
    saveMapBrightness('frost', 1.2);
    setMapInPlay('frost');
    expect(mapInPlay()).toBe('frost');
    expect(a.style.filter).toBe('brightness(1.2)');
    setMapInPlay('night');                                             // nothing saved for it: the global factor alone
    expect(a.style.filter).toBe('');
    setMapInPlay('frost');
    setMapInPlay(null);
    expect(mapInPlay()).toBeNull();
    expect(a.style.filter).toBe('');
    setBrightness(1);
    expect(a.style.filter).toBe(brightnessFilter(1));                  // the original's own filter, untouched
    a.remove();
  });
});

describe('LATER 1666: the Options row under BRIGHTNESS', () => {
  const make = () => liveOptions(() => {}, { signedIn: () => false, pads: () => [], touch: () => false });
  const display = (o: ReturnType<typeof make>) => o.categories().find((c) => c.id === 'video')!.rows;   // LUI-2: the Video tab

  it('absent with no map in play', () => {
    const o = make();
    expect(display(o).map((r) => r.id)).toContain('BRIGHTNESS');
    expect(display(o).map((r) => r.id)).not.toContain(MAP_BRIGHTNESS_ROW);
    o.set(MAP_BRIGHTNESS_ROW, 0);                                      // inert: nothing is written
    expect(localStorage.getItem(MAP_BRIGHTNESS_KEY)).toBeNull();
    o.dispose();
  });

  it('with a map in play: directly under BRIGHTNESS, at the map\'s own value, saved per map and applied live', () => {
    setMapInPlay('frost');
    const o = make();
    const ids = display(o).map((r) => r.id);
    expect(ids.indexOf(MAP_BRIGHTNESS_ROW)).toBe(ids.indexOf('BRIGHTNESS') + 1);
    const row = display(o).find((r) => r.id === MAP_BRIGHTNESS_ROW)!;
    const neutral = MAP_BRIGHTNESS_PERCENTS_ADAPTATION.indexOf(100);
    expect(row.values).toEqual(MAP_BRIGHTNESS_PERCENTS_ADAPTATION.map((p) => `${p}%`));
    expect(row.def).toBe(neutral);
    expect(row.locked).toBeUndefined();
    expect(row.note).toMatch(/this browser/i);
    expect(o.value(MAP_BRIGHTNESS_ROW)).toBe(neutral);                 // starts at the map's own value
    const a = document.createElement('canvas');
    document.body.append(a);
    frameCanvas(a);
    expect(o.step).toBeDefined();                                       // the adapter's optional step (TS2722 at the box's typecheck)
    o.step!(MAP_BRIGHTNESS_ROW, 1);
    expect(readMapBrightness('frost')).toBe(1.05);
    expect(a.style.filter).toBe('brightness(1.05)');
    setMapInPlay('night');
    expect(o.value(MAP_BRIGHTNESS_ROW)).toBe(neutral);                 // another map: its own (neutral)
    setMapInPlay('frost');
    expect(o.value(MAP_BRIGHTNESS_ROW)).toBe(neutral + 1);
    o.reset(MAP_BRIGHTNESS_ROW);
    expect(readMapBrightness('frost')).toBe(1);
    expect(a.style.filter).toBe('');
    a.remove();
    o.dispose();
  });
});

/**
 * LATER 1913 MAP-BRIGHTNESS-LIST (product track, a browser adaptation; the owner, 2026-11-30: "we were meant to have a
 * launcher sub-ui with each maps per map brightness"): the store's side of the launcher's list -- every offered map, by
 * the key the match writes, and a reset of them all.
 */
describe('LATER 1913: the list of every offered map\'s own brightness', () => {
  it('is labelled as an adaptation', () => {
    expect(MAP_BRIGHTNESS_LIST_ADAPTATION).toMatch(/launcher/);
  });

  it('keys each map as the match does: mission mp<n> -> RUN/MP<n>.ZDB -> the loaded map\'s archive MP<n>', () => {
    for (const n of FIRST_RELEASE_MAPS) {
      expect(mapBrightnessArchive(n)).toBe(stemOf(missionMapPath(`mp${n}`)!));
      expect(mapBrightnessArchive(n)).toBe(`MP${n}`);
    }
  });

  it('lists every FIRST_RELEASE_MAPS map in order, by display name, an offered day version after its map (HS-080), at 100% with nothing stored', () => {
    const list = mapBrightnessList(memory());
    const day = (n: number): boolean => n === 5 || n === 8;
    expect(list.map((r) => r.archive)).toEqual(MAP_BRIGHTNESS_LIST_ORDER.flatMap((n) => (day(n) ? [`MP${n}`, `MP${n}-day`] : [`MP${n}`])));
    expect(list.map((r) => r.name)).toEqual(MAP_BRIGHTNESS_LIST_ORDER.flatMap((n) => (day(n) ? [mapDisplayName(n), `${mapDisplayName(n)} (Day)`] : [mapDisplayName(n)])));
  });

  // The review's F1: the list is CREATE GAME's own row order (`missionlist.rdr`'s, as `PLAY_LIST_FIRST_RELEASE_READING`
  // names it), the offered set exactly -- not FIRST_RELEASE_MAPS' stem order.
  it("is CREATE GAME's row order: the offered set exactly, in the order PLAY_LIST_FIRST_RELEASE_READING names", () => {
    const list = mapBrightnessList();
    expect([...MAP_BRIGHTNESS_LIST_ORDER].sort((a, b) => a - b)).toEqual([...FIRST_RELEASE_MAPS]);
    const named = MAP_BRIGHTNESS_LIST_ORDER.map((n) => PLAY_LIST_FIRST_RELEASE_READING.indexOf(mapDisplayName(n)));
    expect(named.every((at) => at >= 0)).toBe(true);
    expect(named).toEqual([...named].sort((a, b) => a - b));
    expect(MAP_BRIGHTNESS_LIST_ORDER[0]).toBe(51);   // Vigilance first, as the screen draws it
    expect(list.map((r) => r.name)).toContain('The Mixer');
    expect(list.map((r) => r.name)).toContain('Foxhunt');
    expect(list.map((r) => r.name)).toContain('Requiem');                                          // OT.R193
    expect(list.map((r) => r.name)).toContain('Chain Reaction');                                   // R993
    expect(MAP_BRIGHTNESS_LIST_ORDER.indexOf(81)).toBe(MAP_BRIGHTNESS_LIST_ORDER.indexOf(73) + 1);  // after Sandstorm (SS; Crossroads before it), as CREATE GAME draws it
    expect(MAP_BRIGHTNESS_LIST_ORDER.indexOf(83)).toBe(MAP_BRIGHTNESS_LIST_ORDER.indexOf(81) + 1);  // Requiem after Chain Reaction
    expect(list.map((r) => r.name)).toContain('Death Trap');                                       // DT
    expect(MAP_BRIGHTNESS_LIST_ORDER.indexOf(11)).toBe(MAP_BRIGHTNESS_LIST_ORDER.indexOf(8) + 1);   // after Rat's Nest, as CREATE GAME draws it
    expect(MAP_BRIGHTNESS_LIST_ORDER.indexOf(12)).toBe(MAP_BRIGHTNESS_LIST_ORDER.indexOf(11) + 1);  // The Ruins after Death Trap
    expect(list.map((r) => r.name)).toContain('Sujo');                                             // SJ
    expect(MAP_BRIGHTNESS_LIST_ORDER.indexOf(61)).toBe(MAP_BRIGHTNESS_LIST_ORDER.indexOf(53) + 1);  // after Foxhunt, as CREATE GAME draws it
    expect(MAP_BRIGHTNESS_LIST_ORDER.indexOf(64)).toBe(MAP_BRIGHTNESS_LIST_ORDER.indexOf(61) + 1);  // Shadow Falls after Sujo
    expect(list.map((r) => r.name)).toContain('Sandstorm');                                        // SS
    expect(MAP_BRIGHTNESS_LIST_ORDER.indexOf(73)).toBe(MAP_BRIGHTNESS_LIST_ORDER.indexOf(72) + 1);  // after Crossroads, as CREATE GAME draws it
    expect(list.every((r) => r.percent === 100)).toBe(true);
  });

  it('a value set for a map is the one the match\'s key reads, and the in-play map follows; and vice versa', () => {
    const a = document.createElement('canvas');
    document.body.append(a);
    frameCanvas(a);
    saveMapBrightness(mapBrightnessArchive(72), 1.3);
    expect(readMapBrightness('MP72')).toBe(1.3);
    expect(mapBrightnessList().find((r) => r.archive === 'MP72')!.percent).toBe(130);
    setMapInPlay('MP72');                                                // the match's place
    expect(a.style.filter).toBe('brightness(1.3)');
    saveMapBrightness('MP72', 0.9);                                      // the in-match row's write
    expect(mapBrightnessList().find((r) => r.archive === 'MP72')!.percent).toBe(90);
    a.remove();
  });

  it('Reset all leaves no entry (the key gone), every row 100%, and the map in play neutral', () => {
    const a = document.createElement('canvas');
    document.body.append(a);
    frameCanvas(a);
    saveMapBrightness('MP1', 0.5);
    saveMapBrightness('MP52', 1.5);
    setMapInPlay('MP52');
    expect(a.style.filter).toBe('brightness(1.5)');
    resetAllMapBrightness();
    expect(localStorage.getItem(MAP_BRIGHTNESS_KEY)).toBeNull();
    expect(mapBrightnessList().every((r) => r.percent === 100)).toBe(true);
    expect(a.style.filter).toBe('');
    a.remove();
  });

  it('an invalid or missing record reads 100% everywhere', () => {
    for (const raw of ['{not json', '[1,2]', '{"MP1":"bright"}', '{"MP1":101}', '{"MP1":900}']) {
      expect(mapBrightnessList(memory({ [MAP_BRIGHTNESS_KEY]: raw })).every((r) => r.percent === 100)).toBe(true);
    }
  });
});

/** HS-080: the day and the night version of a map drew with one saved brightness, so setting one spoiled the other. */
describe('HS-080: a map\'s day and night versions each keep their own brightness', () => {
  const stored = (s: Settings): unknown => JSON.parse(s.get(MAP_BRIGHTNESS_KEY) ?? 'null');

  it('a version\'s key is its own; no version, the fan map and a pair off the table are the map\'s', () => {
    expect(mapBrightnessKey('MP5', 'day')).toBe('MP5-day');
    expect(mapBrightnessKey('MP6', 'night')).toBe('MP6-night');
    for (const v of [undefined, null, 'night', 'dusk']) expect(mapBrightnessKey('MP5', v)).toBe('MP5');
    expect(mapBrightnessKey('MP72', 'xmas')).toBe('MP72');
    expect(mapBrightnessKey('MP1', 'day')).toBe('MP1');
  });

  it('a value saved while they shared one counts for both', () => {
    const s = memory({ [MAP_BRIGHTNESS_KEY]: '{"MP5":130}' });
    expect(readMapBrightness('MP5', s)).toBe(1.3);
    expect(readMapBrightness('MP5-day', s)).toBe(1.3);
    expect(mapBrightnessList(s).filter((r) => r.percent !== 100).map((r) => [r.archive, r.percent])).toEqual([['MP5', 130], ['MP5-day', 130]]);
  });

  it('setting the day version leaves the night one, also at 100%', () => {
    const s = memory({ [MAP_BRIGHTNESS_KEY]: '{"MP5":130}' });
    saveMapBrightness('MP5-day', 0.8, s);
    expect([readMapBrightness('MP5', s), readMapBrightness('MP5-day', s)]).toEqual([1.3, 0.8]);
    saveMapBrightness('MP5-day', 1, s);
    expect([readMapBrightness('MP5', s), readMapBrightness('MP5-day', s)]).toEqual([1.3, 1]);
    expect(stored(s)).toEqual({ MP5: 130, 'MP5-day': 100 });
  });

  it('setting the night version leaves the day one what it read, the old shared value too', () => {
    const s = memory({ [MAP_BRIGHTNESS_KEY]: '{"MP5":130}' });
    saveMapBrightness('MP5', 1.2, s);
    expect([readMapBrightness('MP5', s), readMapBrightness('MP5-day', s)]).toEqual([1.2, 1.3]);
    saveMapBrightness('MP5', 1, s);
    expect([readMapBrightness('MP5', s), readMapBrightness('MP5-day', s)]).toEqual([1, 1.3]);
    const fresh = memory();
    saveMapBrightness('MP5', 0.7, fresh);
    expect([readMapBrightness('MP5', fresh), readMapBrightness('MP5-day', fresh)]).toEqual([0.7, 1]);
  });

  it('both back at 100% leaves nothing stored, and a map without versions is stored as before', () => {
    const s = memory();
    saveMapBrightness('MP5', 0.7, s);
    saveMapBrightness('MP5', 1, s);
    expect(s.get(MAP_BRIGHTNESS_KEY)).toBeNull();
    saveMapBrightness('MP1', 0.7, s);
    expect(stored(s)).toEqual({ MP1: 70 });
  });

  it('the version in play follows its own value, never the other\'s', () => {
    const a = document.createElement('canvas');
    document.body.append(a);
    frameCanvas(a);
    setMapInPlay('MP5-day');
    saveMapBrightness('MP5', 1.5);
    expect(a.style.filter).toBe('');
    saveMapBrightness('MP5-day', 0.8);
    expect(a.style.filter).toBe('brightness(0.8)');
    a.remove();
  });
});
