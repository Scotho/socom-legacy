// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildGrid, findLadders, polygonNormal, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { simMapFromBytes } from '../src/simMap';
import { clipsFromPack, motionTableFromArchive, type MotionTable } from '../src/motionTable';
import { groundPolygons, Walker, type WalkInput } from '../src/walk';
import { CLIMB_NO_INTERRUPT, Traversal, TRAVERSAL_CLIPS } from '../src/traversal';
import { CLIMBABLE } from '../src/climb';

/**
 * CanStartAction kind 1 at r0004 on the dev disc (research 86 s4.1, "r0004's kind 1"; reading, pending review; the
 * synthetic pins are peekClimbBlends.test.ts, which say the read). r0004 refuses the peek under the six climb blends
 * (D4:L510728-510741) and the ladder's own (r4 0x554630(actor, 1, 1, 1), D4:L510704); the port refuses it because each
 * is a `Traversal` move `step` runs before `leanTick`. Here with the disc's own data:
 * 1. the six climbs and the ladder's moves on synthetic geometry with the disc's clips (`RUN/MOTION_P.ZAR`) and their
 *    `motion.rdr` rows (`RUN/READERC.ZAR`): their real lengths and `NoInterrupt`;
 * 2. on Frostfire (`RUN/MP2.ZDB`): every climbable face the walk reaches from in front of it, and every ladder mounted
 *    from its foot and climbed to its head, with the disc's clips -- the lean held from the push, peeking on no tick of
 *    a climb or ladder clip; the held lean peeks after at least one of the moves (the lean is live on the map: a real
 *    wall beside the body can refuse the side ray, so not every end can peek).
 * `SOCOM_DISC` (or `<SOCOM_PC_ROOT>/game/disc`); skipped -- and said so -- without it. Simulation track.
 */

const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '';
const RUN = DISC ? join(DISC, 'RUN') : '';
const NEED = ['MOTION_P.ZAR', 'READERC.ZAR', 'MP2.ZDB'];
const HAVE = RUN !== '' && NEED.every((f) => existsSync(join(RUN, f)));
const SKIP = HAVE ? '' : ' (no dev disc: SOCOM_DISC / SOCOM_PC_ROOT unset or incomplete; SKIPPED)';

const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };

/** The disc's traversal clips and their `motion.rdr` rows, read once. */
let disc: { clips: ReturnType<typeof clipsFromPack>; table: MotionTable | null } | null = null;
const discClips = (): NonNullable<typeof disc> => (disc ??= {
  clips: clipsFromPack(new Uint8Array(readFileSync(join(RUN, 'MOTION_P.ZAR'))), TRAVERSAL_CLIPS),
  table: motionTableFromArchive(new Uint8Array(readFileSync(join(RUN, 'READERC.ZAR')))),
});

function mover(grid: Grid, polys: readonly WorldPoly[]): { w: Walker; t: Traversal } {
  const w = new Walker(grid), t = new Traversal(grid, polys);
  const d = discClips();
  t.setClips(d.clips, d.table);
  w.driver = t;
  return { w, t };
}

const CLIMB_CLIPS = new Set(['seal_climbcrate', 'seal_climb_medium', 'seal_stand2hang', 'seal_climb_over', 'seal_step_up', 'seal_stand2ladder']);
const LADDER_CLIPS = new Set(['seal_stand2ladder', 'seal_climbladder', 'seal_climboffladder', 'seal_ladder2slide', 'seal_ladderslide', 'seal_ladderslide_land']);

interface Seen { on: number; pastNoInterrupt: number; peeked: number }

/** The lean held right with `input` until `until`: the ticks a clip of `on` played, past its NoInterrupt, and peeking. */
function holdLean(w: Walker, t: Traversal, on: ReadonlySet<string>, input: WalkInput, until: () => boolean, max = 3000): Seen {
  const seen: Seen = { on: 0, pastNoInterrupt: 0, peeked: 0 };
  t.lean(1);
  for (let i = 0; i < max && !until(); i++) {
    w.tick(input);
    const c = t.clip();
    if (!c || !on.has(c.clip)) continue;
    seen.on++;
    const ni = CLIMB_NO_INTERRUPT[c.clip];
    if (ni !== undefined && c.phase > ni) seen.pastNoInterrupt++;
    if (t.peeking() !== 0) seen.peeked++;
  }
  return seen;
}

function peeksAfter(w: Walker, t: Traversal, max = 30): boolean {
  for (let i = 0; i < max; i++) { w.tick(STILL); if (t.peeking() !== 0) return true; }
  return false;
}

