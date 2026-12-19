import { Vector3 } from 'three';
import { ConvexHull } from 'three/addons/math/ConvexHull.js';
import { checkHull, GEOMETRY_CHECK_BUDGET_ADAPTATION } from '@s2u/creator-contracts';
import { CONTENT_METRES_PER_UNIT_ADAPTATION } from '../packs/content/collision';
import { ASSET_FACE_POINTS_MAX } from '../packs/content/assets';
import { editGlb, flipGlbFaces, GLB_WELD_DEFAULT, glbAssetExtras, type GlbBounds, type GlbSummary, type GltfJson } from './geometry/glbGeometry';
import { propIdOfFile } from './projectAssets';

/**
 * The 3D Model import window's settings (the Forge's owner (crispy, OT.R112), 2026-12-17: "When we import a mesh
 * (prop/geometry), it should open an import window that has bunch of properties", the first set: import as, name, scale
 * and the file's units, up axis, pivot, collision, textures; the next batch, 2026-12-17: rotate, flip faces, double sided,
 * weld distance, surface, Re-import; then: the 3D preview, convex hull, texture names, vertex colours). A browser adaptation with no original: the game has no importer. The settings are
 * baked into the file the project keeps (`bakeModelImport`), so a prop's loader and the geometry reader
 * (`./geometry/glbGeometry`) read the model as it was set; a prop's collision goes in its definition. The settings and
 * what undoes them are kept in the file's `asset.extras`, so Re-import takes it back to the file it was
 * (`unbakeModelImport`) -- all but dropped images, which are gone.
 */

/** What a model becomes: a prop placed whole, or the map's own editable faces. */
export type ModelImportAs = 'prop' | 'geometry';
/** The units the model's file was written in. */
export type ModelUnits = 'metre' | 'centimetre' | 'inch' | 'gameUnit';
/** Where the model's origin is put: kept, its foot's centre, or its middle. */
export type ModelPivot = 'keep' | 'bottomCentre' | 'centre';
/** The file's up axis: glTF's own +Y, or +Z or +X (as some tools write). */
export type ModelUp = '+Y' | '+Z' | '+X';
/** A turn about +Y, degrees, counterclockwise seen from above. */
export type ModelRotate = 0 | 90 | 180 | 270;
/** Its faces drawn from both sides, from their front alone, or as each material of the file says. */
export type ModelSides = 'file' | 'on' | 'off';

export interface ModelImportSettings {
  as: ModelImportAs;
  /** The asset's name in the project (a prop's id, a geometry model's file stem). */
  name: string;
  /** A factor on the file's size, after its units. */
  scale: number;
  units: ModelUnits;
  /** The file's up axis: glTF's own +Y, or +Z (as some tools write). */
  up: ModelUp;
  /** A turn about +Y after the up axis, before the pivot: the way it faces when placed. */
  rotate: ModelRotate;
  /** A prop's origin (geometry is placed by its foot's centre whatever its origin). */
  pivot: ModelPivot;
  /** A prop: a box round it (else visual only). Geometry: its faces made a hull (else drawn only). */
  solid: boolean;
  /** The model's own images taken in (else drawn untextured). */
  textures: boolean;
  /** Every face turned over (an inside-out model). */
  flip: boolean;
  doubleSided: ModelSides;
  /** Geometry: points closer than this (game units) welded into one. */
  weld: number;
  /** Geometry: its collision's material (`../hull` `materialName`'s index), or null for the map's, as a new shape takes. */
  surface: number | null;
  /** A prop's collision when solid: a box round it, or its own convex shape (`modelConvexHull`). */
  hull: 'box' | 'convex';
  /** The model's vertex colours kept (else taken away: some files carry ones that tint it). */
  vertexColors: boolean;
  /** Geometry: the stem its images are kept under as project textures (`<stem>_<n>`), or null for its name. */
  textureName: string | null;
}
/** What Re-import gives back: every setting but what the model is and its name, which stay. */
export type ModelReimportSettings = Omit<ModelImportSettings, 'as' | 'name'>;

/** Metres a unit of the file's (a game unit the content maps' adaptation, `CONTENT_METRES_PER_UNIT_ADAPTATION`). */
export const MODEL_UNIT_METRES: Readonly<Record<ModelUnits, number>> = { metre: 1, centimetre: 0.01, inch: 0.0254, gameUnit: CONTENT_METRES_PER_UNIT_ADAPTATION };
/** The scale factors the window takes (a browser adaptation): a model shrunk or grown past them is a mistake. */
export const MODEL_SCALE_MIN_ADAPTATION = 0.001;
export const MODEL_SCALE_MAX_ADAPTATION = 1000;
/** The weld distances the window takes (game units; a browser adaptation). */
export const MODEL_WELD_MAX_ADAPTATION = 10;
/** The key a model's import record is kept under in its file's `asset.extras`. */
const EXTRAS_KEY = 'forgeImport';
/** The root node a bake adds (`bakeModelImport`), and the material it adds for faces of none drawn double sided. */
const IMPORT_NODE = 'forge-import';

