// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Mesh, Vector2, type MeshBasicMaterial, type Scene } from 'three';
import { Settings } from '@s2u/card';
import { PAGE_SETTING_KEYS, reportOnce } from '../src/pageStore';
import {
  CROSSHAIR_COLOUR_ADAPTATION, CROSSHAIR_COLOUR_BYTES_ADAPTATION, CROSSHAIR_COLOUR_DEFAULT_ADAPTATION, CROSSHAIR_COLOUR_KEY, CROSSHAIR_COLOUR_VALUES,
  CROSSHAIR_COLOUR_WORDS, CROSSHAIR_CUSTOM_DEFAULT_ADAPTATION, CROSSHAIR_CUSTOM_KEY, CROSSHAIR_ORIGINAL_SWATCH, crosshairHexLabel, crosshairSwatch,
  crosshairTint, observeCrosshairColour, parseCrosshairHex, readCrosshairColour, readCrosshairCustom, readCrosshairTint, saveCrosshairColour,
  saveCrosshairCustom, type CrosshairTint,
} from '../src/crosshairColour';
import { ARM_TINT, Reticle, RETICLE_SETS, reticleTint, type ReticleColour } from '../src/reticle';
import {
  CROSSHAIR_COLOUR_ROW, CROSSHAIR_CUSTOM_BAD, CROSSHAIR_CUSTOM_CAP, CROSSHAIR_CUSTOM_LEAD, CROSSHAIR_CUSTOM_ROW, CROSSHAIR_CUSTOM_TITLE, CROSSHAIR_PICK_NEEDS_CLICK,
  CROSSHAIR_PICK_ROW, JOIN_LEAVE_LINE_ROW, liveOptions,
} from '../src/console/adapters/options';
import { COLOUR_PICKER_MARK, domColourPicker, PICKER_ANCHOR_INSET_PX, PICKER_BOX_PX, rowAnchor, type ColourPicker, type PickerAnchor } from '../src/console/colourPicker';
import { bootConsole, type ConsolePage } from '../src/console/app';
import { rowHtml } from '../src/console/render/rows';
import { sampleAdapters } from '../src/console/sampleAdapters';
import type { Adapters } from '../src/console/state';
import { exportSettings, importSettings, readSettingsFile, SETTINGS_FILE_FORMAT, TRANSFER_CATEGORIES } from '../src/settingsTransfer';
import { mountShell } from './console/shell';

/**
 * CROSSHAIR-COLOUR (product track, **a browser adaptation** with no original; proposed for the owner's ruling): the
 * reticle's resting colour as a setting kept in this browser. The original draws the four arms -- white bitmaps -- in a
 * colour of its own (`FUN_00215c10`): (200, 200, 24) at rest, green on a teammate, red on an identified enemy, grey over a
 * blocked muzzle, a climb or an unarmed rocket, dark grey (24, 24, 24; LATER 2040) with nothing left to fire
 * (`../src/reticle` `GAME_COLOUR`). The setting replaces the resting colour alone, by the same tint: Original, the
 * default, is the game's own and changes nothing; a named colour or the player's own hex code (Custom) is drawn at rest.
 * Every other colour is the game's signal and stays, whichever is chosen.
 */
function memory(initial: Record<string, string> = {}): { data: Map<string, string>; settings: Settings } {
  const data = new Map(Object.entries(initial));
  return { data, settings: new Settings(() => ({ getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); }, removeItem: (k) => { data.delete(k); } }), reportOnce(() => {})) };
}
const six = (c: readonly number[]): number[] => c.map((v) => Math.round(v * 1e6) / 1e6);
const CYAN = crosshairTint('cyan')!;

beforeEach(() => { localStorage.clear(); });
afterEach(() => { localStorage.clear(); });

