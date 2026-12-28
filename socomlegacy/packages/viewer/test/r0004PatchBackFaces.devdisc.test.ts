// @vitest-environment node
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { planeHeightAt, probeGround, type CollisionObject } from '@s2u/scene';
import { probeLiftOf, TICK, Walker, type WalkInput } from '../src/mover';
import { loadSimMap } from '../src/simMap';
import { factsOf, firstHitRule, probeGroundRule, samplesInside } from './helpers/downProbeRules';

/**
 * MP61-SLIDE-FALL, test (b): EVERY face r0004's patch adds that is wound down, on every map (research 281 s8;
 * simulation track, guarded). A dev-disc test: each `RUN/M*.ZDB` of `SOCOM_DISC` through `loadSimMap`; a map the disc
 * does not hold is skipped and said.
 *
 * The faces: the ground-class polygons of the nodes the patch adds (`r0004@` in the owner's path;
 * `scene/src/r0004MapPatchTable.ts`) whose OWN normal points down -- MP61's ledge face 0x2e0b80 and the other
 * near-vertical ones (the brief's seventeen), and the eleven ceilings the census found (MP1, MP72, MP83). The patch
 * builds each node one-sided (the constructor; research 281 s8), so by the reading the original's top-down probe never
 * meets one: a body over it is held by the floors wound UP at its column and by nothing else -- it falls past the
 * face to the floor beneath, or is stood on a floor over the face that the pick reaches (MP1's deck 5.68 over a body
 * seeded 2 over the ceiling), or, where the hull holds nothing else, has no floor at all.
 *
 * For each face, at each sample column where the two-sided probe (`'two'`, the port up to bd3d3baf17) returned it as
 * its node's first hit: `probeGround` must not return the face; then a body is seeded (`Walker.seed`, as a spawn is)
 * `SEED_OVER` over the face's plane and left idle for `TICKS`. **At every tick it is on the ground after its first
 * frame (the seed's own), the one-sided rule must offer a floor within `ON_FLOOR` of its feet at its column** -- it never stands on the face, which offers none.
 * Where it ends is counted against the face's plane at the seed column -- `below` (fell past it), `above` (stood on a
 * floor over it), `falling` (still in the air: no floor beneath) -- and a seed the mover refuses because the column
 * holds no face at all under the one-sided rule is `refused`. Asserted as recorded. The speed it lands at is not held
 * here (a body seeded 78 over a road lands hard, as it would in the original).
 *
 * A `refused` column is a place with no floor at all once the face is not one: can a body reach it, and does it then
 * fall out of the world? So each is WALKED: from every floor the one-sided rule offers 2 and 4 units from it on either
 * axis, within `WALK_NEAR` of the face's height, a standing body walks at it and away from it for `WALK_TICKS`. It must
 * end on the ground, on a floor the one-sided rule offers, and its feet must never go more than 2 under the lowest of
 * those floors: nothing falls through. The walks made and the nearest any came to the column are printed, the count
 * recorded. (MP51's six lie in a crack some 0.3 wide in the ground's own hull, crossed in play; MP72's two are the
 * corners of the ceiling 24.66 over the tower's top, outside its footprint, with no floor within 4: not walked.)
 */
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '';
const RUN = DISC ? join(DISC, 'RUN') : '';
const ON_DISC = RUN && existsSync(RUN) ? readdirSync(RUN).filter((f) => /^MP?\d+\.ZDB$/i.test(f)).map((f) => f.replace(/\.ZDB$/i, '').toUpperCase()) : [];
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
/** How far over the face the body is seeded, and how long it is left: 600 ticks is a fall of over 2,000 units. */
const SEED_OVER = 2, TICKS = 600;
/** On a floor: the feet within this of it (a soil's offset is at most 0.8 under its plane). */
const ON_FLOOR = 0.9;
/** The walks at a `refused` column: from floors within this of the face's height, at this stick, for this long. */
const WALK_NEAR = 30, WALK_STICK = 0.4, WALK_TICKS = 240;
/** A seed stands for the body's first game frame (`Walker.seed`), which spans two ticks or three: asked from this tick on. */
const SEED_FRAME = 4;

/**
 * The maps the patch adds a down-wound ground face to, as recorded on the dev disc (2026-12-14): the faces; the columns
 * asked; the columns where the body ended below the face, above it, still falling; the seeds refused; the walks made
 * at the refused columns.
 */
