// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { RdrNode } from '@s2u/archive';
import { arsenalOf, parseUiLayout, type FontFace, type Loadout, type UiOp, type UiProgram } from '@s2u/scene';
import { NO_PAD, VALVE_TYPE, ValveStore, type PadSlotName } from '@s2u/ui';
import type { ArmoryData } from '../src/armoryData';
import {
  Armory, ARMORY_MENU_KEYS_READING, ARMORY_PAD, ARMORY_QUICK_BADGE_OBJECT, ARMORY_QUICK_BADGE_PLACE_ADAPTATION, ARMORY_QUICK_KEYS_ADAPTATION,
  ARMORY_QUICK_PAD_ADAPTATION, type ArmoryDeps,
} from '../src/armory';
import { boundsOf, type ArmoryQuad } from '../src/armoryLayout';
import type { PadButton } from '../src/gamepad';
import {
  DEFAULT_BINDS, INVENTORY_MENU_KEYS_READING, INVENTORY_TAG, InventoryMenu, QUICK_SLOT_MAX, QUICK_SLOTS_PRESET_ADAPTATION, type Binds, type InventoryHost,
} from '../src/inventoryMenu';
import { LOBBY_ARMORY_DIALOG, LOBBY_QUICK_PAD_ADAPTATION, LobbyArmory, lobbyQuickMap, type LobbyArmoryPorts } from '../src/lobbyArmory';
import { missionMapPath } from '../src/lobbyMatch';
import { mountArmory } from '../src/matchArmory';
import type { TipStore } from '../src/mobileTip';
import { QUICK_SLOTS_KEY, readQuickSlots, writeQuickSlots } from '../src/quickSlotsStore';

/**
 * QSP-2 (plan `docs/plans/2026-12-05-quick-slots-preset.md`; QSP.R1 a browser adaptation on the owner's word,
 * `QUICK_SLOTS_PRESET_ADAPTATION`): the quick slots chosen in both ARMORYs -- the test room's (`../src/armory` through
 * `../src/matchArmory`) and the game lobby's (`../src/lobbyArmory`). On an item row L1 / L2 (keys PageUp / PageDown)
 * put the row's slot on that shoulder, stored at once for the map and side (QSP.R3 as amended, QSP.R7) and set live where
 * a body exists; L1 on L2's slot is refused with the screen's `.NEG`, never swapped (QSP.R4, VC-3); Circle clears the
 * pair; the badge (QSP.R6) draws only with the switch on and a pair stored (VC-11). Fakes only: a hand-built dialog
 * (`test/armory.test.ts`'s, its panes completed) and in-memory stores.
 */

// ---- the dialog: test/armory.test.ts's, with SEAL 1's six panes and a face for the badge ----
const obj = (...kv: RdrNode[]): RdrNode[] => kv;
const pane = (name: string, y: number): RdrNode[] =>
  obj('NAME', [name], 'TYPE', ['IMAGE'], 'XPOS', ['-5'], 'YPOS', [String(y)], 'SPEC', ['CHILDOF', ['Seal1PaneDummy'], 'FILENAME', ['brown_back_real.tif'], 'SIZE', ['165', '21']]);