describe('CROSSHAIR-COLOUR: the setting, a browser key (s2u.viewer.crosshairColour), Original by default', () => {
  it("the key is one of the page's keys; Original leads and is the default, Custom is last; every choice has its word", () => {
    expect(CROSSHAIR_COLOUR_KEY).toBe('s2u.viewer.crosshairColour');
    expect(PAGE_SETTING_KEYS).toContain(CROSSHAIR_COLOUR_KEY);
    expect(CROSSHAIR_COLOUR_VALUES[0]).toBe('original');
    expect(CROSSHAIR_COLOUR_DEFAULT_ADAPTATION).toBe('original');
    expect(CROSSHAIR_COLOUR_VALUES).toEqual(['original', 'white', 'cyan', 'blue', 'purple', 'pink', 'orange', 'red', 'green', 'custom']);
    expect(CROSSHAIR_COLOUR_VALUES.map((v) => CROSSHAIR_COLOUR_WORDS[v])).toEqual(['Original', 'White', 'Cyan', 'Blue', 'Purple', 'Pink', 'Orange', 'Red', 'Green', 'Custom']);
  });

  it("red and green can be chosen: the choice is the player's", () => {
    expect(CROSSHAIR_COLOUR_VALUES).toContain('red');
    expect(CROSSHAIR_COLOUR_VALUES).toContain('green');
  });

  it('reads Original unset or unknown, and what was saved', () => {
    const { settings, data } = memory();
    expect(readCrosshairColour(settings)).toBe('original');
    expect(readCrosshairTint(settings)).toBeNull();
    data.set(CROSSHAIR_COLOUR_KEY, 'chartreuse');
    expect(readCrosshairColour(settings)).toBe('original');
    expect(saveCrosshairColour('cyan', settings)).toBe(true);
    expect(data.get(CROSSHAIR_COLOUR_KEY)).toBe('cyan');
    expect(readCrosshairColour(settings)).toBe('cyan');
    expect(readCrosshairTint(settings)).toEqual(CYAN);
  });

  it('a save tells the observers the tint to draw (none for Original); a stop ends it', () => {
    const m = memory();
    const heard: (CrosshairTint | null)[] = [];
    const off = observeCrosshairColour((t) => heard.push(t));
    saveCrosshairColour('red', m.settings);
    saveCrosshairColour('original', m.settings);
    off();
    saveCrosshairColour('pink', m.settings);
    expect(heard).toEqual([crosshairTint('red'), null]);
  });

  it('a save the store refuses tells no observer, so a match never draws a colour this browser did not keep', () => {
    const heard: (CrosshairTint | null)[] = [];
    const off = observeCrosshairColour((t) => heard.push(t));
    const refused = new Settings(() => ({ getItem: () => null, setItem: () => { throw new Error('quota'); }, removeItem: () => {} }), reportOnce(() => {}));
    expect(saveCrosshairColour('red', refused)).toBe(false);
    expect(saveCrosshairCustom('ff00aa', refused)).toBe(false);
    off();
    expect(heard).toEqual([]);
  });

  it('a storage event for either key, or for a cleared storage (another tab, an import), is heard as the stored tint', () => {
    const heard: (CrosshairTint | null)[] = [];
    const off = observeCrosshairColour((t) => heard.push(t));
    localStorage.setItem(CROSSHAIR_COLOUR_KEY, 'orange');
    window.dispatchEvent(new StorageEvent('storage', { key: CROSSHAIR_COLOUR_KEY }));
    window.dispatchEvent(new StorageEvent('storage', { key: 's2u.viewer.other' }));
    localStorage.setItem(CROSSHAIR_COLOUR_KEY, 'custom');
    localStorage.setItem(CROSSHAIR_CUSTOM_KEY, '#ff00aa');
    window.dispatchEvent(new StorageEvent('storage', { key: CROSSHAIR_CUSTOM_KEY }));
    localStorage.clear();
    window.dispatchEvent(new StorageEvent('storage', { key: null }));
    off();
    window.dispatchEvent(new StorageEvent('storage', { key: CROSSHAIR_COLOUR_KEY }));
    expect(heard).toEqual([crosshairTint('orange'), [1, 0, 170 / 255], null]);
  });

  it("each named colour is its own bytes over 255, drawn as chosen; Original has no tint of its own (the game's stands)", () => {
    expect(crosshairTint('original')).toBeNull();
    for (const c of CROSSHAIR_COLOUR_VALUES) {
      if (c === 'original' || c === 'custom') continue;
      const bytes = CROSSHAIR_COLOUR_BYTES_ADAPTATION[c];
      for (const b of bytes) expect(Number.isInteger(b) && b >= 0 && b <= 255, `${c} ${b}`).toBe(true);
      expect(crosshairTint(c), c).toEqual([bytes[0] / 255, bytes[1] / 255, bytes[2] / 255]);
    }
    expect(crosshairTint('white')).toEqual([1, 1, 1]);
    // no two named choices draw alike, and none is the game's own resting colour under another name
    const named = CROSSHAIR_COLOUR_VALUES.filter((c) => c !== 'custom');
    const drawn = named.map((c) => six(crosshairTint(c) ?? reticleTint('rest')).join());
    expect(new Set(drawn).size).toBe(named.length);
  });

  it('is labelled an adaptation that waits on the owner', () => {
    expect(CROSSHAIR_COLOUR_ADAPTATION).toMatch(/resting colour/);
    const doc = readFileSync(resolve(import.meta.dirname, '../src/crosshairColour.ts'), 'utf8');
    expect(doc).toMatch(/a browser adaptation/);
    expect(doc).toMatch(/owner/);
  });
});

describe("CROSSHAIR-COLOUR: Custom, the player's own colour as a hex code (s2u.viewer.crosshairCustom)", () => {
  it('a hex code is six digits or the short three, with or without the #, any case, spaces about it dropped', () => {
    expect(parseCrosshairHex('#ff00aa')).toBe('#ff00aa');
    expect(parseCrosshairHex('FF8800')).toBe('#ff8800');
    expect(parseCrosshairHex('  #Ff00aA ')).toBe('#ff00aa');
    expect(parseCrosshairHex('f0a')).toBe('#ff00aa');
    expect(parseCrosshairHex('#F0A')).toBe('#ff00aa');
    expect(parseCrosshairHex('000')).toBe('#000000');
  });

  it('anything else is not a colour: a name, a wrong length, a digit that is not hex, rgb(), an alpha, nothing', () => {
    for (const bad of ['', '#', 'red', 'ff00a', 'ff00aag', 'gg0000', '#ff00aa80', 'ff 00 aa', 'rgb(255,0,170)', '##ff00aa', '0xff00aa']) expect(parseCrosshairHex(bad), bad).toBeNull();
  });

  it("the key is one of the page's keys; white while none is typed or the kept value is not a code", () => {
    expect(CROSSHAIR_CUSTOM_KEY).toBe('s2u.viewer.crosshairCustom');
    expect(PAGE_SETTING_KEYS).toContain(CROSSHAIR_CUSTOM_KEY);
    expect(CROSSHAIR_CUSTOM_DEFAULT_ADAPTATION).toBe('#ffffff');
    const { settings, data } = memory();
    expect(readCrosshairCustom(settings)).toBe('#ffffff');
    data.set(CROSSHAIR_CUSTOM_KEY, 'teal');
    expect(readCrosshairCustom(settings)).toBe('#ffffff');
    data.set(CROSSHAIR_CUSTOM_KEY, 'F0A');                        // a hand-edited value is read as the reader reads a typed one
    expect(readCrosshairCustom(settings)).toBe('#ff00aa');
    expect(crosshairHexLabel('#ff00aa')).toBe('#FF00AA');
  });

  it('a typed code is kept as #rrggbb; one that is not a code is not kept', () => {
    const { settings, data } = memory();
    expect(saveCrosshairCustom('F0A', settings)).toBe(true);
    expect(data.get(CROSSHAIR_CUSTOM_KEY)).toBe('#ff00aa');
    expect(saveCrosshairCustom('magenta', settings)).toBe(false);
    expect(data.get(CROSSHAIR_CUSTOM_KEY)).toBe('#ff00aa');
  });

  it("Custom's tint is the code's bytes over 255; the kept code is drawn only while the choice is Custom", () => {
    expect(crosshairTint('custom', '#ff00aa')).toEqual([1, 0, 170 / 255]);
    expect(crosshairTint('custom', '#000000')).toEqual([0, 0, 0]);
    expect(crosshairTint('custom')).toEqual([1, 1, 1]);               // none typed: white
    expect(crosshairTint('custom', 'not a code')).toEqual([1, 1, 1]);
    const { settings } = memory();
    saveCrosshairCustom('00ff80', settings);
    expect(readCrosshairTint(settings)).toBeNull();                 // still Original
    saveCrosshairColour('cyan', settings);
    expect(readCrosshairTint(settings)).toEqual(CYAN);              // a named colour: the code waits
    saveCrosshairColour('custom', settings);
    expect(readCrosshairTint(settings)).toEqual([0, 1, 128 / 255]);
  });

  it('a code typed while Custom is chosen is heard at once; leaving Custom and coming back keeps it', () => {
    const { settings } = memory();
    const heard: (CrosshairTint | null)[] = [];
    const off = observeCrosshairColour((t) => heard.push(t));
    saveCrosshairColour('custom', settings);
    saveCrosshairCustom('ff8000', settings);
    saveCrosshairColour('original', settings);
    saveCrosshairColour('custom', settings);
    off();
    expect(heard).toEqual([[1, 1, 1], [1, 128 / 255, 0], null, [1, 128 / 255, 0]]);
  });
});

