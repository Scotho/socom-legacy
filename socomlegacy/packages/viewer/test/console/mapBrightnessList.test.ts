// @vitest-environment jsdom
/**
 * LATER 1913 MAP-BRIGHTNESS-LIST (product track, **a browser adaptation** with no original; the owner, Scotho, 2026-11-30:
 * "we were meant to have a launcher sub-ui with each maps per map brightness"): Options > Display carries a
 * 'Brightness per map' link row directly after Saturation, which pushes a Settings panel (the Theme & background / Export
 * pattern) with one row per offered map (`@s2u/ui` `FIRST_RELEASE_MAPS`, in order, by display name) at LATER 1666's
 * per-map value, under the same key the match writes, and a 'Reset all to 100%' row.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIRST_RELEASE_MAPS } from '@s2u/ui';
import { mapDisplayName } from '@s2u/archive/mapNames';
import { ConsoleController } from '../../src/console/grammar';
import {
  liveOptions, MAP_BRIGHTNESS_LIST_RESET_ROW, mapBrightnessListRow, type LiveOptions,
} from '../../src/console/adapters/options';
import { sampleAdapters } from '../../src/console/sampleAdapters';
import {
  createState, MAP_BRIGHTNESS_LIST_ROW, optRowsNow, PANEL_LINK_ROW, SETTINGS_EXPORT_ROW, THEME_PANEL_ROW, type Adapters,
} from '../../src/console/state';
import { PICTURE_SATURATION_ROW } from '../../src/pictureSaturation';
import {
  MAP_BRIGHTNESS_KEY, MAP_BRIGHTNESS_LIST_ADAPTATION, MAP_BRIGHTNESS_LIST_ORDER, MAP_BRIGHTNESS_PERCENTS_ADAPTATION, MAP_BRIGHTNESS_ROW,
  readMapBrightness, saveMapBrightness, setMapInPlay,
} from '../../src/mapBrightness';
import { frameCanvas, setMapBrightnessScale } from '../../src/brightness';
import { XFER_OUT_PREFIX } from '../../src/console/settingsTransferPanel';

const flush = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); };
const P100 = MAP_BRIGHTNESS_PERCENTS_ADAPTATION.indexOf(100);
const LABEL = 'Brightness per map';

let live: LiveOptions[] = [];
beforeEach(() => { localStorage.clear(); setMapInPlay(null); });
afterEach(() => { for (const o of live.splice(0)) o.dispose(); localStorage.clear(); setMapInPlay(null); setMapBrightnessScale(1); });

function rig() {
  const options = liveOptions(() => {}, { signedIn: () => false, pads: () => [], touch: () => false, files: { download: () => true, choose: async () => null } });
  live.push(options);
  const A: Adapters = { ...sampleAdapters(), options };
  const S = createState(A);
  const c = new ConsoleController(S, A, { render: vi.fn(), announce: vi.fn(), fit: vi.fn() });
  return { options, A, S, c };
}
const display = (o: LiveOptions) => o.categories().find((c) => c.id === 'video')!.rows;   // LUI-2: the Video tab
/** Opens Display and pushes the panel by its link row's Cross. */
function openPanel() {
  const r = rig();
  r.c.doAct('opt:video');   // LUI-2: Video (was Display)
  r.S.opt.zone = 'rows';
  r.S.opt.row = optRowsNow(r.S, r.A).findIndex((x) => x.id === MAP_BRIGHTNESS_LIST_ROW);
  r.c.press('cross');
  return r;
}
const at = (r: ReturnType<typeof rig>, id: string): void => { r.S.opt.row = optRowsNow(r.S, r.A).findIndex((x) => x.id === id); };

