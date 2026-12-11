import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { simMapFromBytes } from '../src/simMap';
import { JUMP_HEAD_READING, POSED_HEAD_READING, Walker } from '../src/mover';
import type { WalkInput } from '../src/walk';

/**
 * JUMP-POSED-HEAD (LATER 1364, B-20's fresh review F1; a playtest report, 2026-11-27: "invisible collision height prevents
 * players from jumping off the 2nd-floor middle building balcony on Desert Glory"; simulation track; reading, pending
 * review; research 230 s3.4): the jump's head ray starts from the head AS POSED, not from the stance's idle head.
 *
 * The read: `FUN_0057f150` (D:L441244-441288; socom2-decomp's `HasJumpHeadroom`, `seal_body.cpp:1109-1134`) takes the
 * head part in the body's space (`PartInSpace(seal->m_head, ...)`), adds 1, and casts 20 up on the SEAL's axis. A
 * running SEAL's head is lower than his idle one -- `POSED_HEAD_READING`'s forward run at a full stick 15.761 against
 * the idle stand's 17.394 (the original's run head 15.751-15.758, the note on `wallHeadLine`) -- so the running ray tops
 * at 36.761 over the feet where the idle head's topped at 38.394, and a roof between them refused a running jump the
 * original takes. Desert Glory's second-floor balconies stand under exactly such a roof: the third floor's balcony,
 * 37.00 over the floor (`building_wc2`, the fixture's own polygons).
 *
 * The first block is unit tests of the transcription on a synthetic roof; the second a fixture-tier run on MP6's hull
 * (`test-fixtures/RUN/MP6.ZDB`), skipped without it. No capture: LATER 1364's (a running jump on r0004 under a 37-38
 * ceiling) is still owed.
 */

const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };

const quad = (pts: number[], ditype: number): WorldPoly => ({
  modelName: 'worldmodel', path: 'worldmodel/q', region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags: 0, points: Float32Array.from(pts),
});
const floor = (y: number): WorldPoly => quad([-190, y, 190, 190, y, 190, 190, y, -190, -190, y, -190], 3);
/** A roof at `y`, facing down (the up ray enters it from its front), no floor and no wall (`m_ditype` 2). */
const roof = (y: number): WorldPoly => quad([-190, y, -190, 190, y, -190, 190, y, 190, -190, y, 190], 2);

function world(polys: WorldPoly[]): Grid {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}

/** A body under a roof `h` over the floor, in `stance`, moved 90 ticks under `input` (none: at rest). */
function under(h: number, input: WalkInput | null = null, stance: 'stand' | 'crouch' = 'stand'): Walker {
  const w = new Walker(world([floor(0), roof(h)]));
  w.place(0, 1, 150); w.settle(); w.state.yaw = 0;
  if (stance === 'crouch') w.stance = 'crouch';
  for (let i = 0; i < 30; i++) w.tick(STILL);
  if (input) for (let i = 0; i < 90; i++) w.tick(input);
  return w;
}

const IDLE_STAND = 17.394, RAY = 1 + 20;                            // `IDLE_HEAD`; `FUN_0057f150`'s + 1 and its 20 up
const RUN = POSED_HEAD_READING.stand.forward[9];                    // the forward run at a full stick: 15.761

