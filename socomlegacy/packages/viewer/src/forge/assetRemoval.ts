import { CONTENT_ASSET_ID, FORGE_ASSET_NAME, projectAssetStem, readForgeAsset, writeForgeAsset, type ProjectEntry } from '@s2u/creator-contracts';
import { projectPropAssetPath, projectGeometryModelPath } from './projectModel';
import { projectSoundPath } from './projectSound';
import { projectTexturePath } from './projectTexture';

/**
 * A project asset removed from its project, and the assets a project's map uses that it does not hold (a browser
 * adaptation, no original). The Forge's owner (crispy, OT.R112), 2026-12-19: "can we have a way to remove imported
 * assets from the project ... add it as an item in the context menu"; of one still in use, "Ask, then remove uses"; and
 * "if there is any asset that is missing and we open the app, can you show a warning saying missing assets or broken
 * assets".
 */

export type ProjectAssetKind = 'prop' | 'geometry' | 'texture' | 'sound';

/**
 * Every file `name` of `kind` may be kept in: its `.forgeasset`, an older project's name of it (`<name>.forgeasset`),
 * and its loose files from before (a prop's glb, definition and shapes; a texture's, sound's or model's own file).
 */
export function assetRemovalPaths(kind: ProjectAssetKind, name: string): string[] {
  switch (kind) {
    case 'prop': return [projectPropAssetPath(name), `props/${name}.glb`, `props/${name}.json`, `editor/shapes/${name}.json`];
    case 'geometry': return [projectGeometryModelPath(name), `geometry/models/${name}.forgeasset`, `geometry/models/${name}`];
    case 'texture': return [projectTexturePath(name), `textures/${name}.forgeasset`, `textures/${name}`];
    case 'sound': return [projectSoundPath(name), `sounds/${name}.forgeasset`, `sounds/${name}`];
  }
}

/** The project's files without `name`'s (`assetRemovalPaths`, case aside). */
export function withoutAssetFiles(files: readonly ProjectEntry[], kind: ProjectAssetKind, name: string): ProjectEntry[] {
  const gone = new Set(assetRemovalPaths(kind, name).map((p) => p.toLowerCase()));
  return files.filter((f) => !gone.has(f.path.toLowerCase()));
}

/** Whether a Forge object's script (`ScriptSteps`, any depth: its steps, its sequences, a branch's) plays `sound` from `from`. */
export function scriptPlaysSound(script: unknown, sound: string, from: string): boolean {
  if (Array.isArray(script)) return script.some((s) => scriptPlaysSound(s, sound, from));
  if (!script || typeof script !== 'object') return false;
  const o = script as Record<string, unknown>;
  if (o['do'] === 'sound' && o['name'] === sound && o['from'] === from) return true;
  return Object.values(o).some((v) => typeof v === 'object' && scriptPlaysSound(v, sound, from));
}

/** Every sound a Forge object's script plays from `from` (any depth), each once, in the order it first plays. */
export function soundsPlayed(script: unknown, from: string): string[] {
  const out = new Set<string>();
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (!v || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    if (o['do'] === 'sound' && o['from'] === from && typeof o['name'] === 'string') out.add(o['name']);
    Object.values(o).forEach((x) => { if (typeof x === 'object') walk(x); });
  };
  walk(script);
  return [...out];
}

/** What a project's map uses of its own that the project does not hold, each named once (case aside), and its asset files that do not read. */
export interface MissingProjectAssets { props: string[]; textures: string[]; sounds: string[]; broken: string[] }

export function missingProjectAssets(o: {
  /** The project props its placed pieces name (by id). */
  props: readonly string[];
  /** The textures its faces wear (by name). */
  textures: readonly string[];
  /** The project sounds its objects' scripts play (by their bank names). */
  sounds: readonly string[];
  /** What the project holds: its props' ids, every texture its faces may wear, its sounds' bank names. */
  held: { props: readonly string[]; textures: readonly string[]; soundNames: readonly string[] };
  /** Its asset files that did not read (their paths). */
  broken: readonly string[];
}): MissingProjectAssets {
  const absent = (used: readonly string[], held: readonly string[]): string[] => {
    const have = new Set(held.map((h) => h.toLowerCase()));
    const seen = new Set<string>();
    return used.filter((u) => { const k = u.toLowerCase(); if (have.has(k) || seen.has(k)) return false; seen.add(k); return true; });
  };
  return { props: absent(o.props, o.held.props), textures: absent(o.textures, o.held.textures), sounds: absent(o.sounds, o.held.soundNames), broken: [...new Set(o.broken)] };
}

