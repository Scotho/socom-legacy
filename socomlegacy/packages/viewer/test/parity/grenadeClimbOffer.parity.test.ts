import { beforeAll, describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fixture, FIXTURES_ABSENT } from '../../../archive/test/fixtures';
import { loadMap } from '../../src/loadMap';
import { clipsFromPack, motionTableFromArchive } from '../../src/motionTable';
import { Walker, type WalkInput } from '../../src/mover';
import { groundGrid, groundPolygons } from '../../src/walk';
import { Traversal, TRAVERSAL_CLIPS } from '../../src/traversal';
import { WEAPON_LINE_LENGTH_READING } from '../../src/weaponLine';

/**
 * GRENADE-CLIMB-OFFER (LATER 1616; simulation track; reading, pending review): with a hand grenade up the original offers
 * the climb exactly as with the rifle. GRENADE-CLIMB-r0004 (a capture of the original running: r0004, PC 3, 36 trials,
 * MP2 Frostfire `crates1/prop02`'s WEST face, plane x 922.764, normal (-1, 0, 0)): a body TELEPORTED to D u in front
 * of the face (feet x 922.76 - D, y 100.004, z 769.5, yaw 269.9) and left still offers CLIMB (`+0xed0` == 4) at D 10 and
 * 15 (3/3 each, the M67 and the rifle alike) and not at 20 (0/3, `+0x10ac` 0). The offer's stored contact (`+0x1090`) is
 * freshly formed after each teleport, while still -- its z differs per trial, 769.521-769.531 -- at (922.764, 111.488,
 * ~769.53): 11.48 over the feet, the weapon line's height (the skeleton root's, `FUN_0054e8f0` D:L416877-416880), not
 * a segment record's (the centre at `step_height` 6.5; the head line near the head + 2, ~19.4 standing, over the crate's
 * 111.85 top), and no still record reaches 10 u (the farthest, the head line's muzzle reach, is 1.1 x the firepoint's
 * forward part = 9.46 standing; the still centre 5.39: research 217 s2.1, s2.9). Nor can the obstacle ray `FUN_0054e430`
 * store it: it runs only on a contact already stored, and its hit would sit at the top + 0.5 (112.35). So the weapon line casts and stores the
 * contact (`FUN_005483d0` D:L413618-413671) with the M67 in hand: its model the firearm mount's
 * (`WEAPON_LINE_ITEM_MODEL_READING` 'by-mount'), GRENADE-LOWERS' "no line" the departure.
 *
 * GRENADE-CLIMB-SWEEP-r0004 (a capture of the original running: r0004, PC 2, the same crate and placement, yaw 270, 2
 * trials per distance per hand) logs the line's own slot and settles it: at D 18.0 the slot's set word `+0x115c` is
 * non-zero, its point `+0x1140..+0x1148` the contact's, the segment built (0x552fc8 returns 1), the store (0x5531d4)
 * runs and `FUN_005b6ba0` copies `actor+0x1140` into `+0x1090` -- with the M67 (item 121) exactly as with the rifle; the
 * mount `+0xf79` 1 and the nodes `+0x14ac` / `+0x14bc` the same for both (the firearm stays the mount); at 18.6, 19.5,
 * 21.0, 22.5 and 23.2 nothing (slot, contact and offer 0). The primary is item 54, the M4A1 (`m4Acarbine`, line 18.4703),
 * its edge in 18.0-18.6 for both hands: held below.
 */

const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../../test-fixtures'));
const MP2 = fixture('RUN/MP2.ZDB');
const PACK = fixture('RUN/MOTION_P.ZAR');
const READERS = fixture('RUN/READERC.ZAR');

const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const FACE_X = 922.764, FEET_Z = 769.5, YAW = 269.9;
/** The capture's settle after the teleport: about 1.5 s before its first logged frame (45 ticks at 30 Hz). */
const SETTLE = 45;
const RIFLE = 'm4Acarbine';

interface Trial { offered: boolean; contact: { x: number; y: number; z: number; nx: number; nz: number } | null; feetY: number }

describe.skipIf(!MP2)(`GRENADE-CLIMB-OFFER: a still body in front of Frostfire's crate offers CLIMB with a hand grenade up, as with the rifle (GRENADE-CLIMB-r0004)${MP2 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  let trial: (d: number, grenade: boolean) => Trial;

  beforeAll(async () => {
    const map = await loadMap(new FsAssetSource(FIXTURES), 'RUN/MP2.ZDB');
    trial = (d, grenade) => {
      const grid = groundGrid(map.ground!);
      const w = new Walker(grid), t = new Traversal(grid, groundPolygons(map.ground!));
      if (PACK) t.setClips(clipsFromPack(PACK, TRAVERSAL_CLIPS), READERS ? motionTableFromArchive(READERS) : null);
      w.driver = t;
      w.hand = 0;
      w.heldModels = { rifle: RIFLE, pistol: 'M9', launcher: null };
      w.handGrenadeUp = () => grenade;
      expect(w.place(FACE_X - d, 101, FEET_Z)).toBe(true);
      w.state.yaw = YAW;
      for (let i = 0; i < SETTLE; i++) w.tick(STILL);
      const k = w.storedContact();
      return {
        offered: t.climbPrompt() !== null,
        contact: k ? { x: k.x, y: k.y, z: k.z, nx: k.nx, nz: k.nz } : null,
        feetY: w.state.y,
      };
    };
  }, 60_000);

  it("the capture's primary, the M4A1 (item 54): its line 18.4703, inside the sweep's edge 18.0-18.6", () => {
    expect(WEAPON_LINE_LENGTH_READING[RIFLE]).toBeCloseTo(18.4703, 4);
  });

  for (const grenade of [false, true]) {
    const hand = grenade ? 'the M67 up' : 'the rifle up';
    for (const d of [10, 15]) {
      it(`${hand}, still ${d} u out: CLIMB offered, the contact on the west face at the weapon line's height (c1090 922.764, c1094 - feet 11.48)`, () => {
        const r = trial(d, grenade);
        expect(r.contact).not.toBeNull();
        expect(r.contact!.x).toBeCloseTo(FACE_X, 2);
        expect(r.contact!.y - r.feetY).toBeCloseTo(11.48, 1);
        expect(r.contact!.nx).toBeCloseTo(-1, 3);
        expect(r.offered).toBe(true);
      });
    }
    it(`${hand}, still 20 u out: no offer (A20, 0/3)`, () => {
      expect(trial(20, grenade).offered).toBe(false);
    });
    it(`${hand}: the line's edge between 18.0 (offered, the sweep's slot set) and 18.6 (nothing) -- GRENADE-CLIMB-SWEEP-r0004`, () => {
      const near = trial(18, grenade), far = trial(18.6, grenade);
      expect(near.offered).toBe(true);
      expect(near.contact!.x).toBeCloseTo(FACE_X, 2);
      expect(near.contact!.y - near.feetY).toBeCloseTo(11.48, 1);
      expect(far.offered).toBe(false);
      expect(far.contact).toBeNull();
    });
  }
});
