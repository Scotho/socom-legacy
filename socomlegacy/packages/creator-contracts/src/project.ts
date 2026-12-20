/**
 * The Forge project (phase 1 of "Forge: custom map projects and builds"; a browser adaptation with no original): the
 * editor's working state as one folder, downloaded and opened as one `.forgeproj` zip. A project is what a map maker
 * edits; it is never what a match loads (the build, `viewer/src/forge/build`, turns it into a v2 pack). Nothing here
 * reads the disc, and a project never carries the disc's bytes: disc props, textures and sounds stay references
 * (`MP72:crate`) resolved from each player's own copy.
 *
 *   project.json          this manifest: `{schema, version, name, base}`
 *   layout.json           the layout as File > Download writes it: a record v3, or the authoring envelope
 *                         `{schema: "forge-authoring", version, record, rules}` (the viewer's `readForgeAuthoring`)
 *   geometry/world.slge   the edited geometry (`viewer/src/forge/geometry/geometryFile`, gzipped), present exactly when
 *                         the record names one (`Layout.geometry`, `geometry:<sha256>`): the member's SHA-256 is that name
 *
 *   props/<id>.forgeasset a prop of the project's own (phase 3): its glb, its asset definition (the pack member's format,
 *                         `s2u.creator/asset-definition`, the viewer's `packs/content/assets`) and its collision shapes'
 *                         settings in one file (`PROJECT_PROP_FILE`). An older project's `props/<id>.json` naming a
 *                         `props/<file>.glb` is still read, converted by the editor on open. It lives in the project,
 *                         never in a pack: a layout's piece names it by `projectContentRef(id)` (the reserved
 *                         `PROJECT_PACK_REF`), and only the build copies it into the built map's pack and names that pack instead.
 *
 *   textures/<name>.forgeasset  an image of the project's own (an older project's loose `.png`, `.jpg` still read, converted
 *                         by the editor on open): laid on Forge-made geometry faces by its name, which is the texture's
 *                         name; the build copies those the world wears into its pack
 *   sounds/<name>.forgeasset  a sound of the project's own, its sample already the engine's (an older project's loose
 *                         `.wav`, `.ogg`, `.mp3` still read, converted by the editor on open), joined into the bank it plays from
 *   geometry/models/<name>.forgeasset  a model of the project's own taken in as map geometry, its glb inside (an older
 *                         project's loose `.glb` still read, converted on open): placed, it becomes editable faces
 *
 * Reserved, refused by name until a build reads them (`FORGE_PROJECT_RESERVED`): `rules/` and `build/` -- the plan's
 * later members (rules files, a build cache).
 *
 *   geometry/world.patch  a disc map's geometry edits (`viewer/src/forge/geometry/geometryPatch`, gzipped): the edits
 *                         against the map as each player's own disc gives it -- offsets, matrices, deletions -- and the
 *                         geometry the maker made, never a value of the disc's (the owner, 2026-11-27: "we can only store
 *                         patch data, new geometry"). Present exactly when a disc map's record names one, by its SHA-256.
 *
 * A disc map's geometry as a whole file (`geometry/world.slge`) is refused (`project.GEOMETRY_DISC`): that file holds the
 * disc's own mesh (`SavedGeometry.geo`, the world's objects as read), and a project may be passed around. A blank base's
 * geometry is the maker's own, kept whole -- or, where it holds copies of a disc map's sections, a patch too.
 *
 * Every finding is a `Diagnostic`, source `pack`, evidence `validation`, coded `project.*`.
 */
import { diagnostic, type Diagnostic, type DiagnosticInput } from "./diagnostics.js";
import { canonicalJson, sha256Hex, type Sha256 } from "./digest.js";
import { CONTENT_ASSET_ID, samePackRef, type ContentRef } from "./content.js";
import { GEOMETRY_REF, LAYOUT_NAME_MAX, readCreatorRecord, type CreatorLayoutRecord } from "./layout.js";
import { PACK_BYTES_ADAPTATION, PACK_MANIFEST_BYTES_ADAPTATION, PACK_MEMBER_BYTES_ADAPTATION, type PackRef } from "./packs.js";
import { readForgeAsset } from "./forgeAsset.js";

/** A prop's or a geometry model's glb in its `.forgeasset`. */
export const PROJECT_MODEL_GLB_BLOB = "glb" as const;