const layout = parseUiLayout([[
  'SCREENS', [
    'LIBRARIES', ['ui/assetlib/uimp'], 'BACKGROUND', ['TYPE', ['IMAGE'], 'FILENAME', ['multplay_back.tif']], 'FONT', ['font_text_01'],
    'SCRIPT_LIBRARY', ['dlg_equipment_mp.rdr'],
    'OBJECTS', [
      obj('NAME', ['InstructionText'], 'TYPE', ['TEXT'], 'XPOS', ['320'], 'YPOS', ['92'], 'SPEC', ['CAPTION', [' '], 'HCENTERED', []]),
      obj('NAME', ['Seal1PrimDummy'], 'TYPE', ['TEXT'], 'XPOS', ['25'], 'YPOS', ['150'], 'SPEC', ['CAPTION', [' ']]),
      obj('NAME', ['eq_Seal1_win'], 'TYPE', ['IMAGE'], 'XPOS', ['-10'], 'YPOS', ['-47'], 'SPEC', ['CHILDOF', ['Seal1PrimDummy'], 'FILENAME', ['backsolid.tif'], 'SIZE', ['150', '290']]),
      obj('NAME', ['Seal1PaneDummy'], 'TYPE', ['IMAGE'], 'XPOS', ['0'], 'YPOS', ['130'], 'SPEC', ['CHILDOF', ['Seal1PrimDummy'], 'SIZE', ['150', '17']]),
      pane('Seal1Primarypane', 0), pane('Seal1Secondarypane', 20), pane('Seal1Equippane1', 40), pane('Seal1Equippane2', 60),
      pane('Seal1Equippane3', 80), pane('Seal1Donepane', 113),
      obj('NAME', ['Seal2PrimDummy'], 'TYPE', ['TEXT'], 'XPOS', ['180'], 'YPOS', ['150'], 'SPEC', ['CAPTION', [' ']]),
      obj('NAME', ['eq_Seal2_win'], 'TYPE', ['IMAGE'], 'XPOS', ['-10'], 'YPOS', ['-47'], 'SPEC', ['CHILDOF', ['Seal2PrimDummy'], 'FILENAME', ['backsolid.tif'], 'SIZE', ['150', '290']]),
    ],
    'ANIMATIONS', [obj('EVENT', ['ONSTART'], 'ANIMATION', ['UiEquipSwitch']), obj('EVENT', ['ONSTART'], 'ANIMATION', ['UiBackToLobby'])],
    'CONTROLS', [
      obj('NAME', ['EquipMpSealBtn'], 'TYPE', ['BUTTON'], 'SPEC', ['ANIMATIONS', [obj('EVENT', ['ONACTIVATE'], 'ANIMATION', ['OnMpSealBtnAct'])]]),
    ],
  ],
]]);
const ui = (fn: string, arg: string): UiOp => ({ op: 'ui', command: { node: null, op: 0, fn, arg, loc: 0, extra: [] } });
const program = (name: string, ops: UiOp[]): UiProgram => ({ name, nodes: [], sequences: [{ name: 'NA', activation: 1, ops }] });
const programs = [program('UiEquipSwitch', [ui('ActivateButton', 'EquipMpSealBtn')]), program('OnMpSealBtnAct', []), program('UiBackToLobby', [])];
const rec = (...pairs: [string, RdrNode][]): RdrNode[] => pairs.flatMap(([k, v]) => [k, Array.isArray(v) ? v : [v]]);
const item = (name: string, id: number): RdrNode[] => rec(['InternalName', name], ['ID', String(id)], ['AMMO_TYPES', []]);
const arsenal = arsenalOf(['ZAMMO', [], 'ZWEAPON', [item('M4A1', 54), item('M16A2', 51), item('HK5', 31), item('Mark 23', 15), item('M67', 121), item('HE', 126), item('Double Ammo Load', 194)]] as RdrNode);
const valves = new Map([['Enable_m4Acarbine', 1], ['Enable_M16', 1], ['Enable_mp5', 9], ['Enable_Mark23', 1], ['Enable_frag', 9], ['Enable_HEgren', 9], ['Enable_2xammo', 9]]);
const kit = (...ids: number[]): Loadout => ids as unknown as Loadout;
const character = (column: string, index: number, loadout: Loadout) => ({
  column: column as 'Seal1', side: 'seal' as const, index, type: column, character: column, model: null, textures: [], loadout, portrait: `${column}.tif`,
});
/** A face of 95 printable glyphs, 10 x 25 each (test/armory.test.ts's line face). */
const FONT: FontFace = {
  name: 'font_text_01', textures: ['font_text_01.tif'], xspacing: 0, opacity: 1, scale: 1, topy: null, boty: null, dropShadow: null,
  glyphs: Array.from({ length: 95 }, (_, i) => ({ code: 32 + i, texture: 1, baseline: 0, color: null, ul: [0, 0] as [number, number], lr: [10, 25] as [number, number], disp: [0, 0] as [number, number], hscale: 1, vscale: 1 })),
};
const px = (n: number) => ({ width: n, height: n, data: new Uint8ClampedArray(n * n * 4).fill(200) });
const DATA: ArmoryData = {
  archive: 'MP2', layout, uiSounds: [], scripts: [{ set: 'dlg_equipment_mp.rdr', programs }], items: [], fonts: [FONT], models: [], modelTextures: [],
  strings: [], light: null, missing: [],
  bitmaps: [['multplay_back.tif', px(4)], ['backsolid.tif', px(2)], ['brown_back_real.tif', px(2)], ['font_text_01.tif', px(8)]],
  roster: { equipmentLibrary: null, equipmentStem: null, missionTitle: 'FROSTFIRE', characters: [character('Seal1', 0, kit(54, 15, 121, 126, 194)), character('Seal2', 1, kit(31, 15, 121, 126, 194))] },
  world: { arsenal, valves },
};
/** The test room's sizes for `Armory.quads` (the page's view hands its own). */
const SIZES = { 'multplay_back.tif': { width: 4, height: 4 }, 'backsolid.tif': { width: 2, height: 2 }, 'brown_back_real.tif': { width: 2, height: 2 }, 'font_text_01.tif': { width: 8, height: 8 } };
const W = { map: 'MP2', side: 'seal' as const };

