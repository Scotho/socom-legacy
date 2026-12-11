import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { RdrNode } from '@s2u/archive';
import { arsenalOf, EMPTY_ITEM, type Loadout, type Pick, type Side } from '@s2u/scene';
import type { PadButton } from '../src/gamepad';
import { textWidth } from '../src/hudFont';
import { INVENTORY_TAG, INVENTORY_WORDS, InventoryMenu, QUICK_SLOT_MAX, QUICK_SLOTS_PRESET_ADAPTATION, type InventoryHost } from '../src/inventoryMenu';
import { PlayerLoadout } from '../src/loadout';
import { mountExchange, type MatchExchangeDeps } from '../src/matchExchange';
import { offeredQuickSlots, writeQuickSlots } from '../src/quickSlotsStore';
import {
  QUICK_TAG_EXCHANGE_PLACE_ADAPTATION, QUICK_TAG_STALE_ADAPTATION, WeaponExchange, type MatchGate,
} from '../src/weaponExchange';
import { FADE_MAX, LIST_LAYOUT, WEAPON_SELECT_ELEMENT, type WsText } from '../src/weaponSelect';
import { SPECTATE_KIT_CHANGE_OWNER, type MenuContext } from '../src/weaponSelectState';

/**
 * QSP-3 (plan `docs/plans/2026-12-05-quick-slots-preset.md`; QSP.R1, a browser adaptation on the owner's word): WEAPON
 * EXCHANGE sets the quick slots. While it is open, the pad's L1 / L2 and the keys Page Up / Page Down (the R2 menu's,
 * `INVENTORY_MENU_KEYS_READING`) put the highlighted slot on that shoulder through the player's own `InventoryMenu.assign`
 * (QSP.R3: the live pair, not stored), refused silently on the other shoulder's slot (QSP.R4; R94.3, the menu is
 * silent). The rows draw the R2 menu's tags (HUDCLOC 60525 / 60526, research 212 finding 7), dimmed where the slot's item
 * at the next spawn is not the body's now, or is empty (QSP.R5, `QUICK_TAG_STALE_ADAPTATION`). The original has none of
 * this: dead, its WEAPON EXCHANGE never reads L1 or L2 (`weaponSelect.ts` `WEAPON_SELECT_PAD`). Fakes only.
 */

// ---- the arsenal (matchExchange.test.ts's): the SEALs' M4A1 / M4A1 SD, the Terrorists' 552 / AK-47 ----
const rec = (...pairs: [string, RdrNode][]): RdrNode[] => pairs.flatMap(([k, v]) => [k, Array.isArray(v) ? v : [v]]);
const item = (name: string, id: number): RdrNode[] => rec(['InternalName', name], ['DisplayName', name.toUpperCase()], ['ID', String(id)], ['AMMO_TYPES', []], ['IconTextureName', `${name}_icon.tif`]);
const arsenal = arsenalOf(['ZAMMO', [], 'ZWEAPON', [
  item('Mark 23', 15), item('M9', 5), item('M4A1', 54), item('M4A1 SD', 62), item('AK-47', 58), item('552', 57),
  item('M67', 121), item('AN-M8', 122), item('HE', 126), item('C4', 151), item('Double Ammo Load', 194),
]] as RdrNode);
const valves = new Map([
  ['Enable_Mark23', 1], ['Enable_beretta_m9', 8], ['Enable_m4Acarbine', 1], ['Enable_M4A1_SD', 1], ['Enable_ak47', 8],
  ['Enablesig_commando', 8], ['Enable_frag', 9], ['Enable_smoke', 9], ['Enable_HEgren', 9], ['Enable_c4', 17], ['Enable_2xammo', 9],
]);
const kit = (...ids: number[]): Loadout => ids as unknown as Loadout;
const SEAL_KIT = kit(54, 15, 121, 151, 194);
const MAP = { arsenal: { table: { arsenal }, map: { valves } } } as never;
const DEAD: MatchGate = { inMatch: true, alive: false, cameraOnSelf: true, spectator: false };
/** Dead and following a teammate (OT.R120, `SPECTATE_KIT_CHANGE_OWNER`). */
const WATCHING: MatchGate = { ...DEAD, cameraOnSelf: false };
const SEAL_CTX: MenuContext = { arsenal, valves, side: 'seal' };

