import { describe, expect, it } from 'vitest';
import { arsenalOf, DEFAULT_RIFLE, EMPTY_ITEM, HE, HELD_SIDEARM, ITEM, M67, type KitTable, type Loadout } from '@s2u/scene';
import { equipmentKind, equipmentSlotsOf } from '../../viewer/src/equipment';
import { KitRounds } from '../../viewer/src/firearms';
import { MagazineRing } from '../../viewer/src/magazines';
import type { BundleEntryWire } from '../../viewer/src/net/protocol';
import { hasLauncherForPickup, PICKUP_LAUNCHER_ROUND_GATE_READING, takeEquipment, type DropSpec } from '../src/pickups';
import { WorldDrops, type DropSeat } from '../src/worldDrops';

/**
 * R0004-GATES row 1 (the ledger's section 6 item 9; reading, pending review): r0004's CanPickup `FUN_005c1280` asks, when
 * the taker holds no same-item slot, HasLauncherForPickup `FUN_005c1040` before its free-slot search (D4:L514563-514568)
 * and refuses the entry when it answers 0 (D4:L514673). HasLauncherForPickup (D4:L514420-514503) gates only a round of
 * class 0xab (the launcher rounds 171-184, through `FUN_003f3cb0`, r0001's `FUN_003d1a60`) or the RPG round 0xba (186):
 * one passes only with the M79 (0x8f) in the kit and the round in group 1, the MGL (0x8e) and group 2, the RPG-7 (0x92)
 * and the round 0xba, or the F2000 (0x3f) and group 5 -- the groups of `FUN_003e7ca0` (D4:L342952-342984, identical to
 * r0001's `FUN_003c5b20`). r0001's CanPickup `FUN_005ba770` goes straight to the slot search (D:L472898). The M203
 * rifles (52, 61) are not among the four: as decompiled, a kit carrying only an M203 rifle refuses an M203 round it holds
 * no slot of. Synthetic tables and kits throughout; nothing here is measured running.
 */

const kit = (...ids: number[]): Loadout => ids as unknown as Loadout;
const row = (name: string, id: number, capacity = 1, mags = 1): unknown[] =>
  ['InternalName', [name], 'ID', [String(id)], 'Ammo_Capacity', [String(capacity)], 'NumMags', [String(mags)], 'AMMO_TYPES', [[]]];
const ROUNDS = [171, 172, 173, 174, 175, 176, 177, 178, 179, 180, 181, 182, 183, 184, 185, 186, 187, 188, 189];
const TABLE = {
  arsenal: arsenalOf(['ZAMMO', [], 'ZWEAPON', [
    row('M67', M67.id, 3, 1), row('HE', HE.id, 3, 1), row('M203', ITEM.M203), row('LAW', ITEM.LAW), row('RPG-7', ITEM.RPG7),
    ...ROUNDS.map((id) => row(`round ${id}`, id, 1, 6)),
  ] as never]),
  records: new Map([DEFAULT_RIFLE, HELD_SIDEARM].map((r) => [r.id, r])), rounds: new Map(),
  throwables: new Map([[M67.id, { record: M67, piercing: 4 }], [HE.id, { record: HE, piercing: 4 }]]),
} as unknown as KitTable;

/** A bundle entry of a launched round (synthetic ammunition name; the entry carries its record, as an equipment entry). */
const roundEntry = (item: number): BundleEntryWire => ({ ammo: `round ${item} Ammo`, item, count: 1 });
/**
 * Whether the ask and grant take the one entry `e` for the taker `loadout` -- its round slots' rings (C62 F1's
 * `RoundRings`) empty, so a same-item round slot has room.
 */
const granted = (loadout: Loadout, e: BundleEntryWire): boolean => {
  const equipmentSlots = equipmentSlotsOf(loadout, TABLE);
  const rings = new Map<number, MagazineRing>();
  const empty = (): MagazineRing => { const r = new MagazineRing(1, 6); r.restore({ slots: [], current: 0 }); return r; };
  loadout.forEach((id, slot) => { if (slot >= 2 && equipmentKind(id) === 'round') rings.set(slot, empty()); });
  const rounds = { at: (slot: number) => rings.get(slot) ?? null, install: (_l: Loadout, slot: number) => { rings.set(slot, empty()); } };
  return takeEquipment([e], { loadout, equipmentSlots, roundsAt: () => 0, rounds }, TABLE).granted[0]!;
};

