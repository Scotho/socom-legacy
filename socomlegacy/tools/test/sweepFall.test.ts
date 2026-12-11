import { describe, expect, it } from 'vitest';
import { descentBelow, DIP_REPORT, dips, FALL_MARGIN, fallThroughs, soilOffsetOf, type FallFrame } from '../sweepFall';

/**
 * The release sweep's fall-through check (release review PL-1, the MP1/MP11 survivor): the feet against the floor the
 * walk picks under them (`selectFloor(probeGround(x, z), from + probeLiftOf('stand'), y)`, FUN_005b5d40 470163-470290; R86 s6.5), not the
 * descent from the spawn. FUN_0059ad30 (456313-456322) puts the feet on that floor whenever they are under it, on the
 * ground and in the air; only the running jump's wind-up (actor+0x1360 > 0) lets them sink, 0.785 over two 30 Hz game
 * frames (`mover.ts` `fall`; research 208 section 4, PF-03). So feet more than `FALL_MARGIN` under the pick is a floor the mover went through.
 */
const frame = (t: number, y: number, floor: number | null, air = false): FallFrame => ({ t, feet: [0, y, t], air, floor });

describe('fallThroughs: feet under the floor the walk picks under them', () => {
  it('a 160-unit descent with the floor under the feet all the way is no fall (MP1, MP11: terrain)', () => {
    const walk = Array.from({ length: 161 }, (_, i) => frame(i * 16, 200 - i, 200 - i));
    expect(fallThroughs(walk)).toEqual([]);
    expect(descentBelow(200, walk)).toBe(160);                   // kept as information: minYBelowSpawn
  });

  it('a 30-unit walk with the floor 8 over the feet for three grounded frames is one fall-through', () => {
    const walk = Array.from({ length: 30 }, (_, i) => frame(i * 16, 50, i >= 10 && i < 13 ? 58 : 50));
    const found = fallThroughs(walk);
    expect(found).toEqual([{ t: 160, frames: 3, depth: 8, air: false }]);
  });

  it('a running jump off a bank landing 122 down on the floor there is no fall (MP1: a death-class landing, not a fall-through)', () => {
    const walk: FallFrame[] = [frame(0, 208.6, 208.6)];
    for (let i = 1; i <= 90; i++) { const y = 208.6 - (i * 122) / 90; walk.push(frame(i * 16, y, 86.7, true)); }
    walk.push(frame(91 * 16, 86.7, 86.7));
    expect(fallThroughs(walk)).toEqual([]);
  });

  it('the wind-up\'s sink (0.785, airborne) is under the margin; feet through a floor in the air are found', () => {
    expect(FALL_MARGIN).toBe(1);
    const windUp = [frame(0, 10, 10), frame(16, 9.215, 10, true), frame(32, 13, 10, true), frame(48, 10, 10)];
    expect(fallThroughs(windUp)).toEqual([]);
    const through = [frame(0, 40, 40), frame(16, 30, 38, true), frame(32, 20, 38, true), frame(48, 10, 38, true)];
    expect(fallThroughs(through)).toEqual([{ t: 16, frames: 3, depth: 28, air: true }]);
  });

  it('frames with no feet or no floor (the pick refused: nothing within 20 over the feet) are not read', () => {
    const walk: FallFrame[] = [{ t: 0, feet: null, air: false, floor: 30 }, frame(16, 0, null, true), frame(32, 0, 0)];
    expect(fallThroughs(walk)).toEqual([]);
    expect(descentBelow(10, [{ t: 0, feet: null, air: false, floor: null }])).toBeNull();
  });
});

/**
 * LATER 2054 / 2056 (box-awrq9, MP83 REQUIEM): the port stands a grounded body at the floor plus its soil's
 * `FOOT_STEP_OFFSET` (`packages/viewer/src/climb.ts` `footStepOffset`, FUN_002deb30, research 86 s5.1; `mover.ts`
 * `soilY`, FLE-2: research 151 s9.1) -- -0.8 on SNOW (hull byte 17, MP83's default soil) -- so the check measures the
 * feet against the soil-corrected pick; a grounded frame between `DIP_REPORT` and `FALL_MARGIN` under it is a dip,
 * recorded, never a failure (LATER 2056's one landing tick stays visible).
 */
