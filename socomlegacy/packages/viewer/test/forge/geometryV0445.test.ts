import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CROSSROADS_XMAS } from '@s2u/archive/mapNames';
import type { EditMesh } from '../../src/forge/geometry/editMesh';
import { decodeGeometry, encodeGeometry, GEOMETRY_INFLATED_MAX, GEOMETRY_LIMITS, geometryRefusal, gunzip } from '../../src/forge/geometry/geometryFile';
import { meshOfPolys } from '../../src/forge/geometry/hullGeometry';
import { box } from '../../src/forge/geometry/primitives';
import type { GeoObject } from '../../src/forge/geometry/world';
import { geometryRefOf } from '../../src/forge/geometryStore';
import { emptyLayout } from '../../src/forge/layout';
import { layoutFileText, readLayoutFile } from '../../src/forge/layoutFile';
import { recordOfLayout } from '../../src/forge/record';
import { GEOMETRY_V0445_PLAIN_BYTES, GEOMETRY_V0445_PLAIN_SHA256, GEOMETRY_V0445_STORED_BYTES, GEOMETRY_V0445_STORED_SHA256, geometryV0445Stored } from './helpers/geometryV0445';

/**
 * LATER 3152 (product track; the main controller, 2026-12-22): players' saved maps depend on the reader. A geometry
 * the LIVE release wrote -- v0.4.45's own writer, kept as a fixture (`./helpers/geometryV0445`) -- still opens under
 * the reader as it now stands, every bound and rule of reader 3's rounds applied, and reads back BIT FOR BIT: written
 * again by this tree's writer it is the same bytes, so nothing of a saved map is changed or left out by the read.
 * The fan map's own asset (written by the Forge of the release candidate and the map seat's tools on that same writer;
 * private, skipped without it) is held to the same.
 */
const sha256 = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const stored = geometryV0445Stored();
const DATA = fileURLToPath(new URL('../../src/variants/data/', import.meta.url));
const PAIR = join(DATA, CROSSROADS_XMAS.geometry);

describe('LATER 3152: a geometry the live release saved still opens, bit for bit', () => {
  it('the fixture is the one v0.4.45 wrote (its bytes pinned)', async () => {
    expect(stored.length).toBe(GEOMETRY_V0445_STORED_BYTES);
    expect(sha256(stored)).toBe(GEOMETRY_V0445_STORED_SHA256);
    const plain = await gunzip(stored);
    expect(plain.length).toBe(GEOMETRY_V0445_PLAIN_BYTES);
    expect(sha256(plain)).toBe(GEOMETRY_V0445_PLAIN_SHA256);
  });

  it('it reads under the reader\'s bounds and rules, with everything it held', async () => {
    const read = decodeGeometry(await gunzip(stored));
    expect(read.droppedDisplacements).toBeUndefined();
    expect(read.geo.objects.map((o) => [o.id, o.kind, o.hidden ?? false, o.solid ?? null])).toEqual([
      ['geoa', 'box', false, [3, 19, 0, 0, 8]], ['geob', 'cylinder', true, null], ['geoc', 'sphere', false, false]]);
    expect(read.hull!.objects.map((o) => [o.id, o.hullOf, o.manual, o.mesh.faces.map((f) => f!.surface)])).toEqual([['hull:geoa', 'geoa', true, [[3, 19, 0, 0, 0], [2, 3, 0, 0, 0]]]]);
    expect(read.lent).toEqual(['texture.MP2:crate.tif']);
    const [a, b, c] = read.geo.objects.map((o) => o.mesh);
    expect(a!.faces[0]!.disp!.power).toBe(3);
    expect(a!.faces[0]!.disp!.heights).toHaveLength(81);
    expect(a!.faces[0]!.disp!.heights.some((h) => h !== 0)).toBe(true);
    expect(Math.max(...b!.faces.map((f) => f!.corners.length))).toBe(16);          // the cylinder's caps
    expect(new Set(c!.faces.map((f) => f!.corners.length))).toEqual(new Set([3, 4]));   // the sphere's poles and its bands
    expect(geometryRefusal({ geo: read.geo as never, hull: read.hull as never, lent: read.lent })).toBeNull();
  });

  it('written again by this tree\'s writer it is the same bytes: the read changed and left out nothing', async () => {
    const plain = await gunzip(stored);
    const read = decodeGeometry(plain);
    const again = encodeGeometry({ geo: read.geo as never, hull: read.hull as never, lent: read.lent });
    expect(again.length).toBe(plain.length);
    expect(sha256(again)).toBe(GEOMETRY_V0445_PLAIN_SHA256);
  });

  it('carried in a layout file it is admitted by the file\'s reader, the asset byte for byte', async () => {
    const id = await geometryRefOf(stored);
    expect(id).toBe(`geometry:${GEOMETRY_V0445_STORED_SHA256}`);
    const record = recordOfLayout({ ...emptyLayout({ kind: 'map', archive: 'MP2' }), name: 'A v0.4.45 save', geometry: id }, 'A v0.4.45 save');
    const back = await readLayoutFile(layoutFileText(record, { id, bytes: stored }), 'a-save');
    expect(back.geometry!.id).toBe(id);
    expect(sha256(back.geometry!.bytes)).toBe(GEOMETRY_V0445_STORED_SHA256);
  });

  it.skipIf(!existsSync(PAIR))('the fan map\'s own asset reads and writes back to the same bytes (needs the private pair; skipped without it)', async () => {
    const plain = await gunzip(new Uint8Array(readFileSync(PAIR)));
    const read = decodeGeometry(plain);
    expect(read.droppedDisplacements).toBeUndefined();
    const again = encodeGeometry({ geo: read.geo as never, hull: read.hull as never, lent: read.lent });
    expect(again.length).toBe(plain.length);
    expect(sha256(again)).toBe(sha256(plain));
  }, 120_000);
});