/** The window's first answers for a file: named after it, a prop, as the file is. */
export function defaultModelImport(fileName: string, as: ModelImportAs = 'prop'): ModelImportSettings {
  return { as, name: propIdOfFile(fileName), scale: 1, units: 'metre', up: '+Y', rotate: 0, pivot: 'keep', solid: true, textures: true, flip: false, doubleSided: 'file', weld: GLB_WELD_DEFAULT, surface: null, hull: 'box', vertexColors: true, textureName: null };
}

type Mat = number[];
const mul = (a: Mat, b: Mat): Mat => {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return o;
};
const IDENTITY: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** `bounds` carried by `m` (a turn by quarters and a scale, so its box's corners bound it exactly). */
export function boundsUnder(bounds: GlbBounds, m: Mat): GlbBounds {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 8; i++) {
    const p = [0, 1, 2].map((a) => ((i >> a) & 1 ? bounds.max[a]! : bounds.min[a]!));
    for (let r = 0; r < 3; r++) {
      const v = m[r]! * p[0]! + m[4 + r]! * p[1]! + m[8 + r]! * p[2]! + m[12 + r]! + 0;
      min[r] = Math.min(min[r]!, v); max[r] = Math.max(max[r]!, v);
    }
  }
  return { min, max };
}

/**
 * The transform (column-major 4x4) taking the file's model (`bounds`, glTF metres as written) to the one imported: its
 * up axis stood on +Y (+Z up turned -90 degrees about X, handedness kept), scaled by its units and the factor, then its
 * origin moved to the pivot.
 */
export function modelImportMatrix(s: ModelImportSettings, bounds: GlbBounds): Mat {
  const k = s.scale * MODEL_UNIT_METRES[s.units];
  // +Z up: (x, y, z) -> (x, z, -y).
  // +X up: (x, y, z) -> (-y, x, z), a quarter turn about Z.
  const turn: Mat = s.up === '+Z' ? [1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0, 0, 0, 0, 1]
    : s.up === '+X' ? [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] : IDENTITY;
  // A quarter turn about +Y: (1, 0, 0) to (cos, 0, -sin).
  const [c, sn] = ({ 0: [1, 0], 90: [0, 1], 180: [-1, 0], 270: [0, -1] } as const)[s.rotate ?? 0];
  const yaw: Mat = [c, 0, -sn, 0, 0, 1, 0, 0, sn, 0, c, 0, 0, 0, 0, 1];
  const sized = mul([k, 0, 0, 0, 0, k, 0, 0, 0, 0, k, 0, 0, 0, 0, 1], mul(yaw, turn));
  if (s.pivot === 'keep') return sized;
  const b = boundsUnder(bounds, sized);
  const mid = [0, 1, 2].map((a) => (b.min[a]! + b.max[a]!) / 2);
  const d = [-mid[0]!, s.pivot === 'bottomCentre' ? -b.min[1]! : -mid[1]!, -mid[2]!];
  return mul([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, d[0]!, d[1]!, d[2]!, 1], sized);
}

/** What the window warns of before the import: over the triangle limit, and what is left out. */
export function modelImportWarnings(summary: GlbSummary, s: ModelImportSettings, maxTriangles: number): string[] {
  const out: string[] = [];
  if (summary.triangles > maxTriangles) out.push(`${summary.triangles} triangles: over the ${maxTriangles} a model may have`);
  if (!summary.triangles) out.push('It has no triangles to draw');
  if (summary.animations) out.push(`Its animation${summary.animations === 1 ? ' is' : 's are'} not imported: the model stands still`);
  if (summary.skins) out.push('Its skeleton is not imported: the model is taken in its rest pose');
  if (!s.textures && summary.images) out.push(`Its ${summary.images} image${summary.images === 1 ? ' is' : 's are'} not imported: the model is drawn untextured`);
  return out;
}

const isIdentity = (m: Mat): boolean => m.every((v, i) => Math.abs(v - IDENTITY[i]!) < 1e-12);