export const FORGE_PROJECT_SCHEMA = "s2u.creator/forge-project" as const;
export const FORGE_PROJECT_VERSION = 1 as const;
/** The download's extension. A browser adaptation, no original. */
export const FORGE_PROJECT_EXTENSION = ".forgeproj" as const;
export const FORGE_PROJECT_FILE = "project.json" as const;
export const FORGE_PROJECT_LAYOUT = "layout.json" as const;
export const FORGE_PROJECT_GEOMETRY = "geometry/world.slge" as const;
/** A disc map's geometry edits, as a patch against the player's own disc (`viewer/src/forge/geometry/geometryPatch`). */
export const FORGE_PROJECT_GEOMETRY_PATCH = "geometry/world.patch" as const;
/** The project's own props (phase 3): `props/<id>.json` definitions and the files they name. */
export const FORGE_PROJECT_PROPS = "props/" as const;
/** The folders the plan names for later members; a project holding a file under one is refused until a build reads it. */
export const FORGE_PROJECT_RESERVED = Object.freeze(["rules/", "build/"] as const);
/** The project's own images and sounds (phase 3): flat folders, each file named in `PROJECT_MEDIA_FILE`'s characters. */
export const FORGE_PROJECT_TEXTURES = "textures/" as const;
export const FORGE_PROJECT_SOUNDS = "sounds/" as const;
/**
 * The editor's own files (a browser adaptation, no original; the Forge's owner (crispy, OT.R112), 2026-12-17, a prop's collision
 * shapes' settings): what the Forge keeps for itself beside the project's content, read and written as they are, never
 * built into a pack (the build names the members it ships). One folder deep: `editor/<area>/<name>`.
 */
export const FORGE_PROJECT_EDITOR = "editor/" as const;
export const PROJECT_EDITOR_FILE = /^editor\/[A-Za-z0-9_.-]{1,64}\/[A-Za-z0-9_.-]{1,64}$/;
/** A texture's or a sound's file name: 1-64 of `A-Z a-z 0-9 _ . -` before its extension. */
/**
 * A texture of the project's own: `textures/<name>.forgeasset` (`./forgeAsset`), its name (`brick.jpg`) the one its
 * faces give it. The Forge's owner (crispy, OT.R112), 2026-12-19: "All assets we import must save as a .forgeasset file".
 */
export const PROJECT_TEXTURE_FILE = /^textures\/([A-Za-z0-9_.-]{1,64})\.forgeasset$/i;
/** An older project's loose image (`textures/<name>.png|jpg`): still read, so the editor converts it to its `.forgeasset` on open. */
export const PROJECT_TEXTURE_LEGACY_FILE = /^textures\/([A-Za-z0-9_.-]{1,64}\.(?:png|jpe?g))$/i;
/** A sound of the project's own: `sounds/<name>.forgeasset` (`./forgeAsset`), its name (`alarm.wav`) the one its bank names it by. */
export const PROJECT_SOUND_FILE = /^sounds\/([A-Za-z0-9_.-]{1,64})\.forgeasset$/i;
/** An older project's loose sound (`sounds/<name>.wav|ogg|mp3`): still read, so the editor converts it to its `.forgeasset` on open. */
export const PROJECT_SOUND_LEGACY_FILE = /^sounds\/([A-Za-z0-9_.-]{1,64}\.(?:wav|ogg|mp3))$/i;
/**
 * The project's own geometry models (phase 3, the owner, 2026-11-27): a `.glb` taken in as map geometry rather than a prop,
 * kept as imported under `geometry/models/` and made editable faces when it is placed (the map's geometry then holds them).
 */
export const FORGE_PROJECT_GEOMETRY_MODELS = "geometry/models/" as const;
/**
 * A geometry model of the project's own: `geometry/models/<name>.forgeasset` (`./forgeAsset`, kind `geometry-model`,
 * its glb inside), its name (`bunker.glb`) the one its tile and placed faces give it. The Forge's owner (crispy, OT.R112),
 * 2026-12-19: "All assets we import must save as a .forgeasset file", and "Keep the glb".
 */
export const PROJECT_GEOMETRY_MODEL_FILE = /^geometry\/models\/([A-Za-z0-9_.-]{1,64})\.forgeasset$/i;
/**
 * The file name a project asset's `.forgeasset` takes: its name (`brick.jpg`, the one inside the file and the one faces,
 * the bank and the tiles name it by) without its extension -- `textures/brick.forgeasset`. The Forge's owner (crispy,
 * OT.R112), 2026-12-19: "I don't want to see .png.forgeasset, or .glb.forgeasset, or .wav.forgeasset. I just want to
 * see filename.forgeasset." An older project's `<name>.<ext>.forgeasset` is still read, by the name inside it.
 */
export const projectAssetStem = (name: string): string => name.replace(/\.[^.]*$/, "") || name;
/** An older project's loose geometry model (`geometry/models/<name>.glb`): still read, so the editor converts it on open. */
export const PROJECT_GEOMETRY_MODEL_LEGACY_FILE = /^geometry\/models\/([A-Za-z0-9_.-]{1,64}\.glb)$/i;
/**
 * A prop of the project's own: `props/<id>.forgeasset` (`./forgeAsset`, kind `prop`): its glb, and in its data its
 * definition (`definition`, the pack member's format) and its collision shapes' settings (`shapes`, the editor's own).
 * An older project's `props/<id>.json` and the files it names are still read, and converted by the editor on open.
 */
