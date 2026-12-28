// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { GAME_FRAME_DT } from '@s2u/scene';
import { loadMap } from '../src/loadMap';
import { groundGrid, groundPolygons, TICK, Walker } from '../src/walk';
import { Traversal, TRAVERSAL_CLIPS } from '../src/traversal';
import { clipsFromPack } from '../src/motionTable';

/**
 * C4 (research 151 s10.8; `FALL_FLAG_HANG_DROP_READING`): the hang's jump-down at MP8's `worldmodel/climb08` (h 28.94),
 * scored against HANGDROP-PC1 (PC 1, r0004 PINE PCSX2 on the online pair, 2026-12-16, three trials, one machine, not
 * scored by the harness; the record private to the rig and the hub, its numbers decoded here): per game frame from the
 * let-go the `+0x1061` byte read 0x04 on EVERY frame f0-f40 of all three trials (bit 1, the fall flag, never set), and
 * the fall speed `+0x1340` grew 7.841 / 7.842 a frame (f10-f19 in t1 and t2, f11-f19 in t3) to 78.413 (70.572 in t3)
 * and then read 0 (the landing). The port, on the disc's MP8 with the disc's clips at PC 1's placement, the stick held
 * back: the same flag (none) and the same gravity step. NOT the same: the drop's own motion -- the port hands off to its
 * fall at its frame 8 and lands at frame 14 at 53.74 u/s; the original's speed grows only from f10, after its altitude
 * snaps at f9, and lands at f20 at 78.41 (six frames and 24.7 u/s; no damage either way, both under 170.70): named
 * HANG-DROP-FALL, not cured here. The entry differs too (HANG-ENTRY): the original offered the hang 12 u out with no
 * contact; the port offers it on the wall's contact, so the walk-in below is the port's.
 */
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '';
const HAVE_MP8 = !!DISC && existsSync(join(DISC, 'RUN', 'MP8.ZDB'));
const PACK = resolve(__dirname, '../../../test-fixtures/RUN/MOTION_P.ZAR');
const STILL = { forward: 0, right: 0, boost: false };
/** The capture's per-frame fall-speed steps (7.841 / 7.842 on every falling frame of the three trials): their spread. */
const G_DT_CAPTURE = 7.841, G_DT_SPREAD = 0.001;

describe.skipIf(!HAVE_MP8 || !existsSync(PACK))(`the hang's jump-down at MP8 climb08 against HANGDROP-PC1${HAVE_MP8 ? '' : ' (SOCOM_DISC absent -- skipped)'}`, () => {
  it('no fall flag on any frame (no frame-K lift), the fall growing 7.841 a frame as the capture\'s, the landing on its contact frame', async () => {
    const map = await loadMap(new FsAssetSource(DISC), 'RUN/MP8.ZDB');
    const grid = groundGrid(map.ground!);
    const w = new Walker(grid), t = new Traversal(grid, groundPolygons(map.ground!));
    t.setClips(clipsFromPack(new Uint8Array(readFileSync(PACK)), TRAVERSAL_CLIPS), null);
    w.driver = t;
    expect(w.place(1071.23, 72.9, 1286.73)).toBe(true);           // PC 1's placement, facing the face
    w.state.yaw = -111.4;
    for (let i = 0; i < 240 && t.climbPrompt() === null; i++) w.tick({ forward: 1, right: 0, boost: false });
    expect(t.climbPrompt()?.kind, 'the hang\'s offer (h 28.94)').toBe('high');
    t.action();
    for (let i = 0; i < 400 && t.state().kind !== 'hang'; i++) w.tick(STILL);
    expect(t.state().kind).toBe('hang');
    for (let i = 0; i < 60; i++) w.tick(STILL);
    const falls: number[] = [];
    // C113's stricter reader (a later item): the flag observed on EVERY tick of the drop, as the capture's byte was read on
    // every frame -- the walker's own flag, its queued arm and its pending K + 1 landing (read-only).
    const flagged = (): boolean => {
      const x = w as unknown as { fleFlag_: boolean; fleArm_: number | null; landPending_: boolean };
      return x.fleFlag_ || x.fleArm_ !== null || x.landPending_;
    };
    let acc = 0, floorY = NaN, lastAirY = NaN, flaggedTicks = 0, ticks = 0;
    for (let i = 0; i < 240 && (w.airborne || t.state().kind === 'hangDown' || falls.length === 0); i++) {
      w.tick({ forward: -1, right: 0, boost: false });               // the stick held back, as the capture
      ticks++;
      if (flagged()) flaggedTicks++;
      acc += TICK;
      if (acc + 1e-9 >= GAME_FRAME_DT) { acc -= GAME_FRAME_DT; if (w.airborne) { falls.push(-w.state.vy); lastAirY = w.state.y; } }
      if (!w.airborne && falls.length) { floorY = w.state.y; break; }
    }
    expect(w.airborne, 'landed').toBe(false);
    expect(ticks, 'the drop observed tick by tick').toBeGreaterThan(20);
    expect(flaggedTicks, 'the fall flag, its arm or a pending lift on no tick from the let-go to the landing').toBe(0);
    // The flag: a flagged fall is lifted to the floor on its frame K and stays airborne there, landing at that height on
    // K + 1; the capture's byte never carried bit 1, and the port's last airborne frame is still above where it lands.
    expect(lastAirY - floorY, 'no frame-K lift: the last airborne frame is above the landing').toBeGreaterThan(0.5);
    // The gravity step: every falling frame after the hand-off grows by the capture's 7.841 within its spread.
    const steps = falls.slice(1).map((v, i) => v - falls[i]!);
    expect(steps.length).toBeGreaterThan(3);
    for (const s of steps) expect(Math.abs(s - G_DT_CAPTURE), `step ${s.toFixed(4)}`).toBeLessThanOrEqual(G_DT_SPREAD);
    // The landing on its contact frame: the last falling frame's speed + that frame's g dt, no further frame's.
    expect(Math.abs(w.landing!.speed - (falls.at(-1)! + G_DT_CAPTURE))).toBeLessThanOrEqual(G_DT_SPREAD);
  }, 120_000);
});
