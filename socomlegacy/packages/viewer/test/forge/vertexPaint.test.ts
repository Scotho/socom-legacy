import { describe, expect, it } from 'vitest';
import { hasVertexAlpha, type LoadedMesh } from '../../src/loadMap';
import { applyLighting, DEFAULT_LIGHTING } from '../../src/lighting';
import { displacementGrid } from '../../src/forge/geometry/displacement';
import { PickIndex, pickFace } from '../../src/forge/geometry/selection';
import {
  ALPHA_BYTE_MAX, byteOf, cornerBytes, cornersInBrush, dabCorners, faceBlends, falloffWeight, fillCorners, laneOf, nearestCorner,
  ObjectFaceIndex, RGB_BYTE_MAX, stepByte, VERTEX_UNITY, vertexViewParts, type VertexBrush,
} from '../../src/forge/geometry/vertexPaint';
import { compileMesh, importWorld, rampOf } from '../../src/forge/geometry/worldMesh';
import type { GeoObject, WorldGeometry } from '../../src/forge/geometry/world';

/**
 * Vertex paint (`src/forge/geometry/vertexPaint`; a browser adaptation, FG.R2): the brush writes the disc's own per-vertex
 * RGBA bytes -- RGB 0-255 and alpha 0-128 over a unity of 128 (`@s2u/mesh` `interpret.ts`) -- into the baked colour, and
 * a draw blends by the alpha painted into it as the load reads one (`loadMap` `hasVertexAlpha`). Unit tests on built meshes.
 */