function memStore(): TipStore & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return { map, get: (k) => map.get(k) ?? null, set: (k, v) => { map.set(k, v); } };
}
/** A live menu (a body exists): the real `InventoryMenu`, whose `binds` / `assign` never read its host. */
const liveMenu = (): InventoryMenu => new InventoryMenu({} as InventoryHost);
/** A live menu put on a pair through its own `assign`, from 0 / 1. */
function liveOn(m: InventoryMenu, p: Binds): InventoryMenu {
  m.assign('l2', 4); m.assign('l1', 3); m.assign('l2', p.l2); m.assign('l1', p.l1); m.assign('l2', p.l2);
  expect(m.binds()).toEqual(p);
  return m;
}

// ---- the test room's screen (`Armory`, as `../src/matchArmory` makes it) ----
function room(over: Partial<ArmoryDeps> = {}) {
  const t = { now: 0 }, sounds: string[] = [], quickStore = memStore(), menu = liveMenu();
  const a = new Armory({ clock: () => t.now, change: () => {}, sound: (s) => { sounds.push(s); }, store: memStore(), quickStore, quick: () => menu, ...over });
  a.setData(DATA);
  a.setWorld({ arsenal, valves, side: 'seal', map: 'MP2', archive: 'MP2' });
  const key = (...codes: string[]): void => { for (const c of codes) { t.now += 1; a.key(c); a.frame(0); } };
  const pad = (...buttons: PadButton[]): void => { for (const b of buttons) { t.now += 1; a.pad(new Set([b])); a.frame(0); } };
  return { a, t, sounds, quickStore, menu, key, pad };
}
const stored = (s: TipStore): Binds | null => readQuickSlots(s, W);
const badges = (quads: readonly ArmoryQuad[]): ArmoryQuad[] => quads.filter((q) => q.object.startsWith('QUICK_BADGE'));

// ---- the game lobby's screen (`LobbyArmory`, as `../src/frontEnd` makes it) ----
function lobby(o: { quickOn?: boolean; quickStore?: TipStore } = {}) {
  const valves = new ValveStore();
  valves.acquire('player_team', VALVE_TYPE.PERM);
  valves.set('player_team', 0, VALVE_TYPE.PERM);
  const sounds: string[] = [], modes: number[] = [], quickStore = o.quickStore ?? memStore();
  const ports: LobbyArmoryPorts = {
    load: () => Promise.resolve(DATA), model: () => null, modelTextures: () => null,
    valves: () => valves, uiVar: () => null,
    profile: { record: () => null, mode: (m) => { modes.push(m); return true; } },
    mission: () => 'mp2', sound: (n) => { sounds.push(n); }, back: () => {},
    quickStore,
    ...(o.quickOn === undefined ? {} : { quickOn: o.quickOn }),
  };
  const l = new LobbyArmory(ports);
  const tick = (dialog: string | null = LOBBY_ARMORY_DIALOG, down: PadSlotName[] = []): void => {
    l.pad({ ...NO_PAD, down: new Set(down) });
    l.frame(1 / 30, dialog, false);
  };
  const press = (...buttons: PadSlotName[]): void => { for (const b of buttons) { tick(LOBBY_ARMORY_DIALOG, [b]); tick(); for (let i = 0; i < 90; i++) tick(); } };
  /** The lobby read ahead, then the ARMORY hosted on its character select. */
  const enter = async (): Promise<void> => {
    tick('dlgGameLobby.rdr');
    await new Promise((r) => setTimeout(r, 0));
    tick();
    expect(l.hosting()).toBe(true);
  };
  return { l, sounds, modes, quickStore, press, enter };
}

