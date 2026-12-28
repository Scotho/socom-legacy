/**
 * BODY-SHADE (R1824 (1)(b); research 200): the AI map's shadow under a body's feet, as the original dims the map's
 * DIRECTIONAL lights on a body by it. A reading, PENDING REVIEW, transcribed from seat-door's reading of the r0001
 * decompilation (BRIEF-BODY-SHADE-TERM); this file's author had no decompilation on the host and did not re-read it.
 *
 * - The value: bits 22-23 of the cell's first word, 0..3 (`FUN_0052d270`).
 * - The sample (`FUN_0052ce10` D:L396671-396784; its weights `FUN_0052d290` D:L396837-396872): bilinear between cell
 *   centres over the body's located cell and its three neighbours on the near sides, all on the located cell's sub-map;
 *   a neighbour the grid does not store is left out; the sum is divided by the weight only when that weight is under
 *   0.98; then x 1/3. No such sub-map: 1.0 (full shade). The cell outside the grid: 0.0. The steps as seat-door
 *   answered (a)-(e), 2026-12-11.
 * - The byte (`FUN_005af930` D:L466978-466993): clamp 0..1, then (1 - shadow) x 127 truncated to a whole number;
 *   written only when the body has its ground contact record (the last value kept otherwise); a new instance holds
 *   0xff (full light).
 * - The scale (`FUN_003b6d10` D:L308333-308357; r0004 `FUN_003d8e60` D4:L333975-333980): the byte x 0.007874016; a
 *   negative byte (the signed 0xff) is 1.0. It multiplies the three directional colours; the ambient is untouched
 *   (`FUN_003b6680` D:L308114-308124).
 *
 * The arithmetic is the PS2's single precision (`Math.fround` at each step), its products in the source's order: the own
 * cell's value x wx, then x wz (r0004 `FUN_0052ff30` D4:L434996-434997; r0001 `FUN_0052ce10` D:L396729), but each
 * neighbour's two weights first, then the value (D:L396741-396743, 396759-396761, 396774-396776). The second round's
 * author re-read the r0001 lines; the r0004 ones are the reviewers' citations.
 */
import { aiCellIndex, type AiLoc, type AiMaps, type AiSubMap } from './aimaps';

const f = Math.fround;

/** The cell word's shade value, bits 22-23, 0..3 (`FUN_0052d270`). */
export function aiCellShade(word: number): number {
  return (word >>> 22) & 3;
}

/**
 * [reading, pending review] The sampler's constants as the brief gives them: the weight under which the sum is divided,
 * the 1/3 scale, and the two fallbacks (opposite: no sub-map is full shade, the cell off the grid is none).
 */
export const AI_SHADE_SAMPLE_READING = { divideUnder: 0.98, third: f(1 / 3), noSubMap: 1.0, offGrid: 0.0 } as const;

/**
 * [placeholder] The inside flag: at run time an inside cell may count as 3 (`DAT_0066b470`; its writer not found). Built
 * OFF. BODY-INSIDE-r0004: read 0 everywhere at the one-vote r0004 twin (u8 at 0x0066adf0, 3,902 ticks, inside and
 * outside); the address CONFIRMED (0x0066adf0 is the call's own argument, D4:L508207): only its writer is unknown.
 */
export const AI_SHADE_INSIDE_PLACEHOLDER = false;

/**
 * The shadow under (x, z) from the located cell `loc` (`FUN_0052ce10`): 0 (none) .. 1 (full shade), single precision.
 * `loc` is the body's located cell (`locateAiCell`); its sub-map is the one every neighbour is read on.
 */
