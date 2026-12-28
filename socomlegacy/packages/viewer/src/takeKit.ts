import { EMPTY_ITEM, itemClass, type WeaponRecord } from '@s2u/scene';
import { fastestFireMode, pickupFireMode } from './accuracy';
import { rocketRoundOf } from './equipment';
import { PICKUP_LAUNCHER_ROUNDS_READING } from './net/pickupRules';
import type { HeldRound } from './firearms';
import { RING_SLOTS } from './magazines';
import type { Firearm } from './kit';
import type { FirearmSlot } from './loadout';
import type { PickupClipName } from './mover';
import type { EquipmentSlotState } from './equipmentSlots';
import type { KitEquipmentWire } from './net/protocol';

/**
 * PF-34 (ruling PF.R54; web research 234 s4, s6): the room's `kit` after a pickup, on the page -- one function the one
 * firearm calls (`./matchFirearm` `MatchFirearm.takeKit`, over its own kit state lent as deps; ONE-WIRE, research 222),
 * which a page that mounts the world drops hands the room as its `kitChanged` (`./matchNet` `PART_DEPS`).
 *
 * - The live kit taken (`PlayerLoadout.take`: the saved pick, the type and the next spawn untouched; `FUN_005bc410`
 *   D:L473823-473868 "changes current inventory state").
 * - Each firearm's ring from the room's ten slots, never filled: the hand's replaced slot takes its weapon up with the
 *   exact (empty) ring (`Fire.takeWeapon`, `WEAPON_DROP_AMMO_READING`); every other ring is set through `Fire.setRing`
 *   -- after a walk-over only the slots the transfer `filled`, each taking the amount it poured (`added`) on top of the
 *   page's own count, so shots in flight are kept (the magazine in the hand's weapon among them for a one-magazine weapon).
 * - A slot a claim replaced: its fire mode the weapon's fastest when the record changed (`fastestFireMode` over the
 *   original's `pickupFireMode`, research 323 F1; OT.R100 as extended 2026-11-22), the hand's mode re-read, the held
 *   model re-hung and the HUD shown (`renew`). The hand is kept (`PICKUP_HAND_READING`, was the placeholder).
 * - NU-5 L1 (web research 323 R323.5, §1.6); R4P-103: a rocket launcher claimed fills an equipment slot and its round
 *   is appended after the kit's last record (`FUN_005a4b70` D4:L499303-499309; the reading agent/spc-atlas dcd314b4bd;
 *   Q103B a1e119affd: index 5), so the round is sought in every record from 2; the room's `kit` names no firearm slot for it and writes no firearm ring, so the
 *   page reads the equipment slot off the kit's own change -- `launcherTaken` with the launcher's slot, its round's and
 *   the round's count (`PICKUP_LAUNCHER_ROUNDS_READING`: the accept carries none, every console installs one) -- and
 *   renews the HUD (`FUN_005bc410`'s weapon panel bit, D:L473845; D:L458295-458296).
 * - NU-5 X1 and research 324 P2: the taker's own `Swap rifle` asked of the walk (`swapClip`) -- after an exchange, or a
 *   launcher claim -- at this message (`./walk` `PICKUP_SWAP_OWN_LAG_READING`).
 */

export interface TakeKitDeps {
  loadouts: { take(kit: readonly number[]): void; records(): readonly [WeaponRecord, WeaponRecord]; loadout(): readonly number[] };
  fire: {
    takeWeapon(record: WeaponRecord, rounds: readonly number[]): void;
    setRing(record: WeaponRecord, slots: readonly number[], replaced?: string, only?: readonly number[], added?: readonly number[]): void;
    /** HS-205: a resume's two rings, whole (`Fire.layRings`). */
    layRings(
      records: readonly [WeaponRecord, WeaponRecord], rounds: readonly [readonly number[], readonly number[]],
      loaded: readonly [number, number], hand: FirearmSlot,
    ): void;
  };
  accuracy: { setWeapon(record: WeaponRecord): void };
  /** The firearm in the hand (`kitItem`). */
  hand(): Firearm;
  /**
   * Whether the firearm `hand` names is the selected slot (`+0x824`): not while an item or a launcher is up, when the
   * selection is an equipment slot (`./matchFirearm`'s `inHand`). Absent: it is.
   */
  inHand?(): boolean;
  /** The kit's records after the take (`kitRecs = r`). */
  records(r: readonly [WeaponRecord, WeaponRecord]): void;
  /** Each firearm's fire mode (`fireModes`), renewed for a replaced slot. */
  modes: Record<Firearm, number>;
  /** The kit's launcher-round slots (`kitRounds.held()`): the primary's default mode reads them. */
  heldRounds(): readonly HeldRound[];
  /** A slot replaced: the hand's mode re-read (`fireMode = fireModes[kitItem]`), the model re-hung, the HUD shown. */
  renew(): void;
  /**
   * NU-5 L1: a rocket launcher claimed into equipment slot `slot`, its round in `round` (null when the kit shows none
   * new) with `rounds` rounds -- the page's round slots and equipment take them up (the page's wiring).
   */
  launcherTaken?(slot: number, round: number | null, rounds: number): void;
  /**
   * NU-5 X1 and research 324 P2 (`./walk` `PICKUP_SWAP_OWN_LAG_READING`): the pick-up's `Swap rifle` on the page's own
   * body (`WalkMode.pickupSwap`) -- the exchange's, or the launcher claim's.
   */
  swapClip?(name: PickupClipName): void;
}

const FIREARM: Readonly<Record<FirearmSlot, Firearm>> = { 0: 'rifle', 1: 'pistol' };