/** What a bake did, kept in the file (`asset.extras.forgeImport`): its settings, and what undoes it. */
interface ImportRecord {
  as: ModelImportAs;
  settings: ModelReimportSettings;
  /** A root node added (the file's last). */
  root?: true;
  /** Each material's `doubleSided` before (null: unset), and the material added for faces of none. */
  sidesWas?: (boolean | null)[];
  addedMaterial?: number;
  texturesDropped?: true;
  /** The vertex colours taken away: [mesh, primitive, accessor] each. */
  colorsWas?: [number, number, number][];
}
const reimportOf = (s: ModelImportSettings): ModelReimportSettings => {
  const { as: _as, name: _name, ...rest } = s;
  return rest;
};
const recordOf = (bytes: Uint8Array): ImportRecord | null => {
  const r = glbAssetExtras(bytes)[EXTRAS_KEY] as Partial<ImportRecord> | undefined;
  return r && typeof r === 'object' && r.settings && typeof r.settings === 'object' ? r as ImportRecord : null;
};

/**
 * The model's file with the settings baked in (`bounds` its own, `glbSummary`'s): one new root node carrying the
 * scene's roots by `modelImportMatrix`; its faces turned over (`flipGlbFaces`); each material drawn from both sides or
 * one; its images and their textures dropped when they are not imported; and the record of it all in `asset.extras`
 * (`unbakeModelImport`, `modelImportGeometry`). The same bytes when every setting is as the file is.
 */
export function bakeModelImport(bytes: Uint8Array, s: ModelImportSettings, bounds: GlbBounds): Uint8Array {
  const m = modelImportMatrix(s, bounds);
  const move = !isIdentity(m), strip = !s.textures;
  // Settings the bytes do not show, kept in the record for Re-import: geometry's collision and names, either's surface.
  const recordWords = s.surface !== null || (s.as === 'geometry' && (!s.solid || s.weld !== GLB_WELD_DEFAULT || s.textureName !== null));
  if (!move && !strip && !s.flip && s.doubleSided === 'file' && s.vertexColors !== false && !recordWords) return bytes;
  return editGlb(bytes, (json, bin) => {
    const record: ImportRecord = { as: s.as, settings: reimportOf(s) };
    if (move) {
      const nodes = json.nodes ?? (json.nodes = []);
      const sceneAt = json.scene ?? 0;
      const scenes = json.scenes ?? (json.scenes = [{}]);
      const scene = scenes[sceneAt] ?? (scenes[sceneAt] = {});
      const roots = scene.nodes ?? nodes.map((_, i) => i).filter((i) => !nodes.some((n) => n.children?.includes(i)));
      nodes.push({ name: IMPORT_NODE, matrix: m.map((v) => v + 0), children: [...roots] });
      scene.nodes = [nodes.length - 1];
      json.scene = sceneAt;
      record.root = true;
    }
    if (s.flip) flipGlbFaces(json, bin);
    if (s.doubleSided !== 'file') {
      const materials = json.materials ?? (json.materials = []);
      record.sidesWas = materials.map((x) => x.doubleSided ?? null);
      for (const x of materials) x.doubleSided = s.doubleSided === 'on';
      const bare = (json.meshes ?? []).flatMap((x) => x.primitives).filter((p) => p.material === undefined);
      if (s.doubleSided === 'on' && bare.length) {
        materials.push({ name: IMPORT_NODE, doubleSided: true });
        record.addedMaterial = materials.length - 1;
        for (const p of bare) p.material = record.addedMaterial;
      }
    }
    if (s.vertexColors === false) {
      const was: [number, number, number][] = [];
      (json.meshes ?? []).forEach((m, mi) => m.primitives.forEach((p, pi) => {
        const a = p.attributes['COLOR_0'];
        if (a !== undefined) { was.push([mi, pi, a]); delete p.attributes['COLOR_0']; }
      }));
      if (was.length) record.colorsWas = was;
    }
    if (strip) {
      for (const mat of (json.materials ?? []) as Record<string, unknown>[]) {
        const pbr = mat['pbrMetallicRoughness'] as Record<string, unknown> | undefined;
        if (pbr) { delete pbr['baseColorTexture']; delete pbr['metallicRoughnessTexture']; }
        delete mat['normalTexture']; delete mat['occlusionTexture']; delete mat['emissiveTexture'];
      }
      if (json.images?.length) record.texturesDropped = true;
      delete json.textures; delete json.images; delete json['samplers'];
    }
    const asset = json.asset ?? (json.asset = { version: '2.0' });
    asset.extras = { ...(asset.extras ?? {}), [EXTRAS_KEY]: record };
  });
}

/**
 * Re-import's start (the owner, 2026-12-17): the model taken back to the file it was before its bake (`bakeModelImport`),
 * the settings it was baked with, and whether its images were dropped (those are gone: the file must be imported again).
 * A file no bake made is its own start, at the window's first answers.
 */
