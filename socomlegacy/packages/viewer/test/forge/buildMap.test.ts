import { describe, expect, it } from 'vitest';
import { FORGE_BUNDLE_FILE, parseLayout, readContentMapDefinition, validateForgeBundle, type ContentMapDefinition } from '@s2u/creator-contracts';
import { BUILD_CODES, BUILD_PACK_ROOT, buildDiscMap, buildForgeMap, discPatchMember, exportZipName, hullRegions, type ForgeBuildInput } from '../../src/forge/build/compile';
import { worldGlb, worldOfGlb } from '../../src/forge/build/glb';
import { floorAiMaps, withGroundHeights } from '../../src/forge/floorAi';
import { floorGround } from '../../src/forge/ground';
import { floorMesh } from '../../src/forge/matchMap';
import type { ForgeLayout } from '../../src/forge/rulesAuthoring';
import { compileContentWorld } from '../../src/packs/content/map';
import { groundPolygons } from '../../src/mover';
import { bytesSource, openZip } from '../../src/zipReader';

/**
 * Phase 2 of "Forge: custom map projects and builds" (a browser adaptation, no original): the build compiles a blank-base
 * layout and its geometry into a forge-map bundle -- a v2 content pack (the authored map, its GLB) and the layout moved
 * onto it -- that the page's own bundle check takes, and that plays through the content-map provider on the hull the
 * editor built. Unit tests over the Forge's own floor; no disc read.
 */

const FLOOR = 8000;
const MPU = 0.1;
const layoutOf = (over: Record<string, unknown> = {}): ForgeLayout => parseLayout(JSON.stringify({
  forge: 1, base: { kind: 'blank', library: 'MP2' }, name: 'Test Yard', pieces: [],
  spawns: [{ team: 'A', p: [-100, 0, 0], yaw: 0 }, { team: 'B', p: [100, 0, 0], yaw: 3.14 }], ...over,
})) as ForgeLayout;
const inputOf = (layout = layoutOf()): ForgeBuildInput => {
  const ground = floorGround(FLOOR);
  return { layout, world: [floorMesh(FLOOR)], ground, ai: withGroundHeights(floorAiMaps(FLOOR), ground), metresPerUnit: MPU };
};
const errors = (list: readonly { severity: string; code: string }[]): string[] => list.filter((d) => d.severity === 'error').map((d) => d.code);

