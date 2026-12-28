import type { LoadedMap, LoadedMesh } from '../loadMap';
import { under } from '../mapMeta';
import type { LayoutBase } from './layout';

/**
 * A new empty map's sky (the owner, 2026-11-06; a browser adaptation, FG.R2): a disc map's own sky dome copied over the
 * floor. The game has no skybox: each map's sky is ordinary world geometry -- a dome or a ring with a cap, textured with
 * a sky or cloud image, its rim fading into the fog by its vertices' alpha, its clouds on some maps scrolling
 * (`LoadedMesh.scroll`) -- drawn in front of the screen cleared to the fog colour (research 196, D5 and the F rounds).
 *
 * SKY_DOME_TEXTURE_ADAPTATION: a sky or cloud image by its texture's name (`sky01.tif`, `gen_cloud_n_sun_256x256.tif`
 * on MP51 and MP6, `mp82_skycap.tif`: the names research 196 reads) -- what the Cloud speed scales (`../world`'s scrolling
 * sky bands, `./ownEnvironment` `withCloudSpeed`). [adaptation: the editor's match on the names, not read off the
 * original.] It is not the dome's name test (`SKY_DOME_NAME_ADAPTATION`): that one also takes star domes, and kept
 * apart so that widening the dome changes no band the Cloud speed reaches, nor any map's drawing.
 */
export const SKY_DOME_TEXTURE_ADAPTATION = /sky|cloud/i;

/**
 * SKY_DOME_NAME_ADAPTATION: which world parts and props are the dome is the Forge's own choice, first by their texture's
 * name -- a sky, cloud or star image (`SKY_DOME_TEXTURE_ADAPTATION`'s, `congo4s_sky01.tif` on Crossroads' prop
 * `mp72_sky`, `alaska4d_sky01.tif` on Blizzard's `alaska4d_sky`, `clouds.tif` on Chain Reaction's `sky_follow`; the night
 * maps' star domes, M63's `star.tif` held at the camera and M73's one `stars01.tif` dome over the whole map) -- not by a
 * node of the scene, and then by its size or place (`SKY_DOME_SPAN_ADAPTATION`, which keeps a small star-named texture
 * out). [adaptation: the editor's match on the names, not read off the original -- the game names no dome and copies no
 * sky; each map's dome nodes are not traced. `star`: the main controller's word, 2026-12-19, on the disc census; only a
 * name that begins with it -- the census took M82's ground-level `sign_northstar.tif` signs, scattered 265 x 1810, past the
 * span test, and refuses `tex_shipstar.tif` and `tex_redstar.tif` by span alone.] A map
 * whose sky textures are named otherwise offers no sky (the disc's census, `test/forge/skyDome.disc.test.ts`, names the
 * archives with none).
 */
export const SKY_DOME_NAME_ADAPTATION = /sky|cloud|^stars?[^a-z]/i;

/**
 * SKY_DOME_SPAN_ADAPTATION: a sky- or cloud-textured world part or prop is the map's sky only where it is also dome-sized
 * -- its horizontal span (the larger of its x and z extents, in world space) at least this fraction of the rest of the
 * world's (every world part not so textured) -- or held at the camera (a world part's `movePath`; a prop placement under
 * `MapMeta.motion.translated`, as `../world` moves it). [adaptation: the Forge's own choice, not read off the original,
 * which has no notion of "the sky". A name alone took Chain Reaction's (MP81) cloud-textured window backdrop -- one world
 * part, 110 x 240 -- for its dome, drawn as a white panel over another map (the owner's page, 2026-12-19), and a skylight's
 * glass (`break_glass`, `tex_skylight1.tif`) would be one too; every sky on the disc spans the play area (Crossroads'
 * 7474, Blizzard's 8151, Chain Reaction's 5550 x 5835) or is held at the camera (Guidance's skycap). A quarter keeps a
 * margin both ways; the census over every archive is the check.]
 */
export const SKY_DOME_SPAN_ADAPTATION = 0.25;

/** A map as the sky test reads it: its world, and where it has them its props and the program motion (`meta`). */
export type SkyMap = Pick<LoadedMap, 'world'> & Partial<Pick<LoadedMap, 'props' | 'meta'>>;

