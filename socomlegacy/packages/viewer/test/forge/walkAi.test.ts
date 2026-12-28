import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Group } from 'three';
import { aiCellShade, AiBodyShade, locateAiCell, type AiMaps, type WorldPoly } from '@s2u/scene';
import { floorAiMaps } from '../../src/forge/floorAi';
import { walkAi } from '../../src/forge/walkAi';
import { packGround } from '../../src/mover';
import { Play } from '../../src/play';

/**
 * BODY-SHADE (LATER 2413; R1887 mend 4): the Forge's walk takes the AI maps of the active layout, followed as it changes;
 * never those of the archive its SEAL was lent by. The page itself is a mounted editor, so its two lines are held by text.
 */
const slab = (y: number, half: number): WorldPoly => ({
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-half, y, -half, -half, y, half, half, y, half, half, y, -half]),
});
const hull = (y: number) => packGround({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
  [slab(y, 200)], [{ modelName: 'worldmodel', path: 'worldmodel/ground', first: 0, count: 1 }]);
/** A floor grid whose every cell is full shade (3). */
const dark = (): AiMaps => {
  const ai = floorAiMaps(400);
  for (const m of ai.maps) for (let i = 0; i < m.cells.length; i++) m.cells[i] = (m.cells[i]! | (3 << 22)) >>> 0;
  return ai;
};

describe('the AI maps the Forge\'s walk is shaded from', () => {
  it('a disc map\'s base: the layout\'s own grid, as it is; none at hand is none', () => {
    const ai = dark();
    expect(walkAi('map', ai, hull(0))).toBe(ai);
    expect(walkAi('content', ai, hull(0))).toBe(ai);                 // an authored map's own
    expect(walkAi('map', null, hull(0))).toBeNull();
    expect(walkAi(null, ai, hull(0))).toBeNull();
  });
  it('a blank floor: the Forge\'s grid, no shade in any cell, stood on the hull; made once a change', () => {
    const floor = floorAiMaps(400), ground = hull(40);
    const ai = walkAi('blank', floor, ground)!;
    expect(ai.maps[0]!.cells.every((c) => aiCellShade(c) === 0)).toBe(true);
    const at = [5, 40, 5] as const, term = new AiBodyShade();
    expect(term.update(ai, locateAiCell(ai, at), at, true)).toBe(1);
    expect(walkAi('blank', floor, ground)).toBe(ai);                 // the same object: `Play.setShadeMap` starts nothing again
    expect(walkAi('blank', floor, hull(40))).not.toBe(ai);
  });
  it('a layout changed under the walk is followed: dark, then another base\'s grid, through the real Play', () => {
    const play = new Play(), shades: number[] = [], camera = new PerspectiveCamera();
    play.setBody({ group: new Group(), setVisible: () => undefined, place: () => undefined, setPose: () => undefined, setGearVisible: () => false,
      addProp: () => new Group(), setShade: (s: number) => { shades.push(s); } } as never, null);
    const snap = { feet: [5, 0, 5], yaw: 0, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand', landing: null, jumps: 0,
      ground: { state: 'idle' }, action: null, turnRate: 0, dead: false, traversal: null };
    const step = (ai: AiMaps | null): void => {
      play.setShadeMap(walkAi('map', ai, null));
      play.frame(1 / 30, { snapshot: () => snap as never, view: () => 'third' as const }, camera, 1 / 30);
    };
    const one = dark(), other = floorAiMaps(400);
    step(one); step(one);
    expect(shades.at(-1)).toBe(0);
    step(other);
    expect(shades.at(-1)).toBe(1);
    step(null);
    expect([shades.at(-1), play.shadeScale()]).toEqual([1, 1]);
  });
  it('the page asks for the layout\'s grid on every frame of the walk, before the mover steps, and from nowhere else', () => {
    const page = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../src/forge/page.ts'), 'utf8');
    expect(page).toMatch(/if \(playing\) \{\s*play\.setShadeMap\(walkAi\(base\?\.kind \?\? null, base\?\.kind === 'content' \? baseMap\?\.ai \?\? null : paintedAiNow\(\), walkGround\)\);[^\n]*\n\s*walk\.frame\(dt\);/);
    expect(page.match(/setShadeMap\(/g)).toHaveLength(1);
    expect(page).toMatch(/walk\.setGround\(c\.ground, feet, grid\);\s*walkGround = c\.ground;/);
  });
});
