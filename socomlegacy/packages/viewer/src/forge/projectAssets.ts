import {
  contentAssetKey, CONTENT_ASSET_ID, diagnostic, FORGE_PROJECT_SOURCE, FORGE_PROJECT_ASSET_SCHEMA, FORGE_PROJECT_ASSET_VERSION, FORGE_PROJECT_PROPS,
  isProjectPackRef, PROJECT_PACK_REF, PROJECT_GEOMETRY_MODEL_FILE, PROJECT_GEOMETRY_MODEL_LEGACY_FILE, PROJECT_PROP_FILE, PROJECT_SOUND_FILE, PROJECT_TEXTURE_FILE,
  FORGE_PROJECT_GEOMETRY_MODELS, projectAssetStem, projectContentRef, projectPropPath, readForgeAsset, sha256Hex,
  type ContentRef, type Diagnostic, type ForgeAsset, type ForgeAssetSource, type PackRef, type ProjectEntry,
} from '@s2u/creator-contracts';
import { geometryModelGlbOf, projectGeometryModelPath, propPartsOf } from './projectModel';
import { projectTexturePath, textureOfForgeAsset, TEXTURE_IMAGE_BLOB, type TextureRgba } from './projectTexture';
import { projectSoundPath, soundReadable, soundSampleOf } from './projectSound';
import { readAssetDefinition, type AssetDefinition } from '../packs/content/assets';
import type { ForgeContentSource } from './page';

/**
 * A project's own props (phase 3 of "Forge: custom map projects and builds"; a browser adaptation with no original):
 * the files of the open project's `props/` folder (`@s2u/creator-contracts` `project.ts`), held by the page while the
 * project is open and answered for the reserved reference (`PROJECT_PACK_REF`) a piece gives them -- never installed,
 * never a pack. Only the build (`./build/compile`) copies them into the built map's pack.
 *
 * A definition is the pack member's format (`../packs/content/assets` `readAssetDefinition`, every check of it), its
 * `visual.member` a path from the project's root (`props/crate.glb`). Its `source` may be left out of a project's file:
 * the maker edits the model, so its SHA-256 is read off the bytes at each open, never trusted from the file.
 */