describe('LATER 1913: the Display row', () => {
  it('is labelled an adaptation', () => {
    expect(MAP_BRIGHTNESS_LIST_ADAPTATION).toMatch(/launcher/);
  });

  it("sits directly after Brightness, before Saturation (LUI-2: the plan order), a link row 'Brightness per map' whose action is 'Adjust', its words the brief's", () => {
    const { options } = rig();
    const ids = display(options).map((r) => r.id);
    expect(ids.indexOf(MAP_BRIGHTNESS_LIST_ROW)).toBe(ids.indexOf('BRIGHTNESS') + 1);
    expect(ids.indexOf(PICTURE_SATURATION_ROW)).toBe(ids.indexOf(MAP_BRIGHTNESS_LIST_ROW) + 1);
    const row = display(options).find((r) => r.id === MAP_BRIGHTNESS_LIST_ROW)!;
    expect(row.label).toBe(LABEL);
    expect(row.action).toBe('Adjust');
    expect(row.link).toBe(true);
    expect(row.about).toBe('Each map’s own brightness, on top of Brightness: 100% is the map as the game draws it. A browser option, not part of the game.');
    expect(row.note).toBe('Saved to this browser.');
    expect(PANEL_LINK_ROW['map-brightness']).toBe(MAP_BRIGHTNESS_LIST_ROW);
  });

  it("with a map in play the order is BRIGHTNESS, the map row, the list, then Saturation", () => {
    setMapInPlay('MP1');
    const { options } = rig();
    const ids = display(options).map((r) => r.id);
    const b = ids.indexOf('BRIGHTNESS');
    expect(ids.slice(b, b + 4)).toEqual(['BRIGHTNESS', MAP_BRIGHTNESS_ROW, MAP_BRIGHTNESS_LIST_ROW, PICTURE_SATURATION_ROW]);   // LUI-2: the plan order
  });

  it("its Cross pushes the 'Brightness per map' panel; Circle returns to the link row", () => {
    const r = openPanel();
    expect(r.S.opt.panel).toBe('map-brightness');
    expect(r.options.panel!('map-brightness')!.label).toBe(LABEL);
    r.c.press('circle');
    expect(r.S.opt.panel).toBeUndefined();
    expect(optRowsNow(r.S, r.A)[r.S.opt.row]!.id).toBe(MAP_BRIGHTNESS_LIST_ROW);
  });
});

