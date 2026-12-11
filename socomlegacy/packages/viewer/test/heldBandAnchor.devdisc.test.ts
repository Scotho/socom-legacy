// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { Animator, PLAY_CLIPS, type MoverSnapshot } from '../src/animator';
import { heldSkeleton, mountMatrix } from '../src/heldItem';
import { loadMap } from '../src/loadMap';
import { clipsFromPack, motionTableFromArchive } from '../src/motionTable';
import { bodySkeleton } from '../src/play';
import { WEAPON_CLIPS, FIRE_VERSIONS } from '../src/weaponPose';
import { heldBandDrawnFrom } from '../src/heldBand';

/**
 * A MEASUREMENT, not a pin (the controller's 20:51Z, after the rig's JACKHAMMER-BAND-r0004 capture): where does the PORT
 * switch the jackhammer's near copy for its far one, for a crouched holder seen by an eye 19.483 u above the ground --
 * the capture's set-up (A crouched at its feet, B's camera at 19.483 u, moved along a line to A)? The original steps
 * between 60.50 and 60.75 u (horizontal, eye to A's feet; 3D 63.56 / 63.80). The capture did not read A's gun node, so
 * its anchor is BOUNDED (seat-door's second read, s4); this prints the port's crossing for the eye in front of, behind
 * and to each side of the holder, so the two can be compared. Limits, said: MP2's body (the capture's A was a
 * Terrorist on MP6), the crouch idle with the rifle mount (no shotgun-specific pose), raise 0. Asserts only that a
 * crossing exists in each direction; prints `ANCHOR` JSON. Skipped -- and said -- without the dev disc.
 */
const PC_ROOT = process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT) : null;
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : PC_ROOT ? join(PC_ROOT, 'game', 'disc') : '';
const NEEDS = ['RUN/MP2.ZDB', 'RUN/MOTION_P.ZAR', 'RUN/READERC.ZAR'];
const HAVE_DISC = DISC !== '' && NEEDS.every((p) => existsSync(join(DISC, p)));
const read = (p: string): Uint8Array => new Uint8Array(readFileSync(join(DISC, p)));
const DT = 1 / 60;
const EYE_Y = 19.483291625976562;   // JACKHAMMER-BAND-r0004 placements.jsonl: B's camera height over flat ground
const CROUCH_STILL: MoverSnapshot = {
  vx: 0, vz: 0, vy: 0, yaw: 0, airborne: false, crouched: true, landing: null, jumps: 0, stance: 'crouch',
  ground: { state: 'idle', forward: 0, right: 0, cls: -1 }, action: null, turnRate: 0, pitch: 0,
};

describe.skipIf(!HAVE_DISC)(`the held band's anchor against JACKHAMMER-BAND-r0004${HAVE_DISC ? '' : ' (no dev disc -- skipped)'}`, () => {
  it("prints the port's near -> far crossing for a crouched holder, eye at the capture's height", async () => {
    const map = await loadMap(new FsAssetSource(DISC), 'RUN/MP2.ZDB');
    const body = map.body!;
    const clips = clipsFromPack(read('RUN/MOTION_P.ZAR'), [...new Set([...PLAY_CLIPS, ...WEAPON_CLIPS, ...Object.values(FIRE_VERSIONS)])]);
    const sk = heldSkeleton(bodySkeleton(body));
    const anim = new Animator(sk, clips, motionTableFromArchive(read('RUN/READERC.ZAR')), { random: () => 0 });
    anim.setWeapon('rifle');
    for (let t = 0; t < 3; t += DT) anim.step(DT, CROUCH_STILL);
    sk.update();
    const held = mountMatrix(sk, 'rifle', 'hand', null, anim.heldLocal('rifle'))!;
    const parts = (map.weapons?.['jackhammer']?.parts ?? []).filter((p) => p.lod && p.lodAt);
    const near = parts.find((p) => p.lod!.nearFade[0] === 0)!, far = parts.find((p) => p.lod!.nearFade[0] > 0)!;
    const band = (p: typeof near) => ({ band: p.lod!, at: p.lodAt!, last: p.lodLast ?? false });
    // Body frame: feet at the origin, y up, forward -z. The eye moves along a horizontal direction from the feet.
    const dirs = { front: [0, -1], behind: [0, 1], right: [1, 0], left: [-1, 0] } as const;
    const out: Record<string, unknown> = { anchor: [held[12], held[13], held[14]], nodeAt: near.lodAt, captureWindow: [60.5, 60.75] };
    for (const [name, [dx, dz]] of Object.entries(dirs)) {
      let crossing: number | null = null;
      for (let h = 40; h <= 90; h += 0.05) {
        const eye = { x: dx * h, y: EYE_Y, z: dz * h };
        if (!heldBandDrawnFrom(band(near), held, eye) && heldBandDrawnFrom(band(far), held, eye)) { crossing = +h.toFixed(2); break; }
      }
      out[name] = crossing;
      expect(crossing, name).not.toBeNull();
    }
    console.log('ANCHOR', JSON.stringify(out));
  }, 300000);
});