export interface ProjectAssets {
  /** The props that read, by id, in id order. */
  readonly ids: readonly string[];
  /**
   * Every file of the project's own -- `props/`, `textures/`, `sounds/` -- as the project holds them (what a save writes
   * back, and what the build copies).
   */
  readonly files: readonly ProjectEntry[];
  /** The textures of `textures/` (each its `.forgeasset`, `./projectTexture`), by name (the texture's name on a face), in name order. */
  readonly textures: readonly string[];
  /** A texture's `.forgeasset` by its name (case aside), or null. */
  texture(name: string): ForgeAsset | null;
  /** A texture's texels (row 0 the image's foot) and whether it is solid, read once while this project is open; null when it does not read. */
  textureRgba(name: string): Promise<{ rgba: TextureRgba; opaque: boolean } | null>;
  /** A texture's PNG as its `.forgeasset` keeps it (a picture to show, the build's pack member), or null. */
  texturePng(name: string): Uint8Array | null;
  /** The sounds of `sounds/` (each its `.forgeasset`, `./projectSound`), by name (`alarm.wav`), in name order. */
  readonly sounds: readonly string[];
  /** A sound's `.forgeasset` by its name (case aside), or null. */
  sound(name: string): ForgeAsset | null;
  /** A sound's sample as the engine plays it (VAG, made from its Opus once a page: `./projectSound` `soundSampleOf`), or null. */
  soundSample(name: string): Promise<Uint8Array | null>;
  /** The geometry models of `geometry/models/` (a `.glb` placed as map geometry), by file name, in name order. */
  readonly geometryModels: readonly string[];
  /** A prop's definition, or null. */
  asset(assetId: string): AssetDefinition | null;
  /** A file of the project's `props/` by its path from the project's root, or null. */
  member(path: string): Uint8Array | null;
  /** The file a `.forgeasset` of the project names as its import's (by the `.forgeasset`'s path), or null. */
  sourceOf(path: string): ForgeAssetSource | null;
  /**
   * Another asset of `kind` already filed under `name`'s plain file name (`projectAssetStem`: `brick.png` and `brick.jpg`
   * both `textures/brick.forgeasset`): that asset's name, or null (none, or `name` itself, case aside).
   */
  plainNameTaken(kind: 'texture' | 'sound' | 'geometry', name: string): string | null;
  /** Why a prop did not read (each an error naming its `props/<id>.json`). */
  readonly diagnostics: readonly Diagnostic[];
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The project's `props/` files read: each definition checked as a pack's is, its `source` the model's own digest. */
export async function projectAssets(files: readonly ProjectEntry[]): Promise<ProjectAssets> {
  const byPath = new Map(files.map((f) => [f.path, f.bytes] as const));
  const defs = new Map<string, AssetDefinition>();
  const diagnostics: Diagnostic[] = [];
  const invalid = (file: string, text: string): void => { diagnostics.push(diagnostic({ source: 'pack', severity: 'error', code: 'project.ASSET_INVALID', text, file, evidence: 'validation' })); };
  // A prop or a geometry model packed as its `.forgeasset` (`./projectModel`) is answered at its old paths: the prop's
  // glb, definition and shapes, the model's glb -- what placing, the Asset Inspector and the build read.
  const unpacked = new Map<string, Uint8Array>();
  const sources = new Map<string, ForgeAssetSource | null>();
  const definitions: { id: string; file: string; raw: unknown }[] = [];
  const geometryNames = new Set<string>();
  for (const f of files) {
    const prop = PROJECT_PROP_FILE.exec(f.path)?.[1];
    const geometry = PROJECT_GEOMETRY_MODEL_FILE.exec(f.path)?.[1];
    if (prop === undefined && geometry === undefined) continue;
    const read = readForgeAsset(f.bytes, f.path);
    if (Array.isArray(read)) { diagnostics.push(...read); continue; }
    sources.set(f.path, read.source);
    if (prop !== undefined) {
      const parts = propPartsOf(read);
      if (!parts) { invalid(f.path, `${f.path} holds no prop.`); continue; }
      unpacked.set(`props/${prop}.glb`, parts.glb);
      unpacked.set(`props/${prop}.json`, new TextEncoder().encode(`${JSON.stringify(parts.definition, null, 1)}\n`));
      if (parts.shapes) unpacked.set(`editor/shapes/${prop}.json`, new TextEncoder().encode(JSON.stringify(parts.shapes)));
      definitions.push({ id: prop, file: f.path, raw: parts.definition });
    } else {
      // Named by the name inside it (`wall.glb`), its file plain (`wall.forgeasset`) or an older one's (`wall.glb.forgeasset`).
      const glb = geometryModelGlbOf(read);
      if (!glb || !/\.glb$/i.test(read.name)) { invalid(f.path, `${f.path} holds no geometry model.`); continue; }
      unpacked.set(`${FORGE_PROJECT_GEOMETRY_MODELS}${read.name}`, glb);
      geometryNames.add(read.name);
    }
  }
  const bytesAt = (path: string): Uint8Array | undefined => byPath.get(path) ?? unpacked.get(path);
  for (const f of files) {
    const m = /^props\/([^/]+)\.json$/i.exec(f.path);
    if (!m || !CONTENT_ASSET_ID.test(m[1]!)) continue;
    let raw: unknown;
    try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(f.bytes)); } catch { raw = null; }
    definitions.push({ id: m[1]!, file: f.path, raw });
  }
  for (const { id, file, raw: given } of definitions) {
    if (defs.has(id)) continue;
    let raw = given;
    if (isObject(raw)) {
      const visual = isObject(raw['visual']) ? raw['visual']['member'] : undefined;
      const sourceMember = isObject(raw['source']) && typeof raw['source']['member'] === 'string' ? raw['source']['member'] : visual;
      const bytes = typeof sourceMember === 'string' ? bytesAt(sourceMember) : undefined;
      if (typeof sourceMember === 'string' && bytes) raw = { ...raw, source: { member: sourceMember, sha256: await sha256Hex(bytes) } };
    }
    const read = readAssetDefinition(raw, projectContentRef(id));
    if (Array.isArray(read)) { for (const d of read) diagnostics.push({ ...d, file }); continue; }
    if (!bytesAt(read.visual.member)) {
      diagnostics.push(diagnostic({ source: 'pack', severity: 'error', code: 'asset.ASSET_INVALID', text: `The definition's model ${read.visual.member} is not in the project.`, file, field: 'visual.member', evidence: 'validation' }));
      continue;
    }
    defs.set(id, read);
  }
  const ids = [...defs.keys()].sort();
  const named = (re: RegExp): string[] => files.flatMap((f) => { const m = re.exec(f.path); return m ? [m[1]!] : []; }).sort();
  // The textures and sounds: each `.forgeasset` read (its header and its blobs' places; a texture's PNG inflated only
  // when first asked for, a sound's sample joined into the bank as it is).
  const readKind = (re: RegExp, kind: 'texture' | 'sound', ok: (a: ForgeAsset) => boolean): Map<string, ForgeAsset> => {
    const out = new Map<string, ForgeAsset>();
    for (const f of files) {
      const m = re.exec(f.path);
      if (!m) continue;
      const read = readForgeAsset(f.bytes, f.path);
      if (Array.isArray(read)) { diagnostics.push(...read); continue; }
      if (read.kind !== kind || !ok(read)) {
        diagnostics.push(diagnostic({ source: 'pack', severity: 'error', code: 'project.ASSET_INVALID', text: `${f.path} holds no ${kind}.`, file: f.path, evidence: 'validation' }));
        continue;
      }
      // Named by the name inside it (`brick.jpg`, what faces and the bank name it by), not its file's (`brick.forgeasset`).
      out.set(read.name, read);
      sources.set(f.path, read.source);
    }
    return out;
  };
  const byName = (all: Map<string, ForgeAsset>): ((name: string) => ForgeAsset | null) => {
    const lower = new Map([...all.keys()].map((n) => [n.toLowerCase(), n] as const));
    return (name) => all.get(name) ?? all.get(lower.get(name.toLowerCase()) ?? '') ?? null;
  };
  const textures = readKind(PROJECT_TEXTURE_FILE, 'texture', (a) => !!a.blob(TEXTURE_IMAGE_BLOB));
  const sounds = readKind(PROJECT_SOUND_FILE, 'sound', soundReadable);
  const textureOf = byName(textures), soundOf = byName(sounds);
  const texels = new Map<string, Promise<{ rgba: TextureRgba; opaque: boolean } | null>>();
  return {
    ids,
    textures: [...textures.keys()].sort(),
    texture: textureOf,
    textureRgba: (name) => {
      const a = textureOf(name);
      if (!a) return Promise.resolve(null);
      let got = texels.get(a.name);
      if (!got) texels.set(a.name, got = textureOfForgeAsset(a));
      return got;
    },
    texturePng: (name) => textureOf(name)?.blob(TEXTURE_IMAGE_BLOB)?.bytes.slice() ?? null,
    sounds: [...sounds.keys()].sort(),
    sound: soundOf,
    soundSample: async (name) => { const a = soundOf(name); return a ? (await soundSampleOf(a))?.slice() ?? null : null; },
    geometryModels: [...new Set([...geometryNames, ...named(PROJECT_GEOMETRY_MODEL_LEGACY_FILE)])].sort(),
    files: [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
    asset: (assetId) => defs.get(assetId) ?? null,
    member: (path) => bytesAt(path)?.slice() ?? null,
    sourceOf: (path) => sources.get(path) ?? null,
    plainNameTaken: (kind, name) => {
      const all = kind === 'texture' ? textures.keys() : kind === 'sound' ? sounds.keys() : geometryNames.values();
      const stem = projectAssetStem(name).toLowerCase();
      for (const n of all) if (n.toLowerCase() !== name.toLowerCase() && projectAssetStem(n).toLowerCase() === stem) return n;
      return null;
    },
    diagnostics,
  };
}

