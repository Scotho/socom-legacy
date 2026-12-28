import { describe, expect, it } from 'vitest';
import { faceNormal, vertPos, type EditMesh } from '../../src/forge/geometry/editMesh';
import { meshOfPolys } from '../../src/forge/geometry/hullGeometry';
import { isBent, splitBentFaces } from '../../src/forge/geometry/ops';
import { box } from '../../src/forge/geometry/primitives';
import { adjustMapping, mappedUv, moveUvs, refreshUvs, worldAligned } from '../../src/forge/geometry/texturing';

/**
 * The texture tools on faces the editor itself split (the Forge review of 2026-12-22; product track, the editor's own
 * tools, no game value).
 *
 * Row 6: dragging one corner of a textured box bends a face, and the bent face is split into triangles
 * (`ops.ts` `splitBentFaces`). The triangles all held the SAME mapping record, and the texture tools change a face's
 * mapping once for each face given: a nudge moved two steps, a relative scale was applied twice, a flip cancelled
 * itself; and with one triangle selected the other's stored mapping changed too. Each face made has a mapping of its own.
 *
 * Row 5: neighbouring triangles of a disc map share corners, and a corner was given a copy of its own only against
 * faces OUTSIDE the selection (`texturing.ts` `ownCorners`). Two selected faces that share a corner and are mapped
 * differently (not in one plane: a pillar, a rock) each wrote their coordinate there, the last one won, and the other
 * face was drawn stretched. A corner two selected faces need different coordinates at is copied for the later one.
 */
const SIZE = (): [number, number] => [64, 64];
const OPTS = { textureName: 'brick', size: SIZE, scaleTexel: 0.5 };

/** A textured box with one corner of face 0 pulled off its plane, the bent face split: its two triangles. */
function bentAndSplit(): { m: EditMesh; tris: number[] } {
  const m = box([0, 0, 0], [40, 20, 40], OPTS);
  const n = faceNormal(m, 0), v = m.cVert[m.faces[0]!.corners[0]!]! * 3;
  for (let k = 0; k < 3; k++) m.verts[v + k]! += 5 * n[k]!;
  expect(isBent(m, 0)).toBe(true);
  const tris = splitBentFaces(m, [0]).get(0)!;
  expect(tris).toHaveLength(2);
  for (const t of tris) expect(m.faces[t]!.mapping).toBeDefined();
  return { m, tris };
}
const mappingOf = (m: EditMesh, f: number) => ({ ...m.faces[f]!.mapping!, u: [...m.faces[f]!.mapping!.u], v: [...m.faces[f]!.mapping!.v] });

describe('row 6: a texture change on a face split when bent is applied once', () => {
  it('the triangles of a split face each have a mapping record of their own', () => {
    const { m, tris } = bentAndSplit();
    expect(m.faces[tris[0]!]!.mapping).not.toBe(m.faces[tris[1]!]!.mapping);
    expect(m.faces[tris[0]!]!.mapping!.u).not.toBe(m.faces[tris[1]!]!.mapping!.u);
    expect(mappingOf(m, tris[0]!)).toEqual(mappingOf(m, tris[1]!));          // equal, as the one face's was
    if (m.faces[tris[0]!]!.surface) expect(m.faces[tris[0]!]!.surface).not.toBe(m.faces[tris[1]!]!.surface);
  });

  it('a nudge moves one step, a relative scale doubles once, a flip mirrors once', () => {
    const { m, tris } = bentAndSplit();
    const was = mappingOf(m, tris[0]!);
    adjustMapping(m, tris, { nudgeU: 4 }, SIZE);
    for (const t of tris) expect(m.faces[t]!.mapping!.shiftU).toBeCloseTo(was.shiftU - 4 / was.scaleU, 9);
    adjustMapping(m, tris, { scaleU: 2, relative: true }, SIZE);
    for (const t of tris) expect(m.faces[t]!.mapping!.scaleU).toBeCloseTo(was.scaleU * 2, 9);
    const scaled = mappingOf(m, tris[0]!);
    adjustMapping(m, tris, { flipU: true }, SIZE);
    for (const t of tris) expect(m.faces[t]!.mapping!.scaleU).toBeCloseTo(-scaled.scaleU, 9);
    const before = mappingOf(m, tris[0]!);
    moveUvs(m, tris, SIZE, 0.5, 0.25, 0);
    for (const t of tris) expect(m.faces[t]!.mapping!.shiftU).toBeCloseTo(before.shiftU + 0.25 * 64, 9);
  });

  it('a change to one triangle leaves the other\'s mapping as it was', () => {
    const { m, tris } = bentAndSplit();
    const other = mappingOf(m, tris[1]!);
    adjustMapping(m, [tris[0]!], { nudgeU: 4, scaleV: 3, relative: true }, SIZE);
    expect(mappingOf(m, tris[1]!)).toEqual(other);
    expect(m.faces[tris[0]!]!.mapping!.scaleV).toBeCloseTo(other.scaleV * 3, 9);
  });
});