export function unbakeModelImport(bytes: Uint8Array): { bytes: Uint8Array; settings: ModelReimportSettings; texturesDropped: boolean } {
  const record = recordOf(bytes);
  if (!record) return { bytes, settings: reimportOf(defaultModelImport('model.glb')), texturesDropped: false };
  const out = editGlb(bytes, (json: GltfJson, bin) => {
    const nodes = json.nodes ?? [];
    const last = nodes[nodes.length - 1];
    if (record.root && last?.name === IMPORT_NODE) {
      const scene = json.scenes?.[json.scene ?? 0];
      if (scene) scene.nodes = [...(last.children ?? [])];
      nodes.pop();
    }
    if (record.settings.flip) flipGlbFaces(json, bin);
    if (record.sidesWas) {
      const materials = json.materials ?? [];
      if (record.addedMaterial !== undefined && record.addedMaterial === materials.length - 1) {
        for (const p of (json.meshes ?? []).flatMap((x) => x.primitives)) if (p.material === record.addedMaterial) delete p.material;
        materials.pop();
      }
      record.sidesWas.forEach((was, i) => { const x = materials[i]; if (!x) return; if (was === null) delete x.doubleSided; else x.doubleSided = was; });
      if (!materials.length) delete json.materials;
    }
    for (const [mi, pi, a] of record.colorsWas ?? []) { const p = json.meshes?.[mi]?.primitives[pi]; if (p) p.attributes['COLOR_0'] = a; }
    const extras = { ...(json.asset?.extras ?? {}) };
    delete extras[EXTRAS_KEY];
    if (json.asset) { if (Object.keys(extras).length) json.asset.extras = extras; else delete json.asset.extras; }
  });
  return { bytes: out, settings: { ...reimportOf(defaultModelImport('model.glb')), ...record.settings }, texturesDropped: !!record.texturesDropped };
}

/** How a geometry model is placed (`modelImportGeometry`): solid or not, its weld, and its collision's material. */
export function modelImportGeometry(bytes: Uint8Array): { solid: boolean; weld: number; surface: number | null; textureName: string | null } {
  const s = recordOf(bytes)?.settings;
  return {
    solid: s?.solid !== false, weld: typeof s?.weld === 'number' && s.weld > 0 ? s.weld : GLB_WELD_DEFAULT, surface: typeof s?.surface === 'number' ? s.surface : null,
    textureName: typeof s?.textureName === 'string' && s.textureName ? s.textureName : null,
  };
}

/** A texture stem as the project keeps names (`mediaFileName`'s characters, lower case), at most 50; null when none is left. */
export const textureStemOf = (name: string): string | null => name.toLowerCase().replace(/[^a-z0-9_.-]+/g, '_').replace(/^[._-]+|[._-]+$/g, '').slice(0, 50) || null;

/** A hull's corners (metres), and its faces as corner indices, counterclockwise seen from outside. */
export interface ModelHull { vertices: number[][]; faces: number[][] }

/**
 * A prop's own convex shape (Collision > Convex hull): the hull round its points (three's `ConvexHull`), its corners at
 * the definition's rounding (a micrometre), each face a triangle. Null for a model with no volume, or one the asset
 * contract's hull check refuses (`checkHull`: too many points to check, or a face rounding left uneven) -- a box then.
 */
export function modelConvexHull(points: readonly (readonly number[])[]): ModelHull | null {
  if (points.length < 4) return null;
  const r = (v: number): number => Math.round(v * 1e6) / 1e6 + 0;
  let hull: ConvexHull;
  try { hull = new ConvexHull().setFromPoints(points.map((p) => new Vector3(p[0], p[1], p[2]))); } catch { return null; }
  const at = new Map<string, number>(), vertices: number[][] = [], faces: number[][] = [];
  const corner = (v: Vector3): number => {
    const p = [r(v.x), r(v.y), r(v.z)], key = p.join(',');
    let i = at.get(key);
    if (i === undefined) { i = vertices.length; vertices.push(p); at.set(key, i); }
    return i;
  };
  for (const f of hull.faces) {
    const ring: number[] = [];
    let e = f.edge;
    do { ring.push(corner(e.head().point)); e = e.next; } while (e !== f.edge);
    if (new Set(ring).size === ring.length) faces.push(ring);
  }
  if (faces.length < 4) return null;
  let spent = 0;
  const budget = { check: (n: number): void => { spent += n; if (spent > GEOMETRY_CHECK_BUDGET_ADAPTATION) throw new Error('over budget'); } };
  try { checkHull({ vertices: vertices as never, faces }, budget as never, { facePointsMax: ASSET_FACE_POINTS_MAX }); } catch { return null; }
  return { vertices, faces };
}

/** Whether a model was baked by the import (its record is in the file): Re-import keeps its own settings then. */
export const modelImportRecorded = (bytes: Uint8Array): boolean => recordOf(bytes) !== null;
