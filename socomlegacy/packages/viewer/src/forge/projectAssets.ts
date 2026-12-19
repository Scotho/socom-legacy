import {
  contentAssetKey, CONTENT_ASSET_ID, diagnostic, FORGE_PROJECT_SOURCE, FORGE_PROJECT_ASSET_SCHEMA, FORGE_PROJECT_ASSET_VERSION, FORGE_PROJECT_PROPS,
  isProjectPackRef, PROJECT_PACK_REF, PROJECT_GEOMETRY_MODEL_FILE, PROJECT_SOUND_FILE, PROJECT_TEXTURE_FILE, projectContentRef, projectPropPath, sha256Hex,
  type ContentRef, type Diagnostic, type PackRef, type ProjectEntry,
} from '@s2u/creator-contracts';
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
  /** The images of `textures/`, by file name (the texture's name on a face), in name order. */
  readonly textures: readonly string[];
  /** The sounds of `sounds/`, by file name, in name order. */
  readonly sounds: readonly string[];
  /** The geometry models of `geometry/models/` (a `.glb` placed as map geometry), by file name, in name order. */
  readonly geometryModels: readonly string[];
  /** A prop's definition, or null. */
  asset(assetId: string): AssetDefinition | null;
  /** A file of the project's `props/` by its path from the project's root, or null. */
  member(path: string): Uint8Array | null;
  /** Why a prop did not read (each an error naming its `props/<id>.json`). */
  readonly diagnostics: readonly Diagnostic[];
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The project's `props/` files read: each definition checked as a pack's is, its `source` the model's own digest. */
export async function projectAssets(files: readonly ProjectEntry[]): Promise<ProjectAssets> {
  const byPath = new Map(files.map((f) => [f.path, f.bytes] as const));
  const defs = new Map<string, AssetDefinition>();
  const diagnostics: Diagnostic[] = [];
  for (const f of files) {
    const m = /^props\/([^/]+)\.json$/i.exec(f.path);
    if (!m || !CONTENT_ASSET_ID.test(m[1]!)) continue;
    const id = m[1]!;
    let raw: unknown;
    try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(f.bytes)); } catch { raw = null; }
    if (isObject(raw)) {
      const visual = isObject(raw['visual']) ? raw['visual']['member'] : undefined;
      const sourceMember = isObject(raw['source']) && typeof raw['source']['member'] === 'string' ? raw['source']['member'] : visual;
      const bytes = typeof sourceMember === 'string' ? byPath.get(sourceMember) : undefined;
      if (typeof sourceMember === 'string' && bytes) raw = { ...raw, source: { member: sourceMember, sha256: await sha256Hex(bytes) } };
    }
    const read = readAssetDefinition(raw, projectContentRef(id));
    if (Array.isArray(read)) { for (const d of read) diagnostics.push({ ...d, file: f.path }); continue; }
    if (!byPath.has(read.visual.member)) {
      diagnostics.push(diagnostic({ source: 'pack', severity: 'error', code: 'asset.ASSET_INVALID', text: `The definition's model ${read.visual.member} is not in the project.`, file: f.path, field: 'visual.member', evidence: 'validation' }));
      continue;
    }
    defs.set(id, read);
  }
  const ids = [...defs.keys()].sort();
  const named = (re: RegExp): string[] => files.flatMap((f) => { const m = re.exec(f.path); return m ? [m[1]!] : []; }).sort();
  return {
    ids,
    textures: named(PROJECT_TEXTURE_FILE),
    sounds: named(PROJECT_SOUND_FILE),
    geometryModels: named(PROJECT_GEOMETRY_MODEL_FILE),
    files: [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
    asset: (assetId) => defs.get(assetId) ?? null,
    member: (path) => byPath.get(path)?.slice() ?? null,
    diagnostics,
  };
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
