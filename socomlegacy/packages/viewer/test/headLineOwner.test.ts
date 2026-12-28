// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { buildGrid, polygonNormal, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import {
  groundPolygons, throttleFrameEnds, WALL_HEAD_LINE_OWNER, Walker, type HeadLineOwner, type Stance, type WallHit,
} from '../src/mover';
import { Traversal } from '../src/traversal';
import { loadSimMap, simClipsFromBytes } from '../src/simMap';
import { fixture } from '../../archive/test/fixtures';

/**
 * H110 (HUMAN_TASKS H110; research 217 s2.2a): the head line, under the owner's switch `WALL_HEAD_LINE_OWNER`.
 *
 * The original's controlled body casts ONE segment at the head as posed + 2 (r0001 `FUN_0054aa30` D:L415437-415537;
 * r0004's twin 0x0054f700 has no decompiled body, D4:L454785-454786). Its END has two arms (D:L415471-415483): along the
 * travel, or -- the frame still or forward, and the body raised (D:L415476-415478), prone, or in 0x11 / 0x13 / 0x19
 * (D:L415480-415482) -- along the facing by 1.1 x the firepoint's forward part (D:L415472; `HEAD_LINE_MUZZLE_READING`).
 * The owner answered the row on 2026-12-13 (R2503): "DROP THE HEAD LINE (the head-height wall check; prone stops at stairs
 * and kerbs)". The row he answered did not say the same line's muzzle arm holds a body off a wall (three captured
 * stand-offs), so the main controller put the choice back to him with three values, and until his word the switch
 * ships the original's:
 * - `'cast'`: the line whole, as the original (and as before H110);
 * - `'dropped'`: no head segment at all -- his words taken literally;
 * - `'stand-off-only'`: the segment cast only when its end takes the muzzle arm -- the split is the original's own test.
 * Each value below is run through the walker's test-only seam (`Walker.headLineHold`; null in every walker the page and
 * the room make, the constant deciding), and each case says what it keeps and what it breaks.
 *
 * NOT THE HEAD LINE'S, under any value: prone's stops at kerbs over 3 and at stairs. They are prone's LOW line's, at the
 * feet + 3.0 (the prone size class's height 6.0 x 0.5, D:L415231-415233; `WALL_PROBE_READING`, PF-16) -- the row's
 * other option ("put the prone foot back at 6"), which was not chosen. The controls below pin them alike in all three.
 *
 * The walkers run on the LOADED clips, as the room installs them (match `room.ts` `newSim`: the clips' roots on the
 * walker, the clips and their table on its traversal), so a number is the page's and the room's, not the mean-travel
 * fallback's. Synthetic walls (the helpers of `wallProbes.test.ts`); one dev-disc case (MP72's warehouse doorway,
 * `crouchRunHeadLineDisc.test.ts`'s spot) that skips, said so, without the disc.
 */

const PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const SIM = PACK ? simClipsFromBytes(PACK, READERC) : null;
const CLIPS = SIM ? '' : ' (test-fixtures/RUN/MOTION_P.ZAR absent: skipped)';
const OWNERS: readonly HeadLineOwner[] = ['cast', 'dropped', 'stand-off-only'];

