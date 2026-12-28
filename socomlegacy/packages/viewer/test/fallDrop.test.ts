import { describe, expect, it } from 'vitest';
import type { CollisionOwner, GridParams, WorldPoly } from '@s2u/scene';
import { groundGrid, packGround, Walker } from '../src/sim';
import { applyFall, fallDamageFraction, freshHealth, MP_HEALTH, PARTS } from '../src/net/damage';

/**
 * A drop from rest at six heights, through the port's real mover, against the rig's fall-damage capture (R145).
 *
 * WHAT WAS MEASURED (a capture of the original, pending review; one match, MP12; by PLACEMENT): bodies set at rest in
 * the air over flat ground by a set-up write and left to fall, the placement logged; the six healths read every row;
 * the armour never changed. The loss was one fraction of each health's maximum, the same on all six:
 *   50 u: 0;  56 u: 0;  62 u: 0.143 (x 0.857);  75 u: 0.381 (x 0.619);  90 u: 0.614 (x 0.386);  120 u: dead.
 * The record: `evidence/weekend-mega-2026-11-14/rig/RELAY1-mp12-B3-fall-damage-B1-closed-1302Z.md` on the sprint's hub
 * (the 56 u and 75 u rows added by the main controller's relay of the same session). The port's curve is research 151
 * (`../src/net/damage` `fallDamageFraction`, `applyFall`, `FALL_SPEEDS`): (v - light) / (death - light) on the
 * landing's contact speed.
 *
 * THE FRAME ORDER (research 151 s10.1, re-read 2026-12-15, pending review): each game frame adds g dt to the fall speed
 * and moves the height (`FUN_0059b440` D:L456496-456498); without the flag it tests the floor and lands on the first
 * frame k with h <= g dt^2 k (k + 1) / 2, carrying k g dt. A placed living body is pushed its fall WITH the flag
 * (`FUN_005af930` D:L466956-466970, `FUN_0057e050` D:L440726-440728): the clamp lifts it on frame k and clears the flag
 * (D:L456314-456323), and it lands on k + 1 at (k + 1) g dt -- the capture's 62, 75, 90 and 120 u rows exactly.
 *
 * AS BUILT (`FALL_FLAG_PLACED_READING` 'flagged'; LATER 1240 / 2652, [c] on agent/fall-landing-frame): the 62-120 u rows
 * pass. THE 56 u ROW, SETTLED by PC 1's placed drops (r0004 PINE PCSX2, MP8 land01, standing, 2026-12-15; research 151
 * s10.9): on steady frames (two vsyncs a game frame) a 56 u placed drop reaches the floor at 164.667 and loses 0.0270 --
 * the flagged fall's k + 1. R145's "56 u: no loss" is best read as what PC 1's h56-t1 shows: a game frame of ONE vsync
 * mid-fall (half its dt) put that contact at 160.754 and the loss at 0 -- pacing, not the height (R145's own pacing is
 * unrecorded, and an error in its stated height is not ruled out). So the 56 u case below
 * is PC 1's steady row; R145's stays in MEASURED as recorded. Evidence kind: unit test over synthetic geometry (one flat
 * floor); no disc data. The harness is `test/knock.test.ts`'s `flat()` and its drop (`state.y`, `setAirborne(true)`, idle ticks).
 */

const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-1000, 0, -1000, 1000, 0, -1000, 1000, 0, 1000, -1000, 0, 1000]),
};

function flat(): Walker {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  const w = new Walker(groundGrid(packGround(params, [FLOOR], owners)));
  w.place(0, 20, 0);
  w.settle();
  return w;
}

const STILL = { forward: 0, right: 0, boost: false };
/**
 * One game frame's g dt (g 235, the frame 525 / 15734 s): the frames a fall took are its contact speed over this. (The
 * landing's `airTime` sums 60 Hz ticks and reads half a frame long: it gave 21 / 22 / 23 / 25 / 27 / 31 here, one too
 * many each.)
 */
const G_DT = 235 * (525 / 15734);

interface Drop { h: number; speed: number; frames: number; loss: number; dead: boolean; hp: number[] }

/** A body at rest `h` over the floor, no stick, stepped until it lands: its contact speed and what the landing takes. */
function drop(h: number): Drop {
  const w = flat();
  w.state.y = h;
  w.setAirborne(true);
  for (let i = 0; i < 10 * 60 && w.airborne; i++) w.tick(STILL);
  expect(w.airborne, `${h} u: landed`).toBe(false);
  const landing = w.landing!;
  expect(landing).not.toBeNull();
  const health = freshHealth();
  const dead = applyFall(health, landing.speed);
  return { h, speed: landing.speed, frames: Math.round(landing.speed / G_DT), loss: fallDamageFraction(landing.speed), dead, hp: [...health.hp] };
}

