import { describe, expect, it } from 'vitest';
import { meshOfPolys, polysOfHullObject } from '../../src/forge/geometry/hullGeometry';
import { addObject, facesCopy, separateFaces, type GeoObject, type WorldGeometry } from '../../src/forge/geometry/world';

/**
 * A collision face's words through a copy (the Forge review of 2026-12-22, row 3; GUARDED: what the room makes solid; a
 * browser adaptation, the Forge's own tools). On the Collision layer each face carries its words: its type (a floor's,
 * a wall's, a ladder's climb, pass-through), its material, its region and indoors flags. A copy of some faces of an
 * object -- Separate, Clip keeping both sides, face Paste, Ctrl-drag of faces, all through `world.ts` `facesCopy` --
 * took the mapping and the displacement and not the words. At Build a face without words gets the map's commonest
 * ground words, or plain wall words: a separated ladder face could no longer be climbed, a pass-through face blocked
 * players, and Separate takes the source faces away, so the original was gone too. A copy of a whole object kept them.
 */
type Words = [number, number, number, number, number];
const LADDER: Words = [9, 19, 4, 2, 8], PASS: Words = [0, 7, 0, 1, 16], FLOOR: Words = [3, 19, 0, 0, 0];
const quad = (i: number, y = 0): [number, number, number][] => [[i * 2, y, 0], [i * 2 + 1, y, 0], [i * 2 + 1, y, 1], [i * 2, y, 1]];
const hull = (): { g: WorldGeometry; o: GeoObject } => {
  const mesh = meshOfPolys([{ points: quad(0), surface: LADDER }, { points: quad(1), surface: PASS }, { points: quad(2), surface: FLOOR }]);
  const g: WorldGeometry = { objects: [], collision: null, ownerNodes: null };
  const o = addObject(g, { name: 'Node 4', kind: 'mesh', mesh });
  return { g, o };
};
/** The words Build reads off a collision object's faces, in face order (`polysOfHullObject`, a wall's words where a face has none). */
const built = (o: GeoObject): number[][] => polysOfHullObject(o, null).map((p) => [...p.surface]);

describe('row 3: copied collision faces keep their words', () => {
  it('a copy of faces carries each face\'s own words, as records of its own', () => {
    const { g, o } = hull();
    const copy = facesCopy(g, o, [0, 1], 'Copy')!;
    expect(copy.mesh.faces.map((f) => f!.surface)).toEqual([LADDER, PASS]);
    expect(copy.mesh.faces[0]!.surface).not.toBe(o.mesh.faces[0]!.surface);
    expect(o.mesh.faces.map((f) => f!.surface)).toEqual([LADDER, PASS, FLOOR]);   // the source as it was
  });

  it('Separate: the piece taken out builds with its ladder and pass-through words, and what is left keeps its own', () => {
    const { g, o } = hull();
    const piece = separateFaces(g, o, [0, 1], 'Piece')!;
    expect(built(piece)).toEqual([LADDER, PASS]);
    expect(built(o)).toEqual([FLOOR]);
  });

  it('a face with no words (a drawn face) is copied with none', () => {
    const { g, o } = hull();
    delete o.mesh.faces[2]!.surface;
    expect(facesCopy(g, o, [2], 'Copy')!.mesh.faces[0]!.surface).toBeUndefined();
  });
});