/**
 * `name` of `kind` renamed `plain` (the Forge's owner (crispy, OT.R112), 2026-12-19: "also add a rename option for local assets"):
 * its `.forgeasset` written again under the new name -- a texture's, sound's or model's keeping its extension
 * (`brick.jpg` as `stones.jpg`), a prop's its id, its definition's id and model with it -- at its new plain file name;
 * every blob, setting and datum as it was. Refused (said why) for a name that is not a file name, unchanged or taken.
 */
export async function renamedAssetFiles(files: readonly ProjectEntry[], kind: ProjectAssetKind, name: string, plain: string):
    Promise<{ files: ProjectEntry[]; name: string } | { refusal: string }> {
  const stem = plain.trim();
  if (!stem || !FORGE_ASSET_NAME.test(stem) || /\.$/.test(stem)) return { refusal: `${plain || 'An empty name'} is not a name an asset can have: 1-64 of A-Z a-z 0-9 _ . -` };
  const ext = kind === 'prop' ? '' : /\.[^.]*$/.exec(name)?.[0] ?? '';
  const next = `${stem}${ext}`;
  if (kind === 'prop' ? !CONTENT_ASSET_ID.test(next) : !FORGE_ASSET_NAME.test(next)) return { refusal: `${next} is too long for an asset's name` };
  if (next === name) return { refusal: `${name} has that name already` };
  const pathOf = (n: string): string => assetRemovalPaths(kind, n)[0]!;
  const at = files.findIndex((f) => f.path.toLowerCase() === pathOf(name).toLowerCase() || f.path.toLowerCase() === `${pathOf(name).replace(/\.forgeasset$/i, '')}${ext}.forgeasset`.toLowerCase());
  if (at < 0) return { refusal: `${name}'s .forgeasset is not in the project` };
  const target = pathOf(next).toLowerCase();
  const own = projectAssetStem(name).toLowerCase() === stem.toLowerCase();
  if (!own && files.some((f) => f.path.toLowerCase() === target)) return { refusal: `The project already has a ${kind === 'geometry' ? 'model' : kind} named ${stem}` };
  const read = readForgeAsset(files[at]!.bytes, files[at]!.path);
  if (Array.isArray(read)) return { refusal: `${files[at]!.path} does not read: ${read[0]?.text ?? 'invalid'}` };
  let data = read.data;
  if (kind === 'prop') {
    const def = read.data['definition'];
    if (!def || typeof def !== 'object') return { refusal: `${name} holds no prop definition` };
    const d = def as Record<string, unknown>;
    const visual = d['visual'] && typeof d['visual'] === 'object' ? d['visual'] as Record<string, unknown> : {};
    data = { ...read.data, definition: { ...d, assetId: next, visual: { ...visual, member: `props/${next}.glb` } } };
  }
  const bytes = await writeForgeAsset({
    kind: read.kind, kindVersion: read.kindVersion, name: next, source: read.source, settings: read.settings, data,
    blobs: read.blobs.map((b) => ({ name: b.name, type: b.type, bytes: b.bytes })),
  });
  const out = files.filter((_, i) => i !== at);
  out.splice(at, 0, { ...files[at]!, path: pathOf(next), bytes });
  return { files: out, name: next };
}

/** `script` (a Forge object's `ScriptSteps`) with each sound from `from` that `map` names played by its new name; `script` itself where none is. */
export function remapScriptSounds<T>(script: T, map: ReadonlyMap<string, string>, from: string): T {
  if (!map.size) return script;
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) { const out = v.map(walk); return out.some((x, i) => x !== v[i]) ? out : v; }
    if (!v || typeof v !== 'object') return v;
    const o = v as Record<string, unknown>;
    let changed = false;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) { const y = typeof x === 'object' ? walk(x) : x; out[k] = y; if (y !== x) changed = true; }
    if (o['do'] === 'sound' && o['from'] === from && typeof o['name'] === 'string' && map.has(o['name'])) { out['name'] = map.get(o['name']); changed = true; }
    return changed ? out : v;
  };
  return walk(script) as T;
}