/**
 * An older project's `.forgeasset` files renamed to their plain names (`textures/brick.jpg.forgeasset` to
 * `textures/brick.forgeasset`; the Forge's owner (crispy, OT.R112), 2026-12-19: "I just want to see
 * filename.forgeasset"), each by the name inside it, written back on the next save. One whose plain name another file
 * already holds keeps its name (`kept`); it still reads, by the name inside it.
 */
export function renameProjectAssetFiles(files: readonly ProjectEntry[]): { files: ProjectEntry[]; renamed: string[]; kept: string[] } {
  const renamed: string[] = [], kept: string[] = [];
  const taken = new Set(files.map((f) => f.path.toLowerCase()));
  const out = files.map((f) => {
    const plain = PROJECT_TEXTURE_FILE.test(f.path) ? projectTexturePath : PROJECT_SOUND_FILE.test(f.path) ? projectSoundPath
      : PROJECT_GEOMETRY_MODEL_FILE.test(f.path) ? projectGeometryModelPath : null;
    if (!plain) return f;
    const read = readForgeAsset(f.bytes, f.path);
    if (Array.isArray(read)) return f;
    const to = plain(read.name);
    if (to === f.path) return f;
    if (taken.has(to.toLowerCase())) { kept.push(read.name); return f; }
    taken.delete(f.path.toLowerCase()); taken.add(to.toLowerCase());
    renamed.push(read.name);
    return { path: to, bytes: f.bytes };
  });
  return { files: out, renamed, kept };
}

