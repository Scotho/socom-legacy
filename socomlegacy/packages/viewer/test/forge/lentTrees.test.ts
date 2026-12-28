import { describe, expect, it } from 'vitest';
import { probeGround, type WorldPoly } from '@s2u/scene';
import * as ground from '../../src/forge/ground';
import { checkMap, PIECE_POLY_BUDGET, type CheckedPiece } from '../../src/forge/validate';
import { emptyLayout } from '../../src/forge/layout';
import { placementGridOf } from '../../src/forge/placement';
import { groundGrid, groundPolygons, type GroundData } from '../../src/mover';

/**
 * LATER 3289 (a Forge adaptation, no original; the main controller's decision, 2026-12-22): another map's tree that its
 * own map holds only as clutter, placed as a prop. Solid up to `LENT_TREE_CELL_POLYS_ADAPTATION` polygons of such trees a
 * grid cell and `PIECE_POLY_BUDGET` in all; past either it is drawn and nothing stops at it. Never a refusal.
 */
const { floorGround, layoutGround } = ground;
type Piece = ground.PieceHull;
const CELL = 640, LIMIT = 1600;
/** A trunk of `n` upright faces, two units wide, in model space. */
const trunk = (n: number): WorldPoly[] => Array.from({ length: n }, (_, i): WorldPoly => ({
  modelName: 'tree', path: 'clutter/tree#0', region: 0, ditype: 1, material: 0, ptcount: 4, cameratype: 0,
  points: new Float32Array([-1, i, 0, 1, i, 0, 1, i + 1, 0, -1, i + 1, 0]),
}));
const at = (x: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, z, 1];
const tree = (i: number, x: number, z: number, n = 8): Piece => ({ owner: `forge/piece_${i}`, polys: trunk(n), m: at(x, z), lentTree: true });
const prop = (i: number, x: number, z: number, n: number): Piece => ({ owner: `forge/piece_${i}`, polys: trunk(n), m: at(x, z) });
const solid = (g: GroundData): string[] => g.owners.filter((o) => o.path.startsWith('forge/piece_')).map((o) => o.path);
/** The floor of 8000 puts a cell's corner at (320, 320) - 640 k: this is well inside the middle one. */
const packed = (n: number, from = 0): Piece[] => Array.from({ length: n }, (_, i) => tree(from + i, (i % 20) * 10, Math.floor(i / 20) * 10));