/** The measured loss of each health as a fraction of its maximum (1: dead). */
const MEASURED: readonly (readonly [number, number])[] = [[50, 0], [56, 0], [62, 0.143], [75, 0.381], [90, 0.614], [120, 1]];

describe('a drop from rest against the rig\'s fall-damage capture (MP12, by placement, pending review; R145: a red kept)', () => {
  it('50 u: no loss (measured: 0 -- a capture of the original by placement, pending review)', () => {
    const d = drop(50);
    expect(d.loss).toBeLessThanOrEqual(0 + 0.01);
    for (let i = 0; i < PARTS; i++) expect(d.hp[i], `part ${i}`).toBeCloseTo(MP_HEALTH[i]! * (1 - 0), 1);
  });

  // FALL_FLAG_PLACED_READING 'flagged': 56 u reaches the floor on frame 21 (164.67) and lands on 22 at 172.5 u/s, a loss
  // of 0.027. SETTLED by PC 1's steady placed drop (h56-t3: contact 164.667, loss 0.0270, the health read to 4 places);
  // R145's "no loss" (MEASURED below) is best read as PC 1's h56-t1 shows it: a one-vsync frame mid-fall put that
  // contact at 160.754 and the loss at 0 (research 151 s10.9; R145's pacing unrecorded, its stated height not ruled out). *Was* an it.fails held on R145's row.
  it('56 u: PC 1\'s steady placed drop loses 0.0270 (contact 164.667); R145\'s no loss fits a one-vsync frame mid-fall (as PC 1\'s h56-t1, 160.754)', () => {
    const d = drop(56);
    expect(d.speed - G_DT).toBeCloseTo(164.667, 1);
    expect(Math.abs(d.loss - 0.0270), `loss ${d.loss}`).toBeLessThanOrEqual(0.0005);
  });

  // FALL_FLAG_PLACED_READING 'flagged' (LATER 2652 / 1240; research 151 s10.4): the placed drop falls under the flag
  // and lands a game frame after its contact frame, so the loss is the curve's at k + 1 frames -- the measured row.
  it('62 u: every health x 0.857 (measured loss 0.143 -- a capture of the original by placement, pending review)', () => {
    const d = drop(62);
    expect(Math.abs(d.loss - 0.143), `loss ${d.loss}`).toBeLessThanOrEqual(0.01);
    expect(d.dead).toBe(false);
  });

  // FALL_FLAG_PLACED_READING 'flagged' (LATER 2652 / 1240; research 151 s10.4): the placed drop falls under the flag
  // and lands a game frame after its contact frame, so the loss is the curve's at k + 1 frames -- the measured row.
  it('75 u: every health x 0.619 (measured loss 0.381 -- a capture of the original by placement, pending review)', () => {
    const d = drop(75);
    expect(Math.abs(d.loss - 0.381), `loss ${d.loss}`).toBeLessThanOrEqual(0.01);
    expect(d.dead).toBe(false);
  });

  // FALL_FLAG_PLACED_READING 'flagged' (LATER 2652 / 1240; research 151 s10.4): the placed drop falls under the flag
  // and lands a game frame after its contact frame, so the loss is the curve's at k + 1 frames -- the measured row.
  it('90 u: every health x 0.386 (measured loss 0.614 -- a capture of the original by placement, pending review)', () => {
    const d = drop(90);
    expect(Math.abs(d.loss - 0.614), `loss ${d.loss}`).toBeLessThanOrEqual(0.01);
    expect(d.dead).toBe(false);
  });

  // FALL_FLAG_PLACED_READING 'flagged' (LATER 2652 / 1240; research 151 s10.4): the placed drop falls under the flag
  // and lands a game frame after its contact frame, so the loss is the curve's at k + 1 frames -- the measured row.
  it('120 u: dead, all six healths 0 (measured -- a capture of the original by placement, pending review)', () => {
    const d = drop(120);
    expect(d.dead).toBe(true);
    expect(d.hp).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('informational: the port\'s landing speed, frames in the air and loss beside the measured loss (asserts only six rows)', () => {
    const rows = MEASURED.map(([h, measured]) => {
      const d = drop(h);
      return { h, speed: Number(d.speed.toFixed(2)), frames: d.frames, portLoss: d.dead ? 'dead' : Number(d.loss.toFixed(3)), measured: measured === 1 ? 'dead' : measured };
    });
    console.log(['h | port speed u/s | frames (30 Hz) | port loss | measured loss', ...rows.map((r) =>
      `${r.h} | ${r.speed} | ${r.frames} | ${r.portLoss} | ${r.measured}`)].join('\n'));
    expect(rows).toHaveLength(6);
  });
});