describe("CROSSHAIR-COLOUR: each choice as the launcher's chip (`crosshairSwatch`)", () => {
  it("Original's chip is the game's own resting colour as the frame draws it (`ARM_TINT`)", () => {
    expect(CROSSHAIR_ORIGINAL_SWATCH).toBe(`#${ARM_TINT.map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('')}`);
    expect(CROSSHAIR_ORIGINAL_SWATCH).toBe('#cccc1f');
    expect(crosshairSwatch('original')).toBe('#cccc1f');
    expect(crosshairSwatch('original', '#ff00aa')).toBe('#cccc1f');
  });
  it("a named colour's chip is its bytes; Custom's is the code handed in, white when it is not one", () => {
    expect(crosshairSwatch('white')).toBe('#ffffff');
    expect(crosshairSwatch('cyan')).toBe('#00ffff');
    expect(crosshairSwatch('red')).toBe('#ff2020');
    expect(crosshairSwatch('custom', '#ff00aa')).toBe('#ff00aa');
    expect(crosshairSwatch('custom', 'F0A')).toBe('#ff00aa');
    expect(crosshairSwatch('custom', 'teal')).toBe('#ffffff');
    for (const c of CROSSHAIR_COLOUR_VALUES) expect(crosshairSwatch(c), c).toMatch(/^#[0-9a-f]{6}$/);
  });
  it('a roller and an action row draw one chip from a hex colour, none without one, and refuse anything that is not hex', () => {
    const o = { focused: false, index: 0, act: 'optrow' };
    const select = rowHtml({ kind: 'select', id: 'x', label: 'Crosshair color', value: 'Cyan', swatch: '#00ffff' }, o);
    expect(select).toContain('<span class="cx-r__swatches" aria-hidden="true"><span class="cx-r__swatch" style="background: #00ffff"></span></span><span class="cx-r__ctl">');
    const action = rowHtml({ kind: 'action', id: 'y', label: 'Custom colour', hint: '#FF00AA', swatch: '#ff00aa' }, o);
    expect(action).toContain('<span class="cx-r__swatch" style="background: #ff00aa"></span></span><span class="cx-r__arrow"');
    expect(rowHtml({ kind: 'select', id: 'x', label: 'Name tags', value: 'Modern' }, o)).not.toContain('cx-r__swatch');
    expect(rowHtml({ kind: 'action', id: 'y', label: 'Sign out' }, o)).not.toContain('cx-r__swatch');
    expect(() => rowHtml({ kind: 'select', id: 'x', label: 'Crosshair color', value: 'Cyan', swatch: 'red; background: url(x)' }, o)).toThrow(/not a swatch colour/);
  });
});

describe("CROSSHAIR-COLOUR: the reticle's resting colour (`Reticle.setRestTint`)", () => {
  const SIGNALS: readonly ReticleColour[] = ['friendly', 'hostile', 'range', 'blocked', 'climbing', 'empty'];
  const bitmaps = () => {
    const rgba = (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) });
    return {
      fixed: rgba(64, 64), floating: rgba(32, 32), accuracy: null,
      sets: { 'ret_rocket_01.tif': rgba(64, 64), 'ret_rocket_02.tif': rgba(64, 64), 'ret_rifle_01.tif': rgba(64, 64), 'ret_rifle_02.tif': rgba(32, 32) },
    };
  };
  /** The meshes drawn on a 640 x 448 frame: the arms (drawn over the ring, order 1), the ring, and set 3's sight. */
  const draw = (r: Reticle) => {
    let scene: Scene | null = null;
    r.render({ autoClear: true, getDrawingBufferSize: (v: Vector2) => v.set(640, 448), render: (s) => { scene = s; } });
    const meshes: Mesh[] = [];
    (scene as Scene | null)?.traverse((o) => { if (o instanceof Mesh && o.visible) meshes.push(o); });
    const colour = (m: Mesh | undefined): number[] | null => (m ? six((m.material as MeshBasicMaterial).color.toArray()) : null);
    return {
      count: meshes.length,
      arms: colour(meshes.find((m) => m.renderOrder === 1)),
      ring: colour(meshes.find((m) => m.renderOrder === 0 && m.userData.sight !== true)),
      sight: colour(meshes.find((m) => m.userData.sight === true)),
    };
  };
  const made = (): Reticle => { const r = new Reticle(); r.setBitmaps(bitmaps()); r.setVisible(true); return r; };

  it("with no colour chosen the arms are the game's own at rest and on every signal: nothing changes", () => {
    const r = made();
    expect(draw(r).arms).toEqual(six(reticleTint('rest')));
    r.setRestTint(null);
    expect(draw(r).arms).toEqual(six(reticleTint('rest')));
    for (const c of SIGNALS) { r.setColour(c); expect(draw(r).arms, c).toEqual(six(reticleTint(c))); }
  });

  it('a chosen colour is the resting colour, at once', () => {
    const r = made();
    r.setRestTint(CYAN);
    expect(draw(r).arms).toEqual(six(CYAN));
    expect(r.state().colour).toBe('rest');                       // the game's state is unchanged: only the tint drawn for it
  });

  it("only the resting colour: a teammate's green, an enemy's red, the greys and the empty dark grey are the game's, and rest comes back as chosen", () => {
    const r = made();
    r.setRestTint(CYAN);
    for (const c of SIGNALS) {
      r.setColour(c);
      expect(draw(r).arms, c).toEqual(six(reticleTint(c)));
      r.setColour('rest');
      expect(draw(r).arms, `rest after ${c}`).toEqual(six(CYAN));
    }
  });

  it("chosen while the arms are on a target: the target's colour stays until they rest", () => {
    const r = made();
    r.setColour('hostile');
    r.setRestTint(CYAN);
    expect(draw(r).arms).toEqual(six(reticleTint('hostile')));
    r.setColour('rest');
    expect(draw(r).arms).toEqual(six(CYAN));
  });

  it("chosen before the map's bitmaps arrive, and kept across the next map's", () => {
    const r = new Reticle();
    r.setRestTint(CYAN);
    r.setBitmaps(bitmaps());
    r.setVisible(true);
    expect(draw(r).arms).toEqual(six(CYAN));
    r.setBitmaps(bitmaps());
    expect(draw(r).arms).toEqual(six(CYAN));
  });

  it('a red resting colour is drawn as chosen, and a teammate still turns it green', () => {
    const r = made();
    const red = crosshairTint('red')!;
    r.setRestTint(red);
    expect(draw(r).arms).toEqual(six(red));
    r.setColour('friendly');
    expect(draw(r).arms).toEqual(six(reticleTint('friendly')));
  });

  it("the player's own hex code is drawn at rest as typed", () => {
    const r = made();
    r.setRestTint(crosshairTint('custom', '#ff00aa'));
    expect(draw(r).arms).toEqual(six([1, 0, 170 / 255]));
  });

  it("the ring and the dot stay untinted; the launchers' sight takes the colour with the arms (set 3)", () => {
    const r = made();
    r.setRestTint(CYAN);
    expect(draw(r).ring).toEqual([1, 1, 1]);
    expect(r.setSet(3)).toBe(true);
    expect(RETICLE_SETS[3]!.fixed).toBe('ret_rocket_01.tif');
    const launcher = draw(r);
    expect(launcher.sight).toEqual(six(CYAN));
    expect(launcher.arms).toEqual(six(CYAN));
    r.setColour('range');                                          // inside a rocket's arming distance: the game's grey
    expect(draw(r).sight).toEqual(six(reticleTint('range')));
  });

  it("back to Original: the game's own resting colour again", () => {
    const r = made();
    r.setRestTint(CYAN);
    r.setRestTint(crosshairTint('original'));
    expect(draw(r).arms).toEqual(six(reticleTint('rest')));
  });

  it("the tint handed in is copied: a later change to the caller's array draws nothing new", () => {
    const r = made();
    const mine: [number, number, number] = [0, 1, 1];
    r.setRestTint(mine);
    mine[0] = 1;
    r.setColour('hostile');
    r.setColour('rest');
    expect(draw(r).arms).toEqual([0, 1, 1]);
  });
});

