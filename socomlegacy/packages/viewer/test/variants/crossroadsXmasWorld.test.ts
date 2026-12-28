import { describe, expect, it } from 'vitest';
import { decodeGeometry, encodeGeometry } from '../../src/forge/geometry/geometryFile';
import { hullGeometryOf } from '../../src/forge/geometry/hullGeometry';
import { translation } from '../../src/forge/geometry/ops';
import { geometryOfMap, transformObject } from '../../src/forge/geometry/world';
import type { DecodedLibraryTexture } from '../../src/forge/forgeWorker';
import type { LoadedMap, LoadedMesh } from '../../src/loadMap';
import { packGround } from '../../src/mover';
import type { CrossroadsXmasData } from '../../src/variants/crossroadsXmasData';
import { compileCrossroadsXmasWorld, requireChristmasHull, withCrossroadsXmasTextures } from '../../src/variants/crossroadsXmasWorld';

// Synthetic Forge save. A node moves one grid cell, with an optional separate edit to its collision.
function example(manual = false) {
  const grid = { originX: 0, originZ: 0, cellsX: 2, cellsZ: 1, cellDim: 8, posts: 1, atomCount: 1 };
  const positions = Float32Array.of(0, 0, 0, 0, 0, 1, 1, 0, 0);
  const draw: LoadedMesh = {
    positions, uvs: new Float32Array(6), colors: new Float32Array(12).fill(1), indices: Uint32Array.of(0, 1, 2),
    triNodes: Uint16Array.of(0), cells: [0], textureName: null, lit: true, order: 1, orderEnd: 1, cull: true,
    alternate: false, scroll: null, fog: true, normals: null, faceNormals: null,
  };
  const owner = { modelName: 'worldmodel', path: 'worldmodel/roof', first: 0, count: 1 };
  const ground = packGround(grid, [{ ...owner, region: 0, ditype: 3, material: 7, ptcount: 3, cameratype: 0, points: positions }], [owner], 9);
  const base = {
    archive: 'MP72', grid, ground, world: [draw], worldNodes: [{ name: 'roof', key: 'world:roof#0' }],
    ownerNodes: [0], diagnostics: [], textures: {}, textureFlags: {}, props: [],
  } as unknown as LoadedMap;
  const geo = geometryOfMap(base);
  transformObject(geo.objects[0]!, translation([8, 0, 0]));
  const hull = manual ? hullGeometryOf(geo, null) : null;
  if (hull) {
    const roof = hull.objects[0]!;
    roof.manual = true;
    transformObject(roof, translation([0, 2, 0]));
  }
  const data: CrossroadsXmasData = {
    layout: { forge: 1, base: { kind: 'map', archive: 'MP72' }, spawns: [], pieces: [] },
    geometry: decodeGeometry(encodeGeometry({ geo, hull, lent: [] })),
  };
  return { base, data };
}

