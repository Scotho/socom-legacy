import { parseZdb, Zar, zdbMember, type AssetSource, type ZarKey } from '@s2u/archive';
import { isDiscArchiveStem } from '@s2u/archive/discArchives';
import { CROSSROADS_XMAS, CROSSROADS_XMAS_REVISION } from '@s2u/archive/mapNames';
import { placedKindsPast, type ForgeObject, type ScriptStep } from '@s2u/creator-contracts';
import { effectProgramsFromDisc } from '../effectData';
import { ambientProgramsOf, forgeAmbientEmitters, type AmbientProgram } from '../forge/forgeObjects';
import { withAiSoil } from '../forge/aiSoil';
import { composeLayoutFinish, composeLayoutObjects, layoutOwnSites } from '../forge/composeLayout';
import { clutterPieceOwner, layoutGround, prototypePolygons, type ClutterPieceHull, type PieceHull } from '../forge/ground';
import { groundWithout, linesWithout, placementsOf, propsWithout } from '../forge/hide';
import { parseAssetId, settingsOf, type Layout } from '../forge/layout';
import { withoutHiddenData } from '../forge/mapDataHide';
import { withMovedData } from '../forge/mapDataMove';
import { accessTemplates } from '../forge/placedAccess';
import { doorTemplates } from '../forge/placedDoors';
import { flareTemplates } from '../forge/placedFlares';
import { rosterStems } from '../forge/rosterSetting';
import { bundledBodies, checkBundledRoster } from './bundledRoster';
import { skyArchiveFor, skyDomeFor } from '../forge/skyDome';
import { turretTemplates } from '../forge/turrets';
import { PIECE_POLY_BUDGET } from '../forge/validate';
import { loadMap, type LoadedMap, type LoadMapOptions } from '../loadMap';
import { snowStepTriangles } from '../snowFootsteps';
import type { SoundEmitter } from '../soundData';
import { assetLibs, libraryTexture, textureLibrary } from '../mapTextures';
import { BOMB_STATE } from '../net/objective';
import { DOOR_GATE_WIRE_SLOTS } from '../net/codec';
import { readCrossroadsXmasPair, type ChristmasReader } from './crossroadsXmasData';
import { FROSTROADS_POSTER, withFrostroadsPosters } from './frostroadsPoster';
import { compileCrossroadsXmasWorld, requireChristmasHull, requireCrossroadsXmasTextures, withCrossroadsXmasTextures } from './crossroadsXmasWorld';

function archivePath(stem: string): string {
  if (!isDiscArchiveStem(stem)) throw new Error(`Unknown Frostroads donor ${stem}`);
  return `RUN/${stem.toUpperCase()}.ZDB`;
}

/** The worker's effects request. Snow follows the camera, as the program on its donor map does. */
export function christmasEffects(map: LoadedMap): { path: string; names: string[] }[] {
  const bySource = new Map<string, Set<string>>();
  for (const { source, name, script } of map.meta?.forgeAmbients ?? []) {
    if (script) continue;
    if (source.toUpperCase() === map.archive) continue;
    const path = archivePath(source);
    const names = bySource.get(path) ?? new Set<string>();
    names.add(name);
    bySource.set(path, names);
  }
  return [...bySource].map(([path, names]) => ({ path, names: [...names] }));
}

/**
 * XMAS-FIRE-AUDIO: the worker's sound request's borrowed part, as the Forge's own Play builds it (`../forge/page.ts`'s
 * `ambientLent` and `forgeAmbientEmitters`): each ambient object from another map lends its program's sounds from that
 * map's bank, and its `~` loops sound as the audio's emitters at its place (the placed ambients' effect runs leave `~`
 * loops to the emitters). Each donor's programs read as the effects read them (`effectProgramsFromDisc`), picked by
 * `ambientProgramsOf`. A script object (the bell) and the base's own ambients add nothing; nothing borrowed, nothing read.
 */
export async function christmasSounds(source: AssetSource, map: LoadedMap): Promise<{ lend: { from: string; names: string[] }[]; emitters: SoundEmitter[] }> {
  const lend: { from: string; names: string[] }[] = [], emitters: SoundEmitter[] = [];
  const programs = new Map<string, AmbientProgram[]>();
  for (const a of map.meta?.forgeAmbients ?? []) {
    if (a.script || a.source.toUpperCase() === map.archive) continue;
    if (!programs.has(a.source)) {
      const { all } = await effectProgramsFromDisc(source, archivePath(a.source));
      programs.set(a.source, ambientProgramsOf({ meta: { scene: { programs: all.map((program) => ({ program })) } } } as unknown as Pick<LoadedMap, 'meta'>));
    }
    const prog = programs.get(a.source)!.find((p) => p.name === a.name) ?? null;
    if (prog?.sounds.length) lend.push({ from: a.source, names: [...prog.sounds] });
    for (const e of forgeAmbientEmitters([{ kind: 'ambient', source: a.source, name: a.name, at: a.at, yaw: a.yaw }], () => prog)) emitters.push({ ...e, node: a.path });
  }
  return { lend, emitters };
}