/** The player's own R2 inventory: `binds` / `assign` need no host. */
const ownMenu = (): InventoryMenu => new InventoryMenu({} as InventoryHost);

/** A page's match, faked (matchExchange.test.ts's): its gate, its dead's prompt and the `loadout` requests it sends. */
function fakeNet(gate: MatchGate = DEAD) {
  const sent: Pick[][] = [];
  const net = { gate: () => gate, prompt: () => ({ ghost: false, sinceDeath: 1 }), requestLoadout: (l: readonly Pick[]) => { sent.push(l.map((p) => ({ ...p }))); } };
  return { net, sent };
}

/**
 * The part (`mountExchange`) as a page mounts it, with the player's own quick slots (`quick`) or none. The body holds
 * SEAL_KIT (`PlayerLoadout.take`); the next spawn's kit is the developer's SEAL_KIT unless `next` (the pick held) is set.
 */
function rig(o: { gate?: MatchGate; quick?: MatchExchangeDeps['quick'] | 'absent'; next?: Loadout; side?: Side; own?: InventoryMenu; ghost?: boolean } = {}) {
  const n = fakeNet(o.gate ?? DEAD);
  const loadouts = new PlayerLoadout();
  loadouts.setDevKit(SEAL_KIT);
  loadouts.take([...SEAL_KIT]);                                           // the body's kit now
  if (o.next) loadouts.setLoadout(o.next, o.side ?? 'seal');             // the pick held: the next spawn's
  const own = o.own ?? ownMenu();
  if (!o.ghost) own.firstSpawn(null);                                     // the seat has spawned (a ghost has not: R832)
  let now = 0;
  const deps: MatchExchangeDeps = {
    net: () => n.net, map: () => MAP, side: () => o.side ?? 'seal', loadouts, walking: () => true, device: () => 'pad', clock: () => now,
    ...(o.quick === 'absent' ? {} : { quick: o.quick ?? (() => own) }),
  };
  const ex = mountExchange(deps);
  ex.refresh();
  const press = (...held: PadButton[]): boolean => ex.pad(ex.edges(new Set(held)));
  const tap = (b: PadButton): boolean => { const t = press(b); press(); return t; };
  /** The list's highlight stepped Down until it rests on `slot`. */
  const goTo = (slot: number): void => {
    for (let k = 0; k < 6 && ex.menu.state().slot !== slot; k++) tap('Down');
    expect(ex.menu.state().slot, `the list reaches slot ${slot}`).toBe(slot);
  };
  const open = (): void => { tap('R2'); now += 1; expect(ex.isOpen()).toBe(true); };   // a second on: the menu's fade at full
  const tags = (): WsText[] => ex.menu.layout(null).items.filter((i): i is WsText => i.kind === 'text' && i.part === 'quickTag');
  return { ex, n, loadouts, own, press, tap, goTo, open, tags, advance: (s: number) => { now += s; } };
}

/** The menu's whole state, for a press that must change nothing of it. */
const snapshot = (r: ReturnType<typeof rig>) => ({ ...r.ex.menu.state(), open: r.ex.isOpen() });