function floor(minX: number, minZ: number, maxX: number, maxZ: number, y: number): WorldPoly {
  return {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([minX, y, minZ, maxX, y, minZ, maxX, y, maxZ, minX, y, maxZ]),
  };
}
/** A vertical face across z at `x`, from y0 to y1, facing -x (toward a body coming +x) (`m_ditype` 2). */
function wallX(x: number, z0: number, z1: number, y0: number, y1: number): WorldPoly {
  return {
    modelName: 'worldmodel', path: 'worldmodel/wall', region: 0, ditype: 2, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([x, y0, z0, x, y0, z1, x, y1, z1, x, y1, z0]),
  };
}
/** A roof at `y` facing down (the jump's up ray enters it from its front; `jumpPosedHead.test.ts`'s). */
function roof(y: number): WorldPoly {
  return {
    modelName: 'worldmodel', path: 'worldmodel/roof', region: 0, ditype: 2, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-190, y, -190, 190, y, -190, 190, y, 190, -190, y, 190]),
  };
}
function world(polys: WorldPoly[]): Grid {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}
/** A walker over `polys` with the room's install of the loaded clips (`room.ts` `newSim`) and the head line `owner`. */
function walker(polys: WorldPoly[], owner: HeadLineOwner): Walker {
  const grid = world(polys);
  const w = new Walker(grid);
  const t = new Traversal(grid, polys);
  t.setClips(SIM!.clips, SIM!.table);
  w.driver = t;
  w.actionRoots = SIM!.roots;
  w.headLineHold = owner;
  return w;
}
const WALL = 50;
/** The face across the way at x 50, from `y0` to `y1` over the floor at 0. */
const across = (y0: number, y1: number): WorldPoly[] => [floor(-200, -200, 200, 200, 0), wallX(WALL, -150, 150, y0, y1)];
/** The yaw that faces +x (the camera looks down its own -z). */
const EAST = 270;

/** What a drive left: the walker, every hit the walk recorded, and its largest move over two ticks (a game frame). */
interface Drive { w: Walker; hits: WallHit[]; frame: number; crouchRun: boolean }
/** A body in `stance` from (0, 0) toward +x at the stick `push` for `ticks`. */
function drive(polys: WorldPoly[], owner: HeadLineOwner, stance: Stance, push: number, ticks = 600): Drive {
  const w = walker(polys, owner);
  expect(w.place(0, 40, 0)).toBe(true);
  w.stance = stance;
  w.state.yaw = EAST;
  const hits: WallHit[] = [], at: number[] = [];
  let frame = 0, crouchRun = false;
  for (let i = 0; i < ticks; i++) {
    w.tick({ forward: push, right: 0, boost: false });
    hits.push(...w.wallHits());
    if (w.stance === 'crouch' && w.posture === 'stand') crouchRun = true;
    at.push(w.state.x);
    if (at.length > 3) at.shift();
    if (at.length === 3) frame = Math.max(frame, Math.abs(at[2]! - at[0]!));
  }
  return { w, hits, frame, crouchRun };
}
const headRecords = (d: Drive): number => d.hits.filter((h) => h.line === 1).length;
/** The low lines' reach ahead (SEGMENT_BODY_READING: the centre 1.1 x 1.4 r). */
const STAND_CENTRE = 1.1 * 1.4 * 3.5, PRONE_CENTRE = 1.1 * 1.4 * 8;
/** The prone head line's end along the facing, 1.1 x the prone firepoint's forward 14.49 (`HEAD_LINE_MUZZLE_READING`). */
const PRONE_MUZZLE = 1.1 * 14.49;
/** Stopped between `reach` and `reach` plus one of its own game frame's moves short of the face at x 50. */
const stoppedAt = (d: Drive, reach: number, label: string): void => {
  const off = WALL - d.w.state.x, slack = d.frame + 0.01;
  expect(d.frame, `${label}: the walk moved`).toBeGreaterThan(0.05);
  expect(off, `${label}: stopped ${off.toFixed(3)} off: reach ${reach.toFixed(3)}`).toBeGreaterThan(reach - 1e-6);
  expect(off, `${label}: stopped ${off.toFixed(3)} off: reach ${reach.toFixed(3)} + its frame's move ${slack.toFixed(3)}`).toBeLessThan(reach + slack);
};

describe('H110: the switch', () => {
  it('ships the original\'s line ("cast") until the owner chooses; a walker\'s test-only seam is null, the constant deciding', () => {
    expect(WALL_HEAD_LINE_OWNER).toBe('cast');
    expect(new Walker(world(across(0, 30))).headLineHold).toBeNull();
  });

  it('the seam is a test\'s: no source in packages/*/src names `headLineHold` but the walker\'s own file', () => {
    const packages = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
    const named: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|js|mjs)$/.test(name) && readFileSync(p, 'utf8').includes('headLineHold')) named.push(relative(packages, p).replace(/\\/g, '/'));
      }
    };
    for (const pkg of readdirSync(packages)) if (existsSync(join(packages, pkg, 'src'))) walk(join(packages, pkg, 'src'));
    expect(named).toEqual(['viewer/src/mover.ts']);
  });

  it('the faces are wound toward the walker (met from the front, research 281 s4.3)', () => {
    expect(Math.sign(polygonNormal(wallX(WALL, -150, 150, 0, 30).points)![0])).toBe(-1);
  });
});