/** The launcher group each of the four kit items admits (`FUN_003e7ca0` groups 1, 2, 4 by the compare to 0xba, 5). */
const ADMITS: ReadonlyMap<number, readonly number[]> = new Map([
  [ITEM.M79, [176, 177, 178, 179]], [ITEM.MGL, [171, 172, 173, 174, 175]], [ITEM.RPG7, [186]], [ITEM.F2000, [181, 182, 183]],
]);

describe('R0004-GATES row 1: launcher rounds only with their launcher (CanPickup FUN_005c1280 with HasLauncherForPickup FUN_005c1040; reading, pending review)', () => {
  it('the constant names the rule and its level', () => {
    expect(PICKUP_LAUNCHER_ROUND_GATE_READING).toBe('a launcher round or the RPG round only with its launcher in the kit');
  });

  it('HasLauncherForPickup over every id 0-255 against kits holding one item each (the four launchers, the M203 rifles, the M203, the LAW, none): a class-0xab round or 0xba passes only with the launcher whose group holds it (D4:L514432-514502); every other id passes (D4:L514502)', () => {
    const holders = [ITEM.M79, ITEM.MGL, ITEM.RPG7, ITEM.F2000, ITEM.M16_203, ITEM.M4_203, ITEM.M203, ITEM.LAW, EMPTY_ITEM];
    for (const holder of holders) {
      const k = holder === ITEM.M203 || holder === ITEM.LAW ? kit(DEFAULT_RIFLE.id, HELD_SIDEARM.id, holder) : kit(holder, HELD_SIDEARM.id, EMPTY_ITEM);
      for (let id = 0; id <= 255; id++) {
        const gated = (id >= 171 && id <= 184) || id === ITEM.RPG_ROUND;
        const want = !gated || (ADMITS.get(holder)?.includes(id) ?? false);
        expect(hasLauncherForPickup(k, id), `holder ${holder} id ${id}`).toBe(want);
      }
    }
  });

  it('the four tests are an OR over the whole kit, any slot (D4:L514435-514443 and its three twins walk slots 0 to the count): an M79 in an equipment slot and an RPG-7 together admit their own rounds and nothing else', () => {
    const k = kit(DEFAULT_RIFLE.id, HELD_SIDEARM.id, ITEM.RPG7, EMPTY_ITEM, ITEM.M79);
    expect(hasLauncherForPickup(k, 179)).toBe(true);
    expect(hasLauncherForPickup(k, ITEM.RPG_ROUND)).toBe(true);
    expect(hasLauncherForPickup(k, 175)).toBe(false);
    expect(hasLauncherForPickup(k, 183)).toBe(false);
  });

  it('the ask refuses a launcher round with no same-item slot and no launcher: the GL FRAG to a rifleman, the M203 FRAG to an M4A1-M203 carrier holding none (as decompiled), the RPG round with no RPG-7 -- not granted, the entry left whole (D4:L514567-514568, D4:L514673)', () => {
    expect(granted(kit(DEFAULT_RIFLE.id, HELD_SIDEARM.id, M67.id, EMPTY_ITEM, EMPTY_ITEM), roundEntry(ITEM.GL_FRAG))).toBe(false);
    expect(granted(kit(ITEM.M4_203, HELD_SIDEARM.id, ITEM.M203, EMPTY_ITEM, EMPTY_ITEM), roundEntry(ITEM.M203_FRAG))).toBe(false);
    expect(granted(kit(DEFAULT_RIFLE.id, HELD_SIDEARM.id, EMPTY_ITEM, EMPTY_ITEM, EMPTY_ITEM), roundEntry(ITEM.RPG_ROUND))).toBe(false);
    // The wrong launcher: the GL FRAG (group 1) to an MGL (group 2), the F2000 FRAG to an M79.
    expect(granted(kit(ITEM.MGL, HELD_SIDEARM.id, EMPTY_ITEM, EMPTY_ITEM, EMPTY_ITEM), roundEntry(ITEM.GL_FRAG))).toBe(false);
    expect(granted(kit(ITEM.M79, HELD_SIDEARM.id, EMPTY_ITEM, EMPTY_ITEM, EMPTY_ITEM), roundEntry(ITEM.F2000_FRAG))).toBe(false);
  });

  it('the ask passes a launcher round with its launcher in the kit and a free slot: the GL FRAG to an M79, the M203 HE to an MGL, the F2000 FRAG to an F2000, the RPG round to an RPG-7 holder (D4:L514569-514670)', () => {
    expect(granted(kit(ITEM.M79, HELD_SIDEARM.id, EMPTY_ITEM, EMPTY_ITEM, EMPTY_ITEM), roundEntry(ITEM.GL_FRAG))).toBe(true);
    expect(granted(kit(ITEM.MGL, HELD_SIDEARM.id, EMPTY_ITEM, EMPTY_ITEM, EMPTY_ITEM), roundEntry(171))).toBe(true);
    expect(granted(kit(ITEM.F2000, HELD_SIDEARM.id, EMPTY_ITEM, EMPTY_ITEM, EMPTY_ITEM), roundEntry(ITEM.F2000_FRAG))).toBe(true);
    expect(granted(kit(DEFAULT_RIFLE.id, HELD_SIDEARM.id, ITEM.RPG7, EMPTY_ITEM, EMPTY_ITEM), roundEntry(ITEM.RPG_ROUND))).toBe(true);
  });

  it('what the gate leaves as it was: the LAW HEAT (0xb9, class 0xb9 and not 0xba) is not asked about (D4:L514432), and a grenade entry passes to a kit with no launcher', () => {
    expect(granted(kit(DEFAULT_RIFLE.id, HELD_SIDEARM.id, EMPTY_ITEM, EMPTY_ITEM, EMPTY_ITEM), roundEntry(ITEM.LAW_HEAT))).toBe(true);
    expect(granted(kit(DEFAULT_RIFLE.id, HELD_SIDEARM.id, M67.id, EMPTY_ITEM, EMPTY_ITEM), { ammo: HE.ammo, item: HE.id, count: 3 })).toBe(true);
  });

  it('the rounds 180 and 184 (class 0xab, in no group of FUN_003e7ca0) are refused whatever the kit holds', () => {
    const all = kit(ITEM.M79, HELD_SIDEARM.id, ITEM.RPG7, ITEM.MGL, EMPTY_ITEM);
    expect(hasLauncherForPickup([...all, ITEM.F2000], 180)).toBe(false);
    expect(hasLauncherForPickup([...all, ITEM.F2000], 184)).toBe(false);
  });
});

