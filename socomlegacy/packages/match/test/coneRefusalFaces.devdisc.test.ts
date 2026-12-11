// @vitest-environment node
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { materialTable, segmentHit, surfaceMaterial, type SurfaceMaterial, type WorldPoly } from '@s2u/scene';
import { aimHitKept, aimQueryAdmits } from '../../viewer/src/net/aimQuery';
import { groundPolygons } from '../../viewer/src/mover';
import { roomOn } from './sceneRoundsDisc';

/**
 * R510, the cone refusals (the read-only finding of 2026-12-03, its section 7 item 1), dev-disc: in two replays every
 * run of `fire: cone: cone` is the room MOVING the claim's aim point (`ShotCone.aimPoint`): the page's `at` stands on an
 * axis-aligned hull face its eye ray stopped on, which the room's own eye query (`aimQueryAdmits` 'eye' and `aimHitKept`
 * over the room's table, `ShotCone.setGrid(map.grid, map.defaultMaterial ?? '')`) looks through. Candidate A: the page's
 * eye ray ran with no material table (`aimHitKept`'s `materialOf` null, when the mount's effects answer was null) or with
 * an empty `materials` list (every byte UNKNOWN, PENETRATION 0), so it kept the see-through classes. Since LATER 2021's fix
 * `matchFirearm` `clearMap` gives the page the room's own lookup at the mount (viewer `coneEyeRayTable.test.ts`).
 *
 * This reads the faces the replays name, on the room's hull (`roomOn`: `loadSimMap`, r0004's G1 edits, the libraries
 * joined), and holds the hypothesis as the test: each face carries a polygon the eye query reaches, that the room's
 * table looks through, and that a null table and an all-UNKNOWN table both keep -- and a ray cast through it stops on the
 * face without the table and passes it with the room's. One line a polygon is printed (material, PENETRATION, flags,
 * class, owner) so the box's record carries the facts, whichever way the assertion goes. Not a fix; it pins a cause.
 * Skips without the disc (`SOCOM_DISC`, or `SOCOM_PC_ROOT`'s `game/disc`): a skip, not a pass.
 */
const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && existsSync(join(d, 'RUN/MP2.ZDB')) && existsSync(join(d, 'RUN/MP6.ZDB')) && existsSync(join(d, 'RUN/ZWEAPON.ZAR')));

type V3 = [number, number, number];
type Axis = 0 | 1 | 2;
const AXIS = ['x', 'y', 'z'] as const;
/**
 * A face from the finding's section 4 / 7 item 1: the plane (`axis` = `at`, the exact float32 constant the replays' `at`
 * held over a run) and the box the run's `at` points fell in, as [lo, hi] on the other two axes.
 */
interface Face { stem: 'MP2' | 'MP6'; axis: Axis; at: number; box: Partial<Record<Axis, [number, number]>> }
const FACES: readonly Face[] = [
  { stem: 'MP2', axis: 0, at: 248.857, box: { 1: [101, 108], 2: [666, 674] } },
  { stem: 'MP2', axis: 2, at: 664.3, box: { 0: [262, 290], 1: [106, 113] } },
  { stem: 'MP2', axis: 2, at: 665, box: { 0: [262, 290], 1: [106, 113] } },
  { stem: 'MP2', axis: 0, at: 599.3, box: { 1: [146, 155], 2: [1258, 1265] } },
  { stem: 'MP2', axis: 0, at: 600, box: { 1: [146, 155], 2: [1258, 1265] } },
  { stem: 'MP2', axis: 0, at: 885, box: { 1: [117, 119], 2: [1080, 1121] } },
  { stem: 'MP2', axis: 2, at: 690, box: { 0: [294, 310], 1: [102, 112] } },
  { stem: 'MP6', axis: 0, at: 1619.097, box: { 1: [54, 66], 2: [1385, 1411] } },
];
/** On the plane: every vertex within this of the face's constant (a float32 of a few hundred is good to ~1e-4). */
const PLANE_TOL = 0.01;
/** The box widened by this before a polygon's bounds are tested against it (the `at` points are a run's samples). */
const BOX_PAD = 2;
/**
 * The cast starts this far before the face along its normal: just off it, so no nearer surface masks it (from 30 off, a
 * deck, the ramp or the rail's other side -- the rails' two faces stand 0.7 apart -- was met first on three of the faces).
 */
const BACK = 0.5;
/** And runs this far past it. */
const PAST = 300;

const name = (f: Face): string => `${f.stem} ${AXIS[f.axis]} = ${f.at} (${Object.entries(f.box).map(([a, r]) => `${AXIS[Number(a) as Axis]} ${r![0]}-${r![1]}`).join(', ')})`;

function onFace(p: WorldPoly, f: Face): boolean {
  const n = p.points.length / 3;
  if (n < 3) return false;
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    for (const a of [0, 1, 2] as const) { const v = p.points[i * 3 + a]!; lo[a] = Math.min(lo[a], v); hi[a] = Math.max(hi[a], v); }
  }
  if (Math.abs(lo[f.axis] - f.at) > PLANE_TOL || Math.abs(hi[f.axis] - f.at) > PLANE_TOL) return false;
  for (const [k, r] of Object.entries(f.box)) {
    const a = Number(k) as Axis;
    if (hi[a] < r![0] - BOX_PAD || lo[a] > r![1] + BOX_PAD) return false;
  }
  return true;
}

