// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { EffectProgram } from '@s2u/scene';
import { bareMeta, WorldState } from '../src/worldState';
import { groundGrid, packGround } from '../src/mover';

const matrix = (x: number, y = 0, z = 0): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const PARENT = 'worldmodel/helicopter', NODE = `${PARENT}/firepoint`;
function setup() {
  const ground = packGround({ atomCount: 8192, posts: 16, cellDim: 200, cellsX: 1, cellsZ: 1, originX: 0, originZ: 0 }, [], []);
  const rest = matrix(100), child = matrix(110, 20, 30);
  const meta = { ...bareMeta('SYN'), worlds: new Map([[PARENT, rest], [NODE, child]]),
    fireNodes: new Map([[NODE, child]]), motion: { scrolled: [], frames: new Map([[PARENT, { own: rest, world: rest }]]) } };
  return new WorldState(meta, ground, groundGrid(ground));
}

describe('scripted fire uses the live composed node matrix', () => {
  it('resolves origin offsets and normalizes a nonzero direction-node transform after cancelling translation', () => {
    const world = setup();
    // A parent rotation/translation delta, as the renderer reports for a moved node.
    const delta = [0, 0, -2, 0, 0, 3, 0, 0, 4, 0, 0, 0, 50, 60, 70, 1];
    world.nodeMoved(PARENT, delta);
    const pose = world.fireTransform({ offset: [1, 2, 3], direction: [0.125, -0.25, -0.75] }, NODE, NODE, [4, 5, 6]);
    expect(pose?.point).toEqual([206, 141, -160]);
    const transformed = [-3, -0.75, -0.25], length = Math.hypot(...transformed);
    transformed.forEach((v, i) => expect(pose?.direction[i]).toBeCloseTo(v / length, 12));
  });

  it('resolves a posed ancestor without a drawing hook, preserving descendant placement', () => {
    const world = setup();
    const p: EffectProgram = { name: 'spin', nodes: ['NA', 'helicopter'], root: 0, flags: 0,
      sequences: [{ name: 'spin', activation: 1, ops: [{ op: 'motion', motion: {
        flags: 0x100, node: 1, lifetime: 0, angular: { w: [0, Math.PI / 2, 0], accel: [0, 0, 0] },
      } } as never] }] };
    world.runProgram(p, { root: null, nodes: [null, PARENT], caller: null, valve: null, silent: false });
    world.step(1);
    const pose = world.fireTransform({ direction: [0, 0, -0.5] }, NODE, NODE, null);
    expect(pose?.point[0]).toBeCloseTo(130);
    expect(pose?.point[2]).toBeCloseTo(-10);
    expect(pose?.direction[0]).toBeCloseTo(-1);
    expect(pose?.direction[2]).toBeCloseTo(0);
  });

  it('uses bare offset/context and raw direction for node zero, and refuses an unresolved named node', () => {
    const world = setup();
    expect(world.fireTransform({ offset: [1, 2, 3], direction: [0, 0, -0.5] }, null, null, [4, 5, 6]))
      .toEqual({ point: [5, 7, 9], direction: [0, 0, -0.5] });
    expect(world.fireTransform({}, 'missing', null, null)).toBeNull();
    expect(world.fireTransform({}, null, 'missing', null)).toBeNull();
  });
});
