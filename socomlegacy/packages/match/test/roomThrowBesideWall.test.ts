import { describe, expect, it } from 'vitest';
import { actorToWorldDir, actorToWorldPoint, maxThrowDistance, throwVelocity, type CollisionOwner, type GridParams, type SpawnSlot, type WorldPoly } from '@s2u/scene';
import { groundGrid, packGround, type SimMap } from '../../viewer/src/sim';
import { handOpenClear, throwClear } from '../../viewer/src/throwCommit';
import { stage } from './throwRoomLeniencySweep';

/**
 * The room takes a throw when no surface stands between a hand it knows and the throw's start (`room.ts` `throwTied`,
 * research 256 §5.2). A full standing throw is sent beside a wall, over looks from level to 60 up, wherever the page's own checks let it go.
 */
type V3 = [number, number, number];
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
};
const slot = (side: 0 | 1, x: number): SpawnSlot => ({ side, index: 0, position: [x, 0, -300], onFloor: true, step: side === 0 ? 2 : 6, facing: [side === 0 ? 1 : -1, 0], loc: { map: 0, x: 0, z: 0 } });
/** A wall `ahead` of the body at (100, 100) facing -z, `top` high; more than one distance, more than one wall. */
function world(ahead: number | readonly number[], top: number): SimMap {
  const walls = [ahead].flat().map((a) => 100 - a);
  const polys: WorldPoly[] = [FLOOR, ...walls.map((z): WorldPoly => ({ ...FLOOR, path: 'worldmodel/wall', ditype: 2, points: Float32Array.from([0, 0, z, 200, 0, z, 200, top, z, 0, top, z]) }))];
  const owners: CollisionOwner[] = polys.map((q, i) => ({ modelName: 'worldmodel', path: `${q.path}0`, first: i, count: 1 }));
  const ground = packGround(PARAMS, polys, owners);
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots: [slot(0, -400), slot(1, 400)], respawns: [], notes: [] };
}
const TOPS = [20, 22.5, 25, 30, 38, 60], AHEAD = [9.5, 9.95, 10.01, 10.05, 10.1, 10.15, 10.2, 10.25, 10.5, 11, 11.7, 12], LOOKS = [0, 10, 20, 35, 50, 60], POWERS = [0.895, 1];

/** Every full standing throw from `hand` the page's own checks let go beside the walls: how many, and those the room refused. */
function thrown(hand: V3, aheads: readonly number[] = AHEAD, tops: readonly number[] = TOPS): { let: number; refused: string[] } {
  const out = { let: 0, refused: [] as string[] };
  for (const top of tops) for (const ahead of aheads) {
    const w = world(ahead, top), s = stage(w, 'stand', [100, 0, 100], 0);
    for (const look of LOOKS) {
      s.look(look);
      const at = s.settled(), yaw = s.yaw(), aim = Math.sin((look * Math.PI) / 180);
      const snap = { feet: [...at], yaw, pitch: look, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand', landing: null, jumps: 0 } as never;
      for (const power of POWERS) {
        if (!(throwClear(w.grid, snap, power, aim) && handOpenClear(w.grid, snap, power, aim))) continue;
        out.let++;
        const r = s.send(actorToWorldPoint(at, yaw, hand), actorToWorldDir(yaw, throwVelocity(power, aim, hand, maxThrowDistance('stand')).velocity));
        if (!r.taken) out.refused.push(`wall ${top} at ${ahead}, look ${look}, power ${power}: ${JSON.stringify(r.drops)}`);
      }
    }
  }
  return out;
}

describe('a full standing throw beside a wall', () => {
  for (const [name, hand] of [
    ["the original's recorded hand, as Desert Glory's soldier has it", [3.97, 21.86, -10.21]], ["the same as Desert Glory's page sent it", [3.972728, 21.857374, -10.207685]],
    ["the test soldier's hand", [3.929, 21.927, -10.031]], ["one more hand", [6.32, 22.05, -2.23]],
  ] as [string, V3][]) {
    it(`${name}: 394 throws the page lets go, none refused`, () => {
      const t = thrown(hand);
      expect(t.let).toBe(394);
      expect(t.refused).toEqual([]);
    });
  }

  it('a start half a unit past the recorded hand, a wall between the two, is refused each time', () => {
    // (The 20 wall ends under the hand: nothing stands between there.)
    const t = thrown([3.97, 21.86, -10.71], [10.25, 10.4, 10.6, 10.7], TOPS.filter((top) => top > 20));
    expect(t.let).toBeGreaterThan(50);
    expect(t.refused).toHaveLength(t.let);
    for (const l of t.refused) expect(l).toContain('throw: hand untied');
  });

  it('a start past a wall is refused', () => {
    for (const ahead of [10.5, 11, 12]) for (const start of [ahead + 0.3, 15]) {
      const w = world(ahead, 60), s = stage(w, 'stand', [100, 0, 100], 0);
      s.look(0);
      const hand: V3 = [3.97, 21.86, -start];
      const r = s.send(actorToWorldPoint(s.settled(), s.yaw(), hand), actorToWorldDir(s.yaw(), throwVelocity(1, 0, hand, maxThrowDistance('stand')).velocity));
      expect([ahead, start, r.taken, r.drops]).toEqual([ahead, start, false, { 'throw: hand untied': 1 }]);
    }
  });

  /** Whether the room knows a hand on `hand`'s side of the wall `ahead`, for a throw from the wall's body as it stands. */
  const tied = (ahead: number | readonly number[], hand: V3, stance: 'stand' | 'crouch', power = 1): boolean => (stage(world(ahead, 60), 'stand', [100, 0, 160], 0).room as unknown as {
    throwTied(frames: readonly object[], from: readonly number[], stances: readonly string[], power: number, aimSin: number): boolean;
  }).throwTied([{ feet: [100, 0, 100], yaw: 0, velocity: [0, 0, 0], peeking: 0 }], actorToWorldPoint([100, 0, 100], 0, hand), [stance], power, 0);

  it("a recorded hand belongs to its own throw", () => {
    expect(tied(10.1, [3.97, 21.86, -10.21], 'stand')).toBe(true);
    expect(tied(10.1, [3.97, 21.86, -10.21], 'crouch')).toBe(false);
  });

  it("one more hand, for one throw alone", () => {

    const pair = [2.13, 2.33], hand: V3 = [6.319, 22.051, -2.231];
    expect(tied(pair, hand, 'stand')).toBe(true);
    expect(tied(pair, hand, 'stand', 0.2), 'a toss').toBe(false);
    expect(tied(pair, hand, 'crouch'), 'crouched').toBe(false);
  });
});
