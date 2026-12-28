import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Matrix4, PerspectiveCamera } from 'three';
import { FsAssetSource } from '@s2u/archive/node';
import { AN_M8, buildGrid, GAME_FRAME_DT, gridCast, launchGrenade, stepGrenade, type Grenade, type Grid, type GridParams, type V3, type WorldPoly } from '@s2u/scene';
import { GrenadeThrower } from '../src/grenade';
import { effectsFromDisc } from '../src/effectData';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { Effects, type EffectHandle, type EffectPlace } from '../src/effects';
import { replayKeptEvents } from '../src/net/keptEvents';
import { grenadePlace } from '../src/matchThrow';
import type { PlaySnapshot } from '../src/walk';

/**
 * HS-049 (research 85 §9.6; reading, pending review), the page: a smoke that bursts in the air goes on with the velocity the
 * room tells, takes the room's word after its burst, and its smoke pours from where the canister is (the original puts the
 * round's node, which `smoke_stream`'s sources follow, at the round's place each frame: r0004 `FUN_003ec150`
 * D4:L345970-345979).
 */

const snap = (): PlaySnapshot => ({ feet: [100, 50, 200], yaw: 90, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand', landing: null, jumps: 0 } as unknown as PlaySnapshot);
const floorGrid = (): Grid => {
  const poly: WorldPoly = { modelName: 'worldmodel', path: 'worldmodel/p0', region: 0, ditype: 3, material: 7, ptcount: 4, cameratype: 0, points: Float32Array.from([-2000, 50, 2000, 2000, 50, 2000, 2000, 50, -2000, -2000, 50, -2000]) };
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 500, cellsX: 8, cellsZ: 8, originX: -2000, originZ: -2000 };
  return buildGrid(params, [], [], [poly], [{ modelName: 'worldmodel', path: 'worldmodel/p00', first: 0, count: 1 }]);
};
type Correct = Parameters<GrenadeThrower['correct']>[0];

function page(online: boolean, effects: boolean) {
  const grid = floorGrid(), places: EffectPlace[] = [];
  const g = new GrenadeThrower({ grid: () => grid, snapshot: snap, view: () => 'third', online: () => online, roomOwnsGrenades: () => online });
  if (effects) g.setEffectPlayer((name, at) => {
    const place: EffectPlace = { node: new Matrix4().makeTranslation(...at.position), position: [...at.position], normal: [0, 1, 0], velocity: [0, 0, 0] } as unknown as EffectPlace;
    places.push(place);
    return { name, place, alive: () => true, finished: false, stop() {} } as EffectHandle;
  });
  const live = (): Grenade => (g as unknown as { live: { g: Grenade }[] }).live[0]!.g;
  const frames = (n: number): void => { for (let i = 0; i < n; i++) g.update(GAME_FRAME_DT); };
  return { g, grid, places, live, frames };
}
const nodeAt = (p: EffectPlace): V3 => { const e = (p.node as Matrix4).elements; return [e[12]!, e[13]!, e[14]!]; };

describe('HS-049: the page\'s smoke falls and takes its smoke with it', () => {
  it('online: it goes on from the room\'s burst with the room\'s velocity, and the effect\'s node goes with it', () => {
    const t = page(true, true);
    t.g.launchRemote('AN-M8', [0, 300, 0], [60, 40, 0], 2, { pid: 7 });
    t.frames(6);
    t.g.correct({ pid: 7, frame: 90, pos: [180, 260, 0], velocity: [60, -100, 0], state: 'detonated' } as Correct);
    t.frames(1);
    expect(t.places.length).toBe(1);
    expect(nodeAt(t.places[0]!)[1]).toBeCloseTo(260, 3);
    t.frames(20);
    expect(t.live().pos[1]).toBeLessThan(240);
    expect(t.live().pos[0]).toBeGreaterThan(190);
    for (const k of [0, 1, 2] as const) { expect(nodeAt(t.places[0]!)[k]).toBeCloseTo(t.live().pos[k], 3); expect(t.places[0]!.position![k]).toBeCloseTo(t.live().pos[k], 6); }
    t.frames(400);
    expect(t.live().vel).toEqual([0, 0, 0]);
    expect(t.live().pos[1]).toBeCloseTo(50.1, 1);
    expect(t.places.length).toBe(1);                            // one smoke, never a second burst
  });

  it('online: what the room tells after the burst is taken, a zero velocity laying it down', () => {
    const t = page(true, false);
    t.g.launchRemote('AN-M8', [0, 300, 0], [60, 40, 0], 2, { pid: 7 });
    t.frames(6);
    t.g.correct({ pid: 7, frame: 90, pos: [180, 260, 0], velocity: [60, -100, 0], state: 'detonated' } as Correct);
    t.frames(5);
    t.g.correct({ pid: 7, frame: 99, pos: [200, 220, 5], velocity: [0, 0, 0] } as Correct);
    t.frames(10);
    expect(t.live().state).toBe('detonated');
    expect(t.live().pos).toEqual([200, 220, 5]);
    expect(t.g.stats().smokes.map((s) => s.pos)).toEqual([[200, 220, 5]]);
  });

  it('an older room\'s burst (zero velocity) stands where it says', () => {
    const t = page(true, false);
    t.g.launchRemote('AN-M8', [0, 300, 0], [60, 40, 0], 2, { pid: 7 });
    t.frames(6);
    t.g.correct({ pid: 7, frame: 90, pos: [180, 260, 0], velocity: [0, 0, 0], state: 'detonated' } as Correct);
    t.frames(30);
    expect(t.live().pos).toEqual([180, 260, 0]);
  });

  it('offline: the placeholder\'s puffs start from the canister as it falls', () => {
    const t = page(false, false);
    t.g.launchRemote('AN-M8', [0, 900, 0], [60, 100, 0], 2);
    t.frames(Math.ceil(3 / GAME_FRAME_DT) + 30);
    const at = t.live().pos;
    expect(t.live().state).toBe('detonated');
    expect(t.g.stats().smokes.map((s) => s.pos)).toEqual([[...at]]);
    const was = at[1];
    t.frames(10);
    expect(t.live().pos[1]).toBeLessThan(was - 20);
  });

  it('a joiner lays it falling: the welcome\'s velocity is kept for a smoke gone off in the air', () => {
    const t = page(true, false);
    const ref = launchGrenade([0, 600, 0], [60, 100, 0], AN_M8), cast = gridCast(t.grid, '');
    while (ref.state !== 'detonated') stepGrenade(ref, GAME_FRAME_DT, cast);
    stepGrenade(ref, GAME_FRAME_DT, cast);                      // inside its still frames
    t.g.launchRemote('AN-M8', [...ref.pos], [...ref.vel], 2, { pid: 9, state: 'detonated', age: ref.age, fuse: ref.fuse, removal: ref.removal, bounces: ref.bounces, dud: false });
    t.frames(20);
    for (let i = 0; i < 20; i++) stepGrenade(ref, GAME_FRAME_DT, cast);
    for (const k of [0, 1, 2] as const) expect(t.live().pos[k]).toBeCloseTo(ref.pos[k], 6);
    // Its burst was the room's word (the welcome's), so what the room tells next is taken.
    t.g.correct({ pid: 9, frame: 400, pos: [500, 200, 70], velocity: [0, 0, 0] } as Correct);
    t.frames(2);
    expect(t.live().pos).toEqual([500, 200, 70]);
  });

  it('online: gone off by its own fuse with no word from the room (a stall), a late word of its flight does not send it off again', () => {
    const t = page(true, true);
    t.g.launchRemote('AN-M8', [0, 900, 0], [60, 100, 0], 2, { pid: 7 });
    t.frames(Math.ceil(3 / GAME_FRAME_DT) + 20);
    expect([t.live().state, t.places.length]).toEqual(['detonated', 1]);
    t.g.correct({ pid: 7, frame: 30, pos: [60, 960, 0], velocity: [60, 0, 0] } as Correct);
    t.frames(3);
    expect(t.live().state).toBe('detonated');
    t.g.correct({ pid: 7, frame: 90, pos: [180, 700, 0], velocity: [60, -200, 0], state: 'detonated' } as Correct);
    expect(t.live().pos).toEqual([180, 700, 0]);
    t.frames(20);
    expect(t.live().pos[1]).toBeLessThan(680);
    expect(t.places.length).toBe(1);                            // one burst: one effect, and it is the one that goes along
    for (const k of [0, 1, 2] as const) expect(nodeAt(t.places[0]!)[k]).toBeCloseTo(t.live().pos[k], 3);
    t.g.correct({ pid: 7, frame: 130, pos: [250, 50, 9], velocity: [0, 0, 0] } as Correct);
    t.frames(5);
    expect(t.live().pos).toEqual([250, 50, 9]);
  });

  it('online: a word of a frame it has passed after the burst is flown on from there', () => {
    const t = page(true, false);
    t.g.launchRemote('AN-M8', [0, 300, 0], [60, 40, 0], 2, { pid: 7 });
    t.frames(6);
    t.g.correct({ pid: 7, frame: 90, pos: [180, 900, 0], velocity: [60, -100, 0], state: 'detonated' } as Correct);
    t.frames(20);
    const ref = launchGrenade([0, 0, 0], [0, 0, 0], AN_M8), cast = gridCast(t.grid, '');
    Object.assign(ref, { state: 'detonated', pos: [300, 800, 40], vel: [0, -50, 30], fuse: -1 });
    for (let i = 0; i < 10; i++) stepGrenade(ref, GAME_FRAME_DT, cast);
    t.g.correct({ pid: 7, frame: 100, pos: [300, 800, 40], velocity: [0, -50, 30] } as Correct);
    for (const k of [0, 1, 2] as const) expect(t.live().pos[k]).toBeCloseTo(ref.pos[k], 6);
  });

  it('a joiner whose load took a while: the room\'s words kept meanwhile place a smoke that was falling at the welcome', () => {
    const t = page(true, false);
    replayKeptEvents([{ type: 'grenade' }, { type: 'projectile' }, { type: 'projectile' }], (ev) => {
      if (ev.type === 'grenade') t.g.launchRemote('AN-M8', [0, 600, 0], [60, -100, 0], 2, { pid: 9, state: 'detonated', age: 3.2, fuse: -0.2, removal: 36.8, bounces: 0, dud: false }, 120);
      else t.g.correct({ pid: 9, frame: 120, pos: [500, 200, 70], velocity: [0, 0, 0] } as Correct);
    });
    t.frames(2);
    expect(t.live().state).toBe('detonated');
    expect(t.live().pos).toEqual([500, 200, 70]);
    expect(t.g.stats().smokes.map((s) => s.pos)).toEqual([[500, 200, 70]]);
  });

  it('a joiner who was told the burst while loading: the words after it place it, one ahead of the page\'s count too', () => {
    for (const frame of [100, 400]) {
      const t = page(true, false);
      replayKeptEvents([{ type: 'grenade' }, { type: 'projectile', n: 0 }, { type: 'projectile', n: 1 }], (ev) => {
        if (ev.type === 'grenade') t.g.launchRemote('AN-M8', [0, 600, 0], [60, 100, 0], 2, { pid: 9 }, 300);
        else if (ev.n === 0) t.g.correct({ pid: 9, frame: 90, pos: [180, 700, 0], velocity: [60, -100, 0], state: 'detonated' } as Correct);
        else t.g.correct({ pid: 9, frame, pos: [500, 200, 70], velocity: [0, 0, 0] } as Correct);
      });
      t.frames(2);
      expect(t.live().pos, String(frame)).toEqual([500, 200, 70]);
      expect(t.g.stats().smokes.map((s) => s.pos)).toEqual([[500, 200, 70]]);
    }
  });
});

const FIXTURES = process.env.S2U_TEST_FIXTURES ? resolve(process.env.S2U_TEST_FIXTURES) : resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures');
const HAVE = fixture('RUN/MP2.ZDB') !== null;
describe.skipIf(!HAVE)(`HS-049: the disc's own smoke follows the canister${HAVE ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it.each(['smoke_grenade', 'red_smoke_grenade'])('%s: every puff born after the node moved is born round its new place, the older ones stay', async (name) => {
    const d = await effectsFromDisc(new FsAssetSource(FIXTURES), 'RUN/MP2.ZDB', 'MP2');
    const fx = new Effects(() => 0.5, () => {});
    fx.setData({ ...d, ambient: [] });
    const camera = new PerspectiveCamera();
    camera.position.set(0, 100, 300);
    camera.updateMatrixWorld();
    fx.update(0, camera);
    type P = { position: V3; source: { name: string } };
    const puffs = (): P[] => (fx as unknown as { particles: { particles: P[] } }).particles.particles.filter((p) => p.source.name.includes('smoke'));
    const run = fx.run(name, grenadePlace([0, 100, 0]))!;
    expect(run).toBeTruthy();
    const frames = (n: number): void => { for (let i = 0; i < n; i++) fx.update(1 / 60, camera); };
    frames(180);
    const old = new Set(puffs());
    expect(old.size).toBeGreaterThan(5);
    for (const p of old) expect(Math.abs(p.position[0])).toBeLessThan(200);
    (run.place.node as Matrix4).setPosition(1000, 20, 0);
    frames(120);
    const born = puffs().filter((p) => !old.has(p));
    expect(born.length).toBeGreaterThan(5);
    for (const p of born) expect(Math.abs(p.position[0] - 1000)).toBeLessThan(200);
    for (const p of puffs()) if (old.has(p)) expect(Math.abs(p.position[0])).toBeLessThan(200);
  });
});
