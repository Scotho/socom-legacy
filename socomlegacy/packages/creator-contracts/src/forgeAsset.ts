/**
 * `.forgeasset`: the one file every asset imported into a Forge project is saved as (a browser adaptation with no
 * original: the disc's own assets live in its archives). The Forge's owner (crispy, OT.R112), 2026-12-19: "All assets we
 * import must save as a .forgeasset file ... they should be converted into a engine ready format", "the forgeasset is
 * merely just a wrapper for assets", and "these assets are easy to version, and upgrade over engine version changes".
 *
 * It is a wrapper, not a format of its own: each payload is a format that already exists (a WebP or KTX2 picture, a
 * VAG sample, a glb), stored as the engine takes it, so a project opens without decoding its imports again. The
 * original file is not kept (the maker has it); its name, size and SHA-256 are, so a reimport can name it.
 *
 * Layout (little-endian):
 *   0   4  magic "FGAS"
 *   4   4  container version (`FORGE_ASSET_CONTAINER_VERSION`)
 *   8   4  header length N
 *   12  N  header: canonical JSON (`canonicalJson`), UTF-8
 *   ..     each blob in header order, each starting on an 8-byte boundary from the file's start (zero padding before
 *          it), so a typed array can view it in place; nothing after the last blob.
 *
 * Header fields: `kind`, `kindVersion` (the version of that kind's payloads and data, which `upgradeForgeAsset` steps
 * through), `name`, `source` (optional), `settings` (the import window's choices), `data` (the kind's own facts), and
 * `blobs` ({name, type, size, sha256}, in file order). The same asset always writes the same bytes.
 */
import { diagnostic, type Diagnostic } from "./diagnostics.js";
import { canonicalJson, sha256Hex, type Sha256 } from "./digest.js";

export const FORGE_ASSET_EXTENSION = ".forgeasset" as const;
export const FORGE_ASSET_MAGIC = "FGAS" as const;
export const FORGE_ASSET_CONTAINER_VERSION = 1 as const;
/** The kinds of asset a project imports. */
export const FORGE_ASSET_KINDS = ["texture", "sound", "prop", "geometry-model"] as const;
export type ForgeAssetKind = (typeof FORGE_ASSET_KINDS)[number];
/** This build's version of each kind's payloads and data: an older one is upgraded on open (`upgradeForgeAsset`). */
export const FORGE_ASSET_KIND_VERSIONS: Readonly<Record<ForgeAssetKind, number>> = Object.freeze({
  texture: 1,
  // 2: its audio Opus in Ogg (the Forge's owner (crispy, OT.R112), 2026-12-19: "Use Opus"); 1 held the PS2 sample (VAG).
  sound: 2,
  prop: 1,
  "geometry-model": 1,
});
/** The most bytes a header may take (a browser adaptation: a bound so a bad length never allocates past it). */
export const FORGE_ASSET_HEADER_BYTES_ADAPTATION = 1 << 20;
/** An asset's and a blob's name: the characters of a project file's name. */
export const FORGE_ASSET_NAME = /^[A-Za-z0-9_.-]{1,64}$/;

export const FORGE_ASSET_CODES = Object.freeze({
  /** Not a `.forgeasset` (no magic, or too short for its head). */
  notForgeAsset: "forgeAsset.NOT_FORGE_ASSET",
  /** A container version this build does not read. */
  containerNewer: "forgeAsset.CONTAINER_NEWER",
  /** The header does not read: bad JSON, a field missing, unknown or of the wrong type. */
  headerInvalid: "forgeAsset.HEADER_INVALID",
  /** A kind this build does not know. */
  kindUnknown: "forgeAsset.KIND_UNKNOWN",
  /** A kind version newer than this build's (made by a newer Forge). */
  kindNewer: "forgeAsset.KIND_NEWER",
  /** The blobs do not fit the file: cut short, or bytes past the last. */
  blobInvalid: "forgeAsset.BLOB_INVALID",
  /** A blob's bytes are not its SHA-256. */
  digestMismatch: "forgeAsset.DIGEST_MISMATCH",
} as const);

/** The file an asset was imported from: named, never kept. */
export interface ForgeAssetSource {
  readonly file: string;
  readonly size: number;
  readonly sha256: string;
}
export type ForgeAssetJson = Readonly<Record<string, unknown>>;