const skyNamed = (name: string | null | undefined): boolean => !!name && SKY_DOME_NAME_ADAPTATION.test(name);

/** The horizontal extent of points (world space): [x0, x1, z0, z1], infinite where there are none. */
type Extent = [number, number, number, number];
const noExtent = (): Extent => [Infinity, -Infinity, Infinity, -Infinity];
const grow = (e: Extent, x: number, z: number): void => {
  if (x < e[0]) e[0] = x; if (x > e[1]) e[1] = x; if (z < e[2]) e[2] = z; if (z > e[3]) e[3] = z;
};
const spanOf = (e: Extent): number => (Number.isFinite(e[0]) ? Math.max(e[1] - e[0], e[3] - e[2]) : 0);
const extentOf = (parts: readonly LoadedMesh[]): Extent => {
  const e = noExtent();
  for (const p of parts) for (let i = 0; i + 2 < p.positions.length; i += 3) grow(e, p.positions[i]!, p.positions[i + 2]!);
  return e;
};
/** The span a sky must reach to be dome-sized: the fraction of the rest of the world's (`SKY_DOME_SPAN_ADAPTATION`). */
const domeSpanOf = (map: SkyMap): number => SKY_DOME_SPAN_ADAPTATION * spanOf(extentOf(map.world.filter((m) => !skyNamed(m.textureName))));

/**
 * A map's sky world parts: its world chunks textured with a sky, cloud or star image (`SKY_DOME_NAME_ADAPTATION`), taken
 * a texture at a time where that texture's parts together are dome-sized or any is held at the camera
 * (`SKY_DOME_SPAN_ADAPTATION`). A map whose sky is a prop has none (`skyPropsOf`).
 */
export function skyPartsOf(map: SkyMap): LoadedMesh[] {
  const named = map.world.filter((m) => skyNamed(m.textureName));
  if (!named.length) return [];
  const need = domeSpanOf(map);
  const byTexture = new Map<string, LoadedMesh[]>();
  for (const m of named) byTexture.set(m.textureName!, [...(byTexture.get(m.textureName!) ?? []), m]);
  const taken = new Set<string>();
  for (const [name, parts] of byTexture) if (parts.some((p) => !!p.movePath) || spanOf(extentOf(parts)) >= need) taken.add(name);
  return named.filter((m) => taken.has(m.textureName!));
}

/** A placement's matrix (column-major, `LoadedMap.props[].matrices`) applied to a prop's parts: world-space parts. */
function placed(parts: readonly LoadedMesh[], m: Float32Array, movePath: string | null): LoadedMesh[] {
  const point = (src: Float32Array, translate: boolean): Float32Array => {
    const out = new Float32Array(src.length);
    for (let i = 0; i + 2 < src.length; i += 3) {
      const x = src[i]!, y = src[i + 1]!, z = src[i + 2]!, t = translate ? 1 : 0;
      out[i] = m[0]! * x + m[4]! * y + m[8]! * z + t * m[12]!;
      out[i + 1] = m[1]! * x + m[5]! * y + m[9]! * z + t * m[13]!;
      out[i + 2] = m[2]! * x + m[6]! * y + m[10]! * z + t * m[14]!;
    }
    return out;
  };
  return parts.map((p): LoadedMesh => {
    const { movePath: _move, ...rest } = p;
    const centroids = (p as { centroids?: Float32Array }).centroids;
    return {
      ...rest, positions: point(p.positions, true),
      normals: p.normals ? point(p.normals, false) : p.normals, faceNormals: p.faceNormals ? point(p.faceNormals, false) : p.faceNormals,
      ...(centroids ? { centroids: point(centroids, true) } : {}),
      ...(p.centre ? { centre: Array.from(point(Float32Array.from(p.centre), true)) as [number, number, number] } : {}),
      ...(movePath ? { movePath } : {}),
    } as LoadedMesh;
  });
}

/**
 * A map's sky props: each placement of a prop with a part textured with a sky or cloud image
 * (`SKY_DOME_NAME_ADAPTATION`) that is dome-sized where it stands or held at the camera (`SKY_DOME_SPAN_ADAPTATION`)
 * -- Crossroads' `mp72_sky`, Blizzard's `alaska4d_sky`, Chain Reaction's `sky_follow` -- with the deepest translated path
 * it lies under (`MapMeta.motion.translated`), or null.
 */