// Forge's textureLibrary read. Keep only the most recent archive's texture bank while lending its textures.
function texturesFrom(source: AssetSource) {
  let last = '', lib: ReturnType<typeof textureLibrary> | null = null;
  return { async texture(stem: string, name: string) {
    if (last !== stem) {
      const bytes = await source.read(archivePath(stem)), toc = parseZdb(bytes), notes = { add(): void {} };
      const libs = assetLibs(bytes, toc, stem, notes);
      lib = textureLibrary(bytes, toc, stem, notes, libs.map((l) => l.stem));
      last = stem;
    }
    return lib ? libraryTexture(lib, name) : null;
  } };
}

// XMAS-FAST-ROOM (a server adaptation): whether `texturesFrom` would find a texture, read as `libraryTexture` finds it
// (`textureLibrary`'s keys: the asset libraries' TXR members in order, the first holding a name winning, then its
// `texdat`), with no palette built and nothing decoded. One archive's keys kept at a time, as `texturesFrom` keeps its bank.
function texturesFoundIn(source: AssetSource) {
  let last = '', keys: Map<string, { zar: Zar; key: ZarKey }> | null = null;
  return async (stem: string, name: string): Promise<boolean> => {
    if (last !== stem) {
      const bytes = await source.read(archivePath(stem)), toc = parseZdb(bytes), notes = { add(): void {} };
      keys = new Map();
      for (const { stem: lib } of assetLibs(bytes, toc, stem, notes)) {
        let txr: Zar;
        try { txr = Zar.parse(zdbMember(bytes, toc, `${lib}_TXR.ZED`)); } catch { continue; }
        for (const key of txr.find('textures')?.children ?? []) {
          const k = key.name.toLowerCase();
          if (!keys.has(k)) keys.set(k, { zar: txr, key });
        }
      }
      last = stem;
    }
    const hit = keys!.get(name.toLowerCase());
    return !!hit && !!hit.zar.child(hit.key, 'texdat');
  };
}

// OT.R251, fan-authored sound cue in the 2026-12-20 00:50Z Forge export. The existing script
// runner reads mp_bomb from bombPage. This grants no script support to uploaded layouts.
export const CHRISTMAS_BELL = '.BUL_BELL';
function plantBell(o: ForgeObject): boolean {
  if (o.name !== '=script' || o.source !== 'MP72' || !o.script || o.script.sequences?.length) return false;
  const planted = { do: 'while', game: 'mp_bomb', equals: BOMB_STATE.planted } as const;
  const reset: ScriptStep[] = [planted, { do: 'wait', seconds: 1 }, { do: 'endWhile' }];
  const toll: ScriptStep = { do: 'sound', name: CHRISTMAS_BELL }, gap: ScriptStep = { do: 'wait', seconds: 2 };
  const expected: ScriptStep[] = [
    ...reset, { ...planted, test: '!=' }, { do: 'wait', seconds: 0.25 }, { do: 'endWhile' },
    toll, gap, toll, gap, toll, ...reset, { do: 'loop' },
  ];
  // Compare flat operations independent of JSON key order. No extra targets, commands or sound sources.
  const steps = o.script.steps;
  return steps.length === expected.length && expected.every((step, i) => {
    const actual = steps[i]!;
    return Object.keys(actual).length === Object.keys(step).length
      && Object.entries(step).every(([key, value]) => Object.hasOwn(actual, key) && Reflect.get(actual, key) === value);
  });
}