describe('LATER 1913: the panel', () => {
  it('lists every FIRST_RELEASE_MAPS map in order by display name, an offered day version after its map (HS-080), then Reset all to 100%', () => {
    const r = openPanel();
    const rows = optRowsNow(r.S, r.A);
    const day = (n: number): boolean => n === 5 || n === 8;
    expect(rows.length).toBe(FIRST_RELEASE_MAPS.length + 2 + 1);
    expect(rows.slice(0, -1).map((x) => x.label)).toEqual(MAP_BRIGHTNESS_LIST_ORDER.flatMap((n) => (day(n) ? [mapDisplayName(n), `${mapDisplayName(n)} (Day)`] : [mapDisplayName(n)])));
    expect(rows.slice(0, -1).map((x) => x.id)).toEqual(MAP_BRIGHTNESS_LIST_ORDER.flatMap((n) => (day(n) ? [`MP${n}`, `MP${n}-day`] : [`MP${n}`]).map(mapBrightnessListRow)));
    expect(rows.map((x) => x.label)).toContain('The Mixer');
    expect(rows.map((x) => x.label)).toContain('Foxhunt');
    for (const x of rows.slice(0, -1)) {
      expect(x.values).toEqual(MAP_BRIGHTNESS_PERCENTS_ADAPTATION.map((p) => `${p}%`));
      expect(x.def).toBe(P100);
      expect(r.options.value(x.id)).toBe(P100);
      expect(x.about).toBe('100% is the map as the game draws it. Saved to this browser. A browser option, not part of the game.');
    }
    const reset = rows.at(-1)!;
    expect(reset.id).toBe(MAP_BRIGHTNESS_LIST_RESET_ROW);
    expect(reset.label).toBe('Reset all to 100%');
    expect(reset.action).toBe('Reset');
    expect(reset.values).toBeUndefined();
  });

  it("a panel value is readMapBrightness('MP<n>') and the in-match row's with that map in play; and the reverse", () => {
    const { options } = rig();
    options.set(mapBrightnessListRow('MP72'), MAP_BRIGHTNESS_PERCENTS_ADAPTATION.indexOf(130));
    expect(readMapBrightness('MP72')).toBe(1.3);
    setMapInPlay('MP72');                                       // the match's place (matchMount's archive)
    expect(options.value(MAP_BRIGHTNESS_ROW)).toBe(MAP_BRIGHTNESS_PERCENTS_ADAPTATION.indexOf(130));
    options.set(MAP_BRIGHTNESS_ROW, MAP_BRIGHTNESS_PERCENTS_ADAPTATION.indexOf(85));   // the in-match row's write
    expect(options.value(mapBrightnessListRow('MP72'))).toBe(MAP_BRIGHTNESS_PERCENTS_ADAPTATION.indexOf(85));
    expect(options.value(mapBrightnessListRow('MP71'))).toBe(P100);
  });

  it('a value set in the list applies to the map in play at once (the store\'s own apply)', () => {
    const a = document.createElement('canvas');
    document.body.append(a);
    frameCanvas(a);
    setMapInPlay('MP8');
    const { options } = rig();
    options.set(mapBrightnessListRow('MP8'), MAP_BRIGHTNESS_PERCENTS_ADAPTATION.indexOf(120));
    expect(a.style.filter).toBe('brightness(1.2)');
    a.remove();
  });

  it('Reset all to 100% leaves no entry (the key gone) and every row reads 100%', async () => {
    saveMapBrightness('MP1', 0.5);
    saveMapBrightness('MP52', 1.5);
    const r = openPanel();
    at(r, MAP_BRIGHTNESS_LIST_RESET_ROW);
    r.c.press('cross');
    await flush();
    expect(localStorage.getItem(MAP_BRIGHTNESS_KEY)).toBeNull();
    for (const x of optRowsNow(r.S, r.A).slice(0, -1)) expect(r.options.value(x.id)).toBe(P100);
    expect(r.S.opt.panel).toBe('map-brightness');               // the panel stays
  });

  it('an invalid or missing record reads 100% on every row', () => {
    for (const raw of ['{not json', '[1,2]', '{"MP1":"bright"}', '{"MP1":101}', '{"MP1":900}']) {
      localStorage.setItem(MAP_BRIGHTNESS_KEY, raw);
      const { options } = rig();
      for (const n of FIRST_RELEASE_MAPS) expect(options.value(mapBrightnessListRow(`MP${n}`))).toBe(P100);
    }
  });
});

describe('LATER 1913: the pad, the pointer and the touch in the panel', () => {
  it('Left / Right step a map row, Square resets it, Circle backs out', () => {
    const r = openPanel();
    at(r, mapBrightnessListRow('MP5'));
    r.c.press('right');
    expect(readMapBrightness('MP5')).toBe(1.05);
    r.c.press('right');
    r.c.press('left');
    expect(readMapBrightness('MP5')).toBe(1.05);
    expect(r.S.opt.panel).toBe('map-brightness');               // Left on a valued row steps, it does not back out
    r.c.press('square');
    expect(readMapBrightness('MP5')).toBe(1);
    expect(localStorage.getItem(MAP_BRIGHTNESS_KEY)).toBeNull();
    // the review's F2: Square says what it reset, as on any settings row
    expect(r.S.toast).toBe(`${mapDisplayName(5)} reset to 100%`);
    r.c.press('circle');
    expect(r.S.opt.panel).toBeUndefined();
  });

  it('Up / Down walk the rows; Left on the Reset row (no values) still backs out', () => {
    const r = openPanel();
    expect(r.S.opt.row).toBe(0);
    r.c.press('down');
    expect(optRowsNow(r.S, r.A)[r.S.opt.row]!.label).toBe(mapDisplayName(MAP_BRIGHTNESS_LIST_ORDER[1]!));
    for (let i = 0; i < 22; i++) r.c.press('down');
    expect(optRowsNow(r.S, r.A)[r.S.opt.row]!.id).toBe(MAP_BRIGHTNESS_LIST_RESET_ROW);
    r.c.press('left');
    expect(r.S.opt.panel).toBeUndefined();
    expect(optRowsNow(r.S, r.A)[r.S.opt.row]!.id).toBe(MAP_BRIGHTNESS_LIST_ROW);
  });

  it("a pointer's step and a tap on the slider's track set a map row", () => {
    const r = openPanel();
    const i = optRowsNow(r.S, r.A).findIndex((x) => x.id === mapBrightnessListRow('MP12'));
    r.c.pointer('optstep', { i: String(i), d: '-1' } as DOMStringMap);
    expect(readMapBrightness('MP12')).toBe(0.95);
    expect(r.c.optSlide(i, 1)).toBe(true);
    expect(readMapBrightness('MP12')).toBe(1.5);
  });
});

