import {
  FORGE_PROJECT_EXTENSION, forgeProjectEntries, readForgeProject,
  type Diagnostic, type ForgeProject, type ProjectEntry,
} from '@s2u/creator-contracts';
// The workspace's one store-only zip writer, imported by path as `./exportPack` does (`packages/playtest/src/zip.ts`).
import { writeZip } from '../../../playtest/src/zip';
import { bytesSource, openZip, ZipError } from '../zipReader';

/**
 * The Forge project as one file (phase 1 of "Forge: custom map projects and builds"; a browser adaptation with no
 * original; the owner, 2026-11-27: no project folders, "a single file ... that users can open from and save to"): the
 * contract's members (`@s2u/creator-contracts` `project.ts`: `project.json`, `layout.json`, the geometry, `props/`,
 * `textures/`, `sounds/`, `geometry/models/`) written as one stored zip with a `.forgeproj` name, and read back from one.
 * The zip is the page's own reader (`../zipReader`), which refuses an archive that would leave its folder.
 */


/**
 * The project's file name: its name as typed, then `.forgeproj` (the owner, 2026-11-27: "a single file ... we call it the
 * forgeproj"; "lets not do any sanitizations when saving the project file"). Nothing is cleaned: a Save dialog takes only
 * what its system stores, a download's name the browser cleans itself, and a build names its pack and map by the map
 * pack's slug (`layoutSlug`) whatever the file is called.
 */
export const projectFileName = (name: string): string => `${name.trim() || 'Untitled'}${FORGE_PROJECT_EXTENSION}`;

/** Whether a picked file is a project (by its name, or a zip's first bytes): the File > Open reader routes it here. */
export const isProjectFile = (name: string, head?: Uint8Array): boolean =>
  name.toLowerCase().endsWith(FORGE_PROJECT_EXTENSION) || (head !== undefined && head[0] === 0x50 && head[1] === 0x4b);

export type ProjectZipResult =
  | { readonly ok: true; readonly zip: Uint8Array; readonly name: string }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[] };

/** The project zip of a layout's text (as File > Download writes it) and its geometry file (gzipped), or the refusal. */
export async function writeProjectZip(input: { name: string; layoutText: string; geometry: Uint8Array | null; geometryPatch?: Uint8Array | null; props?: readonly ProjectEntry[]; id?: string }): Promise<ProjectZipResult> {
  const built = await forgeProjectEntries(input);
  if (!built.ok) return { ok: false, diagnostics: built.diagnostics };
  return { ok: true, zip: writeZip(built.entries.map((e) => ({ name: e.path, data: e.bytes }))), name: projectFileName(input.name) };
}

export type ProjectReadResult =
  | { readonly ok: true; readonly project: ForgeProject; readonly diagnostics: readonly Diagnostic[] }
  | { readonly ok: false; readonly diagnostics: readonly Diagnostic[]; readonly reason: string };

/** A project zip's bytes read and checked (`readForgeProject`); the reason is the first error's words. */
export async function readProjectZip(bytes: Uint8Array): Promise<ProjectReadResult> {
  let entries: ProjectEntry[];
  try {
    const zip = await openZip(bytesSource(bytes));
    entries = [];
    for (const m of zip.members) if (!m.name.endsWith('/')) entries.push({ path: m.name, bytes: await zip.read(m) });
  } catch (e) {
    const reason = e instanceof ZipError ? `The project is not a zip this page reads: ${e.message}` : e instanceof Error ? e.message : String(e);
    return { ok: false, diagnostics: [], reason };
  }
  return readProjectEntries(entries);
}

/** A project's files read and checked (`readForgeProject`), as its zip holds them; the reason is the first error's words. */
export async function readProjectEntries(entries: readonly ProjectEntry[]): Promise<ProjectReadResult> {
  const read = await readForgeProject(entries);
  if (read.ok) return { ok: true, project: read.project, diagnostics: read.diagnostics };
  const first = read.diagnostics.find((d) => d.severity === 'error') ?? read.diagnostics[0];
  return { ok: false, diagnostics: read.diagnostics, reason: first ? `${first.text}${first.file ? ` (${first.file})` : ''}` : 'The project did not read' };
}

/**
 * The handle a browser that saves a file in place gives for a picked project file (Chromium's `showOpenFilePicker` /
 * `showSaveFilePicker`), declared here: Save writes the same file again.
 */
export interface ProjectFileHandle {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: BlobPart): Promise<void>; close(): Promise<void> }>;
  /** Whether the page may read or write it now (Chromium; a handle kept from an earlier visit asks again). */
  queryPermission?(o: { mode: 'read' | 'readwrite' }): Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?(o: { mode: 'read' | 'readwrite' }): Promise<'granted' | 'denied' | 'prompt'>;
}
