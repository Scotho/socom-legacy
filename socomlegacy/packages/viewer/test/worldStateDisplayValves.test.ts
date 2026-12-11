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
 * R77 (the chopper's Codex FAIL F1; Fable review F1): MP53's `chopper_rescueN` branches on `mp_round_count` (1, 3 or 5:
 * one path, else the other -- tools/test/effectConditionSweepDisc.test.ts's row), the game's zero-based count of rounds
 * played (r0004 `FUN_002a8e80` D4:L157921-157925; `FUN_002ab5d0` D4:L159215-159224). A disc world takes none of the page's
 * game valves (`WorldState.setKeptValve`, PR #5 B2: a Forge world's only), so the run read 0 in every round. A display
 * run is handed the room's count for itself (`runDisplay`'s `game`), which its IF reads before the world's store; the
 * world's own valves -- what every other disc program reads -- are left as they are. The disc's MP53 (`SOCOM_DISC`; skips
 * without it -- a skip, not a pass), the world built as `chopperJoinDisc.test.ts` builds it.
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

/** The chopper's place `t` seconds into `anim`, run with `game` (absent: none handed). */
function flown(anim: string, t: number, game?: ReadonlyMap<string, number>): { at: number[]; world: WorldState } {
  const world = hullWorld('MP53');
  expect(world.runDisplay(anim, 0, game)).toBe(true);
  for (let i = 0; i < Math.round(t * 60); i++) world.step(1 / 60);
  return { at: [...world.nodePose(CHOPPER)!.translation!], world };
}

describe.skipIf(!HAVE)(`R77: a display run reads the room's round count it is handed${HAVE ? '' : ' (SOCOM_DISC absent)'}`, () => {
  for (const anim of ['chopper_rescue1', 'chopper_rescue2']) {
    it(`MP53 ${anim}: mp_round_count 1 flies the other path than 0; 0 handed is the run with none; the world's store untouched`, () => {
      const none = flown(anim, 9), zero = flown(anim, 9, new Map([['mp_round_count', 0]]));
      const one = flown(anim, 9, new Map([['mp_round_count', 1]])), three = flown(anim, 9, new Map([['mp_round_count', 3]]));
      expect(zero.at).toEqual(none.at);
      expect(one.at).not.toEqual(none.at);                              // RED before: the handed count was not read
      expect(three.at).toEqual(one.at);                                 // 1, 3 and 5 are one branch
      expect(one.world.valve('mp_round_count')).toBe(0);                // the world's own valves: as before
    });
  }
});