// ---- 1. the disc's clips on synthetic geometry ----------------------------------------------------------------------

const quad = (pts: number[], ditype: number, appflags = 0, path = 'worldmodel/q'): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags, points: Float32Array.from(pts),
});
const floor = (x0: number, z0: number, x1: number, z1: number, y: number): WorldPoly => quad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], 3);
function world(polys: WorldPoly[]): Grid {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}
function box(x0: number, z0: number, x1: number, z1: number, h: number, appflags: number, top = true): WorldPoly[] {
  return [
    quad([x0, 0, z1, x1, 0, z1, x1, h, z1, x0, h, z1], 2, appflags),
    quad([x0, 0, z0, x1, 0, z0, x1, h, z0, x0, h, z0], 2, appflags),
    quad([x0, 0, z0, x0, 0, z1, x0, h, z1, x0, h, z0], 2, appflags),
    quad([x1, 0, z0, x1, 0, z1, x1, h, z1, x1, h, z0], 2, appflags),
    ...(top ? [floor(x0, z0, x1, z1, h)] : []),
  ];
}

describe.skipIf(!HAVE)(`r0004 CanStartAction kind 1 with the disc's clips (MOTION_P.ZAR, motion.rdr)${SKIP}`, () => {
  it.each([
    ['Climb crate', 'seal_climbcrate', 12, 4, 'low'],
    ['Climb medium', 'seal_climb_medium', 27, 1, 'med'],
    ['Climb over', 'seal_climb_over', 10, 5, 'over'],
  ] as const)('%s: no peek for the whole clip, past its NoInterrupt; the held lean peeks once it is over', (_n, clip, h, app, kind) => {
    const polys = [floor(-100, -100, 100, 100, 0), ...(kind === 'over' ? box(-10, -2, 10, 0, h, app, false) : box(-10, -30, 10, 0, h, app))];
    const { w, t } = mover(world(polys), polys);
    w.place(0, 10, 12); w.state.yaw = 0;
    for (let i = 0; i < 200 && t.climbPrompt()?.kind !== kind; i++) w.tick(FORWARD);
    expect(t.climbPrompt()?.kind).toBe(kind);
    t.action();
    w.tick(STILL);
    expect(t.state()).toMatchObject({ kind: 'climb', clip });
    const seen = holdLean(w, t, CLIMB_CLIPS, STILL, () => t.state().kind === 'none');
    expect(seen.on).toBeGreaterThan(0);
    expect(seen.pastNoInterrupt).toBeGreaterThan(0);
    expect(seen.peeked).toBe(0);
    expect(peeksAfter(w, t)).toBe(true);
  });

  it('Step up, then Stand -> Hang and the hang: no peek for either clip, past their NoInterrupt, nor in the hang', () => {
    const step = [floor(-100, -100, 100, 100, 0), ...box(-10, -30, 10, 0, 8, 4)];
    const a = mover(world(step), step);
    a.w.place(0, 10, 12); a.w.state.yaw = 0;
    for (let i = 0; i < 200 && a.w.storedContact() === null; i++) a.w.tick(FORWARD);
    a.w.tick(STILL);
    expect(a.t.state()).toMatchObject({ kind: 'climb', clip: 'seal_step_up' });
    const s1 = holdLean(a.w, a.t, CLIMB_CLIPS, STILL, () => a.t.state().kind === 'none');
    expect([s1.on > 0, s1.pastNoInterrupt > 0, s1.peeked]).toEqual([true, true, 0]);
    expect(peeksAfter(a.w, a.t)).toBe(true);

    const high = [floor(-100, -100, 100, 100, 0), ...box(-10, -30, 10, 0, 30, 1)];
    const b = mover(world(high), high);
    b.w.place(0, 10, 12); b.w.state.yaw = 0;
    for (let i = 0; i < 200 && b.t.climbPrompt()?.kind !== 'high'; i++) b.w.tick(FORWARD);
    b.t.action();
    b.w.tick(STILL);
    const s2 = holdLean(b.w, b.t, CLIMB_CLIPS, STILL, () => b.t.state().kind === 'hang');
    expect([s2.on > 0, s2.pastNoInterrupt > 0, s2.peeked]).toEqual([true, true, 0]);
    const s3 = holdLean(b.w, b.t, new Set(['seal_hang']), STILL, () => false, 60);
    expect([s3.on > 0, s3.peeked]).toEqual([true, 0]);
  });
});

// ---- 2. Frostfire (MP2): its climbable faces and its ladders -----------------------------------------------------------

