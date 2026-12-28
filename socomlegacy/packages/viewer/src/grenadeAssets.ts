import { Zar, zdbMember, type ZdbEntry } from '@s2u/archive';
import { PaletteTable, type Rgba } from '@s2u/gs';
import { AN_M8, chargeHullsOf, CLAYMORE, CLAYMORE_RULES, HE, M67, MARK141, NODE_FLAGS_LIT, parseWorldRoot, WEAPON_MEMBERS, weaponLibrary, type ChargeHulls } from '@s2u/scene';
import { fittingMeshes, fittingsLibrary } from './body';
import { BOMB_MODEL_READING } from './bombPage';
import { decodeNamedTextures } from './hudBitmaps';
import type { LoadedMesh } from './loadMap';

/**
 * The frag grenade's assets, read in the worker with the map (the grenades workstream; socomlegacy/docs/research/85 §6):
 *
 * - **The model.** `zweapon.rdr`'s M67 names `ModelName grenade`: `COMMON/WEAP_GEO.ZED`'s `grenade`, 81 vertices and
 *   82 triangles in the weapons' form (`G11b.tif`, `m79.tif`), about 1.3 x 1.8 x 1 units -- drawn in the hand and in
 *   flight. Its textures join the map's decode (`loadMap.ts` lists them with the held weapon's).
 * - **The bitmaps.** The explosion's zAnim `frag_grenade` (`RUN/CZANIM.ZAR`) calls `FRAG_sparks`, `dust_explode_long`,
 *   `light_flash_large`, `bsmoke_explode_large` and `dust_ground_roll`, whose particle commands name bitmaps of
 *   `RUN\COMMON\ALPH_TXR.ZED` (against `ALPH_PAL.ZED`): the fireball, the dust, the smoke, the sparks. The scorch is
 *   `decals.rdr`'s `GRENADE_BLAST` -> `grenade_mark.tif` in `EFFE_TXR.ZED` (`hudBitmaps.ts`' library).
 * - **The map's `DefaultMaterial`** (`MP*.ZED`): what a polygon with material byte 0 bounces as (`FUN_002dc1d0`).
 */
export const GRENADE_BITMAPS = {
  fire: 'explosion2.tif',
  dust: 'effect_dustcloud.tif',
  smoke: 'effect_dustpuff01.tif',
  puff: 'cloudpuff01.tif',
  spark: 'effect_spark01.tif',
  scorch: 'grenade_mark.tif',
} as const;

export interface GrenadeAssets {
  /** The throwables' models (`grenade` for the M67, `HEgrenade` for the HE), each's packets in its own frame. */
  models: { name: string; parts: LoadedMesh[] }[];
  /** `GRENADE_BITMAPS` by file name; a bitmap that would not decode is absent (and a diagnostic). */
  bitmaps: Record<string, Rgba>;
  /** The map's `DefaultMaterial`, '' when the world root has none. */
  defaultMaterial: string;
  /**
   * S2U-285 (`@s2u/scene` `CHARGE_HULL_READING`): the weapon models' collision polygons by name, what the offline room
   * casts a round against for a resting claymore or PMN (`./net/loopback` `simMapOfLoaded`, as `../simMap`'s
   * `chargeHulls` for a server's room); absent when the library will not read.
   */
  chargeHulls?: ChargeHulls;
}

/** Named textures of one `*_TXR.ZED` against its own `*_PAL.ZED`, as `hudBitmaps.ts` reads the reticle's. */
function library(bytes: Uint8Array, toc: ZdbEntry[], txrName: string, palName: string, names: string[], note: (line: string) => void): Record<string, Rgba> {
  try {
    const txr = Zar.parse(zdbMember(bytes, toc, txrName)), pal = Zar.parse(zdbMember(bytes, toc, palName));
    const keys = txr.find('textures')?.children ?? [];
    const texdat = (wanted: string): Uint8Array | null => {
      const key = keys.find((k) => k.name.toLowerCase() === wanted);
      const child = key ? txr.child(key, 'texdat') : undefined;
      return key && child ? txr.data(child) : null;
    };
    const { textures, diagnostics } = decodeNamedTextures(texdat, PaletteTable.fromZars([pal]), names);
    for (const d of diagnostics) note(`grenade: ${d}`);
    return textures;
  } catch (e) {
    note(`grenade: ${txrName}/${palName}: ${e instanceof Error ? e.message : String(e)}`);
    return {};
  }
}

