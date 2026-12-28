import { describe, expect, it } from 'vitest';
import { Matrix4, PerspectiveCamera, Vector3 } from 'three';
import { DEFAULT_GRID_PARAMS, type EffectProgram } from '@s2u/scene';
import { groundGrid, packGround } from '../src/mover';
import { bareMeta } from '../src/worldState';
import { walkingWorld, type WalkingWorldDeps } from '../src/xboxPrototype/walkingWorld';
import { worldChanges } from '../src/xboxPrototype/worldFrame';
import { worldPlacement } from '../src/xboxPrototype/worldPlacement';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { simMapFromBytes } from '../src/simMap';

/** Adapter regression: research 436's existing scene program must reach both Xbox renderers.
 * The synthetic camera positions are test inputs, not new game values. */
function adapter(map: WalkingWorldDeps['map']) {
  const grid = groundGrid(map.ground!);
  const walk: WalkingWorldDeps['walk'] = {
    gridOfGround: () => grid, grid: () => grid, feet: () => null, fireAim: () => null,
    mode: () => 'fly', isDead: () => false, isLocked: () => false, actionGateShut: () => false, traversal: () => null,
  };
  return walkingWorld({ map, walk, client: () => null, enabled: () => true, sound: () => null });
}

function checkFollow(map: WalkingWorldDeps['map'], path: string, offset: readonly number[], rest: ArrayLike<number>) {
  const world = adapter(map), changes = worldChanges();
  const placed = worldPlacement({ paths: [path], matrices: Float32Array.from(rest), alternate: false });
  const camera = new PerspectiveCamera();
  try {
    for (const [x, y, z, pitch] of [[1445, 16, 2370, 0], [1445, 16, 2370, Math.PI / 4], [1300, 260, 1200, -0.4]]) {
      camera.position.set(x!, y!, z!); camera.rotation.set(pitch!, 0.2, 0);
      // Deliberately leave matrixWorld stale: the adapter must use this frame's view.
      world.step(1 / 60, camera);
      const ops = changes.take(world.frame);
      expect(ops.some(op => op.kind === 'move' && op.path === path)).toBe(true);
      expect(placed.apply(ops)).toBe(true);
      const expected = new Vector3(offset[0], offset[1], offset[2]).applyMatrix4(camera.matrixWorld);
      const actual = new Vector3().setFromMatrixPosition(new Matrix4().fromArray(placed.matrices));
      // The journal and instance matrices use Float32 (the current render boundary).
      expect(actual.distanceTo(expected)).toBeLessThan(0.001);
      expect(placed.moved).toBe(true); // the raw renderer must discard the old static cull bound
    }
    const revision = world.frame.revision;
    world.dispose();
    camera.position.x += 100;
    world.step(1 / 60, camera);
    expect(world.frame.revision).toBe(revision);
    expect(world.frame.operations.size).toBe(0);
  } finally { world.dispose(); }
}

describe('Xbox sky follows the current camera through the render journal', () => {
  for (const offset of [[0, 0, 0], [0, -220, 0]]) {
    it(`forwards the scene translation at offset ${offset.join(',')}, including pitch and movement`, () => {
      const path = 'worldmodel/test_sky', rest = new Matrix4().makeTranslation(30, 40, 50).elements;
      const program: EffectProgram = { name: 'translate_sky', root: 0, flags: 0x21, nodes: ['NA', 'test_sky', 'camera'],
        sequences: [{ name: 's0', activation: 1, ops: [
          { op: 'translate', node: 1, ref: 2, flags: 1, xyz: offset }, { op: 'loop', count: null, seconds: null },
        ] }] as EffectProgram['sequences'] };
      const meta = { ...bareMeta('SYN'),
        instances: [{ id: 0, path, node: 'test_sky', modelName: 'worldmodel', root: path }],
        instanceByPath: new Map([[path, 0]]),
        scene: { destructibles: [], programs: [{ program, search: [0, 0, 0] as [number, number, number] }] },
        motion: { scrolled: [], translated: [path], frames: new Map([[path, { own: rest, world: rest }]]) },
        worlds: new Map([[path, rest]]),
      };
      checkFollow({ meta, ground: packGround(DEFAULT_GRID_PARAMS, [], []) }, path, offset, rest);
    });
  }
});

const MP81 = fixture('RUN/MP81.ZDB');
describe.skipIf(!MP81)(`Xbox Chain Reaction sky adapter${MP81 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it('moves the actual disc skyplane out of its authored placement using the existing camera program', () => {
    const map = simMapFromBytes(MP81!, 'RUN/MP81.ZDB'), path = 'worldmodel/sky_follow=sky_follow/skyplane';
    const rest = map.meta!.motion!.frames.get(path)!.world;
    // MP81's OBJECT_TRANSLATE_STATE vector: research 436 s3, held by skyFollow.devdisc.test.ts.
    checkFollow(map, path, [0, -220, 0], rest);
  });
});
