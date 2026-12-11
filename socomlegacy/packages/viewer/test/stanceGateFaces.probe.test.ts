// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, it } from 'vitest';
import { isWallSurface, materialTable, SEAL_TUNING, segmentHits, type Grid, type WorldPoly } from '@s2u/scene';
import { simMapFromBytes } from '../src/simMap';
import {
  CROUCH_GATE_READING, CROUCH_GATE_REACH_READING, groundGrid, groundPolygons, probeLiftOf, PRONE_GATE_READING, stanceGateMeets, Walker,
} from '../src/mover';
import { Traversal } from '../src/traversal';

/**
 * PROBE, not a test (box-stg29's reds 3 and 4; the main controller's order): it asserts nothing about a stance; it PRINTS one
 * `PROBE ` line per fact so a box can grep them. What the stance gates' casts (`Walker.obstacleNear`, `FUN_0054d620`) meet,
 * and how `stanceGateMeets` (LATER 2134, bf4b085ac7) and `isWallSurface` (before it) answer for each face:
 *  A. M51's fence `worldmodel/noreg_343344/g15582` (segmentBody.test.ts "M51's fence" (a)) -- every polygon;
 *  B. that case's six distances, set up as it is: each cast's hits, then the stance after `changeStance('prone')`;
 *  C. MP72's planters (planterStance.devdisc.test.ts, STANCE-PLANTER-r0004): the crouch and prone casts at its spots;
 *  D. MP72 behind turret 1 (roomMountWord.test.ts RED 14's `BEHIND`, roomTurrets.test.ts :1815's place): the crouch
 *     casts from stand, on a BARE Walker over the map's grid at the test's own coordinates (no room set up), settled 10 ticks.
 * The raw packed word is not kept on a `WorldPoly`: the line prints its fields (ditype, material = bits 10-17 as
 * `FUN_002dc1d0` reads, cameratype) and the word rebuilt from them (bits 0-1, 10-17, 18-19 only). The flags are the
 * table's SOILS keys as `+0x3c` bits (VOLUMETRIC 1, LIQUID 2, PICKUP 16). Byte 0 is the map's DefaultMaterial in the
 * original (`FUN_002dc1d0`); the table's entry 0 (UNKNOWN) is printed for it, as `stanceGateMeets` reads it.
 * Runs only with the disc AND `S2U_PROBE=1` (the `.probe` name does NOT keep it out of the suites: the viewer's include is
 * `test/**\/*.test.ts`), skipped and said otherwise. On a box: `S2U_PROBE=1 npx vitest run test/stanceGateFaces.probe.test.ts`.
 */
const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '';
const zdb = (map: string): string => (DISC ? join(DISC, 'RUN', `${map}.ZDB`) : '');
const ON = process.env.S2U_PROBE === '1' && !!DISC && existsSync(zdb('M51')) && existsSync(zdb('MP72'));
const STILL = { forward: 0, right: 0, boost: false };
const TABLE = materialTable();

/** One face's row: its fields, the table entry its material byte indexes, and the two predicates' answers. */
function face(p: WorldPoly): string {
  const m = p.material & 0xff, e = TABLE[m < TABLE.length ? m : 0];
  const flags = e ? (e.volumetric ? 1 : 0) | (e.liquid ? 2 : 0) | (e.pickup ? 16 : 0) : -1;
  const word = ((p.ditype & 3) | (m << 10) | ((p.cameratype & 3) << 18)) >>> 0;
  return `path=${p.path} ditype=${p.ditype} cameratype=${p.cameratype} word~0x${word.toString(16)} material=${m}`
    + ` name=${e?.name ?? '(empty)'} flags=${flags} penetration=${e?.penetration ?? 'n/a'}`
    + ` stanceGateMeets=${stanceGateMeets(p)} isWallSurface=${isWallSurface(p)}`;
}

/**
 * A REPRODUCTION of `Walker.obstacleNear` (private; mover.ts :3994-4000): from the feet + `lift`, a level segment `ahead`
 * along the facing (-sin yaw, -cos yaw) and one `behind` against it. Every face each crosses (all accepted, nearest
 * first), its distance from the origin, and the first each predicate would take.
 */
function casts(tag: string, w: Walker, ahead: number, behind: number, lift: number): void {
  const s = w.state, yaw = (s.yaw * Math.PI) / 180, fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const p: [number, number, number] = [s.x, s.y + lift, s.z];
  const ends = { ahead: [p[0] + fx * ahead, p[1], p[2] + fz * ahead], behind: [p[0] - fx * behind, p[1], p[2] - fz * behind] } as const;
  console.log(`PROBE ${tag} feet=(${s.x.toFixed(3)}, ${s.y.toFixed(3)}, ${s.z.toFixed(3)}) yaw=${s.yaw} lift=${lift.toFixed(3)} ahead=${ahead.toFixed(3)} behind=${behind}`);
  for (const [side, b] of Object.entries(ends)) {
    const len = side === 'ahead' ? ahead : behind;
    const hits = segmentHits(w.grid as Grid, p, b as [number, number, number], () => true);
    console.log(`PROBE ${tag} ${side}: hits=${hits.length} stanceGateMeets-first=${hits.find((h) => stanceGateMeets(h.poly))?.poly.path ?? 'none'} isWallSurface-first=${hits.find((h) => isWallSurface(h.poly))?.poly.path ?? 'none'}`);
    for (const h of hits) console.log(`PROBE ${tag} ${side} hit d=${(h.t * len).toFixed(3)} index=${h.index ?? '?'} ${face(h.poly)}`);
  }
}

