// @vitest-environment jsdom
/**
 * A02 fold F1 (`KIT_DRY_BRANCH_LIVING_PLAYER_READING`, `../src/fireCore`; research 312 s11; reading, pending review): the
 * Lightweight (Xbox prototype) page's own fire core (`prototypeCombat`) asks the body's alive bit before the dry branch,
 * as the standard page's does (`../src/matchFirearm`). r0004's kit tick `FUN_005c7ce0` runs the click, the reload and the
 * count only for a living player's body (D4:L518375-518382); r0001, superseded by r0004 (OT.R97): any body
 * (`FUN_005c0fd0` D:L476616-476633). Online in a respawn game the rifle is a refill weapon (`./net/netRefill`), so its
 * unpressed path asks with the trigger up -- dead, nothing.
 *
 * The rig: `../test/xboxHeldTrigger.test.ts`'s -- the prototype's own firearm, the walk's aim and hull stood in, the
 * raise up. One `fireFrame(GAME_FRAME_DT)` is one kit step.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildGrid, GAME_FRAME_DT, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { BAKED_LOADOUT } from '../src/loadout';
import type { ServerEvent } from '../src/net/protocol';
import { Play } from '../src/play';
import { WalkMode } from '../src/walk';
import { prototypeCombat } from '../src/xboxPrototype/combatRuntime';
import type { WalkingMap } from '../src/xboxPrototype/runtimeAssets';

const disposers: (() => void)[] = [];
afterEach(() => { for (const dispose of disposers.splice(0)) dispose(); vi.restoreAllMocks(); });

const wall = (): Grid => {
  const points = Float32Array.from([-50, 0, -100, 50, 0, -100, 50, 40, -100, -50, 40, -100]);
  const poly: WorldPoly = { modelName: 'worldmodel', path: 'worldmodel/q', region: 0, ditype: 2, material: 25, ptcount: 4, cameratype: 0, points };
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  return buildGrid(params, [], [], [poly], [{ modelName: poly.modelName, path: `${poly.path}0`, first: 0, count: 1 }]);
};

function rig(dead: boolean) {
  const fly = new FlyCamera(document.createElement('canvas')), walk = new WalkMode(fly), play = new Play();
  const map = { origin: [0, 0, 0], metersPerUnit: 0.1, camera: { hfov: 0.5, vfov: 0.4, mid: 640 } } as unknown as WalkingMap;
  vi.spyOn(walk, 'mode').mockReturnValue('walk');
  vi.spyOn(walk, 'fireAim').mockReturnValue({ eye: [0, 20, 0], far: [0, 20, -1000] });
  vi.spyOn(walk, 'grid').mockReturnValue(wall());
  const body = { dead };
  vi.spyOn(walk, 'isDead').mockImplementation(() => body.dead);
  const stats = play.weaponStats.bind(play);
  vi.spyOn(play, 'weaponStats').mockImplementation(() => { const s = stats(); return { ...s, raise: { ...s.raise, weight: 1 } }; });
  const combat = prototypeCombat({ map, fly, walk, play, loadout: () => BAKED_LOADOUT, client: () => null,
    enabled: () => true, online: true, event() {} });
  disposers.push(() => { combat.dispose(); fly.dispose(); });
  combat.event({ type: 'welcome', rules: 'respawn' } as unknown as ServerEvent);   // the network refill, a respawn game
  combat.fire.takeWeapon(combat.fire.weaponRecord(), [0]);                         // the rifle's one magazine, empty
  const types: string[] = [];
  combat.fire.subscribe(event => { if (event.type !== 'round') types.push(event.type); });
  const frames = (n: number): void => { for (let i = 0; i < n; i++) combat.fireFrame(GAME_FRAME_DT); };
  return { combat, body, types, frames };
}

describe('A02 F1: the Lightweight page\'s fire core asks the alive bit before the dry branch (r0004 FUN_005c7ce0 D4:L518375-518382)', () => {
  it('online, the rifle empty and the body dead: no click and no reload, the trigger up', () => {
    const r = rig(true);
    r.frames(6);
    expect(r.types).toEqual([]);
    expect(r.combat.fire.state().magazine).toMatchObject({ rounds: 0, reloading: false });
  });

  it('control: the same body alive -- the click and the refill on the first step, no press', () => {
    const r = rig(false);
    r.frames(1);
    expect(r.types).toEqual(['dry', 'reloadStart']);
  });
});
