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
 * MP61-SLIDE-FALL, the same root on MP72 (found by the census, research 281 s8; simulation track, guarded). A dev-disc
 * test: `RUN/MP72.ZDB` through `loadSimMap` (r0004's collision patch applied, as the room loads it); it skips without
 * `SOCOM_DISC`.
 *
 * r0004's patch adds node 0x2d7478 to MP72 (`scene/src/r0004MapPatchTable.ts`): one quad over x 1706.92-1746.42, z
 * 1014.72-1033.14, sloping from y 124.35 to 134.05, material 3 (invisible), wound so that its OWN normal is (-0.239,
 * -0.971, 0), in a node the constructor builds one-sided: an invisible lid over the roof of `b2_wc06`. At (1739.8,
 * 1016.1) -- a cell of the disc's own AI grid, its height 124.37 -- the roof `b2_wc06/di_roof_b2_wc06` is at 124.51 and
 * the lid 1.46 over it, at 125.97.
 *
 * The port's probe turned every normal up, so the lid was the highest candidate inside the standing probe's reach: a
 * body placed on the roof there was stood on the lid at 125.97 (a scratch run of the real `Walker` at bd3d3baf17). By
 * the reading the original's top-down probe never meets a face whose own normal points down: the body stays on the
 * roof. No capture of the original there.
 */
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '';
const HAVE_MP72 = !!DISC && existsSync(resolve(DISC, 'RUN', 'MP72.ZDB'));
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const X = 1739.8, Z = 1016.1, ROOF = 'worldmodel/b2_wc06/di_roof_b2_wc06', LID = 'worldmodel/r0004@0x2d7478';

describe.skipIf(!HAVE_MP72)(`MP72: a body on the roof of b2_wc06 stands on the roof, not on r0004's lid over it${HAVE_MP72 ? '' : ' (SOCOM_DISC absent)'}`, () => {
  it('the hull there: the roof at 124.51 facing up, the lid 1.46 over it wound down', async () => {
    const map = await loadSimMap(new FsAssetSource(DISC), 'RUN/MP72.ZDB');
    const hits = probeGroundRule(map.grid, X, Z, 'two');
    const roof = hits.find((h) => h.owner.path === ROOF), lid = hits.find((h) => h.owner.path === LID);
    expect(roof?.y, 'the roof').toBeCloseTo(124.51, 1);
    expect(roof!.own[1], 'the roof faces up, under max_slope').toBeCloseTo(0.797, 2);
    expect(lid?.y, 'the lid').toBeCloseTo(125.97, 1);
    expect(lid!.own[1], 'the lid\'s own normal points down').toBeCloseTo(-0.971, 2);
    expect(lid!.y - roof!.y, 'the lid over the roof').toBeCloseTo(1.46, 1);
  }, 120_000);

  it('idle at (1739.8, 124.51, 1016.1) a standing body stays on the roof for 300 ticks', async () => {
    const map = await loadSimMap(new FsAssetSource(DISC), 'RUN/MP72.ZDB');
    const roofY = probeGroundRule(map.grid, X, Z, 'two').find((h) => h.owner.path === ROOF)!.y;
    // The body.
    const w = new Walker(map.grid);
    expect(w.place(X, roofY + probeLiftOf('stand'), Z), 'placed').toBe(true);
    const placedY = w.state.y;
    // On the roof's plane (a soil's offset under it at most), not 1.46 higher on the lid.
    expect(Math.abs(placedY - roofY), `placed at ${placedY.toFixed(2)}, the roof ${roofY.toFixed(2)}, the lid ${(roofY + 1.46).toFixed(2)}`).toBeLessThan(0.9);
    for (let t = 0; t < 300; t++) {
      w.tick(STILL, TICK);
      const floor = selectFloor(probeGround(map.grid, w.state.x, w.state.z), w.state.y + probeLiftOf('stand'), w.state.y);
      expect(floor?.owner.path, `tick ${t}: the floor under the feet at (${w.state.x.toFixed(2)}, ${w.state.y.toFixed(2)}, ${w.state.z.toFixed(2)})`).toBe(ROOF);
    }
    expect(w.airborne, 'at rest').toBe(false);
    expect(w.slideSpeed, 'the roof is under max_slope: no slide').toBe(0);
    // The roof's own normal (0, 0.797, -0.604), not the lid's turned up (0.239, 0.971, 0).
    expect(w.floorNormal[1], 'the floor\'s normal is the roof\'s').toBeCloseTo(0.797, 2);
    expect(w.floorNormal[2], 'the floor\'s normal is the roof\'s').toBeCloseTo(-0.604, 2);
    expect(Math.hypot(w.state.x - X, w.state.z - Z), 'it has not moved').toBeLessThan(0.05);
    expect(w.state.y, 'nor risen').toBeCloseTo(placedY, 2);
    // And the probe itself: no candidate is the lid, and the floor a standing body picks is the roof.
    const hits = probeGround(map.grid, X, Z);
    expect(hits.map((h) => h.owner.path), 'the probe\'s candidates').not.toContain(LID);
    expect(selectFloor(hits, roofY + probeLiftOf('stand'), roofY)?.owner.path, 'the standing pick').toBe(ROOF);
  }, 120_000);
});