/** A 10 x 10 quad on y = 0 (two triangles, four corners), every colour `rgba`. */
function quad(textureName: string, rgba: [number, number, number, number], y = 0): LoadedMesh {
  const colors = new Float32Array(16);
  for (let i = 0; i < 4; i++) colors.set(rgba, i * 4);
  return {
    lit: false, order: 1, orderEnd: 1, cull: true, alternate: false, scroll: null, fog: true, textureName,
    positions: new Float32Array([0, y, 0, 10, y, 0, 10, y, 10, 0, y, 10]),
    uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    colors,
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    faceNormals: new Float32Array([0, 1, 0, 0, 1, 0]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  } as LoadedMesh;
}

const BRUSH: VertexBrush = { channel: 'colour', rgb: [200, 100, 50], alpha: 0, radius: 3, strength: 1, falloff: 'constant' };
const object = (id: string, mesh: ReturnType<typeof importWorld>): GeoObject => ({ id, name: id, kind: 'mesh', mesh });
const geometry = (...objects: GeoObject[]): WorldGeometry => ({ objects, collision: null, ownerNodes: null });

describe('the bytes', () => {
  it('a lane is its byte over 128, RGB to 255 and alpha to 128 (no more opaque than opaque)', () => {
    expect(VERTEX_UNITY).toBe(128);
    expect(byteOf(1, RGB_BYTE_MAX)).toBe(128);
    expect(byteOf(laneOf(255), RGB_BYTE_MAX)).toBe(255);
    expect(byteOf(3, RGB_BYTE_MAX)).toBe(255);
    expect(byteOf(1.5, ALPHA_BYTE_MAX)).toBe(128);
    expect(byteOf(-1, RGB_BYTE_MAX)).toBe(0);
  });

  it('a step moves a byte at least one toward its target, never past it', () => {
    expect(stepByte(128, 130, 0.01)).toBe(129);
    expect(stepByte(128, 0, 0.5)).toBe(64);
    expect(stepByte(10, 12, 1)).toBe(12);
    expect(stepByte(12, 10, 5)).toBe(10);
    expect(stepByte(50, 50, 1)).toBe(50);
    expect(stepByte(50, 60, 0)).toBe(50);
  });
});

describe('the falloff', () => {
  it('is 1 at the centre and 0 at and past the radius; half at half the radius for smooth and linear', () => {
    for (const f of ['smooth', 'linear', 'constant'] as const) {
      expect(falloffWeight(0, 2, f)).toBe(1);
      expect(falloffWeight(2, 2, f)).toBe(0);
      expect(falloffWeight(3, 2, f)).toBe(0);
    }
    expect(falloffWeight(1, 2, 'linear')).toBeCloseTo(0.5);
    expect(falloffWeight(1, 2, 'smooth')).toBeCloseTo(0.5);
    expect(falloffWeight(1.9, 2, 'constant')).toBe(1);
    expect(falloffWeight(0, 0, 'constant')).toBe(0);
  });
});

describe('a dab', () => {
  it('lays the brush on the corners within its radius alone, as whole bytes, the alpha untouched by the colour', () => {
    const m = importWorld([quad('a', [1, 1, 1, 1])]);
    const faces = m.faces.flatMap((f, i) => (f ? [i] : []));
    const hits = cornersInBrush(m, faces, [0, 0, 0], BRUSH.radius, BRUSH.falloff);
    const reached = new Set(hits.map((h) => m.cVert[h.corner]));
    expect([...reached]).toHaveLength(1);                    // the point at the origin alone
    const changed = dabCorners(m, hits, BRUSH, 'paint');
    expect(changed.length).toBe(hits.length);
    for (let c = 0; c < m.cVert.length; c++) {
      const b = cornerBytes(m, c);
      const p = m.cVert[c]!;
      const at = [m.verts[p * 3], m.verts[p * 3 + 1], m.verts[p * 3 + 2]];
      if (at.every((x) => x === 0)) expect(b).toEqual([200, 100, 50, 128]);
      else expect(b).toEqual([128, 128, 128, 128]);
      for (let k = 0; k < 4; k++) expect(Number.isInteger(m.cColor[c * 4 + k]! * 128)).toBe(true);
    }
  });

  it('the alpha channel writes the alpha lane alone, and clamps at 128', () => {
    const m = importWorld([quad('a', [0.5, 0.5, 0.5, 1])]);
    const faces = m.faces.flatMap((f, i) => (f ? [i] : []));
    const hits = cornersInBrush(m, faces, [5, 0, 5], 20, 'constant');
    dabCorners(m, hits, { ...BRUSH, channel: 'alpha', alpha: 0 }, 'paint');
    for (let c = 0; c < m.cVert.length; c++) expect(cornerBytes(m, c)).toEqual([64, 64, 64, 0]);
    expect(fillCorners(m, [0], { channel: 'alpha', rgb: [0, 0, 0], alpha: 300 })).toEqual([0]);
    expect(cornerBytes(m, 0)[3]).toBe(ALPHA_BYTE_MAX);
  });

  it('a light brush moves part of the way; smooth moves toward the mean of what it reaches', () => {
    const m = importWorld([quad('a', [1, 1, 1, 1])]);
    const faces = m.faces.flatMap((f, i) => (f ? [i] : []));
    const all = cornersInBrush(m, faces, [5, 0, 5], 20, 'constant');
    dabCorners(m, all, { ...BRUSH, rgb: [0, 0, 0], strength: 0.25 }, 'paint');
    for (let c = 0; c < m.cVert.length; c++) expect(cornerBytes(m, c)[0]).toBe(96);
    const one = all.filter((h) => m.cVert[h.corner] === m.cVert[all[0]!.corner]);
    fillCorners(m, one.map((h) => h.corner), { channel: 'colour', rgb: [0, 0, 0], alpha: 0 });
    const before = all.map((h) => cornerBytes(m, h.corner)[0]);
    const mean = before.reduce((s, x) => s + x, 0) / before.length;
    dabCorners(m, all, { ...BRUSH, strength: 1 }, 'smooth');
    for (const h of all) expect(Math.abs(cornerBytes(m, h.corner)[0] - mean)).toBeLessThanOrEqual(0.5);
  });

  it('Apply lays the bytes exactly and reports nothing when the corners already hold them', () => {
    const m = importWorld([quad('a', [1, 1, 1, 1])]);
    const corners = [0, 1, 2, 3];
    expect(fillCorners(m, corners, { channel: 'colour', rgb: [10, 20, 300], alpha: 0 })).toHaveLength(4);
    expect(cornerBytes(m, 0)).toEqual([10, 20, 255, 128]);
    expect(fillCorners(m, corners, { channel: 'colour', rgb: [10, 20, 255], alpha: 0 })).toEqual([]);
  });

  it('Sample reads the corner nearest the point', () => {
    const m = importWorld([quad('a', [1, 1, 1, 1])]);
    const f = m.faces.findIndex((x) => !!x);
    const c = nearestCorner(m, f, [0.1, 0, 0.2])!;
    const p = m.cVert[c]!;
    expect([m.verts[p * 3], m.verts[p * 3 + 1], m.verts[p * 3 + 2]]).toEqual([0, 0, 0]);
  });
});

describe('the blend (the draw follows its colours)', () => {
  it('an untouched draw compiles back with its own vertexAlpha, the load’s rule', () => {
    for (const d of [quad('a', [1, 1, 1, 1]), { ...quad('b', [1, 1, 1, 0.5]), vertexAlpha: true } as LoadedMesh]) {
      const [out] = compileMesh(importWorld([d]));
      expect(out!.vertexAlpha === true).toBe(hasVertexAlpha(d));
      expect(rampOf(out!.colors)).toBe(hasVertexAlpha(out!));
    }
  });

  it('alpha painted below unity makes the draw blend; painted back to 128 it is solid again', () => {
    const m = importWorld([quad('a', [1, 1, 1, 1])]);
    expect(compileMesh(m)[0]!.vertexAlpha).toBeUndefined();
    fillCorners(m, [0], { channel: 'alpha', rgb: [0, 0, 0], alpha: 0 });
    expect(compileMesh(m)[0]!.vertexAlpha).toBe(true);
    fillCorners(m, [0], { channel: 'alpha', rgb: [0, 0, 0], alpha: 128 });
    expect(compileMesh(m)[0]!.vertexAlpha).toBeUndefined();
  });

  it('the paint edits the bake alone: a lit node is lit over the new colour, an unlit one draws it as it is', () => {
    const m = importWorld([quad('a', [1, 1, 1, 1])]);
    fillCorners(m, [0, 1, 2, 3], { channel: 'colour', rgb: [64, 64, 64], alpha: 0 });
    const [draw] = compileMesh(m);
    const rig = { directions: [[0, 1, 0], [0, 0, 0], [0, 0, 0]], colours: [[0.5, 0.5, 0.5], [0, 0, 0], [0, 0, 0]], ambient: [0.25, 0.25, 0.25] } as never;
    const unlit = new Float32Array(16), lit = new Float32Array(16);
    applyLighting({ colors: draw!.colors, normals: draw!.normals, lit: false }, { ...DEFAULT_LIGHTING, rig }, unlit);
    applyLighting({ colors: draw!.colors, normals: draw!.normals, lit: true }, { ...DEFAULT_LIGHTING, rig }, lit);
    expect(unlit[0]).toBeCloseTo(0.5);
    expect(lit[0]).toBeCloseTo(0.5 * 0.75);
    expect(m.cColor[0]).toBe(0.5);                             // the bake kept, never the lit colour
  });
});

describe('layers', () => {
  it('two layers on the same points: the pick takes one, the layer pick both, nearest first', () => {
    const base = object('base', importWorld([quad('cobble', [1, 1, 1, 1])]));
    const top = object('top', importWorld([quad('grass', [1, 1, 1, 0])]));
    const g = geometry(base, top);
    const index = PickIndex.build(g);
    const ray = { origin: [3, 10, 4], dir: [0, -1, 0] };
    expect(pickFace(g, ray, index)).not.toBeNull();
    const layers = index.pickLayers(ray, 0.05);
    expect(new Set(layers.map((h) => h.object.id))).toEqual(new Set(['base', 'top']));
    expect(layers.some((h) => faceBlends(h.object.mesh, h.face))).toBe(true);
    expect(layers.find((h) => faceBlends(h.object.mesh, h.face))!.object.id).toBe('top');
  });

  it('a face under the pointer but lower down is no layer of the one above it', () => {
    const near = object('near', importWorld([quad('a', [1, 1, 1, 1])]));
    const far = object('far', importWorld([quad('b', [1, 1, 1, 1], -5)]));
    const layers = PickIndex.build(geometry(near, far)).pickLayers({ origin: [3, 10, 4], dir: [0, -1, 0] }, 0.05);
    expect(layers.map((h) => h.object.id)).toEqual(['near']);
  });

  it('the face index keeps an object’s faces and box, and finds only the objects the brush meets', () => {
    const a = object('a', importWorld([quad('a', [1, 1, 1, 1])]));
    const b = object('b', importWorld([{ ...quad('b', [1, 1, 1, 1]), positions: new Float32Array([100, 0, 100, 110, 0, 100, 110, 0, 110, 100, 0, 110]) } as LoadedMesh]));
    const index = ObjectFaceIndex.build(geometry(a, b));
    expect(index.entries.map((e) => e.faces.length)).toEqual([2, 2]);
    expect(index.near([5, 0, 5], 2).map((e) => e.object.id)).toEqual(['a']);
    expect(index.near([105, 1, 105], 2).map((e) => e.object.id)).toEqual(['b']);
    expect(index.near([50, 0, 50], 2)).toEqual([]);
  });

  it('the vertex views split an object’s blending faces from its solid ones, a corner a drawn vertex', () => {
    const m = importWorld([quad('a', [1, 1, 1, 1])]);
    const faces = m.faces.flatMap((f, i) => (f ? [i] : []));
    let parts = vertexViewParts(m, faces, displacementGrid);
    expect(parts.blend).toBeNull();
    expect(parts.solid!.corners).toHaveLength(faces.length * 3);
    // A corner the first triangle alone uses (the import shares a draw's vertices between its triangles): that face
    // blends, the other stays solid.
    const only = m.faces[faces[0]!]!.corners.find((c) => !m.faces[faces[1]!]!.corners.includes(c))!;
    fillCorners(m, [only], { channel: 'alpha', rgb: [0, 0, 0], alpha: 0 });
    parts = vertexViewParts(m, faces, displacementGrid);
    expect(parts.blend!.corners).toHaveLength(3);
    expect(parts.solid!.corners).toHaveLength(3);
  });
});