/** The layout key a project prop's piece carries (`contentAssetKey` of its reference). */
export const projectAssetKey = (assetId: string): string => contentAssetKey(projectContentRef(assetId));
const KEY_PREFIX = projectAssetKey('x').slice(0, -1);
/** The project prop a layout key names, or null (a disc id, another pack's key). */
export function projectRefOfKey(asset: string): ContentRef | null {
  if (!asset.startsWith(KEY_PREFIX)) return null;
  const id = asset.slice(KEY_PREFIX.length);
  return CONTENT_ASSET_ID.test(id) ? projectContentRef(id) : null;
}

/**
 * The page's content source with the open project's props in front of it: the reserved reference answered from
 * `now()`'s props (null while no project is open), every other reference passed to `base` unchanged -- and every other
 * member of `base` (a registry source's `refresh`, `availablePacks`...) passed through as it is.
 */
export function withProjectAssets<T extends ForgeContentSource>(base: T, now: () => ProjectAssets | null): T {
  const own = {
    asset(ref: ContentRef): AssetDefinition | null {
      if (ref && ref.pack && isProjectPackRef(ref.pack)) return now()?.asset(ref.assetId) ?? null;
      return base.asset(ref);
    },
    member(pack: PackRef, path: string): Uint8Array | null | Promise<Uint8Array | null> {
      if (pack && isProjectPackRef(pack)) return now()?.member(path) ?? null;
      return base.member(pack, path);
    },
    map(ref: ContentRef): unknown {
      if (ref && ref.pack && isProjectPackRef(ref.pack)) return null;            // a project holds props, no map
      return base.map(ref);
    },
    ready(packs: PackRef | readonly PackRef[]): Promise<void> {
      const list = (Array.isArray(packs) ? packs as readonly PackRef[] : [packs as PackRef]).filter((p) => !isProjectPackRef(p));
      return base.ready && list.length ? base.ready(list) : Promise.resolve();
    },
  };
  // A target of its own, not `base`: a frozen source (`NO_CONTENT_SOURCE`) holds its members fixed, and a proxy over it
  // may not answer them with others (the runtime refuses: every `asset` read threw).
  return new Proxy(Object.create(null) as T, {
    get(_target, key) {
      if (key in own) return own[key as keyof typeof own];
      const v = Reflect.get(base, key) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(base) : v;
    },
    has: (_target, key) => key in own || key in base,
  });
}

