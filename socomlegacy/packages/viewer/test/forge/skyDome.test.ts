import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { LoadedMap, LoadedMesh } from '../../src/loadMap';
import {
  SKY_DOME_NAME_ADAPTATION, SKY_DOME_SPAN_ADAPTATION, SKY_DOME_TEXTURE_ADAPTATION, hideOwnSky, ownSkyOf, skyArchiveFor, skyDomeFor, skyDomeOver, skyMeshesOf,
  skyPartsOf, skyPropsOf,
} from '../../src/forge/skyDome';

/**
 * A new empty map's sky (a browser adaptation, FG.R2; `skyDomeFor`'s doc): a disc map's own sky parts -- its world chunks
 * textured with a sky or cloud image, the adaptation `SKY_DOME_TEXTURE_ADAPTATION` names -- copied over the floor,
 * centred on it, their textures carried (renamed `<archive>/<name>` into another archive).
 */
const mesh = (textureName: string | null, positions: number[]): LoadedMesh =>
  ({ textureName, positions: Float32Array.from(positions), cells: [1], switchPath: 'x' } as unknown as LoadedMesh);
const SOURCE = {
  archive: 'MP6',
  world: [
    mesh('sky01.tif', [90, 500, 190, 110, 500, 210]),
    mesh('gen_cloud_n_sun_256x256.tif', [100, 600, 200]),
    mesh('rock.tif', [0, 0, 0]),
    mesh(null, [0, 0, 0]),
  ],
  textures: { 'sky01.tif': 'SKY', 'gen_cloud_n_sun_256x256.tif': 'CLOUD', 'rock.tif': 'ROCK' },
  textureFlags: { 'sky01.tif': 1 },
} as unknown as LoadedMap;

describe('the sky dome copy (skyDome)', () => {
  it('names its adaptation: the texture-name match on sky or cloud images (the names research 196 reads)', () => {
    expect(SKY_DOME_TEXTURE_ADAPTATION.source).toBe('sky|cloud');
    for (const name of ['sky01.tif', 'gen_cloud_n_sun_256x256.tif', 'mp82_skycap.tif', 'SKY02.TIF']) expect(SKY_DOME_TEXTURE_ADAPTATION.test(name), name).toBe(true);
    expect(SKY_DOME_TEXTURE_ADAPTATION.test('rock.tif')).toBe(false);
  });

  it("takes only the map's sky and cloud parts", () => {
    expect(skyPartsOf(SOURCE).map((m) => m.textureName)).toEqual(['sky01.tif', 'gen_cloud_n_sun_256x256.tif']);
  });

  it('centres the dome over the floor, keeps its height, drops its cells and switch, and carries its textures renamed', () => {
    const dome = skyDomeFor(SOURCE, 'MP2');
    expect(dome.world.map((m) => m.textureName)).toEqual(['MP6/sky01.tif', 'MP6/gen_cloud_n_sun_256x256.tif']);
    expect(Array.from(dome.world[0]!.positions)).toEqual([-10, 500, -10, 10, 500, 10]);
    expect(Array.from(dome.world[1]!.positions)).toEqual([0, 600, 0]);
    expect('cells' in dome.world[0]!).toBe(false);
    expect('switchPath' in dome.world[0]!).toBe(false);
    expect(dome.textures).toEqual({ 'MP6/sky01.tif': 'SKY', 'MP6/gen_cloud_n_sun_256x256.tif': 'CLOUD' });
    expect(dome.textureFlags).toEqual({ 'MP6/sky01.tif': 1 });
    // The source itself is untouched.
    expect(Array.from(SOURCE.world[0]!.positions)).toEqual([90, 500, 190, 110, 500, 210]);
  });

  it('keeps the names into its own archive, and gives nothing where a map has no sky', () => {
    expect(skyDomeFor(SOURCE, 'MP6').world[0]!.textureName).toBe('sky01.tif');
    expect(skyDomeFor(SOURCE, null).world[0]!.textureName).toBe('sky01.tif');
    const none = skyDomeFor({ ...SOURCE, world: [mesh('rock.tif', [0, 0, 0])] } as LoadedMap, 'MP2');
    expect(none).toEqual({ world: [], textures: {}, textureFlags: {} });
  });
});

/**
 * A disc map's sky swapped for another's (the owner, 2026-12-19: "use blizzards sky and fog"; a browser adaptation, FG.R2):
 * which archive's dome a base draws (`skyArchiveFor`), and the dome placed where the base's own sky stood
 * (`skyDomeOver`).
 */