/** The grenade's model, bitmaps and the map's default material; null parts never fail the map. */
export function loadGrenadeAssets(
  bytes: Uint8Array, toc: ZdbEntry[], stem: string, textureKey: (name: string) => string, note: (line: string) => void,
  extra: readonly string[] = [],
): GrenadeAssets {
  const models: GrenadeAssets['models'] = [];
  let chargeHulls: ChargeHulls | undefined;
  try {
    const lib = weaponLibrary(Zar.parse(zdbMember(bytes, toc, WEAPON_MEMBERS.geo)), Zar.parse(zdbMember(bytes, toc, WEAPON_MEMBERS.mdl)));
    chargeHulls = chargeHullsOf(lib.models);
    // M7: `extra` -- the equipment's models off the arsenal (the PMN, C4, the rounds in flight); a name the library lacks
    // (`NULL`, the Backblast's) costs nothing but its line.
    const names = [...new Set([M67.model, HE.model, AN_M8.model, MARK141.model, CLAYMORE.model, CLAYMORE_RULES.detonator.model, ...extra])];
    const known = new Map(lib.names().map((n) => [n.toLowerCase(), n] as const));
    for (const wanted of names) {
      const name = known.get(wanted.toLowerCase());
      if (name === undefined) { if (!extra.includes(wanted)) note(`grenade ${wanted}: not in the weapon library`); continue; }
      try {
        const decoded = lib.decode(name, 'all');
        for (const d of decoded.diagnostics) note(`grenade ${decoded.name}: ${d}`);
        models.push({
          name: wanted, parts: decoded.parts.flatMap((part) => part.meshes.map((mesh) => ({
            ...mesh, textureName: mesh.textureName === null ? null : textureKey(mesh.textureName),
            order: 0, orderEnd: 0, alternate: false, scroll: null,
          }))),
        });
      } catch (e) {
        note(`grenade ${name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  } catch (e) {
    note(`grenade: ${WEAPON_MEMBERS.geo}: ${e instanceof Error ? e.message : String(e)}`);
  }
  // XR-06: the world bomb's model, the fittings' `Satchel` (`BOMB_MODEL_READING`), on a map whose FLIB holds it; a map
  // without it draws no world bomb (`./grenade` `worldBomb`).
  // The library is the bodies' parse (`./body` `fittingsLibrary`, once per archive); an archive without one is silent here
  // (the body's gear is missing), one that will not read or a Satchel that will not decode is a line.
  try {
    const lib = fittingsLibrary(bytes, toc);
    const meshes = lib ? fittingMeshes(lib.flib, lib.geo, BOMB_MODEL_READING.model) : null;
    // Lit as a weapon's chunk is (`@s2u/scene` `weaponLibrary`): the model node's `NODE_FLAGS_LIT`.
    const lit = ((lib?.geo.find((n) => n.name === BOMB_MODEL_READING.model)?.flags ?? 0) & NODE_FLAGS_LIT) !== 0;
    if (meshes?.length) {
      models.push({
        name: BOMB_MODEL_READING.model, parts: meshes.map((mesh) => ({
          ...mesh, lit, textureName: mesh.textureName === null ? null : textureKey(mesh.textureName),
          order: 0, orderEnd: 0, alternate: false, scroll: null,
        })),
      });
    }
  } catch (e) {
    note(`grenade ${BOMB_MODEL_READING.model}: FLIB: ${e instanceof Error ? e.message : String(e)}`);
  }
  const { scorch, ...alpha } = GRENADE_BITMAPS;
  const bitmaps = {
    ...library(bytes, toc, 'ALPH_TXR.ZED', 'ALPH_PAL.ZED', Object.values(alpha), note),
    ...library(bytes, toc, 'EFFE_TXR.ZED', 'EFFE_PAL.ZED', [scorch], note),
  };
  let defaultMaterial = '';
  try {
    defaultMaterial = parseWorldRoot(Zar.parse(zdbMember(bytes, toc, `${stem}.ZED`))).defaultMaterial;
  } catch (e) {
    note(`grenade: DefaultMaterial: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { models, bitmaps, defaultMaterial, ...(chargeHulls ? { chargeHulls } : {}) };
}

/** The typed arrays of `GrenadeAssets`, for the worker's transfer list. */
export function grenadeTransferables(g: GrenadeAssets): Transferable[] {
  const out: Transferable[] = [];
  for (const mesh of g.models.flatMap((m) => m.parts)) {
    out.push(mesh.positions.buffer, mesh.uvs.buffer, mesh.colors.buffer, mesh.indices.buffer);
    if (mesh.normals) out.push(mesh.normals.buffer);
    if (mesh.faceNormals) out.push(mesh.faceNormals.buffer);
  }
  for (const rgba of Object.values(g.bitmaps)) out.push(rgba.data.buffer);
  return out;
}
