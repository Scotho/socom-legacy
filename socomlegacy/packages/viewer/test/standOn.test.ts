import { describe, expect, it } from 'vitest';
import { STAND_LIMIT, STAND_TRIES, standOn } from '../e2e/standOn';

/** The radio strike spec's stand (`e2e/standOn`): a body that coasts and slides is brought onto the spot; a page without its prompt is not excused. */
const SPOT = [928.69, 105.3, 1160.84] as const, YAW = 215.73;
const AHEAD = [-Math.sin(YAW * Math.PI / 180), -Math.cos(YAW * Math.PI / 180)] as const;

/** A body whose walk ends `coast` past its mark and whose turn slides it by `slide`; `band` is what the prompt allows across the look. */
function body(coast: number, slide: readonly [number, number], band = 2) {
  let at: [number, number] = [905, 1135], walks = 0;
  const across = (): number => Math.abs((at[0] - SPOT[0]) * AHEAD[1] - (at[1] - SPOT[2]) * AHEAD[0]);
  return {
    walks: () => walks,
    io: {
      feet: async () => [at[0], SPOT[1], at[1]],
      walk: async (to: readonly [number, number, number]) => { walks++; const d = [to[0] - at[0], to[2] - at[1]], l = Math.hypot(d[0]!, d[1]!) || 1; at = [to[0] + d[0]! / l * coast, to[2] + d[1]! / l * coast]; },
      look: async () => { at = [at[0] + slide[0], at[1] + slide[1]]; },
      shown: async () => across() < band,
    },
  };
}

describe('standOn', () => {
  it.each([[0, [0, 0]], [3.8, [0, 0]], [1.5, [-2.2, 1.6]], [2.5, [2, -2]]] as const)('coast %s, slide %s: ends on the spot with the prompt, under the unchanged limit', async (coast, slide) => {
    const b = body(coast, slide);
    expect(STAND_LIMIT).toBe(3);
    expect(await standOn(SPOT, YAW, b.io)).toBeLessThan(STAND_LIMIT);
    expect(await b.io.shown()).toBe(true);
  });

  it('a page that shows no prompt at the spot fails at once, and names it as the page\'s', async () => {
    const b = body(0, [0, 0], -1);
    await expect(standOn(SPOT, YAW, b.io)).rejects.toThrow(/no prompt AT the measured pose/);
    expect(b.walks()).toBe(2);
  });

  it('a body that never gets there fails after its tries, each stand named', async () => {
    let n = 0;
    const io = { ...body(0, [0, 0]).io, feet: async () => [SPOT[0] + 9, SPOT[1], SPOT[2]], walk: async () => { n++; }, shown: async () => true };
    await expect(standOn(SPOT, YAW, io)).rejects.toThrow(/9\.00 u off/);
    expect(n).toBe(2 * STAND_TRIES);
  });
});
