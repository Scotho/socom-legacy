import { describe, expect, it, vi } from 'vitest';
import { ALL_LAYERS } from '@s2u/scene';
import { poly, scene, still } from './parity/world';

/**
 * R0004-MOVER HandleSliding (research 391 s16.2; a review lens on 43be8fe26c): the slide search's column query takes
 * EVERY layer. `r0004:0x005bb370` queries through the world object's own record (`DAT_0045f750 + 0x14c`,
 * D4:L511094-511107; `0x0033b4b0` D4:L241092-241112 sets its type, point and flags, not its mask), whose mask is the
 * constructor's all-ones (D4:L201046) and which no SetMask caller targets; the body's region mask goes only onto its own
 * down-probe record (D4:L508510-508511). So the walker hands `slideFloorSearch` `ALL_LAYERS`, not its region mask.
 * File-wide mock: the search's arguments are captured, its answer passed through.
 */
const calls = vi.hoisted(() => ({ layers: [] as number[] }));
vi.mock('../src/steepSlide', async (orig) => {
  const m = await orig<typeof import('../src/steepSlide')>();
  return {
    ...m,
    slideFloorSearch: (a: Parameters<typeof m.slideFloorSearch>[0]) => { calls.layers.push(a.layers); return m.slideFloorSearch(a); },
  };
});

describe('the slide search queries every layer, whatever the body stands on', () => {
  it('a body sliding on a region-4 face (its own mask 5) asks the search with ALL_LAYERS', () => {
    const run = 40 / Math.tan((60 * Math.PI) / 180);
    const face = poly('face', [0, 0, 20, run, 40, 20, run, 40, -20, 0, 0, -20], 1);
    face.region = 4;                                             // `regionMask(4)` = 5: the walker's own picks take layers 0 and 2
    const s = scene([face]);
    expect(s.walker.place(run * 0.5, 20 + 1, 0)).toBe(true);
    for (let i = 0; i < 12; i++) s.walker.tick(still);
    expect(s.walker.slideSpeed, 'it slides').toBeGreaterThan(0);
    expect((s.walker as unknown as { layers(): number }).layers(), 'its own mask is the region\'s').toBe(5);
    expect(calls.layers.length).toBeGreaterThan(0);
    expect(new Set(calls.layers)).toEqual(new Set([ALL_LAYERS]));
  });
});