export function sampleAiShade(ai: AiMaps, loc: AiLoc, x: number, z: number): number {
  // (c) No such sub-map (its number not under the count, or the entry empty): full shade. The own cell off its grid: none.
  const sub: AiSubMap | undefined = ai.maps[loc.map];
  if (!sub) return AI_SHADE_SAMPLE_READING.noSubMap;
  if (!(loc.x >= 0 && loc.x < sub.cellsX && loc.z >= 0 && loc.z < sub.cellsZ)) return AI_SHADE_SAMPLE_READING.offGrid;
  // (a) The fraction from the cell's LOW edge, x the grid's inverse size, 0..1, each axis apart (`FUN_0052d290`): over 0.5
  // the neighbour is +1 and the own weight 1.5 - f; otherwise the neighbour is -1 and the own weight f + 0.5 (at exactly
  // 0.5: own 1, the neighbour's 0).
  const axis = (p: number, min: number, index: number, size: number): [number, number] => {
    const fr = f(f(p - f(min + f(index * size))) * f(1 / size));
    return fr > 0.5 ? [1, f(1.5 - fr)] : [-1, f(fr + 0.5)];
  };
  const [sx, wx] = axis(x, sub.min[0], loc.x, sub.cellSize[0]), [sz, wz] = axis(z, sub.min[2], loc.z, sub.cellSize[1]);
  const vx = f(1 - wx), vz = f(1 - wz);
  let sum = 0, weight = 0;
  // (b) A neighbour is left out when the grid does not store it (outside its row's span, or the row off the grid); a
  // stored cell of any word counts with its two bits. The own cell is not tested: taken as stored.
  const value = (index: number): number => (index < 0 ? AI_SHADE_OWN_UNSTORED_PLACEHOLDER : aiCellShade(sub.cells[index]!));
  const take = (ix: number, iz: number, w: number): void => {
    const index = (iz >= 0 && iz < sub.cellsZ) ? aiCellIndex(sub, ix, iz) : -1;
    if (index < 0) return;
    sum = f(sum + f(value(index) * w));
    weight = f(weight + w);
  };
  // (d) The order: own, x neighbour, z neighbour, diagonal; divided by the weight only under 0.98; then x 0.33333334.
  // The own cell alone multiplies its value by the x weight first, then by the z weight (single precision: not the same
  // as the value by the weights' product, which is how the neighbours go).
  sum = f(f(value(aiCellIndex(sub, loc.x, loc.z)) * wx) * wz);
  weight = f(wx * wz);
  take(loc.x + sx, loc.z, f(vx * wz));
  take(loc.x, loc.z + sz, f(wx * vz));
  take(loc.x + sx, loc.z + sz, f(vx * vz));
  // The source divides whatever the weight is, a negative one too (a kept cell whose feet are more than half a cell
  // outside it). A weight of exactly 0 is ours: AI_SHADE_ZERO_WEIGHT_PLACEHOLDER.
  if (weight < AI_SHADE_SAMPLE_READING.divideUnder && weight !== 0) sum = f(sum / weight);
  return f(sum * AI_SHADE_SAMPLE_READING.third);
}

/**
 * [placeholder] The own cell's value when the grid does not store it (a kept cell the body has left, whose index is -1
 * in the port): the original takes the own cell as stored and reads its word, whatever is there; the port takes 0.
 * The locator only returns stored cells, so this arises only for a kept last cell whose sub-map changed. Settled by
 * the lines' read of what the word is then.
 */
export const AI_SHADE_OWN_UNSTORED_PLACEHOLDER = 0;

/**
 * [placeholder] OURS, not the source's: a weight sum of exactly 0 is not divided by, and the sum is kept as it stands. The
 * source divides whatever the weight is (`FUN_0052ff30` D4:L435046-435049; D:L396778-396779), and what the console's divide
 * leaves of 0 / 0 is not read; here it would be NaN. Reached only with the feet outside a kept cell, at a place where the
 * stored cells' weights cancel (exactly half a cell outside it, the neighbour not stored). Settled by the divide's result
 * at the source, or a trace standing there.
 */
export const AI_SHADE_ZERO_WEIGHT_PLACEHOLDER = 'a weight sum of 0: the sum kept, not divided';

