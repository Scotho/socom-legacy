/**
 * File > Import Asset (the Forge's owner (crispy, OT.R112), 2026-12-17: "Add an import menu in the file menu. call it \"Import Asset\",
 * should be next to export"; a browser adaptation, no original): one file chooser for every kind the Assets dock's
 * Import takes, each chosen file sent to its kind's own import by its extension.
 */
export type ImportKind = 'model' | 'texture' | 'sound';

const KINDS: Readonly<Record<string, ImportKind>> = Object.freeze({
  glb: 'model', png: 'texture', jpg: 'texture', jpeg: 'texture', wav: 'sound', ogg: 'sound', mp3: 'sound',
});

/** The chooser's `accept`: the extensions of every kind. */
export const IMPORT_ASSET_ACCEPT = Object.keys(KINDS).map((e) => `.${e}`).join(',');

/** The kind a file named `name` imports as, or null (not one the Forge takes). */
export function importKindOf(name: string): ImportKind | null {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? null : KINDS[name.slice(dot + 1).toLowerCase()] ?? null;
}

/** A batch of files by kind, each kind in the batch's order; `refused`: the files the Forge does not take. */
export interface ImportBatch<F extends { name: string }> { models: F[]; textures: F[]; sounds: F[]; refused: F[] }

/**
 * Several assets at once (the Forge's owner (crispy, OT.R112), 2026-12-18: "our import tool needs to be able to import multiple assets at once"):
 * a picker's or a drop's files sorted by kind (`importKindOf`).
 */
export function sortImports<F extends { name: string }>(files: readonly F[]): ImportBatch<F> {
  const out: ImportBatch<F> = { models: [], textures: [], sounds: [], refused: [] };
  for (const f of files) {
    const kind = importKindOf(f.name);
    (kind === 'model' ? out.models : kind === 'texture' ? out.textures : kind === 'sound' ? out.sounds : out.refused).push(f);
  }
  return out;
}

/** Whether a drag carries files from outside the page (its `types` name `Files`): the asset browser's drop takes those alone. */
export function droppedFiles(data: { types: readonly string[] } | null | undefined): boolean {
  return !!data && Array.from(data.types).includes('Files');
}