describe.skipIf(!SIM)(`H110: what each value does, on the loaded clips${CLIPS}`, () => {
  // The part the row asked about: lintels. 'cast' (the original) stops at them; the other two walk under.
  it('a lintel from 10 to 30, standing at the stick 0.3 and 1 (the head line 18.7 walking, 17.76 running): cast stops, dropped and stand-off-only walk under', () => {
    for (const push of [0.3, 1]) {
      for (const owner of OWNERS) {
        const d = drive(across(10, 30), owner, 'stand', push);
        if (owner === 'cast') {
          expect(d.w.state.x, `${owner}, the stick ${push}`).toBeLessThan(WALL);
          expect(headRecords(d), `${owner}, the stick ${push}: head-line records`).toBeGreaterThan(0);
        } else {
          expect(d.w.state.x, `${owner}, the stick ${push}`).toBeGreaterThan(WALL + 10);
          expect(headRecords(d), `${owner}, the stick ${push}: head-line records`).toBe(0);
        }
      }
    }
  });

  it('a lintel from 7 to 30, crouch-walking (the head line 15.12): cast stops, the other two walk under', () => {
    for (const owner of OWNERS) {
      const x = drive(across(7, 30), owner, 'crouch', 0.5).w.state.x;
      if (owner === 'cast') expect(x, owner).toBeLessThan(WALL);
      else expect(x, owner).toBeGreaterThan(WALL + 10);
    }
  });

  it('a lintel at 13, crouch-RUNNING (the posture stand under the crouch word; the running head + 2, 17.76): cast stops, the other two run under', () => {
    for (const owner of OWNERS) {
      const d = drive(across(13, 40), owner, 'crouch', 1);
      expect(d.crouchRun, `${owner}: a crouch run`).toBe(true);
      if (owner === 'cast') expect(d.w.state.x, owner).toBeLessThan(WALL);
      else expect(d.w.state.x, owner).toBeGreaterThan(WALL + 10);
    }
  });

  it('a bar from 5 to 7, prone (the crawl\'s head line 6.996, on its muzzle arm): cast and stand-off-only stop, dropped crawls under', () => {
    for (const owner of OWNERS) {
      const x = drive(across(5, 7), owner, 'prone', 1, 900).w.state.x;
      if (owner === 'dropped') expect(x, owner).toBeGreaterThan(WALL + 10);
      else expect(x, owner).toBeLessThan(WALL);
    }
  });

  // The part the row did not tell him about: the muzzle arm's stand-offs, captured on the original.
  it('prone into a wall from the floor (captured 16.04, r0004 house2): cast and stand-off-only stop on the muzzle arm 15.94 off; dropped on the centre 12.32 off, breaking the capture', () => {
    const at: Record<string, number> = {};
    for (const owner of OWNERS) {
      const d = drive(across(0, 30), owner, 'prone', 1, 900);
      at[owner] = d.w.state.x;
      expect(d.hits.length, `${owner}: the walk met the wall`).toBeGreaterThan(0);
      if (owner === 'dropped') {
        stoppedAt(d, PRONE_CENTRE, owner);
        expect(headRecords(d), `${owner}: head-line records`).toBe(0);
      } else {
        stoppedAt(d, PRONE_MUZZLE, owner);
        expect(headRecords(d), `${owner}: head-line records`).toBeGreaterThan(0);
      }
    }
    expect(at['stand-off-only'], 'stand-off-only keeps the original\'s stop to the digit').toBe(at.cast);
  });

  it('a crouch run let go against a wall (captured 5.85 -> 12.88, r0004 house2; LATER 678\'s SEPARATE script): cast and stand-off-only push it out alike; dropped does not push, breaking the capture', () => {
    const CAPTURE_END = 12.88, CAPTURE_START = 5425 - 5395.45;
    const ms = (t: number): number => Math.round(t * 60 / 1000);
    const STILL = { forward: 0, right: 0, boost: false }, FORWARD = { forward: 1, right: 0, boost: false };
    const run = (owner: HeadLineOwner) => {
      const w = walker(across(0, 40), owner);
      w.stanceSeparate = true;                                      // the release is built in SEPARATE on this base (OT.R93)
      expect(w.place(WALL - CAPTURE_START, 1, 0)).toBe(true);
      let seq = 2;
      const tick = w.tick.bind(w);
      w.tick = (input, dt) => { w.commandSeq = seq++; tick(input, dt); };
      w.state.yaw = EAST;
      for (let i = 0; i < ms(500); i++) w.tick(STILL);
      w.changeStance('crouch');
      for (let i = ms(500); i < ms(1600); i++) w.tick(STILL);
      expect(throttleFrameEnds(seq - 1), `${owner}: the press starts a game frame`).toBe(true);
      for (let i = ms(1600); i < ms(6600); i++) w.tick(FORWARD);
      expect(w.posture, `${owner}: the crouch run stands and runs`).toBe('stand');
      const rest = WALL - w.state.x;
      let standToCrouch = false, step = 0, prev = rest;
      const trace: number[] = [];
      for (let i = 0; i < 60; i++) {
        w.tick(STILL);
        if (w.action?.name === 'standToCrouch') standToCrouch = true;
        const off = WALL - w.state.x;
        step = Math.max(step, off - prev);
        prev = off;
        trace.push(off);
      }
      expect(standToCrouch, `${owner}: the release plays Stand -> Crouch (0x11)`).toBe(true);
      return { rest, step, end: WALL - w.state.x, trace };
    };
    const cast = run('cast'), soo = run('stand-off-only'), dropped = run('dropped');
    expect(Math.abs(cast.end - CAPTURE_END), `cast ends ${cast.end.toFixed(3)} off`).toBeLessThan(1);
    expect(cast.step, 'cast: a push of more than 3 in one tick').toBeGreaterThan(3);
    expect(soo, 'stand-off-only keeps the release, tick for tick').toEqual(cast);
    expect(dropped.rest, 'the same rest: the run is the low lines\'').toBe(cast.rest);
    expect(dropped.step, `dropped: the largest outward move of a tick ${dropped.step.toFixed(3)}`).toBeLessThan(1);
    expect(dropped.end, `dropped ends ${dropped.end.toFixed(3)} off`).toBeLessThan(CAPTURE_END - 3);
  });

  it('a still body standing 2 in front of a lintel face from 10 to 30: cast puts it out (the travel arm\'s segment and the disc at the head); dropped and stand-off-only leave it where it stands', () => {
    for (const owner of OWNERS) {
      const w = walker(across(10, 30), owner);
      expect(w.place(WALL - 2, 1, 0)).toBe(true);
      w.state.yaw = EAST;
      const x0 = w.state.x;
      for (let i = 0; i < 60; i++) w.tick({ forward: 0, right: 0, boost: false });
      if (owner === 'cast') expect(x0 - w.state.x, `${owner}: put out from the face`).toBeGreaterThan(0.5);
      else expect(w.state.x, owner).toBe(x0);
    }
  });

  // Unchanged by every value.
  it('control: the jump\'s ray reads the posed head whatever the line (`jumpClear`): a roof at 37 refuses a standing jump, one at 38.5 does not', () => {
    for (const owner of OWNERS) {
      for (const [h, clear] of [[37, false], [38.5, true]] as const) {
        const w = walker([floor(-190, -190, 190, 190, 0), roof(h)], owner);
        expect(w.place(0, 1, 0)).toBe(true);
        for (let i = 0; i < 30; i++) w.tick({ forward: 0, right: 0, boost: false });
        expect(w.jumpClear(), `${owner}, a roof at ${h}`).toBe(clear);
      }
    }
  });

  it('control: a wall from the floor stops a standing run at the centre\'s reach in all three, to the digit (none of the three takes the raise arm: it is \'raised\'\'s alone, `HEAD_LINE_RAISED_ARM_READING`)', () => {
    const at = OWNERS.map((owner) => {
      const d = drive(across(0, 30), owner, 'stand', 1);
      stoppedAt(d, STAND_CENTRE, owner);
      return d.w.state.x;
    });
    expect(new Set(at).size, at.join(', ')).toBe(1);
  });

  it('control: prone stops at a 3.1 kerb and at a 3/6 stair alike in all three -- the low line\'s at the feet + 3.0, not the head line\'s', () => {
    const kerb = (): WorldPoly[] => [floor(-200, -200, 30, 200, 0), wallX(30, -200, 200, 0, 3.1), floor(30, -200, 200, 200, 3.1)];
    const stair = (): WorldPoly[] => {
      const polys = [floor(-200, -200, 30, 200, 0)];
      for (let k = 0; k < 6; k++) {
        const x0 = 30 + k * 6, x1 = k === 5 ? 200 : x0 + 6;
        polys.push(floor(x0, -200, x1, 200, (k + 1) * 3), wallX(x0, -200, 200, k * 3, (k + 1) * 3));
      }
      return polys;
    };
    for (const [name, polys] of [['kerb', kerb], ['stair', stair]] as const) {
      const at = OWNERS.map((owner) => {
        const w = drive(polys(), owner, 'prone', 1, 900).w;
        expect(w.state.y, `${name}, ${owner}: on the floor`).toBe(0);
        expect(30 - w.state.x, `${name}, ${owner}`).toBeGreaterThan(PRONE_CENTRE - 1e-6);
        return [w.state.x, w.state.z];
      });
      expect(at[1], `${name}: dropped as cast`).toEqual(at[0]);
      expect(at[2], `${name}: stand-off-only as cast`).toEqual(at[0]);
    }
  });
});