describe('the Forge build (phase 2)', () => {
  it('builds the blank floor into a bundle the page\'s own check takes', async () => {
    const r = await buildForgeMap(inputOf());
    expect(errors(r.diagnostics)).toEqual([]);
    if (!r.ok) throw new Error('refused');
    expect(r.files.map((f) => f.path)).toEqual([FORGE_BUNDLE_FILE, `${BUILD_PACK_ROOT}s2u-pack.json`, `${BUILD_PACK_ROOT}maps/test-yard.json`, `${BUILD_PACK_ROOT}visual/test-yard.glb`]);
    expect(r.pack.id).toMatch(/^forge\.test-yard-[0-9a-f]{12}$/);
    const zip = await openZip(bytesSource(r.zip));
    const entries = await Promise.all(zip.members.map(async (m) => ({ path: m.name, bytes: await zip.read(m) })));
    const checked = await validateForgeBundle(entries);
    expect(errors(checked.diagnostics)).toEqual([]);
    expect(checked.ok && checked.bundle.missing).toEqual([]);
    // The layout stands on its built map, its library kept.
    expect(r.record.base).toBe('content:MP2');
    expect(r.record.contentBase).toMatchObject({ ref: r.pack, mapId: 'test-yard' });
  });

  it('is deterministic: the same inputs give the same bytes', async () => {
    const a = await buildForgeMap(inputOf()), b = await buildForgeMap(inputOf());
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) expect(Buffer.from(a.zip).equals(Buffer.from(b.zip))).toBe(true);
  });

  it('keeps every hull polygon: the built map\'s ground holds the editor\'s polygons, walkable ones facing up', async () => {
    const input = inputOf();
    const r = await buildForgeMap(input);
    if (!r.ok) throw new Error('refused');
    const world = compileContentWorld(r.map as ContentMapDefinition, null);
    const before = groundPolygons(input.ground), after = groundPolygons(world.ground);
    expect(after.length).toBe(before.length);
    const area = (ps: typeof before): number => ps.reduce((n, p) => n + p.points.length, 0);
    expect(area(after)).toBe(area(before));
    // The same points a polygon, the winding aside (a ground polygon wound down is wound up: the engine reads |n_y|).
    const pointsOf = (pts: Float32Array): string[] => Array.from({ length: pts.length / 3 }, (_, k) => [0, 1, 2].map((a) => pts[k * 3 + a]!.toFixed(2)).join(',')).sort();
    for (const [i, p] of after.entries()) expect(pointsOf(p.points)).toEqual(pointsOf(before[i]!.points));
    expect(world.slots.length).toBe(2);
  });

  it('splits an owner\'s up-facing ground from its walls (the reader takes a walkable polygon only facing up)', () => {
    const { regions } = hullRegions(floorGround(FLOOR), MPU);
    expect(regions.every((r) => r.role === 'walkable' || r.role === 'solid')).toBe(true);
    expect(regions.some((r) => r.role === 'walkable')).toBe(true);
  });

  it('crops the floor\'s AI grid to what the map uses, and says so', async () => {
    const r = await buildForgeMap(inputOf());
    if (!r.ok) throw new Error('refused');
    const nav = r.map.navigation!;
    expect(nav.cellsX * nav.cellsZ).toBeLessThan(800 * 800);
    expect(nav.cellSize).toBeCloseTo(1, 9);
    expect(r.diagnostics.map((d) => d.code)).toContain(BUILD_CODES.navCropped);
  });

  it('refuses a game map\'s base and a side with no spawn, by name', async () => {
    const onMap = await buildForgeMap(inputOf(layoutOf({ base: { kind: 'map', archive: 'MP72' } })));
    expect(errors(onMap.diagnostics)).toEqual([BUILD_CODES.baseUnsupported]);
    const ownFloor = await buildForgeMap(inputOf(layoutOf({ base: { kind: 'blank', library: 'floor' } })));
    expect(errors(ownFloor.diagnostics)).toEqual([BUILD_CODES.baseUnsupported]);
    const oneSide = await buildForgeMap(inputOf(layoutOf({ spawns: [{ team: 'A', p: [0, 0, 0], yaw: 0 }] })));
    expect(errors(oneSide.diagnostics)).toEqual([BUILD_CODES.spawnsMissing]);
  });

  it('reads its own map member back as an authored map', async () => {
    const r = await buildForgeMap(inputOf());
    if (!r.ok) throw new Error('refused');
    const member = r.files.find((f) => f.path.endsWith('maps/test-yard.json'))!;
    const read = readContentMapDefinition(new TextDecoder().decode(member.bytes), { kind: 'pack', pack: r.pack, assetId: 'test-yard' });
    expect(Array.isArray(read)).toBe(false);
  });
});

describe('the build\'s visual (GLB)', () => {
  it('round-trips the world draws: arrays within float precision, every flag kept, textures by name', () => {
    const d = { ...floorMesh(FLOOR), textureName: 'grass01', normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]) };
    const glb = worldGlb([d], MPU);
    expect(new TextDecoder().decode(glb.subarray(0, 4))).toBe('glTF');
    expect(new TextDecoder().decode(glb).includes('grass01')).toBe(true);
    const [back] = worldOfGlb(glb, MPU);
    expect(back!.textureName).toBe('grass01');
    expect(back!.fog).toBe(d.fog);
    expect(back!.lit).toBe(d.lit);
    expect(Array.from(back!.indices)).toEqual(Array.from(d.indices));
    for (let i = 0; i < d.positions.length; i++) expect(back!.positions[i]).toBeCloseTo(d.positions[i]!, 2);
    expect(Array.from(back!.uvs)).toEqual(Array.from(d.uvs));
    expect(Array.from(back!.normals!)).toEqual(Array.from(d.normals));
  });

  it('refuses a file that is not a build\'s GLB', () => {
    expect(() => worldOfGlb(new Uint8Array(32), MPU)).toThrow(/GLB|glTF/);
  });
});

/**
 * A disc map's build (the owner, 2026-11-27: "once we are done with the patching of disc map geometry and it can save
 * across browsers and work when we build the map"): the layout kept on its disc map, its geometry edits a patch member of
 * the built pack (never the disc's mesh: the player's own disc gives the map), named by the layout by its hash.
 */
