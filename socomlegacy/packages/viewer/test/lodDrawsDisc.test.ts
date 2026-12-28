// @vitest-environment node
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { loadMap } from '../src/loadMap';
import { buildWorld } from '../src/world';

/**
 * Research 439 s4a (the main controller's word, 2026-11-16 ~21:3xZ): the per-visual band must not cost draws where the
 * picture does not need them. Banding each part drawn a mesh per placement raised Blizzard's draws from 1020 to 1483
 * (the clutter trees' trunks); an UNRAMPED banded part stays one instanced draw (an instance outside its band hidden by
 * the zero matrix), and only a RAMPED part is a mesh per placement, as the `lod.rdr` copies were before. The page's draws
 * figure is `revealWorld + revealProps` (`main.ts`); measured here without a GPU, on every map of the disc. Reads
 * `SOCOM_DISC` (else `<SOCOM_PC_ROOT>/game/disc`) and SKIPS without it -- a skip is said, never a pass.
 */
const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = [process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '', PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '']
  .find((d) => d !== '' && existsSync(join(d, 'RUN/MP1.ZDB'))) ?? '';
const SKIP = DISC ? '' : ' -- SKIPPED: SOCOM_DISC / SOCOM_PC_ROOT with RUN/MP1.ZDB absent (no fixtures)';

/** The draws at the base, 4853eae49f (before research 439), the same measure, every map. */
const BASE: Record<string, number> = {
  M51: 1278, M52: 1988, M53: 1742, M61: 1327, M62: 1328, M63: 1178, M71: 899, M72: 1733, M73: 1363, M81: 1376, M82: 3418,
  M83: 1545, MP1: 1020, MP10: 732, MP11: 333, MP12: 246, MP2: 628, MP5: 343, MP51: 658, MP52: 524, MP53: 389, MP6: 725,
  MP61: 911, MP62: 643, MP64: 1251, MP7: 469, MP71: 766, MP72: 791, MP73: 1315, MP8: 289, MP81: 749, MP82: 795, MP83: 1516,
  MP9: 1551,
};
/**
 * What may rise over the base, named: the RAMPED banded parts' meshes per placement where `lod.rdr` did not name the copies
 * (MP9 170, MP64 112, MP10 29, MP6 13, M82 1; a per-instance fade opacity is LATER 1136), and the banded world-model nodes
 * drawn apart (MP62 44, MP6 17, MP7 8, M82 5, MP11 3, MP5 2). Every other map: at or under the base.
 */
const RESIDUE: Record<string, number> = { MP9: 170, MP64: 112, MP10: 29, MP6: 30, MP62: 44, MP7: 8, M82: 6, MP11: 3, MP5: 2 };
/**
 * The draws as built (research 439 s4a), pinned: the base plus the residue, or under it where `lod.rdr`'s copies were a
 * mesh per placement before and are one instanced draw now (MP2 -39, MP73 -16, M81 -55).
 */
const BUILT: Record<string, number> = {
  M51: 1278, M52: 1988, M53: 1742, M61: 1327, M62: 1328, M63: 1178, M71: 899, M72: 1733, M73: 1363, M81: 1321, M82: 3424,
  M83: 1545, MP1: 1020, MP10: 761, MP11: 336, MP12: 246, MP2: 589, MP5: 345, MP51: 658, MP52: 524, MP53: 389, MP6: 755,
  MP61: 911, MP62: 687, MP64: 1363, MP7: 477, MP71: 766, MP72: 791, MP73: 1299, MP8: 289, MP81: 749, MP82: 795, MP83: 1516,
  MP9: 1721,
};
/**
 * What the LIBRARY-MODEL-JOIN adds (LATER 1238, research 436 s4; reading, pending review): the draws of the library models
 * a map PLACES (an instance node whose model an asset library holds, `FUN_00310da0` D:L212317-212372), which the draw did
 * not join before (`turretParts` drew turrets' parts only). Measured at the join's head against the same loader without it
 * (`96decfbf8f`'s `loadMap`, every map: the draws equal `BUILT`, the hull and the merged world unchanged, no placement lost,
 * none drawn twice -- no added placement shares a model, path and position with an old one): the draws with the added
 * placements out, from the added placements by model. Only these 14 maps join a library model; M62's AH-6 is held out
 * (`LIBRARY_JOIN_HELD_OUT_PLACEHOLDER`), so M62 stays at its base.
 */
