import {
  PROJECT_GEOMETRY_MODEL_FILE, PROJECT_GEOMETRY_MODEL_LEGACY_FILE, PROJECT_MODEL_GLB_BLOB, PROJECT_PROP_FILE, projectAssetStem, readForgeAsset, writeForgeAsset,
  type ForgeAsset, type ForgeAssetJson, type ForgeAssetSource, type ProjectEntry,
} from '@s2u/creator-contracts';
import { forgeAssetSourceOf } from './projectTexture';

/**
 * A project's props and geometry models as their `.forgeasset`s (`@s2u/creator-contracts` `forgeAsset.ts`; a browser
 * adaptation with no original). The Forge's owner (crispy, OT.R112), 2026-12-19: "All assets we import must save as a
 * .forgeasset file", and of what a model keeps inside: "Keep the glb".
 *
 *   props/<id>.forgeasset                  kind `prop`: blob `glb` (`model/gltf-binary`, the model with its import's
 *                                          settings baked in, as the engine reads it); data `definition` (the pack
 *                                          member's asset definition, its `visual.member` `props/<id>.glb`) and, where
 *                                          the Asset Inspector set them, `shapes` (its collision shapes' settings)
 *   geometry/models/<name>.forgeasset  kind `geometry-model`: blob `glb` (its name, `wall.glb`, inside it)
 *
 * The rest of the editor -- placing, the Asset Inspector, re-import, the build -- still reads a prop by its old paths
 * (`props/<id>.glb`, `props/<id>.json`, `editor/shapes/<id>.json`) and a geometry model by `geometry/models/<name>.glb`:
 * `./projectAssets` answers them from the `.forgeasset`. A change is written as those loose files and packed again here
 * (`packModelFiles`), so a project holds only the `.forgeasset`s.
 */

/** A prop's or a geometry model's glb in its `.forgeasset`. */
export const MODEL_GLB_BLOB = PROJECT_MODEL_GLB_BLOB;
const GLB_TYPE = 'model/gltf-binary';

/** A prop's file in the project: `props/<id>.forgeasset`. */
export const projectPropAssetPath = (id: string): string => `props/${id}.forgeasset`;
/** A geometry model's file in the project: `geometry/models/<name>.forgeasset`, its name its glb's (`wall.glb`). */
export const projectGeometryModelPath = (name: string): string => `geometry/models/${projectAssetStem(name)}.forgeasset`;

/** A prop's parts as the editor reads them. */
export interface PropParts { glb: Uint8Array; definition: Record<string, unknown>; shapes: unknown[] | null }

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
/** Shapes kept only where one is set: an empty list, or one of no shape, is none. */
const someShapes = (v: unknown): unknown[] | null => (Array.isArray(v) && v.some((x) => x !== null) ? v : null);

/** A prop's `.forgeasset`: its glb, its definition (its model named `props/<id>.glb`, no `source`: read off the glb), its shapes. */
export async function propForgeAsset(input: { id: string; glb: Uint8Array; definition: Record<string, unknown>; shapes?: unknown[] | null; source?: ForgeAssetSource | null }): Promise<Uint8Array> {
  const { source: _drop, ...rest } = input.definition;
  const definition = { ...rest, visual: { ...(isObject(rest['visual']) ? rest['visual'] : {}), member: `props/${input.id}.glb` } };
  const shapes = someShapes(input.shapes);
  return writeForgeAsset({
    kind: 'prop', name: input.id, source: input.source ?? null,
    data: { definition, ...(shapes ? { shapes } : {}) } as ForgeAssetJson,
    blobs: [{ name: MODEL_GLB_BLOB, type: GLB_TYPE, bytes: input.glb }],
  });
}

/** A geometry model's `.forgeasset`: its glb. */
export async function geometryModelForgeAsset(input: { name: string; glb: Uint8Array; source?: ForgeAssetSource | null }): Promise<Uint8Array> {
  return writeForgeAsset({ kind: 'geometry-model', name: input.name, source: input.source ?? null, blobs: [{ name: MODEL_GLB_BLOB, type: GLB_TYPE, bytes: input.glb }] });
}

/** A prop `.forgeasset`'s parts, or null when it holds no prop. */
export function propPartsOf(asset: ForgeAsset): PropParts | null {
  const glb = asset.kind === 'prop' ? asset.blob(MODEL_GLB_BLOB) : null;
  const definition = asset.data['definition'];
  if (!glb || !isObject(definition)) return null;
  return { glb: glb.bytes, definition, shapes: someShapes(asset.data['shapes']) };
}
/** A geometry model `.forgeasset`'s glb, or null when it holds none. */
export const geometryModelGlbOf = (asset: ForgeAsset): Uint8Array | null => (asset.kind === 'geometry-model' ? asset.blob(MODEL_GLB_BLOB)?.bytes ?? null : null);