/**
 * Codex's review C62, row 1's F1 (fix before landing; reading, pending review): a launcher round's ring is its kit slot's
 * own -- the port's `KitRounds`, never `EquipmentSlots` (viewer `equipment.ts` `equipmentSlotsOf` keeps throwable, placed
 * and C4 slots only). r0004's CanPickup tests an EXISTING same-item slot with its room test on that slot's ring
 * (`FUN_005c1280` D4:L514540-514566 -> `FUN_005c0e40` D4:L514398-514404) and the take pours a NEW slot after giving it the
 * record (`FUN_005bc410`, the pour `FUN_005c0c20`). The tests assert the kit, the ring's rounds and the stash.
 * Latent today: no stash the port builds carries a launcher round (`BUNDLE_SLOTS_PLACEHOLDER`).
 */
describe("C62 F1: a launcher round taken into the round's own ring (CanPickup FUN_005c1280; reading, pending review)", () => {
  /** A ring per round slot, as `KitRounds` keeps them (`Ammo_Capacity` 1 x `NumMags` 6 in this table), held by the test. */
  const ringsOf = (loadout: Loadout) => {
    const rings = new Map<number, MagazineRing>();
    loadout.forEach((id, slot) => { if (slot >= 2 && equipmentKind(id) === 'round') rings.set(slot, new MagazineRing(1, 6)); });
    return {
      rings,
      rounds: {
        at: (slot: number): MagazineRing | null => rings.get(slot) ?? null,
        install: (_loadout: Loadout, slot: number): void => { const r = new MagazineRing(1, 6); r.restore({ slots: [], current: 0 }); rings.set(slot, r); },
      },
    };
  };
  const take = (loadout: Loadout, entries: BundleEntryWire[], setUp?: (rings: Map<number, MagazineRing>) => void) => {
    const r = ringsOf(loadout);
    setUp?.(r.rings);
    const equipmentSlots = equipmentSlotsOf(loadout, TABLE);
    const out = takeEquipment(entries, { loadout, equipmentSlots, roundsAt: (s) => r.rings.get(s)?.total() ?? 0, rounds: r.rounds }, TABLE);
    return { ...out, rings: r.rings, stash: entries.filter((_, k) => !out.granted[k]) };
  };

  it('an M79 holder whose GL FRAG ring has room takes the round into that ring: the kit unchanged, its rounds up by the entry, the stash empty (FUN_005c0e40 D4:L514398-514404)', () => {
    const kitNow = kit(ITEM.M79, HELD_SIDEARM.id, ITEM.GL_FRAG, EMPTY_ITEM, EMPTY_ITEM);
    const r = take(kitNow, [roundEntry(ITEM.GL_FRAG), roundEntry(ITEM.GL_FRAG)], (rings) => rings.get(2)!.restore({ slots: [1, 1], current: 0 }));
    expect([...r.loadout]).toEqual([...kitNow]);
    expect(r.rings.get(2)!.total()).toBe(4);
    expect(r.stash).toEqual([]);
  });

  it('a full same-item ring takes nothing and the round stays in the stash (the room test refuses, no other slot sought)', () => {
    const kitNow = kit(ITEM.M79, HELD_SIDEARM.id, ITEM.GL_FRAG, EMPTY_ITEM, EMPTY_ITEM);
    const r = take(kitNow, [roundEntry(ITEM.GL_FRAG)]);
    expect([...r.loadout]).toEqual([...kitNow]);
    expect(r.rings.get(2)!.total()).toBe(6);
    expect(r.stash).toEqual([roundEntry(ITEM.GL_FRAG)]);
  });

  it('an M79 holder with a free slot takes a NEW GL FRAG: the round installed in the first free slot 2-4 with the entry\'s rounds only, the stash empty', () => {
    const r = take(kit(ITEM.M79, HELD_SIDEARM.id, EMPTY_ITEM, EMPTY_ITEM, EMPTY_ITEM), [{ ...roundEntry(ITEM.GL_FRAG), count: 3 }]);
    expect([...r.loadout]).toEqual([ITEM.M79, HELD_SIDEARM.id, ITEM.GL_FRAG, EMPTY_ITEM, EMPTY_ITEM]);
    expect(r.installed).toEqual([2]);
    expect(r.rings.get(2)!.total()).toBe(3);
    expect(r.stash).toEqual([]);
  });

  it('through the room\'s walk (WorldDrops): an M79 holder over a stash of GL FRAG takes it into a new round slot, the stash gone; a rifleman beside the same stash leaves it whole', () => {
    const events: unknown[] = [];
    const drops = new WorldDrops(
      { broadcast: (ev) => events.push(ev), send: (_id, ev) => events.push(ev), refused: () => undefined, swapRifle: () => undefined },
      { table: () => TABLE, staleTicks: 6 },
    );
    const seat = (id: number, loadout: Loadout, x: number): DropSeat => {
      const equipmentSlots = equipmentSlotsOf(loadout, TABLE);
      return {
        id, alive: true, loadout, records: [DEFAULT_RIFLE, HELD_SIDEARM], mags: [new MagazineRing(30, 3), new MagazineRing(12, 3)],
        rounds: new KitRounds(TABLE, loadout), grenades: equipmentSlots.totals(), equipmentSlots, weapon: 0, mounted: null,
        cone: { frame: () => undefined, setWeapon: () => undefined },
        sim: { seq: 0, walker: { state: { x, y: 0, z: 0, yaw: 0 }, action: null, heldModels: { rifle: null, pistol: null } } },
      } as unknown as DropSeat;
    };
    const lay = (d: DropSpec): void => (drops as unknown as { lay(d: DropSpec): void }).lay(d);
    lay({ kind: 'ammo', entries: [{ ...roundEntry(ITEM.GL_FRAG), count: 3 }], at: [0, 0, 0], yaw: 0, from: 9 });
    const rifleman = seat(1, kit(DEFAULT_RIFLE.id, HELD_SIDEARM.id, EMPTY_ITEM, EMPTY_ITEM, EMPTY_ITEM), 5);
    drops.step(new Map([[1, rifleman]]), true);
    expect([...rifleman.loadout], 'the rifleman takes nothing').toEqual([DEFAULT_RIFLE.id, HELD_SIDEARM.id, EMPTY_ITEM, EMPTY_ITEM, EMPTY_ITEM]);
    expect(drops.wire().flatMap((d) => d.entries ?? []), 'the stash kept whole').toEqual([{ ...roundEntry(ITEM.GL_FRAG), count: 3 }]);
    const grenadier = seat(2, kit(ITEM.M79, HELD_SIDEARM.id, EMPTY_ITEM, EMPTY_ITEM, EMPTY_ITEM), 5);
    drops.step(new Map([[2, grenadier]]), true);
    expect([...grenadier.loadout]).toEqual([ITEM.M79, HELD_SIDEARM.id, ITEM.GL_FRAG, EMPTY_ITEM, EMPTY_ITEM]);
    expect(grenadier.rounds.held()[2]!.rounds, 'the new slot holds the entry\'s 3, not a full ring').toBe(3);
    expect(drops.wire(), 'the stash gone').toEqual([]);
  });
});

