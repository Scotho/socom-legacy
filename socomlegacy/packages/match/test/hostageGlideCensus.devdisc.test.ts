// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { probeGround, segmentHits, surfaceMaterial, surfaceWord, ALL_LAYERS, type Grid, type SegmentHit, type WorldPoly } from '@s2u/scene';
import { simMapFromBytes } from '../../viewer/src/sim';
import { AI_HULL_READING, BODY_RADIUS, Walker } from '../../viewer/src/mover';
import { HostagePathPlanner } from '../src/hostagePath';

/**
 * A DIAGNOSTIC, product track (OT.R53; a reviewer's instrument, no original value, no parity claim of its own): the census
 * research 334 s9 quotes for R0004-MOVER row 7 (the fresh review's F4: the counts must be re-runnable). It replays the AI
 * glide on a `Walker`'s own members in three variants -- the BASE (two-sided, r0001's nearest-then-drop), the head BEFORE
 * Codex C86 (1) (one-sided, every crossing, r0004's nearest passing) and the HEAD (one-sided, a collider's first crossing,
 * r0004's pick) -- over every 4 u of each walkable floor whose AI cell is traversable, 16 headings, the follower's
 * game-frame move (65 u/s x 525/15734 s) plus the reach (3.5 x 1.4). It prints, per map: the lines whose pick changes from
 * the base; the lines C86 (1) moved; the lines where the head before C86 (1) was newly worse than the base (the base and
 * the head agreeing, that head not); and the NEW WALK-OFFS before and after C86 (1) -- a fresh Walker glided 12 game frames
 * straight along the heading in the variant, leaving its floor where the base glide did not (starts inside a closed
 * owner not excluded; no AI-map correction, as the online follower). The one assertion: the real `Walker.glideAi` takes
 * the replayed head's hit on the changed lines it checks (400 a map) -- so the replay is the head's code.
 *
 * Off unless `S2U_GLIDE_CENSUS=1` (about 90 s for the six maps on the hub); the maps from `SOCOM_DISC` (or
 * `SOCOM_PC_ROOT`'s game/disc); `S2U_GLIDE_CENSUS_MAPS` a comma list to narrow them. A skip is not a pass.
 */

const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && existsSync(join(d, 'RUN')));
const ON = process.env.S2U_GLIDE_CENSUS === '1' && !!DISC;
const MAPS = (process.env.S2U_GLIDE_CENSUS_MAPS ?? 'MP6,MP52,MP71,MP82,MP11,MP53').split(',');
const SLOPE = AI_HULL_READING.slope, REACH = BODY_RADIUS * AI_HULL_READING.ahead, MOVE = 65 * 525 / 15734, STEP = 6.5;
type Variant = 'base' | 'pre' | 'head';
type Pick = SegmentHit | null;
const accept = (p: WorldPoly): boolean => (surfaceWord(p) & (2 | (1 << 18))) === 2;
function records(hits: readonly SegmentHit[]): readonly SegmentHit[] {
  const first = new Map<object, number>();
  for (const h of hits) if (h.owner.stopAtFirstHit !== false && h.index !== undefined) first.set(h.owner, Math.min(first.get(h.owner) ?? Infinity, h.index));
  return first.size === 0 ? hits : hits.filter((h) => h.owner.stopAtFirstHit === false || h.index === undefined || h.index === first.get(h.owner));
}
function pickOf(v: Variant, two: readonly SegmentHit[], one: readonly SegmentHit[], passes: (h: SegmentHit) => boolean): Pick {
  if (v === 'base') {
    let n: SegmentHit | undefined = two[0];
    for (let i = 1; n && i < two.length && two[i]!.t === n.t; i++) n = two[i];
    return n && passes(n) ? n : null;
  }
  let hit: Pick = null;
  for (const h of v === 'head' ? records(one) : one) { if (hit && h.t !== hit.t) break; if (passes(h)) hit = h; }
  return hit;
}
/** The glide (`Walker.glideAi` on the floor, no action, no correction) in a variant, on the walker's own members. */
function glideVariant(w: Walker, v: Variant, dx: number, dz: number, passes: (h: SegmentHit) => boolean): void {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const m = w as any;
  m.seeded_ = false; m.wallHits_ = []; m.bodyVelocity_ = null; m.gliding_ = true;
  try {
    if (m.inAir) { m.move(dx, dz, undefined); return; }
    const s = w.state, length = Math.hypot(dx, dz);
    let x = s.x + dx, z = s.z + dz;
    const y = s.y + STEP, a: [number, number, number] = [s.x, y, s.z], b: [number, number, number] = [x + dx / length * REACH, y, z + dz / length * REACH];
    const hit = v === 'base' ? pickOf(v, segmentHits(w.grid, a, b, accept), [], passes) : pickOf(v, [], segmentHits(w.grid, a, b, accept, ALL_LAYERS, true), passes);
    if (hit) {
      let [nx, ny, nz] = hit.normal;
      if (ny < SLOPE) ny = 0;
      const size = Math.hypot(nx, ny, nz);
      if (size > 0) { nx /= size; nz /= size; const p = nx * dx + nz * dz; x -= nx * p; z -= nz * p; }
    }
    m.groundEndpoint(x, z);
  } finally { m.gliding_ = false; }
}
function walksOff(grid: Grid, v: Variant, feet: readonly [number, number, number], hx: number, hz: number, passes: (h: SegmentHit) => boolean): boolean {
  const w = new Walker(grid);
  if (!w.place(feet[0], feet[1] + 1, feet[2]) || Math.abs(w.state.y - feet[1]) > 0.5) return false;
  for (let i = 0; i < 12; i++) { glideVariant(w, v, hx * MOVE, hz * MOVE, passes); if (w.airborne) return true; }
  return false;
}
const same = (a: Pick, b: Pick): boolean => (a === null && b === null) || (!!a && !!b && a.poly === b.poly && a.t === b.t);
const face = (h: Pick): string => (h ? `${h.poly.path} face ${h.index ?? '?'}` : 'none');

