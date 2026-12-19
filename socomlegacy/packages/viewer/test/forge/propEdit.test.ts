import { describe, expect, it } from 'vitest';
import { checkHull, GEOMETRY_CHECK_BUDGET_ADAPTATION, projectContentRef } from '@s2u/creator-contracts';
import { ASSET_FACE_POINTS_MAX, readAssetDefinition, type AssetDefinition } from '../../src/packs/content/assets';
import { propModelPolys } from '../../src/packs/content/collision';
import { importedPropDefinition, IMPORT_HULL_MIN_METRES_ADAPTATION } from '../../src/forge/projectAssets';
import { boxHull, definitionWithHulls, EditHistory, fitShape, hullPoints, hullsOfDefinition, moveBoxFace, SHAPE_SIDES_DEFAULT, shapeSettings, type PropHullEdit } from '../../src/forge/propEdit';

/**
 * The Prop Editor's hull model (the Forge's owner (crispy, OT.R112), 2026-12-17: "a new mode/window for Prop Editing ...
 * Change its collision box"; disc props read-only): an imported prop's definition read as hulls to edit -- boxes by their
 * centre and size, any other convex hull as it is -- each with its own surface, and written back as the definition the
 * pack reader takes.
 */
const read = (json: string, id = 'p'): AssetDefinition => {
  const d = readAssetDefinition({ ...JSON.parse(json), source: { member: `props/${id}.glb`, sha256: '0'.repeat(64) } }, projectContentRef(id));
  if (Array.isArray(d)) throw new Error(d.map((x) => x.text).join('; '));
  return d;
};
const BOX = importedPropDefinition('p', { min: [-1, 0, -0.5], max: [1, 2, 0.5] }, true, null, 4);

describe('the Prop Editor\'s hulls', () => {
  it('reads an imported box as a box (centre, size), its surface the prop\'s', () => {
    expect(hullsOfDefinition(JSON.parse(BOX))).toEqual([{ kind: 'box', centre: [0, 1, 0], size: [2, 2, 1], material: 4 }]);
  });
  it('reads any other hull as convex, and none for a visual-only prop', () => {
    const tetra = { vertices: [[0, 0, 0], [1, 0, 0], [0, 0, 1], [0, 1, 0]], faces: [[0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2]] };
    const def = JSON.parse(importedPropDefinition('p', { min: [0, 0, 0], max: [1, 1, 1] }, true, tetra));
    expect(hullsOfDefinition(def)).toEqual([{ kind: 'convex', vertices: tetra.vertices, faces: tetra.faces, material: null }]);
    expect(hullsOfDefinition(JSON.parse(importedPropDefinition('p', { min: [0, 0, 0], max: [1, 1, 1] }, false)))).toEqual([]);
  });
  it('writes hulls back, each face its own hull\'s surface, the rest of the definition kept', () => {
    const hulls: PropHullEdit[] = [
      { kind: 'box', centre: [0, 0.5, 0], size: [2, 1, 1], material: 9 },
      { kind: 'box', centre: [0, 1.5, 0], size: [1, 1, 1], material: null },
    ];
    const json = definitionWithHulls(BOX, hulls);
    const def = read(json);
    expect(def.boundsMetres).toEqual(read(BOX).boundsMetres);
    const polys = propModelPolys(def);
    expect(polys).toHaveLength(12);
    expect(polys.slice(0, 6).every((p) => p.material === 9)).toBe(true);
    expect(polys.slice(6).every((p) => p.material === 0)).toBe(true);
    expect(hullsOfDefinition(JSON.parse(json))).toEqual(hulls);
  });
  it('writes no hulls as visual only', () => {
    expect(read(definitionWithHulls(BOX, [])).collision).toEqual({ intent: 'none' });
  });
  it('refuses a hull surface that is not a byte', () => {
    const bad = JSON.parse(definitionWithHulls(BOX, [{ kind: 'box', centre: [0, 0, 0], size: [1, 1, 1], material: 1 }]));
    bad.collision.hulls[0].material = 256;
    expect(() => read(JSON.stringify(bad))).toThrow(/material/);
  });
  it('moves a box face along its axis, the far face kept, never thinner than a hull keeps', () => {
    const b: PropHullEdit = { kind: 'box', centre: [0, 1, 0], size: [2, 2, 1], material: null };
    expect(moveBoxFace(b, 0, 1, 3)).toEqual({ ...b, centre: [1, 1, 0], size: [4, 2, 1] });
    expect(moveBoxFace(b, 1, -1, 0.5)).toEqual({ ...b, centre: [0, 1.25, 0], size: [2, 1.5, 1] });
    const crushed = moveBoxFace(b, 2, 1, -5);
    expect(crushed.kind === 'box' && crushed.size[2]).toBeCloseTo(IMPORT_HULL_MIN_METRES_ADAPTATION);
    expect(crushed.kind === 'box' && crushed.centre[2] - crushed.size[2] / 2).toBeCloseTo(-0.5);
  });
  it('draws a box as the import\'s own box', () => {
    expect(hullPoints({ kind: 'box', centre: [0, 1, 0], size: [2, 2, 1], material: null })).toEqual(boxHull([0, 1, 0], [2, 2, 1]));
    expect(boxHull([0, 1, 0], [2, 2, 1])).toEqual(JSON.parse(BOX).collision.hulls[0]);
  });
});

