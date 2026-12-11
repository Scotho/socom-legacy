/**
 * The release sweep's fall-through check (release review PL-1; `./release-sweep.ts`): the feet against the floor the walk
 * picks under them, frame by frame.
 *
 * The pick is the game's: `FUN_005b5d40` (decomp 470163-470290) takes the highest candidate at or under the probe's
 * origin + 1, else the lowest, refused over 20 above the feet -- the page's `selectFloor(probeGround(x, z), from +
 * probeLiftOf('stand'), y)` (`main.ts` `floorUnder`; `@s2u/scene` probe.ts; research 86 sections 6.3 and 6.5), with
 * `from` the feet as they were in the air and the
 * feet themselves on the ground (`mover.ts` `fall` / `probeFloor`). `FUN_0059ad30` (456313-456322) puts the feet on that
 * floor whenever they are under it, rising or falling; only the running jump's wind-up (`actor+0x1360` > 0) lets them
 * sink, 0.785 over two 30 Hz game frames (`mover.ts` `fall`; research 208 section 4, PF-03).
 *
 * "On that floor" is the floor plus its soil's `FOOT_STEP_OFFSET` (LATER 2054, box-awrq9 on MP83): a standing or landing
 * body is held at the floor's y plus the offset of the soil its polygon's material byte names, byte 0 the map's default
 * (`packages/viewer/src/climb.ts` `footStepOffset`, `FUN_002deb30`, research 86 section 5.1; `mover.ts` `soilY` /
 * `soilOffset`, FLE-2: `FUN_0059b440` D:L456513-456523, research 151 section 9.1) -- -0.8 on GRASS, BROKEN GLASS, LEAVES,
 * ICE, SNOW and GRAVEL. So the check measures the feet against the pick plus that offset (`soilOffsetOf`, the port's own
 * function imported, never its numbers copied), when the frame carries the pick's material; a frame without one
 * (`material` absent or null: a caller that does not read it) is measured against the bare pick, as before.
 * Feet more than `FALL_MARGIN` under the soil-corrected pick after a frame are feet that went through a floor the mover
 * should have stood on: a fall through the map. A grounded run between `DIP_REPORT` and `FALL_MARGIN` under it is a
 * dip (`dips`): recorded, never a failure -- LATER 2056's one 60 Hz landing tick (a reading question) stays visible.
 *
 * The sweep used to file a fall-through on the descent from the spawn's floor (`minYBelowSpawn` > 150), which terrain that
 * drops away trips as readily: MP1's running jump off a bank and MP11's walk downhill (release review, the MP1/MP11
 * survivor). That descent is kept as information only (`descentBelow`).
 *
 * Pure, for `test/sweepFall.test.ts`; the page's side is `window.__viewer.floorUnder`.
 */

import { footStepOffset } from '../packages/viewer/src/climb';

/**
 * One recorded frame: when (ms), the feet (null: not walking), airborne, the floor the walk picks under them, and that
 * floor polygon's material byte (absent or null: not read -- no soil correction; 0: the map's default soil).
 */
export interface FallFrame { t: number; feet: readonly number[] | null; air: boolean; floor: number | null; material?: number | null }

/**
 * Units the feet may stand under the soil-corrected pick before it is a fall-through: over the wind-up's 0.785 sink (the
 * one place the game leaves the feet under the floor it holds them on) and far under any floor a fall goes through (a
 * frame's fall is units deep). The soil's own `FOOT_STEP_OFFSET` (-0.8 on six soils, `packages/viewer/src/climb.ts`
 * `footStepOffset`) is not under this margin: `soilOffsetOf` takes it off first. Not widened by LATER 2054.
 */
export const FALL_MARGIN = 1;

/**
 * Units under the soil-corrected pick from which a grounded run is reported as a dip (`dips`), not judged. **An instrument
 * value of the sweep's** (no original): over a float's noise, under the half unit of LATER 2056's landing tick.
 */
export const DIP_REPORT = 0.25;

/**
 * The soil offset the port holds a body at over this frame's pick (`footStepOffset`, the map's `defaultMaterial` for byte 0);
 * 0 without a material, and 0 for an AIRBORNE frame: the soil holds only a body standing on it (`mover.ts` `soilY`), so an
 * airborne frame is judged against the bare pick as before LATER 2054 (no slack bought in the air).
 */
export function soilOffsetOf(f: FallFrame, defaultMaterial = 0): number {
  return f.air || f.material === undefined || f.material === null ? 0 : footStepOffset(f.material, defaultMaterial);
}

/** The feet's depth under the soil-corrected pick, or null when there are no feet or no pick. */
function depthOf(f: FallFrame, defaultMaterial: number): number | null {
  const y = f.feet?.[1];
  return y === undefined || f.floor === null ? null : f.floor + soilOffsetOf(f, defaultMaterial) - y;
}

/** A run of consecutive frames with the feet under the pick: its first frame's time, its length, the deepest, airborne. */
export interface FallThrough { t: number; frames: number; depth: number; air: boolean }

/**
 * Every run of frames whose feet stand more than `FALL_MARGIN` under the soil-corrected floor picked under them.
 * `defaultMaterial`: the map's default soil as a hull byte (`climb.ts` `defaultMaterialByte`), for material byte 0.
 */
export function fallThroughs(frames: readonly FallFrame[], defaultMaterial = 0): FallThrough[] {
  const out: FallThrough[] = [];
  let run: FallThrough | null = null;
  for (const f of frames) {
    const depth = depthOf(f, defaultMaterial);
    if (depth !== null && depth > FALL_MARGIN) {
      const d = +depth.toFixed(1);
      if (run) { run.frames++; run.depth = Math.max(run.depth, d); }
      else { run = { t: f.t, frames: 1, depth: d, air: f.air }; out.push(run); }
    } else run = null;
  }
  return out;
}

/**
 * A grounded run more than `DIP_REPORT` and at most `FALL_MARGIN` under the soil-corrected pick: its first frame's time,
 * its length, the deepest (to 0.01), and that deepest frame's feet, pick, material byte and the soil offset taken off.
 */
export interface FloorDip { t: number; frames: number; depth: number; air: false; feet: readonly number[]; floor: number; material: number | null; soil: number }

/** Every grounded run of dips (reported, not judged): LATER 2056's landing tick and anything like it. */
export function dips(frames: readonly FallFrame[], defaultMaterial = 0): FloorDip[] {
  const out: FloorDip[] = [];
  let run: FloorDip | null = null;
  for (const f of frames) {
    const depth = f.air ? null : depthOf(f, defaultMaterial);
    if (depth !== null && depth > DIP_REPORT && depth <= FALL_MARGIN) {
      const d = +depth.toFixed(2);
      const deepest = { depth: d, feet: f.feet!, floor: f.floor!, material: f.material ?? null, soil: soilOffsetOf(f, defaultMaterial) };
      if (run) { run.frames++; if (d > run.depth) Object.assign(run, deepest); }
      else { run = { t: f.t, frames: 1, air: false, ...deepest }; out.push(run); }
    } else run = null;
  }
  return out;
}

/** The lowest feet under `spawnFloor` over the frames (the old `minYBelowSpawn`, information only), or null. */
export function descentBelow(spawnFloor: number, frames: readonly FallFrame[]): number | null {
  const ys = frames.flatMap((f) => (f.feet ? [f.feet[1]!] : []));
  return ys.length ? +(spawnFloor - Math.min(...ys)).toFixed(1) : null;
}