export const PROJECT_PROP_FILE = /^props\/([A-Za-z0-9_.-]{1,64})\.forgeasset$/i;
/** A prop definition's schema and version (the viewer's `ASSET_DEFINITION_SCHEMA`, restated: this package imports no viewer). */
export const FORGE_PROJECT_ASSET_SCHEMA = "s2u.creator/asset-definition" as const;
export const FORGE_PROJECT_ASSET_VERSION = 1 as const;
/**
 * The pack reference a layout's piece gives a prop of the open project's own (a browser adaptation, no original): a
 * reserved identity no installed pack has (a pack's hash is its members' SHA-256, never 64 zeros), so a project's prop is
 * a content reference as a pack's is -- the record, its `requires`, the ground's hulls and the missing-pack check all read
 * it unchanged -- while it lives in the project's folder. The page answers it from the open project
 * (`viewer/src/forge/projectAssets`); the build swaps it for the built map's own pack (`viewer/src/forge/build`).
 */
export const PROJECT_PACK_REF: PackRef = Object.freeze({ id: "project", version: "0.0.0", hash: "0".repeat(64) });
export const isProjectPackRef = (ref: PackRef): boolean => samePackRef(ref, PROJECT_PACK_REF);
/** A piece's reference to the project's prop `assetId`. */
export const projectContentRef = (assetId: string): ContentRef => ({ kind: "pack", pack: { ...PROJECT_PACK_REF }, assetId });
/** A project prop's definition file. */
export const projectPropPath = (assetId: string): string => `${FORGE_PROJECT_PROPS}${assetId}.json`;
const PROP_FILE = /^props\/([^/]+)$/;
const PROP_DEFINITION = /^props\/([^/]+)\.json$/i;
/** The authoring envelope's schema (the viewer's `FORGE_AUTHORING_SCHEMA`, restated: this package imports no viewer). */
export const FORGE_AUTHORING_ENVELOPE = "forge-authoring" as const;
/** The bases a project names (`LayoutBase.kind`). */
export const FORGE_PROJECT_BASES = Object.freeze(["map", "blank", "content"] as const);
export type ForgeProjectBase = (typeof FORGE_PROJECT_BASES)[number];
/** A whole project's bytes: a pack's bound (`PACK_BYTES_ADAPTATION`). A bound of this tool, not a game value. */
export const FORGE_PROJECT_BYTES_ADAPTATION = PACK_BYTES_ADAPTATION;

export const FORGE_PROJECT_CODES = Object.freeze({
  /** No `project.json`, or one that is not this schema and version. */
  manifestInvalid: "project.MANIFEST_INVALID",
  /** No `layout.json`, or one that does not read as a layout record (directly or inside the authoring envelope). */
  layoutInvalid: "project.LAYOUT_INVALID",
  /** The manifest's base is not the layout's. */
  baseMismatch: "project.BASE_MISMATCH",
  /** The record names a geometry and the project has no `geometry/world.slge`. */
  geometryMissing: "project.GEOMETRY_MISSING",
  /** The geometry member's SHA-256 is not the name the record gives it. */
  geometryMismatch: "project.GEOMETRY_MISMATCH",
  /** A geometry member with no record naming it. */
  geometryUnnamed: "project.GEOMETRY_UNNAMED",
  /** Geometry on a disc map's base: the saved file holds the disc's own mesh. */
  geometryDisc: "project.GEOMETRY_DISC",
  /** A file under a reserved folder (`FORGE_PROJECT_RESERVED`) this build does not read yet. */
  memberUnsupported: "project.MEMBER_UNSUPPORTED",
  /** Any other file. */
  memberUnknown: "project.MEMBER_UNKNOWN",
  /**
   * A prop definition that does not read, names a file the project lacks, or a file in a sub-folder of `props/`; a file
   * of `textures/` or `sounds/` that is not an image or a sound of the names they take.
   */
  assetInvalid: "project.ASSET_INVALID",
  /** Warning: the layout places a project prop the project has no definition for (it draws as a stand-in). */
  assetMissing: "project.ASSET_MISSING",
  /** Warning: a file of `props/` no definition names. */
  assetUnused: "project.ASSET_UNUSED",
  /** Past a size bound. */
  tooLarge: "project.TOO_LARGE",
} as const);
export type ForgeProjectCode = (typeof FORGE_PROJECT_CODES)[keyof typeof FORGE_PROJECT_CODES];

export interface ForgeProjectManifest {
  readonly schema: typeof FORGE_PROJECT_SCHEMA;
  readonly version: typeof FORGE_PROJECT_VERSION;
  readonly name: string;
  readonly base: ForgeProjectBase;
  /**
   * The project's own id (the owner, 2026-11-27: the browser's recovery copy and recent list keyed by it, so a rename keeps
   * them): `FORGE_PROJECT_ID`. Optional -- a project written before has none, and its next save gives it one.
   */
  readonly id?: string;
}

