// @vitest-environment node
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { probeGround, selectFloor } from '@s2u/scene';
import { probeLiftOf, TICK, Walker, type WalkInput } from '../src/mover';
import { loadSimMap } from '../src/simMap';
import { probeGroundRule } from './helpers/downProbeRules';

/**
 * MP61-SLIDE-FALL, the same root on MP1 (found by the census, research 281 s8; simulation track, guarded). A dev-disc
 * test: `RUN/MP1.ZDB` through `loadSimMap` (r0004's collision patch applied, as the room loads it); it skips without
 * `SOCOM_DISC`.
 *
 * r0004's patch adds node 0x2dce0c to MP1 (`scene/src/r0004MapPatchTable.ts`; the code, r0004 `FUN_002dcdc0`
 * D4:L186319-186348): one quad, 80 x 60 at y 122.72 over x 1382.73-1462.73, z 1371.76-1431.76, material 3 (invisible),
 * wound so that its OWN normal is (0, -1, 0), in a node the constructor builds one-sided. It lies 7.68 under the
 * dredge's deck (`alaska4d_dredge/floor4`, 130.40) and 8.28 over the floor of `tnt_dredge_group` (114.44): an invisible
 * CEILING under the deck. The disc's own AI grid has twelve cells of that floor beneath it, their height 114.36.
 *
 * The port's probe turned every normal up, so the ceiling was a floor candidate 8.28 over the feet, inside the standing
 * probe's reach (the lift 11.48 + 1): a body placed on the floor was stood on the ceiling and, the deck then 7.68 over
 * its feet, on the deck -- carried 15.96 up through it, standing still (a scratch run of the real `Walker` at
 * bd3d3baf17). By the reading the original's top-down probe never meets a face whose own normal points down: the body
 * stays on the floor. No capture of the original there yet (asked of the rig: the feet's y on that floor).
 */
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '';
const HAVE_MP1 = !!DISC && existsSync(resolve(DISC, 'RUN', 'MP1.ZDB'));
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const FLOOR_Y = 114.44, CEILING_Y = 122.72, DECK_Y = 130.40;
/** The twelve AI cells of the floor under the patch face (`AIMAPS.MPS`, sub-map `BaseMap`; the census lists them). */
const CELLS: [number, number][] = [1388.8, 1398.8, 1408.8, 1418.8].flatMap((z) => [1390.9, 1400.9, 1410.9].map((x): [number, number] => [x, z]));

describe.skipIf(!HAVE_MP1)(`MP1: a body on the floor under the dredge's deck is not carried up through it${HAVE_MP1 ? '' : ' (SOCOM_DISC absent)'}`, () => {
  it('the hull there: the floor at 114.44, r0004\'s face at 122.72 wound down, the deck at 130.40', async () => {
    const map = await loadSimMap(new FsAssetSource(DISC), 'RUN/MP1.ZDB');
    const hits = probeGroundRule(map.grid, 1400.9, 1398.8, 'two');
    const at = (y: number) => hits.filter((h) => Math.abs(h.y - y) < 0.005);
    expect(at(FLOOR_Y).map((h) => h.owner.path).some((p) => p.includes('tnt_dredge_group')), 'the floor').toBe(true);
    expect(at(FLOOR_Y).every((h) => h.own[1] > 0.999), 'the floor faces up').toBe(true);
    expect(at(DECK_Y).map((h) => h.owner.path), 'the deck').toEqual(['worldmodel/dredge/alaska4d_dredge=alaska4d_dredge/floor4']);
    const ceiling = at(CEILING_Y);
    expect(ceiling.map((h) => h.owner.path), 'the patch face').toEqual(['worldmodel/r0004@0x2dce0c']);
    expect(ceiling[0]!.own[1], 'its own normal points straight down').toBeCloseTo(-1, 6);
  }, 120_000);

  it('idle at (1400.9, 114.44, 1398.8) and at each of the twelve AI cells of that floor, a standing body stays on the floor for 300 ticks', async () => {
    const map = await loadSimMap(new FsAssetSource(DISC), 'RUN/MP1.ZDB');
    for (const [x, z] of [[1400.9, 1398.8] as [number, number], ...CELLS]) {
      const where = `(${x}, ${z})`;
      // The body.
      const w = new Walker(map.grid);
      expect(w.place(x, FLOOR_Y + probeLiftOf('stand'), z), `${where}: placed`).toBe(true);
      expect(w.state.y, `${where}: placed on the floor, not on the ceiling at ${CEILING_Y}`).toBeCloseTo(FLOOR_Y, 2);
      let high = w.state.y;
      for (let t = 0; t < 300; t++) {
        w.tick(STILL, TICK);
        high = Math.max(high, w.state.y);
      }
      expect(high, `${where}: the highest the feet were in 300 idle ticks (the ceiling is ${CEILING_Y}, the deck ${DECK_Y})`).toBeCloseTo(FLOOR_Y, 2);
      expect(w.airborne, `${where}: at rest`).toBe(false);
      expect(w.floorNormal[1], `${where}: the floor's normal is the level floor's`).toBeCloseTo(1, 6);
      // And the probe itself: no candidate is the patch face, and the floor a standing body picks is `tnt_dredge_group`'s.
      const hits = probeGround(map.grid, x, z);
      expect(hits.map((h) => h.owner.path), `${where}: the probe's candidates`).not.toContain('worldmodel/r0004@0x2dce0c');
      const pick = selectFloor(hits, FLOOR_Y + probeLiftOf('stand'), FLOOR_Y);
      expect(pick?.y, `${where}: the standing pick`).toBeCloseTo(FLOOR_Y, 2);
    }
  }, 120_000);
});