describe('LATER 1913: the existing panels behave as before', () => {
  it('Theme & background: Left backs out; Right and Square do nothing on its rows', () => {
    const r = rig();
    r.c.doAct('opt:launcher');   // LUI-2: Launcher (was Appearance)
    r.S.opt.zone = 'rows';
    at(r, THEME_PANEL_ROW);
    r.c.press('cross');
    expect(r.S.opt.panel).toBe('theme');
    r.c.press('down');
    const row = r.S.opt.row;
    const before = localStorage.length;
    r.c.press('right');
    r.c.press('square');
    expect(r.S.opt.panel).toBe('theme');
    expect(r.S.opt.row).toBe(row);
    expect(localStorage.length).toBe(before);
    r.c.press('left');
    expect(r.S.opt.panel).toBeUndefined();
  });

  it('Export settings: on a category checkbox, Right and Square change nothing and Left backs out', () => {
    const r = rig();
    r.c.doAct('opt:system');   // LUI-2: System (was the tab id app)
    r.S.opt.zone = 'rows';
    at(r, SETTINGS_EXPORT_ROW);
    r.c.press('cross');
    expect(r.S.opt.panel).toBe('settings-export');
    const box = optRowsNow(r.S, r.A)[0]!;
    expect(box.id.startsWith(XFER_OUT_PREFIX)).toBe(true);
    r.c.press('cross');                                         // Cross flips it, as before
    const held = r.options.value(box.id);
    r.c.press('right');
    r.c.press('square');
    expect(r.options.value(box.id)).toBe(held);
    expect(r.S.opt.panel).toBe('settings-export');
    r.c.press('left');
    expect(r.S.opt.panel).toBeUndefined();
  });
});

describe('LATER 1913: Square in the panel (the test gap both delta reads named)', () => {
  /** The panel open with a recording cue (as lr37Sounds records them). */
  function heard() {
    const r = openPanel();
    const played: string[] = [];
    r.A.cue = { selection: () => { played.push('move'); }, play: (k) => { played.push(k); } };
    return { r, played };
  }

  it('Square on a map already at 100% plays NO cue and changes nothing, but still says what it is at', () => {
    const { r, played } = heard();
    at(r, mapBrightnessListRow('MP5'));
    played.length = 0;
    r.c.press('square');
    expect(played).not.toContain('toggle');
    expect(readMapBrightness('MP5')).toBe(1);
    expect(localStorage.getItem(MAP_BRIGHTNESS_KEY)).toBeNull();
    expect(r.S.toast).toBe(`${mapDisplayName(5)} reset to 100%`);
  });

  it('Square on a changed map plays the toggle cue once and resets it', () => {
    const { r, played } = heard();
    at(r, mapBrightnessListRow('MP5'));
    r.c.press('right');
    played.length = 0;
    r.c.press('square');
    expect(played.filter((k) => k === 'toggle')).toHaveLength(1);
    expect(readMapBrightness('MP5')).toBe(1);
  });

  it("Square on 'Reset all to 100%' (no default) does nothing: no cue, no reset, still in the panel", () => {
    const { r, played } = heard();
    at(r, mapBrightnessListRow('MP12'));
    r.c.press('right');
    expect(readMapBrightness('MP12')).toBe(1.05);
    at(r, MAP_BRIGHTNESS_LIST_RESET_ROW);
    played.length = 0;
    r.c.press('square');
    expect(played).not.toContain('toggle');
    expect(readMapBrightness('MP12')).toBe(1.05);
    expect(r.S.opt.panel).toBe('map-brightness');
  });
});