export interface ForgeAssetBlobInput {
  readonly name: string;
  /** Its media type (`image/webp`, `model/gltf-binary`, `audio/x-vag`...). */
  readonly type: string;
  readonly bytes: Uint8Array;
}
export interface ForgeAssetInput {
  readonly kind: ForgeAssetKind;
  /** Defaults to this build's (`FORGE_ASSET_KIND_VERSIONS`). */
  readonly kindVersion?: number;
  readonly name: string;
  readonly source?: ForgeAssetSource | null;
  readonly settings?: ForgeAssetJson;
  readonly data?: ForgeAssetJson;
  readonly blobs: readonly ForgeAssetBlobInput[];
}
export interface ForgeAssetBlob extends ForgeAssetBlobInput {
  readonly size: number;
  readonly sha256: string;
}
export interface ForgeAsset {
  readonly containerVersion: number;
  readonly kind: ForgeAssetKind;
  readonly kindVersion: number;
  readonly name: string;
  readonly source: ForgeAssetSource | null;
  readonly settings: ForgeAssetJson;
  readonly data: ForgeAssetJson;
  /** In file order; each blob's bytes a view into the file read. */
  readonly blobs: readonly ForgeAssetBlob[];
  blob(name: string): ForgeAssetBlob | null;
}

/** Checks a writer may skip, only so a test can make a file a reader refuses. */
export interface ForgeAssetWriteOptions {
  readonly allowNewer?: boolean;
  readonly allowUnknownKind?: boolean;
  readonly allowUnknownFields?: boolean;
}

const HEAD_BYTES = 12;
const align8 = (n: number): number => (n + 7) & ~7;
const HEADER_FIELDS = new Set(["kind", "kindVersion", "name", "source", "settings", "data", "blobs"]);
const BLOB_FIELDS = new Set(["name", "type", "size", "sha256"]);
const SOURCE_FIELDS = new Set(["file", "size", "sha256"]);
const SHA256_HEX = /^[0-9a-f]{64}$/;
const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const isKind = (v: unknown): v is ForgeAssetKind => (FORGE_ASSET_KINDS as readonly unknown[]).includes(v);
const isType = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 128 && /^[\x21-\x7e]+$/.test(v);

const finding = (code: string, text: string, file?: string, field?: string): Diagnostic =>
  diagnostic({ source: "pack", severity: "error", code, text, evidence: "validation", file, field });

/** What is wrong with a header's fields, each a [code, text, field]; empty when it reads. */
function headerFaults(h: Record<string, unknown>, options: ForgeAssetWriteOptions = {}): [string, string, string?][] {
  const out: [string, string, string?][] = [];
  const bad = (text: string, field?: string): void => { out.push([FORGE_ASSET_CODES.headerInvalid, text, field]); };
  if (!options.allowUnknownFields) for (const k of Object.keys(h)) if (!HEADER_FIELDS.has(k)) bad(`The header has a field this Forge does not know: ${k}.`, k);
  if (!isKind(h["kind"]) && !options.allowUnknownKind) {
    out.push([typeof h["kind"] === "string" ? FORGE_ASSET_CODES.kindUnknown : FORGE_ASSET_CODES.headerInvalid, `The asset's kind ${JSON.stringify(h["kind"])} is not one this Forge knows.`, "kind"]);
  }
  const v = h["kindVersion"];
  if (!isCount(v) || v < 1) bad("The kind version is not a whole number from 1.", "kindVersion");
  else if (isKind(h["kind"]) && v > FORGE_ASSET_KIND_VERSIONS[h["kind"]] && !options.allowNewer) {
    out.push([FORGE_ASSET_CODES.kindNewer, `This ${h["kind"]} was saved by a newer Forge (version ${v}; this one reads up to ${FORGE_ASSET_KIND_VERSIONS[h["kind"]]}).`, "kindVersion"]);
  }
  if (typeof h["name"] !== "string" || !FORGE_ASSET_NAME.test(h["name"])) bad("The asset's name is not 1-64 of A-Z a-z 0-9 _ . -", "name");
  const s = h["source"];
  if (s !== undefined && !(isObject(s) && Object.keys(s).every((k) => SOURCE_FIELDS.has(k)) && typeof s["file"] === "string" && s["file"].length > 0
    && s["file"].length <= 255 && isCount(s["size"]) && typeof s["sha256"] === "string" && SHA256_HEX.test(s["sha256"]))) {
    bad("The source is not a file name, a size and a SHA-256.", "source");
  }
  for (const k of ["settings", "data"] as const) if (h[k] !== undefined && !isObject(h[k])) bad(`The ${k} are not an object.`, k);
  const blobs = h["blobs"];
  if (!Array.isArray(blobs)) { bad("The blobs are not a list.", "blobs"); return out; }
  const names = new Set<string>();
  for (const b of blobs) {
    if (!isObject(b) || !Object.keys(b).every((k) => BLOB_FIELDS.has(k)) || typeof b["name"] !== "string" || !FORGE_ASSET_NAME.test(b["name"])
      || !isType(b["type"]) || !isCount(b["size"]) || typeof b["sha256"] !== "string" || !SHA256_HEX.test(b["sha256"])) {
      bad("A blob is not a name (1-64 of A-Z a-z 0-9 _ . -), a media type, a size and a SHA-256.", "blobs");
      continue;
    }
    if (names.has(b["name"])) bad(`The blob ${b["name"]} is named twice.`, "blobs");
    names.add(b["name"]);
  }
  return out;
}