describe("QSP-2 the switch and the controls (QSP.R1, VC-9)", () => {
  it("the switch is on; L1 / L2 and PageUp / PageDown are the quick buttons, free on both screens", () => {
    expect(QUICK_SLOTS_PRESET_ADAPTATION).toBe(true);
    expect(ARMORY_QUICK_PAD_ADAPTATION).toEqual({ L1: 'l1', L2: 'l2' });
    expect(LOBBY_QUICK_PAD_ADAPTATION).toEqual({ TRIGGER_L1: 'l1', TRIGGER_L2: 'l2' });
    // The keys are the R2 menu's own (INVENTORY_MENU_KEYS_READING), as the front end's MENU_KEYS_READING gives the lobby.
    expect(ARMORY_QUICK_KEYS_ADAPTATION).toEqual({ PageUp: 'l1', PageDown: 'l2' });
    expect([INVENTORY_MENU_KEYS_READING['PageUp'], INVENTORY_MENU_KEYS_READING['PageDown']]).toEqual(['l1', 'l2']);
    // VC-9: no button or key of the screen's own maps already holds them.
    expect([ARMORY_PAD.L1, ARMORY_PAD.L2]).toEqual([undefined, undefined]);
    expect(Object.keys(ARMORY_MENU_KEYS_READING).filter((k) => k in ARMORY_QUICK_KEYS_ADAPTATION)).toEqual([]);
    expect(ARMORY_QUICK_BADGE_OBJECT).toEqual({ l1: 'QUICK_BADGE_L1', l2: 'QUICK_BADGE_L2' });
  });
});

