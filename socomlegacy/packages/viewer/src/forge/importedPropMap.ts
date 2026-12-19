import type { LoadedMap } from '../loadMap';
import { CONTENT_METRES_PER_UNIT_ADAPTATION } from '../packs/content/collision';
import { glbGeometry, glbImages, glbMaterialAlpha } from './geometry/glbGeometry';
import { alphaOfPixels, GLTF_ALPHA_DEFAULT, materialTextureFlags, type ImageAlpha, type MaterialAlpha } from './importAlpha';
import { compileMesh } from './geometry/worldMesh';
import { blankLibraryMap } from './matchMap';

/**
 * An imported prop as a map of its own, for the disc props' builder (`./pieces` `PieceLibrary.modelOf`; a browser
 * adaptation, FG.R2 -- the disc has no imported prop). The Forge's owner (crispy, OT.R112), 2026-12-17: "I wanted imported
 * props/geometry to work exactly how native disc map props/geometry works". So its GLB becomes the world's own draws
 * (`./geometry/glbGeometry`, then `./geometry/worldMesh` `compileMesh`, as an imported geometry model's faces do) and is
 * drawn through the world's shader as a disc prop is: vertex colour (1.0 the texel unchanged) times the texel, clamped as the
 * GS clamps, fogged, under the frame's brighten and the night vision's lane -- and unlit (`newStyleSlot`), as the game draws
 * a node with no `m_dynamic_light` / `m_dynamic_motion` (`../lighting`). A model's emissive has no place in that shader,
 * as no disc prop has one, and is not drawn.
 */

/** The decoder an image goes through (`./projectAssets` `decodeImageRgba` on the page; a test's own). */
export type PropImageDecode = (bytes: Uint8Array, mime: string) => Promise<{ rgba: { width: number; height: number; data: ArrayLike<number> }; opaque: boolean } | null>;

/**
 * The texture name prop `key`'s image `index` is drawn under, worn by its material `material`: its own, so no two props'
 * images (nor a map's) meet, and one image worn by two materials of different alpha (`../importAlpha`) draws as each says.
 */
export const importedPropTexture = (key: string, index: number, material = 0): string => `prop:${key.toLowerCase()}#${index}@${material}`;

/** The bytes' own mark (FNV-1a, hex): a re-imported prop's new GLB is a new template, never the old one drawn again. */
export function bytesMark(bytes: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i]!, 0x01000193);
  return `${bytes.length.toString(16)}.${(h >>> 0).toString(16)}`;
}

/** Prop `key`'s map (its draws in game units, its images as its textures), or null when the GLB will not read (`why` told the reason). */
export async function importedPropMap(bytes: Uint8Array, key: string, decode: PropImageDecode, why?: (reason: string) => void): Promise<LoadedMap | null> {
  const refuse = (e: unknown): null => { why?.(e instanceof Error ? e.message : String(e)); return null; };
  let images;
  try { images = glbImages(bytes); } catch (e) { return refuse(e); }
  const map = blankLibraryMap(`prop:${key}`, 1);
  let alpha: MaterialAlpha[];
  try { alpha = glbMaterialAlpha(bytes); } catch (e) { return refuse(e); }
  const decoded = new Map<number, { rgba: LoadedMap['textures'][string]; alpha: ImageAlpha }>();
  for (const im of images) {
    const img = await decode(im.bytes, im.mime).catch(() => null);
    if (!img) continue;
    decoded.set(im.index, { rgba: img.rgba as LoadedMap['textures'][string], alpha: alphaOfPixels(img.rgba.data) });
  }
  // Each (image, material) a texture of its own, its flags its material's glTF alpha (`../importAlpha`): bilinear.
  const textureOf = (i: number, m: number): string | null => {
    const d = decoded.get(i);
    if (!d) return null;
    const name = importedPropTexture(key, i, m);
    if (!map.textures[name]) {
      map.textures[name] = d.rgba;
      map.textureFlags[name] = materialTextureFlags(alpha[m] ?? GLTF_ALPHA_DEFAULT, d.alpha) as LoadedMap['textureFlags'][string];
    }
    return name;
  };
  let mesh;
  try {
    mesh = glbGeometry(bytes, { unitsPerMetre: 1 / CONTENT_METRES_PER_UNIT_ADAPTATION, textureOf }).mesh;
  } catch (e) { return refuse(e); }
  try { return { ...map, name: key, world: compileMesh(mesh) }; } catch (e) { return refuse(e); }
}