/** The asset's file. Throws when the input would not read back (a bad name, a blob named twice...). */
export async function writeForgeAsset(input: ForgeAssetInput, hash?: Sha256, options: ForgeAssetWriteOptions = {}): Promise<Uint8Array> {
  const extra = Object.fromEntries(Object.entries(input).filter(([k]) => !HEADER_FIELDS.has(k)));
  const header: Record<string, unknown> = {
    ...extra,
    kind: input.kind,
    kindVersion: input.kindVersion ?? (isKind(input.kind) ? FORGE_ASSET_KIND_VERSIONS[input.kind] : 1),
    name: input.name,
    ...(input.source ? { source: { file: input.source.file, size: input.source.size, sha256: input.source.sha256 } } : {}),
    settings: input.settings ?? {},
    data: input.data ?? {},
    blobs: await Promise.all(input.blobs.map(async (b) => ({ name: b.name, type: b.type, size: b.bytes.length, sha256: await sha256Hex(b.bytes, hash) }))),
  };
  const faults = headerFaults(header, options);
  if (faults.length) throw new Error(`The .forgeasset would not read: ${faults.map(([, t]) => t).join(" ")}`);
  const json = new TextEncoder().encode(canonicalJson(header));
  if (json.length > FORGE_ASSET_HEADER_BYTES_ADAPTATION) throw new Error("The .forgeasset's header is past its bound.");
  let size = HEAD_BYTES + json.length;
  const at = input.blobs.map((b) => { const start = align8(size); size = start + b.bytes.length; return start; });
  const out = new Uint8Array(size);
  out.set(new TextEncoder().encode(FORGE_ASSET_MAGIC), 0);
  const view = new DataView(out.buffer);
  view.setUint32(4, FORGE_ASSET_CONTAINER_VERSION, true);
  view.setUint32(8, json.length, true);
  out.set(json, HEAD_BYTES);
  input.blobs.forEach((b, i) => out.set(b.bytes, at[i]!));
  return out;
}

/**
 * The asset a file holds, or why it does not read. Its blobs are views into `bytes` (not copied); their SHA-256s are
 * checked apart (`verifyForgeAsset`), so an open need not hash every byte.
 */