describe("QSP-2 the test room's ARMORY (./armory)", () => {
  it("L1 / L2 on an item row store that row's slot for the map and side at once and set it live where a body exists", () => {
    const r = room();
    r.a.open(null);
    r.key('Enter', 'ArrowDown', 'ArrowDown');                     // SEAL 1 committed; row 3, equipment 1: slot 2
    const before = r.a.state()!;
    r.sounds.length = 0;
    r.pad('L2');
    expect(stored(r.quickStore)).toEqual({ l1: 0, l2: 2 });
    expect(JSON.parse(r.quickStore.get(QUICK_SLOTS_KEY)!)).toEqual({ 'MP2.seal': { l1: 0, l2: 2 } });
    expect(r.menu.binds()).toEqual({ l1: 0, l2: 2 });
    // VC-9: the press does nothing else -- the row, the screen and the kits stand, no sound.
    expect([r.a.state()!.screen, r.a.state()!.row, r.a.state()!.kits]).toEqual([before.screen, before.row, before.kits]);
    expect(r.sounds).toEqual([]);
    r.key('ArrowDown');                                           // row 4, equipment 2: slot 3
    r.pad('L1');
    expect(stored(r.quickStore)).toEqual({ l1: 3, l2: 2 });
    expect(r.menu.binds()).toEqual({ l1: 3, l2: 2 });
    expect(r.a.isOpen()).toBe(true);
  });

  it("PageUp / PageDown do the same as L1 / L2", () => {
    const r = room();
    r.a.open(null);
    r.key('Enter', 'ArrowDown', 'ArrowDown', 'ArrowDown');        // row 4: slot 3
    r.key('PageDown');
    expect(stored(r.quickStore)).toEqual({ l1: 0, l2: 3 });
    r.key('ArrowDown', 'PageUp');                                 // row 5: slot 4
    expect(stored(r.quickStore)).toEqual({ l1: 4, l2: 3 });
    expect(r.menu.binds()).toEqual({ l1: 4, l2: 3 });
    expect(r.a.key('PageUp')).toBe(true);                         // taken: the screen's, as every key but Esc
  });

  it("starts from the stored pair, else 0 / 1; with no body the pair is only stored", () => {
    const r = room({ quick: () => null });
    writeQuickSlots(r.quickStore, 'MP2', 'seal', { l1: 3, l2: 4 });
    r.a.open(null);
    r.key('Enter');                                               // row 1: slot 0
    r.pad('L2');
    expect(stored(r.quickStore)).toEqual({ l1: 3, l2: 0 });
    expect(r.menu.binds()).toEqual(DEFAULT_BINDS);                // no body handed: nothing live
  });

  it("VC-3: L1 on L2's slot (and the converse) is refused with .NEG, never swapped, nothing stored", () => {
    const r = room();
    r.a.open(null);
    r.key('Enter');                                               // row 1: slot 0, L1's by default
    r.sounds.length = 0;
    r.pad('L2');
    expect(r.sounds).toEqual(['.NEG']);
    expect(r.quickStore.get(QUICK_SLOTS_KEY)).toBe(null);
    expect(r.menu.binds()).toEqual(DEFAULT_BINDS);
    r.key('ArrowDown');                                           // row 2: slot 1, L2's by default
    r.sounds.length = 0;
    r.key('PageUp');
    expect(r.sounds).toEqual(['.NEG']);
    expect(r.quickStore.get(QUICK_SLOTS_KEY)).toBe(null);
    // A stored pair: its own shoulders refuse the same way.
    writeQuickSlots(r.quickStore, 'MP2', 'seal', { l1: 2, l2: 3 });
    r.key('ArrowDown', 'ArrowDown');                              // row 4: slot 3, L2's
    r.sounds.length = 0;
    r.pad('L1');
    expect(r.sounds).toEqual(['.NEG']);
    expect(stored(r.quickStore)).toEqual({ l1: 2, l2: 3 });
  });

  it("the character select, the DONE row and the confirm popup: L1 / L2 inert", () => {
    const r = room();
    r.a.open(null);
    r.a.frame(0);                                                 // the ONSTART scripts' own sounds (ActivateButton's .METAL) first
    r.sounds.length = 0;
    r.pad('L1', 'L2');
    r.key('PageUp', 'PageDown');
    expect([r.a.state()!.screen, r.a.state()!.column, r.sounds]).toEqual(['select', 0, []]);
    r.key('Enter', 'ArrowUp');                                    // DONE
    expect(r.a.state()!.screen).toBe('done');
    r.sounds.length = 0;
    r.pad('L1', 'L2');
    r.key('PageUp', 'PageDown');
    expect([r.a.state()!.screen, r.a.isOpen(), r.sounds]).toEqual(['done', true, []]);
    r.key('Backspace');                                           // the confirm (popup 1245)
    expect(r.a.state()!.screen).toBe('confirm');
    r.pad('L1', 'L2');
    expect(r.a.state()!.screen).toBe('confirm');
    expect(r.quickStore.get(QUICK_SLOTS_KEY)).toBe(null);
    expect(r.menu.binds()).toEqual(DEFAULT_BINDS);
  });

  it("VC-7: no row reaches slot 5 -- the five item rows are slots 0-4, the DONE row none", () => {
    const r = room();
    r.a.open(null);
    r.key('Enter');
    const seen: (number | null)[] = [];
    for (let i = 0; i < 6; i++) { r.pad('L2'); seen.push(stored(r.quickStore)?.l2 ?? null); r.key('ArrowDown'); }
    expect(seen).toEqual([null, 1, 2, 3, 4, 4]);                  // row 1 refused (L1's slot 0); DONE leaves it
    expect(Math.max(...seen.map((s) => s ?? 0))).toBe(QUICK_SLOT_MAX);
  });

  it("Circle (the type's default kit) clears the stored pair and sets 0 / 1 live; Circle on the character select does not", () => {
    const r = room();
    writeQuickSlots(r.quickStore, 'MP2', 'seal', { l1: 1, l2: 0 });
    liveOn(r.menu, { l1: 1, l2: 0 });
    r.a.open(null);
    r.key('KeyR');                                                // character select: Circle unbound
    expect(stored(r.quickStore)).toEqual({ l1: 1, l2: 0 });
    r.key('Enter');
    r.pad('Circle');
    expect(r.a.state()!.screen).toBe('defaults');
    expect(stored(r.quickStore)).toBe(null);
    expect(JSON.parse(r.quickStore.get(QUICK_SLOTS_KEY)!)).toEqual({});
    expect(r.menu.binds()).toEqual(DEFAULT_BINDS);                // the swapped pair put back on 0 / 1
  });

  it("VC-11: nothing stored draws exactly as with the switch off; a stored pair adds the two badges on its two panes", () => {
    const frame = (over: Partial<ArmoryDeps>, pair: Binds | null): ArmoryQuad[] => {
      const r = room(over);
      if (pair) writeQuickSlots(r.quickStore, 'MP2', 'seal', pair);
      r.a.open(null);
      r.key('Enter');
      return r.a.quads(SIZES);
    };
    const none = frame({}, null);
    const off = frame({ quickOn: false }, { l1: 1, l2: 0 });
    expect(badges(none)).toEqual([]);
    expect(off).toEqual(none);
    const on = frame({}, { l1: 1, l2: 0 });
    expect(on.filter((q) => !q.object.startsWith('QUICK_BADGE'))).toEqual(none);
    expect([...new Set(badges(on).map((q) => q.object))].sort()).toEqual(['QUICK_BADGE_L1', 'QUICK_BADGE_L2']);
    const inside = (q: ArmoryQuad, b: { x: number; y: number; w: number; h: number }): boolean => {
      const cx = q.x + q.w / 2, cy = q.y + q.h / 2;
      return cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h;
    };
    const primary = boundsOf(none, 'Seal1Primarypane')!, secondary = boundsOf(none, 'Seal1Secondarypane')!;
    const l1 = on.filter((q) => q.object === ARMORY_QUICK_BADGE_OBJECT.l1), l2 = on.filter((q) => q.object === ARMORY_QUICK_BADGE_OBJECT.l2);
    expect(l1).toHaveLength(INVENTORY_TAG.l1.replace(/ /g, '').length);   // "QUICK 1": a glyph a letter, in the screen's face
    expect(l2).toHaveLength(INVENTORY_TAG.l2.replace(/ /g, '').length);
    expect(l1.every((q) => inside(q, secondary) && q.texture === 'font_text_01.tif')).toBe(true);   // L1 on slot 1
    expect(l2.every((q) => inside(q, primary))).toBe(true);                                      // L2 on slot 0
    expect([...l1, ...l2].every((q) => q.rgb.join() === INVENTORY_TAG.rgba.slice(0, 3).join())).toBe(true);
    expect(ARMORY_QUICK_BADGE_PLACE_ADAPTATION.scale).toBeGreaterThan(0);
  });

  it("a pair chosen on this visit shows its badges at once; the character select draws none", () => {
    const r = room();
    writeQuickSlots(r.quickStore, 'MP2', 'seal', { l1: 2, l2: 3 });
    r.a.open(null);
    r.a.frame(0);
    expect(badges(r.a.quads(SIZES))).toEqual([]);                // nothing committed: no rows shown
    const fresh = room();
    fresh.a.open(null);
    fresh.key('Enter');
    expect(badges(fresh.a.quads(SIZES))).toEqual([]);
    fresh.pad('L1');                                              // row 1: L1 on slot 0, stored
    expect(new Set(badges(fresh.a.quads(SIZES)).map((q) => q.object))).toEqual(new Set(['QUICK_BADGE_L1', 'QUICK_BADGE_L2']));
  });

  it("switch off: L1 / L2 / PageUp / PageDown inert, Circle leaves the stored pair, no badge", () => {
    const r = room({ quickOn: false });
    writeQuickSlots(r.quickStore, 'MP2', 'seal', { l1: 3, l2: 4 });
    const was = r.quickStore.get(QUICK_SLOTS_KEY);
    r.a.open(null);
    r.key('Enter', 'ArrowDown', 'ArrowDown');
    r.sounds.length = 0;
    r.pad('L1', 'L2');
    r.key('PageUp', 'PageDown');
    expect([r.quickStore.get(QUICK_SLOTS_KEY), r.sounds, r.menu.binds()]).toEqual([was, [], DEFAULT_BINDS]);
    expect(badges(r.a.quads(SIZES))).toEqual([]);
    r.key('KeyR');
    expect(r.quickStore.get(QUICK_SLOTS_KEY)).toBe(was);
    expect(r.menu.binds()).toEqual(DEFAULT_BINDS);
  });

  it("a screen with no quick store (the Forge's, FG.R21: nothing stored) takes L1 / L2 as nothing", () => {
    const r = room({ quickStore: undefined });
    r.a.open(null);
    r.key('Enter', 'ArrowDown', 'ArrowDown');
    r.sounds.length = 0;
    r.pad('L1', 'L2');
    expect([r.sounds, r.menu.binds(), r.a.state()!.row]).toEqual([[], DEFAULT_BINDS, 3]);
  });
});