/**
 * Codex's review C82 of H1 (fix before landing; reading, pending review). Through the room's walk (`WorldDrops.step`),
 * asserting the kit, each slot's round count and the stash:
 * - item 3: a round the arsenal has no record of gets no ring, so it is not asked (no install, the stash kept); and the
 *   rings are rebuilt by SLOT, so two slots of one round keep their own counts;
 * - item 4: r0004's take refuses a rocket round (category 0xb9) to a kit with no rocket launcher, after the ask passed it
 *   (`FUN_005c1b30` D4:L514859-514878): nothing installed; the granted entry is cleared all the same (the caller's
 *   whole clear, `FUN_003cfc40`, `PICKUP_EQUIPMENT_TAKE_READING`);
 * - item 2's case, PINNED as the original's flow, not changed: two compatible rounds asked against one free slot are both
 *   granted; the first installs, the second finds no slot and is cleared whole as every granted entry is (R142's read of
 *   `FUN_0059dfb0` / `FUN_003cfc40`, with `PICKUP_CLEAR_INDEX_GUARD_PLACEHOLDER`'s caveat) -- for the main controller's
 *   ruling against Codex's reading.
 */
describe('C82: the round take through WorldDrops -- a missing record, rings by slot, the LAW round without a launcher, two rounds for one slot', () => {
  const tableWith = (rounds: number[]): KitTable => ({
    ...TABLE,
    arsenal: arsenalOf(['ZAMMO', [], 'ZWEAPON', [
      row('M67', M67.id, 3, 1), row('HE', HE.id, 3, 1), row('M203', ITEM.M203), row('LAW', ITEM.LAW), row('RPG-7', ITEM.RPG7),
      ...rounds.map((id) => row(`round ${id}`, id, 1, 6)),
    ] as never]),
  }) as unknown as KitTable;
  const worldOf = (table: KitTable) => {
    const drops = new WorldDrops(
      { broadcast: () => undefined, send: () => undefined, refused: () => undefined, swapRifle: () => undefined },
      { table: () => table, staleTicks: 6 },
    );
    const lay = (entries: BundleEntryWire[]): void => (drops as unknown as { lay(d: DropSpec): void }).lay({ kind: 'ammo', entries, at: [0, 0, 0], yaw: 0, from: 9 });
    const seat = (loadout: Loadout): DropSeat => {
      const equipmentSlots = equipmentSlotsOf(loadout, table);
      return {
        id: 2, alive: true, loadout, records: [DEFAULT_RIFLE, HELD_SIDEARM], mags: [new MagazineRing(30, 3), new MagazineRing(12, 3)],
        rounds: new KitRounds(table, loadout), grenades: equipmentSlots.totals(), equipmentSlots, weapon: 0, mounted: null,
        cone: { frame: () => undefined, setWeapon: () => undefined },
        sim: { seq: 0, walker: { state: { x: 5, y: 0, z: 0, yaw: 0 }, action: null, heldModels: { rifle: null, pistol: null } } },
      } as unknown as DropSeat;
    };
    const walk = (s: DropSeat): void => drops.step(new Map([[2, s]]), true);
    const stash = (): BundleEntryWire[] => drops.wire().flatMap((d) => d.entries ?? []);
    return { lay, seat, walk, stash };
  };
  const counts = (s: DropSeat): number[] => s.rounds.held().map((h) => h.rounds);

  it('item 3: a compatible round the arsenal has no record of is not asked -- the kit unchanged, the stash kept whole', () => {
    const w = worldOf(tableWith(ROUNDS.filter((id) => id !== ITEM.GL_FRAG)));
    w.lay([{ ...roundEntry(ITEM.GL_FRAG), count: 3 }]);
    const s = w.seat(kit(ITEM.M79, HELD_SIDEARM.id, EMPTY_ITEM, EMPTY_ITEM, EMPTY_ITEM));
    w.walk(s);
    expect([...s.loadout]).toEqual([ITEM.M79, HELD_SIDEARM.id, EMPTY_ITEM, EMPTY_ITEM, EMPTY_ITEM]);
    expect(w.stash()).toEqual([{ ...roundEntry(ITEM.GL_FRAG), count: 3 }]);
  });

  it('item 3: two slots of one round keep their own counts across another round\'s install (the rings kept by slot, not by item)', () => {
    const w = worldOf(TABLE);
    w.lay([{ ...roundEntry(176), count: 3 }]);
    const s = w.seat(kit(ITEM.M79, HELD_SIDEARM.id, ITEM.GL_FRAG, ITEM.GL_FRAG, EMPTY_ITEM));
    s.rounds.slotRing(2)!.restore({ slots: [1, 1], current: 0 });          // 2 rounds
    s.rounds.slotRing(3)!.restore({ slots: [1, 1, 1, 1, 1], current: 0 }); // 5 rounds
    w.walk(s);
    expect([...s.loadout]).toEqual([ITEM.M79, HELD_SIDEARM.id, ITEM.GL_FRAG, ITEM.GL_FRAG, 176]);
    expect(counts(s).slice(2)).toEqual([2, 5, 3]);
    expect(w.stash()).toEqual([]);
  });

  it('item 4: a LAW round walked over by a rifleman with no rocket launcher is not taken (FUN_005c1b30 D4:L514859-514878): the kit unchanged, no round ring; the granted entry cleared whole', () => {
    const w = worldOf(TABLE);
    w.lay([{ ...roundEntry(ITEM.LAW_HEAT), count: 1 }]);
    const s = w.seat(kit(DEFAULT_RIFLE.id, HELD_SIDEARM.id, EMPTY_ITEM, EMPTY_ITEM, EMPTY_ITEM));
    w.walk(s);
    expect([...s.loadout], 'no LAW round installed').toEqual([DEFAULT_RIFLE.id, HELD_SIDEARM.id, EMPTY_ITEM, EMPTY_ITEM, EMPTY_ITEM]);
    expect(counts(s).slice(2)).toEqual([0, 0, 0]);
    expect(w.stash()).toEqual([]);
  });

  it('item 4: the same LAW round walked over by a LAW holder is taken into a new slot', () => {
    const w = worldOf(TABLE);
    w.lay([{ ...roundEntry(ITEM.LAW_HEAT), count: 1 }]);
    const s = w.seat(kit(DEFAULT_RIFLE.id, HELD_SIDEARM.id, ITEM.LAW, EMPTY_ITEM, EMPTY_ITEM));
    w.walk(s);
    expect([...s.loadout]).toEqual([DEFAULT_RIFLE.id, HELD_SIDEARM.id, ITEM.LAW, ITEM.LAW_HEAT, EMPTY_ITEM]);
    expect(counts(s)[3]).toBe(1);
    expect(w.stash()).toEqual([]);
  });

  it("item 2's case PINNED (the original's flow as R142 reads it, for the controller's ruling): two compatible rounds and one free slot -- the first installed, the second granted, unplaced and cleared whole", () => {
    const w = worldOf(TABLE);
    w.lay([{ ...roundEntry(ITEM.GL_FRAG), count: 2 }, { ...roundEntry(176), count: 2 }]);
    const s = w.seat(kit(ITEM.M79, HELD_SIDEARM.id, EMPTY_ITEM, ITEM.THERMAL, ITEM.DOUBLE_AMMO));
    w.walk(s);
    expect([...s.loadout]).toEqual([ITEM.M79, HELD_SIDEARM.id, ITEM.GL_FRAG, ITEM.THERMAL, ITEM.DOUBLE_AMMO]);
    expect(counts(s)[2]).toBe(2);
    expect(w.stash(), 'both granted entries cleared (FUN_003cfc40), the second with nothing taken').toEqual([]);
  });
});