describe("a base's sky choice (skyArchiveFor, skyDomeOver)", () => {
  it("a new empty map draws its chosen sky; a disc map only another map's; an authored map none", () => {
    expect(skyArchiveFor({ kind: 'blank', library: 'MP2' }, 'MP1')).toBe('MP1');
    expect(skyArchiveFor({ kind: 'blank', library: 'MP2' }, 'MP2')).toBe('MP2');
    expect(skyArchiveFor({ kind: 'blank', library: 'MP2' }, null)).toBeNull();
    expect(skyArchiveFor({ kind: 'map', archive: 'MP72' }, 'MP1')).toBe('MP1');
    expect(skyArchiveFor({ kind: 'map', archive: 'MP72' }, 'MP72')).toBeNull();
    expect(skyArchiveFor({ kind: 'map', archive: 'MP72' }, null)).toBeNull();
    expect(skyArchiveFor({ kind: 'map', archive: 'MP72' }, undefined)).toBeNull();
    expect(skyArchiveFor({ kind: 'content', library: 'MP2', ref: 'x' } as never, 'MP1')).toBeNull();
    expect(skyArchiveFor(null, 'MP1')).toBeNull();
  });

  it("places the dome over the base's own sky's middle, its height its own, held at the camera as the base's sky is", () => {
    const dome = skyDomeFor(SOURCE, 'MP2');
    const base = { archive: 'MP2', world: [
      { ...mesh('sky02.tif', [1000, 300, 2000, 1200, 300, 2200]), movePath: 'root/sky' },
      mesh('ground.tif', [0, 0, 0, 5000, 0, 5000]),
    ] } as unknown as LoadedMap;
    const over = skyDomeOver(dome, base);
    expect(Array.from(over.world[0]!.positions)).toEqual([1090, 500, 2090, 1110, 500, 2110]);
    expect(Array.from(over.world[1]!.positions)).toEqual([1100, 600, 2100]);
    expect(over.world.map((m) => m.movePath)).toEqual(['root/sky', 'root/sky']);
    expect(over.textures).toBe(dome.textures);
    // A base sky not held at the camera: none held (a source's own path is not the base's node).
    const still = skyDomeOver({ ...dome, world: dome.world.map((m) => ({ ...m, movePath: 'src/sky' })) },
      { ...base, world: [mesh('sky02.tif', [0, 300, 0]), base.world[1]!] } as LoadedMap);
    expect(still.world.every((m) => !('movePath' in m))).toBe(true);
    // A base with no sky: over its whole world's middle.
    const bare = skyDomeOver(dome, { ...base, world: [base.world[1]!] } as LoadedMap);
    expect(Array.from(bare.world[1]!.positions)).toEqual([2500, 600, 2500]);
    // The dome itself is untouched.
    expect(Array.from(dome.world[1]!.positions)).toEqual([0, 600, 0]);
  });
});

/**
 * The editor's views of a disc map with another map's sky (the owner, 2026-12-19: "use blizzards sky and fog"; a browser
 * adaptation, FG.R2): the base's own sky parts hidden in every view that draws the base's world -- the base view and the
 * geometry editor's own view of the whole world (`geometry/editor.ts` redrawWorld, which compiles the sky chunks too) --
 * and shown again in both when the choice is cleared (the review of 3ec33a4b69: the geometry view drew the map's own sky).
 */
describe("the base's own sky hidden in the editor's views (hideOwnSky)", () => {
  type Test = ((n: string, model: string | null) => boolean) | null;
  const fake = (): { calls: Test[]; setWorldPartsHidden: (t: Test) => void } => {
    const calls: Test[] = [];
    return { calls, setWorldPartsHidden: (t) => { calls.push(t); } };
  };

  it("hides the base's own sky -- its sky world parts by texture, its sky props by model -- in each view given; null shows them again", () => {
    const base = fake(), geo = fake();
    const own = ownSkyOf({ world: [mesh('sky01.tif', [0, 900, 0, 4000, 900, 4000]), mesh('rock.tif', [0, 0, 0, 4000, 0, 4000])],
      props: [prop('mp72_sky', ['congo4s_sky01.tif'], [-3000, 0, -3000, 3000, 1500, 3000], [1000, 0, 1500]),
        prop('break_glass', ['tex_skylight1.tif'], [0, 0, 0, 10, 10, 10], [500, 10, 500])] } as unknown as LoadedMap);
    expect([...own.textures]).toEqual(['sky01.tif']);
    expect([...own.models]).toEqual(['mp72_sky']);
    hideOwnSky([base, null, geo, undefined], own);
    for (const v of [base, geo]) {
      expect(v.calls).toHaveLength(1);
      const test = v.calls[0]!;
      expect(test).not.toBeNull();
      expect(test!('sky01.tif', null)).toBe(true);
      expect(test!('rock.tif', null)).toBe(false);
      // A prop draw is tested by its model: the sky prop hidden, whatever its texture; a skylight's glass kept.
      expect(test!('congo4s_sky01.tif', 'mp72_sky')).toBe(true);
      expect(test!('tex_skylight1.tif', 'break_glass')).toBe(false);
      // A world part with a cloud texture that is not of the sky (no world part of that texture is) stays.
      expect(test!('clouds.tif', null)).toBe(false);
    }
    hideOwnSky([base, geo], null);
    expect(base.calls[1]).toBeNull();
    expect(geo.calls[1]).toBeNull();
  });

  it("the page passes the hide to the geometry editor's view as it is made, and drawSky sets and clears it on both views", () => {
    const page = readFileSync(new URL('../../src/forge/page.ts', import.meta.url), 'utf8');
    const prepare = page.split('\n').find((l) => l.includes('prepareView: (v) =>')) ?? '';
    expect(prepare, 'prepareView hides the base sky in a new geometry view').toContain('hideOwnSky([v], ownSkyHidden)');
    const start = page.indexOf('async function drawSky(): Promise<void> {');
    const body = page.slice(start, page.indexOf('\n  }\n', start));
    expect(body).not.toContain('baseView?.setWorldPartsHidden(');
    expect(body).toContain('setOwnSkyHidden(false)');
    expect(body).toContain('setOwnSkyHidden(true)');
    const setter = page.split('\n').find((l) => l.includes('const setOwnSkyHidden = ')) ?? '';
    expect(setter, 'both views of the base world, and the state a new geometry view takes').toContain('hideOwnSky([baseView, geometry?.view()], ownSkyHidden)');
    expect(setter, "the base's own sky, world parts and props (`ownSkyOf`)").toContain('ownSkyOf(baseMap)');
  });
});

