import { describe, expect, it } from 'vitest';
import { makeDisplacement } from '../../src/forge/geometry/displacement';
import { faceVerts, type EditMesh } from '../../src/forge/geometry/editMesh';
import { decodeGeometry, encodeGeometry } from '../../src/forge/geometry/geometryFile';
import {
  bevelEdges, clipFaces, collapseFaces, cutFace, deleteVerts, detachFaces, dissolveEdges, dissolveVerts, extrudeFaces, flipFaces, insetFaces, loopCutAt, mergeFaces,
  mergeVerts, splitEdge, subdivideEdges, subdivideFaces, thickenFaces, weldVerts,
} from '../../src/forge/geometry/ops';
import { box } from '../../src/forge/geometry/primitives';

/**
 * LATER 3152, reader 3's reread of ffcf36db49, R3 (an honest edit lost; product track, a browser adaptation with no
 * original): a displacement is a FOUR-cornered face's (`displacement.ts`: its grid runs between corners 0, 1, 2 and 3).
 * A tool that changed a displaced face's corners -- an edge cut gives it five -- left the displacement on; the save kept
 * the geometry and the reload refused it, so the player lost the edit. Every tool that changes a face is held here: a
 * box with a displaced face, the tool run on that face, and then
 *  - no face that is not four-cornered carries a displacement (the tool dropped it), and
 *  - what the Forge writes for the mesh reads back, face for face.
 * A tool that refuses the edit (it leaves the mesh as it was) passes both as the untouched box does.
 */
const fresh = (): { m: EditMesh; ring: number[]; next: number } => {
  const m = box([0, 0, 0], [2, 2, 2], { textureName: null, size: () => [32, 32], scaleTexel: 1 / 32 });
  expect(makeDisplacement(m, 0, 2)).toBe(true);
  const ring = faceVerts(m, 0);
  // A face beside face 0: one that shares its first edge.
  const next = m.faces.findIndex((f, i) => i !== 0 && f && faceVerts(m, i).includes(ring[0]!) && faceVerts(m, i).includes(ring[1]!));
  return { m, ring, next };
};
const TOOLS: Record<string, (m: EditMesh, ring: number[], next: number) => unknown> = {
  'nothing (the displaced box as it is)': () => undefined,
  'split an edge': (m, r) => splitEdge(m, r[0]!, r[1]!),
  'cut the face corner to corner': (m) => cutFace(m, 0, 0, 2),
  'subdivide an edge': (m, r) => subdivideEdges(m, [[r[0]!, r[1]!]], 2),
  'subdivide the face': (m) => subdivideFaces(m, [0], 1, 1),
  'inset the face': (m) => insetFaces(m, [0], 0.2),
  'extrude the face': (m) => extrudeFaces(m, [0], 0.5),
  'bevel an edge': (m, r) => bevelEdges(m, [[r[0]!, r[1]!]], 0.2),
  'dissolve a point': (m, r) => dissolveVerts(m, [r[0]!]),
  'dissolve an edge': (m, r) => dissolveEdges(m, [[r[0]!, r[1]!]]),
  'delete a point': (m, r) => deleteVerts(m, [r[0]!]),
  'weld two points': (m, r) => weldVerts(m, [r[0]!, r[1]!]),
  'merge two points': (m, r) => mergeVerts(m, [[r[0]!, r[1]!]]),
  'cut a loop': (m, r) => loopCutAt(m, r[0]!, r[1]!, 1),
  'clip the face by a plane': (m) => clipFaces(m, [0], [1, 0, 0], 0.5, 'both'),
  'flip the face': (m) => flipFaces(m, [0]),
  'merge the face with its neighbour': (m, _r, next) => mergeFaces(m, 0, next),
  'collapse the face': (m) => collapseFaces(m, [0]),
  'thicken the face': (m) => thickenFaces(m, [0], 0.3),
  'detach the face': (m) => detachFaces(m, [0]),
};

describe('LATER 3152 R3: a tool that changes a displaced face leaves a mesh the Forge can save and read back', () => {
  for (const [name, run] of Object.entries(TOOLS)) {
    it(name, () => {
      const { m, ring, next } = fresh();
      expect(next).toBeGreaterThan(0);
      try { run(m, ring, next); } catch (e) { if (!(e instanceof Error) || e.name !== 'MeshError') throw e; }
      for (const f of m.faces) if (f?.disp) expect(f.corners, 'a displacement is a four-cornered face\'s').toHaveLength(4);
      const file = encodeGeometry({ geo: { objects: [{ id: 'b', name: 'B', kind: 'box', mesh: m }], collision: null, ownerNodes: null }, hull: null, lent: [] });
      const back = decodeGeometry(file).geo.objects[0]!.mesh;
      expect(back.faces.map((f) => f && { corners: [...f.corners], disp: f.disp ? { power: f.disp.power, heights: f.disp.heights.length } : null }))
        .toEqual(m.faces.map((f) => f && { corners: [...f.corners], disp: f.disp ? { power: f.disp.power, heights: f.disp.heights.length } : null }));
    });
  }

  it('the tools that change the displaced face\'s corner count are among those above (the test is not vacuous)', () => {
    const changed = Object.entries(TOOLS).filter(([, run]) => {
      const { m, ring, next } = fresh();
      try { run(m, ring, next); } catch { return false; }
      return !m.faces[0] || m.faces[0].corners.length !== 4;
    }).map(([name]) => name);
    expect(changed).toEqual(expect.arrayContaining(['split an edge', 'cut the face corner to corner', 'weld two points']));
  });
});
