import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { AUTO_STEP_UP_OWNER_SETTING } from '../src/mover';
import { MoverSim } from '../src/net/moverSim';
import { Button, type Command } from '../src/net/protocol';
import { Traversal, type TraversalEvent } from '../src/traversal';
import { Walker, type WalkInput } from '../src/walk';

/**
 * AUTO-STEP-UP-SETTING (the owner's setting, 2026-12-05: "verify that we've scoped and finished the auto stepup
 * setting", then "Try for Sunday"; `AUTO_STEP_UP_OWNER_SETTING`, `Walker.autoStepUp`). The original steps a body up
 * onto an appflags-4 ledge 5 < h <= 10 high with no press (`../src/climb` `planClimb`'s `automatic`; `FUN_005b3ce0`
 * D:L469246, D:L469270-469274; `CLIMB_STEP_UP_STICK_READING`). ON (the default) is that, unchanged. OFF is the owner's
 * departure: nothing starts by itself; the climb icon stays up (`Traversal.climbPrompt`) and the Action press runs the
 * SAME step-up. The room's mover takes it from the command (`Command.manualStepUp`, laid by `MoverSim.prepare` on a
 * command that states the player's settings), never for an AI seat. Synthetic hulls, no disc: the 8-high appflags-4
 * box with a floor on top of `stepUpFloorGuard.test.ts` (its `stepWorld(true)`).
 */

const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
const STILL: WalkInput = { forward: 0, right: 0, boost: false };

const quad = (pts: number[], ditype: number, appflags = 0, path = 'worldmodel/q'): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags, points: Float32Array.from(pts),
});
const floor = (x0: number, z0: number, x1: number, z1: number, y: number): WorldPoly => quad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], 3);

function world(polys: WorldPoly[]): Grid {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}

/** `stepUpFloorGuard.test.ts`'s `stepWorld(true)`: an 8-high appflags-4 box from (-10, -30) to (10, 0), a floor on top. */
function stepWorld(): { grid: Grid; polys: WorldPoly[] } {
  const x0 = -10, z0 = -30, x1 = 10, z1 = 0, h = 8, app = 4;
  const sides = [
    quad([x0, 0, z1, x1, 0, z1, x1, h, z1, x0, h, z1], 2, app),
    quad([x0, 0, z0, x1, 0, z0, x1, h, z0, x0, h, z0], 2, app),
    quad([x0, 0, z0, x0, 0, z1, x0, h, z1, x0, h, z0], 2, app),
    quad([x1, 0, z0, x1, 0, z1, x1, h, z1, x1, h, z0], 2, app),
  ];
  const polys = [floor(-100, -100, 100, 100, 0), ...sides, floor(x0, z0, x1, z1, h)];
  return { grid: world(polys), polys };
}

function walker(polys: WorldPoly[], grid: Grid): { w: Walker; t: Traversal; events: TraversalEvent[] } {
  const w = new Walker(grid), t = new Traversal(grid, polys);
  w.driver = t;
  const events: TraversalEvent[] = [];
  t.on((e) => events.push(e));
  w.place(0, 10, 12);
  w.state.yaw = 0;
  return { w, t, events };
}

/** One tick's row: the move, the feet, the stance -- what ON must leave exactly as it was. */
const row = (i: number, w: Walker, t: Traversal): string =>
  [i, t.state().kind, w.state.x.toFixed(9), w.state.y.toFixed(9), w.state.z.toFixed(9), w.stance, w.state.vx.toFixed(9), w.state.vz.toFixed(9)].join(' ');

describe("AUTO-STEP-UP-SETTING: the owner's setting on the walker (Walker.autoStepUp)", () => {
  it('ON is the default: the named default is true, and a new walker steps up by itself', () => {
    expect(AUTO_STEP_UP_OWNER_SETTING).toBe(true);
    const { grid, polys } = stepWorld();
    const { w, t, events } = walker(polys, grid);
    expect(w.autoStepUp).toBe(true);
    for (let i = 0; i < 200 && events.length === 0; i++) w.tick(FORWARD);
    expect(events[0]).toEqual({ type: 'climbStart', kind: 'step' });
    for (let i = 0; i < 400 && t.state().kind !== 'none'; i++) w.tick(STILL);
    expect(w.state.y).toBeCloseTo(8, 6);
  });

  it('ON laid explicitly runs the same tick trace as an untouched walker (byte-identical to the original)', () => {
    const { grid, polys } = stepWorld();
    const plain = walker(polys, grid), on = walker(polys, grid);
    on.w.autoStepUp = true;
    const a: string[] = [], b: string[] = [];
    for (let i = 0; i < 400; i++) {
      const input = i < 200 ? FORWARD : STILL;
      plain.w.tick(input); on.w.tick(input);
      a.push(row(i, plain.w, plain.t)); b.push(row(i, on.w, on.t));
    }
    expect(b).toEqual(a);
    expect(on.events).toEqual(plain.events);
  });

  it('OFF: no step-up starts by itself in 300 ticks of walking into the ledge; the feet stay on the floor; the icon shows', () => {
    const { grid, polys } = stepWorld();
    const { w, t, events } = walker(polys, grid);
    w.autoStepUp = false;
    let offered = 0;
    for (let i = 0; i < 300; i++) {
      w.tick(FORWARD);
      const p = t.climbPrompt();
      if (p?.visible && p.kind === 'step' && p.automatic) offered++;
      expect(t.state().kind, `tick ${i}`).toBe('none');
      expect(w.state.y, `tick ${i}: the feet on the floor`).toBeCloseTo(0, 6);
      expect(w.state.z, `tick ${i}: the feet in front of the face`).toBeGreaterThan(0);
    }
    expect(events.filter((e) => e.type === 'climbStart')).toEqual([]);
    expect(offered, 'the step-up is still offered: the climb icon shows').toBeGreaterThan(0);
  });

  it('OFF: one Action press runs the same step-up, onto the top at y 8', () => {
    const { grid, polys } = stepWorld();
    const { w, t, events } = walker(polys, grid);
    w.autoStepUp = false;
    for (let i = 0; i < 300; i++) w.tick(FORWARD);
    for (let i = 0; i < 60 && t.climbPrompt() === null; i++) w.tick(FORWARD);
    expect(t.climbPrompt()?.kind).toBe('step');
    expect(events).toEqual([]);
    for (let k = 0; k < 10 && events.length === 0; k++) { t.action(); w.tick(FORWARD); }
    expect(events[0]).toEqual({ type: 'climbStart', kind: 'step' });
    for (let i = 0; i < 400 && t.state().kind !== 'none'; i++) w.tick(STILL);
    expect(w.state.y).toBeCloseTo(8, 6);
  });
});