/** The packs a page holds, with the project's reserved reference beside them while a project with props is open. */
export const withProjectPack = (held: readonly PackRef[], assets: ProjectAssets | null): PackRef[] =>
  assets ? [...held, { ...PROJECT_PACK_REF }] : [...held];

/** A prop id from a model's file name: its stem in the id's characters (`CONTENT_ASSET_ID`), else `prop`. */
export const propIdOfFile = (fileName: string): string =>
  (fileName.replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^[._-]+|[._-]+$/g, '').slice(0, 64)) || 'prop';

/** The smallest extent, in metres, an imported prop's box hull keeps: under it that side is widened (`IMPORT_HULL_THIN_METRES_ADAPTATION`). */
export const IMPORT_HULL_MIN_METRES_ADAPTATION = 1e-3;

/**
 * The thickness, in metres, a flat imported prop's box hull is given about its plane (a fence panel, a sign): a browser
 * adaptation with no original (the disc's props come with their own hulls), so a player stops at it rather than running
 * through a box with no inside. The Forge's owner (crispy, OT.R112), 2026-12-17: "Add thin box".
 */
export const IMPORT_HULL_THIN_METRES_ADAPTATION = 0.1;

/**
 * A definition for a model dropped into the project (`props/<id>.glb`): its bounds as read off the model (metres, +Y
 * up -- glTF's own), solid by one box hull over those bounds (a flat side widened about its plane to
 * `IMPORT_HULL_THIN_METRES_ADAPTATION`), or visual only when not solid. The maker may
 * replace the hull with their own convex parts in the file afterwards; the open reads whatever the file says.
 */
export function importedPropDefinition(assetId: string, bounds: { min: readonly number[]; max: readonly number[] }, solid = true, hull?: { vertices: number[][]; faces: number[][] } | null, material?: number | null): string {
  const [x0, y0, z0] = bounds.min as [number, number, number], [x1, y1, z1] = bounds.max as [number, number, number];
  const r = (v: number): number => Math.round(v * 1e6) / 1e6 + 0;
  // A side thinner than the least a hull keeps is widened about its middle: the bounds stay as drawn.
  const side = (lo: number, hi: number): [number, number] => {
    if (hi - lo >= IMPORT_HULL_MIN_METRES_ADAPTATION) return [lo, hi];
    const mid = (lo + hi) / 2;
    return [mid - IMPORT_HULL_THIN_METRES_ADAPTATION / 2, mid + IMPORT_HULL_THIN_METRES_ADAPTATION / 2];
  };
  const [[hx0, hx1], [hy0, hy1], [hz0, hz1]] = [side(x0, x1), side(y0, y1), side(z0, z1)];
  const v = [[hx0, hy0, hz0], [hx1, hy0, hz0], [hx1, hy0, hz1], [hx0, hy0, hz1], [hx0, hy1, hz0], [hx1, hy1, hz0], [hx1, hy1, hz1], [hx0, hy1, hz1]].map((p) => p.map(r));
  // Each face counterclockwise seen from outside (its Newell normal outward): bottom, top, -z, +z, -x, +x.
  const faces = [[0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [3, 2, 6, 7], [0, 3, 7, 4], [1, 5, 6, 2]];
  const glb = `${FORGE_PROJECT_PROPS}${assetId}.glb`;
  const def = {
    schema: FORGE_PROJECT_ASSET_SCHEMA, version: FORGE_PROJECT_ASSET_VERSION, assetId, kind: 'prop', units: 'metre', up: '+Y', transformsBaked: true,
    visual: { member: glb },
    boundsMetres: { min: [x0, y0, z0].map(r), max: [x1, y1, z1].map(r) },
    // Its own convex shape where its import window chose one (`./modelImport` `modelConvexHull`), else the box.
    // Its surface (`AssetCollision.material`) only where its window chose one: else material 0, as before.
    collision: solid
      ? { intent: 'convex', hulls: [hull ?? { vertices: v, faces }], frame: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], ...(material != null ? { material } : {}) }
      : { intent: 'none' },
  };
  return `${JSON.stringify(def, null, 1)}\n`;
}
export { projectPropPath };

