// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { Animator, PLAY_CLIPS, type MoverSnapshot } from '../src/animator';
import { heldSkeleton } from '../src/heldItem';
import { loadMap } from '../src/loadMap';
import { clipsFromPack, motionTableFromArchive } from '../src/motionTable';
import { bodySkeleton } from '../src/play';
import { FIRE_VERSIONS, WEAPON_CLIPS, WeaponPose } from '../src/weaponPose';
import { aimDirOf, aimDot } from '../src/aimSettle';
import { WeaponRaise } from '../src/weaponRaise';
import { GAME_FRAME_DT } from '@s2u/scene';

/**
 * LATER 1485 (1a), A MEASUREMENT first (not yet a pin): the port's `m_aim_dir` -- the posed rifle node's +X
 * (`aimDirOf`, as AimWeapon `FUN_005ae4b0`) -- for a standing SEAL holding the M4A1 (item 54), lowered (raise 0) and
 * raised (raise 1, the stand idle's Fire version folded in), in the body's frame (x right, y up, the forward reach -z;
 * `bodySkeleton`'s model matrix is the identity). Built as `firepointPose.devdisc.test.ts` builds the body and the Fire
 * layer. Printed beside RIFLE-RANGE-F-r0004's F3 still standing rows (m_aim_dir at rest (-0.517, -0.035, -0.855)): the
 * record's frame is INFERRED from the shared dot (`FUN_005e6690`, their writer, unread) and the near-zero yaw of the
 * still rows (~-0.1 deg). Asserts only finiteness and unit length. Skipped -- and said so -- without the dev disc.
 */
const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '';
const NEEDS = ['RUN/MP2.ZDB', 'RUN/MOTION_P.ZAR', 'RUN/READERC.ZAR'];
const HAVE_DISC = DISC !== '' && NEEDS.every((p) => existsSync(join(DISC, p)));
const read = (p: string): Uint8Array => new Uint8Array(readFileSync(join(DISC, p)));
const DT = 1 / 60;

const STAND_STILL: MoverSnapshot = {
  vx: 0, vz: 0, vy: 0, yaw: 0, airborne: false, crouched: false, landing: null, jumps: 0, stance: 'stand',
  ground: { state: 'idle', forward: 0, right: 0, cls: -1 }, action: null, turnRate: 0, pitch: 0,
};