/** A project id's shape: letters, digits and `-`, 8 to 64 of them (a UUID fits). */
export const FORGE_PROJECT_ID = /^[A-Za-z0-9-]{8,64}$/;

/** One already-unzipped entry (the bundle's shape): its path in the zip and its bytes. */
export interface ProjectEntry {
  readonly path: string;
  readonly bytes: Uint8Array;
}

export interface ForgeProject {
  readonly manifest: ForgeProjectManifest;
  /** `layout.json` as written: the viewer reads it as a downloaded layout (`readForgeAuthoring`). */
  readonly layoutText: string;
  /** The record it holds, as `readCreatorRecord` reads it. */
  readonly record: CreatorLayoutRecord;
  /** `geometry/world.slge`, or null when the layout keeps the base's own geometry (or, a disc map's, edits it by patch). */
  readonly geometry: Uint8Array | null;
  /** `geometry/world.patch`: a disc map's geometry edits; null when it keeps the disc's own. */
  readonly geometryPatch: Uint8Array | null;
  /** Every file of `props/`, its path from the project's root, in path order. */
  readonly props: readonly ProjectEntry[];
  /** The props the project defines (`props/<id>.json`), by id, in id order. */
  readonly propIds: readonly string[];
  /** Every file of `textures/` and of `sounds/`, its path from the project's root, in path order. */
  readonly textures: readonly ProjectEntry[];
  readonly sounds: readonly ProjectEntry[];
  /** Every file of `geometry/models/`, its path from the project's root, in path order. */
  readonly geometryModels: readonly ProjectEntry[];
  /** Every file of `editor/` (`FORGE_PROJECT_EDITOR`), its path from the project's root, in path order. */
  readonly editor: readonly ProjectEntry[];
}

export type ForgeProjectRead =
  | { readonly ok: true; readonly project: ForgeProject; readonly diagnostics: Diagnostic[] }
  | { readonly ok: false; readonly project: null; readonly diagnostics: Diagnostic[] };

type Extra = Pick<DiagnosticInput, "file" | "field" | "expected" | "actual" | "hint">;
const finding = (code: ForgeProjectCode, text: string, extra: Extra = {}, severity: "error" | "warning" = "error"): Diagnostic =>
  diagnostic({ source: "pack", severity, code, text, evidence: "validation", ...extra });
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const readText = (bytes: Uint8Array): string | null => {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return null; }
};
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
/** `readCreatorRecord` without its throw: the record, or the reason it gives. */
const readRecord = (text: string): { ok: true; record: CreatorLayoutRecord } | { ok: false; error: string } => {
  try { return { ok: true, record: readCreatorRecord(text).record }; } catch (e) { return { ok: false, error: e instanceof Error ? e.message : String(e) }; }
};

/** The manifest's text: canonical JSON, so the same project writes the same bytes. `id` written where it is one (`FORGE_PROJECT_ID`). */
export function forgeProjectManifest(name: string, base: ForgeProjectBase, id?: string): string {
  const m: ForgeProjectManifest = {
    schema: FORGE_PROJECT_SCHEMA, version: FORGE_PROJECT_VERSION, name: name.trim().slice(0, LAYOUT_NAME_MAX) || "Layout", base,
    ...(id !== undefined && FORGE_PROJECT_ID.test(id) ? { id } : {}),
  };
  return canonicalJson(m);
}

/** The record a `layout.json` holds: a record's text, or the authoring envelope's `record`; null when it is neither. */
export function projectRecordText(layoutText: string): string | null {
  let raw: unknown;
  try { raw = JSON.parse(layoutText); } catch { return null; }
  if (!isObject(raw)) return null;
  if (raw["schema"] === FORGE_AUTHORING_ENVELOPE) return isObject(raw["record"]) ? JSON.stringify(raw["record"]) : null;
  return layoutText;
}

/** The base kind a record's base string names (`blank:<lib>`, `content:<lib>`, a stem). */
const recordBase = (r: CreatorLayoutRecord): ForgeProjectBase => {
  const b = (r as { base?: unknown }).base;
  if ((r as { contentBase?: unknown }).contentBase !== undefined) return "content";
  return typeof b === "string" && b.startsWith("blank:") ? "blank" : "map";
};

export interface ForgeProjectWriteInput {
  readonly name: string;
  /** `layout.json`'s text, as File > Download writes it. */
  readonly layoutText: string;
  /** The geometry file the record names (gzipped), or null. */
  readonly geometry: Uint8Array | null;
  /** A disc map's geometry patch the record names (gzipped), or null. */
  readonly geometryPatch?: Uint8Array | null;
  /** The project's own asset files -- under `props/`, `textures/`, `sounds/` and `geometry/models/` -- paths from the project's root. */
  readonly props?: readonly ProjectEntry[];
  /** The project's id (`FORGE_PROJECT_ID`), written into `project.json`; absent, none. */
  readonly id?: string;
  readonly sha256?: Sha256;
}