// A bundled layout may restore geometry, props and map data unavailable in uploaded Forge games. A room
// still owns the round settings, respawn switch and players. Reject unsupported gameplay rather than
// loading different objectives, interactions or kits on the page and host.
export function checkChristmasLayout(l: Layout): void {
  checkBundledRoster(l.settings?.characters);
  const issues: string[] = [];
  if ((l.objectives?.gameType !== undefined && l.objectives.gameType !== 2) || l.hostages?.length || l.extractionZones?.length
    || l.settings?.arsenal || l.zones?.length || l.markers?.length || l.spawners?.length) {
    issues.push('Frostroads requires the Crossroads game type and room loadout');
  }
  const scripted = l.objects?.filter((o) => o.script || o.name === '=script') ?? [];
  if (l.switches?.length || l.triggers?.length || l.mapScript || l.objects?.some((o) => o.kind !== 'ambient')
    || scripted.length > 1 || scripted.some((o) => !plantBell(o))) {
    issues.push('Frostroads supports ambient emitters and one plant bell (scripted ambients: ' + scripted.length + ')');
  }
  if (placedKindsPast(l).length) issues.push('Frostroads layout exceeds the placed object limit');
  if (issues.length) throw new Error(issues.join(' / '));
}

/** Keep Forge's sky selection and centring. Fail staging if the requested donor cannot supply its dome. */
export function christmasSky(donor: LoadedMap | null, into: string): ReturnType<typeof skyDomeFor> | null {
  if (!donor) return null;
  const dome = skyDomeFor(donor, into);
  if (!dome.world.length || dome.world.some(({ textureName: n }) => n && (!dome.textures[n] || !dome.textureFlags[n]))) {
    throw new Error('Missing Frostroads sky dome or texture for ' + donor.archive);
  }
  return dome;
}

/**
 * XMAS-FAST-ROOM (a server adaptation, no original): what `compose` reads of each donor archive, from the layout, so the
 * match server's room can load each one lean (`LoadMapOptions.lean`) -- its collision, clutter walks and templates as a
 * full load reads them, its drawing not decoded. A piece's archive: the props of the pieces' models only
 * (`composeMatchMap`'s prototype and `prototypePolygons` find a piece's prop by its model). A turret's, door's, gate's,
 * barrier's or flare's archive: every prop (a template takes the props under its node, any model). A roster stem: its
 * ARMORY bodies too (`withRoster` lends them; `bundledBodies` checks their meshes). The sky's archive: a full load, its
 * dome's textures checked (`christmasSky`). A stem the layout does not name is loaded full.
 */
export function christmasDonorLoads(layout: Layout): Map<string, LoadMapOptions> {
  const models = new Map<string, Set<string>>(), every = new Set<string>(), bodied = new Set<string>();
  for (const piece of layout.pieces) {
    const id = parseAssetId(piece.asset);
    if (!id) continue;
    if (!models.has(id.archive)) models.set(id.archive, new Set());
    models.get(id.archive)!.add(id.model);
  }
  for (const items of [layout.turrets, layout.doors, layout.gates, layout.barriers, layout.flares]) {
    for (const item of items ?? []) every.add(item.source);
  }
  const own = settingsOf(layout);
  for (const stem of rosterStems(own.characters)) bodied.add(stem);
  const sky = skyArchiveFor(layout.base, own.skyFrom);
  const out = new Map<string, LoadMapOptions>();
  for (const stem of new Set([...models.keys(), ...every, ...bodied])) {
    if (stem === sky) continue;
    const wanted = models.get(stem) ?? new Set<string>();
    out.set(stem, { clutterPrototypes: true, lean: {
      ...(every.has(stem) ? {} : { props: (model: string) => wanted.has(model) }), bodies: bodied.has(stem),
    } });
  }
  return out;
}

/**
 * How the borrowed maps are read: whole; for the match server's room (`christmasDonorLoads`: no drawing); or for the page
 * (FRAMES, a browser adaptation): what the room reads and the textures its pieces and bodies wear, each map let go as soon
 * as it has given them. Sixteen maps held whole at once are more than an Xbox's page has to spare.
 */
export type ChristmasDonors = 'whole' | 'room' | 'page';

/** What the composing still takes from a borrowed map once its pieces' hulls are cut: the pieces' and bodies' drawing, and the kits. */
function lentPart(lib: LoadedMap): LoadedMap {
  const { archive, path, name, props, textures, textureFlags, textureMips, types, arsenal } = lib;
  return { archive, path, name, props, textures, textureFlags, textureMips, types, arsenal } as unknown as LoadedMap;
}

