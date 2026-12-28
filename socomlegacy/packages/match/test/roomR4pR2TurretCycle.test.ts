import { beforeAll, describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { FsAssetSource } from '@s2u/archive/node';
import type { Loadout } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import {
  Button, encodeCommands, EYE_HEIGHT, loadKitSource, PROTOCOL_VERSION, simClipsFromBytes, simKitsFromBytes, simMapFromBytes, TICK_HZ,
  type Command, type KitSource, type SimClips,
} from '../../viewer/src/sim';
import { dismountSlot, mountClipOf, mountHandOf, releaseHandOf } from '../../viewer/src/net/emplacement';
import { Room, type Conn } from '../src/room';
import { forkSimMap } from '../src/server';

/**
 * R4P-R2 (the ready queue's "The turret cycle"; AS-02, AS-06, AS-21; simulation track; reading, pending review), the room's
 * half, on Crossroads' `mp72_turret01` (the fixture; `roomMountLauncher.test.ts`' set-up):
 *
 * - the mount's clip by the hand class `+0xf79` (L81; r0004 0x5acbb0, D4:L452444, D4:L503258-503260; the second read of
 *   2026-11-24): the pistol in the hand, an item over it or not, mounts with the pistol's `Stand -> Turret`, the rifle
 *   with the rifle's, an item with no firearm under it with the rifle's -- the seat's steer reads that clip's shape;
 * - a launcher in the hand refuses the mount (QL55-PC2, PROVEN on r0004; LATER 205's `mount: launcher`);
 * - the dismount draws the primary (L67; r0004 0x54a900 D4:L452157-452169): the item kept at the mount goes, the hand
 *   back to the firearm from the release on, and the reversed clip is the chosen slot's;
 * - the turret set (L106; r0004 0x583400 D4:L538271-538273, D4:L481315): the room's mover is told it from the take
 *   through the reversed clip's end, which refuses the walk-off's `Jump fall` there (`Walker.turretSetOn`);
 * - the dance (L97; r0004 0x582fd0 D4:L481170-481175): refused on the turret set and prone.
 */
const FIXTURES = process.env.S2U_TEST_FIXTURES ? resolve(process.env.S2U_TEST_FIXTURES) : resolve(import.meta.dirname, '../../../test-fixtures');
const MP72 = fixture('RUN/MP72.ZDB'), READERC = fixture('RUN/READERC.ZAR'), ZWEAPON = fixture('RUN/ZWEAPON.ZAR'), PACK = fixture('RUN/MOTION_P.ZAR');
const READY = MP72 !== null && READERC !== null && ZWEAPON !== null && PACK !== null;

type V3 = [number, number, number];
/** Turret 1's floor behind it (another test' BEHIND): within its reach, facing its way. */
const BEHIND: V3 = [600.394, 50, 1608];
const LAW_KIT = [62, 15, 145, 185, 255] as unknown as Loadout;
/**
 * Review 1 F1: a kit with no primary -- `FULL_SLOT` (254) in slot 0, so `firearmSlotPresent` is false AND the spawn's
 * hand is the secondary (`initialFirearmSlot`: only a `FULL_SLOT` or unknown primary gives the pistol; `EMPTY_ITEM` 255,
 * EQUIP_NONE, has an arsenal record and kept the hand on slot 0 -- box b's "expected +0 to be 1") -- the pistol and a
 * claymore kit's items.
 */
const SECONDARY_ONLY_KIT = [254, 15, 121, 126, 153] as unknown as Loadout;
/** The second read's "item alone": a kit with neither firearm (`FULL_SLOT` in both slots), the claymore kit's items. */
const NO_FIREARM_KIT = [254, 254, 121, 126, 153] as unknown as Loadout;
/**
 * Hand review 1 F4: `FULL_SLOT` in the primary and `EMPTY_ITEM` (255, EQUIP_NONE: an arsenal record) in the secondary --
 * `initialFirearmSlot` puts the hand on slot 1, while `firearmSlotPresent(255)` is false: the split the review names.
 */
const EQUIP_NONE_SECONDARY_KIT = [254, 255, 121, 126, 153] as unknown as Loadout;
/** An item id the page's ROOM-HAND word names (any 1-255 is taken: `ROOM_HAND_ADAPTATION`); 121 a claymore kit's. */
const ITEM = 121;

/** Keeps the text frames (review 1 F1 reads the turret events); the binary ones are not read. */
class Client implements Conn { readonly texts: string[] = []; send(f: Uint8Array | string): void { if (typeof f === 'string') this.texts.push(f); } close(): void {} }

/** The room's private parts these cases read. */
type Inner = {
  seat: { shape: { clip: string } } | null;
  release: { shape: { clip: string } } | null;
  mounted: number | null;
  seatOff: number | null;
};

describe.skipIf(!READY)(`R4P-R2: the turret cycle in the room${READY ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  let kits: KitSource;
  let clips: SimClips;
  beforeAll(async () => { kits = (await loadKitSource(new FsAssetSource(FIXTURES)))!; clips = simClipsFromBytes(PACK!, READERC)!; }, 120_000);

  const setUp = (law = false, kit: Loadout | null = law ? LAW_KIT : null) => {
    const map = forkSimMap(simMapFromBytes(MP72!, 'RUN/MP72.ZDB', kits));
    // The dance's offer needs a variant in the map (`victoryStatus`'s first term); its clip is never played here.
    (map as unknown as { victory: unknown }).victory = { variants: [{ weight: 1 }] };
    let now = 0, seed = 7;
    const simKits = simKitsFromBytes(kits, MP72!);
    const withLaw = kit === null ? simKits : {
      ...simKits,
      map: { ...simKits.map!, kits: {
        seal: simKits.map!.kits.seal.map((k) => ({ ...k, loadout: kit })),
        terrorist: simKits.map!.kits.terrorist.map((k) => ({ ...k, loadout: kit })),
      } },
    };
    const room = new Room(map, clips, {
      now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0, roundSeconds: 600,
    }, null, withLaw);
    const clients = new Map([1, 2].map((id) => [id, new Client()] as const));
    for (const id of [1, 2]) room.hello(id, clients.get(id)!, { type: 'hello', version: PROTOCOL_VERSION, name: '', map: 'MP72' }, `10.0.0.${id}`, {});
    room.step();
    room.player(2)!.sim.walker.place(1700, 60, 1300);
    let input: Partial<Command> = {};
    const step = (n = 1, once?: Partial<Command>): void => {
      for (let i = 0; i < n; i++) {
        for (const id of [1, 2]) {
          const p = room.player(id)!;
          const extra = id === 1 ? { ...input, ...(i === 0 ? once : {}) } : {};
          // Box b (13e86297df): seat 1 looks along yaw 0, turret 1's way from BEHIND, as `roomMountLauncher.test.ts`' rig --
          // the spawn's own yaw failed `canMount`'s facing test ('mount: reach'), so no mount was ever taken here.
          const c: Command = { seq: p.sim.seq + 1, forward: 0, right: 0, yaw: id === 1 ? 0 : p.sim.walker.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0, ...extra };
          room.binary(id, encodeCommands({ viewTick: room.tick, commands: [c] }));
        }
        now += 1000 / TICK_HZ; room.step();
      }
    };
    const p = room.player(1)!;
    p.sim.walker.place(BEHIND[0], BEHIND[1], BEHIND[2]);
    p.sim.allowSnap();
    step(10);
    const inner = (): Inner => p as unknown as Inner;
    /** The pistol in the hand: a swap asked, the commands naming it after (another test' SWAP). */
    /**
     * Box c (3b2c7b7f18): the swap's clip outlived the old fixed 30-step wait, and the mount's grant refused the ask at
     * the prompts' common gate ('mount: gate: swap' -- the room's existing rule, LATER 220: `actionGateShut` reads the
     * walker's top recorded with the ask's command, `FUN_005a7de0` -> `FUN_005a7980` D:L462638; a player mid-swap is
     * refused the same). So the swap is waited out: until the command last run records no swap clip and an open gate
     * (`AimFrame.swapping`, `gate`), as another test reads it -- asserted, so a swap that never
     * ends names itself.
     */
    const swapOver = (): boolean => { const f = p.cone.frame(p.sim.seq); return f !== null && f !== undefined && !f.swapping && (f.gate ?? null) === null; };
    const pistol = (): void => {
      input = { weapon: 1 };
      step(1, { buttons: Button.Swap, weapon: 1 });
      for (let i = 0; i < 180 && p.sim.weapon !== 1; i++) step(1);
      for (let i = 0; i < 600 && !swapOver(); i++) step(1);
      expect(swapOver(), `the swap's clip ended (frame: ${JSON.stringify({ swapping: p.cone.frame(p.sim.seq)?.swapping, gate: p.cone.frame(p.sim.seq)?.gate })})`).toBe(true);
      step(2);
    };
    /** The page's ROOM-HAND word: `item` in the hand from the command after its last (`hand`). */
    const hand = (item: number | null): void => { room.text(1, { type: 'hand', seq: p.sim.seq, item }); step(3); };
    const handAt = (seq: number): number | null => (room as unknown as { handAt(q: unknown, s: number): number | null }).handAt(p, seq);
    /** The page's `throw` naming `kind` at its last command (`netPage.ts`). */
    const equip = (kind: string): void => {
      const w = p.sim.walker.state;
      room.text(1, { type: 'throw', seq: p.sim.seq, kind, from: [w.x, w.y + EYE_HEIGHT, w.z], velocity: [0, 0, 0] });
    };
    /** The mount's refusals the room counted over the ask's steps (box b: so a refusal names itself in the failure). */
    let why: Record<string, number> = {};
    const mount = (): void => {
      room.takeDrops();
      room.text(1, { type: 'mount', seq: p.sim.seq, turret: 1 });
      step(3);
      why = Object.fromEntries(Object.entries(room.takeDrops() ?? {}).filter(([k]) => k.startsWith('mount')));
    };
    /** A dismount asked once the release is offered (`seatOff`), and the command it is taken on run. */
    const dismount = (): void => {
      while (inner().seatOff !== null && p.sim.seq < inner().seatOff!) step(1);
      room.text(1, { type: 'dismount', seq: p.sim.seq, turret: 1 });
      step(1);
    };
    const victory = (): string => (room as unknown as { victoryStatus(q: unknown): string }).victoryStatus(p);
    /** The turret events every seat's client heard, in order (review 1 F1: the release's `releaseHand`). */
    const turretEvents = (id: number): Record<string, unknown>[] => clients.get(id)!.texts.map((t) => JSON.parse(t) as Record<string, unknown>).filter((e) => e.type === 'turret');
    return { room, p, step, inner, pistol, hand, handAt, equip, mount, dismount, victory, turretEvents, mountWhy: () => JSON.stringify(why), mountDrops: () => why, occupant: () => room.turretState(1)!.occupant };
  };

  it('mount with a grenade over the pistol: the seat steers by the pistol clip (the hand class stays 2: 0x5ac050 writes only 1 and 2)', () => {
    const r = setUp();
    r.pistol();
    expect(r.p.sim.weapon, 'the pistol was reached').toBe(1);
    r.hand(ITEM);
    expect(r.handAt(r.p.sim.seq + 1), 'the item was reached').toBe(ITEM);
    r.mount();
    expect(r.occupant(), `the mount was taken (refusals: ${r.mountWhy()})`).toBe(1);
    expect(r.inner().seat?.shape.clip).toBe('seal_p_stand2turret');
    expect(r.inner().seat?.shape.clip, 'the clip mountHandOf gives').toBe(mountClipOf(mountHandOf(1)));
  });

  it('mount with a grenade over the rifle: the rifle clip', () => {
    const r = setUp();
    r.hand(ITEM);
    r.mount();
    expect(r.occupant(), `the mount was taken (refusals: ${r.mountWhy()})`).toBe(1);
    expect(r.inner().seat?.shape.clip).toBe('seal_stand2turret');
  });

  it('mount with the bare pistol: the pistol clip (item 2)', () => {
    const r = setUp();
    r.pistol();
    expect(r.p.sim.weapon, 'the pistol was reached').toBe(1);
    r.mount();
    expect(r.occupant(), `the mount was taken (refusals: ${r.mountWhy()})`).toBe(1);
    expect(r.inner().seat?.shape.clip).toBe('seal_p_stand2turret');
    expect(r.inner().seat?.shape.clip, 'the clip mountHandOf gives').toBe(mountClipOf(mountHandOf(1)));
  });

  it('mount with a launcher in the hand: refused launcher, the turret free (QL55-PC2, proven on r0004)', () => {
    const r = setUp(true);
    r.equip('LAW'); r.step(30);
    r.mount();
    expect(r.occupant()).toBeNull();
    expect(r.mountDrops()).toEqual({ 'mount: launcher': 1 });
  });

  it('dismount after mounting with a grenade over the pistol: mounted by the pistol clip, the item put away, the primary reversed clip (the rifle), the primary drawn into the hand (DISMOUNT_FIREARM_UNDER_ITEM_READING)', () => {
    const r = setUp();
    r.pistol();
    r.hand(ITEM);
    r.mount();
    expect(r.occupant(), `the mount was taken (refusals: ${r.mountWhy()})`).toBe(1);
    expect(r.inner().seat?.shape.clip, 'mounted by the pistol clip').toBe('seal_p_stand2turret');
    r.dismount();
    expect(r.inner().mounted, 'the release was taken').toBeNull();
    expect(r.handAt(r.p.sim.seq + 1)).toBeNull();
    expect(r.inner().release?.shape.clip).toBe('seal_stand2turret');
    // LATER 1678 (DISMOUNT_FIREARM_UNDER_ITEM_READING 'primary'; triage B3-25, reading, pending review): r0004's release
    // (0x54a900, D4:L452157-452169) draws the primary over the pistol under the item and writes `+0xf79` from it, with no
    // swap clip -- the room's mover and its hand take the rifle (was 'kept': the pistol stayed, review 1 F2's pin).
    expect(r.p.sim.weapon, 'the primary in the mover at the release').toBe(0);
    expect(r.p.sim.walker.hand, 'the hand byte the primary').toBe(0);
    r.step(1);
    expect(r.p.sim.weapon).toBe(0);
    expect((r.p as unknown as { weapon: 0 | 1 }).weapon, 'the room took the primary on its next command').toBe(0);
  });

  /*
   * The Fable review's H1 (LATER 1678; DISMOUNT_FIREARM_UNDER_ITEM_READING 'primary', reading, pending review): a knock on
   * the occupant releases it in the knock's order (`layKnock` -> `releaseTurret`, `FUN_0057e770` D:L440981-441027 calling
   * `FUN_00545ee0(actor, 1)`; r0004's 0x54a900 chooses the slot for every release, D4:L452157-452169) -- so an item over the
   * pistol comes up on the primary in the room's mover, as at the press.
   */
  it('a knock on an occupant mounted with a grenade over the pistol: the release lays the primary in the mover, the item put away', () => {
    const r = setUp();
    r.pistol();
    r.hand(ITEM);
    r.mount();
    expect(r.occupant(), `the mount was taken (refusals: ${r.mountWhy()})`).toBe(1);
    while (r.inner().seatOff !== null && r.p.sim.seq < r.inner().seatOff!) r.step(1);   // the hold reached
    expect(r.p.sim.weapon, 'the pistol under the item on the turret').toBe(1);
    const knock = { velocity: [0, 30, 60] as [number, number, number], fall: 'fallBackwards' };
    const laid = (r.room as unknown as { layKnock(q: unknown, k: unknown): unknown }).layKnock(r.p, knock);
    expect(laid, 'the knock laid').not.toBeNull();
    expect(r.occupant(), 'the knock freed the turret').toBeNull();
    expect(r.inner().mounted).toBeNull();
    expect(r.handAt(r.p.sim.seq + 1), 'the item put away from the command after').toBeNull();
    expect(r.p.sim.weapon, 'the primary in the mover at the release').toBe(0);
    expect(r.p.sim.walker.hand, 'the hand byte the primary').toBe(0);
  });

  it('dismount after mounting with the bare pistol: the secondary kept is the secondary drawn, the pistol reversed clip', () => {
    const r = setUp();
    r.pistol();
    r.mount();
    r.dismount();
    expect(r.inner().mounted, 'the release was taken').toBeNull();
    expect(r.inner().release?.shape.clip).toBe('seal_p_stand2turret');
  });

  it('the turret set on the room mover: off on foot, on from the take through the reversed clip, off at its end', () => {
    const r = setUp();
    const on = (): boolean | undefined => r.p.sim.walker.turretSetOn?.();
    expect(on()).toBe(false);
    r.mount();
    expect(r.occupant(), `the mount was taken (refusals: ${r.mountWhy()})`).toBe(1);
    expect(on()).toBe(true);
    r.dismount();
    expect(r.inner().release, 'the reversed clip was reached').not.toBeNull();
    expect(on()).toBe(true);
    for (let i = 0; i < 60 && r.inner().release !== null; i++) r.step(1);
    expect(r.inner().release, 'the reversed clip ended').toBeNull();
    expect(on()).toBe(false);
  });

  it('no victory dance on the turret set: the reversed clip refuses it (D4:L481170-481175), the control on foot is offered past the state terms', () => {
    const r = setUp();
    expect(r.victory(), 'the control: the state terms pass, no corpse near').toBe('unavailable');
    r.mount();
    r.dismount();
    expect(r.inner().release, 'the reversed clip was reached').not.toBeNull();
    expect(r.inner().mounted).toBeNull();
    expect(r.victory()).toBe('unsupported-state');
  });

  it('no victory dance prone (r0004: the stance word 2)', () => {
    const r = setUp();
    expect(r.victory(), 'the control').toBe('unavailable');
    (r.p.sim.walker as unknown as { posture_: string }).posture_ = 'prone';
    expect(r.p.sim.walker.posture, 'prone was reached').toBe('prone');
    expect(r.victory()).toBe('unsupported-state');
  });

  /*
   * Review 1 F1, as the second read corrected it (2026-11-24): a kit with no primary. An item over the pistol mounts with
   * the PISTOL clip (the hand class stays 2: `mountHandOf`), and r0004's release chooses the secondary (no primary:
   * `dismountSlot`), so the reversed clip is the pistol's too -- the room's travel runs it, and the release's broadcast
   * tells every page that hand (`releaseHand`), which their drawn release and the occupant's own predicted travel take
   * (`releaseHandOf` over the same inputs).
   */
  it('a secondary-only kit, an item over the pistol: mount and release by the pistol clip, and every page told the same hand', () => {
    const r = setUp(false, SECONDARY_ONLY_KIT);
    expect(r.p.sim.weapon, 'the pistol in the hand (no primary)').toBe(1);
    r.hand(ITEM);
    r.mount();
    expect(r.occupant(), `the mount was taken (refusals: ${r.mountWhy()})`).toBe(1);
    expect(r.inner().seat?.shape.clip).toBe('seal_p_stand2turret');
    r.dismount();
    expect(r.inner().mounted, 'the release was taken').toBeNull();
    expect(dismountSlot('item', false, true)).toBe('secondary');
    const want = releaseHandOf('item', false, true);
    expect(want).toBe(1);
    expect(r.inner().release?.shape.clip).toBe('seal_p_stand2turret');
    for (const id of [1, 2]) {
      const released = r.turretEvents(id).filter((e) => e.occupant === null).at(-1);
      expect(released, `seat ${id} heard the release`).toBeDefined();
      expect(released!.releaseHand, `seat ${id}`).toBe(want);
    }
  });

  /*
   * Review 2 F1 (the room's half; a pin -- the room already reads what the take kept): mounted with the bare pistol, a
   * grenade selected on the turret (the page's ROOM-HAND word while mounted), then the dismount: the release is the
   * pistol's, as the take kept the secondary (`mountKept`), and every page is told so.
   */
  it('mounted with the bare pistol, a grenade selected on the turret, dismount: the pistol reversed clip, every page told 1', () => {
    const r = setUp();
    r.pistol();
    expect(r.p.sim.weapon, 'the pistol was reached').toBe(1);
    r.mount();
    expect(r.occupant(), `the mount was taken (refusals: ${r.mountWhy()})`).toBe(1);
    r.hand(ITEM);
    expect(r.handAt(r.p.sim.seq + 1), 'the item on the turret was reached').toBe(ITEM);
    r.dismount();
    expect(r.inner().mounted, 'the release was taken').toBeNull();
    expect(r.inner().release?.shape.clip).toBe('seal_p_stand2turret');
    for (const id of [1, 2]) expect(r.turretEvents(id).filter((e) => e.occupant === null).at(-1)?.releaseHand, `seat ${id}`).toBe(1);
  });

  /*
   * A PIN of ITEM_ALONE_MOUNT_CLIP_READING (hand review 1 F4), not a red: a kit with neither firearm (`FULL_SLOT` in both
   * slots; the hand on slot 0, `initialFirearmSlot`) and an item up mounts with the rifle clip -- the port's choice; what
   * the kit's set-up writes to `+0xf79` with an item as its set-up item is unread (the third read, section 6; set-up
   * writes the pistol's 2 for any non-rifle item at once, D4:L521116). The release half is read: with neither firearm the
   * release falls back to the kept item (0x54a900 D4:L452168-452169; `dismountSlot` 'saved'), class 3, the rifle's
   * reversed clip (0x5aca70), the item kept in the hand (no ROOM-HAND clear).
   */
  it('pins ITEM_ALONE_MOUNT_CLIP_READING: an item alone (neither firearm) mounts by the rifle clip; the release by the rifle clip, the item kept', () => {
    const r = setUp(false, NO_FIREARM_KIT);
    r.hand(ITEM);
    expect(r.handAt(r.p.sim.seq + 1), 'the item was reached').toBe(ITEM);
    r.mount();
    expect(r.occupant(), `the mount was taken (refusals: ${r.mountWhy()})`).toBe(1);
    expect(r.inner().seat?.shape.clip).toBe('seal_stand2turret');
    expect(r.inner().seat?.shape.clip, 'the clip mountHandOf gives (the slot in the hand, 0)').toBe(mountClipOf(mountHandOf(0)));
    r.dismount();
    expect(r.inner().mounted, 'the release was taken').toBeNull();
    expect(r.inner().release?.shape.clip).toBe('seal_stand2turret');
    expect(r.handAt(r.p.sim.seq + 1), 'the kept item stays in the hand').toBe(ITEM);
  });

  /*
   * Hand review 1 F4, the split: a primary `FULL_SLOT` and a secondary EQUIP_NONE (255). The spawn puts the hand on slot 1
   * (`initialFirearmSlot`: 255 has an arsenal record); the room passed null (`firearmSlotPresent(255)` false: the rifle
   * clip) where the other side's page draws by the slot (1: the pistol clip). One rule for all three views: the
   * firearm slot in the hand -- class 2 for slot 1, as the kit's set-up writes the pistol's 2 for a non-rifle item
   * (D4:L521116, the third read) -- so the pistol clip, the room's travel and every page alike. Red on the base (rifle).
   */
  it('a primary FULL_SLOT, a secondary EQUIP_NONE: the hand on slot 1 mounts by the pistol clip, as the other side draws it', () => {
    const r = setUp(false, EQUIP_NONE_SECONDARY_KIT);
    expect(r.p.sim.weapon, 'the hand on slot 1 at the spawn').toBe(1);
    r.mount();
    expect(r.occupant(), `the mount was taken (refusals: ${r.mountWhy()})`).toBe(1);
    expect(r.inner().seat?.shape.clip).toBe('seal_p_stand2turret');
    expect(r.inner().seat?.shape.clip, 'the clip mountHandOf gives the slot in the hand').toBe(mountClipOf(mountHandOf(1)));
  });
});