export function takeKit(
  d: TakeKitDeps, loadout: readonly number[], slot: FirearmSlot | null,
  rounds: readonly [readonly number[], readonly number[]], filled?: readonly [readonly number[], readonly number[]],
  added?: readonly [readonly number[], readonly number[]], resumed?: Pick<ResumedKit, 'magazine' | 'weapon'>,
): void {
  const before = d.loadouts.records();
  const was = [...d.loadouts.loadout()];
  d.loadouts.take(loadout);
  const recs = d.loadouts.records();
  d.records(recs);
  const loaded = loadedMagazines(rounds, resumed?.magazine);
  if (loaded) {                                                 // HS-205: a resume's rings, each with its magazine in the weapon
    const hand: FirearmSlot = resumed?.weapon ?? (d.hand() === 'pistol' ? 1 : 0);
    d.fire.layRings(recs, rounds, loaded, hand);
    d.accuracy.setWeapon(recs[hand]);
  } else for (const s of [0, 1] as const) {
    if (s === slot && FIREARM[s] === d.hand()) { d.fire.takeWeapon(recs[s], rounds[s]); d.accuracy.setWeapon(recs[s]); }
    else if (added?.[s]) d.fire.setRing(recs[s], rounds[s], s === slot ? before[s].name : undefined, filled?.[s], added[s]);
    else d.fire.setRing(recs[s], rounds[s], s === slot ? before[s].name : undefined, filled?.[s]);
  }
  const now = d.loadouts.loadout();
  const launcher = [2, 3, 4].find((s) => now[s] !== was[s] && itemClass(now[s]!) === 'rocketLauncher');
  if (launcher !== undefined) {
    const id = rocketRoundOf(now[launcher]!);
    let round: number | null = null;
    for (let s = 2; s < now.length && round === null; s++) if (s !== launcher && now[s] === id && was[s] !== id) round = s;
    d.launcherTaken?.(launcher, round, PICKUP_LAUNCHER_ROUNDS_READING);
    d.renew();
    d.swapClip?.('swapRifleClaim');                       // D:L458199-458206: every console's, the taker's own too
  }
  if (slot === null) return;
  // NU-5 X1: the slot held a weapon -- the exchange laid it, and the taker's own console plays `Swap rifle`
  // (`FUN_00588bc0` D:L458209-458211); a claim into an empty slot plays none.
  if (was[slot] !== EMPTY_ITEM) d.swapClip?.('swapRifleExchange');
  // Research 323 F1: the slot setter zeroes the taken weapon's mode; the hand's slot is stepped up to its highest mode,
  // another at the swap to it once (`pickupFireMode`). The hand is the selected firearm (`kitItem`), and none while an
  // item or a launcher is up (the selection an equipment slot: both firearm slots step at the swap). OT.R100 as extended
  // 2026-11-22 (`PICKUP_FASTEST_FIRE_MODE_ADAPTATION`, `fastestFireMode`) puts every weapon on its fastest mode: an M16A2
  // taken with the pistol out comes up on burst, where the original's swap step left it on single.
  const selected = FIREARM[slot] === d.hand() && (d.inHand?.() ?? true);
  if (recs[slot].id !== before[slot].id) {
    d.modes[FIREARM[slot]] = fastestFireMode(recs[slot], pickupFireMode(recs[slot], slot === 0 ? d.heldRounds() : [], selected));
  }
  d.renew();
}

/**
 * HS-205 (OT.R59, a labelled adaptation): a resume's `magazine` as the page may lay it -- two whole places in a ring of
 * `RING_SLOTS`, beside two rings of that many slots -- else null, and the rings are set as without it.
 */
function loadedMagazines(rounds: readonly [readonly number[], readonly number[]], magazine: unknown): readonly [number, number] | null {
  const place = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < RING_SLOTS;
  if (!Array.isArray(magazine) || magazine.length !== 2) return null;
  const [rifle, sidearm] = magazine as unknown[];
  if (!place(rifle) || !place(sidearm)) return null;
  const ring = (r: unknown): boolean => Array.isArray(r) && r.length === RING_SLOTS && r.every((n) => Number.isInteger(n) && (n as number) >= 0);
  return ring(rounds[0]) && ring(rounds[1]) ? [rifle, sidearm] : null;
}

/** OT.R59 (RECONNECT-GHOST): a resume's pouch by name and launcher held, as the room holds them (no refill); LATER 1129: its kept Detonator. */
export interface ResumedKit {
  pouch: Readonly<Record<string, number>>; equipmentSlots?: readonly EquipmentSlotState[]; held: number | null; weapon?: 0 | 1; detonator?: true;
  /** HS-205: the place in each firearm's ring of the magazine in it, as the wire told it (`loadedMagazines` checks it). */
  magazine?: readonly [number, number];
}

/**
 * LATER 1129 (R142 head B): a `kit`'s equipment take -- the slots it wrote and the kept Detonator -- handed with the kit
 * to the throwables (`FirearmHands.equipmentTaken`, `GrenadeThrower.takeRoomEquipment`); `taken` tells it from a resume.
 */
export interface TakenEquipment { taken: true; equipment: readonly KitEquipmentWire[]; detonator?: true }

/** The kit message's extras beside the rings: a resume's, or a take's equipment. */
export type KitExtras = ResumedKit | TakenEquipment;

/** LATER 1129: whether the extras are a take's equipment (else a resume's). */
export const isTakenEquipment = (x: KitExtras | undefined): x is TakenEquipment => x !== undefined && 'taken' in x;