export function skyPropsOf(map: SkyMap): { prop: LoadedMap['props'][number]; place: number; movePath: string | null }[] {
  const out: { prop: LoadedMap['props'][number]; place: number; movePath: string | null }[] = [];
  const candidates = (map.props ?? []).filter((p) => p.parts.some((part) => skyNamed(part.textureName)));
  if (!candidates.length) return out;
  const need = domeSpanOf(map);
  const translated = map.meta?.motion?.translated ?? [];
  for (const prop of candidates) {
    for (let i = 0; i < prop.matrices.length / 16; i++) {
      const path = prop.paths?.[i];
      let movePath: string | null = null;
      if (path) for (const t of translated) if (under(path, t) && (movePath === null || t.length > movePath.length)) movePath = t;
      if (movePath === null && spanOf(extentOf(placed(prop.parts, prop.matrices.subarray(i * 16, i * 16 + 16), null))) < need) continue;
      out.push({ prop, place: i, movePath });
    }
  }
  return out;
}

/** A map's whole sky as world-space parts: its sky world parts (`skyPartsOf`), then its sky props' placed (`skyPropsOf`). */
export function skyMeshesOf(map: SkyMap): LoadedMesh[] {
  return [...skyPartsOf(map), ...skyPropsOf(map).flatMap((s) => placed(s.prop.parts, s.prop.matrices.subarray(s.place * 16, s.place * 16 + 16), s.movePath))];
}

/** The horizontal middle of a set of parts (world space): the dome's centre over its own map. */
function middleOf(parts: readonly LoadedMesh[]): [number, number] {
  const e = extentOf(parts);
  return Number.isFinite(e[0]) ? [(e[0] + e[1]) / 2, (e[2] + e[3]) / 2] : [0, 0];
}

/**
 * `source`'s sky dome as world parts over a new empty map: its sky world parts and its sky props placed where they stand
 * (`skyMeshesOf`), centred over the floor's middle (its height its own), off the engine order's grid (an empty map has
 * its own), each texture renamed `<source archive>/<name>` where `into` is another archive -- with the textures, flags
 * and mips that go with it. Empty where `source` has no sky.
 */
export function skyDomeFor(source: LoadedMap, into: string | null): {
  world: LoadedMesh[]; textures: LoadedMap['textures']; textureFlags: LoadedMap['textureFlags']; textureMips?: LoadedMap['textureMips'];
} {
  const parts = skyMeshesOf(source);
  const textures: LoadedMap['textures'] = {}, textureFlags: LoadedMap['textureFlags'] = {};
  const textureMips: NonNullable<LoadedMap['textureMips']> = {};
  if (!parts.length) return { world: [], textures, textureFlags };
  const [cx, cz] = middleOf(parts);
  const foreign = into !== null && into !== source.archive;
  const rename = (name: string): string => (foreign ? `${source.archive}/${name}` : name);
  const world = parts.map((p): LoadedMesh => {
    const positions = Float32Array.from(p.positions);
    for (let i = 0; i + 2 < positions.length; i += 3) { positions[i]! -= cx; positions[i + 2]! -= cz; }
    // A sky prop's untextured part (none on the disc's) keeps its null name.
    const name = p.textureName;
    if (name !== null && source.textures[name]) textures[rename(name)] = source.textures[name]!;
    if (name !== null && source.textureFlags[name]) textureFlags[rename(name)] = source.textureFlags[name]!;
    if (name !== null && source.textureMips?.[name]) textureMips[rename(name)] = source.textureMips[name]!;
    const { cells: _cells, switchPath: _switch, centre, ...rest } = p;
    // A merged draw's per-vertex centroids (the detail gate's) move with it.
    const centroids = (p as { centroids?: Float32Array }).centroids;
    const moved = centroids ? Float32Array.from(centroids) : null;
    if (moved) for (let i = 0; i + 2 < moved.length; i += 3) { moved[i]! -= cx; moved[i + 2]! -= cz; }
    return { ...rest, positions, textureName: name === null ? null : rename(name), ...(moved ? { centroids: moved } : {}),
      ...(centre ? { centre: [centre[0] - cx, centre[1], centre[2] - cz] as [number, number, number] } : {}) };
  });
  return { world, textures, textureFlags, ...(Object.keys(textureMips).length ? { textureMips } : {}) };
}