describe('the Prop Editor\'s undo', () => {
  it('steps back and forward, a new edit dropping what was undone', () => {
    const h = new EditHistory(1);
    h.push(2); h.push(3);
    expect(h.undo()).toBe(2);
    expect(h.undo()).toBe(1);
    expect(h.undo()).toBe(1);
    expect(h.redo()).toBe(2);
    h.push(5);
    expect(h.redo()).toBe(5);
    expect(h.now).toBe(5);
    expect(h.changed).toBe(true);
    expect(new EditHistory(1).changed).toBe(false);
  });
});

/**
 * Collision shapes (the Forge's owner (crispy, OT.R112), 2026-12-17: "Maybe we can have some basic collision shapes, like
 * cynlinder, Sphere? what else makes sense"; "Build the shapes"): box, cylinder, capsule, sphere, wedge and cone, each
 * by its centre, size, rotation and sides -- every one a convex hull the contract's own check takes, so the prop's file
 * keeps the format it has. The shape's settings kept beside it (the project's, not the pack's) bring it back as the
 * shape it was.
 */
describe('collision shapes', () => {
  const shapes = ['box', 'cylinder', 'capsule', 'sphere', 'wedge', 'cone'] as const;
  const shape = (kind: typeof shapes[number], rotation: [number, number, number] = [0, 0, 0]): PropHullEdit =>
    ({ kind: 'shape', shape: kind, centre: [0.4, 1.1, -0.3], size: [1.2, 2.5, 0.8], rotation, sides: 10, material: 7 });
  const check = (h: PropHullEdit): void => {
    let spent = 0;
    const budget = { check: (n: number): void => { spent += n; if (spent > GEOMETRY_CHECK_BUDGET_ADAPTATION) throw new Error('over budget'); } };
    checkHull(hullPoints(h) as never, budget as never, { facePointsMax: ASSET_FACE_POINTS_MAX });
  };
  it.each(shapes)('%s is a hull the contract takes, upright and turned', (kind) => {
    expect(() => check(shape(kind))).not.toThrow();
    expect(() => check(shape(kind, [30, 45, -20]))).not.toThrow();
  });
  it.each(shapes)('%s fills its size about its centre', (kind) => {
    const { vertices } = hullPoints(shape(kind));
    for (const axis of [0, 1, 2]) {
      const lo = Math.min(...vertices.map((p) => p[axis]!)), hi = Math.max(...vertices.map((p) => p[axis]!));
      expect(hi - lo).toBeCloseTo([1.2, 2.5, 0.8][axis]!, 6);
      expect((hi + lo) / 2).toBeCloseTo([0.4, 1.1, -0.3][axis]!, 6);
    }
  });
  it('a cylinder has its sides: two rings and a face each, and its ends', () => {
    const { vertices, faces } = hullPoints(shape('cylinder'));
    expect(vertices).toHaveLength(20);
    expect(faces).toHaveLength(12);
  });
  it('fits a model\'s bounds', () => {
    expect(fitShape('cone', { min: [-1, 0, -2], max: [1, 3, 2] }, 5)).toEqual({ kind: 'shape', shape: 'cone', centre: [0, 1.5, 0], size: [2, 3, 4], rotation: [0, 0, 0], sides: SHAPE_SIDES_DEFAULT.cone, material: 5 });
  });
  it('is saved as a convex hull the pack reads, and comes back as its shape from the kept settings', () => {
    const hulls = [shape('cylinder', [0, 30, 0]), { kind: 'box' as const, centre: [0, 0.5, 0] as [number, number, number], size: [1, 1, 1] as [number, number, number], material: null }];
    const json = definitionWithHulls(importedPropDefinition('fence', { min: [-1, 0, -1], max: [1, 1, 1] }), hulls);
    expect(JSON.parse(json).collision.hulls[0].material).toBe(7);
    expect(Object.keys(JSON.parse(json).collision.hulls[0]).sort()).toEqual(['faces', 'material', 'vertices']);
    const kept = shapeSettings(hulls);
    expect(hullsOfDefinition(JSON.parse(json), kept)).toEqual(hulls);
    // Without them, or with settings that no longer match its points (the file changed), the hull is a plain convex one.
    expect(hullsOfDefinition(JSON.parse(json))[0]!.kind).toBe('convex');
    expect(hullsOfDefinition(JSON.parse(json), [{ ...kept[0]!, sides: 6 } as never, null])[0]!.kind).toBe('convex');
  });
});