describe.skipIf(!HAVE)(`r0004 CanStartAction kind 1 on Frostfire (MP2), the disc's clips${SKIP}`, () => {
  const load = (): { grid: Grid; polys: WorldPoly[] } => {
    const sim = simMapFromBytes(new Uint8Array(readFileSync(join(RUN, 'MP2.ZDB'))), 'RUN/MP2.ZDB');
    return { grid: sim.grid, polys: groundPolygons(sim.ground) };
  };

  it('every climb the walk reaches in front of a climbable face: no peek mid-clip; the held lean peeks after some', () => {
    const { grid, polys } = load();
    const kinds = new Map<string, number>();
    let climbs = 0, onTicks = 0, past = 0, peeked = 0, after = 0, tried = 0;
    for (const p of polys) {
      if (!CLIMBABLE.has(p.appflags ?? 0)) continue;
      const n = polygonNormal(p.points);
      if (!n || Math.hypot(n[0], n[2]) < 0.7) continue;
      const pts = p.points, cnt = pts.length / 3;
      let cx = 0, cz = 0, bottom = Infinity;
      for (let i = 0; i < cnt; i++) { cx += pts[i * 3]!; cz += pts[i * 3 + 2]!; bottom = Math.min(bottom, pts[i * 3 + 1]!); }
      cx /= cnt; cz /= cnt;
      const hl = Math.hypot(n[0], n[2]), nx = n[0] / hl, nz = n[2] / hl;
      for (const sign of [1, -1]) {
        if (tried >= 400) break;
        const { w, t } = mover(grid, polys);
        if (!w.place(cx + sign * nx * 10, bottom + 2, cz + sign * nz * 10)) continue;
        tried++;
        w.state.yaw = Math.atan2(sign * nx, sign * nz) * 180 / Math.PI;   // facing the face
        for (let i = 0; i < 60 && t.climbPrompt() === null && t.state().kind === 'none'; i++) w.tick(FORWARD);
        if (t.state().kind === 'none') {
          const k = t.climbPrompt()?.kind;
          if (!k || k === 'ladder') continue;
          t.action();
          w.tick(STILL);
        }
        if (t.state().kind !== 'climb') continue;
        climbs++;
        const clip = t.state().clip ?? '?';
        kinds.set(clip, (kinds.get(clip) ?? 0) + 1);
        const seen = holdLean(w, t, CLIMB_CLIPS, STILL, () => t.state().kind !== 'climb', 600);
        onTicks += seen.on; past += seen.pastNoInterrupt; peeked += seen.peeked;
        if (t.state().kind === 'none' && peeksAfter(w, t)) after++;
        t.lean(0);
      }
    }
    console.log(`MP2 climbs: ${climbs} of ${tried} tries (${[...kinds].map(([c, k]) => `${c} ${k}`).join(', ')}); ` +
      `ticks on a climb clip ${onTicks}, past NoInterrupt ${past}, peeking ${peeked}; peeked after ${after}`);
    expect(climbs).toBeGreaterThan(0);
    expect(past).toBeGreaterThan(0);
    expect(peeked).toBe(0);
    expect(after).toBeGreaterThan(0);
  });

  it('every ladder mounted from its foot and climbed off at its head: no peek on any ladder clip; the held lean peeks after some', () => {
    const { grid, polys } = load();
    let mounted = 0, onTicks = 0, peeked = 0, after = 0;
    const ladders = findLadders(polys, grid);
    expect(ladders.length).toBeGreaterThan(0);
    for (const l of ladders) {
      const { w, t } = mover(grid, polys);
      if (!w.place(l.x + l.nx * 15, l.bottom + 1, l.z + l.nz * 15)) continue;
      w.state.yaw = Math.atan2(l.nx, l.nz) * 180 / Math.PI;
      for (let i = 0; i < 600 && t.climbPrompt()?.kind !== 'ladder'; i++) w.tick(FORWARD);
      if (t.climbPrompt()?.kind !== 'ladder') continue;
      t.action();
      w.tick(STILL);
      if (t.state().kind !== 'ladderMount') continue;
      mounted++;
      const seen = holdLean(w, t, LADDER_CLIPS, FORWARD, () => t.state().kind === 'none', 4000);
      onTicks += seen.on; peeked += seen.peeked;
      if (t.state().kind === 'none' && peeksAfter(w, t)) after++;
    }
    console.log(`MP2 ladders: ${mounted} of ${ladders.length} mounted; ticks on a ladder clip ${onTicks}, peeking ${peeked}; peeked after ${after}`);
    expect(mounted).toBeGreaterThan(0);
    expect(onTicks).toBeGreaterThan(0);
    expect(peeked).toBe(0);
    expect(after).toBeGreaterThan(0);
  });
});
