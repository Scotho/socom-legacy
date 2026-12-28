import { describe, expect, it } from 'vitest';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import type { Layout } from '../../viewer/src/forge/layout';
import { Walker } from '../../viewer/src/mover';
import { archiveParts, composeForgeSimMap } from '../src/forgeSimMap';

/**
 * FX-2's probe (the Forge export sprint; product track, a browser/server adaptation with no original -- nothing of a
 * standard match is touched): what the server's Forge map (`composeForgeSimMap`) does with a piece whose matrix is
 * degenerate -- every axis scaled to zero, every axis scaled to 1e-9, one axis scaled to zero (y, then x) -- which
 * central admitted before FX-2 (`central/src/forgeLobby.ts` `layoutWithinBounds` bounded a column's length from above
 * only). A probe: it records what happens, not a rule. For each: the composition does not throw, every number of the
 * room's hull is finite, and a SEAL (the room's own mover, `Walker`, as `viewer/test/accuracy.test.ts` steps one) placed
 * on the piece and beside it, walking at it for 60 ticks from four sides, never throws and never leaves a finite place.
 * Not reached here: the climb (`viewer/src/climb.ts` `intoFrame`, which divides by the owner frame's first column's
 * squared length) -- a `Walker` with no traversal driver never offers one. The blank floor's library is the committed
 * MP72 fixture, as `forgeContentHull.test.ts` reads it; the prop is MP72's first with collision of its own, picked as
 * `central/test/forgeSimMap.test.ts` picks it.
 */

const MP72 = fixture('RUN/MP72.ZDB');
const read = async (stem: string): Promise<Uint8Array> => {
  const bytes = fixture(`RUN/${stem}.ZDB`);
  if (!bytes) throw new Error(`no ${stem}`);
  return bytes;
};

/** MP72's first prop model whose first placement owns collision (`central/test/forgeSimMap.test.ts` `pick`). */
const pickModel = (bytes: Uint8Array): string => {
  const parts = archiveParts(bytes, 'RUN/MP72.ZDB');
  for (const prop of parts.props) {
    const path = prop.paths?.[0];
    if (!path) continue;
    if (parts.ground.owners.some((o) => o.count > 0 && (o.path === path || o.path.startsWith(`${path}/`)))) return prop.modelName;
  }
  throw new Error('no prop with collision on MP72');
};

/** A column-major 4x4: the three axes scaled by `s`, no turn, at `t`. */
const scaled = (s: readonly [number, number, number], t: readonly [number, number, number]): number[] =>
  [s[0], 0, 0, 0, 0, s[1], 0, 0, 0, 0, s[2], 0, t[0], t[1], t[2], 1];

const CASES: readonly { name: string; s: [number, number, number]; at: [number, number, number] }[] = [
  { name: 'a sane piece (the control: scale 1)', s: [1, 1, 1], at: [-2000, 0, 0] },
  { name: 'zero scale on all three axes', s: [0, 0, 0], at: [-1000, 0, 0] },
  { name: 'scale 1e-9 on all three axes (at the origin, where single precision keeps its points apart)', s: [1e-9, 1e-9, 1e-9], at: [0, 0, 0] },
  { name: 'zero scale on y only (the piece flattened onto its floor)', s: [1, 0, 1], at: [1000, 0, 0] },
  { name: 'zero scale on x only (the piece flattened into a wall)', s: [0, 1, 1], at: [2000, 0, 0] },
];

const finite = (w: Walker): boolean => [w.state.x, w.state.y, w.state.z, w.state.vx, w.state.vy, w.state.vz].every(Number.isFinite);

describe.skipIf(!MP72)(`FX-2 probe: a degenerate piece through the server's Forge map${MP72 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  /** The one composition every case reads (composed once: the archive's parse is the slow part). */
  let composed: ReturnType<typeof composeForgeSimMap> | null = null;
  const compose = () => {
    if (!composed) {
      const model = pickModel(MP72!);
      const layout: Layout = {
        forge: 1, base: { kind: 'blank', library: 'MP72' },
        pieces: CASES.map((c) => ({ asset: `MP72:${model}`, m: scaled(c.s, c.at) })),
        spawns: [],
      };
      composed = composeForgeSimMap(layout, read);
    }
    return composed;
  };

  it('the composition does not throw, the control piece stands in the hull, and every hull number is finite', async () => {
    const { map, missing } = await compose();
    expect(missing).toBe(0);
    expect(map.ground.owners.some((o) => o.path === 'forge/piece_0' && o.count > 0), 'the control piece has collision').toBe(true);
    const bad = Array.from(map.ground.points).findIndex((v) => !Number.isFinite(v));
    expect(bad, 'the first hull number that is not finite').toBe(-1);
    for (const o of map.ground.owners) if (o.frame) expect(Array.from(o.frame).every(Number.isFinite), `${o.path}'s frame`).toBe(true);
  });

  for (const [i, c] of CASES.entries()) {
    it(`${c.name}: a SEAL on it and beside it walks 60 ticks from four sides, never throwing, always at a finite place`, async () => {
      const { map } = await compose();
      const [tx, ty, tz] = c.at;
      // On it: dropped onto the highest floor under (tx, ty + 200, tz).
      const on = new Walker(map.grid);
      expect(on.place(tx, ty + 200, tz), `piece ${i}: a floor under it`).toBe(true);
      on.settle();
      expect(() => { for (let t = 0; t < 60; t++) on.tick({ forward: 1, right: 0, boost: false }); }).not.toThrow();
      expect(finite(on), `piece ${i}: on it`).toBe(true);
      // Beside it: 12 units out on each of four sides, facing it (the mover's forward is (-sin yaw, -cos yaw)).
      for (const yaw of [0, 90, 180, 270]) {
        const r = (yaw * Math.PI) / 180;
        const w = new Walker(map.grid);
        expect(w.place(tx + Math.sin(r) * 12, ty + 20, tz + Math.cos(r) * 12), `piece ${i}, yaw ${yaw}: a floor beside it`).toBe(true);
        w.state.yaw = yaw;
        w.settle();
        for (let t = 0; t < 60; t++) {
          expect(() => w.tick({ forward: 1, right: 0, boost: false }), `piece ${i}, yaw ${yaw}, tick ${t}`).not.toThrow();
          expect(finite(w), `piece ${i}, yaw ${yaw}, tick ${t}: a finite place`).toBe(true);
        }
      }
    });
  }
});
