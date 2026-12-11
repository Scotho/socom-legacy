// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { parseSceneGraph, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { readMapMeta } from '../src/mapMeta';
import { groundGrid, packGround } from '../src/mover';
import { WorldState } from '../src/worldState';

/**
 * The MAPS brief's item 4, the owner's "Yes, with late join" (dev-disc, `SOCOM_DISC`; skipped and said without it):
 * `WorldState.runDisplay(name, elapsedS)` (`CHOPPER_JOIN_STEP_ADAPTATION`) -- a joiner's chopper started at the seconds
 * since SEALcheck's call stands where a page that saw the call from its start has it at that time, on the disc's own
 * flights (seat-build's command 26 runtime, `siScriptMotionDisc.test.ts`'s world). Past the flight's end it has called
 * `chop_hover` at the end's pose. `elapsedS` 0 is the plain call.
 */
const DISC = process.env.SOCOM_DISC;
const RUN = DISC ? resolve(DISC, 'RUN') : null;
const HAVE = !!RUN && existsSync(RUN);
const CHOPPER = 'worldmodel/chopper1';

function hullWorld(stem: string) {
  const bytes = new Uint8Array(readFileSync(resolve(RUN!, `${stem}.ZDB`))), toc = parseZdb(bytes);
  const meta = readMapMeta(bytes, toc, stem, parseSceneGraph(Zar.parse(zdbMember(bytes, toc, `${stem}_GEO.ZED`))));
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
  const poly: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-10, 0, 10, 10, 0, 10, 10, 0, -10, -10, 0, -10]),
  };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor', first: 0, count: 1, flags: 0x1001 }];
  const ground = packGround(params, [poly], owners);
  const world = new WorldState(meta, ground, groundGrid(ground));
  world.applyInitial();
  return world;
}

/** The pose a page that saw the call has `t` seconds on, stepped as the page steps its world (1/60 s). */
function watched(stem: string, anim: string, t: number): number[] {
  const world = hullWorld(stem);
  expect(world.runDisplay(anim)).toBe(true);
  for (let i = 0; i < Math.round(t * 60); i++) world.step(1 / 60);
  return [...world.nodePose(CHOPPER)!.translation!];
}

describe.skipIf(!HAVE)(`item 4's late join: a chopper started at the seconds since the call${HAVE ? '' : ' (SOCOM_DISC absent)'}`, () => {
  for (const [stem, anim, mid, past] of [['MP52', 'chopper_rescue1', 12.5, 31], ['MP52', 'chopper_rescue2', 20, 34], ['MP53', 'chopper_rescue2', 9, 22]] as const) {
    it(`${stem} ${anim}: joined ${mid} s on, it stands where a watcher's does; joined ${past} s on, it hovers at the flight's end`, () => {
      const joined = hullWorld(stem);
      expect(joined.runDisplay(anim, mid)).toBe(true);
      const at = joined.nodePose(CHOPPER)!.translation!, want = watched(stem, anim, mid);
      want.forEach((x, k) => expect(Math.abs(at[k]! - x), `${stem} ${anim} at ${mid} s: ${[...at]} vs ${want}`).toBeLessThanOrEqual(0.5));
      const late = hullWorld(stem);
      expect(late.runDisplay(anim, past)).toBe(true);
      expect(late.running('chop_hover'), 'past the flight, the hover called').toBe(true);
      const end = late.nodePose(CHOPPER)!.translation!, flown = watched(stem, anim, past);
      flown.forEach((x, k) => expect(Math.abs(end[k]! - x), `${stem} ${anim} at ${past} s`).toBeLessThanOrEqual(0.5));
    });
  }

  it('elapsedS 0 is the plain call: the pose after one step equals a watcher\'s', () => {
    const a = hullWorld('MP52'), b = hullWorld('MP52');
    expect(a.runDisplay('chopper_rescue1', 0)).toBe(true);
    expect(b.runDisplay('chopper_rescue1')).toBe(true);
    a.step(1 / 60); b.step(1 / 60);
    expect([...a.nodePose(CHOPPER)!.translation!]).toEqual([...b.nodePose(CHOPPER)!.translation!]);
  });
});