const centroid = (p: WorldPoly): V3 => {
  const n = p.points.length / 3, c: V3 = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) c[a] = c[a]! + p.points[i * 3 + a]! / n;
  return c;
};

const flags = (m: SurfaceMaterial): string => [m.volumetric && 'VOLUMETRIC', m.liquid && 'LIQUID', m.pickup && 'PICKUP', m.underwater && 'UNDERWATER'].filter(Boolean).join('|') || '-';

/** The empty `materials` list's lookup, as the page had it before LATER 2021's fix: every byte UNKNOWN. */
const UNKNOWN = materialTable()[0]!;   // outside the skipped describe's factory (tools skipIfFactories, BL-7); no fixture is read

describe.skipIf(!DISC)(`R510 cone refusals: the faces the replays' page aim points stood on, on the room's hull (dev disc${DISC ? '' : ': SOCOM_DISC / SOCOM_PC_ROOT absent -- skipped'})`, () => {
  const rooms = new Map<string, Awaited<ReturnType<typeof roomOn>>>();
  const roomFor = async (stem: string) => {
    let s = rooms.get(stem);
    if (!s) { s = await roomOn(DISC!, stem); rooms.set(stem, s); }
    return s;
  };

  for (const f of FACES) {
    it(`${name(f)}: a polygon the eye query reaches, looked through by the room's table, kept by a null table and an all-UNKNOWN one; a cast through it stops on the face without the table and passes it with the room's`, async () => {
      const s = await roomFor(f.stem);
      const map = s.room.map;
      const grid = map.grid, def = map.defaultMaterial ?? '';
      const roomOf = (m: number): SurfaceMaterial => surfaceMaterial(m, def);
      const roomKeeps = (p: WorldPoly): boolean => aimQueryAdmits(p, 'eye') && aimHitKept(p, roomOf);
      const nullKeeps = (p: WorldPoly): boolean => aimQueryAdmits(p, 'eye') && aimHitKept(p, null);
      const unknownKeeps = (p: WorldPoly): boolean => aimQueryAdmits(p, 'eye') && aimHitKept(p, () => UNKNOWN);
      const polys = groundPolygons(map.ground).filter((p) => onFace(p, f));
      console.log(`R510 face ${name(f)}: ${polys.length} polygon(s) on it; map default ${def || '(none)'}`);
      expect(polys.length, 'the face is on the room\'s hull').toBeGreaterThan(0);
      const onPlane = (pt: readonly number[]): boolean => Math.abs(pt[f.axis]! - f.at) <= 0.05;
      const matches: string[] = [];
      for (const p of polys) {
        const m = roomOf(p.material);
        const reached = aimQueryAdmits(p, 'eye');
        const passedByRoom = reached && !aimHitKept(p, roomOf);
        // The cast: through the polygon's centroid along the face's normal, from each side in turn.
        const c = centroid(p);
        const casts = ([1, -1] as const).map((side) => {
          const a: V3 = [c[0], c[1], c[2]], b: V3 = [c[0], c[1], c[2]];
          a[f.axis] = c[f.axis] - side * BACK;
          b[f.axis] = c[f.axis] + side * PAST;
          const len = BACK + PAST;
          const hNull = segmentHit(grid, a, b, nullKeeps), hUnknown = segmentHit(grid, a, b, unknownKeeps), hRoom = segmentHit(grid, a, b, roomKeeps);
          const d = (h: ReturnType<typeof segmentHit>): string => (h ? `${(h.t * len).toFixed(2)}${onPlane(h.point) ? ' (on the face)' : ` (${h.poly.path || h.poly.modelName})`}` : 'none');
          return {
            side, nullOn: !!hNull && onPlane(hNull.point), unknownOn: !!hUnknown && onPlane(hUnknown.point),
            roomPasses: !hRoom || !onPlane(hRoom.point), say: `side ${side > 0 ? '+' : '-'}${AXIS[f.axis]}: null ${d(hNull)}, unknown ${d(hUnknown)}, room ${d(hRoom)}`,
          };
        });
        console.log(
          `R510 face ${f.stem} ${AXIS[f.axis]}=${f.at}: byte ${p.material} ${m.name} PENETRATION ${m.penetration} flags ${flags(m)}`
          + ` ditype ${p.ditype} cameratype ${p.cameratype} owner ${p.path || '(none)'} model ${p.modelName}`
          + ` | eye query reaches ${reached}, room looks through ${passedByRoom}, null table keeps ${nullKeeps(p)}, UNKNOWN keeps ${unknownKeeps(p)}`
          + ` | ${casts.map((x) => x.say).join('; ')}`,
        );
        const cast = casts.some((x) => x.nullOn && x.unknownOn && x.roomPasses);
        if (passedByRoom && nullKeeps(p) && unknownKeeps(p) && cast) matches.push(`${m.name} ${p.path || p.modelName}`);
      }
      // The hypothesis (candidate A): at least one polygon of the face is a see-through surface the room passes and a
      // page without its table (null, or every byte UNKNOWN) stops on.
      expect(matches.length, `candidate A: a see-through polygon on ${name(f)} that the room passes and a tableless page keeps`).toBeGreaterThan(0);
    }, 120_000);
  }
});
