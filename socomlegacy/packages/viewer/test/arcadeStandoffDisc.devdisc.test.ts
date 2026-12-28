// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { groundGrid, groundPolygons, probeLiftOf, Walker } from '../src/mover';
import { simMapFromBytes } from '../src/simMap';
import { Traversal } from '../src/traversal';
import type { Stance } from '../src/walk';

/**
 * CAMERA C1's step 2 (the camera deep dive for v0.4.41, section 5; LATER 2248 / 2249): a MEASUREMENT, no behaviour change.
 * Can today's port stand at the see-through poses? The port's arcade test pose (`cameraThinPost.test.ts`, research 90
 * s10) has the feet at x 1356.4, 3.52 u off Crossroads' arcade west leg (b1_wc05, the face x = 1359.92, walkable side the
 * lesser x), and its north pose at z 1720.6, 3.48 u off the north leg (z = 1724.08, walkable side the lesser z). The
 * original, captured (CAM-SEETHROUGH-r0004, r0004 on PCSX2, MP72, unscored, unreviewed: the record's reading.md, "What the
 * original does" 1), stops the feet 5.6-5.8 u off the west face (x 1354.11-1354.31, running or walk-strafing) and 5.92 u
 * off the north face (z 1718.16); by reading the body's wall segments reach 5.39 at rest (`FUN_0054aa30` D:L415166, the
 * deep dive section 4.1; the band of `standoffBand.test.ts`: the first hit, anywhere in [5.39, 5.39 + one frame's move)).
 *
 * This walks the port's own Walker (with its Traversal, as the page's) into both faces from a sweep of starts, standing,
 * crouched and prone, straight in, strafing in, and sliding in at 30 and 60 degrees off the normal, at full stick and at
 * half stick, and PRINTS the feet's distance from each face's plane: the rest, and the least while sliding. It asserts
 * them as recorded at this head (the numbers are the finding, the assertions only pin them so a mover change shows), and
 * asserts the one thing the case turns on: whether any reachable stand is at the test pose's 3.5. Dev-disc: skipped
 * without SOCOM_DISC (a skip is not a pass).
 */
const DISC = process.env.SOCOM_DISC;
const HAVE = !!DISC && existsSync(resolve(DISC, 'RUN/MP72.ZDB'));
const FLOOR_Y = 42.5;
/** The two arcade faces (research 90 s10; the capture's reading.md, spot 2). `into` is the walk's direction into the face. */
const FACES = {
  west: { plane: 1359.92, axis: 0 as const, into: [1, 0] as const, along: [0, 1] as const, at: [1354.11, 1795] as const, span: [1740, 1820] as const },
  north: { plane: 1724.08, axis: 2 as const, into: [0, 1] as const, along: [1, 0] as const, at: [1450, 1718.16] as const, span: [1380, 1460] as const },
};
type FaceName = keyof typeof FACES;
/** The original's numbers: captured (CAM-SEETHROUGH-r0004) and read (`FUN_0054aa30` D:L415166). */
const CAPTURED: Record<FaceName, readonly [number, number]> = { west: [5.61, 5.81], north: [5.92, 5.92] };
const READ_REST = 5.39;
/** The port's arcade test pose's distance (research 90 s10's spot, `cameraThinPost.test.ts`). */
const TEST_POSE = 3.5;

interface Run { face: FaceName; stance: Stance; how: string; stick: number; start: number; rest: number; least: number; along: number }

function walkInto(grid: ReturnType<typeof groundGrid>, polys: ReturnType<typeof groundPolygons>, faceName: FaceName,
  stance: Stance, how: 'forward' | 'strafe' | 'slide30' | 'slide60', stick: number, start: number): Run {
  const f = FACES[faceName];
  // the travel direction in x, z: into the face, or into it at an angle off the normal (sliding along it)
  const angle = how === 'slide30' ? 30 : how === 'slide60' ? 60 : 0;
  const c = Math.cos((angle * Math.PI) / 180), s = Math.sin((angle * Math.PI) / 180);
  const dx = f.into[0] * c + f.along[0] * s, dz = f.into[1] * c + f.along[1] * s;
  // start `start` off the plane on the walkable side; a slide starts back along the face so it meets it at the span's
  // low end, and is measured only while its feet are over the face's span (past it the leg ends)
  const slide = how.startsWith('slide');
  const meet = slide ? f.span[0] : (f.axis === 0 ? f.at[1] : f.at[0]);
  const back = slide ? (start * s) / Math.max(c, 1e-6) : 0;
  const sx = f.axis === 0 ? f.plane - start : meet - back;
  const sz = f.axis === 2 ? f.plane - start : meet - back;
  const w = new Walker(grid);
  w.driver = new Traversal(grid, polys);
  w.stance = stance;
  expect(w.place(sx, FLOOR_Y + probeLiftOf(stance), sz), `${faceName} place ${sx},${sz}`).toBe(true);
  // forward = -(sin yaw, cos yaw); strafe right = (cos yaw, -sin yaw) (`standoffBand.test.ts`)
  const yaw = how === 'strafe' ? Math.atan2(-dz, dx) : Math.atan2(-dx, -dz);
  w.state.yaw = (yaw * 180) / Math.PI;
  const input = how === 'strafe' ? { forward: 0, right: stick, boost: false } : { forward: stick, right: 0, boost: false };
  const dist = (): number => f.plane - (f.axis === 0 ? w.state.x : w.state.z);
  const alongNow = (): number => (f.axis === 0 ? w.state.z : w.state.x);
  let least = Infinity, touched = false;
  for (let i = 0; i < 240; i++) {
    w.tick(input);
    if (slide && alongNow() > f.span[1]) break;
    const d = dist();
    if (d < start - 0.5) touched = true;
    if (touched && alongNow() >= f.span[0] - 2) least = Math.min(least, d);
  }
  const along = f.axis === 0 ? w.state.z : w.state.x;
  return { face: faceName, stance, how, stick, start, rest: dist(), least, along };
}

