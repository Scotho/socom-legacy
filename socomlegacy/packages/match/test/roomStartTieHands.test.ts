import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as scene from '@s2u/scene';

/**
 * LATER 1428: the page throws from the game frame its hand opens on, and the room's start-tie (`room.ts` `throwTied`,
 * LANE-KILL B-06, an adaptation) follows the same reading, `POSED_RELEASE_HAND_READING`.
 */
describe('LATER 1428: the room start-tie follows the page\'s own reading of the hand', () => {
  const src = readFileSync(resolve(import.meta.dirname, '../src/room.ts'), 'utf8');
  const at = src.indexOf('private throwTied(');
  const body = src.slice(at, src.indexOf('\n  }\n', at));

  it('the render-grid table is gone, from the scene and from the room', () => {
    expect(Object.keys(scene)).not.toContain('ROOM_START_TIE_RENDER_GRID_ADAPTATION');
    expect(src).not.toContain('ROOM_START_TIE_RENDER_GRID_ADAPTATION');
  });

  it('the frames of the reading it takes', () => {
    expect(at).toBeGreaterThan(0);
    expect(body).toContain('[...(POSED_RELEASE_HAND_READING[key]?.slice(0, 2) ?? []), RECORDED_RELEASE_HAND_READING[key]]');
    const [before, release, after] = scene.POSED_RELEASE_HAND_READING.standThrow!;
    expect(before[2]).toBeGreaterThan(-12);
    expect(release[2]).toBeGreaterThan(-12);
    expect(after[2]).toBeLessThan(-12);
  });

  it('the recorded hands stand within 0.25 of the reading\'s release frame, each its own clip\'s', () => {
    for (const key of Object.keys(scene.THROW_ANIMS) as scene.ThrowAnimKey[]) {
      const at = scene.RECORDED_RELEASE_HAND_READING[key], own = scene.POSED_RELEASE_HAND_READING[key]![1];
      expect(Math.hypot(at[0] - own[0], at[1] - own[1], at[2] - own[2]), key).toBeLessThan(0.25);
    }
  });

  it('every clip a hand throw plays has its reading', () => {
    expect(Object.keys(scene.POSED_RELEASE_HAND_READING).sort()).toEqual(Object.keys(scene.THROW_ANIMS).sort());
  });
});