const RECORDED: Record<string, [faces: number, columns: number, below: number, above: number, falling: number, refused: number, walks: number]> = {
  M52: [1, 9, 9, 0, 0, 0, 0],
  MP1: [1, 9, 0, 9, 0, 0, 0],
  MP51: [3, 27, 10, 11, 0, 6, 96],
  MP52: [1, 9, 9, 0, 0, 0, 0],
  MP6: [2, 18, 15, 3, 0, 0, 0],
  MP61: [6, 46, 38, 8, 0, 0, 0],
  MP72: [7, 61, 26, 33, 0, 2, 0],
  MP8: [2, 18, 16, 2, 0, 0, 0],
  MP82: [1, 7, 7, 0, 0, 0, 0],
  MP83: [7, 63, 13, 50, 0, 0, 0],
};

interface Outcome { faces: number; columns: number; below: number; above: number; falling: number; refused: number; walks: number; lines: string[] }

async function over(stem: string): Promise<Outcome> {
  const map = await loadSimMap(new FsAssetSource(DISC), `RUN/${stem}.ZDB`);
  const out: Outcome = { faces: 0, columns: 0, below: 0, above: 0, falling: 0, refused: 0, walks: 0, lines: [] };
  for (const object of map.grid.objects) {
    if (object.kind !== 'collision' || !object.owner.path.includes('r0004@')) continue;
    for (const face of object.polys) {
      const f = factsOf(face);
      if (!f.ground || f.own === null || f.own[1] > -1e-6) continue;
      out.faces++;
      const said: string[] = [];
      for (const [x, z] of samplesInside(face.points)) {
        if (firstHitRule(object as CollisionObject, x, z, 'two')?.poly !== face) continue;     // hidden by an earlier face of its node there
        out.columns++;
        const where = `${stem} ${object.owner.path} at (${x.toFixed(2)}, ${z.toFixed(2)})`;
        const faceY = planeHeightAt(face.points, x, z)!;
        expect(probeGround(map.grid, x, z).map((h) => h.poly), `${where}: probeGround returns the face`).not.toContain(face);
        const w = new Walker(map.grid);
        if (!w.seed(x, faceY + SEED_OVER, z)) {
          // The mover refuses a seed only over a column with no face at all: the face was the one polygon there.
          expect(probeGroundRule(map.grid, x, z, 'one'), `${where}: the seed refused with a floor in the column`).toEqual([]);
          out.refused++;
          // Walked: nothing falls through where the column holds no floor.
          let walks = 0, nearest = Infinity;
          for (const [dx, dz] of [[-4, 0], [4, 0], [0, -4], [0, 4], [-2, 0], [2, 0], [0, -2], [0, 2]] as const) {
            const floors = probeGroundRule(map.grid, x + dx, z + dz, 'one').filter((h) => Math.abs(h.y - faceY) < WALK_NEAR);
            for (const from of floors) {
              const lowest = Math.min(...[-4, -2, 0, 2, 4].flatMap((ax) => [-4, -2, 0, 2, 4].flatMap((az) => probeGroundRule(map.grid, x + ax, z + az, 'one').filter((h) => Math.abs(h.y - faceY) < WALK_NEAR).map((h) => h.y))));
              for (const forward of [WALK_STICK, -WALK_STICK]) {
                const v = new Walker(map.grid);
                if (!v.place(x + dx, from.y + probeLiftOf('stand'), z + dz)) continue;
                v.state.yaw = (Math.atan2(-dx, dz) * 180 / Math.PI + 360) % 360;      // along the line through the column; both senses walked
                walks++;
                let low = v.state.y;
                for (let t = 0; t < WALK_TICKS; t++) {
                  v.tick({ forward, right: 0, boost: false }, TICK);
                  low = Math.min(low, v.state.y);
                  nearest = Math.min(nearest, Math.hypot(v.state.x - x, v.state.z - z));
                }
                const e = v.state, said2 = `${where}: walked from (${(x + dx).toFixed(1)}, ${from.y.toFixed(2)}, ${(z + dz).toFixed(1)}) stick ${forward}, ended (${e.x.toFixed(2)}, ${e.y.toFixed(2)}, ${e.z.toFixed(2)})`;
                expect(v.airborne, `${said2}: still in the air`).toBe(false);
                expect(low, `${said2}: the feet went to ${low.toFixed(2)}, the lowest floor about is ${lowest.toFixed(2)}`).toBeGreaterThan(lowest - 2);
                expect(probeGroundRule(map.grid, e.x, e.z, 'one').some((h) => Math.abs(h.y - e.y) < ON_FLOOR), `${said2}: on no floor the one-sided rule offers`).toBe(true);
              }
            }
          }
          out.walks += walks;
          said.push(`(${x.toFixed(1)}, ${z.toFixed(1)}) from ${faceY.toFixed(2)}: no face at all in the column${walks ? `; ${walks} walks at it, the nearest ${nearest.toFixed(2)} from it, none fell through` : '; no floor within 4 of it, not walked'}`);
          continue;
        }
        let unheld: string | null = null;
        for (let t = 0; t < TICKS; t++) {
          w.tick(STILL, TICK);
          if (w.airborne || t < SEED_FRAME || unheld !== null) continue;     // the seed itself is the first frame's floor (`Walker.seed`)
          const s = w.state;
          if (!probeGroundRule(map.grid, s.x, s.z, 'one').some((h) => Math.abs(h.y - s.y) < ON_FLOOR)) unheld = `tick ${t} at (${s.x.toFixed(2)}, ${s.y.toFixed(2)}, ${s.z.toFixed(2)})`;
        }
        expect(unheld, `${where}: on the ground where the one-sided rule offers no floor (the face's plane at the seed is ${faceY.toFixed(2)})`).toBeNull();
        const s = w.state;
        if (w.airborne) {
          expect(s.y, `${where}: still in the air`).toBeLessThan(faceY - 100);
          out.falling++;
          said.push(`(${x.toFixed(1)}, ${z.toFixed(1)}) from ${faceY.toFixed(2)}: no floor beneath, falling`);
        } else if (s.y < faceY - ON_FLOOR) {
          out.below++;
          said.push(`(${x.toFixed(1)}, ${z.toFixed(1)}) from ${faceY.toFixed(2)}: past it to ${s.y.toFixed(2)}, ${(faceY - s.y).toFixed(1)} down`);
        } else {
          out.above++;
          said.push(`(${x.toFixed(1)}, ${z.toFixed(1)}) from ${faceY.toFixed(2)}: on a floor at ${s.y.toFixed(2)}, ${(s.y - faceY).toFixed(1)} over its plane`);
        }
      }
      out.lines.push(`${object.owner.path} own n_y ${f.own[1].toFixed(3)}: ${said.length ? said.join('; ') : 'returned at no sample column by either rule'}`);
    }
  }
  return out;
}