/** Compose Play's layout on the restored world. The host uses this same result for its SimMap. */
async function compose(source: AssetSource, stock: LoadedMap, edited: LoadedMap, layout: Layout, donors: ChristmasDonors): Promise<LoadedMap> {
  const libs = new Map([[stock.archive, stock]]);
  const leanLoads = donors === 'whole' ? null : christmasDonorLoads(layout);
  // The maps a turret, door, gate, barrier or flare is copied from: their templates read the hull and the metadata later, and
  // a gate's or barrier's the world draw, so the page reads these whole and keeps them (this layout has none).
  const templated = new Set([layout.turrets, layout.doors, layout.gates, layout.barriers, layout.flares].flatMap((items) => (items ?? []).map((i) => i.source)));
  const polysOf = new Map<string, ReturnType<typeof prototypePolygons>>();
  const clutterOf = new Map<string, NonNullable<LoadedMap['clutterPrototypes']>[string] | null>();
  const read = async (stem: string): Promise<LoadedMap> => {
    const options = leanLoads?.get(stem);
    if (donors !== 'page' || !options?.lean || templated.has(stem)) {
      return loadMap(source, archivePath(stem), undefined, (donors === 'page' ? undefined : options) ?? { clutterPrototypes: true });
    }
    const lib = await loadMap(source, archivePath(stem), undefined, { ...options, lean: { ...options.lean, textures: true } });
    for (const piece of layout.pieces) {
      const id = parseAssetId(piece.asset)!;
      if (id.archive !== stem || piece.collision === false) continue;
      if (piece.clutter) clutterOf.set(piece.asset, lib.clutterPrototypes?.[id.model] ?? null);
      else if (!polysOf.has(piece.asset)) polysOf.set(piece.asset, prototypePolygons(lib, id.model));
    }
    return lentPart(lib);
  };
  const load = async (stem: string): Promise<LoadedMap> => {
    if (!libs.has(stem)) libs.set(stem, await read(stem));
    return libs.get(stem)!;
  };
  const hidden = placementsOf(edited, layout.hidden ?? []);
  const shown = withMovedData(withoutHiddenData({
    ...edited, props: propsWithout(edited, hidden), lines: linesWithout(edited, hidden),
  }, layout.hiddenData ?? []), layout.movedData ?? {});
  if (layout.aiSoil && shown.ai) shown.ai = withAiSoil(shown.ai, new Map(Object.entries(layout.aiSoil)));
  const entries: (PieceHull | ClutterPieceHull)[] = [], pieceOwners: string[] = [];
  let count = 0;
  for (const [index, piece] of layout.pieces.entries()) {
    const id = parseAssetId(piece.asset)!;
    const lib = await load(id.archive);
    const owner = piece.clutter ? clutterPieceOwner(id.model, index) : `forge/piece_${index}`;
    pieceOwners.push(owner);
    if (piece.collision === false) continue;
    if (piece.clutter) {
      const clutter = clutterOf.has(piece.asset) ? clutterOf.get(piece.asset)! : lib.clutterPrototypes?.[id.model] ?? null;
      count += clutter?.owners.reduce((n, o) => n + o.polys.length, 0) ?? 0;
      entries.push({ owner, clutter, modelName: id.model, m: piece.m });
    } else {
      if (!polysOf.has(piece.asset)) polysOf.set(piece.asset, prototypePolygons(lib, id.model));
      const polys = polysOf.get(piece.asset);
      if (polys) {
        count += polys.length;
        entries.push({ owner, polys, m: piece.m });
      }
    }
    if (count > PIECE_POLY_BUDGET) throw new Error('Frostroads exceeds the Forge collision budget');
  }
  const ground = layoutGround(groundWithout(edited, edited.ground!, hidden), entries);
  for (const items of [layout.turrets, layout.doors, layout.gates, layout.barriers, layout.flares]) {
    for (const item of items ?? []) await load(item.source);
  }
  // Validate the same programs effectsFromDisc can lend. An emitter alone needs no donor world or character meshes.
  const programs = new Map<string, Set<string>>();
  for (const { source: stem, name, script } of layout.objects ?? []) {
    if (script) continue; // The validated bell is a self-starting Forge program, not a disc emitter.
    if (!programs.has(stem)) {
      const { all } = await effectProgramsFromDisc(source, archivePath(stem));
      programs.set(stem, new Set(all.map((p) => p.name)));
    }
    if (!programs.get(stem)!.has(name)) throw new Error(`Missing Frostroads emitter ${stem}:${name}`);
  }
  const flares = (layout.flares ?? []).map(({ source: stem, name }) => {
    const template = flareTemplates(libs.get(stem)!, stem).find((f) => f.name === name);
    if (!template) throw new Error(`Missing Frostroads flare ${stem}:${name}`);
    return template;
  });
  const result = composeLayoutObjects({
    baseMap: shown, layout, libs, ground, playerSide: 'seal', resolveContent: null, npcs: [], lentLibs: new Map(),
    blank: false, libraryEscortee: undefined, blocked: null, pieceOwners,
    turretOf: (s, n) => turretTemplates(libs.get(s)!, s).find((t) => t.name === n) ?? null,
    doorOf: (s, n) => doorTemplates(libs.get(s)!, s).find((t) => t.name === n) ?? null,
    accessOf: (m) => accessTemplates(libs.get(m.source)!, m.source).find((t) => t.kind === m.kind && t.name === m.name) ?? null,
    switchLookOf: () => null, flareOf: (s, n) => flares.find((t) => t.source === s && t.name === n) ?? null,
  });
  if (result.why || result.composed.missing || result.turreted.unplaced || result.doored.unplaced || result.doored.pastBound
    || result.accessed.unplaced || result.accessed.pastBound || (result.flared.meta?.forgeAmbients?.length ?? 0) !== (layout.objects?.length ?? 0)) {
    throw new Error(result.why ?? 'Frostroads layout has unresolved placements');
  }
  const own = settingsOf(layout), skyStem = skyArchiveFor(layout.base, own.skyFrom);
  for (const stem of rosterStems(own.characters)) await load(stem);
  const sky = skyStem ? await load(skyStem) : null;
  const { map, refused } = composeLayoutFinish({
    flared: result.flared, ownSites: layoutOwnSites(layout, result.why), donor: stock,
    own, base: 'map', skyDome: (aimed) => christmasSky(sky, aimed.archive), rosterOf: (stem) => libs.get(stem) ?? null,
  });
  if (refused.length) throw new Error(refused.join(', '));
  if ((map.doors?.length ?? 0) + (map.gates?.length ?? 0) > DOOR_GATE_WIRE_SLOTS) throw new Error('Frostroads doors exceed room limits');
  // Forge normally uses the team slots where no respawns were placed. Preserve MP72's own records
  // if still present when no spawn or respawn markers were authored.
  if (!layout.spawns.length && !layout.respawns?.length && shown.respawns?.length) map.respawns = shown.respawns;
  for (const side of [0, 1]) {
    if (!map.slots.some((s) => s.side === side) || !map.respawns?.some((s) => s.side === side)) {
      throw new Error('Frostroads requires spawn and respawn positions for both teams');
    }
  }
  return { ...bundledBodies(map, stock, own.characters), name: CROSSROADS_XMAS.title };
}