describe('CROSSHAIR-COLOUR: every match surface takes it where the reticle is made (`matchFirearm.ts`)', () => {
  const src = readFileSync(resolve(import.meta.dirname, '../src/matchFirearm.ts'), 'utf8');
  it("the firearm mount hands its reticle this browser's tint, follows a change live, and stops at its dispose", () => {
    expect(src).toContain('reticle.setRestTint(readCrosshairTint());');
    expect(src).toContain('const offCrosshairColour = observeCrosshairColour((tint) => reticle.setRestTint(tint));');
    expect(src).toContain('offCrosshairColour();');
  });
});

describe("CROSSHAIR-COLOUR: the launcher's Display rows", () => {
  const make = () => liveOptions(() => {}, { signedIn: () => false, pads: () => [], touch: () => false });
  const display = (o: ReturnType<typeof make>) => o.categories().find((c) => c.id === 'hud')!.rows;   // LUI-2: the HUD tab
  const CUSTOM = CROSSHAIR_COLOUR_VALUES.indexOf('custom');

  it('Crosshair color, after Clan tags in names on the HUD tab: the ten choices, Original the default, saved in this browser and read back', () => {
    const o = make();
    const ids = display(o).map((r) => r.id);
    expect(CROSSHAIR_COLOUR_ROW).toBe('crosshair-colour');
    expect(ids.indexOf(CROSSHAIR_COLOUR_ROW)).toBe(ids.indexOf('clan-tags') + 1);   // LUI-2: the plan order on HUD
    expect(ids.indexOf(JOIN_LEAVE_LINE_ROW)).toBeGreaterThan(ids.indexOf(CROSSHAIR_COLOUR_ROW));
    const row = display(o).find((r) => r.id === CROSSHAIR_COLOUR_ROW)!;
    expect(row).toMatchObject({ label: 'Crosshair color', values: ['Original', 'White', 'Cyan', 'Blue', 'Purple', 'Pink', 'Orange', 'Red', 'Green', 'Custom'], def: 0 });
    expect(row.locked).toBeUndefined();
    expect(row.swatch).toBe(CROSSHAIR_ORIGINAL_SWATCH);            // the chosen colour's chip: Original's is the game's own
    expect(row.about).toMatch(/A browser option, not part of the game\./);
    expect(row.about).toMatch(/green on a teammate/);
    expect(row.about).toMatch(/red on an enemy/);
    expect(row.about).toMatch(/hex code/);
    expect(row.note).toBe('Saved to this browser. Applies now.');
    expect(o.value(CROSSHAIR_COLOUR_ROW)).toBe(0);
    o.set(CROSSHAIR_COLOUR_ROW, 2);
    expect([o.value(CROSSHAIR_COLOUR_ROW), localStorage.getItem(CROSSHAIR_COLOUR_KEY)]).toEqual([2, 'cyan']);
    expect(readCrosshairColour()).toBe('cyan');
    expect(display(o).find((r) => r.id === CROSSHAIR_COLOUR_ROW)!.swatch).toBe('#00ffff');
    o.reset(CROSSHAIR_COLOUR_ROW);
    expect([o.value(CROSSHAIR_COLOUR_ROW), localStorage.getItem(CROSSHAIR_COLOUR_KEY)]).toEqual([0, 'original']);
    o.dispose();
  });

  it('every word a player reads on these rows and in their field says "color", never "colour" (the developer asked, 2026-12-01)', () => {
    const o = make();
    o.set(CROSSHAIR_COLOUR_ROW, CUSTOM);
    const rows = display(o).filter((r) => [CROSSHAIR_COLOUR_ROW, CROSSHAIR_PICK_ROW, CROSSHAIR_CUSTOM_ROW].includes(r.id));
    expect(rows.map((r) => r.label)).toEqual(['Crosshair color', 'Pick a color', 'Color code']);
    expect(CROSSHAIR_CUSTOM_TITLE).toBe('Color code');
    const words = [...rows.flatMap((r) => [r.label, r.about, r.note, r.hint ?? '', r.action ?? '']), CROSSHAIR_CUSTOM_TITLE, CROSSHAIR_CUSTOM_LEAD, CROSSHAIR_CUSTOM_BAD, CROSSHAIR_PICK_NEEDS_CLICK].join(' ');
    expect(words).toMatch(/color/);
    expect(words).not.toMatch(/colour/i);
    o.dispose();
  });

  it('a pick in the launcher is heard by a running match (the same tab)', () => {
    const heard: (CrosshairTint | null)[] = [];
    const off = observeCrosshairColour((t) => heard.push(t));
    const o = make();
    o.set(CROSSHAIR_COLOUR_ROW, CROSSHAIR_COLOUR_VALUES.indexOf('red'));
    off();
    o.dispose();
    expect(heard).toEqual([crosshairTint('red')]);
  });

  it('Pick a color and Color code are drawn under it only while the choice is Custom: action rows, the code row\'s line the kept code', () => {
    const o = make();
    expect(display(o).map((r) => r.id)).not.toContain(CROSSHAIR_PICK_ROW);
    expect(display(o).map((r) => r.id)).not.toContain(CROSSHAIR_CUSTOM_ROW);
    o.set(CROSSHAIR_COLOUR_ROW, CUSTOM);
    const ids = display(o).map((r) => r.id);
    expect(ids.indexOf(CROSSHAIR_PICK_ROW)).toBe(ids.indexOf(CROSSHAIR_COLOUR_ROW) + 1);
    expect(ids.indexOf(CROSSHAIR_CUSTOM_ROW)).toBe(ids.indexOf(CROSSHAIR_COLOUR_ROW) + 2);
    const pick = display(o).find((r) => r.id === CROSSHAIR_PICK_ROW)!;
    expect(pick).toMatchObject({ label: 'Pick a color', action: 'Pick', note: 'Saved to this browser. Applies now.' });
    expect(pick.values).toBeUndefined();
    expect(pick.hint).toMatch(/color picker/);
    expect(pick.about).toMatch(/not a controller/);
    expect(pick.about).toMatch(/A browser option, not part of the game\./);
    const row = display(o).find((r) => r.id === CROSSHAIR_CUSTOM_ROW)!;
    expect(row).toMatchObject({ label: 'Color code', action: 'Change', hint: '#FFFFFF', swatch: '#ffffff', note: 'Saved to this browser. Applies now.' });
    expect(row.values).toBeUndefined();
    expect(row.about).toMatch(/hex code/);
    expect(row.about).toMatch(/A browser option, not part of the game\./);
    saveCrosshairCustom('f0a');
    expect(display(o).find((r) => r.id === CROSSHAIR_CUSTOM_ROW)).toMatchObject({ hint: '#FF00AA', swatch: '#ff00aa' });
    expect(display(o).find((r) => r.id === CROSSHAIR_COLOUR_ROW)!.swatch).toBe('#ff00aa');   // the roller's chip under Custom is the code's
    o.set(CROSSHAIR_COLOUR_ROW, 1);
    expect(display(o).map((r) => r.id)).not.toContain(CROSSHAIR_PICK_ROW);
    expect(display(o).map((r) => r.id)).not.toContain(CROSSHAIR_CUSTOM_ROW);
    expect(localStorage.getItem(CROSSHAIR_CUSTOM_KEY)).toBe('#ff00aa');   // kept for the next time Custom is chosen
    o.dispose();
  });

  it('Pick a color opens the picker on the kept code; each colour chosen is kept, drawn on the rows and heard by a match', async () => {
    const calls: string[] = [];
    let chosen: ((hex: string) => void) | null = null;
    const picker: ColourPicker = { open: (hex, onPick) => { calls.push(`open:${hex}`); chosen = onPick; return 'opened'; }, dispose: () => { calls.push('dispose'); } };
    let drawn = 0;
    const o = liveOptions(() => { drawn++; }, { signedIn: () => false, pads: () => [], touch: () => false, colourPicker: picker });
    saveCrosshairColour('custom');
    saveCrosshairCustom('336699');
    const heard: (CrosshairTint | null)[] = [];
    const off = observeCrosshairColour((t) => heard.push(t));
    expect(await o.action(CROSSHAIR_PICK_ROW)).toBeNull();          // nothing to say: the picker is open
    expect(calls).toEqual(['open:#336699']);
    chosen!('#ff8000');                                            // the picker's `input`, as the colour moves
    chosen!('#00ff80');
    off();
    expect(localStorage.getItem(CROSSHAIR_CUSTOM_KEY)).toBe('#00ff80');
    expect(drawn).toBe(2);
    expect(display(o).find((r) => r.id === CROSSHAIR_CUSTOM_ROW)).toMatchObject({ hint: '#00FF80', swatch: '#00ff80' });
    expect(heard).toEqual([[1, 128 / 255, 0], [0, 1, 128 / 255]]);
    o.dispose();
    expect(calls.at(-1)).toBe('dispose');
  });

  it('where the browser would open no picker (a controller\'s press) the row says how to open it, and nothing changes', async () => {
    const picker: ColourPicker = { open: () => 'click', dispose: () => {} };
    const o = liveOptions(() => {}, { signedIn: () => false, pads: () => [], touch: () => false, colourPicker: picker });
    expect(await o.action(CROSSHAIR_PICK_ROW)).toBe(CROSSHAIR_PICK_NEEDS_CLICK);
    expect(CROSSHAIR_PICK_NEEDS_CLICK).toMatch(/controller/);
    expect(localStorage.getItem(CROSSHAIR_CUSTOM_KEY)).toBeNull();
    o.dispose();
  });

  it('the adapter says the row is typed: the kept code without its #, the field\'s lines, and a code kept or refused in words', () => {
    let drawn = 0;
    const o = liveOptions(() => { drawn++; }, { signedIn: () => false, pads: () => [], touch: () => false });
    const typed = o.typed!;
    expect(typed.text(CROSSHAIR_COLOUR_ROW)).toBeNull();
    expect(typed.meta(CROSSHAIR_COLOUR_ROW)).toBeNull();
    expect(typed.text(CROSSHAIR_CUSTOM_ROW)).toBe('FFFFFF');
    expect(typed.meta(CROSSHAIR_CUSTOM_ROW)).toEqual({ title: CROSSHAIR_CUSTOM_TITLE, lead: CROSSHAIR_CUSTOM_LEAD, cap: CROSSHAIR_CUSTOM_CAP });
    expect(CROSSHAIR_CUSTOM_CAP).toBe(7);
    expect(typed.set(CROSSHAIR_CUSTOM_ROW, 'purple')).toBe(CROSSHAIR_CUSTOM_BAD);
    expect(localStorage.getItem(CROSSHAIR_CUSTOM_KEY)).toBeNull();
    expect(drawn).toBe(0);
    expect(typed.set(CROSSHAIR_CUSTOM_ROW, '#00ff80')).toBeNull();
    expect(localStorage.getItem(CROSSHAIR_CUSTOM_KEY)).toBe('#00ff80');
    expect(drawn).toBe(1);
    expect(typed.text(CROSSHAIR_CUSTOM_ROW)).toBe('00FF80');
    expect(typed.set(CROSSHAIR_COLOUR_ROW, '00ff80')).toBe(CROSSHAIR_CUSTOM_BAD);   // not a typed row: nothing kept under it
    o.dispose();
  });
});