describe.skipIf(!HAVE_DISC)(`LATER 1485 (1a): the port's posed aim_dir, lowered and raised${HAVE_DISC ? '' : ' (no dev disc -- skipped)'}`, () => {
  it('measures the standing M4A1\'s aim_dir at raise 0 and raise 1', async () => {
    const map = await loadMap(new FsAssetSource(DISC), 'RUN/MP2.ZDB');
    const body = map.body;
    if (!body) throw new Error('MP2 loaded no body');
    const clips = clipsFromPack(read('RUN/MOTION_P.ZAR'), [...new Set([...PLAY_CLIPS, ...WEAPON_CLIPS, ...Object.values(FIRE_VERSIONS)])]);
    const table = motionTableFromArchive(read('RUN/READERC.ZAR'));
    const out: Record<string, number[]> = {};
    for (const [label, raise] of [['lowered', 0], ['raised', 1]] as const) {
      const sk = heldSkeleton(bodySkeleton(body));
      const anim = new Animator(sk, clips, table, { random: () => 0 });
      const pose = new WeaponPose(new Map(clips.map((c) => [c.name, c])), table);
      anim.setWeapon('rifle');
      pose.item = 'rifle';
      anim.addPoseLayer(pose.fireLayer);
      anim.addPoseLayer(pose.reloadLayer);
      const step = (): void => { pose.fireWeight = raise; pose.step(DT); anim.step(DT, { ...STAND_STILL, aimWeight: raise }); };
      for (let t = 0; t < 3; t += DT) step();
      sk.update();
      const rifle = sk.indexOf('rifle');
      expect(rifle, 'the held skeleton carries the rifle node').toBeGreaterThanOrEqual(0);
      const dir = aimDirOf(sk.world[rifle]!, 1);
      expect(dir.every(Number.isFinite)).toBe(true);
      expect(Math.hypot(...dir)).toBeCloseTo(1, 6);
      out[label] = dir.map((v) => +v.toFixed(4));
    }
    console.log(`LATER 1485 (1a) aim_dir, body frame: lowered ${JSON.stringify(out.lowered)}, raised ${JSON.stringify(out.raised)}; RIFLE-RANGE-F F3 standing at rest m_aim_dir (-0.517, -0.035, -0.855)`);
  }, 120_000);

  it("measures the raise time series: the standing M4A1's aim dot each game frame from the press (as Play feeds the raise)", async () => {
    const map = await loadMap(new FsAssetSource(DISC), 'RUN/MP2.ZDB');
    const body = map.body!;
    const clips = clipsFromPack(read('RUN/MOTION_P.ZAR'), [...new Set([...PLAY_CLIPS, ...WEAPON_CLIPS, ...Object.values(FIRE_VERSIONS)])]);
    const table = motionTableFromArchive(read('RUN/READERC.ZAR'));
    const sk = heldSkeleton(bodySkeleton(body));
    const anim = new Animator(sk, clips, table, { random: () => 0 });
    const pose = new WeaponPose(new Map(clips.map((c) => [c.name, c])), table);
    const raise = new WeaponRaise();
    anim.setWeapon('rifle');
    pose.item = 'rifle';
    anim.addPoseLayer(pose.fireLayer);
    anim.addPoseLayer(pose.reloadLayer);
    // Play.frame's order (play.ts:703-730): the raise's weight w, then the Fire layer's weight and aimWeight w.
    const step = (trigger: boolean): number => {
      const w = raise.frame(GAME_FRAME_DT, { trigger, aiming: false });
      pose.fireWeight = w; pose.step(GAME_FRAME_DT);
      anim.step(GAME_FRAME_DT, { ...STAND_STILL, aimWeight: w });
      sk.update();
      return w;
    };
    for (let t = 0; t < 3; t += GAME_FRAME_DT) step(false);           // lowered at rest (a state load's rifle)
    const rows: string[] = [`pre: dot ${aimDot(aimDirOf(sk.world[sk.indexOf('rifle')]!, 1), [0, 0, -1]).toFixed(4)}`];
    for (let f = 0; f < 8; f++) {
      const w = step(true);
      const dir = aimDirOf(sk.world[sk.indexOf('rifle')]!, 1);
      rows.push(`f${f}: w ${w.toFixed(3)} dot ${aimDot(dir, [0, 0, -1]).toFixed(4)}`);
    }
    console.log(`LATER 1485 (1a) raise series (port, from the press; RIFLE-RANGE-F F3st rows from the ask: 0.858, 0.913, 0.989, 0.999): ${rows.join(' | ')}`);
  }, 120_000);

  it("measures the lowered idle's range: the standing M4A1's aim dot over 12 s of the stand idle (its breathing)", async () => {
    const map = await loadMap(new FsAssetSource(DISC), 'RUN/MP2.ZDB');
    const body = map.body!;
    const clips = clipsFromPack(read('RUN/MOTION_P.ZAR'), [...new Set([...PLAY_CLIPS, ...WEAPON_CLIPS, ...Object.values(FIRE_VERSIONS)])]);
    const table = motionTableFromArchive(read('RUN/READERC.ZAR'));
    const sk = heldSkeleton(bodySkeleton(body));
    const anim = new Animator(sk, clips, table, { random: () => 0 });
    const pose = new WeaponPose(new Map(clips.map((c) => [c.name, c])), table);
    anim.setWeapon('rifle');
    pose.item = 'rifle';
    anim.addPoseLayer(pose.fireLayer);
    anim.addPoseLayer(pose.reloadLayer);
    let lo = Infinity, hi = -Infinity, xlo = Infinity, xhi = -Infinity;
    for (let t = 0; t < 12; t += GAME_FRAME_DT) {
      pose.fireWeight = 0; pose.step(GAME_FRAME_DT);
      anim.step(GAME_FRAME_DT, { ...STAND_STILL, aimWeight: 0 });
      sk.update();
      if (t < 1) continue;
      const dir = aimDirOf(sk.world[sk.indexOf('rifle')]!, 1), d = aimDot(dir, [0, 0, -1]);
      lo = Math.min(lo, d); hi = Math.max(hi, d); xlo = Math.min(xlo, dir[0]); xhi = Math.max(xhi, dir[0]);
    }
    console.log(`LATER 1485 (1a) lowered idle range (port): dot ${lo.toFixed(4)}..${hi.toFixed(4)}, x ${xlo.toFixed(4)}..${xhi.toFixed(4)}; RIFLE-RANGE-F F3st idle (764 rows): dot 0.8531..0.9033, x -0.5208..-0.4282`);
  }, 120_000);
});