describe('row 5: selected faces that share a corner and are mapped differently each keep their own coordinates', () => {
  /** Two triangles sharing an edge AND its two corners, as a disc map's world has them: `fold` up from flat, in radians. */
  function sharing(fold: number): EditMesh {
    const y = Math.sin(fold) * 10, x = 10 + Math.cos(fold) * 10;
    const m = meshOfPolys([
      { points: [[0, 0, 0], [10, 0, 0], [10, 0, 10]], surface: [3, 19, 0, 0, 0] },
      { points: [[10, 0, 0], [x, y, 0], [10, 0, 10]], surface: [3, 19, 0, 0, 0] },
    ]);
    // The second face takes the first's corners at the two points they share.
    const [, b, c] = m.faces[0]!.corners as [number, number, number];
    const second = m.faces[1]!;
    expect(m.cVert[second.corners[0]!]).toBe(m.cVert[b]);
    expect(m.cVert[second.corners[2]!]).toBe(m.cVert[c]);
    second.corners = [b, second.corners[1]!, c];
    return m;
  }
  const ownUvs = (m: EditMesh): void => {
    for (const f of [0, 1]) for (const cn of m.faces[f]!.corners) {
      const [u, v] = mappedUv(m.faces[f]!.mapping!, vertPos(m, m.cVert[cn]!), SIZE());
      expect(m.cUv[cn * 2], `face ${f} corner ${cn} u`).toBeCloseTo(u, 9);
      expect(m.cUv[cn * 2 + 1], `face ${f} corner ${cn} v`).toBeCloseTo(v, 9);
    }
  };

  it('two faces at an angle, each aligned to its own facing: every corner carries its own face\'s coordinate', () => {
    const m = sharing(Math.PI / 2);                                  // the second face stands upright on the shared edge
    for (const f of [0, 1]) m.faces[f]!.mapping = { ...worldAligned(faceNormal(m, f), 0.5), shiftU: f * 7, shiftV: f * 3 };
    refreshUvs(m, [0, 1], SIZE);
    ownUvs(m);
    // The shared corners were copied for the later face, and only those.
    expect(m.faces[0]!.corners.filter((cn) => m.faces[1]!.corners.includes(cn))).toEqual([]);
    refreshUvs(m, [0, 1], SIZE);                                     // again: nothing more is copied
    const corners = m.cVert.length;
    refreshUvs(m, [0, 1], SIZE);
    expect(m.cVert.length).toBe(corners);
    ownUvs(m);
  });

  it('a flat pair with one mapping keeps its shared corners: nothing is copied', () => {
    const m = sharing(0);
    const map = worldAligned(faceNormal(m, 0), 0.5);
    for (const f of [0, 1]) m.faces[f]!.mapping = { ...map, u: [...map.u] as typeof map.u, v: [...map.v] as typeof map.v };
    const corners = m.cVert.length;
    refreshUvs(m, [0, 1], SIZE);
    expect(m.cVert.length).toBe(corners);
    expect(m.faces[0]!.corners.filter((cn) => m.faces[1]!.corners.includes(cn))).toHaveLength(2);
    ownUvs(m);
  });
});