// ---- the room's mover: the setting rides the command (Command.manualStepUp), laid by MoverSim.prepare ----------------

/** A seat's mover on the shared grid, facing the ledge from z 12. */
function seat(grid: Grid, polys: WorldPoly[], ai = false): { sim: MoverSim; t: Traversal; events: TraversalEvent[] } {
  const w = new Walker(grid), t = new Traversal(grid, polys), sim = new MoverSim(w, t);
  sim.ai = ai;
  const events: TraversalEvent[] = [];
  t.on((e) => events.push(e));
  w.place(0, 10, 12);
  w.state.yaw = 0;
  return { sim, t, events };
}
const cmd = (seq: number, over: Partial<Command> = {}): Command =>
  ({ seq, forward: 1, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0, separate: false, ...over });

describe('AUTO-STEP-UP-SETTING: the room\'s mover takes the setting from the command (MoverSim.prepare)', () => {
  it('two seats on one grid: the seat whose commands carry manualStepUp stays down, the other steps up; an AI seat steps up whatever its command says', () => {
    const { grid, polys } = stepWorld();
    const manual = seat(grid, polys), auto = seat(grid, polys), bot = seat(grid, polys, true);
    // The stick let go once a climb has started, so a body on the top does not walk on off its far side.
    const stick = (m: { events: TraversalEvent[] }): number => (m.events.length > 0 ? 0 : 1);
    for (let s = 1; s <= 300; s++) {
      manual.sim.apply(cmd(s, { manualStepUp: true, forward: stick(manual) }));
      auto.sim.apply(cmd(s, { forward: stick(auto) }));
      bot.sim.apply(cmd(s, { manualStepUp: true, forward: stick(bot) }));
    }
    expect(manual.sim.walker.autoStepUp).toBe(false);
    expect(manual.events).toEqual([]);
    expect(manual.t.state().kind).toBe('none');
    expect(manual.sim.walker.state.y).toBeCloseTo(0, 6);
    expect(manual.t.climbPrompt()?.kind).toBe('step');
    expect(auto.sim.walker.autoStepUp).toBe(true);
    expect(auto.events[0]).toEqual({ type: 'climbStart', kind: 'step' });
    expect(auto.sim.walker.state.y).toBeCloseTo(8, 6);
    expect(bot.sim.walker.autoStepUp).toBe(true);
    expect(bot.events[0]).toEqual({ type: 'climbStart', kind: 'step' });
    expect(bot.sim.walker.state.y).toBeCloseTo(8, 6);
  });

  it("the manual seat's Action command runs the same step-up on the room's mover", () => {
    const { grid, polys } = stepWorld();
    const manual = seat(grid, polys);
    let s = 0;
    for (; s < 300; ) manual.sim.apply(cmd(++s, { manualStepUp: true }));
    expect(manual.events).toEqual([]);
    for (let k = 0; k < 10 && manual.events.length === 0; k++) manual.sim.apply(cmd(++s, { manualStepUp: true, buttons: Button.Action }));
    expect(manual.events[0]).toEqual({ type: 'climbStart', kind: 'step' });
    for (let i = 0; i < 400 && manual.t.state().kind !== 'none'; i++) manual.sim.apply(cmd(++s, { manualStepUp: true, forward: 0 }));
    expect(manual.sim.walker.state.y).toBeCloseTo(8, 6);
  });

  it('a command that states nothing (no `separate`: the room\'s own stall command, a test\'s) keeps the last value', () => {
    const { grid, polys } = stepWorld();
    const { sim } = seat(grid, polys);
    sim.apply(cmd(1, { manualStepUp: true }));
    expect(sim.walker.autoStepUp).toBe(false);
    const { separate: _separate, ...bare } = cmd(2, { forward: 0 });
    sim.apply(bare);
    expect(sim.walker.autoStepUp, 'kept OFF').toBe(false);
    sim.apply(cmd(3));
    expect(sim.walker.autoStepUp, 'a stating command without the bit: ON').toBe(true);
    const { separate: _s2, ...bare2 } = cmd(4, { forward: 0, manualStepUp: true });
    sim.apply(bare2);
    expect(sim.walker.autoStepUp, 'the bit without a stating command is not read').toBe(true);
  });

  it('an AI seat is always ON, even on a stating command with the bit', () => {
    const { grid, polys } = stepWorld();
    const { sim } = seat(grid, polys, true);
    sim.walker.autoStepUp = false;
    sim.apply(cmd(1, { manualStepUp: true }));
    expect(sim.walker.autoStepUp).toBe(true);
  });
});