/**
 * Browser adaptation (OT.R251). The caller supplies an agreed revision, never a player-supplied URL. `lean` (XMAS-FAST-ROOM,
 * the match server's room only): the donors loaded for the room's simulation alone (`christmasDonorLoads`); 'page', the
 * page's own (`ChristmasDonors`). The base is loaded whole either way (the saved geometry is restored over its world draw).
 */
export async function loadCrossroadsXmasWorld(source: AssetSource, path: string, revision: string, read?: ChristmasReader, lean: boolean | 'page' = false) {
  if (path.toUpperCase() !== archivePath(CROSSROADS_XMAS.stem)) throw new Error('Frostroads requires RUN/MP72.ZDB');
  const data = read ? await readCrossroadsXmasPair(revision, read) : await (await import('./profiles')).loadCrossroadsXmas(revision);
  checkChristmasLayout(data.layout);
  const base = await loadMap(source, path, undefined, { worldNodes: true, clutterPrototypes: true });
  requireChristmasHull(base, data.geometry);
  let edited: LoadedMap;
  if (lean === true) {
    await requireCrossroadsXmasTextures(base, data, texturesFoundIn(source));
    edited = compileCrossroadsXmasWorld(base, data, 'checked');
  } else edited = compileCrossroadsXmasWorld(await withCrossroadsXmasTextures(base, data, texturesFrom(source)), data);
  return { map: await compose(source, base, edited, data.layout, lean === 'page' ? 'page' : lean ? 'room' : 'whole'), layout: data.layout };
}

/** Live and replay workers consume the same revision. Only the host needs the layout for hit bodies. */
export async function loadCrossroadsXmasMap(source: AssetSource, path: string, revision: string, read?: ChristmasReader): Promise<LoadedMap> {
  const { map } = await loadCrossroadsXmasWorld(source, path, revision, read, 'page');
  const client = { ...map, snowFootsteps: snowStepTriangles(map.world) };
  if (revision !== CROSSROADS_XMAS_REVISION) return client;
  return withFrostroadsPosters(client, read
    ? () => read(FROSTROADS_POSTER)
    : async () => (await import('./profiles')).readFrostroadsPoster());
}