/**
 * A project's members, in the zip's order (`project.json`, `layout.json`, the geometry, then its props), checked as a reader checks
 * them (`readForgeProject`): a writer never hands out a project its own reader refuses.
 */
export async function forgeProjectEntries(input: ForgeProjectWriteInput): Promise<{ ok: true; entries: ProjectEntry[] } | { ok: false; diagnostics: Diagnostic[] }> {
  const recordText = projectRecordText(input.layoutText);
  const read = recordText === null ? null : readRecord(recordText);
  if (!read || !read.ok) {
    return { ok: false, diagnostics: [finding(FORGE_PROJECT_CODES.layoutInvalid, "The layout does not read as a layout record.", { file: FORGE_PROJECT_LAYOUT, ...(read && !read.ok ? { actual: read.error.slice(0, 400) } : {}) })] };
  }
  const entries: ProjectEntry[] = [
    { path: FORGE_PROJECT_FILE, bytes: utf8(forgeProjectManifest(input.name, recordBase(read.record), input.id)) },
    { path: FORGE_PROJECT_LAYOUT, bytes: utf8(input.layoutText) },
    ...(input.geometry ? [{ path: FORGE_PROJECT_GEOMETRY, bytes: input.geometry }] : []),
    ...(input.geometryPatch ? [{ path: FORGE_PROJECT_GEOMETRY_PATCH, bytes: input.geometryPatch }] : []),
    ...[...(input.props ?? [])].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
  ];
  const checked = await readForgeProject(entries, input.sha256 ? { sha256: input.sha256 } : {});
  return checked.ok ? { ok: true, entries } : { ok: false, diagnostics: checked.diagnostics };
}

export interface ReadForgeProjectOptions {
  readonly sha256?: Sha256;
}

/**
 * Checks a project's already-unzipped entries: at the root, or inside exactly one top folder (a zip of the folder). Only
 * a project with no error returns its manifest, layout and geometry; every finding is in `diagnostics` either way.
 */