describe.skipIf(!HAVE)(`can the port stand at the arcade see-through poses? (CAMERA C1 step 2; MP72${HAVE ? '' : ', SOCOM_DISC absent'})`, () => {
  let grid: ReturnType<typeof groundGrid>, polys: ReturnType<typeof groundPolygons>;
  beforeAll(() => {
    const map = simMapFromBytes(new Uint8Array(readFileSync(resolve(DISC!, 'RUN/MP72.ZDB'))), 'RUN/MP72.ZDB');
    grid = groundGrid(map.ground!);
    polys = groundPolygons(map.ground!);
  });

  it('prints the feet\'s rest from both arcade faces, standing, crouched and prone, straight, strafing and sliding', { timeout: 300_000 }, () => {
    const runs: Run[] = [];
    // 0.3 u apart: across one frame's move; prone from farther back (its crawl's head line stops it farther off a face)
    const startsOf = (stance: Stance): number[] => Array.from({ length: 8 }, (_, i) => (stance === 'prone' ? 24 : 12) + i * 0.3);
    for (const face of ['west', 'north'] as const) {
      for (const stance of ['stand', 'crouch', 'prone'] as const) {
        // prone: straight and strafing only (a prone slide from 24 back along the leg meets the arcade's other faces first)
        for (const how of (stance === 'prone' ? ['forward', 'strafe'] : ['forward', 'strafe', 'slide30', 'slide60']) as ('forward' | 'strafe' | 'slide30' | 'slide60')[]) {
          for (const stick of [1, 0.5]) {
            for (const start of startsOf(stance)) runs.push(walkInto(grid, polys, face, stance, how, stick, start));
          }
        }
      }
    }
    const lines: string[] = [];
    const groups = new Map<string, Run[]>();
    for (const r of runs) {
      const key = `${r.face} ${r.stance} ${r.how} stick ${r.stick}`;
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    for (const [key, rs] of groups) {
      const rest = rs.map((r) => r.rest), least = rs.map((r) => r.least);
      lines.push(`${key}: rest ${Math.min(...rest).toFixed(3)}-${Math.max(...rest).toFixed(3)}, least ${Math.min(...least).toFixed(3)}`
        + ` (n ${rs.length}; along ${Math.min(...rs.map((r) => r.along)).toFixed(1)}-${Math.max(...rs.map((r) => r.along)).toFixed(1)})`);
    }
    const all = runs.map((r) => r.least).filter(Number.isFinite);
    const summary = `ARCADE-STANDOFF least over all ${runs.length} runs ${Math.min(...all).toFixed(3)}; captured west ${CAPTURED.west.join('-')}`
      + ` north ${CAPTURED.north.join('-')}; read ${READ_REST}; the port's test pose ${TEST_POSE}`;
    console.log(`${summary}\n${lines.join('\n')}`);
    // standing and crouched, every run reached the face (a run that never touched has least Infinity); prone, a run that
    // did not move is said (the half-stick prone strafe is under its band) and not counted as a stand
    for (const r of runs.filter((x) => x.stance !== 'prone')) expect(Number.isFinite(r.least), `${r.face} ${r.stance} ${r.how} ${r.stick} from ${r.start}: touched`).toBe(true);
    // the slides stayed on the face's extent, so the distance is to that face
    for (const r of runs) {
      expect(r.along, `${r.face} ${r.how} along`).toBeGreaterThan(FACES[r.face].span[0] - 40);
      expect(r.along, `${r.face} ${r.how} along`).toBeLessThan(FACES[r.face].span[1] + 5);
    }
    // as recorded at this head: standing and crouched, never nearer than the read 5.39 (the band's floor; least seen 5.392);
    // prone strafing, 5.008-5.175 (under 5.39: the prone body's own segments, not this case's); prone crawling, ~16
    for (const r of runs.filter((x) => x.stance !== 'prone')) expect(r.least, `${r.face} ${r.stance} ${r.how} ${r.stick} from ${r.start}`).toBeGreaterThanOrEqual(READ_REST - 0.005);
    for (const r of runs.filter((x) => x.stance === 'prone' && Number.isFinite(x.least))) expect(r.least).toBeGreaterThan(5);
    // THE CASE (deep dive section 5, step 2): no reachable stand at the test pose's 3.5, in any stance
    for (const r of runs.filter((x) => Number.isFinite(x.least))) expect(r.least, `${r.face} ${r.stance} ${r.how} ${r.stick} from ${r.start}`).toBeGreaterThan(TEST_POSE + 0.5);
  });
});