describe("CROSSHAIR-COLOUR: the browser's own colour picker (`domColourPicker`, an <input type=\"color\">)", () => {
  const inputs = (): HTMLInputElement[] => [...document.querySelectorAll<HTMLInputElement>(`input[type="color"][${COLOUR_PICKER_MARK}]`)];
  afterEach(() => { for (const i of inputs()) i.remove(); Reflect.deleteProperty(navigator, 'userActivation'); });

  it('opens one input on the page, on the kept colour: drawn but unseen, out of the Tab order', () => {
    const p = domColourPicker(document);
    expect(inputs()).toHaveLength(0);                              // none until it is asked for
    expect(p.open('#336699', () => {})).toBe('opened');
    expect(inputs()).toHaveLength(1);
    const input = inputs()[0]!;
    expect(input.value).toBe('#336699');
    expect(input.tabIndex).toBe(-1);
    expect(input.getAttribute('aria-hidden')).toBe('true');
    expect(COLOUR_PICKER_MARK).toBe('data-cx-colour-picker');      // told from a page's other colour inputs by its mark
    expect(input.style.display).not.toBe('none');                  // a picker is anchored to a drawn box
    expect([input.style.opacity, input.style.pointerEvents, input.style.position]).toEqual(['0', 'none', 'fixed']);
    // a box with room for the browser's colour well (Chrome anchors its popup to it): never a single pixel
    expect(PICKER_BOX_PX).toBe(24);
    expect([input.style.width, input.style.height]).toEqual(['24px', '24px']);
    expect([input.style.left, input.style.top]).toEqual(['50%', '50%']);   // no anchor handed in: the frame's centre
    expect(p.open('#ff8000', () => {}, { left: 680.4, top: 539.6 })).toBe('opened');   // again: the same input, on the new colour, where it is asked for
    expect(inputs()).toHaveLength(1);
    expect(inputs()[0]!.value).toBe('#ff8000');
    expect([input.style.left, input.style.top]).toEqual(['680px', '516px']);   // its foot on the point: the popup hangs from the foot
    expect(p.open('#ff8000', () => {}, null)).toBe('opened');
    expect([input.style.left, input.style.top]).toEqual(['50%', '50%']);
    p.dispose();
    expect(inputs()).toHaveLength(0);
  });

  it('hands on each colour as it moves (input) and when the picker closes (change), to the latest opener alone', () => {
    const p = domColourPicker(document);
    const first: string[] = [], second: string[] = [];
    p.open('#000000', (hex) => first.push(hex));
    const input = inputs()[0]!;
    input.value = '#ff8000'; input.dispatchEvent(new Event('input'));
    input.value = '#00ff80'; input.dispatchEvent(new Event('change'));
    p.open('#00ff80', (hex) => second.push(hex));
    input.value = '#123456'; input.dispatchEvent(new Event('input'));
    expect(first).toEqual(['#ff8000', '#00ff80']);
    expect(second).toEqual(['#123456']);
    p.dispose();
    input.dispatchEvent(new Event('input'));                       // after dispose: nothing handed on
    expect(second).toEqual(['#123456']);
  });

  it("a press that is no user activation (a controller's) opens nothing and says so; with no document there is none to open", () => {
    Object.defineProperty(navigator, 'userActivation', { value: { isActive: false }, configurable: true });
    const p = domColourPicker(document);
    expect(p.open('#336699', () => {})).toBe('click');
    expect(inputs()).toHaveLength(0);
    Object.defineProperty(navigator, 'userActivation', { value: { isActive: true }, configurable: true });
    expect(p.open('#336699', () => {})).toBe('opened');
    p.dispose();
    expect(domColourPicker(null as unknown as Document).open('#336699', () => {})).toBe('none');
  });

  it('lays the box out before it asks for the picker, at the first open and at each move: Chrome anchors to the last layout', () => {
    // A rendered run (2026-12-01): with no layout read, a box just made opened the popup at the page's top left corner, and
    // one just moved opened it where the box had been.
    const proto = HTMLInputElement.prototype as HTMLInputElement & { showPicker?: () => void };
    const calls: string[] = [];
    const laid = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function (this: HTMLInputElement) { if (this.hasAttribute(COLOUR_PICKER_MARK)) calls.push(`layout@${this.style.left},${this.style.top}`); return laid.call(this); };
    proto.showPicker = function (this: HTMLInputElement) { calls.push('showPicker'); };
    const p = domColourPicker(document);
    try {
      p.open('#336699', () => {}, { left: 674, top: 519 });          // the first open: the box is made in this same call
      p.open('#336699', () => {}, { left: 300, top: 400 });          // a later one: the box moved
      expect(calls).toEqual(['layout@674px,495px', 'showPicker', 'layout@300px,376px', 'showPicker']);
    } finally {
      p.dispose();
      proto.getBoundingClientRect = laid;
      Reflect.deleteProperty(proto, 'showPicker');
    }
  });

  it('uses showPicker where the browser has it, and a click where it has not or it refuses', () => {
    const p = domColourPicker(document);
    p.open('#336699', () => {});
    const input = inputs()[0]! as HTMLInputElement & { showPicker?: () => void };
    const calls: string[] = [];
    input.click = () => { calls.push('click'); };
    p.open('#336699', () => {});                                   // jsdom has no showPicker
    input.showPicker = () => { calls.push('showPicker'); };
    p.open('#336699', () => {});
    input.showPicker = () => { calls.push('refused'); throw new Error('NotAllowedError'); };
    p.open('#336699', () => {});
    expect(calls).toEqual(['click', 'showPicker', 'refused', 'click']);
    p.dispose();
  });
});

