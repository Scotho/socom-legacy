// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { CollisionOwner, GridParams, WorldPoly } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { FlyCamera } from '../src/camera';
import type { Walker, WalkInput } from '../src/mover';
import { reloadLifeSpec } from '../src/reloadLock';
import { simClipsFromBytes } from '../src/simMap';
import { StillReloadLife } from '../src/stillReloadLife';
import { packGround, TICK, WalkMode } from '../src/walk';
import type { ServerEvent } from '../src/net/protocol';
import { walkingMatch, type WalkingMatchDeps } from '../src/xboxPrototype/walkingMatch';

/**
 * C112's fold #1 on THE PAGE (research 391 s14.9, `CAN_PITCH_TOP_READING`; simulation track, guarded: movement; reading,
 * pending review; PTW.R3 with `../../match/test/roomCanPitchOneShot.test.ts`): CanPitch `r0004:0x0058d060` reads the
 * motion of the last node of the stack's top (D4:L486133-486134), and Tick_0 runs PitchAnim only when it answers
 * (D4:L479716-479718). The page's own walk names the two tops its mover does not hold, from its own record: the still
 * reload's clip (`setStillClip`, the life `./matchFirearm` lays: the standing rifle reload `seal_reload`) and the
 * flinch the room told (`setFlinchPose` with its clip, as `./netPage` lays it: `seal_flinch_rleg`). Both are flagged
 * `NoPitchtwist` on the disc (`canPitch.test.ts`), so on the commands either is on top the cache is untwisted
 * (`cannot-pitch`); a top that is not flagged -- the shotgun's pump, `seal_pump_shotgun` -- twists.
 *
 * The real `WalkMode` on a flat floor, the rifle up through its raise source, the tracked fixture's clips.
 */
const motionPack = fixture('RUN/MOTION_P.ZAR'), readerc = fixture('RUN/READERC.ZAR');
const absent = !motionPack || !readerc;

const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 400, cellsX: 10, cellsZ: 10, originX: -2000, originZ: -2000 };
const PLAIN: WorldPoly[] = [{
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-2000, 0, 2000, 2000, 0, 2000, 2000, 0, -2000, -2000, 0, -2000]),
}];
const owners = (polys: WorldPoly[]): CollisionOwner[] => polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));

function page() {
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined; c.releasePointerCapture = () => undefined; c.hasPointerCapture = () => false;
  const fly = new FlyCamera(c);
  const walk = new WalkMode(fly);
  walk.setGround(packGround(PARAMS, PLAIN, owners(PLAIN)), [0, 0, 0]);
  fly.setPose({ x: 5, y: 40, z: 6, yaw: 0, pitch: 0 });
  walk.setMode('walk');
  fly.groundWish = () => STILL;
  walk.setNetTap(() => undefined);
  walk.setRaiseSource(() => true);
  const walker = (): Walker => (walk as unknown as { walker: Walker }).walker;
  walker().heldModels = { rifle: 'm4Acarbine', pistol: 'a_mark23' };
  const step = (n = 1): void => { for (let i = 0; i < n; i++) walk.frame(TICK); };
  step(60);
  expect(walker().weaponCacheState(), 'the rifle up: the cache is kept').not.toBeNull();
  expect(walker().weaponCacheState()!.rule, 'the control: the idle twists').not.toBe('cannot-pitch');
  const rule = (): string => walker().weaponCacheState()!.rule;
  const sim = simClipsFromBytes(motionPack!, readerc!);
  /** A still clip of `family` begun on the next command, as `./matchFirearm` lays it on the kit's timer end. */
  const still = (family: 'rifle' | 'pump'): StillReloadLife => {
    const life = new StillReloadLife();
    life.begin(reloadLifeSpec(sim.clips, sim.table, 'stand', false, family, 1.6), walk.ticks() + 1);
    walk.setStillClip(life);
    return life;
  };
  return { walk, fly, walker, step, rule, still };
}

describe.skipIf(absent)(`C112 fold #1: the page's walk refuses the twist under the still reload and the flinch it records${absent ? ` (${FIXTURES_ABSENT})` : ''}`, () => {
  it('the standing rifle reload (seal_reload): cannot-pitch while its life is on top', () => {
    const p = page();
    const life = p.still('rifle');
    let lived = 0;
    for (let k = 0; k < 200 && life.lives(p.walk.ticks() + 1); k++) { p.step(); lived++; expect(p.rule(), `tick ${p.walk.ticks()}`).toBe('cannot-pitch'); }
    expect(lived).toBeGreaterThan(30);
  });

  it('the shotgun\'s pump (seal_pump_shotgun, not flagged): twists while its life is on top', () => {
    const p = page();
    const life = p.still('pump');
    p.step(3);
    expect(life.lives(p.walk.ticks())).toBe(true);
    expect(p.rule()).not.toBe('cannot-pitch');
  });

  it('a flinch the room told with its clip (seal_flinch_rleg): cannot-pitch on each command inside its window, twisting after', () => {
    const p = page();
    const start = p.walk.nextCommand(), until = start + 40;
    p.walk.setFlinchPose(() => null, { start, until }, { clip: 'seal_flinch_rleg' });
    while (p.walk.nextCommand() < until) { p.step(); expect(p.rule(), `command ${p.walk.nextCommand() - 1}`).toBe('cannot-pitch'); }
    p.step(4);
    expect(p.rule()).not.toBe('cannot-pitch');
  });

  it('THE XBOX LITE PAGE (the two readers of 1731e99187, F1): its own flinch handler lays the clip it heard, so the same window refuses there too', () => {
    const p = page();
    const client = { id: 7, role: 'player', team: 'seal', state: 'open', bodies: () => [], roomSecondsDead: () => 0, deathAlpha: () => 1,
      healthOf: () => null, replayed: () => undefined };
    const hud = { setSpectator: vi.fn(), setRoundScreen: vi.fn(), startRound: vi.fn(), postMessage: vi.fn() };
    const match = walkingMatch({ client: () => client, walk: p.walk, fly: p.fly, hud, now: () => 0, ownCorpseExpired: () => false, rootOf: () => null } as unknown as WalkingMatchDeps);
    match.event({ type: 'welcome', id: 7, role: 'player', team: 'seal', rules: 'classic', round: 1, rounds: 3, players: [{ id: 7, team: 'seal', name: 'Me' }] } as ServerEvent, 0);
    const from = p.walk.nextCommand(), until = from + 40;
    match.event({ type: 'flinch', id: 7, clip: 'seal_flinch_rleg', from, until } as ServerEvent, 0);   // the room's event, as `room.ts` `flinch` sends it
    while (p.walk.nextCommand() < until) { p.step(); expect(p.rule(), `command ${p.walk.nextCommand() - 1}`).toBe('cannot-pitch'); }
    p.step(4);
    expect(p.rule()).not.toBe('cannot-pitch');
  });
});