/**
 * Reader 3 on 5a13997c35 (N1, N2; the main controller's decision): what v0.4.45 could save must open. It had no bound on
 * a name's length and none on a count: a copy is named its source's name and " copy" (`world.ts` `objectCopy`), so the
 * fifty-first copy in a row has a name past 256 characters; and a busy map may hold more meshes or objects than any round
 * number. The reader's bounds are against hostile files and stand on what costs -- the bytes, the corners the faces
 * name, the displaced grid points, one face's corners -- so:
 *  - a display name never refuses a map: an overlong one is shortened at the read (and at the write);
 *  - no count of meshes, objects or draw styles refuses one (the header text's cap bounds them), and the counts of
 *    faces, points and corners are as many as the bytes bound itself lets an honest writer fit.
 * The cases are built in code with this tree's writer, which writes v0.4.45's bytes (the fixture above written again).
 */
describe('LATER 3152 N1, N2: what the live release could save opens, whatever its names and counts', () => {
  const opts = { textureName: null, size: () => [32, 32] as [number, number], scaleTexel: 1 / 32 };
  const boxAt = (i: number): EditMesh => box([i * 3, 0, 0], [1, 1, 1], opts);
  const object = (i: number, mesh: EditMesh, more: Partial<GeoObject> = {}): GeoObject => ({ id: `geo${i.toString(36)}`, name: `Box ${i}`, kind: 'box', mesh, ...more });
  const file = (objects: GeoObject[], hull: GeoObject[] | null = null): Uint8Array =>
    encodeGeometry({ geo: { objects, collision: null, ownerNodes: null }, hull: hull ? { objects: hull, collision: null, ownerNodes: null } : null, lent: [] });

  it('N1: the fifty-first copy of a copy has a name past 256 characters, and the map still opens with the name shortened', () => {
    const name = `Box${' copy'.repeat(80)}`;                         // 403 characters, as eighty copies in a row name it
    expect(name.length).toBeGreaterThan(400);
    const read = decodeGeometry(file([object(0, boxAt(0)), object(1, boxAt(1), { name })]));
    expect(read.geo.objects).toHaveLength(2);
    expect(read.geo.objects[1]!.name.length).toBe(GEOMETRY_LIMITS.nameChars);
    expect(name.startsWith(read.geo.objects[1]!.name)).toBe(true);    // its beginning, nothing else of it changed
    expect(read.geo.objects[1]!.mesh.faces).toHaveLength(6);
    // And the Forge writes it shortened, so its own file is never one a reader could mind.
    const text = new TextDecoder().decode(file([object(1, boxAt(1), { name })]));
    expect(text.includes(' copy'.repeat(60))).toBe(false);
    expect(geometryRefusal({ geo: { objects: [object(1, boxAt(1), { name })] } as never, hull: null, lent: [] })).toBeNull();
    // A collision object's name too (it is its solid object's, copied).
    const hull = meshOfPolys([{ points: [[0, 0, 0], [1, 0, 0], [1, 0, 1]], surface: [3, 19, 0, 0, 0] }]);
    expect(decodeGeometry(file([object(0, boxAt(0))], [{ id: 'hull:geo0', name, kind: 'mesh', hullOf: 'geo0', mesh: hull }])).hull!.objects[0]!.name.length).toBe(GEOMETRY_LIMITS.nameChars);
  });

  it('N2: more than 1,024 meshes and several collision objects open', () => {
    const objects = Array.from({ length: 1100 }, (_, i) => object(i, boxAt(i)));
    const hulls = Array.from({ length: 5 }, (_, i): GeoObject => ({ id: `hull:geo${i.toString(36)}`, name: `Box ${i}`, kind: 'mesh', hullOf: `geo${i.toString(36)}`, manual: true,
      mesh: meshOfPolys([{ points: [[i * 3, 1, 0], [i * 3 + 1, 1, 0], [i * 3 + 1, 1, 1], [i * 3, 1, 1]], surface: [3, 19, 0, 0, 0] }]) }));
    const bytes = file(objects, hulls);
    expect(bytes.length).toBeLessThan(GEOMETRY_INFLATED_MAX / 8);
    const read = decodeGeometry(bytes);
    expect(read.geo.objects).toHaveLength(1100);
    expect(new Set(read.geo.objects.map((o) => o.mesh)).size).toBe(1100);
    expect(read.hull!.objects).toHaveLength(5);
    expect(geometryRefusal({ geo: read.geo as never, hull: read.hull as never, lent: [] })).toBeNull();
  }, 60_000);

  it('N2: more than 2,048 objects open, and a mesh with deleted faces, a moved node and filed cells', () => {
    const shared = boxAt(0);
    const many = decodeGeometry(file(Array.from({ length: 2500 }, (_, i) => object(i, shared, { kind: 'mesh' }))));
    expect(many.geo.objects).toHaveLength(2500);
    const worn = boxAt(1);
    worn.faces[2] = null; worn.faces[4] = null;
    (worn.styles[0]!.style as unknown as { cells: number[] }).cells = [3, 4, 19];
    const read = decodeGeometry(file([object(0, worn, { kind: 'world', group: 0, moved: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1], reshaped: true, hidden: true })]));
    expect(read.geo.objects[0]!.mesh.faces.filter((f) => f === null)).toHaveLength(2);
    expect(read.geo.objects[0]!.moved).toHaveLength(16);
  });

  it('N2: the counts that remain are as many as the bytes bound lets an honest writer fit, never fewer', () => {
    // An honest writer spends eight bytes on a face's count at least, twelve on a point, forty-eight on a corner.
    expect(GEOMETRY_LIMITS.faces).toBeGreaterThanOrEqual(GEOMETRY_INFLATED_MAX / 8);
    expect(GEOMETRY_LIMITS.verts).toBeGreaterThanOrEqual(Math.floor(GEOMETRY_INFLATED_MAX / 12));
    expect(GEOMETRY_LIMITS.corners).toBeGreaterThanOrEqual(Math.floor(GEOMETRY_INFLATED_MAX / 48));
    expect(Object.keys(GEOMETRY_LIMITS)).not.toContain('meshes');
    expect(Object.keys(GEOMETRY_LIMITS)).not.toContain('objects');
    expect(Object.keys(GEOMETRY_LIMITS)).not.toContain('styles');
  });
});
