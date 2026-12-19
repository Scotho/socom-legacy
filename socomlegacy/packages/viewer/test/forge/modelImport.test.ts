import { describe, expect, it } from 'vitest';
import { editGlb, glbGeometry, glbImages, glbPoints, glbSummary } from '../../src/forge/geometry/glbGeometry';
import { projectContentRef } from '@s2u/creator-contracts';
import { importedPropDefinition } from '../../src/forge/projectAssets';
import { readAssetDefinition } from '../../src/packs/content/assets';
import { facePoints, polygonNormal, type EditMesh } from '../../src/forge/geometry/editMesh';

const faceUp = (mesh: EditMesh): number => polygonNormal(facePoints(mesh, 0))[1]!;
import { bakeModelImport, boundsUnder, defaultModelImport, modelConvexHull, modelImportGeometry, modelImportMatrix, modelImportWarnings, unbakeModelImport, type ModelImportSettings } from '../../src/forge/modelImport';
import { quadGlb } from './glbFixture';

/**
 * The 3D Model import window's settings (the Forge's owner (crispy, OT.R112), 2026-12-17: "When we import a mesh
 * (prop/geometry), it should open an import window that has bunch of properties"; a browser adaptation, no original --
 * the game has no importer): the model's size, axes and pivot baked into its file, its solidity kept with it. A GLB made
 * here; no disc read.
 */

const BOX = { min: [-1, 2, -3], max: [3, 4, 1] };
const apply = (m: number[], p: number[]): number[] => [0, 1, 2].map((r) => m[r]! * p[0]! + m[4 + r]! * p[1]! + m[8 + r]! * p[2]! + m[12 + r]!);
const settings = (over: Partial<ModelImportSettings> = {}): ModelImportSettings => ({ ...defaultModelImport('crate.glb'), ...over });

describe('the import window\'s first answers (defaultModelImport)', () => {
  it('names the model after its file, a prop, as the file is', () => {
    expect(defaultModelImport('My Crate (v2).glb')).toEqual({
      as: 'prop', name: 'My_Crate_v2', scale: 1, units: 'metre', up: '+Y', rotate: 0, pivot: 'keep', solid: true, textures: true,
      flip: false, doubleSided: 'file', weld: 1e-4, surface: null, hull: 'box', vertexColors: true, textureName: null,
    });
  });
});

describe('the model\'s size, axes and pivot (modelImportMatrix)', () => {
  it('scales by the file\'s units and the scale given', () => {
    expect(apply(modelImportMatrix(settings({ units: 'centimetre' }), BOX), [100, 0, 0])).toEqual([1, 0, 0]);
    expect(apply(modelImportMatrix(settings({ units: 'inch', scale: 2 }), BOX), [1, 0, 0])[0]).toBeCloseTo(0.0508);
    expect(apply(modelImportMatrix(settings({ units: 'gameUnit' }), BOX), [10, 0, 0])[0]).toBeCloseTo(1);
  });
  it('stands a +Z up model on glTF\'s +Y, handedness kept', () => {
    const m = modelImportMatrix(settings({ up: '+Z' }), BOX);
    expect(apply(m, [0, 0, 1]).map((v) => v + 0)).toEqual([0, 1, 0]);
    expect(apply(m, [0, 1, 0]).map((v) => v + 0)).toEqual([0, 0, -1]);
  });
  it('stands a +X up model on glTF\'s +Y, handedness kept', () => {
    const m = modelImportMatrix(settings({ up: '+X' }), BOX);
    expect(apply(m, [1, 0, 0]).map((v) => v + 0)).toEqual([0, 1, 0]);
    expect(apply(m, [0, 1, 0]).map((v) => v + 0)).toEqual([-1, 0, 0]);
    expect(apply(m, [0, 0, 1]).map((v) => v + 0)).toEqual([0, 0, 1]);
  });
  it('turns the model about +Y by quarters, after its up axis and before its pivot', () => {
    const m = modelImportMatrix(settings({ rotate: 90 }), BOX);
    expect(apply(m, [1, 0, 0]).map((v) => Math.round(v) + 0)).toEqual([0, 0, -1]);
    expect(apply(modelImportMatrix(settings({ rotate: 180 }), BOX), [1, 0, 2]).map((v) => Math.round(v) + 0)).toEqual([-1, 0, -2]);
    expect(boundsUnder(BOX, modelImportMatrix(settings({ rotate: 270, pivot: 'bottomCentre' }), BOX))).toEqual({ min: [-2, 0, -2], max: [2, 2, 2] });
  });
  it('moves the pivot to the foot\'s centre or the middle, or keeps it', () => {
    expect(boundsUnder(BOX, modelImportMatrix(settings({ pivot: 'keep' }), BOX))).toEqual(BOX);
    expect(boundsUnder(BOX, modelImportMatrix(settings({ pivot: 'bottomCentre' }), BOX))).toEqual({ min: [-2, 0, -2], max: [2, 2, 2] });
    expect(boundsUnder(BOX, modelImportMatrix(settings({ pivot: 'centre', scale: 2 }), BOX))).toEqual({ min: [-4, -2, -4], max: [4, 2, 4] });
  });
});