export async function readForgeProject(entries: readonly ProjectEntry[], options: ReadForgeProjectOptions = {}): Promise<ForgeProjectRead> {
  const out: Diagnostic[] = [];
  const failed = (): ForgeProjectRead => ({ ok: false, project: null, diagnostics: out });
  const files = entries.filter((e) => !e.path.endsWith("/"));
  const total = files.reduce((n, e) => n + e.bytes.length, 0);
  if (total > FORGE_PROJECT_BYTES_ADAPTATION) {
    out.push(finding(FORGE_PROJECT_CODES.tooLarge, `A project is at most ${FORGE_PROJECT_BYTES_ADAPTATION} bytes.`, { actual: String(total) }));
    return failed();
  }
  // One top folder (a zip of the project's folder) is read as the root.
  let prefix = "";
  if (!files.some((e) => e.path === FORGE_PROJECT_FILE)) {
    const tops = new Set(files.map((e) => e.path.split("/")[0]!));
    const only = tops.size === 1 ? [...tops][0]! : null;
    if (only && files.every((e) => e.path.includes("/")) && files.some((e) => e.path === `${only}/${FORGE_PROJECT_FILE}`)) prefix = `${only}/`;
  }
  const byPath = new Map(files.map((e) => [e.path.slice(prefix.length), e.bytes] as const));

  // The manifest.
  const manifestBytes = byPath.get(FORGE_PROJECT_FILE);
  let manifest: ForgeProjectManifest | null = null;
  if (!manifestBytes) out.push(finding(FORGE_PROJECT_CODES.manifestInvalid, `A project holds ${FORGE_PROJECT_FILE}.`, { file: FORGE_PROJECT_FILE }));
  else if (manifestBytes.length > PACK_MANIFEST_BYTES_ADAPTATION) out.push(finding(FORGE_PROJECT_CODES.tooLarge, `${FORGE_PROJECT_FILE} is at most ${PACK_MANIFEST_BYTES_ADAPTATION} bytes.`, { file: FORGE_PROJECT_FILE }));
  else {
    let raw: unknown = null;
    try { raw = JSON.parse(readText(manifestBytes) ?? ""); } catch { raw = null; }
    const keys = isObject(raw) ? Object.keys(raw) : [];
    if (!isObject(raw) || raw["schema"] !== FORGE_PROJECT_SCHEMA || raw["version"] !== FORGE_PROJECT_VERSION
      || typeof raw["name"] !== "string" || raw["name"].trim().length === 0 || raw["name"].length > LAYOUT_NAME_MAX
      || !(FORGE_PROJECT_BASES as readonly unknown[]).includes(raw["base"]) || keys.some((k) => !["schema", "version", "name", "base", "id"].includes(k))
      || (raw["id"] !== undefined && (typeof raw["id"] !== "string" || !FORGE_PROJECT_ID.test(raw["id"])))) {
      out.push(finding(FORGE_PROJECT_CODES.manifestInvalid, `${FORGE_PROJECT_FILE} is {schema: ${FORGE_PROJECT_SCHEMA}, version: ${FORGE_PROJECT_VERSION}, name, base: map, blank or content, id (optional: letters, digits and -, 8 to 64)}.`, { file: FORGE_PROJECT_FILE }));
    } else manifest = { schema: FORGE_PROJECT_SCHEMA, version: FORGE_PROJECT_VERSION, name: raw["name"], base: raw["base"] as ForgeProjectBase, ...(typeof raw["id"] === "string" ? { id: raw["id"] } : {}) };
  }

  // The layout.
  const layoutBytes = byPath.get(FORGE_PROJECT_LAYOUT);
  let layoutText: string | null = null;
  let record: CreatorLayoutRecord | null = null;
  if (!layoutBytes) out.push(finding(FORGE_PROJECT_CODES.layoutInvalid, `A project holds ${FORGE_PROJECT_LAYOUT}.`, { file: FORGE_PROJECT_LAYOUT }));
  else if (layoutBytes.length > PACK_MANIFEST_BYTES_ADAPTATION) out.push(finding(FORGE_PROJECT_CODES.tooLarge, `${FORGE_PROJECT_LAYOUT} is at most ${PACK_MANIFEST_BYTES_ADAPTATION} bytes.`, { file: FORGE_PROJECT_LAYOUT }));
  else {
    layoutText = readText(layoutBytes);
    const recordText = layoutText === null ? null : projectRecordText(layoutText);
    const read = recordText === null ? null : readRecord(recordText);
    if (read?.ok) record = read.record;
    else out.push(finding(FORGE_PROJECT_CODES.layoutInvalid, "layout.json does not read as a layout record.", { file: FORGE_PROJECT_LAYOUT, ...(read && !read.ok ? { actual: read.error.slice(0, 400) } : {}) }));
  }
  if (manifest && record && recordBase(record) !== manifest.base) {
    out.push(finding(FORGE_PROJECT_CODES.baseMismatch, "project.json names another base than the layout's.", { file: FORGE_PROJECT_FILE, field: "base", expected: recordBase(record), actual: manifest.base }));
  }

  // The geometry: present exactly when the record names it, its bytes that name -- a blank base's whole
  // (`world.slge`), a disc map's as a patch (`world.patch`); a disc map's whole file never (its mesh is the disc's).
  const geometry = byPath.get(FORGE_PROJECT_GEOMETRY) ?? null;
  const geometryPatch = byPath.get(FORGE_PROJECT_GEOMETRY_PATCH) ?? null;
  const named = record ? (record as { geometry?: unknown }).geometry : undefined;
  const tooBig = ([[FORGE_PROJECT_GEOMETRY, geometry], [FORGE_PROJECT_GEOMETRY_PATCH, geometryPatch]] as const).find(([, b]) => b && b.length > PACK_MEMBER_BYTES_ADAPTATION);
  if (tooBig) out.push(finding(FORGE_PROJECT_CODES.tooLarge, `${tooBig[0]} is at most ${PACK_MEMBER_BYTES_ADAPTATION} bytes.`, { file: tooBig[0] }));
  else if (record) {
    // A blank base's geometry whole, or as a patch where it holds copies of a disc map's sections (written against their
    // maps, never their points: the owner, 2026-11-27, "ok do 1") -- one of the two, never both.
    const disc = recordBase(record) === "map";
    const file = disc || (geometryPatch && !geometry) ? FORGE_PROJECT_GEOMETRY_PATCH : FORGE_PROJECT_GEOMETRY;
    const bytes = file === FORGE_PROJECT_GEOMETRY_PATCH ? geometryPatch : geometry;
    if (disc && geometry) out.push(finding(FORGE_PROJECT_CODES.geometryDisc, "A disc map's geometry file holds the disc's own mesh: a project carries a disc map's edits as a patch (geometry/world.patch) only.", { file: FORGE_PROJECT_GEOMETRY, field: "geometry" }));
    if (!disc && geometry && geometryPatch) out.push(finding(FORGE_PROJECT_CODES.geometryUnnamed, `A project holds its geometry as ${FORGE_PROJECT_GEOMETRY} or as ${FORGE_PROJECT_GEOMETRY_PATCH}, not both.`, { file: FORGE_PROJECT_GEOMETRY_PATCH }));
    if ((disc && geometry) || (!disc && geometry && geometryPatch)) { /* refused above: the one finding */ }
    else if (typeof named === "string" && GEOMETRY_REF.test(named)) {
      if (!bytes) {
        out.push(finding(FORGE_PROJECT_CODES.geometryMissing, `The layout names edited geometry and the project has no ${file}.`, { file, field: "geometry", expected: named }));
      } else {
        const actual = `geometry:${await sha256Hex(bytes, options.sha256)}`;
        if (actual !== named) out.push(finding(FORGE_PROJECT_CODES.geometryMismatch, "The geometry file is not the one the layout names.", { file, expected: named, actual }));
      }
    } else if (bytes) out.push(finding(FORGE_PROJECT_CODES.geometryUnnamed, "The project holds geometry the layout does not name.", { file }));
  }

  // The project's own props: each `props/<id>.json` a definition naming a file of the project; the layout's pieces that
  // name a project prop each a defined one.
  const props: ProjectEntry[] = [];
  const propIds: string[] = [];
  const namedFiles = new Set<string>();
  for (const [path, bytes] of byPath) {
    if (!path.startsWith(FORGE_PROJECT_PROPS)) continue;
    if (!PROP_FILE.test(path)) { out.push(finding(FORGE_PROJECT_CODES.assetInvalid, "A project's props sit in props/ itself, not a sub-folder.", { file: prefix + path })); continue; }
    if (bytes.length > PACK_MEMBER_BYTES_ADAPTATION) { out.push(finding(FORGE_PROJECT_CODES.tooLarge, `A prop file is at most ${PACK_MEMBER_BYTES_ADAPTATION} bytes.`, { file: prefix + path })); continue; }
    props.push({ path, bytes });
  }
  props.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const present = new Set(props.map((p) => p.path));
  for (const p of props) {
    // A prop as its `.forgeasset`: its definition in its data, its glb inside; the file is the prop, so it names itself.
    const packed = PROJECT_PROP_FILE.exec(p.path)?.[1];
    if (packed !== undefined) {
      namedFiles.add(p.path);
      const asset = readForgeAsset(p.bytes, prefix + p.path);
      const definition = Array.isArray(asset) ? null : asset.data["definition"];
      const why = Array.isArray(asset) ? asset.map((d) => d.text).join(" ")
        : asset.kind !== "prop" || !asset.blob(PROJECT_MODEL_GLB_BLOB) || !isObject(definition) ? `${p.path} holds no prop.`
          : definition["schema"] !== FORGE_PROJECT_ASSET_SCHEMA || definition["version"] !== FORGE_PROJECT_ASSET_VERSION ? `A prop definition is ${FORGE_PROJECT_ASSET_SCHEMA} version ${FORGE_PROJECT_ASSET_VERSION}.`
            : definition["assetId"] !== packed ? `The definition's assetId is its file's name, ${packed}.` : null;
      if (why) { out.push(finding(FORGE_PROJECT_CODES.assetInvalid, why, { file: prefix + p.path })); continue; }
      propIds.push(packed);
      continue;
    }
    const id = PROP_DEFINITION.exec(p.path)?.[1];
    if (id === undefined) continue;
    const bad = (text: string, field?: string): void => { out.push(finding(FORGE_PROJECT_CODES.assetInvalid, text, { file: prefix + p.path, ...(field ? { field } : {}) })); };
    if (!CONTENT_ASSET_ID.test(id)) { bad("A prop's file name is its id: 1-64 of A-Z a-z 0-9 _ . -"); continue; }
    let raw: unknown = null;
    try { raw = JSON.parse(readText(p.bytes) ?? ""); } catch { raw = null; }
    if (!isObject(raw) || raw["schema"] !== FORGE_PROJECT_ASSET_SCHEMA || raw["version"] !== FORGE_PROJECT_ASSET_VERSION) { bad(`A prop definition is ${FORGE_PROJECT_ASSET_SCHEMA} version ${FORGE_PROJECT_ASSET_VERSION}.`, "schema"); continue; }
    if (raw["assetId"] !== id) { bad(`The definition's assetId is its file's name, ${id}.`, "assetId"); continue; }
    const visual = isObject(raw["visual"]) ? raw["visual"]["member"] : undefined;
    if (typeof visual !== "string" || !present.has(visual)) { bad("The definition's visual.member is a file of the project's props/ (named from the project's root).", "visual.member"); continue; }
    namedFiles.add(visual);
    const source = isObject(raw["source"]) ? raw["source"]["member"] : undefined;
    if (raw["source"] !== undefined && (typeof source !== "string" || !present.has(source))) { bad("The definition's source.member, when given, is a file of the project's props/.", "source.member"); continue; }
    if (typeof source === "string") namedFiles.add(source);
    propIds.push(id);
  }
  propIds.sort();
  for (const p of props) {
    if (!namedFiles.has(p.path) && !PROP_DEFINITION.test(p.path)) out.push(finding(FORGE_PROJECT_CODES.assetUnused, "No prop definition names this file.", { file: prefix + p.path }, "warning"));
  }
  if (record) {
    const placed = new Set<string>();
    for (const a of (record as { assets?: readonly unknown[] }).assets ?? []) {
      const c = a as Partial<ContentRef> | string;
      if (typeof c === "object" && c && c.pack && isProjectPackRef(c.pack) && typeof c.assetId === "string") placed.add(c.assetId);
    }
    for (const id of [...placed].sort()) {
      if (!propIds.includes(id)) out.push(finding(FORGE_PROJECT_CODES.assetMissing, `The layout places the project's prop ${id}, and the project has no ${projectPropPath(id)}.`, { file: FORGE_PROJECT_LAYOUT, expected: projectPropPath(id) }, "warning"));
    }
  }

  // The project's own images and sounds: each a file of its folder's kind and names.
  const textures: ProjectEntry[] = [], sounds: ProjectEntry[] = [], geometryModels: ProjectEntry[] = [], editor: ProjectEntry[] = [];
  for (const [path, bytes] of byPath) {
    if (path.startsWith(FORGE_PROJECT_EDITOR)) {
      if (!PROJECT_EDITOR_FILE.test(path)) continue;          // named by no rule: refused below, as any unknown file
      if (bytes.length > PACK_MEMBER_BYTES_ADAPTATION) { out.push(finding(FORGE_PROJECT_CODES.tooLarge, `A file is at most ${PACK_MEMBER_BYTES_ADAPTATION} bytes.`, { file: prefix + path })); continue; }
      editor.push({ path, bytes });
      continue;
    }
    if (path.startsWith(FORGE_PROJECT_GEOMETRY_MODELS)) {
      if (!PROJECT_GEOMETRY_MODEL_FILE.test(path) && !PROJECT_GEOMETRY_MODEL_LEGACY_FILE.test(path)) { out.push(finding(FORGE_PROJECT_CODES.assetInvalid, "A geometry model is a .forgeasset in geometry/models/ itself, named 1-64 of A-Z a-z 0-9 _ . -", { file: prefix + path })); continue; }
      if (bytes.length > PACK_MEMBER_BYTES_ADAPTATION) { out.push(finding(FORGE_PROJECT_CODES.tooLarge, `A file is at most ${PACK_MEMBER_BYTES_ADAPTATION} bytes.`, { file: prefix + path })); continue; }
      geometryModels.push({ path, bytes });
      continue;
    }
    const isTexture = path.startsWith(FORGE_PROJECT_TEXTURES), isSound = path.startsWith(FORGE_PROJECT_SOUNDS);
    if (!isTexture && !isSound) continue;
    if (!(isTexture ? PROJECT_TEXTURE_FILE.test(path) || PROJECT_TEXTURE_LEGACY_FILE.test(path) : PROJECT_SOUND_FILE.test(path) || PROJECT_SOUND_LEGACY_FILE.test(path))) {
      out.push(finding(FORGE_PROJECT_CODES.assetInvalid, isTexture ? "A texture is a .forgeasset in textures/ itself, named 1-64 of A-Z a-z 0-9 _ . -" : "A sound is a .forgeasset in sounds/ itself, named 1-64 of A-Z a-z 0-9 _ . -", { file: prefix + path }));
      continue;
    }
    if (bytes.length > PACK_MEMBER_BYTES_ADAPTATION) { out.push(finding(FORGE_PROJECT_CODES.tooLarge, `A file is at most ${PACK_MEMBER_BYTES_ADAPTATION} bytes.`, { file: prefix + path })); continue; }
    (isTexture ? textures : sounds).push({ path, bytes });
  }
  const byName = (a: ProjectEntry, b: ProjectEntry): number => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  textures.sort(byName); sounds.sort(byName); geometryModels.sort(byName); editor.sort(byName);

  // Every other file.
  for (const path of byPath.keys()) {
    if (path === FORGE_PROJECT_FILE || path === FORGE_PROJECT_LAYOUT || path === FORGE_PROJECT_GEOMETRY || path === FORGE_PROJECT_GEOMETRY_PATCH || path.startsWith(FORGE_PROJECT_PROPS)
      || path.startsWith(FORGE_PROJECT_TEXTURES) || path.startsWith(FORGE_PROJECT_SOUNDS) || path.startsWith(FORGE_PROJECT_GEOMETRY_MODELS)
      || PROJECT_EDITOR_FILE.test(path)) continue;
    const reserved = FORGE_PROJECT_RESERVED.find((r) => path.startsWith(r));
    if (reserved) out.push(finding(FORGE_PROJECT_CODES.memberUnsupported, `This build does not read a project's ${reserved} yet.`, { file: prefix + path }));
    else out.push(finding(FORGE_PROJECT_CODES.memberUnknown, `A project holds ${FORGE_PROJECT_FILE}, ${FORGE_PROJECT_LAYOUT}, ${FORGE_PROJECT_GEOMETRY}, ${FORGE_PROJECT_PROPS}, ${FORGE_PROJECT_TEXTURES}, ${FORGE_PROJECT_SOUNDS}, ${FORGE_PROJECT_GEOMETRY_MODELS} and ${FORGE_PROJECT_EDITOR}<area>/<name> only.`, { file: prefix + path }));
  }

  if (out.some((d) => d.severity === "error") || !manifest || !record || layoutText === null) return failed();
  return { ok: true, project: { manifest, layoutText, record, geometry, geometryPatch, props, propIds, textures, sounds, geometryModels, editor }, diagnostics: out };
}