describe.skipIf(!ON)(`R0004-MOVER row 7: the AI glide's census (a diagnostic; S2U_GLIDE_CENSUS=1)${ON ? '' : ' -- off'}`, () => {
  for (const stem of MAPS) {
    it(`${stem}: the counts research 334 s9 quotes`, () => {
      const file = join(DISC!, 'RUN', `${stem}.ZDB`);
      if (!existsSync(file)) { console.log(`${stem}: no disc file -- NOT RUN`); return; }
      const map = simMapFromBytes(new Uint8Array(readFileSync(file)), `RUN/${stem}.ZDB`);
      const planner = map.ai ? new HostagePathPlanner(map.ai) : null;
      const g = map.grid.params, dm = map.defaultMaterial ?? '';
      const passes = (h: SegmentHit): boolean => { const m = surfaceMaterial(h.poly.material, dm); return !m.volumetric && !m.liquid && h.normal[1] <= SLOPE; };
      const n = { lines: 0, changed: 0, moved: 0, worse: 0, offPre: 0, offHead: 0, checked: 0, mismatch: 0 };
      const worse: string[] = [];
      for (let x = g.originX; x < g.originX + g.cellsX * g.cellDim; x += 4) for (let z = g.originZ; z < g.originZ + g.cellsZ * g.cellDim; z += 4) {
        for (const f of probeGround(map.grid, x, z, ALL_LAYERS)) {
          if (f.normal[1] < SLOPE) continue;
          const loc = planner?.locate([x, f.y, z]);
          if (!planner || !loc || !planner.traversable(loc)) continue;
          for (let k = 0; k < 16; k++) {
            const ang = k * Math.PI / 8, hx = Math.sin(ang), hz = -Math.cos(ang), L = MOVE + REACH, y = f.y + STEP;
            const A: [number, number, number] = [x, y, z], B: [number, number, number] = [x + hx * L, y, z + hz * L];
            const two = segmentHits(map.grid, A, B, accept), one = segmentHits(map.grid, A, B, accept, ALL_LAYERS, true);
            n.lines++;
            const pb = pickOf('base', two, one, passes), pp = pickOf('pre', two, one, passes), ph = pickOf('head', two, one, passes);
            if (!same(pb, ph)) n.changed++;
            if (!same(pp, ph)) n.moved++;
            if (same(pb, ph) && !same(pp, ph)) { n.worse++; if (worse.length < 5) worse.push(`(${x}, ${f.y.toFixed(2)}, ${z}) heading ${k * 22.5}: ${face(pp)}`); }
            if ((!same(pb, ph) || !same(pp, ph)) && n.checked < 400) {
              const w = new Walker(map.grid);
              if (w.place(x, f.y + 1, z) && Math.abs(w.state.y - f.y) < 0.5) {
                n.checked++;
                w.glideAi(hx * MOVE, hz * MOVE, undefined, dm);
                if ((w.wallHits()[0]?.poly ?? null) !== (ph?.poly ?? null)) n.mismatch++;
              }
            }
            if (!same(pb, pp) || !same(pb, ph)) {
              const feet: [number, number, number] = [x, f.y, z];
              if (!walksOff(map.grid, 'base', feet, hx, hz, passes)) {
                if (!same(pb, pp) && walksOff(map.grid, 'pre', feet, hx, hz, passes)) n.offPre++;
                if (!same(pb, ph) && walksOff(map.grid, 'head', feet, hx, hz, passes)) n.offHead++;
              }
            }
          }
        }
      }
      console.log(`${stem}: lines ${n.lines}; changed from the base ${n.changed}; moved by C86 (1) ${n.moved}; newly worse before C86 (1) ${n.worse}${worse.length ? ` (e.g. ${worse.join('; ')})` : ''}; new walk-offs before C86 (1) ${n.offPre}, at the head ${n.offHead}; glideAi checked ${n.checked}, mismatches ${n.mismatch}`);
      expect(n.mismatch, 'the real glide takes the replayed head\'s hit').toBe(0);
    }, 600000);
  }
});
