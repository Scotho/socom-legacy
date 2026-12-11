import { describe, expect, it } from 'vitest';
import { buildGrid, type GridParams, type WorldPoly } from '@s2u/scene';
import { ACTION_CLIPS, Walker } from '../src/mover';

/**
 * LATER 1710 (simulation track; reading, pending review -- atlas-parity's read, non-author Opus,
 * `w-later1710-jumplength/reading.md` sha256 f2845f21...; the controller's ruling 2026-11-28: the ROOT fix, every action).
 * The stick's cut of a clip past its `NoInterrupt` (CanInterrupt `FUN_0058d250`, CZSealBody::Tick D4:L456866-456895) reads
 * the clip's phase BEFORE the update advances it. JUMP-CLIMB-OFFER-r0004 (measured, one console; zip sha256 6bba6f40...;
 * Table 6): with the stick held the standing Jump (`seal_jump`, NoInterrupt 0.7 from motion.rdr) is on top while the
 * phase is 0.68653 (row 23) and leaves on the update after the phase reads 0.71846 (row 24): 22 game frames at a steady
 * rate (the capture's 23rd row is one half-length update recurring every 57-58 rows, its source unknown). The port, frames
 * from 2: its clock runs 0.0159 a tick; before this fix it tested the phase AFTER the tick's advance, cutting at tick 43
 * (pre-advance phase 0.6858, under 0.7) -- 21.5 frames, one 60 Hz tick early.
 */
const poly = (path: string, points: number[]): WorldPoly => ({ modelName: 'worldmodel', path, region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0, appflags: 0, points: Float32Array.from(points) });
const flat = () => buildGrid({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 } as GridParams, [], [],
  [poly('floor', [-150, 0, -150, 150, 0, -150, 150, 0, 150, -150, 0, 150])], [{ modelName: 'worldmodel', path: 'floor', first: 0, count: 1 }]);

/** A standing jump pressed at rest, the stick then held (frames numbered from 2): the ticks run until `jump` leaves the top,
 * counting the tick that ends it. */
const jumpTicks = (stick: { forward: number; right: number }): number => {
  const w = new Walker(flat());
  expect(w.place(0, 0, 0)).toBe(true);
  let seq = 2;
  const tick = w.tick.bind(w);
  w.tick = (inp, dt) => { w.commandSeq = seq++; tick(inp, dt); };
  for (let i = 0; i < 30; i++) w.tick({ forward: 0, right: 0, boost: false });
  expect(w.jump()).toBe(true);
  expect(w.action?.name, 'the standing jump').toBe('jump');
  let n = 0;
  while (n < 200 && w.action?.name === 'jump') { w.tick({ ...stick, boost: false }); n++; }
  return n;
};

describe('LATER 1710: the NoInterrupt cut reads the phase before the update advances it', () => {
  // The cut's tick: index 44 (the 45th), the first whose pre-advance phase (0.7017) is past 0.7 -- the first tick of a game
  // frame, frames from 2, so `jump` is on top 44 ticks = 22 frames, the original's steady count. Before: the 44th tick
  // (pre-advance 0.6858). Open: the port's press tick against the original's push update (the capture's row 2).
  it("the standing jump under a held stick is cut on the 45th tick (22 game frames on top), the first whose pre-advance phase is past 0.7", () => {
    expect(ACTION_CLIPS.jump.noInterrupt).toBe(0.7);
    expect(jumpTicks({ forward: 1, right: 0 }), 'forward').toBe(45);
    expect(jumpTicks({ forward: 0, right: -1 }), 'left').toBe(45);
  });

  it('centred, the clip plays out its own length (IsDone at 0.95, FUN_0028da70): ended on the 60th tick, unchanged', () => {
    expect(jumpTicks({ forward: 0, right: 0 })).toBe(60);
  });
});
