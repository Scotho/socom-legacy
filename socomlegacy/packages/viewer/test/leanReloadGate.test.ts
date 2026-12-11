import { describe, expect, it } from 'vitest';
import { buildGrid, DEFAULT_RIFLE, GAME_FRAME_DT, type Grid } from '@s2u/scene';
import { Fire, type FireSource } from '../src/fire';
import { isReloadingClip, PUMP_CLIPS, RELOAD_CLIPS, PISTOL_RELOAD_CLIPS, SHOTGUN_RELOAD_CLIPS, M203_RELOAD_CLIPS, type ReloadItem } from '../src/reloadClip';

/**
 * L50 fold, the fable review's F1 (reading, pending review): the lean's start gate asks IsReloading (r0004 0x5ad790, the
 * same shape as r0001 `FUN_005a7ab0` D:L462512-462565), which is narrower than the reload lock: it answers on the kit's
 * timer (`FUN_005c2400`, `kit+0x820 > 0`, D:L477156-477159), on thirteen stack-top clip ids (D:L462525-462545: the still
 * reloads, the still pumps, `Rifle m203 reload`) and on two second-channel overlays only, `Moving rifle reload` and
 * `Moving pistol reload` (`DAT_003deb70` / `DAT_003deb68`, D:L462548-462553). `Moving shotgun reload` (`DAT_003df0b0`)
 * and `Moving shotgun pump` (`DAT_003df0d0`) are in neither list. Unit-test evidence only.
 */

describe('L50 fold F1: IsReloading counts every reload clip but the shotgun\'s two moving overlays', () => {
  it('the clip test (`isReloadingClip`): the still clips and the rifle / pistol / M203 moving overlays count; the moving shotgun reload and pump do not', () => {
    for (const set of [RELOAD_CLIPS, PISTOL_RELOAD_CLIPS, SHOTGUN_RELOAD_CLIPS, PUMP_CLIPS, M203_RELOAD_CLIPS]) {
      for (const s of ['stand', 'crouch', 'prone'] as const) expect(isReloadingClip(set[s]), set[s]).toBe(true);
    }
    expect(isReloadingClip(RELOAD_CLIPS.moving)).toBe(true);          // DAT_003deb70
    expect(isReloadingClip(PISTOL_RELOAD_CLIPS.moving)).toBe(true);   // DAT_003deb68
    expect(isReloadingClip(M203_RELOAD_CLIPS.moving)).toBe(true);     // the round mode's moving clip is DAT_003deb70
    expect(isReloadingClip(SHOTGUN_RELOAD_CLIPS.moving)).toBe(false); // DAT_003df0b0: not in FUN_005a7ab0
    expect(isReloadingClip(PUMP_CLIPS.moving)).toBe(false);           // DAT_003df0d0: not in FUN_005a7ab0
  });

  it('`Fire.isReloading`: the kit timer counts whatever clip follows; a clip under way only when the source says IsReloading counts it', () => {
    /** A reload pressed after one round, run frame by frame until its clip is pushed (`reloadStart`). */
    const reloadToPush = (fire: Fire): void => {
      let pushed = false;
      fire.subscribe((e) => { if (e.type === 'reloadStart') pushed = true; });
      fire.shoot(); fire.update(0.2);
      expect(fire.reload()).toBe(true);
      expect(fire.isReloading()).toBe(true);                       // the kit timer (kit+0x820 > 0): counted, the clip not yet known
      for (let k = 0; k < 600 && !pushed; k++) fire.update(GAME_FRAME_DT);
      expect(pushed).toBe(true);
    };
    const pushed: { counted: boolean; families: ReloadItem[] } = { counted: false, families: [] };
    const source: FireSource = {
      grid: () => null, aim: () => ({ eye: [0, 20, 0], far: [0, 20, -1000] }),
      reloadCounted: (family) => { pushed.families.push(family); return pushed.counted; },
    };
    const fire = new Fire(source, DEFAULT_RIFLE, undefined, () => 0.5);
    reloadToPush(fire);                                            // the timer runs out into the push
    expect(pushed.families.length).toBe(1);                        // asked once, at the push
    expect(fire.reloadLocked()).toBe(true);                        // the reload lock (the climb's, the fire's) is unchanged
    expect(fire.isReloading()).toBe(false);                        // RED before the fold: the moving shotgun clip read as reloading

    const counted = new Fire({ ...source, reloadCounted: () => true }, DEFAULT_RIFLE, undefined, () => 0.5);
    reloadToPush(counted);
    expect(counted.isReloading()).toBe(true);

    const unasked = new Fire({ grid: source.grid, aim: source.aim }, DEFAULT_RIFLE, undefined, () => 0.5);
    reloadToPush(unasked);
    expect(unasked.isReloading()).toBe(true);                      // no source answer: counted, as the lock was
  });

  for (const moving of [true, false]) {
    it(`R4: a pump's after-shot timer (the kit timer, \`afterShotPending\`) counts whatever clip follows; past it, a ${moving ? 'MOVING pump pick does not' : 'still pump pick does'}`, () => {
      // The re-review's R4: `Fire.isReloading`'s kit-timer term. A pump shotgun's bolt / pump lock (`afterShotLock`:
      // `ReloadAfterShot`, `ReloadDelayAfterShot` 0.5 s -- synthetic values on the default rifle) runs `kit+0x820`
      // (FUN_005c2400 D:L477156-477159) before its clip is pushed (`beginAfterShot`, FUN_005c3000), whose pick the source
      // answers (`reloadCounted`: the moving pump `DAT_003df0d0` reads no, D:L462548-462553).
      const families: ReloadItem[] = [];
      const grid: Grid = buildGrid({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 }, [], [], [], []);
      const source: FireSource = {
        grid: () => grid, aim: () => ({ eye: [0, 20, 0], far: [0, 20, -1000] }),
        reloadSeconds: () => 0.6,
        reloadCounted: (family) => { families.push(family); return !moving; },
      };
      const fire = new Fire(source, { ...DEFAULT_RIFLE, reloadAfterShot: true, reloadDelayAfterShot: 0.5 }, undefined, () => 0.5);
      let picked = false;
      fire.subscribe((e) => { if (e.type === 'afterShot') picked = true; });
      fire.pull(); fire.update(2 * GAME_FRAME_DT);                 // the trigger pressed and read (LATER 1147): the round
      expect(families).toEqual([]);
      let timed = 0;
      for (let k = 0; k < 600 && !picked; k++) { expect(fire.isReloading(), `frame ${k}`).toBe(true); timed++; fire.update(GAME_FRAME_DT); }
      expect(picked).toBe(true);
      expect(timed).toBeGreaterThanOrEqual(Math.floor(0.5 / GAME_FRAME_DT));   // the 0.5 s timer, refused all through
      expect(families.length).toBe(1);
      expect(fire.reloadLocked()).toBe(true);                      // the clip under way: the reload lock holds
      expect(fire.isReloading()).toBe(!moving);
    });
  }
});