describe('CROSSHAIR-COLOUR: where the picker opens (`rowAnchor`): under the Custom rows, not mid-screen', () => {
  const rect = (left: number, top: number, width: number, height: number): DOMRect =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
  /** A drawn row `id` on `doc`, laid at `r`. */
  const row = (doc: Document, id: string, r: DOMRect): HTMLElement => {
    const el = doc.createElement('button');
    el.setAttribute('data-id', id);
    el.getBoundingClientRect = () => r;
    doc.body.append(el);
    return el;
  };
  afterEach(() => { document.body.replaceChildren(); });

  it("the point is the row's foot, the inset in from its right edge: the popup hangs under the rows' control side", () => {
    row(document, CROSSHAIR_CUSTOM_ROW, rect(374, 510, 560, 44));
    expect(PICKER_ANCHOR_INSET_PX).toBe(260);
    expect(rowAnchor([CROSSHAIR_CUSTOM_ROW], document)).toEqual({ left: 374 + 560 - 260, top: 554 });
    expect(rowAnchor([CROSSHAIR_CUSTOM_ROW], document, 100)).toEqual({ left: 834, top: 554 });
  });

  it("a row narrower than the inset: never left of the row's own left edge", () => {
    row(document, CROSSHAIR_CUSTOM_ROW, rect(20, 300, 200, 44));
    expect(rowAnchor([CROSSHAIR_CUSTOM_ROW], document)).toEqual({ left: 20, top: 344 });
  });

  it('the first of the rows that is drawn: the code row, the pick row where the code row is not; none drawn, no point', () => {
    expect(rowAnchor([CROSSHAIR_CUSTOM_ROW, CROSSHAIR_PICK_ROW], document)).toBeNull();
    row(document, CROSSHAIR_PICK_ROW, rect(374, 466, 560, 44));
    expect(rowAnchor([CROSSHAIR_CUSTOM_ROW, CROSSHAIR_PICK_ROW], document)).toEqual({ left: 674, top: 510 });
    row(document, CROSSHAIR_CUSTOM_ROW, rect(374, 510, 560, 44));
    expect(rowAnchor([CROSSHAIR_CUSTOM_ROW, CROSSHAIR_PICK_ROW], document)).toEqual({ left: 674, top: 554 });
  });

  it("a row drawn in a frame of the page's own (the in-match overlay's console): the point as the page's viewport sees it", () => {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    row(frame.contentDocument!, CROSSHAIR_CUSTOM_ROW, rect(374, 510, 560, 44));
    frame.getBoundingClientRect = () => rect(100, 50, 1280, 800);
    expect(rowAnchor([CROSSHAIR_CUSTOM_ROW], document)).toEqual({ left: 100 + 674, top: 50 + 554 });
    // the frame drawn at twice its own layout size: its inner points scale with it
    Object.defineProperty(frame, 'clientWidth', { value: 640, configurable: true });
    Object.defineProperty(frame, 'clientHeight', { value: 400, configurable: true });
    expect(rowAnchor([CROSSHAIR_CUSTOM_ROW], document)).toEqual({ left: 100 + 674 * 2, top: 50 + 554 * 2 });
  });
});