describe.skipIf(ON_DISC.length === 0)(`a body over a down-wound face of r0004's patch is held only by the floors wound up${ON_DISC.length ? '' : ' (SOCOM_DISC absent)'}`, () => {
  const total = { faces: 0, columns: 0, below: 0, above: 0, falling: 0, refused: 0, walks: 0 };
  for (const stem of [...ON_DISC].sort()) {
    it(`${stem}: every such face, every column the two-sided probe returned it at`, async () => {
      const o = await over(stem);
      total.faces += o.faces; total.columns += o.columns; total.below += o.below; total.above += o.above; total.falling += o.falling; total.refused += o.refused; total.walks += o.walks;
      if (o.faces) console.log(`PATCH ${stem}: ${o.faces} down-wound faces, ${o.columns} columns: ${o.below} past the face to a floor below, ${o.above} on a floor over its plane, ${o.falling} still falling, ${o.refused} with no face at all in the column`);
      for (const l of o.lines) console.log(`PATCH ${stem}:   ${l}`);
      if (process.env.PATCH_FACES_RECORD === '1') { if (o.faces) console.log(`RECORD   ${stem}: [${o.faces}, ${o.columns}, ${o.below}, ${o.above}, ${o.falling}, ${o.refused}, ${o.walks}],`); return; }
      expect([o.faces, o.columns, o.below, o.above, o.falling, o.refused, o.walks], `${stem}: faces, columns, below, above, falling, refused, walks`).toEqual(RECORDED[stem] ?? [0, 0, 0, 0, 0, 0, 0]);
    }, 480_000);
  }
  it('the totals', () => {
    console.log(`PATCH TOTAL: ${total.faces} down-wound faces of r0004's patch, ${total.columns} columns: ${total.below} past the face to a floor below, ${total.above} on a floor over its plane, ${total.falling} still falling, ${total.refused} with no face at all in the column (${total.walks} walks at those, none fell through)`);
    expect(total.columns).toBe(total.below + total.above + total.falling + total.refused);
    if (ON_DISC.length === 34 && process.env.PATCH_FACES_RECORD !== '1') expect([total.faces, total.columns, total.below, total.above, total.falling, total.refused], 'the 34 maps: faces, columns, below, above, falling, refused').toEqual([31, 267, 143, 116, 0, 8]);
  });
});