/**
 * The texture source a project's own image is chosen and lent from (`texture.<source>:<name>` asset ids, the page's
 * `lendInto`): no disc archive's stem starts with an underscore, so it is never a map's.
 */
export const PROJECT_TEXTURE_SOURCE = FORGE_PROJECT_SOURCE;
/** A project texture's tile id, and its file name back from one (null for a disc map's). */
export const projectTextureId = (file: string): string => `texture.${PROJECT_TEXTURE_SOURCE}:${file}`;
export const projectTextureOfId = (id: string): string | null => (id.startsWith(`texture.${PROJECT_TEXTURE_SOURCE}:`) ? id.slice(`texture.${PROJECT_TEXTURE_SOURCE}:`.length) : null);
/** A project sound's tile id (`sound._project:<file>`), and its file name back from one. */
export const projectSoundId = (file: string): string => `sound.${PROJECT_TEXTURE_SOURCE}:${file}`;
export const projectSoundOfId = (id: string): string | null => (id.startsWith(`sound.${PROJECT_TEXTURE_SOURCE}:`) ? id.slice(`sound.${PROJECT_TEXTURE_SOURCE}:`.length) : null);
/** A dropped file's name in a texture's or a sound's characters, its extension kept, lower case. */
export const mediaFileName = (fileName: string): string => {
  const dot = fileName.lastIndexOf('.');
  const ext = dot > 0 ? fileName.slice(dot).toLowerCase() : '';
  const stem = (dot > 0 ? fileName.slice(0, dot) : fileName).replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^[._-]+|[._-]+$/g, '').slice(0, 64) || 'file';
  return `${stem}${ext}`.toLowerCase();
};
/** The image types a project texture takes, and the sound types a project sound takes, by extension. */
export const TEXTURE_TYPES: Readonly<Record<string, string>> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
export const SOUND_TYPES: Readonly<Record<string, string>> = { '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg' };
export const mediaType = (file: string, types: Readonly<Record<string, string>>): string => types[file.slice(file.lastIndexOf('.')).toLowerCase()] ?? 'application/octet-stream';

/**
 * A project image decoded to the world's texture table's form (`@s2u/gs` `Rgba`): its rows turned over, as the disc's
 * decode gives row 0 at GL's V = 0 (the image's foot; `../world` `FLIP_Y`), and whether any texel is not solid. The
 * browser's own image decode (`createImageBitmap`); null when it is not an image this browser reads.
 */
export async function decodeImageRgba(bytes: Uint8Array, type: string): Promise<{ rgba: { width: number; height: number; data: Uint8ClampedArray }; opaque: boolean } | null> {
  try {
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type }));
    const { width, height } = bitmap;
    const canvas = new OffscreenCanvas(width, height);
    const g = canvas.getContext('2d');
    if (!g) return null;
    g.drawImage(bitmap, 0, 0);
    bitmap.close();
    const top = g.getImageData(0, 0, width, height).data;
    const data = new Uint8ClampedArray(top.length);
    const row = width * 4;
    for (let y = 0; y < height; y++) data.set(top.subarray((height - 1 - y) * row, (height - y) * row), y * row);
    let opaque = true;
    for (let i = 3; i < data.length; i += 4) if (data[i]! < 255) { opaque = false; break; }
    return { rgba: { width, height, data }, opaque };
  } catch { return null; }
}