describe("QSP-2 the test room's part (./matchArmory): the page's store and body", () => {
  const MAP = (path: string) => ({ path, archive: 'MP2', name: 'FROSTFIRE', arsenal: { table: { arsenal }, map: { valves } } }) as never;
  const part = (o: { store?: TipStore; quick?: () => InventoryMenu | null; path?: string } = {}) => {
    const t = { now: 0 };
    const p = mountArmory({
      net: () => null, map: () => MAP(o.path ?? 'RUN/MP2.ZDB'), side: () => 'seal',
      loadouts: { type: () => 0, pending: () => null, base: () => kit(54, 15, 121, 126, 194), setType: () => true, setPicks: () => true, setLoadout: () => {} } as never,
      answer: () => {}, playing: () => true, online: () => false, audio: { play: () => true, restart: () => true }, device: () => 'pad', clock: () => t.now,
      ...(o.store ? { store: o.store } : {}), ...(o.quick ? { quick: o.quick } : {}),
    });
    p.setData({ ...DATA, bitmaps: [] });
    const pad = (...buttons: PadButton[]): void => { for (const b of buttons) { t.now += 1; p.armory.pad(new Set([b])); p.armory.frame(0); } };
    return { p, pad };
  };

  it("the test room's page store holds the pair under the map's stem and side; the page's body takes it live", () => {
    const store = memStore(), menu = liveMenu();
    const { p, pad } = part({ store, quick: () => menu });
    expect(p.world()!.map).toBe('MP2');
    expect(p.open()).toBe(true);
    pad('Cross', 'Down', 'Down', 'L2');                           // row 3: slot 2
    expect(readQuickSlots(store, p.world())).toEqual({ l1: 0, l2: 2 });
    expect(menu.binds()).toEqual({ l1: 0, l2: 2 });
  });

  it("the menu match's dormant part (no store, matchMount.ts) stores nothing", () => {
    const { p, pad } = part();
    expect(p.open()).toBe(true);
    pad('Cross', 'Down', 'Down', 'L2');
    expect(p.armory.storedQuick()).toBe(null);
  });
});