describe('Christmas fan map offline geometry restore (OT.R251)', () => {
  it('moves the draw and its original hull together, keeping the original base intact', () => {
    const { base, data } = example();
    const result = compileCrossroadsXmasWorld(base, data);
    expect(result.world[0]!.cells).toEqual([0, 1]);
    expect(result.world[0]!.positions[0]).toBe(8);
    expect(result.ground!.points).toEqual(result.world[0]!.positions);
    expect(result.ground!.defaultMaterial).toBe(9);
    expect(base.world[0]!.positions[0]).toBe(0);
    expect(base.ground!.points[0]).toBe(0);
  });

  it('reports edited world groups that cannot move their owners on an untagged hull', () => {
    const { base, data } = example();
    const withoutOwners = { ...base, ownerNodes: undefined };
    const preview = compileCrossroadsXmasWorld(withoutOwners, data);
    expect(preview.diagnostics).toContainEqual(expect.stringMatching(/collision owner.*roof/i));
  });

  it('restores manual collision on top of the moved hull', () => {
    const { base, data } = example(true);
    const result = compileCrossroadsXmasWorld(base, data);
    expect(result.world[0]!.positions[1]).toBe(0);
    expect(Array.from(result.ground!.points)).toEqual([8, 2, 0, 8, 2, 1, 9, 2, 0]);
    expect(result.ground!.fields[2]).toBe(7);
  });

  it('rejects a wrong archive, untagged load or missing collision instead of using stock geometry', () => {
    const { base, data } = example();
    for (const change of [{ archive: 'MP8' }, { worldNodes: undefined }, { ownerNodes: [] },
      { ground: undefined }, { world: [{ ...base.world[0]!, triNodes: undefined }] }]) {
      expect(() => compileCrossroadsXmasWorld({ ...base, ...change }, data)).toThrow(/MP72/);
    }
    data.geometry.geo.collision = false;
    expect(() => compileCrossroadsXmasWorld(base, data)).toThrow(/collision/);
  });

  it('requires all borrowed textures and keeps their flags and mips off the stock map', async () => {
    const { base, data } = example();
    data.geometry.lent = ['texture.MP83:Snow.TIF'];
    const t = { rgba: {}, flags: {}, mips: [{}] } as DecodedLibraryTexture;
    expect(() => compileCrossroadsXmasWorld(base, data)).toThrow(/Snow.TIF/);
    await expect(withCrossroadsXmasTextures(base, data, { texture: async () => null })).rejects.toThrow(/Snow.TIF/);
    const ready = await withCrossroadsXmasTextures(base, data, { texture: async (s, name) => s === 'MP83' && name === 'snow.tif' ? t : null });
    const result = compileCrossroadsXmasWorld(ready, data);
    expect(result.textures['snow.tif']).toBe(t.rgba);
    expect(result.textureFlags['snow.tif']).toBe(t.flags);
    expect(result.textureMips?.['snow.tif']).toBe(t.mips);
    expect(base.textures).toEqual({});
    expect(base.textureFlags).toEqual({});
    expect(base.textureMips).toBeUndefined();
  });

  it('lends in archive order while preserving the first source of each texture name', async () => {
    const { base, data } = example();
    data.geometry.lent = ['texture.MP83:Snow.tif', 'texture.MP1:b', 'texture.MP83:c', 'texture.MP1:SNOW.TIF'];
    const reads: string[] = [];
    const loaded = await withCrossroadsXmasTextures(base, data, { texture: async (s, n) => {
      reads.push(s + ':' + n);
      return { rgba: { source: s }, flags: {} } as unknown as DecodedLibraryTexture;
    } });
    expect(reads).toEqual(['MP83:snow.tif', 'MP83:c', 'MP1:b']);
    expect(loaded.textures['snow.tif']).toEqual({ source: 'MP83' });
  });

  it('checks untagged reshapes against a complete manual Forge root, with no inferred node IDs', () => {
    const { base, data: { geometry } } = example(true);
    const untagged = { ...base, ownerNodes: undefined };
    const group = geometry.geo.objects[0]!, root = geometry.hull!.objects[0]!;
    const check = () => requireChristmasHull(untagged, geometry);
    root.hullNode = -1;
    expect(check).toThrow(/collision/); // whole-node move
    delete group.moved;
    group.reshaped = true;
    expect(check).not.toThrow();
    group.hidden = true;
    expect(check).toThrow(/collision/);
    delete group.hidden;
    root.hullNode = 0;
    expect(check).toThrow(/collision/);
    root.hullNode = -1;
    geometry.hull!.clearedNodes = [-1];
    expect(check).toThrow(/collision/);
    delete geometry.hull!.clearedNodes;
    delete root.manual;
    expect(check).toThrow(/collision/);
    root.manual = true;
    const face = root.mesh.faces[0]!;
    root.mesh.faces = [null];
    expect(check).toThrow(/collision/);
    root.mesh.faces = [];
    expect(check).toThrow(/collision/);
    root.mesh.faces = [{ ...face, owner: 9 }];
    expect(check).toThrow(/collision/);
    root.mesh.faces = [face, { ...face, owner: 9 }];
    expect(check).toThrow(/collision/);
    root.mesh.faces = [face, { ...face, owner: undefined }];
    expect(check).not.toThrow();
  });

  it('validates a manual root even with no grouped draw edits', () => {
    const { base, data: { geometry } } = example(true);
    delete geometry.geo.objects[0]!.moved;
    const untagged = { ...base, ownerNodes: undefined };
    const root = geometry.hull!.objects[0]!;
    root.hullNode = -1;
    const check = () => requireChristmasHull(untagged, geometry);
    expect(check).not.toThrow();
    const first = base.ground!.owners[0]!;
    base.ground!.owners.push({ ...first, first: 1, path: 'worldmodel/wall' });
    expect(check).toThrow(/collision/); // one saved face for two original slots
    delete root.manual;
    expect(check).not.toThrow();
    geometry.hull!.clearedNodes = [-1];
    expect(check).toThrow(/collision/);
  });
});