describe("CROSSHAIR-COLOUR: Color code in the console (the launcher's text field, pad-first)", () => {
  let page: ConsolePage | null = null;
  beforeEach(() => { mountShell(document); });
  afterEach(() => { page?.dispose(); page = null; });
  const opened: string[] = [];
  const anchors: (PickerAnchor | null | undefined)[] = [];
  let answer: ReturnType<ColourPicker['open']> = 'opened';
  const picker: ColourPicker = { open: (hex, _onPick, at) => { opened.push(hex); anchors.push(at); return answer; }, dispose: () => {} };
  beforeEach(() => { opened.length = 0; anchors.length = 0; answer = 'opened'; });
  /** The console over the live options, on Display with Custom chosen and `row` (the Colour code row, unless said) focused. */
  const boot = (row: string = CROSSHAIR_CUSTOM_ROW): ConsolePage['ctl'] => {
    saveCrosshairColour('custom');
    const options = liveOptions(() => { page?.render(); }, { signedIn: () => false, pads: () => [], touch: () => false, colourPicker: picker });
    const A: Adapters = { ...sampleAdapters(), options };
    page = bootConsole(document, window, A, { keymap: false });
    const ctl = page.ctl;
    ctl.doAct('opt:hud'); page.render();   // LUI-2: the HUD tab
    const rows = options.categories().find((c) => c.id === 'hud')!.rows;
    ctl.S.opt.zone = 'rows';
    ctl.S.opt.row = rows.findIndex((r) => r.id === row);
    page.render();
    return ctl;
  };
  const rowLine = (): string => document.querySelector(`#stage [data-id="${CROSSHAIR_CUSTOM_ROW}"] .cx-r__hint`)?.textContent ?? '';
  const chipOf = (id: string): string => document.querySelector<HTMLElement>(`#stage [data-id="${id}"] .cx-r__swatch`)?.getAttribute('style') ?? '';

  it('the row is drawn with the kept code; Cross opens the text field on it, under its own title', () => {
    const ctl = boot();
    expect(rowLine()).toBe('#FFFFFF');
    expect([chipOf(CROSSHAIR_COLOUR_ROW), chipOf(CROSSHAIR_CUSTOM_ROW)]).toEqual(['background: #ffffff', 'background: #ffffff']);
    ctl.press('cross');
    expect(ctl.S.overlay).toBe('field');
    expect(ctl.S.fd.target).toEqual({ kind: 'option', row: CROSSHAIR_CUSTOM_ROW });
    expect(ctl.S.fd.text).toBe('FFFFFF');
    const dialog = document.querySelector('#overlay')!.textContent ?? '';
    expect(dialog).toContain(CROSSHAIR_CUSTOM_TITLE);
    expect(dialog).toContain(CROSSHAIR_CUSTOM_LEAD);
  });

  it('a code that is not one stays in the field with the reason; a good one is kept, drawn on the row and heard by a match', () => {
    const ctl = boot();
    const heard: (CrosshairTint | null)[] = [];
    const off = observeCrosshairColour((t) => heard.push(t));
    ctl.press('cross');
    ctl.S.fd.text = '';
    for (const ch of 'lime') ctl.fType(ch);
    ctl.press('r2');                                              // Done
    expect(ctl.S.overlay).toBe('field');
    expect(ctl.S.fd.error).toBe(CROSSHAIR_CUSTOM_BAD);
    expect(localStorage.getItem(CROSSHAIR_CUSTOM_KEY)).toBeNull();
    ctl.S.fd.text = '';
    for (const ch of 'ff00aa') ctl.fType(ch);                     // the on-screen keys: no #, lower case
    for (const ch of 'zz') ctl.fType(ch);                         // past the cap of 7: one more is taken, the next is not
    expect(ctl.S.fd.text).toBe('ff00aaz');
    ctl.S.fd.text = 'ff00aa';
    ctl.press('r2');
    off();
    expect(ctl.S.overlay).toBeNull();
    expect(localStorage.getItem(CROSSHAIR_CUSTOM_KEY)).toBe('#ff00aa');
    expect(rowLine()).toBe('#FF00AA');
    expect([chipOf(CROSSHAIR_COLOUR_ROW), chipOf(CROSSHAIR_CUSTOM_ROW)]).toEqual(['background: #ff00aa', 'background: #ff00aa']);
    expect(heard).toEqual([[1, 0, 170 / 255]]);
  });

  it('Circle in the field cancels: nothing is kept', () => {
    const ctl = boot();
    ctl.press('cross');
    ctl.S.fd.text = '000000';
    ctl.press('circle');
    expect(ctl.S.overlay).toBeNull();
    expect(localStorage.getItem(CROSSHAIR_CUSTOM_KEY)).toBeNull();
  });

  it('Cross on Pick a color asks the picker, on the kept code, and opens no text field; refused, the toast says how to open it', async () => {
    const ctl = boot(CROSSHAIR_PICK_ROW);
    expect(document.querySelector(`#stage [data-id="${CROSSHAIR_PICK_ROW}"] .cx-r__label`)?.textContent).toBe('Pick a color');
    // the picker is asked to open under the drawn Colour code row (jsdom lays nothing out: every edge is 0)
    const code = document.querySelector<HTMLElement>(`#stage [data-id="${CROSSHAIR_CUSTOM_ROW}"]`)!;
    code.getBoundingClientRect = () => ({ left: 374, top: 510, width: 560, height: 44, right: 934, bottom: 554, x: 374, y: 510, toJSON: () => ({}) }) as DOMRect;
    ctl.press('cross');
    expect(opened).toEqual(['#ffffff']);
    expect(anchors).toEqual([{ left: 674, top: 554 }]);
    expect(ctl.S.overlay).toBeNull();
    answer = 'click';
    ctl.press('cross');
    await Promise.resolve(); await Promise.resolve();
    expect(opened).toEqual(['#ffffff', '#ffffff']);
    expect(document.body.textContent).toContain(CROSSHAIR_PICK_NEEDS_CLICK);
  });
});

