import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { placeActionRefused } from '../src/net/placeGate';
import { MoverSim, Traversal, Walker, type WalkInput } from '../src/sim';
import { holdBits, type Command } from '../src/net/protocol';

/**
 * LATER 1742 CANFIRE-CLIMB-ACTIONS (W5 batch 6 #45, a wrong build; atlas-parity's reading, pending review): r0004's
 * CanFire `FUN_005adae0` refuses six actions outright (D4:L503736-503749), the climb's: 0x2a `Climb crate`, 0x21
 * `Stand -> Hang`, 0x2c `Stand -> Ladder` (research 313 s1 item 1's types), and the statics r4 0x409e60 `Climb medium`,
 * 0x409e70 `Climb over` and 0x409e50 `Step up` (the r0004 anim-type table; research 391 s2.10 for 0x409e50). So a claymore
 * or a PMN placed mid-climb is refused, silently, as action gate 0's refusals are (research 392 s3), where the port
 * accepted it. The port's clips for the six (`../src/traversal` `CLIPS`): seal_climbcrate, seal_stand2hang,
 * seal_stand2ladder, seal_climb_medium, seal_climb_over, seal_step_up. The hang itself (`seal_hang`) and the climb up out
 * of it are not among the six.
 */

const mid = (clip: string, kind = 'climb') => ({ state: () => ({ kind, clip }) });
const standing = { action: null };

describe('LATER 1742: a placing asked mid-climb is refused, as r0004\'s CanFire refuses the six climb actions', () => {
  it.each(['seal_climbcrate', 'seal_stand2hang', 'seal_climb_medium', 'seal_climb_over', 'seal_step_up'])(
    '%s on the traversal: refused as climb', (clip) => {
      expect(placeActionRefused(standing, mid(clip))).toBe('climb');
    });

  // Stand -> Ladder is also in the ladder's clips (`LADDER_RELOAD_CLIPS`, action gate 0's prelude, 'ladder'): refused
  // either way; which of the two gates r0004 asks first at the placing is unread, so the reason is not pinned.
  it('seal_stand2ladder: refused (as ladder or as climb)', () => {
    expect(placeActionRefused(standing, mid('seal_stand2ladder'))).not.toBeNull();
  });

  // LATER 1742's review F1: the hang is not one of the six, but CanFire's posture test (r4 0x5adb10-0x5adb50) refuses an
  // actor state outside {0, 1, 2, 3, 6}, and every hang move runs in state 4 (research 313 s1.4, D:L442288-442293;
  // `NOFIRE_STATE_READING`). Was: pinned as accepted.
  it.each([['seal_hang', 'hang'], ['seal_hang2climbup', 'hangUp'], ['seal_hang', 'hangDown'], [null, 'hangDropFall']] as const)(
    '%s in %s (state 4, outside CanFire\'s states): refused as posture', (clip, kind) => {
      expect(placeActionRefused(standing, { state: () => ({ kind, clip }) })).toBe('posture');
    });

  it('no traversal, or one with nothing playing: not refused', () => {
    expect(placeActionRefused(standing, null)).toBeNull();
    expect(placeActionRefused(standing, { state: () => ({ kind: 'idle', clip: null }) })).toBeNull();
  });

  it("the ladder keeps its own answer ('ladder', action gate 0's prelude) -- Stand -> Ladder is the climb's entry, refused as climb", () => {
    expect(placeActionRefused(standing, mid('seal_climbladder', 'ladder'))).toBe('ladder');
  });
});

// traversal.test.ts's `climbWorld` (a 12-high crate, its sides climbable, appflags 4) and its walker.
const quad = (pts: number[], ditype: number, appflags = 0): WorldPoly => ({
  modelName: 'worldmodel', path: 'worldmodel/q', region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags, points: Float32Array.from(pts),
});
const floor = (x0: number, z0: number, x1: number, z1: number, y: number): WorldPoly => quad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], 3);
function crateWorld(h = 12, app = 4): { grid: Grid; polys: WorldPoly[] } {
  const [x0, z0, x1, z1] = [-10, -30, 10, 0];
  const polys = [
    floor(-100, -100, 100, 100, 0),
    quad([x0, 0, z1, x1, 0, z1, x1, h, z1, x0, h, z1], 2, app),
    quad([x0, 0, z0, x1, 0, z0, x1, h, z0, x0, h, z0], 2, app),
    quad([x0, 0, z0, x0, 0, z1, x0, h, z1, x0, h, z0], 2, app),
    quad([x1, 0, z0, x1, 0, z1, x1, h, z1, x1, h, z0], 2, app),
    floor(x0, z0, x1, z1, h),
  ];
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return { grid: buildGrid(params, [], [], polys, owners), polys };
}
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
const cmd = (seq: number, buttons = 0): Command => ({ seq, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons, stance: 0, weapon: 0 });

describe("LATER 1742 at the room's mover (MoverSim): a claymore hold code mid-climb lays no hold, as on the page", () => {
  it('mid Climb crate: refused (climb), counted; once the climb is done, the hold is laid', () => {
    const { grid, polys } = crateWorld();
    const w = new Walker(grid), t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 10, 12); w.state.yaw = 0;
    for (let i = 0; i < 120 && t.climbPrompt() === null; i++) w.tick(FORWARD);
    expect(t.climbPrompt()?.kind).toBe('low');
    t.action();
    const sim = new MoverSim(w, t);
    sim.apply(cmd(1));
    expect(t.state()).toMatchObject({ kind: 'climb', clip: 'seal_climbcrate' });
    const starts = w.holdStarts;
    sim.apply(cmd(2, holdBits('seal_place_claymore')));
    expect(w.holdStarts, 'no Place claymore laid mid-climb').toBe(starts);
    expect(sim.placeRefusals).toBe(1);
    let seq = 3;
    for (let i = 0; i < 400 && t.state().kind === 'climb'; i++) sim.apply(cmd(seq++));
    expect(t.state().kind).not.toBe('climb');
    for (let i = 0; i < 5; i++) sim.apply(cmd(seq++));
    sim.apply(cmd(seq++, holdBits('seal_place_claymore')));
    expect(w.holdStarts, 'laid on the crate top').toBe(starts + 1);
    expect(sim.placeRefusals).toBe(1);
  });
});