describe("QSP-3: L1 / L2 and Page Up / Page Down set the highlighted slot as a quick slot (QSP.R3, the live pair)", () => {
  it("the switch is on, and slot 5 (the Detonator) is past every pair (VC-7)", () => {
    expect(QUICK_SLOTS_PRESET_ADAPTATION).toBe(true);
    expect(QUICK_SLOT_MAX).toBe(4);
  });

  it("L1 puts the list's highlighted slot on QUICK 1, L2 on QUICK 2, through the player's own assign", () => {
    const r = rig();
    const assign = vi.spyOn(r.own, 'assign');
    r.open();
    r.goTo(2);
    expect(r.tap('L1')).toBe(true);
    expect(assign).toHaveBeenLastCalledWith('l1', 2);
    expect(r.own.binds()).toEqual({ l1: 2, l2: 1 });
    r.goTo(4);                                                            // past slot 3: the SEALs' C4 is locked (Enable_c4 17)
    r.tap('L2');
    expect(assign).toHaveBeenLastCalledWith('l2', 4);
    expect(r.own.binds()).toEqual({ l1: 2, l2: 4 });
  });

  it("in the item picker, L1 / L2 take the slot being edited", () => {
    const r = rig();
    r.open();
    r.goTo(4);
    r.tap('Cross');
    expect(r.ex.menu.state()).toMatchObject({ screen: 'picker', slot: 4 });
    r.tap('L2');
    expect(r.own.binds()).toEqual({ l1: 0, l2: 4 });
    expect(r.ex.menu.state().screen).toBe('picker');
  });

  it("Page Up / Page Down are L1 / L2 on the keys (the R2 menu's INVENTORY_MENU_KEYS_READING), taken by the open menu", () => {
    const r = rig();
    r.open();
    r.goTo(4);
    expect(r.ex.menu.key('PageUp', DEAD)).toBe(true);
    expect(r.own.binds()).toEqual({ l1: 4, l2: 1 });
    r.goTo(2);
    expect(r.ex.menu.key('PageDown', DEAD)).toBe(true);
    expect(r.own.binds()).toEqual({ l1: 4, l2: 2 });
  });

  it("each is a just-pressed edge: L1 held across frames assigns once", () => {
    const r = rig();
    const assign = vi.spyOn(r.own, 'assign');
    r.open();
    r.goTo(2);
    for (let i = 0; i < 10; i++) r.press('L1');
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it("closed, L1 / L2 and Page Up / Page Down are not the menu's: nothing assigned, nothing opened", () => {
    const r = rig();
    const assign = vi.spyOn(r.own, 'assign');
    expect(r.tap('L1')).toBe(false);
    expect(r.tap('L2')).toBe(false);
    expect(r.ex.menu.key('PageUp', DEAD)).toBe(false);
    expect(r.ex.menu.key('PageDown', DEAD)).toBe(false);
    expect(r.ex.isOpen()).toBe(false);
    expect(assign).not.toHaveBeenCalled();
    expect(r.own.binds()).toEqual({ l1: 0, l2: 1 });
  });

  it("the getter is read at each press: a page whose quick slots are not made yet (null) assigns nothing, then the made one", () => {
    let own: InventoryMenu | null = null;
    const r = rig({ quick: () => own });
    r.open();
    r.goTo(2);
    r.tap('L1');                                                          // nothing to assign to yet: inert
    own = ownMenu();
    r.tap('L1');
    expect(own.binds()).toEqual({ l1: 2, l2: 1 });
  });
});

describe("QSP.R4 / VC-3: L1 on L2's slot (and the reverse) is refused, silently, never swapped", () => {
  it("L1 on QUICK 2's slot and L2 on QUICK 1's leave both shoulders and the menu as they were", () => {
    const r = rig();
    const assign = vi.spyOn(r.own, 'assign');
    r.open();
    r.goTo(1);                                                            // QUICK 2's slot
    const before = snapshot(r);
    expect(r.tap('L1')).toBe(true);                                       // the open menu takes the press all the same
    expect(assign).toHaveBeenLastCalledWith('l1', 1);
    expect(assign).toHaveLastReturnedWith(false);
    expect(r.own.binds()).toEqual({ l1: 0, l2: 1 });
    expect(snapshot(r)).toEqual(before);
    r.goTo(0);                                                            // QUICK 1's slot
    const at0 = snapshot(r);
    r.tap('L2');
    expect(r.own.binds()).toEqual({ l1: 0, l2: 1 });
    expect(snapshot(r)).toEqual(at0);
    expect(r.n.sent).toEqual([]);                                         // nothing sent; the exchange plays nothing (R94.3)
  });
});

describe("VC-9: an L1 / L2 press changes nothing else in the menu", () => {
  it("on the list: no step, no confirm, no close; the d-pad's next press steps as before", () => {
    const r = rig(), plain = rig();
    r.open(); plain.open();
    r.goTo(2); plain.goTo(2);
    const before = snapshot(r);
    for (const b of ['L1', 'L2'] as const) r.tap(b);
    r.ex.menu.key('PageUp', DEAD); r.ex.menu.key('PageDown', DEAD);
    expect({ ...snapshot(r) }).toEqual(before);
    expect(r.ex.isOpen()).toBe(true);
    for (const b of ['Down', 'Cross', 'Down', 'Cross'] as const) { r.tap(b); plain.tap(b); }
    expect(r.ex.menu.state()).toEqual(plain.ex.menu.state());
    expect(r.n.sent).toEqual(plain.n.sent);
  });

  it("in the picker: the item and the category stay, nothing is confirmed, the picker stays open", () => {
    const r = rig();
    r.open();
    r.tap('Cross'); r.tap('Down');                                        // the picker on the primary, the M4A1 SD
    const before = snapshot(r);
    expect(before).toMatchObject({ screen: 'picker', item: 62 });
    r.tap('L2'); r.tap('L1');
    expect(snapshot(r)).toEqual(before);
    expect(r.n.sent).toEqual([]);
  });

  it("an L1 pressed on the same frame as Cross: Cross's step is taken, and L1 assigns the slot it was pressed on", () => {
    const r = rig(), plain = rig();
    r.open(); plain.open();
    r.goTo(2); plain.goTo(2);
    r.press('L1', 'Cross'); r.press();
    plain.tap('Cross');
    expect(r.ex.menu.state()).toEqual(plain.ex.menu.state());
    expect(r.own.binds()).toEqual({ l1: 2, l2: 1 });
  });
});

describe("VC-7: no row offers slot 5", () => {
  it("every assign the menu makes names a slot 0..4, and no tag is drawn past row 4", () => {
    const r = rig();
    const assign = vi.spyOn(r.own, 'assign');
    r.open();
    for (let k = 0; k < 7; k++) { r.tap('L1'); r.tap('L2'); r.tap('Down'); }
    expect(assign.mock.calls.length).toBeGreaterThan(0);
    for (const [, slot] of assign.mock.calls) {
      expect(slot).toBeGreaterThanOrEqual(0);
      expect(slot).toBeLessThanOrEqual(QUICK_SLOT_MAX);
    }
    for (const t of r.tags()) expect(t.index!).toBeLessThanOrEqual(QUICK_SLOT_MAX);
  });
});

describe("QSP.R5: the rows draw the R2 menu's tags (HUDCLOC 60525 / 60526, research 212 finding 7)", () => {
  it("each shoulder's row draws its tag in the teal at alpha 80, scale 0.9, right-aligned at the place the port chose", () => {
    const r = rig();
    r.open();
    const tags = r.tags();
    expect(tags.map((t) => [t.index, t.text])).toEqual([[0, INVENTORY_TAG.l1], [1, INVENTORY_TAG.l2]]);
    for (const t of tags) {
      expect(t.rgb).toEqual(INVENTORY_TAG.rgba.slice(0, 3));
      expect(t.alpha).toBe(INVENTORY_TAG.rgba[3]);                        // 80 at the menu's full fade
      expect(t.scale).toBe(INVENTORY_WORDS.scale);
      expect(t.align).toBe('left');
      expect(t.y).toBe(LIST_LAYOUT.rows.y + LIST_LAYOUT.rows.pitch * t.index!);
      expect(t.x + textWidth(t.text, t.scale)).toBeCloseTo(QUICK_TAG_EXCHANGE_PLACE_ADAPTATION.right, 6);
    }
  });

  it("the place lies inside the row's bar and clear of the default kit's names on those rows", () => {
    const place = QUICK_TAG_EXCHANGE_PLACE_ADAPTATION.right;
    expect(place).toBeLessThanOrEqual(LIST_LAYOUT.bar.x + LIST_LAYOUT.bar.w);
    const r = rig();
    r.open();
    const items = r.ex.menu.layout(null).items.filter((i): i is WsText => i.kind === 'text');
    for (const t of r.tags()) {
      const row = items.find((i) => i.part === 'row' && i.index === t.index)!;
      expect(row.x + textWidth(row.text, row.scale), row.text).toBeLessThan(t.x);
    }
  });

  it("a moved shoulder moves its tag; the tags follow the fade (closed and faded out, none)", () => {
    const r = rig();
    r.open();
    r.goTo(4);
    r.tap('L1');
    expect(r.tags().map((t) => [t.index, t.text])).toEqual([[1, INVENTORY_TAG.l2], [4, INVENTORY_TAG.l1]]);
    r.tap('R2');                                                          // closed: fading out
    r.advance(5);
    expect(r.tags()).toEqual([]);
  });

  it("the tags are on the HUD's overlay as the menu's own quads, the teal among them", () => {
    const r = rig();
    r.open();
    const sizes = { 'newweapnbkrnd.tif': { width: 128, height: 64 }, 'font_text_01.tif': { width: 512, height: 256 } };
    const quads = r.ex.overlay({ width: 640, height: 448 }, sizes).quads;
    expect(new Set(quads.map((q) => q.element))).toEqual(new Set([WEAPON_SELECT_ELEMENT]));
    const [cr, cg, cb, ca] = INVENTORY_TAG.rgba;
    const teal = quads.filter((q) => q.rgba[0] === cr / 128 && q.rgba[1] === cg / 128 && q.rgba[2] === cb / 128 && q.rgba[3] === ca / 128);
    expect(teal.length).toBeGreaterThan(0);
  });

  it("on a frame narrower than 640 units the tags stand on the left edge with the rows (EXCHANGE_NARROW_FRAME_ADAPTATION)", () => {
    const r = rig();
    r.open();
    const sizes = { 'newweapnbkrnd.tif': { width: 128, height: 64 }, 'font_text_01.tif': { width: 512, height: 256 } };
    const quads = r.ex.overlay({ width: 448, height: 448 }, sizes).quads;   // scale 1: the left anchor is the layout's x
    const [cr, cg, cb] = INVENTORY_TAG.rgba;
    const teal = quads.filter((q) => q.rgba[0] === cr / 128 && q.rgba[1] === cg / 128 && q.rgba[2] === cb / 128);
    expect(teal.length).toBeGreaterThan(0);
    const right = QUICK_TAG_EXCHANGE_PLACE_ADAPTATION.right;
    for (const q of teal) expect(q.x).toBeGreaterThan(right - textWidth(INVENTORY_TAG.l2, INVENTORY_WORDS.scale) - 1);
  });
});

describe("VC-8: on a teammate's camera the tags and the presses are the player's own pair (OT.R120)", () => {
  it("watching a teammate, the rows tag the player's own shoulders and L1 sets the player's own", () => {
    expect(SPECTATE_KIT_CHANGE_OWNER).toBe(true);
    const r = rig({ gate: WATCHING });
    r.own.assign('l1', 3);
    r.own.assign('l2', 4);
    r.open();
    expect(r.tags().map((t) => [t.index, t.text])).toEqual([[3, INVENTORY_TAG.l1], [4, INVENTORY_TAG.l2]]);
    r.goTo(2);
    r.tap('L1');
    expect(r.own.binds()).toEqual({ l1: 2, l2: 4 });
  });
});

describe("QSP.R5's stale cue: a quick slot whose item at the next spawn is not the body's now, or is empty", () => {
  it("QUICK_TAG_STALE_ADAPTATION is an alpha well below the tag's 80", () => {
    expect(QUICK_TAG_STALE_ADAPTATION).toBeGreaterThan(0);
    expect(QUICK_TAG_STALE_ADAPTATION).toBeLessThanOrEqual(INVENTORY_TAG.rgba[3] / 2);
  });

  it("VC-1: QUICK 2 on slot 3, slot 3 emptied for the next spawn: QUICK 2 draws stale, QUICK 1 at full", () => {
    const r = rig({ next: kit(54, 15, 121, EMPTY_ITEM, 194) });
    r.own.assign('l2', 3);
    r.open();
    expect(r.ex.menu.state().loadout[3]).toBe(EMPTY_ITEM);
    const tags = r.tags();
    expect(tags.find((t) => t.text === INVENTORY_TAG.l2)).toMatchObject({ index: 3, alpha: QUICK_TAG_STALE_ADAPTATION });
    expect(tags.find((t) => t.text === INVENTORY_TAG.l1)).toMatchObject({ index: 0, alpha: INVENTORY_TAG.rgba[3] });
  });

  it("VC-1: an empty slot the body holds empty too still draws stale (the quick slot will hold nothing)", () => {
    const r = rig({ next: kit(54, 15, 121, EMPTY_ITEM, 194) });
    r.loadouts.take([54, 15, 121, EMPTY_ITEM, 194]);
    r.own.assign('l2', 3);
    r.open();
    expect(r.tags().find((t) => t.index === 3)?.alpha).toBe(QUICK_TAG_STALE_ADAPTATION);
  });

  it("VC-2: QUICK 2 on slot 2 (the M67), the smoke put there for the next spawn: stale; an unchanged slot at full", () => {
    const r = rig({ next: kit(54, 15, 122, 151, 194) });
    r.own.assign('l2', 2);
    r.open();
    expect(r.tags().find((t) => t.index === 2)).toMatchObject({ text: INVENTORY_TAG.l2, alpha: QUICK_TAG_STALE_ADAPTATION });
    expect(r.tags().find((t) => t.index === 0)).toMatchObject({ text: INVENTORY_TAG.l1, alpha: INVENTORY_TAG.rgba[3] });
  });

  it("VC-2: a confirm in the menu that swaps a quick slot's item turns its tag stale; the room's answer back to the body's kit clears it", () => {
    const r = rig();
    r.open();
    expect(r.tags().find((t) => t.index === 0)?.alpha).toBe(INVENTORY_TAG.rgba[3]);
    r.tap('Cross'); r.tap('Down'); r.tap('Cross');                        // the primary: the M4A1 SD for the next spawn
    expect(r.ex.menu.state().loadout[0]).toBe(62);
    expect(r.tags().find((t) => t.index === 0)?.alpha).toBe(QUICK_TAG_STALE_ADAPTATION);
    r.ex.answer(SEAL_KIT);                                                // the room's kit: the body's again
    expect(r.tags().find((t) => t.index === 0)?.alpha).toBe(INVENTORY_TAG.rgba[3]);
  });

  it("the stale tag fades with the menu, in proportion", () => {
    const r = rig({ next: kit(54, 15, 122, 151, 194) });
    r.own.assign('l2', 2);
    r.open();
    const rows = (): WsText[] => r.ex.menu.layout(null).items.filter((i): i is WsText => i.kind === 'text' && i.part === 'row');
    r.tap('R2');                                                          // closed: its fade-out runs
    r.advance(0.1);
    const fade = rows()[0]?.alpha ?? 0;
    expect(fade).toBeGreaterThan(0);
    expect(fade).toBeLessThan(FADE_MAX);
    expect(r.tags().find((t) => t.index === 2)?.alpha).toBeCloseTo((QUICK_TAG_STALE_ADAPTATION * fade) / FADE_MAX, 6);
    expect(r.tags().find((t) => t.index === 0)?.alpha).toBeCloseTo((INVENTORY_TAG.rgba[3] * fade) / FADE_MAX, 6);
  });
});

describe("the switch off, or no quick slots: L1 / L2 / Page Up / Page Down do nothing and nothing is drawn", () => {
  it("no quick (absent): no tags, and the drawing is the menu's as before", () => {
    const none = rig({ quick: 'absent' }), withTags = rig();
    none.open(); withTags.open();
    expect(none.tags()).toEqual([]);
    const items = none.ex.menu.layout(null).items;
    expect(items).toEqual(withTags.ex.menu.layout(null).items.filter((i) => i.part !== 'quickTag'));
  });

  it("no quick (absent or null): L1 / L2 and the keys leave the menu as it was", () => {
    for (const quick of ['absent', () => null] as const) {
      const r = rig({ quick });
      r.open();
      r.goTo(2);
      const before = snapshot(r);
      r.tap('L1'); r.tap('L2');
      r.ex.menu.key('PageUp', DEAD); r.ex.menu.key('PageDown', DEAD);
      expect(snapshot(r)).toEqual(before);
      expect(r.tags()).toEqual([]);
    }
  });

  it("the switch off (quickOn false): no assign, no tags, though the quick slots are there", () => {
    const own = ownMenu();
    const assign = vi.spyOn(own, 'assign');
    let now = 0;
    const x = new WeaponExchange({ clock: () => now, opensOn: () => SEAL_KIT, confirm: () => {}, quick: () => own, body: () => SEAL_KIT, quickOn: false });
    x.setContext(SEAL_CTX);
    x.pad(new Set(['R2']), DEAD);
    now += 1;
    x.pad(new Set(['Down']), DEAD); x.pad(new Set(['Down']), DEAD);
    const before = x.state();
    x.pad(new Set(['L1']), DEAD); x.pad(new Set(['L2']), DEAD);
    x.key('PageUp', DEAD); x.key('PageDown', DEAD);
    expect(assign).not.toHaveBeenCalled();
    expect(own.binds()).toEqual({ l1: 0, l2: 1 });
    expect(x.state()).toEqual(before);
    expect(x.layout(null).items.filter((i) => i.part === 'quickTag')).toEqual([]);
  });
});

const src = (f: string): string => readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src', f), 'utf-8');

describe("both pages hand WEAPON EXCHANGE the player's own quick slots, as a getter", () => {
  it("main.ts: `quick: () => offeredQuickSlots(inventory, ...)` inside its mountExchange call (inventory is made later in the module)", () => {
    const main = src('main.ts');
    const call = main.indexOf('const exchangePart = mountExchange({');
    expect(call).toBeGreaterThan(0);
    const end = main.indexOf('});', call);
    const at = main.indexOf('quick: () => offeredQuickSlots(inventory, () => armoryPart.world()),', call);   // R832: offered before the first spawn
    expect(at).toBeGreaterThan(call);
    expect(at).toBeLessThan(end);
  });

  it("matchMount.ts: `quick: () => offeredQuickSlots(throws.inventory, ...)` inside its mountExchange call", () => {
    const mount = src('matchMount.ts');
    const call = mount.indexOf('const exchange = mountExchange({');
    expect(call).toBeGreaterThan(0);
    const end = mount.indexOf('});', call);
    const at = mount.indexOf('quick: () => offeredQuickSlots(throws.inventory, () => armoryPart.world()),', call);
    expect(at).toBeGreaterThan(call);
    expect(at).toBeLessThan(end);
    expect(mount.indexOf('const throws = mountThrowables(')).toBeLessThan(call);   // made before the call
  });

  it("the constants are WEAPON EXCHANGE's own: none in weaponSelect.ts / weaponSelectState.ts (the shared sim's graph, P34 (B))", () => {
    for (const f of ['weaponSelect.ts', 'weaponSelectState.ts']) {
      expect(src(f), f).not.toMatch(/QUICK_TAG_\w*_ADAPTATION/);
    }
    expect(src('weaponExchange.ts')).toMatch(/export const QUICK_TAG_EXCHANGE_PLACE_ADAPTATION\b/);
    expect(src('weaponExchange.ts')).toMatch(/export const QUICK_TAG_STALE_ADAPTATION\b/);
  });
});

describe("R832 (QSP-3 F1): a late joiner (a ghost) who has not spawned yet", () => {
  const MP2_SEAL = { map: 'MP2', side: 'seal' as const };
  const tipStore = () => { const raw = new Map<string, string>(); return { get: (k: string) => raw.get(k) ?? null, set: (k: string, v: string) => { raw.set(k, v); } }; };

  it("the tags stand on his stored pair at full alpha, and his L2 press stands at his first spawn", () => {
    const store = tipStore();
    writeQuickSlots(store, 'MP2', 'seal', { l1: 2, l2: 4 });
    const own = ownMenu();
    const r = rig({ ghost: true, own, quick: () => offeredQuickSlots(own, () => MP2_SEAL, store) });
    r.open();
    expect(r.tags().map((t) => [t.index, t.text, t.alpha])).toEqual([[2, INVENTORY_TAG.l1, 80], [4, INVENTORY_TAG.l2, 80]]);
    r.goTo(1);
    r.tap('L2');                                                          // slot 1 on QUICK 2
    expect(own.binds()).toEqual({ l1: 2, l2: 1 });
    own.firstSpawn({ l1: 2, l2: 4 });                                     // the page's first spawn
    expect(own.binds()).toEqual({ l1: 2, l2: 1 });                        // QUICK 1 still the stored one, his press kept
  });

  it("with no world yet the getter offers nothing and spends nothing: the first spawn still takes the stored pair", () => {
    const store = tipStore();
    writeQuickSlots(store, 'MP2', 'seal', { l1: 2, l2: 4 });
    const own = ownMenu();
    const r = rig({ ghost: true, own, quick: () => offeredQuickSlots(own, () => null, store) });
    r.open();
    expect(r.tags().map((t) => t.index)).toEqual([0, 1]);
    own.firstSpawn({ l1: 2, l2: 4 });
    expect(own.binds()).toEqual({ l1: 2, l2: 4 });
  });

  it("before the first spawn there is no body: only an emptied slot is stale; after it, the body's kit decides", () => {
    const own = ownMenu();
    const r = rig({ ghost: true, own, next: kit(54, 15, 122, 151, 194) });
    own.assign('l2', 2);
    r.open();
    expect(r.tags().find((t) => t.index === 2)?.alpha).toBe(INVENTORY_TAG.rgba[3]);
    own.firstSpawn(null);
    expect(r.tags().find((t) => t.index === 2)?.alpha).toBe(QUICK_TAG_STALE_ADAPTATION);
  });
});

describe("R832 (QSP-3 F2, the controller's taste ruling R824 (9)): a tagged row's name is cut at the tag's left edge", () => {
  const rowsOf = (r: ReturnType<typeof rig>): WsText[] =>
    r.ex.menu.layout(null).items.filter((i): i is WsText => i.kind === 'text' && i.part === 'row');

  it("DOUBLE AMMO LOAD under QUICK 2 is cut short of the tag; a short tagged name and an untagged row are whole", () => {
    const whole = rig({ quick: 'absent' });
    whole.open();
    const full = rowsOf(whole);
    const r = rig();
    r.own.assign('l2', 4);
    r.open();
    const tag = r.tags().find((t) => t.index === 4)!;
    const row = rowsOf(r).find((i) => i.index === 4)!;
    const fullRow = full.find((i) => i.index === 4)!;
    expect(fullRow.text).toBe('DOUBLE AMMO LOAD');
    expect(row.text.length).toBeGreaterThan(0);
    expect(row.text.length).toBeLessThan(fullRow.text.length);
    expect(fullRow.text.startsWith(row.text)).toBe(true);
    expect(row.x + textWidth(row.text, row.scale)).toBeLessThanOrEqual(tag.x - QUICK_TAG_EXCHANGE_PLACE_ADAPTATION.nameGap);
    expect(rowsOf(r).find((i) => i.index === 0)!.text).toBe(full.find((i) => i.index === 0)!.text);   // tagged, short
    expect(rowsOf(r).find((i) => i.index === 2)!.text).toBe(full.find((i) => i.index === 2)!.text);   // untagged
  });
});