/**
 * Which archive's sky dome a base draws for the layout's `skyFrom` (`LayoutSettings.skyFrom`), or null for none drawn
 * over the base. [browser adaptation, FG.R2; the owner, 2026-12-19: "use blizzards sky and fog", then "setup a workflow
 * to implement that forge sky change".] A new empty map: the chosen map, as before. A disc map: the chosen map only
 * where it is another archive than the base's own -- its own named, or none, keeps the map's own sky as it is. An
 * authored map (`content`): none.
 */
export function skyArchiveFor(base: LayoutBase | null | undefined, skyFrom: string | null | undefined): string | null {
  if (!base || !skyFrom) return null;
  if (base.kind === 'blank') return skyFrom;
  if (base.kind === 'map') return skyFrom !== base.archive ? skyFrom : null;
  return null;
}

/**
 * A map's own sky as the editor's views hide it (`hideOwnSky`) and a match drops it (`./ownEnvironment`): the texture
 * names of its sky world parts (`skyPartsOf`) and the model names of its sky props (`skyPropsOf`; every placement of
 * such a model -- each sky prop on the disc has one).
 */
export interface OwnSky { textures: ReadonlySet<string>; models: ReadonlySet<string> }
export function ownSkyOf(map: SkyMap): OwnSky {
  return { textures: new Set(skyPartsOf(map).map((p) => p.textureName!)), models: new Set(skyPropsOf(map).map((s) => s.prop.modelName)) };
}

/**
 * The base's own sky (`ownSkyOf`) hidden, or shown again (null), in each of the editor's views that draws the base's
 * world [browser adaptation, FG.R2; the owner, 2026-12-19: "use blizzards sky and fog"]: the base view and the geometry
 * editor's own view of the whole world (which compiles the sky chunks too) -- a world draw by its texture, a prop's by
 * its model (`WorldView.setWorldPartsHidden`). A view not there is skipped; nothing is disposed.
 */
export function hideOwnSky(
  views: readonly ({ setWorldPartsHidden(test: ((textureName: string, model: string | null) => boolean) | null): void } | null | undefined)[],
  sky: OwnSky | null,
): void {
  const test = sky ? (name: string, model: string | null): boolean => (model !== null ? sky.models.has(model) : sky.textures.has(name)) : null;
  for (const v of views) v?.setWorldPartsHidden(test);
}

/**
 * A copied dome (`skyDomeFor`, centred on the origin) placed over a disc map in place of its own sky [browser adaptation,
 * FG.R2; the owner, 2026-12-19: "use blizzards sky and fog"]: moved to the horizontal middle of the base's own sky, world
 * parts and props (`skyMeshesOf`; the whole world's middle where it has none), its height its own, so it surrounds the
 * play area as the base's own did. Where the base's sky is held at the camera (LATER 951, research 436: a world part's
 * `movePath`, a prop's translated node), the dome's parts take the same path so the drawing moves them with it; otherwise
 * none (a source map's own path names no node of the base). The dome given is not changed.
 */
export function skyDomeOver<D extends ReturnType<typeof skyDomeFor>>(dome: D, base: SkyMap): D {
  const own = skyMeshesOf(base);
  const [cx, cz] = middleOf(own.length ? own : base.world);
  const held = own.find((p) => p.movePath)?.movePath;
  const world = dome.world.map((p): LoadedMesh => {
    const positions = Float32Array.from(p.positions);
    for (let i = 0; i + 2 < positions.length; i += 3) { positions[i]! += cx; positions[i + 2]! += cz; }
    const centroids = (p as { centroids?: Float32Array }).centroids;
    const moved = centroids ? Float32Array.from(centroids) : null;
    if (moved) for (let i = 0; i + 2 < moved.length; i += 3) { moved[i]! += cx; moved[i + 2]! += cz; }
    const { movePath: _move, centre, ...rest } = p;
    return { ...rest, positions, ...(moved ? { centroids: moved } : {}), ...(held ? { movePath: held } : {}),
      ...(centre ? { centre: [centre[0] + cx, centre[1], centre[2] + cz] as [number, number, number] } : {}) };
  });
  return { ...dome, world };
}
