import type { Archives } from '../forge/archives';
import type { SavedWorld } from '../forge/geometry/geometryFile';
import { buildHullWith } from '../forge/geometry/hullGeometry';
import { compileDraws, GEOMETRY_OWNER_MODEL, geometryOfMap, type WorldGeometry } from '../forge/geometry/world';
import type { LoadedMap } from '../loadMap';
import { christmasHullChecks, crossroadsXmasTexture, type CrossroadsXmasData } from './crossroadsXmasData';

/**
 * Offline fan-map preparation (OT.R251). Supply Archives.texture or its offline equivalent backed by
 * mapTextures.libraryTexture. Like forge/page.ts restoreLayoutGeometry, a name already on the base wins.
 * Keep the stock map's texture tables untouched, even if a later donor fails.
 */
export async function withCrossroadsXmasTextures(
  base: LoadedMap, data: CrossroadsXmasData, archives: Pick<Archives, 'texture'>,
): Promise<LoadedMap> {
  if (!data.geometry.lent.length) return base;
  const textures = { ...base.textures }, textureFlags = { ...base.textureFlags }, textureMips = { ...base.textureMips };
  // texturesFrom keeps one decoded bank. Pick the winners in save order before grouping by archive.
  const claimed = new Set(Object.keys(textures));
  const requests = new Map<string, { name: string; id: string }[]>();
  for (const id of data.geometry.lent) {
    const { source, name } = crossroadsXmasTexture(id);
    if (claimed.has(name)) continue;
    claimed.add(name);
    const batch = requests.get(source) ?? [];
    batch.push({ name, id });
    requests.set(source, batch);
  }
  for (const [source, batch] of requests) for (const { name, id } of batch) {
    const got = await archives.texture(source, name);
    if (!got) throw new Error(`Missing Frostroads texture ${id}`);
    textures[name] = got.rgba;
    textureFlags[name] = got.flags;
    if (got.mips) textureMips[name] = got.mips;
  }
  return { ...base, textures, textureFlags, textureMips };
}

/**
 * XMAS-FAST-ROOM (a server adaptation, no original): the match server's room checks the pair's lent textures are on the
 * disc as `withCrossroadsXmasTextures` would find them -- the same winners (a name already on the base wins), the same
 * refusal -- without decoding them: a texture is drawn only, and the hull (`buildHullWith`) reads none. `has` answers as
 * `libraryTexture` finds a texture (its key in the archive's first asset library holding the name, with a `texdat`).
 */
export async function requireCrossroadsXmasTextures(
  base: LoadedMap, data: CrossroadsXmasData, has: (source: string, name: string) => Promise<boolean>,
): Promise<void> {
  const claimed = new Set(Object.keys(base.textures));
  for (const id of data.geometry.lent) {
    const { source, name } = crossroadsXmasTexture(id);
    if (claimed.has(name)) continue;
    claimed.add(name);
    if (!await has(source, name)) throw new Error(`Missing Frostroads texture ${id}`);
  }
}

/**
 * Forge's hullObjectsOf uses one root (-1) for a disc with no owner tags. applyHullEdits replaces the
 * editable polygons as a unit. Check that the authored root still spans the original face slots, with
 * deletions left as nulls. This establishes owner consistency only. Review intentional cuts in Play.
 */