describe('LATER 3289: another map\'s clutter-only trees placed as props', () => {
  it('the limits', () => { expect(ground.LENT_TREE_CELL_POLYS_ADAPTATION).toBe(LIMIT); expect(ground.PIECE_POLY_BUDGET).toBe(PIECE_POLY_BUDGET); });

  it('a crowded cell: the first 200 of 8 polygons are solid, by the layout\'s order, the rest open and named', () => {
    const open: string[] = [];
    const g = layoutGround(floorGround(8000), packed(260), null, undefined, open);
    expect(solid(g)).toEqual(Array.from({ length: 200 }, (_, i) => `forge/piece_${i}`));
    expect(open).toEqual(Array.from({ length: 60 }, (_, i) => `forge/piece_${200 + i}`));
    for (const cell of groundGrid(g).cells) {
      const n = cell.atoms.reduce((s, a) => s + (a.object.kind === 'collision' && a.object.owner.path.startsWith('forge/piece_') ? a.object.polys.length : 0), 0);
      expect(n).toBeLessThanOrEqual(LIMIT);
    }
  });

  it('spread over the cells, all are solid; a tree over a cell\'s edge counts in both', () => {
    const spread = Array.from({ length: 400 }, (_, i) => tree(i, (i % 2) * CELL, Math.floor(i / 2)));
    expect(solid(layoutGround(floorGround(8000), spread))).toHaveLength(400);
    const g = floorGround(8000), edge = g.grid.originX + CELL * 7;                      // a line between two cells
    const over = Array.from({ length: 200 }, (_, i) => tree(i, edge, 10 + i));
    const open: string[] = [];
    layoutGround(g, [...over, tree(200, edge - 50, 20), tree(201, edge + 50, 20)], null, undefined, open);
    expect(open).toEqual(['forge/piece_200', 'forge/piece_201']);
  });

  it('the other pieces are charged to the 20,000 first, wherever they stand in the layout; the trees take what is left', () => {
    const trees = Array.from({ length: 30 }, (_, i) => tree(i, (i % 5) * CELL, Math.floor(i / 5) * 40));
    const rest = prop(30, -2000, 0, PIECE_POLY_BUDGET - 80);
    for (const pieces of [[...trees, rest], [rest, ...trees]]) {
      const open: string[] = [];
      const g = layoutGround(floorGround(8000), pieces, null, undefined, open);
      expect(open).toEqual(trees.slice(10).map((t) => t.owner));
      expect(solid(g)).toContain('forge/piece_30');
    }
    const open: string[] = [];
    layoutGround(floorGround(8000), [prop(9, -2000, 0, PIECE_POLY_BUDGET), ...trees], null, undefined, open);
    expect(open).toHaveLength(30);
  });

  it('a pose that differs in the last bit (a matrix taken apart and put together again) opens the same trees', () => {
    const g = floorGround(8000), line = g.grid.originX + CELL * 7;
    // Each trunk's edge stands exactly on the line between two cells, then a hair either side of it.
    const run = (d: number): string[] => {
      const open: string[] = [];
      layoutGround(g, [...Array.from({ length: 210 }, (_, i) => tree(i, line + 1 + d, 10 + i)), ...Array.from({ length: 210 }, (_, i) => tree(300 + i, line - 40, 10 + i))], null, undefined, open);
      return open;
    };
    expect(run(1e-5)).toEqual(run(0));
    expect(run(-1e-5)).toEqual(run(0));
  });

  it('collision off counts for nothing; a layout with no such tree keeps its hull value for value, however crowded', () => {
    const off = packed(200).map((t): Piece => ({ ...t, noCollision: true }));
    const open: string[] = [];
    expect(solid(layoutGround(floorGround(8000), [...off, tree(200, 5, 5)], null, undefined, open))).toEqual(['forge/piece_200']);
    expect(open).toEqual([]);
    const props = packed(400).map(({ lentTree: _t, ...p }): Piece => p);
    const g = layoutGround(floorGround(8000), props, null, undefined, open);
    expect(open).toEqual([]);
    expect(solid(g)).toHaveLength(400);
    expect(groundPolygons(g)).toHaveLength(1 + 400 * 8);
  });

  it('which pieces are such trees: a clutter cut off any archive but the base\'s own; an authored map has none of its own', () => {
    const lent = (base: Parameters<typeof ground.propHull>[0], asset: string, clutter = true): boolean =>
      ground.propHull(base, asset, { polys: trunk(1), clutter }, { owner: 'o', m: at(0, 0) }).lentTree === true;
    expect(lent({ kind: 'map', archive: 'MP2' }, 'MP1:tree')).toBe(true);
    expect(lent({ kind: 'map', archive: 'MP2' }, 'MP1:tree', false)).toBe(false);
    expect(lent({ kind: 'map', archive: 'MP1' }, 'MP1:tree')).toBe(false);
    expect(lent({ kind: 'blank', library: 'MP1' }, 'MP1:tree')).toBe(false);
    expect(lent({ kind: 'blank', library: 'MP2' }, 'MP1:tree')).toBe(true);
    expect(lent({ kind: 'content', library: 'MP1' }, 'MP1:tree')).toBe(true);
    expect(ground.propHull({ kind: 'map', archive: 'MP2' }, 'MP1:tree', { polys: trunk(1), clutter: true }, { owner: 'o', m: at(0, 0), noCollision: true })).toMatchObject({ owner: 'o', noCollision: true });
  });

  it('a tree a hair over a cell\'s line counts in the cell it is filed in: no cell passes the limit', () => {
    const g = floorGround(8000), line = g.grid.originX + CELL * 7;
    // Trunks in the left cell to the limit, then trunks standing in the right one with an edge 0.001 over the line.
    const left = Array.from({ length: 200 }, (_, i) => tree(i, line - 40, 10 + i));
    const over = Array.from({ length: 200 }, (_, i) => tree(200 + i, line + 0.999, 10 + i));
    const open: string[] = [];
    const out = layoutGround(g, [...left, ...over], null, undefined, open);
    expect(open).toEqual(over.map((t) => t.owner));
    for (const cell of groundGrid(out).cells) {
      expect(cell.atoms.reduce((s, a) => s + (a.object.kind === 'collision' && a.object.owner.path.startsWith('forge/piece_') ? a.object.polys.length : 0), 0)).toBeLessThanOrEqual(LIMIT);
    }
  });

  it('a piece dropped on an open tree rests on the floor under it; on a solid one, on the tree', () => {
    const top: WorldPoly[] = [{ ...trunk(1)[0]!, points: new Float32Array([-1, 9, -1, -1, 9, 1, 1, 9, 1, 1, 9, -1]) }];
    const flat = (i: number, lentTree?: true): Piece => ({ owner: `forge/piece_${i}`, polys: top, m: at(50, 50), ...(lentTree ? { lentTree } : {}) });
    const full = prop(0, -2000, 0, PIECE_POLY_BUDGET);
    const ys = (pieces: Piece[]): number[] => probeGround(placementGridOf(floorGround(8000), pieces), 50, 50).map((h) => h.y + 0);   // + 0: a floor read as -0
    expect(ys([full, flat(1)])).toContain(9);
    expect(ys([flat(1, true)])).toContain(9);
    expect(ys([full, flat(1, true)])).toEqual([0]);
  });

  it('Check leaves a piece with its collision off out of what a lobby refuses by, as the room does', () => {
    const p = (index: number, off: boolean): CheckedPiece => ({ index, asset: 'MP2:x', m: at(index * 50, 0), polys: trunk(PIECE_POLY_BUDGET), owner: `forge/piece_${index}`, ...(off ? { noCollision: true as const } : {}) });
    const budget = (pieces: CheckedPiece[]) => checkMap(emptyLayout({ kind: 'blank', library: 'MP2' }), floorGround(8000), pieces).issues.filter((i) => i.kind === 'budget');
    expect(budget([p(0, false), p(1, true)])).toEqual([]);
    expect(budget([p(0, false), p(1, false)])).toHaveLength(1);
  });

  it('Check says how many and which, with a Jump to them, and never that a lobby refuses the layout for the trees', () => {
    const g = floorGround(8000);
    const pieces = Array.from({ length: 30 }, (_, i): CheckedPiece => ({
      index: i, asset: 'MP1:tree', m: at(i * 50, 0), polys: trunk(1000), owner: `forge/piece_${i}`, tree: i === 3 || i >= 28 ? 'open' : 'solid',
    }));
    const found = checkMap(emptyLayout({ kind: 'blank', library: 'MP2' }), g, pieces).issues;
    expect(found.filter((i) => i.kind === 'budget')).toEqual([]);
    const rows = found.filter((i) => i.kind === 'tree-open');
    expect(rows[0]!.text).toBe('3 pieces are drawn but not solid: too many props that are only scenery on their own map stand close together, or the map is past its collision limit. Players and shots pass through pieces 4, 29-30.');
    expect(rows.slice(1).map((r) => r.text)).toEqual([4, 29, 30].map((n) => `Piece ${n} (MP1:tree) is drawn but not solid.`));
    expect(rows[1]!.at).toEqual([150, 0, 0]);
  });
});