const JOIN: Record<string, number> = {
  M51: 40,    // car_benz_black x12
  M53: 87,    // ivy x3, ivy2 x2, m53_benz_red x3, m53_benz_blue x3
  M61: 237,   // truck_blue_old x18, car_komet_broke1 x3
  M63: 45,    // truck_foodservice x2, security_camera x6 placements (3 groups)
  M71: 318,   // 27 models: wall_lamp_lite x34, light_round x21, car_smashed_rusted x3, car_burntout x2, signs, crates, kitchen, nets
  M72: 9,     // t72_tankyellow: tank2's 31 placements join tank1's groups (tank2 itself)
  M82: 66,    // ka50ig x8, security_camera x9 placements (3 groups)
  M83: 31,    // bell430_destroyed x9
  MP10: 40,   // pavehawk x5
  MP11: 40,   // pavehawk x5
  MP52: 222,  // mp52_car_smashed01 x7 (182), pavehawk x5 (40)
  MP53: 63,   // sky x3 (23, its mist with it), pavehawk x5 (40)
  MP72: 24,   // mp72_sky x1
  MP82: 40,   // pavehawk x5
};

/**
 * LATER 1903 (research 436 s4; reading, pending review): the library tank treads a program scrolls (`MapMeta.motion.scrolled`)
 * take their node's own texture offset, so each placement's parts are a mesh of their own (`./world`, a material per scrolled
 * path). M72 alone moves: its two tanks' `healthy/left_tread` and `right_tread` groups, 4 parts each, were one instanced
 * draw per part over the two placements (8) and are a mesh per placement (16), +8. M71's one tank drew a mesh per part
 * already (one placement): unchanged. No other map holds a scrolled library part; nothing else moved.
 */
const SCROLL_SPLIT: Record<string, number> = { M72: 8 };
/**
 * STEP 1b (LATER 1954, R370; reading, pending review): a spun node's world chunks are kept apart and movable (`./loadMap`
 * `movePath` over `MapMeta.motion.spun`) so its command-21 spin turns on screen -- MP81's two fan blades cost one draw
 * (750 against 749; first seen red on box sw1b-033663187), M81's two (1323 against 1321; red at 60e32ff521); MP2's fans
 * and MP73's radar cost none (their chunks were already their own draws). Every map's exact count, these two included, is
 * green on boxes sw1b3-c25eaf529 and sw1b4-16634a6a7; the pin moves' fresh read: pilot review-spin-world-1b-pins-fable.md.
 */
const SPIN_SPLIT: Record<string, number> = { MP81: 1, M81: 2 };

// LATER 1238's fold J4: a JOIN key that is no map of BASE (a misspelt stem) would add nothing and pass unseen.
describe('research 436 s4: the JOIN table names only measured maps', () => {
  it('every JOIN key is a map of BASE', () => {
    expect(Object.keys(JOIN).filter((k) => !(k in BASE))).toEqual([]);
  });
});

const draws = async (stem: string): Promise<number> => {
  const view = buildWorld(await loadMap(new FsAssetSource(DISC), `RUN/${stem}.ZDB`));
  // XBOX-PERF piece 5 task 2: a merged run of a single placement's packets is one draw standing for `propPieces` of them;
  // the band's cost is counted a packet, as before the arm (`revealProps` holds one task an object, as `propObjects`).
  return view.revealWorld.length + view.propObjects.reduce((n, o) => n + ((o.userData['propPieces'] as number | undefined) ?? 1), 0);
};

describe.skipIf(!DISC)(`research 439: the band costs no draws the picture does not need, on the disc${SKIP}`, () => {
  it('Blizzard (MP1) draws what it drew before the band: 1020 -- its trees\' trunks one instanced draw per part', async () => {
    expect(await draws('MP1')).toBe(1020);
  });

  it('every map at or under its base draws but for the named residue and the library join', async () => {
    const stems = readdirSync(join(DISC, 'RUN')).filter((f) => /^M(P)?\d+\.ZDB$/i.test(f)).map((f) => f.replace(/\.ZDB$/i, '')).sort();
    expect(stems).toEqual(Object.keys(BASE).sort());
    const over: string[] = [];
    const got: Record<string, number> = {};
    for (const stem of stems) {
      const n = await draws(stem);
      got[stem] = n;
      const bound = BASE[stem]! + (RESIDUE[stem] ?? 0) + (JOIN[stem] ?? 0) + (SCROLL_SPLIT[stem] ?? 0) + (SPIN_SPLIT[stem] ?? 0);
      if (n > bound) over.push(`${stem}: ${n} > ${BASE[stem]} + ${RESIDUE[stem] ?? 0} + ${JOIN[stem] ?? 0} + ${SCROLL_SPLIT[stem] ?? 0} + ${SPIN_SPLIT[stem] ?? 0}`);
    }
    expect(over).toEqual([]);
    expect(got).toEqual(Object.fromEntries(Object.entries(BUILT).map(([k, v]) => [k, v + (JOIN[k] ?? 0) + (SCROLL_SPLIT[k] ?? 0) + (SPIN_SPLIT[k] ?? 0)])));
    for (const stem of stems) expect(BUILT[stem]!, stem).toBeLessThanOrEqual(BASE[stem]! + (RESIDUE[stem] ?? 0) + (JOIN[stem] ?? 0));
  }, 600_000);
});