export function requireChristmasHull(base: LoadedMap, geometry: CrossroadsXmasData['geometry']): void {
  const { geo, hull } = geometry;
  if (base.ownerNodes) return;
  if (!christmasHullChecks(geometry).length && !geo.clearedNodes?.length && !hull?.clearedNodes?.length
    && !hull?.objects.some((o) => o.manual && o.hullNode !== undefined)) return;
  const roots = hull?.objects.filter((o) => o.hullNode !== undefined) ?? [];
  const root = roots[0];
  const invalid = 'Frostroads edits require collision owner tags or a complete manual world hull';
  if (!base.ground || !geo.collision || roots.length !== 1 || !root?.manual || root.hullNode !== -1
    || root.hidden || root.hullOf !== undefined || hull?.clearedNodes?.length || geo.clearedNodes?.length
    || geo.objects.some((o) => o.group !== undefined && (o.moved || o.hidden))) throw new Error(invalid);

  // Same boundaries as hullGeometry.editable. Doors, tilted frames and newly built solids stay separate.
  const owners = base.ground.owners.map((o, index) => ({ o, index }))
    .filter(({ o }) => o.count && !o.sweep && !o.frame && o.modelName !== GEOMETRY_OWNER_MODEL)
    .sort((a, b) => a.o.first - b.o.first);
  const faces = root.mesh.faces, editable = new Set<number>();
  let slot = 0, kept = 0;
  for (const { o, index } of owners) {
    editable.add(index);
    for (let i = 0; i < o.count; i++) {
      const face = faces[slot++];
      if (face === null) continue;
      if (face?.owner !== index) throw new Error(invalid);
      kept++;
    }
  }
  if (!kept) throw new Error(invalid);
  for (; slot < faces.length; slot++) {
    const owner = faces[slot]?.owner;
    if (owner !== undefined && !editable.has(owner)) throw new Error(invalid);
  }
}

/**
 * Restore the saved world before composing the layout's pieces, settings and objectives. Pass a fresh
 * loadMap with worldNodes enabled through withCrossroadsXmasTextures first. No room or editor state.
 */
export function compileCrossroadsXmasWorld(base: LoadedMap, data: CrossroadsXmasData, lent: 'decoded' | 'checked' = 'decoded'): LoadedMap {
  const { layout, geometry } = data;
  if (base.archive !== 'MP72' || layout.base.kind !== 'map' || layout.base.archive !== base.archive) {
    throw new Error('Frostroads geometry requires the MP72 base');
  }
  // loadMap omits ownerNodes when the node walk and the collision owner count differ (including MP72).
  // As in the editor, preserve that absence. Never invent an owner mapping by index.
  if (!base.worldNodes?.length || !base.ground || (base.ownerNodes && base.ownerNodes.length !== base.ground.owners.length)
    || !base.world.length || base.world.some((d) => d.triNodes?.length !== d.indices.length / 3)) {
    throw new Error('Load MP72 with worldNodes enabled and matching collision owner tags');
  }
  // XMAS-FAST-ROOM: 'checked', the server's room -- the lent textures were found, not decoded (`requireCrossroadsXmasTextures`).
  if (lent === 'decoded') for (const id of geometry.lent) {
    const { name } = crossroadsXmasTexture(id);
    if (!Object.hasOwn(base.textures, name) || !Object.hasOwn(base.textureFlags, name)) throw new Error(`Missing Frostroads texture ${id}`);
  }

  // GeometryEditor.restoreSaved, without the editor's undo copies. SLGE omits the disc's original mesh,
  // collision layer and owner tags. Both the drawn geometry and the manual hull read those from this base.
  const fresh = geometryOfMap(base);
  const restore = (w: SavedWorld): WorldGeometry => ({
    objects: w.objects, collision: w.collision ? fresh.collision : null, ownerNodes: fresh.ownerNodes,
    ...(w.original && fresh.original ? { original: fresh.original } : {}),
    ...(w.clearedNodes ? { clearedNodes: w.clearedNodes } : {}),
    ...(w.clearedSolids ? { clearedSolids: w.clearedSolids } : {}),
  });
  const geo = restore(geometry.geo);
  const world = compileDraws(geo, undefined, base.grid);
  const ground = buildHullWith(geo, geometry.hull ? restore(geometry.hull) : null);
  if (!world.length || !ground?.points.length) throw new Error('Frostroads has no visible geometry or collision');
  // This is a Forge preview. Without owner tags Build cannot move the original hull with a grouped draw.
  const checks = base.ownerNodes ? [] : christmasHullChecks(geometry);
  const diagnostics = [...base.diagnostics];
  if (checks.length) diagnostics.push('Missing collision owner tags. Verify the edited hull for ' + checks.join(', '));
  return { ...base, world, ground, diagnostics };
}