/**
 * The dev-disc case: MP72 (Crossroads), the warehouse doorway at (569.28, 13.81, 1459.43) facing 184.8, whose lintel
 * slab's underside stands 18.23 over the feet 4 ahead (research 217 s2.3; `crouchRunHeadLineDisc.test.ts`). A standing
 * walk at the stick 0.3 has its posed head 16.707 (`POSED_HEAD_READING`), the head line 18.707 over the underside: the
 * original's head line ('cast') stops it there; 'dropped' and 'stand-off-only' (the travel arm) walk through.
 */
const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '';
const HAVE = DISC !== '' && existsSync(join(DISC, 'RUN', 'MP72.ZDB')) && SIM !== null;
describe.skipIf(!HAVE)(`H110 on the disc: MP72's warehouse lintel${HAVE ? '' : ' (SOCOM_DISC with RUN/MP72.ZDB, or the clips, absent: skipped)'}`, () => {
  it('a standing walk (the stick 0.3) under the doorway\'s lintel (underside 18.23 over the feet): cast stops, the other two pass', async () => {
    const map = await loadSimMap(new FsAssetSource(DISC), 'RUN/MP72.ZDB');
    for (const owner of OWNERS) {
      const w = new Walker(map.grid);
      const t = new Traversal(map.grid, groundPolygons(map.ground));
      t.setClips(SIM!.clips, SIM!.table);
      w.driver = t;
      w.actionRoots = SIM!.roots;
      w.headLineHold = owner;
      expect(w.place(569.28, 13.81, 1459.43)).toBe(true);
      w.state.yaw = 184.8;
      for (let i = 0; i < 30; i++) w.tick({ forward: 0, right: 0, boost: false });
      let z = -Infinity;
      for (let i = 0; i < 480; i++) {
        w.tick({ forward: 0.3, right: 0, boost: false });
        z = Math.max(z, w.state.z);
      }
      expect(w.posture, owner).toBe('stand');
      if (owner === 'cast') expect(z, owner).toBeLessThan(1490);
      else expect(z, owner).toBeGreaterThan(1490);
    }
  }, 180_000);
});
