import type { LoadedMap } from '../../loadMap';

/**
 * A Forge build's look laid on its authored map (phase 2 and 3 of "Forge: custom map projects and builds"; a browser
 * adaptation, no original): `loadContentMap` gives the regions' grey draw; a build's map draws its world from its visual
 * member (`../../forge/build/glb`), its textures by name from the library's table, and a face's image the library does
 * not hold is the pack's own (`textures/<name>`, or `<name>.png` for an image that was not a PNG in the project), lent to
 * the map's table as the editor lent it.
 *
 * One helper for every place a built map opens -- the Forge (`../../forge/page` `loadContentWorld`) and the test room
 * (`../../testroomContent`), which MODS opens a custom map in -- so neither draws it without its look (the owner,
 * 2026-12-16: an exported map opened from MODS had "the textures all gone": the test room drew only the regions' grey).
 * The map's tables are copied before an image is added: the library's own (shared with its disc map) are never written.
 * Any other GLB (not a build's draws) leaves the map as the load gave it.
 */
export type BuiltVisualMember = (path: string) => Uint8Array | null | undefined | Promise<Uint8Array | null | undefined>;
export type BuiltVisualDecode = (bytes: Uint8Array, type: string) => Promise<{ rgba: { width: number; height: number; data: Uint8ClampedArray }; opaque: boolean } | null>;

type WithVisual = LoadedMap & { content?: { visual?: { member: string } | null } };

export async function applyBuiltVisual(map: LoadedMap, member: BuiltVisualMember, decode?: BuiltVisualDecode): Promise<LoadedMap> {
  const visual = (map as WithVisual).content?.visual;
  if (!visual) return map;
  const read = async (path: string): Promise<Uint8Array | null> => (await Promise.resolve(member(path)).catch(() => null)) ?? null;
  const bytes = await read(visual.member);
  if (!bytes) return map;
  const { worldOfGlb } = await import('../../forge/build/glb');
  let world: LoadedMap['world'];
  try { world = worldOfGlb(bytes, map.metersPerUnit); } catch { return map; }   // not a Forge build's draws
  const out: LoadedMap = { ...map, world, textures: { ...map.textures }, textureFlags: { ...map.textureFlags } };
  const wanted = [...new Set(world.flatMap((d) => (d.textureName && !out.textures[d.textureName] ? [d.textureName] : [])))];
  if (!wanted.length) return out;
  for (const name of wanted) {
    const img = await readBuiltImage(member, name, decode);
    if (!img) continue;
    out.textures[name] = img.rgba as LoadedMap['textures'][string];
    // Solid, a cutout where its alpha is a switch, a blend where it ramps (`../../forge/importAlpha` `imageTextureFlags`).
    const { alphaOfPixels, imageTextureFlags } = await import('../../forge/importAlpha');
    out.textureFlags[name] = imageTextureFlags(alphaOfPixels(img.rgba.data)) as LoadedMap['textureFlags'][string];
  }
  return out;
}

/**
 * One image of a build's pack by its name (a face's, or Map Settings' loading picture -- the Forge's owner (crispy, OT.R112), 2026-12-17):
 * the PNG as shipped, `textures/<name>`, or `textures/<name>.png` for an image that was not a PNG in the project; the
 * pack keeps a project image's name lower case (`../../forge/build/compile` `ownMembers`), so a name in its own case is
 * looked for lower case too. Decoded, or null where the pack holds none that decodes.
 */
export async function readBuiltImage(member: BuiltVisualMember, name: string, decode?: BuiltVisualDecode): ReturnType<BuiltVisualDecode> {
  const read = async (path: string): Promise<Uint8Array | null> => (await Promise.resolve(member(path)).catch(() => null)) ?? null;
  const { decodeImageRgba, mediaType, TEXTURE_TYPES } = await import('../../forge/projectAssets');
  const decodeWith = decode ?? decodeImageRgba;
  for (const n of name === name.toLowerCase() ? [name] : [name, name.toLowerCase()]) {
    const asIs = await read(`textures/${n}`);
    const own = asIs ?? await read(`textures/${n}.png`);
    if (own) return decodeWith(own, asIs ? mediaType(n, TEXTURE_TYPES) : 'image/png');
  }
  return null;
}