describe("JUMP-POSED-HEAD: the jump's head ray starts from the posed head (FUN_0057f150; LATER 1364)", () => {
  it("names the reading, and the two heads' tops: the idle stand 38.394, the full run 36.761", () => {
    expect(JUMP_HEAD_READING).toBe('posed');
    expect(IDLE_STAND + RAY).toBeCloseTo(38.394, 3);
    expect(RUN + RAY).toBeCloseTo(36.761, 3);
  });

  it('at rest under a roof 37 over the floor: the idle head, the ray closed, the standing jump refused (B-20, unchanged)', () => {
    const w = under(37);
    expect(w.jumpClear()).toBe(false);
    expect(w.jump()).toBe(false);
    expect(under(38.5).jumpClear()).toBe(true);                     // over the idle head's 38.394
  });

  it('at a full run under the same roof: the run\'s posed head, the ray clear, the running jump TAKEN', () => {
    const w = under(37, FORWARD);
    expect(w.ground.state).toBe('stand');
    expect(w.ground.forward).toBeCloseTo(1, 6);
    expect(w.jumpClear()).toBe(true);
    expect(w.jump()).toBe(true);
    expect(w.action?.name).toBe('launch');                          // the running jump
  });

  it('at a full run under a roof 36.7 over the floor: inside the run\'s own ray (36.761), refused', () => {
    const w = under(36.7, FORWARD);
    expect(w.jumpClear()).toBe(false);
    expect(w.jump()).toBe(false);
  });

  it('a crouch run plays the standing run: its head is the standing table\'s, not the crouch idle\'s (D13\'s crouch-running half)', () => {
    // The crouch idle head 10.138 topped the ray at 31.138, so a crouch run jumped under any roof over that.
    const low = under(34, FORWARD, 'crouch');
    expect(low.stance).toBe('crouch');
    expect(low.posture).toBe('stand');                              // the crouch run
    expect(low.jumpClear()).toBe(false);                            // 36.761 meets the 34 roof
    expect(under(37, FORWARD, 'crouch').jumpClear()).toBe(true);
  });

  it('a crouch walk: the crouch walk\'s posed head 13.122 (its ray tops 34.122), over the crouch idle\'s 10.138', () => {
    const part: WalkInput = { forward: 0.5, right: 0, boost: false };
    const w = under(34, part, 'crouch');
    expect(w.posture).toBe('crouch');
    expect(w.jumpClear()).toBe(false);                              // 34.122 meets the 34 roof (the idle's 31.138 did not)
    expect(under(34.3, part, 'crouch').jumpClear()).toBe(true);
    expect(under(31.5, null, 'crouch').jumpClear()).toBe(true);     // at rest crouched: the idle 10.138, top 31.138
    expect(under(31, null, 'crouch').jumpClear()).toBe(false);
  });
});

const MP6 = fixture('RUN/MP6.ZDB');
describe.skipIf(!MP6)(`JUMP-POSED-HEAD: Desert Glory's second-floor balcony, the middle building${MP6 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  const map = MP6 ? simMapFromBytes(MP6, 'RUN/MP6.ZDB') : null;
  /**
   * The east side's southern balcony: floor y 40 about (1632, 1558); its rail `worldmodel/building_wc2` (y 40-52), the
   * inner face at x 1641.89; over it `worldmodel/building_wc2/fl2di2` at y 77, facing down.
   */
  const BALCONY_Z = 1558, RAIL_X = 1645;
  const at = (x: number): Walker => {
    const w = new Walker(map!.grid);
    expect(w.place(x, 42, BALCONY_Z), `placed at ${x}`).toBe(true);
    expect(w.state.y, `on the second floor at ${x}`).toBeCloseTo(40, 0);
    w.state.yaw = -90;                                              // facing +x, at the rail
    return w;
  };

  it('standing on the balcony: the ray meets the third floor\'s balcony 37 over the feet, the standing jump refused', () => {
    const w = at(1632);
    for (let i = 0; i < 5; i++) w.tick(STILL);
    expect(w.jumpClear()).toBe(false);
    expect(w.jump()).toBe(false);
  });

  it('run from the room out onto the balcony and jump: taken, over the rail and down to the ground', () => {
    const w = at(1600);
    w.tick(STILL);
    let ticks = 0;
    while (w.state.x < 1626 && ticks++ < 200) w.tick(FORWARD);      // out through the doorway, onto the balcony at a run
    expect(w.state.x).toBeGreaterThanOrEqual(1626);
    expect(w.state.x).toBeLessThan(1636);
    expect(w.state.y).toBeCloseTo(40, 0);
    expect(w.jumpClear()).toBe(true);
    expect(w.jump()).toBe(true);
    for (let i = 0; i < 240; i++) w.tick(FORWARD);
    expect(w.state.x).toBeGreaterThan(RAIL_X);                      // over the 12-high rail
    expect(w.state.y).toBeLessThan(5);                              // on the ground below
  });
});