describe('what the window reads off the model (glbSummary)', () => {
  it('counts its triangles, points, materials and images, and its bounds with node transforms applied', () => {
    const s = glbSummary(quadGlb({ translation: [0, 1, 0] }));
    expect(s).toMatchObject({ triangles: 2, vertices: 4, materials: 1, images: 1, animations: 0, skins: 0 });
    expect(s.bounds).toEqual({ min: [0, 1, 0], max: [2, 1, 2] });
  });
  it('warns of what the import leaves out or refuses', () => {
    const s = glbSummary(quadGlb({}, undefined, undefined, { animations: [{ channels: [], samplers: [] }] }));
    expect(modelImportWarnings(s, settings(), 1)).toEqual(['2 triangles: over the 1 a model may have', 'Its animation is not imported: the model stands still']);
    expect(modelImportWarnings(glbSummary(quadGlb()), settings({ textures: false }), 100)).toEqual(['Its 1 image is not imported: the model is drawn untextured']);
  });
});

describe('the settings baked into the model (bakeModelImport)', () => {
  it('leaves the file as it is when nothing is changed', () => {
    const glb = quadGlb();
    expect(bakeModelImport(glb, settings(), glbSummary(glb).bounds)).toBe(glb);
  });
  it('carries the model by the import\'s transform, as the geometry reader and the prop\'s loader read it', () => {
    const glb = quadGlb();
    const out = bakeModelImport(glb, settings({ scale: 2, pivot: 'centre' }), glbSummary(glb).bounds);
    expect(glbSummary(out).bounds).toEqual({ min: [-2, 0, -2], max: [2, 0, 2] });
    expect(Math.max(...glbGeometry(out, { unitsPerMetre: 1 }).mesh.verts)).toBeCloseTo(2);
    expect(glbImages(out)).toHaveLength(1);
  });
  it('keeps a geometry model\'s solidity, weld and surface, and drops its images when told', () => {
    const glb = quadGlb();
    expect(modelImportGeometry(glb)).toEqual({ solid: true, weld: 1e-4, surface: null, textureName: null });
    const out = bakeModelImport(glb, settings({ as: 'geometry', solid: false, textures: false, weld: 0.5, surface: 7, textureName: 'brick' }), glbSummary(glb).bounds);
    expect(modelImportGeometry(out)).toEqual({ solid: false, weld: 0.5, surface: 7, textureName: 'brick' });
    expect(glbImages(out)).toHaveLength(0);
    expect(glbGeometry(out, { unitsPerMetre: 1, textureOf: () => 'x.png' }).mesh.styles.map((s) => s.style.textureName)).toEqual([null]);
  });
});

describe('faces turned and sides drawn (flip, doubleSided)', () => {
  const up = (glb: Uint8Array): number => faceUp(glbGeometry(glb, { unitsPerMetre: 1 }).mesh);
  it('turns every face over, its normals with it', () => {
    const glb = quadGlb();
    const out = bakeModelImport(glb, settings({ flip: true }), glbSummary(glb).bounds);
    expect(Math.sign(up(out))).toBe(-Math.sign(up(glb)));
  });
  it('draws both sides, or one, or as the file says', () => {
    const glb = quadGlb();                                       // the fixture's material is double sided
    const cull = (d: ModelImportSettings['doubleSided']): boolean | undefined => glbGeometry(bakeModelImport(glb, settings({ doubleSided: d }), glbSummary(glb).bounds), { unitsPerMetre: 1 }).mesh.styles[0]!.style.cull;
    expect(cull('file')).toBe(false);
    expect(cull('off')).not.toBe(false);
    expect(cull('on')).toBe(false);
  });
});