describe("a blank map's build with sections of the disc's maps", () => {
  // The owner, 2026-11-28: copies of the disc's sections in a custom map -- its own geometry built as ever, the copies a
  // patch member the map names (`discGeometry`), each player's own disc rebuilding them; never the disc's mesh in the pack.
  it('ships the copies as a patch member the map names with its hash and its maps, beside the map built from the rest', async () => {
    const COPIES = new TextEncoder().encode('a stand-in for a gzipped patch of copies');
    const r = await buildForgeMap({ ...inputOf(), copies: { bytes: COPIES, maps: ['MP72', 'MP2'] } });
    expect(errors(r.diagnostics)).toEqual([]);
    if (!r.ok) throw new Error('refused');
    expect(r.files.map((f) => f.path)).toContain(`${BUILD_PACK_ROOT}geometry/copies.patch`);
    const { sha256Hex } = await import('@s2u/creator-contracts');
    expect(r.map.discGeometry).toEqual({ member: 'geometry/copies.patch', sha256: await sha256Hex(COPIES), maps: ['MP2', 'MP72'] });
    const zip = await openZip(bytesSource(r.zip));
    const checked = await validateForgeBundle(await Promise.all(zip.members.map(async (m) => ({ path: m.name, bytes: await zip.read(m) }))));
    expect(errors(checked.diagnostics)).toEqual([]);
  });
});

describe("a disc map's build", () => {
  const discLayout = (over: Record<string, unknown> = {}): ForgeLayout => parseLayout(JSON.stringify({ forge: 1, base: { kind: 'map', archive: 'MP2' }, name: 'Frost Edit', pieces: [], spawns: [], ...over })) as ForgeLayout;
  const PATCH = new TextEncoder().encode('a stand-in for a gzipped geometry patch');

  it("carries the patch as a pack member the layout names and requires, and the page's own check takes it", async () => {
    const r = await buildDiscMap({ layout: discLayout(), patch: PATCH });
    expect(errors(r.diagnostics)).toEqual([]);
    if (!r.ok) throw new Error('refused');
    expect(r.files.map((f) => f.path)).toEqual([FORGE_BUNDLE_FILE, `${BUILD_PACK_ROOT}s2u-pack.json`, `${BUILD_PACK_ROOT}${discPatchMember('MP2')}`]);
    expect(r.record.base).toBe('MP2');                                       // still the disc's map
    const { sha256Hex } = await import('@s2u/creator-contracts');
    expect((r.record as { geometry?: string }).geometry).toBe(`geometry:${await sha256Hex(PATCH)}`);
    expect(r.record.requires).toEqual([r.pack]);
    const zip = await openZip(bytesSource(r.zip));
    const checked = await validateForgeBundle(await Promise.all(zip.members.map(async (m) => ({ path: m.name, bytes: await zip.read(m) }))));
    expect(errors(checked.diagnostics)).toEqual([]);
    expect(checked.ok && checked.bundle.missing).toEqual([]);
  });

  it('builds a layout of the disc map with no geometry edits too, and refuses a base that is no disc map', async () => {
    const r = await buildDiscMap({ layout: discLayout(), patch: null });
    expect(errors(r.diagnostics)).toEqual([]);
    expect(r.ok && (r.record as { geometry?: string }).geometry).toBeUndefined();
    expect(r.ok && r.pack).toBeNull();                                         // nothing of the maker's: the layout alone
    const blank = await buildDiscMap({ layout: layoutOf(), patch: null });
    expect(errors(blank.diagnostics)).toEqual([BUILD_CODES.baseUnsupported]);
  });
});


/**
 * The export's file name (the Forge's owner (crispy, OT.R112), 2026-12-16: "save it as a .zip, since when we import into the
 * mods it expects a .zip"): `<name>.zip`, the MODS drop's own kind -- never `<name>.forge.zip`, which Windows shows as `.forge`.
 */
describe('the export\'s file name', () => {
  it('is `<map>.zip` for a blank-floor build and a disc map\'s build', async () => {
    const blank = await buildForgeMap(inputOf());
    if (!blank.ok) throw new Error('refused');
    expect(blank.name).toMatch(/^[a-z0-9-]+\.zip$/);
    const discLayout = parseLayout(JSON.stringify({ forge: 1, base: { kind: 'map', archive: 'MP2' }, name: 'Frost Edit', pieces: [], spawns: [] })) as ForgeLayout;
    const disc = await buildDiscMap({ layout: discLayout, patch: null });
    if (!disc.ok) throw new Error('refused');
    expect(disc.name).toMatch(/^[a-z0-9-]+\.zip$/);
  });
});

