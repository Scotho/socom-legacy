import { describe, expect, it } from 'vitest';
import { buildGrid, type WorldPoly } from '@s2u/scene';
import type { GameAudio } from '../src/audio';
import { walkingSound } from '../src/xboxPrototype/sound';
import type { WalkMode } from '../src/walk';
import type { FlyCamera } from '../src/camera';
import { snowStepTriangles } from '../src/snowFootsteps';
import { WalkSounds } from '../src/walkSounds';

function draw(y: number, textureName = 'snowtile.tif') {
  return { textureName, alternate: false, indices: new Uint32Array([0, 1, 2]),
    positions: new Float32Array([0, y, 0, 0, y, 10, 10, y, 0]) };
}

function scene(inside = 0) {
  const poly: WorldPoly = { modelName: 'worldmodel', path: 'worldmodel/f', region: 0, ditype: 3, material: 22,
    ptcount: 4, cameratype: 0, inside, points: Float32Array.from([0, 0, 12, 12, 0, 12, 12, 0, 0, 0, 0, 0]) };
  const grid = buildGrid({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
    [], [], [poly], [{ modelName: 'worldmodel', path: poly.path, first: 0, count: 1 }]);
  const heard: number[] = [];
  const audio = { onFootstep: (m: number) => heard.push(m) } as unknown as GameAudio;
  const sounds = new WalkSounds(audio, { grid: () => grid, sceneGrid: () => grid, walking: () => true,
    stance: () => 'stand', feet: () => [2, 0, 2], wish: () => ({ forward: 1, right: 0 }) });
  return { sounds, poly, heard, grid };
}

describe('OT.R251 painted snow footsteps', () => {
  it('uses the snow under a foot without changing collision, including remote and spectator steps', () => {
    const { sounds, poly, heard } = scene();
    expect(sounds.material([2, 0, 2])).toBe(22);
    sounds.setSnowFootsteps(snowStepTriangles([draw(0)]));
    expect(sounds.material([2, 0, 2])).toBe(17);
    expect(sounds.materialAt([2, 0, 2])).toBe(17);
    expect(sounds.material([9, 0, 9])).toBe(22);
    sounds.playEvent({ kind: 'footfall', foot: 'right', clip: 'walk', position: null });
    expect(heard).toEqual([17]);
    expect(poly.material).toBe(22);
    sounds.setSnowFootsteps();
    expect(sounds.materialAt([2, 0, 2])).toBe(22);
  });
  it('follows sloped paint at the floor probe and rejects an underside or another level', () => {
    const { sounds } = scene();
    const slope = { ...draw(0), positions: new Float32Array([0, 0, 0, 0, 0, 10, 10, 4, 0]) };
    sounds.setSnowFootsteps(snowStepTriangles([slope]));
    expect(sounds.material([3, 0, 1])).toBe(17);
    expect(sounds.material([8, 0, 1])).toBe(22);
    expect(snowStepTriangles([{ ...slope, indices: new Uint32Array([0, 2, 1]) }])).toBeUndefined();
  });

  it('switches the lightweight match and its spectator back to the usual floor on map change', () => {
    const { grid } = scene();
    const hits: number[] = [];
    const audio = { onLand: (_speed: number, m: number) => hits.push(m), setFallTable() {}, setData() {}, roundCues: () => null };
    const walk = { grid: (): typeof grid | null => null, gridOfGround: () => grid };
    const sound = walkingSound(audio as unknown as GameAudio, walk as unknown as WalkMode, {} as FlyCamera, null);
    const data = {} as NonNullable<Parameters<typeof sound.setData>[0]>;
    sound.setData(data, snowStepTriangles([draw(0)]));
    sound.ladderLand(2, [2, 0, 2]);
    walk.grid = () => grid;
    sound.setData(data);
    sound.ladderLand(2, [2, 0, 2]);
    expect(hits).toEqual([17, 22]);
  });

  it('keeps indoor, covered, unpainted and missing floors separate, including a roof overhead', () => {
    const { sounds } = scene();
    sounds.setSnowFootsteps(snowStepTriangles([draw(0), draw(0.31, 'rug.tif')]));
    expect(sounds.material([2, 0, 2])).toBe(22);
    sounds.setSnowFootsteps(snowStepTriangles([draw(13)]));
    expect(sounds.material([2, 0, 2])).toBe(22);
    const inside = scene(1);
    inside.sounds.setSnowFootsteps(snowStepTriangles([draw(0)]));
    expect(inside.sounds.material([2, 0, 2])).toBe(22);
    expect(sounds.material([32, 0, 32])).toBe(0);
    expect(snowStepTriangles([draw(0, 'paving.tif'), { ...draw(0), alternate: true }])).toBeUndefined();
  });
});