const LOOSE_DEFINITION = /^props\/([A-Za-z0-9_.-]{1,64})\.json$/i;
const LOOSE_GLB = /^props\/([A-Za-z0-9_.-]{1,64})\.glb$/i;
const shapesPath = (id: string): string => `editor/shapes/${id}.json`;
const fileName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const parse = (bytes: Uint8Array): unknown => { try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { return undefined; } };
const read = (bytes: Uint8Array | undefined): ForgeAsset | null => { if (!bytes) return null; const r = readForgeAsset(bytes); return Array.isArray(r) ? null : r; };

/**
 * A project's loose model files packed into their `.forgeasset`s: an older project's (`props/<id>.json` with the glb it
 * names and its `editor/shapes/<id>.json`; `geometry/models/<name>.glb`), and what the editor writes when it changes one
 * -- a new definition, glb or shapes over a prop already packed takes that part's place and keeps the rest, its source
 * among them. `sources` names the file an import came from (by prop id, or by geometry model name); without one a new
 * asset names its loose glb. A definition that does not read, or names no model, is kept as it is and named in `failed`.
 */
export async function packModelFiles(
  files: readonly ProjectEntry[],
  sources: ReadonlyMap<string, ForgeAssetSource> = new Map(),
): Promise<{ files: ProjectEntry[]; converted: string[]; failed: string[] }> {
  const byPath = new Map(files.map((f) => [f.path, f.bytes] as const));
  const used = new Set<string>();
  const made = new Map<string, Uint8Array>();
  const converted: string[] = [], failed: string[] = [];
  const packedOf = (id: string): { asset: ForgeAsset; parts: PropParts } | null => {
    const asset = read(byPath.get(projectPropAssetPath(id)));
    const parts = asset ? propPartsOf(asset) : null;
    return asset && parts ? { asset, parts } : null;
  };
  const shapesOf = (id: string, kept: unknown[] | null): unknown[] | null => {
    const b = byPath.get(shapesPath(id));
    return b ? someShapes(parse(b)) : kept;
  };
  // Props: each loose definition, or a loose glb over a prop already packed.
  const ids = new Set<string>();
  for (const f of files) {
    const def = LOOSE_DEFINITION.exec(f.path)?.[1];
    if (def) ids.add(def);
    const glb = LOOSE_GLB.exec(f.path)?.[1];
    if (glb && byPath.has(projectPropAssetPath(glb))) ids.add(glb);
    const shapes = /^editor\/shapes\/([A-Za-z0-9_.-]{1,64})\.json$/i.exec(f.path)?.[1];
    if (shapes && byPath.has(projectPropAssetPath(shapes))) ids.add(shapes);
  }
  for (const id of [...ids].sort()) {
    const base = packedOf(id);
    const defBytes = byPath.get(`props/${id}.json`);
    const raw = defBytes ? parse(defBytes) : base?.parts.definition;
    if (!isObject(raw)) { failed.push(id); continue; }
    const visual = isObject(raw['visual']) && typeof raw['visual']['member'] === 'string' ? raw['visual']['member'] : `props/${id}.glb`;
    const looseGlb = byPath.get(visual) ?? byPath.get(`props/${id}.glb`);
    const glb = looseGlb ?? base?.parts.glb;
    if (!glb) { failed.push(id); continue; }
    const source = sources.get(id) ?? base?.asset.source ?? await forgeAssetSourceOf(fileName(byPath.has(visual) ? visual : `props/${id}.glb`), glb);
    made.set(projectPropAssetPath(id), await propForgeAsset({ id, glb, definition: raw, shapes: shapesOf(id, base?.parts.shapes ?? null), source }));
    for (const p of [`props/${id}.json`, `props/${id}.glb`, visual, shapesPath(id), projectPropAssetPath(id)]) used.add(p);
    converted.push(id);
  }
  // Geometry models: each loose glb.
  for (const f of files) {
    const name = PROJECT_GEOMETRY_MODEL_LEGACY_FILE.exec(f.path)?.[1];
    if (!name || !PROJECT_GEOMETRY_MODEL_FILE.test(projectGeometryModelPath(name))) continue;
    const path = projectGeometryModelPath(name);
    const kept = read(byPath.get(path));
    const source = sources.get(name) ?? kept?.source ?? await forgeAssetSourceOf(name, f.bytes);
    made.set(path, await geometryModelForgeAsset({ name, glb: f.bytes, source }));
    used.add(f.path); used.add(path);
    converted.push(name);
  }
  if (!made.size) return { files: [...files], converted, failed };
  return { files: [...files.filter((f) => !used.has(f.path)), ...[...made].map(([path, bytes]) => ({ path, bytes }))], converted, failed };
}