describe("QSP-2 the game lobby's ARMORY (./lobbyArmory)", () => {
  it("names the map as the match reads it: matchArmory's world().map for the map the mission loads", () => {
    for (const mission of ['mp2', 'mp51', 'mp9', 'MP74', 'mp02']) {
      const path = missionMapPath(mission)!;
      const p = mountArmory({
        net: () => null, map: () => ({ path, archive: 'X', name: 'X', arsenal: { table: { arsenal }, map: { valves } } }) as never, side: () => 'seal',
        loadouts: { type: () => 0, pending: () => null, base: () => kit(54, 15, 121, 126, 194), setType: () => true, setPicks: () => true, setLoadout: () => {} } as never,
        answer: () => {}, playing: () => false, online: () => true, audio: { play: () => true, restart: () => true }, device: () => 'pad',
      });
      expect([mission, lobbyQuickMap(mission)]).toEqual([mission, p.world()!.map]);
    }
    expect(lobbyQuickMap('mp2')).toBe('MP2');
  });

  it("L1 / L2 on an item row store the pair for the mission's stem and the seat's side at once (no body in the lobby)", async () => {
    const r = lobby();
    await r.enter();
    r.press('CROSS', 'DOWN', 'DOWN');                             // row 3: slot 2
    r.sounds.length = 0;
    r.press('TRIGGER_L2');
    expect(JSON.parse(r.quickStore.get(QUICK_SLOTS_KEY)!)).toEqual({ 'MP2.seal': { l1: 0, l2: 2 } });
    r.press('DOWN', 'TRIGGER_L1');                                // row 4: slot 3
    expect(readQuickSlots(r.quickStore, { map: lobbyQuickMap('mp2'), side: 'seal' })).toEqual({ l1: 3, l2: 2 });
    expect(r.sounds.filter((s) => s === '.NEG')).toEqual([]);
    expect(r.modes).toEqual([]);                                  // the account's records untouched (SVC-24): the pair is the browser's
    expect(r.l.armory.state()!.row).toBe(4);
  });

  it("VC-3: L2 on L1's slot is refused with .NEG and nothing stored", async () => {
    const r = lobby();
    await r.enter();
    r.press('CROSS');                                             // row 1: slot 0, L1's
    r.sounds.length = 0;
    r.press('TRIGGER_L2');
    expect(r.sounds).toEqual(['.NEG']);
    expect(r.quickStore.get(QUICK_SLOTS_KEY)).toBe(null);
  });

  it("the character select and the DONE row: L1 / L2 inert; VC-7: slots 0-4 only", async () => {
    const r = lobby();
    await r.enter();
    r.press('TRIGGER_L1', 'TRIGGER_L2');
    expect([r.l.armory.state()!.screen, r.quickStore.get(QUICK_SLOTS_KEY)]).toEqual(['select', null]);
    r.press('CROSS', 'UP');                                       // DONE
    expect(r.l.armory.state()!.screen).toBe('done');
    r.press('TRIGGER_L1', 'TRIGGER_L2');
    expect([r.l.armory.state()!.screen, r.quickStore.get(QUICK_SLOTS_KEY)]).toEqual(['done', null]);
    r.press('UP', 'TRIGGER_L2');                                  // equipment 3: slot 4, the last
    expect(readQuickSlots(r.quickStore, { map: 'MP2', side: 'seal' })).toEqual({ l1: 0, l2: 4 });
  });

  it("Circle clears the stored pair; Circle on the character select does not", async () => {
    const r = lobby();
    writeQuickSlots(r.quickStore, 'MP2', 'seal', { l1: 2, l2: 3 });
    await r.enter();
    r.press('CIRCLE');                                            // character select: unbound
    expect(readQuickSlots(r.quickStore, { map: 'MP2', side: 'seal' })).toEqual({ l1: 2, l2: 3 });
    r.press('CROSS', 'CIRCLE');
    expect(r.l.armory.state()!.screen).not.toBe('select');
    expect(readQuickSlots(r.quickStore, { map: 'MP2', side: 'seal' })).toBe(null);
  });

  it("VC-11: nothing stored draws as the switch off does; a stored pair adds the two badges", async () => {
    const list = async (o: { quickOn?: boolean }, pair: Binds | null) => {
      const r = lobby(o);
      if (pair) writeQuickSlots(r.quickStore, 'MP2', 'seal', pair);
      await r.enter();
      r.press('CROSS');
      return r.l.drawList();
    };
    const none = await list({}, null);
    const off = await list({ quickOn: false }, { l1: 2, l2: 4 });
    expect(off).toEqual(none);
    expect(none.some((i) => i.kind === 'sprite' && i.node.startsWith('QUICK_BADGE'))).toBe(false);
    const on = await list({}, { l1: 2, l2: 4 });
    const badge = on.filter((i) => i.kind === 'sprite' && i.node.startsWith('QUICK_BADGE'));
    expect(on.filter((i) => !(i.kind === 'sprite' && i.node.startsWith('QUICK_BADGE')))).toEqual(none);
    expect(new Set(badge.map((i) => (i.kind === 'sprite' ? i.node : '')))).toEqual(new Set(['QUICK_BADGE_L1', 'QUICK_BADGE_L2']));
  });

  it("switch off: TRIGGER_L1 / TRIGGER_L2 inert, nothing stored", async () => {
    const r = lobby({ quickOn: false });
    await r.enter();
    r.press('CROSS', 'DOWN', 'DOWN');
    r.sounds.length = 0;
    r.press('TRIGGER_L1', 'TRIGGER_L2');
    expect([r.quickStore.get(QUICK_SLOTS_KEY), r.sounds]).toEqual([null, []]);
  });
});