/** The byte (`FUN_005af930`): clamp the shadow to 0..1, then (1 - shadow) x 127, truncated. */
export function aiShadeByte(shadow: number): number {
  const s = Math.min(1, Math.max(0, shadow));
  return Math.trunc(f(f(1 - s) * 127));
}

/** A new instance's byte: 0xff, which reads as the signed -1 -- full light. */
export const AI_SHADE_BYTE_NEW = 0xff;

/** The renderer's reciprocal of 127, as its code holds it (`FUN_003d8e60` D4:L333980; `FUN_003b6d10` D:L308348). */
const PER_BYTE = f(0.007874016);

/**
 * The scale on the directional colours (`FUN_003d8e60` D4:L333975-333980; `FUN_003b6d10`): the byte x 0.007874016, a
 * multiply and not a divide by 127 (bytes 9, 13, 18, 26, 36, 52, 72 and 104 tell them apart); a negative (signed) byte
 * is 1.0.
 */
export function aiShadeScale(byte: number): number {
  const signed = (byte << 24) >> 24;
  return signed < 0 ? 1 : f(signed * PER_BYTE);
}

/** The two controls the writer asks before it samples: the switch, and the shadow put in the map's place. */
export interface AiShadeControls { readonly on: boolean; readonly override: number }

/**
 * [reading, pending review] The writer's two controls, TAKEN at the values the program images ship (the brief: switch 1,
 * override -1), not watched through a match: the SWITCH on (r0004 the byte 0x0040a380, D4:L508200; r0001 `DAT_003df1b8`,
 * D:L466981 -- off, every write is 0xff, full light) and the OVERRIDE unset (the float 0x0040a388, D4:L508205; r0001
 * `DAT_003df1c0`, D:L466986-466987 -- 0 or more, it is the shadow and the map is not sampled). Both branches are in
 * `AiBodyShade.update`; nothing in the port sets either. Not tested on the original: the switch off, the override set.
 */
export const AI_SHADE_CONTROLS_READING: AiShadeControls = { on: true, override: -1 };

/**
 * One body's term (`FUN_005b7ba0`'s cell, `FUN_005af930`'s byte): the located cell kept when a search fails, and the byte
 * kept when the write is skipped (no ground contact record).
 */
export class AiBodyShade {
  private cell: AiLoc | null = null;
  private value = AI_SHADE_BYTE_NEW;
  /** The byte now (0..127, or 0xff before the first write). */
  get byte(): number { return this.value; }
  /** The scale on the body's directional colours now. */
  get scale(): number { return aiShadeScale(this.value); }
  /**
   * One tick: `located` is the cell the locator found (null when it found none: the last cell kept); `contact` whether
   * the body has its ground contact record (false: nothing written, the last byte kept); `controls` the writer's switch
   * and override (`AI_SHADE_CONTROLS_READING`; `FUN_005b5660` D4:L508197-508212). Returns the scale.
   */
  update(ai: AiMaps | null, located: AiLoc | null, feet: readonly [number, number, number], contact: boolean,
    controls: AiShadeControls = AI_SHADE_CONTROLS_READING): number {
    if (located) this.cell = located;
    if (!ai || !contact) return this.scale;
    if (!controls.on) { this.value = AI_SHADE_BYTE_NEW; return this.scale; }
    if (controls.override >= 0) { this.value = aiShadeByte(f(controls.override)); return this.scale; }
    // [placeholder] No cell ever located (a body off every stored cell since it was made): nothing written (AI_SHADE_NO_CELL_PLACEHOLDER).
    if (!this.cell) return this.scale;
    this.value = aiShadeByte(sampleAiShade(ai, this.cell, feet[0], feet[2]));
    return this.scale;
  }
}

/**
 * [placeholder] A body that has never had a located cell: the brief's transcription keeps the last cell on a failed search
 * but does not say what a new instance's cell is. Nothing is written until a cell is located (the new instance's full light).
 */
export const AI_SHADE_NO_CELL_PLACEHOLDER = 'no write until a cell is located';