describe('the picked floor\'s soil offset, and the dips', () => {
  const SNOW = 17, GRASS = 4, PLAIN = 1;
  const on = (t: number, y: number, floor: number, material: number | null, air = false): FallFrame => ({ t, feet: [904, y, 2414], air, floor, material });

  it('the offset is the port\'s own: footStepOffset by the pick\'s material, byte 0 the map\'s default', () => {
    expect(soilOffsetOf(on(0, 0, 0, SNOW))).toBeCloseTo(-0.8, 6);
    expect(soilOffsetOf(on(0, 0, 0, PLAIN))).toBe(0);
    expect(soilOffsetOf(on(0, 0, 0, 0), SNOW)).toBeCloseTo(-0.8, 6);   // byte 0 takes the map's default (FUN_002ddc30 D:L181208)
    expect(soilOffsetOf(on(0, 0, 0, 0))).toBe(0);
    expect(soilOffsetOf(on(0, 0, 0, 250))).toBe(0);                    // no table entry: 0, as footStepOffset gives
    expect(soilOffsetOf(on(0, 0, 0, null), SNOW)).toBe(0);             // the material not read: no correction
    expect(soilOffsetOf({ t: 0, feet: [0, 0, 0], air: false, floor: 0 }, SNOW)).toBe(0);   // an old caller's frame
  });

  it('BRAVO on MP83: 1.3 under the pick on SNOW is no fall-through but a dip of 0.5', () => {
    const walk = [on(0, 99.2, 100, SNOW), on(16, 98.7, 100, SNOW), on(32, 99.2, 100, SNOW)];
    expect(fallThroughs(walk)).toEqual([]);
    const d = dips(walk);
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ t: 16, frames: 1, depth: 0.5, air: false, feet: [904, 98.7, 2414], floor: 100, material: SNOW, soil: -0.8 });
    expect(DIP_REPORT).toBeLessThan(FALL_MARGIN);
  });

  it('the same 1.3 through the map\'s default (byte 0 on MP83: SNOW) is a dip too', () => {
    const walk = [on(0, 98.7, 100, 0)];
    expect(fallThroughs(walk, SNOW)).toEqual([]);
    expect(dips(walk, SNOW)).toMatchObject([{ depth: 0.5, material: 0, soil: -0.8 }]);
  });

  it('1.3 under the pick on a zero-offset soil is still a fall-through, and no dip', () => {
    const walk = [on(0, 100, 100, PLAIN), on(16, 98.7, 100, PLAIN), on(32, 100, 100, PLAIN)];
    expect(fallThroughs(walk)).toEqual([{ t: 16, frames: 1, depth: 1.3, air: false }]);
    expect(dips(walk)).toEqual([]);
  });

  it('0.8 under the pick on SNOW (or GRASS) is neither: the soil height itself', () => {
    const walk = [on(0, 99.2, 100, SNOW), on(16, 99.2, 100, GRASS)];
    expect(fallThroughs(walk)).toEqual([]);
    expect(dips(walk)).toEqual([]);
  });

  it('a dip is grounded only: the wind-up\'s airborne sink is not one; a fall-through deeper than the margin is not one', () => {
    const windUp = [on(0, 10, 10, PLAIN), on(16, 9.215, 10, PLAIN, true), on(32, 10, 10, PLAIN)];
    expect(fallThroughs(windUp)).toEqual([]);
    expect(dips(windUp)).toEqual([]);
    const deep = [on(0, 97, 100, SNOW)];
    expect(fallThroughs(deep)).toEqual([{ t: 0, frames: 1, depth: 2.2, air: false }]);
    expect(dips(deep)).toEqual([]);
  });

  it('an airborne frame takes no soil offset: 1.3 under the pick on SNOW in the air is still a fall-through (no slack bought in the air)', () => {
    const air = [on(0, 98.7, 100, SNOW, true)];
    expect(soilOffsetOf(air[0]!)).toBe(0);
    expect(fallThroughs(air)).toEqual([{ t: 0, frames: 1, depth: 1.3, air: true }]);
    expect(dips(air)).toEqual([]);
  });

  it('a run of grounded dips is one, with its deepest frame', () => {
    const walk = [on(0, 98.9, 100, SNOW), on(16, 98.7, 100, SNOW), on(32, 98.9, 100, SNOW), on(48, 99.2, 100, SNOW)];
    expect(dips(walk)).toMatchObject([{ t: 0, frames: 3, depth: 0.5, feet: [904, 98.7, 2414], floor: 100 }]);
  });
});