export function readForgeAsset(bytes: Uint8Array, file?: string): ForgeAsset | Diagnostic[] {
  const fail = (code: string, text: string, field?: string): Diagnostic[] => [finding(code, text, file, field)];
  if (bytes.length < HEAD_BYTES || new TextDecoder().decode(bytes.subarray(0, 4)) !== FORGE_ASSET_MAGIC) {
    return fail(FORGE_ASSET_CODES.notForgeAsset, "The file is not a .forgeasset.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const containerVersion = view.getUint32(4, true);
  if (containerVersion < 1 || containerVersion > FORGE_ASSET_CONTAINER_VERSION) {
    return fail(FORGE_ASSET_CODES.containerNewer, `The .forgeasset is container version ${containerVersion}; this Forge reads up to ${FORGE_ASSET_CONTAINER_VERSION}.`);
  }
  const n = view.getUint32(8, true);
  if (n > FORGE_ASSET_HEADER_BYTES_ADAPTATION || HEAD_BYTES + n > bytes.length) return fail(FORGE_ASSET_CODES.blobInvalid, "The .forgeasset is cut short.");
  let h: unknown;
  try { h = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(HEAD_BYTES, HEAD_BYTES + n))); } catch { h = null; }
  if (!isObject(h)) return fail(FORGE_ASSET_CODES.headerInvalid, "The .forgeasset's header is not a JSON object.");
  const faults = headerFaults(h);
  if (faults.length) return faults.map(([code, text, field]) => finding(code, text, file, field));
  const listed = h["blobs"] as { name: string; type: string; size: number; sha256: string }[];
  let end = HEAD_BYTES + n;
  const blobs: ForgeAssetBlob[] = [];
  for (const b of listed) {
    const start = align8(end);
    if (start + b.size > bytes.length) return fail(FORGE_ASSET_CODES.blobInvalid, `The .forgeasset is cut short in its blob ${b.name}.`, "blobs");
    blobs.push({ name: b.name, type: b.type, size: b.size, sha256: b.sha256, bytes: bytes.subarray(start, start + b.size) });
    end = start + b.size;
  }
  if (end !== bytes.length) return fail(FORGE_ASSET_CODES.blobInvalid, "The .forgeasset has bytes past its last blob.");
  const byName = new Map(blobs.map((b) => [b.name, b] as const));
  return {
    containerVersion,
    kind: h["kind"] as ForgeAssetKind,
    kindVersion: h["kindVersion"] as number,
    name: h["name"] as string,
    source: (h["source"] as ForgeAssetSource | undefined) ?? null,
    settings: (h["settings"] as ForgeAssetJson | undefined) ?? {},
    data: (h["data"] as ForgeAssetJson | undefined) ?? {},
    blobs,
    blob: (name) => byName.get(name) ?? null,
  };
}

/** Each blob whose bytes are not its SHA-256 (an error naming `blobs.<name>`); empty when every one is. */
export async function verifyForgeAsset(asset: ForgeAsset, hash?: Sha256, file?: string): Promise<Diagnostic[]> {
  const out: Diagnostic[] = [];
  for (const b of asset.blobs) {
    if ((await sha256Hex(b.bytes, hash)) !== b.sha256) out.push(finding(FORGE_ASSET_CODES.digestMismatch, `The blob ${b.name} is not the bytes it was saved as.`, file, `blobs.${b.name}`));
  }
  return out;
}

/**
 * One upgrade of a kind's payloads and data, from the version it is keyed by to the next: the asset as it was, its next
 * version's input back -- or null when the file alone cannot make it (the asset is then reimported from its source).
 */
export type ForgeAssetUpgradeStep = (asset: ForgeAssetInput & { readonly kindVersion: number }) => ForgeAssetInput | null;
/** Each kind's steps, keyed by the version each upgrades from. */
export type ForgeAssetUpgrades = Partial<Record<ForgeAssetKind, Readonly<Record<number, ForgeAssetUpgradeStep>>>>;
export type ForgeAssetUpgrade =
  | { readonly status: "current"; readonly asset: ForgeAsset }
  | { readonly status: "upgraded"; readonly from: number; readonly input: ForgeAssetInput & { readonly kindVersion: number } }
  | { readonly status: "needs-reimport"; readonly at: number };

/** `asset` stepped up to `to` (this build's versions), one step at a time; to be written back on the next save. */
export function upgradeForgeAsset(asset: ForgeAsset, steps: ForgeAssetUpgrades, to: Readonly<Record<ForgeAssetKind, number>> = FORGE_ASSET_KIND_VERSIONS): ForgeAssetUpgrade {
  const target = to[asset.kind];
  if (asset.kindVersion >= target) return { status: "current", asset };
  let now: ForgeAssetInput & { readonly kindVersion: number } = {
    kind: asset.kind, kindVersion: asset.kindVersion, name: asset.name, source: asset.source, settings: asset.settings, data: asset.data,
    blobs: asset.blobs.map((b) => ({ name: b.name, type: b.type, bytes: b.bytes })),
  };
  for (let v = asset.kindVersion; v < target; v++) {
    const step = steps[asset.kind]?.[v];
    const next = step ? step(now) : null;
    if (!next) return { status: "needs-reimport", at: v };
    now = { ...next, kind: asset.kind, kindVersion: v + 1 };
  }
  return { status: "upgraded", from: asset.kindVersion, input: now };
}