/**
 * What a map's sky is (the Forge's own test, `SKY_DOME_SPAN_ADAPTATION`; a browser adaptation, FG.R2; found on the
 * owner's page 2026-12-19): a sky- or cloud-textured world part or prop that is also dome-sized (its horizontal span at
 * least that fraction of the rest of the world's) or held at the camera. Several disc maps' skies are props
 * (Crossroads' `mp72_sky`, Blizzard's `alaska4d_sky`, Chain Reaction's `sky_follow`), and a small cloud-textured panel
 * (Chain Reaction's window backdrop) or a skylight's glass is not a sky.
 */
describe("what a map's sky is (skyPartsOf, skyPropsOf, skyMeshesOf)", () => {
  const ground = mesh('ground.tif', [0, 0, 0, 4000, 0, 4000]);
  it('names its adaptation: a fraction of the rest of the world', () => {
    expect(SKY_DOME_SPAN_ADAPTATION).toBe(0.25);
  });

  it("the dome's name test takes star domes too; the cloud-band test (Cloud speed, `../world`) stays sky or cloud", () => {
    expect(SKY_DOME_NAME_ADAPTATION.source).toBe('sky|cloud|^stars?[^a-z]');
    // A star only where the name begins with it: M82's ground-level signs (`sign_northstar.tif`, 265 x 1810 scattered) passed the span.
    for (const name of ['sign_northstar.tif', 'tex_shipstar.tif', 'tex_redstar.tif', 'starter.tif']) expect(SKY_DOME_NAME_ADAPTATION.test(name), name).toBe(false);
    for (const name of ['star.tif', 'stars01.tif', 'sky01.tif', 'clouds.tif']) expect(SKY_DOME_NAME_ADAPTATION.test(name), name).toBe(true);
    expect(SKY_DOME_TEXTURE_ADAPTATION.source).toBe('sky|cloud');
    expect(SKY_DOME_TEXTURE_ADAPTATION.test('star.tif')).toBe(false);
  });

  it('takes a dome-sized or camera-held star part, and refuses a small star-named one', () => {
    const dome = mesh('stars01.tif', [0, -400, 0, 4096, 1081, 4096]);
    const held = { ...mesh('star.tif', [0, 1410, 0, 300, 1773, 300]), movePath: 'worldmodel/skydome' } as LoadedMesh;
    const small = mesh('star_decal.tif', [100, 0, 100, 110, 10, 110]);
    expect(skyPartsOf({ world: [ground, dome, held, small] } as unknown as LoadedMap)).toEqual([dome, held]);
  });

  it('takes a dome-sized or held sky world part, and refuses a small cloud-textured panel', () => {
    const dome = mesh('sky01.tif', [-500, 900, -500, 4500, 1500, 4500]);
    const panel = mesh('clouds.tif', [1574, 98, 1573, 1574, 208, 1813]);
    const held = { ...mesh('mp82_skycap.tif', [0, 1047, 0, 100, 2333, 100]), movePath: 'worldmodel/sky' } as LoadedMesh;
    expect(skyPartsOf({ world: [ground, dome, panel, held] } as unknown as LoadedMap)).toEqual([dome, held]);
  });

  it('takes a dome-sized prop or one held at the camera, and refuses a small one, whatever its texture', () => {
    const sky = prop('mp72_sky', ['congo4s_sky01.tif', 'congo4s_skycap01.tif'], [-3737, 0, -3737, 3737, 1754, 3737], [1000, 0, 1500]);
    const glass = prop('break_glass', ['tex_skylight1.tif'], [0, 0, 0, 20, 5, 20], [800, 100, 800]);
    const follow = { ...prop('sky_follow', ['clouds.tif'], [0, 0, 0, 100, 10, 100], [0, 500, 0]), paths: ['worldmodel/follow=sky_follow'] };
    const sun = prop('sun', ['alaska4d_lightbulb.tif'], [-113, -113, 0, 113, 113, 0], [3000, 2000, 3000]);
    const map = { world: [ground], props: [sky, glass, follow, sun], meta: { motion: { translated: ['worldmodel/follow'] } } } as unknown as LoadedMap;
    expect(skyPropsOf(map).map((p) => p.prop.modelName)).toEqual(['mp72_sky', 'sky_follow']);
    expect(skyPropsOf(map).map((p) => p.movePath)).toEqual([null, 'worldmodel/follow']);
    // A map with no props (a hand-built one) has none.
    expect(skyPropsOf({ world: [ground] } as unknown as LoadedMap)).toEqual([]);
  });

  it("a prop's sky drawn as world parts: placed at its instance, its normals turned, held where its node is", () => {
    const turned = prop('alaska4d_sky', ['alaska4d_sky01.tif'], [-4000, 0, -4000, 4000, 2000, 4000], [1000, 0, 1500]);
    turned.matrices.set([0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1000, 0, 1500, 1]);   // a quarter turn about y
    turned.parts[0]!.normals = Float32Array.from([1, 0, 0, 0, 1, 0]);
    const map = { world: [ground], props: [turned], meta: { motion: { translated: ['worldmodel/alaska4d_sky'] } } } as unknown as LoadedMap;
    const [part] = skyMeshesOf(map);
    expect(Array.from(part!.positions, (v) => v + 0)).toEqual([-3000, 0, 5500, 5000, 2000, -2500]);
    expect(Array.from(part!.normals!, (v) => v + 0)).toEqual([0, 0, -1, 0, 1, 0]);
    expect(part!.textureName).toBe('alaska4d_sky01.tif');
    expect(part!.movePath).toBe('worldmodel/alaska4d_sky');
  });

  it("copies a prop sky as a dome, its textures renamed into another archive", () => {
    const sky = prop('alaska4d_sky', ['alaska4d_sky01.tif'], [-4000, 0, -4000, 4000, 2367, 4000], [1000, 0, 1500]);
    const source = { archive: 'MP1', world: [ground], props: [sky],
      textures: { 'alaska4d_sky01.tif': 'SKY', 'ground.tif': 'G' }, textureFlags: { 'alaska4d_sky01.tif': 2 } } as unknown as LoadedMap;
    const dome = skyDomeFor(source, 'MP72');
    expect(dome.world.map((m) => m.textureName)).toEqual(['MP1/alaska4d_sky01.tif']);
    expect(Array.from(dome.world[0]!.positions)).toEqual([-4000, 0, -4000, 4000, 2367, 4000]);
    expect(dome.textures).toEqual({ 'MP1/alaska4d_sky01.tif': 'SKY' });
    expect(dome.textureFlags).toEqual({ 'MP1/alaska4d_sky01.tif': 2 });
  });

  it("places a dome over a base whose own sky is a prop: over the prop's middle, held as the prop is", () => {
    const own = { ...prop('mp72_sky', ['congo4s_sky01.tif'], [-3737, 0, -3737, 3737, 1754, 3737], [1000, 0, 1500]), paths: ['worldmodel/mp72_sky=mp72_sky'] };
    const base = { world: [ground], props: [own], meta: { motion: { translated: ['worldmodel/mp72_sky'] } } } as unknown as LoadedMap;
    const over = skyDomeOver(skyDomeFor(SOURCE, 'MP72'), base);
    expect(Array.from(over.world[1]!.positions)).toEqual([1000, 600, 1500]);
    expect(over.world.map((m) => m.movePath)).toEqual(['worldmodel/mp72_sky', 'worldmodel/mp72_sky']);
  });
});

/** A prop entry of one placement at `at` (a translation), its one part spanning `box` (two corners) in model space. */
function prop(modelName: string, textures: string[], box: number[], at: [number, number, number]): LoadedMap['props'][number] {
  const matrices = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, at[0], at[1], at[2], 1]);
  return { modelName, parts: textures.map((t) => ({ ...mesh(t, box), normals: null, cells: undefined, switchPath: undefined }) as unknown as LoadedMesh),
    matrices, order: 0, alternate: false, facade: 0, lod: null, paths: [`worldmodel/${modelName}=${modelName}`] };
}