/**
 * The export's final file name, asked after the map's name and description (the Forge's owner (crispy, OT.R112), 2026-12-16:
 * "after that ask for the final .zip name"): what was typed, always one `.zip`, never a character Windows refuses in a
 * file name, the build's own name where nothing usable was typed.
 */
describe('exportZipName', () => {
  it('keeps what was typed and adds .zip once', () => {
    expect(exportZipName('My Yard', 'untitled.zip')).toBe('My Yard.zip');
    expect(exportZipName('my_yard.zip', 'untitled.zip')).toBe('my_yard.zip');
    expect(exportZipName('my_yard.ZIP', 'untitled.zip')).toBe('my_yard.zip');
  });
  it('drops the characters a file name cannot hold, and trailing dots and spaces', () => {
    expect(exportZipName('a<b>c:d"e/f\\g|h?i*j', 'untitled.zip')).toBe('abcdefghij.zip');
    expect(exportZipName('  yard. . ', 'untitled.zip')).toBe('yard.zip');
  });
  it('falls back to the build\'s own name where nothing usable is left', () => {
    expect(exportZipName('', 'untitled.zip')).toBe('untitled.zip');
    expect(exportZipName(' ??? ', 'untitled.zip')).toBe('untitled.zip');
    expect(exportZipName('.zip', 'untitled.zip')).toBe('untitled.zip');
  });
  it('is at most 120 characters, its .zip kept', () => {
    const name = exportZipName('x'.repeat(300), 'untitled.zip');
    expect(name.length).toBe(120);
    expect(name.endsWith('.zip')).toBe(true);
  });
});

// The Forge's owner (crispy, OT.R112), 2026-12-17: "add a custom loading image and have it save properly in the forge
// project and export zip": Map Settings' loading picture, a project image no face wears, ships in the pack as the
// faces' images do (a PNG as it is, any other as its PNG), and the bundle's layout keeps its name.
describe("the export's loading picture", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const JPG_AS_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 9]);
  // A project's texture is its `.forgeasset` (the owner, 2026-12-19): the page hands the build each one's stored PNG.
  const projectOf = (textures: string[]) => ({
    ids: [], files: [], textures, sounds: [], geometryModels: [], diagnostics: [], asset: () => null, member: () => null,
  });
  const pngs = new Map([['shot.png', PNG], ['photo.jpg', JPG_AS_PNG]]);
  const withPicture = (picture: string) => layoutOf({ settings: { loading: { from: null, title: 'Yard', description: null, picture } } });
  const bundleLayout = async (zip: Uint8Array) => {
    const z = await openZip(bytesSource(zip));
    const m = z.members.find((x) => x.name === FORGE_BUNDLE_FILE)!;
    return JSON.parse(new TextDecoder().decode(await z.read(m))) as { layout: { settings?: { loading?: { picture?: string } } } };
  };

  it('ships a .png picture at its own name, and the layout names it', async () => {
    const r = await buildForgeMap({ ...inputOf(withPicture('Shot.png')), project: projectOf(['Shot.png']) as never, projectTexturePng: pngs });
    if (!r.ok) throw new Error(`refused: ${errors(r.diagnostics)}`);
    const f = r.files.find((x) => x.path === `${BUILD_PACK_ROOT}textures/shot.png`);
    expect(f?.bytes).toEqual(PNG);
    expect((await bundleLayout(r.zip)).layout.settings?.loading?.picture).toBe('Shot.png');
  });
  it('ships any other image as its PNG at <name>.png', async () => {
    const r = await buildForgeMap({ ...inputOf(withPicture('photo.jpg')), project: projectOf(['photo.jpg']) as never, projectTexturePng: pngs });
    if (!r.ok) throw new Error('refused');
    expect(r.files.find((x) => x.path === `${BUILD_PACK_ROOT}textures/photo.jpg.png`)?.bytes).toEqual(JPG_AS_PNG);
  });
  it("ships it on a disc map's build too", async () => {
    const disc = parseLayout(JSON.stringify({ forge: 1, base: { kind: 'map', archive: 'MP2' }, name: 'Frost Edit', pieces: [], spawns: [],
      settings: { loading: { from: null, title: null, description: null, picture: 'Shot.png' } } })) as ForgeLayout;
    const r = await buildDiscMap({ layout: disc, patch: null, project: projectOf(['Shot.png']) as never, projectTexturePng: pngs });
    if (!r.ok) throw new Error(`refused: ${errors(r.diagnostics)}`);
    expect(r.files.some((x) => x.path === `${BUILD_PACK_ROOT}textures/shot.png`)).toBe(true);
  });
});