describe('a model taken back to its file for Re-import (unbakeModelImport)', () => {
  it('undoes every setting it can and gives the settings back', () => {
    const glb = quadGlb();
    const s = settings({ scale: 3, units: 'centimetre', up: '+Z', rotate: 90, pivot: 'centre', flip: true, doubleSided: 'off', weld: 0.25, surface: 4, as: 'geometry', solid: false });
    const back = unbakeModelImport(bakeModelImport(glb, s, glbSummary(glb).bounds));
    const { as: _as, name: _name, ...rest } = s;
    expect(back.settings).toEqual(rest);
    expect(back.texturesDropped).toBe(false);
    expect(glbSummary(back.bytes).bounds).toEqual(glbSummary(glb).bounds);
    expect(glbGeometry(back.bytes, { unitsPerMetre: 1 }).mesh.styles[0]!.style.cull).toBe(false);
    expect(Math.sign(faceUp(glbGeometry(back.bytes, { unitsPerMetre: 1 }).mesh))).toBe(Math.sign(faceUp(glbGeometry(glb, { unitsPerMetre: 1 }).mesh)));
  });
  it('says when the model\'s images were dropped, and takes a file never set as the defaults', () => {
    const glb = quadGlb();
    expect(unbakeModelImport(bakeModelImport(glb, settings({ textures: false }), glbSummary(glb).bounds)).texturesDropped).toBe(true);
    const plain = unbakeModelImport(glb);
    expect(plain.bytes).toBe(glb);
    expect(plain.settings).toMatchObject({ scale: 1, rotate: 0, flip: false, doubleSided: 'file', textures: true });
  });
});

/** The fixture's quad with its positions read again as its vertex colours (`COLOR_0`), each 0..2. */
const coloured = (): Uint8Array => editGlb(quadGlb(), (json) => { json.meshes![0]!.primitives[0]!.attributes['COLOR_0'] = 0; });

describe('the model\'s vertex colours (vertexColors)', () => {
  it('keeps them, or takes them away, and Re-import gives them back', () => {
    const glb = coloured();
    const colours = (b: Uint8Array): number[] => glbGeometry(b, { unitsPerMetre: 1 }).mesh.cColor;
    expect(Math.max(...colours(glb))).toBeCloseTo(2);
    const off = bakeModelImport(glb, settings({ vertexColors: false }), glbSummary(glb).bounds);
    expect(new Set(colours(off))).toEqual(new Set([1]));
    const back = unbakeModelImport(off);
    expect(back.settings.vertexColors).toBe(false);
    expect(Math.max(...colours(back.bytes))).toBeCloseTo(2);
  });
});

describe('a prop solid by its own convex shape (modelConvexHull)', () => {
  const CUBE = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1], [0.5, 0.5, 0.5], [0.5, 1.4, 0.5]];
  it('wraps its points in one hull the asset contract takes, the inside points left out', () => {
    const hull = modelConvexHull(CUBE)!;
    expect(hull.vertices).toHaveLength(9);                       // the cube's corners and the roof's peak
    expect(hull.vertices.some((v) => v.join() === '0.5,0.5,0.5')).toBe(false);
    const def = readAssetDefinition({ ...JSON.parse(importedPropDefinition('hut', { min: [0, 0, 0], max: [1, 1.4, 1] }, true, hull)), source: { member: 'props/hut.glb', sha256: '0'.repeat(64) } }, projectContentRef('hut'));
    expect(Array.isArray(def)).toBe(false);
    expect((def as unknown as { collision: { hulls: unknown[] } }).collision.hulls).toEqual([hull]);
  });
  it('has none for a flat model', () => {
    expect(modelConvexHull([[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]])).toBeNull();
  });
  it('reads the model\'s points with its transforms', () => {
    expect(glbPoints(quadGlb({ translation: [0, 1, 0] }))).toEqual([[0, 1, 0], [2, 1, 0], [2, 1, 2], [0, 1, 2]]);
  });
});