describe('CROSSHAIR-COLOUR: settings export and import', () => {
  const deps = (seed: Record<string, string>) => {
    const m = memory(seed);
    return { settings: m.settings, keys: () => [...m.data.keys()], card: null, data: m.data };
  };
  it('both keys travel in Display only', () => {
    const f = exportSettings(deps({ [CROSSHAIR_COLOUR_KEY]: 'custom', [CROSSHAIR_CUSTOM_KEY]: '#ff00aa' }), TRANSFER_CATEGORIES.map((c) => c.id));
    expect(f.categories.display?.browser?.[CROSSHAIR_COLOUR_KEY]).toBe('custom');
    expect(f.categories.display?.browser?.[CROSSHAIR_CUSTOM_KEY]).toBe('#ff00aa');
    for (const c of TRANSFER_CATEGORIES.filter((x) => x.id !== 'display')) {
      expect(f.categories[c.id]?.browser?.[CROSSHAIR_COLOUR_KEY], c.id).toBeUndefined();
      expect(f.categories[c.id]?.browser?.[CROSSHAIR_CUSTOM_KEY], c.id).toBeUndefined();
    }
    const to = deps({});
    const report = importSettings(to, f, ['display']);
    expect(report.written).toContain(CROSSHAIR_COLOUR_KEY);
    expect(report.written).toContain(CROSSHAIR_CUSTOM_KEY);
    expect(to.data.get(CROSSHAIR_COLOUR_KEY)).toBe('custom');
    expect(to.data.get(CROSSHAIR_CUSTOM_KEY)).toBe('#ff00aa');
  });
  it('a choice that is not one of the list, or a code that is not a hex code, is refused; a short code is kept whole', () => {
    const file = (browser: Record<string, string>) => {
      const r = readSettingsFile(JSON.stringify({ format: SETTINGS_FILE_FORMAT, version: 1, exportedAt: 'x', categories: { display: { browser } } }));
      if (!r.ok) throw new Error(r.error);
      return r.file;
    };
    const to = deps({});
    const report = importSettings(to, file({ [CROSSHAIR_COLOUR_KEY]: '#ff00ff', [CROSSHAIR_CUSTOM_KEY]: 'magenta' }), ['display']);
    expect(report.refused).toContain(CROSSHAIR_COLOUR_KEY);
    expect(report.refused).toContain(CROSSHAIR_CUSTOM_KEY);
    expect(to.data.size).toBe(0);
    const short = deps({});
    importSettings(short, file({ [CROSSHAIR_CUSTOM_KEY]: 'F0A' }), ['display']);
    expect(short.data.get(CROSSHAIR_CUSTOM_KEY)).toBe('#ff00aa');
  });
});