describe.skipIf(!ON)(`PROBE: the stance gates' faces (M51's fence, MP72's planters and turret 1)${ON ? '' : ' (skipped: needs S2U_PROBE=1 and the disc)'}`, () => {
  it('A + B: M51 g15582, its polygons, and segmentBody (a)\'s six distances', () => {
    const map = simMapFromBytes(new Uint8Array(readFileSync(zdb('M51'))), 'RUN/M51.ZDB');
    const grid = groundGrid(map.ground!), polys = groundPolygons(map.ground!);
    polys.filter((p) => p.path.includes('g15582')).forEach((p, i) => console.log(`PROBE A poly ${i} ${face(p)}`));
    const FENCE = 5401, Z = 2330, FEET = -107.92, g = PRONE_GATE_READING;   // segmentBody.test.ts :445
    for (const d of [7, 7.5, 7.75, 8, 8.25, 8.5]) {
      const w = new Walker(grid);                                            // as segmentBody's `standAt` (:448-458)
      w.driver = new Traversal(grid, polys);
      const placed = w.place(FENCE - d, FEET + probeLiftOf('stand'), Z);
      w.state.yaw = 90;
      w.tick(STILL);
      casts(`B d=${d} placed=${placed}`, w, g.ahead, g.behind, SEAL_TUNING.stepHeight * g.lift);
      w.changeStance('prone');
      console.log(`PROBE B d=${d} stance-after-prone-press=${w.stance}`);
    }
  }, 120_000);

  it('C + D: MP72, the planters (crouch and prone) and behind turret 1 (crouch from stand)', () => {
    const grid = simMapFromBytes(new Uint8Array(readFileSync(zdb('MP72'))), 'RUN/MP72.ZDB').grid;   // as planterStance.devdisc
    const TOP = 96.28, RAIL_Z = 1531.4, B1X = 901.5, B2X = 1011.2;          // planterStance.devdisc.test.ts :22, :34
    const crouch = CROUCH_GATE_READING, prone = PRONE_GATE_READING;
    const at = (x: number, y: number, z: number, yaw: number, settle: number): Walker => {
      const w = new Walker(grid);
      w.stance = 'stand';
      w.place(x, y, z);
      w.state.yaw = yaw;
      for (let i = 0; i < settle; i++) w.tick(STILL);
      w.state.yaw = yaw;
      return w;
    };
    const planter = (x: number, z: number, yaw: number) => at(x, TOP + probeLiftOf('stand') + 0.1, z, yaw, 30);
    for (const [x, z] of [[B1X, 1536], [B1X, 1541], [B2X, 1539]] as const) {
      for (const yaw of [0, 180]) {
        const w = planter(x, z, yaw);
        casts(`C crouch x=${x} z=${z}`, w, CROUCH_GATE_REACH_READING.stand * crouch.scale, crouch.behind, SEAL_TUNING.stepHeight * crouch.lift);
        console.log(`PROBE C crouch x=${x} z=${z} yaw=${yaw} refused=${w.stanceRefused('stand', 'crouch')}`);
      }
    }
    const proneSpots: [number, number, number][] = [[B1X, 1539, 180], [B2X, 1539, 180], [B1X, RAIL_Z + 4.3, 0], [B1X, RAIL_Z + 8.9, 0],
      [B1X, RAIL_Z + 9.7, 0], [B2X, RAIL_Z + 9.5, 0], [B2X, RAIL_Z + 11.25, 0]];
    for (const [x, z, yaw] of proneSpots) {
      const w = planter(x, z, yaw);
      casts(`C prone x=${x} z=${z.toFixed(2)}`, w, prone.ahead, prone.behind, SEAL_TUNING.stepHeight * prone.lift);
      console.log(`PROBE C prone x=${x} z=${z.toFixed(2)} yaw=${yaw} refused=${w.stanceRefused('stand', 'prone')}`);
    }
    // D: roomMountWord.test.ts :37 `BEHIND` (600.394, 50, 1608), yaw 0, `stand`'s 10 steps -- a bare Walker, not the room
    const w = at(600.394, 50, 1608, 0, 10);
    casts('D turret1 crouch', w, CROUCH_GATE_REACH_READING.stand * crouch.scale, crouch.behind, SEAL_TUNING.stepHeight * crouch.lift);
    console.log(`PROBE D turret1 crouch refused=${w.stanceRefused('stand', 'crouch')} stance=${w.stance}`);
  }, 300_000);
});
