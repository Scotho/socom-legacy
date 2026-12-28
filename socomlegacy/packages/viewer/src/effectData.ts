import { parseRdr, rdrGet, readZarMembers, readZdbMember, Zar, type AssetSource } from '@s2u/archive';
import { decodeTexture, PaletteTable, parseTextureRecord, type GsState, type Rgba } from '@s2u/gs';
import {
  applyR0004MapPatch, decalSetRows, decodeEffectProgram, EFFECT_MEMBERS, effectLibrary, flattenScene, parseAnimSets, parseSceneGraph,
  throwableRecord, type ThrowableRecord, type DecalEntry, type EffectLine, type EffectMesh, type EffectOp, type EffectProgram,
} from '@s2u/scene';
import { parseSoils, ZANIM_CAMERA_INDOORS } from '@s2u/sound';
import { LENS_ANIMS, scaleColorRows, type LensRows } from './lensFx';

/**
 * The gunplay's effects, read off the disc in the worker for one map (socomlegacy/docs/research/89), as the sound is
 * (`./soundData`): at run time, never written into the source.
 *
 * - **the programs**: every animation of the map's `CZANIM.ZAR` (the `common` set: the muzzle effects, the casings,
 *   the grenades') and its `MZANIM.ZAR` (the `mission` set: the bullet impacts `bullet_hit_<material>`, research 89 §5),
 *   decoded (`@s2u/scene`'s `decodeEffectProgram`); the engine looks a name up in every set (`FUN_0026a250`), the
 *   common set first;
 * - **the models**: `COMMON/EFFE_GEO.ZED` + `EFFE_MDL.ZED`'s (`effectLibrary`: the casings, the flashes, the chunks);
 * - **the weapons**: `ZWEAPON.ZAR/zweapon.rdr`'s `HitAnimName` of every record (`bullet_hit` for every gun; the kit may
 *   hold any since web sprint 4, and a remote player's round plays its own weapon's);
 * - **the lenses**: the scope's lens zAnims' `SCALE_COLOR` rows (`./lensFx`: `to_thermal_lens_fx` and the other two);
 * - **the textures**: the models', the particle sources', and the marks', out of `COMMON/EFFE_TXR.ZED` and
 *   `COMMON/ALPH_TXR.ZED`, each against its own `_PAL` (a library cites its own palette ids, `./hudBitmaps`), with the
 *   GS state its bind packet sets (the blend: `cloudpuff01.tif` source alpha, `effect_muzzle01.tif` additive);
 * - **the materials**: `READERC.ZAR/materials.rdr`'s SOILS names by index -- the collision polygon's `material` byte
 *   (research 81 §4) -- and `decals.rdr`'s rows of the rifle's `DecalSet` per material name.
 *
 * Each part is optional: what will not read is left out and said in `missing`.
 */

/** The zAnim archives of a map, in the order a name is looked up. */
export const EFFECT_ARCHIVES: readonly string[] = ['CZANIM.ZAR', 'MZANIM.ZAR'];
/** The two texture libraries the effects draw from (a map archive's `RUN\COMMON\*`). */
export const EFFECT_TEXTURE_LIBS: readonly string[] = ['EFFE', 'ALPH'];
/** The rifle's `DecalSet` (`zweapon.rdr`: the M4A1 and the M4A1 SD both mark with it). */
export const MARK_SET = 'BULLET_MARK_SMALL';

export interface EffectTexture { rgba: Rgba; gs: GsState | null }
export interface EffectModelData {
  name: string;
  parts: { node: string; path: string; world: Float32Array; meshes: EffectMesh[]; lines?: EffectLine[] }[];
}

export interface EffectData {
  archive: string;
  programs: EffectProgram[];
  models: EffectModelData[];
  textures: [string, EffectTexture][];
  /** Textures the programs name that no library holds (the common ones, the map's own, a donor's own). */
  absent: string[];
  /** SOILS names by the polygon's material byte (the engine's `UNKNOWN` 0 and `PARTICLE_SYSTEM` 1 first). */
  materials: string[];
  /**
   * The map's `DefaultMaterial` (`READERM.ZAR/<map>.rdr`: Frostfire `METAL_THICK`, Desert Glory `SAND`) as a SOILS
   * index, or 0: a polygon whose byte is 0 takes it (`FUN_002dc1d0` reads `DAT_0044f310`, which `FUN_002ddc30` sets
   * at the map's load, decomp 152110).
   */
  defaultMaterial: number;
  /** `decals.rdr`'s `MARK_SET` rows. */
  marks: DecalEntry[];
  /** `decals.rdr`'s `FOOTSTEP_DECALS`: the footprint's bitmap by material name (SAND, SNOW). */
  footprints: [string, string][];
  /**
   * The mission's ambient effects (research 89 §12): its `MZANIM`'s self-starting animations (activation 1) that
   * draw -- a particle source or a light, directly or through a call -- Frostfire's tower flames, the torches, the
   * waterfalls' spray, the snow and rain about the camera, the bugs.
   */
  ambient: string[];
  /**
   * The scene nodes those name, by name: their world matrices (16 floats, three's element order), each its own
   * sixteen-float buffer: posted as a typed array, never a plain one (XBOX-PERF piece 3, ./postedKinds).
   */
  sceneNodes: [string, Float32Array][];
  /** `zweapon.rdr`'s `HitAnimName` by weapon (`InternalName`). */
  hitAnims: [string, string][];
  /** Zero-muzzle, model-less scripted rounds, read from ZWEAPON; research 332 section 7. No gameplay authority here. */
  scriptWeapons?: ThrowableRecord[];
  /** The lens zAnims' `SCALE_COLOR` rows by name (`./lensFx` `LENS_ANIMS`; research 94 §C7). */
  lenses?: [string, LensRows][];
  missing: string[];
}

const why = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * An animation's effect program with each node reference's search mode by index (`./effects` `SearchedProgram`; research
 * 91 section 23.2, PR 1103's review): `ZAnimNodeRef.search`, the record's bits 19-21 (`FUN_0026f4e0` D:L118201,
 * D:L118216) -- whether a run rooted on a body may look for a reference the body does not hold in the world.
 */
const searchedProgram = (a: Parameters<typeof decodeEffectProgram>[0]): EffectProgram =>
  Object.assign(decodeEffectProgram(a), { nodeSearch: a.nodeRefs.map((r) => r.search) });

/** The texture names a program draws (its particle sources'). */
function programTextures(p: EffectProgram): string[] {
  const out: string[] = [];
  for (const s of p.sequences) for (const o of s.ops) if (o.op === 'particles') for (const t of o.source.textures) out.push(t.name.toLowerCase());
  return out;
}

/**
 * A map's effect programs, decoded off its two sets (`EFFECT_ARCHIVES`: the common `CZANIM.ZAR`, the mission's
 * `MZANIM.ZAR`), each name once, the common set's first as the map's own read takes them. A set that will not read is
 * named in `missing` and left out.
 */
export async function effectProgramsFromDisc(source: AssetSource, mapPath: string, missing: string[] = []): Promise<{ all: EffectProgram[]; mission: EffectProgram[] }> {
  const all: EffectProgram[] = [], mission: EffectProgram[] = [];
  const seen = new Set<string>();
  for (const archiveName of EFFECT_ARCHIVES) {
    try {
      const zar = Zar.parse(await readZdbMember(source, mapPath, archiveName));
      for (const set of parseAnimSets(zar).sets) for (const a of set.anims) {
        const p = searchedProgram(a);
        if (archiveName === 'MZANIM.ZAR') mission.push(p);
        if (seen.has(a.name.toLowerCase())) continue;
        seen.add(a.name.toLowerCase());
        all.push(p);
      }
    } catch (e) { missing.push(`${mapPath} ${archiveName}: ${why(e)}`); }
  }
  return { all, mission };
}

/** Effect programs a donor map lends (`effectsFromDisc` `borrow`): its archive's path and the names wanted from it. */
export interface EffectBorrow { path: string; names: readonly string[] }

/**
 * Reads a map's effect data off `source`. `borrow` (the owner, 2026-11-06; a browser adaptation, FG.R2 -- the forge's
 * game type over a map of another, as `./soundData` `cuesFrom`): effect programs the map's own sets lack, by name, read
 * off another map's mission set -- the detonation's `base_explosion1` (`FUN_002c1c30` D:L163920) lives in a Demolition
 * or Breach map's own `MZANIM.ZAR`, not the common set; its bitmaps are the common libraries' (EFFE, ALPH), the map's
 * own, or -- one held only by the donor (MP82's `snow_falling`'s `effect_snow*.tif`) -- the donor map's own library.
 * Several donors may lend (the owner, 2026-11-10: a switch's effect from any map, `./forge/scriptAssets`), each in turn.
 */
export async function effectsFromDisc(source: AssetSource, mapPath: string, archive: string, borrow?: EffectBorrow | readonly EffectBorrow[]): Promise<EffectData> {
  const missing: string[] = [];
  const member = async (suffix: string): Promise<Uint8Array | null> => {
    try { return await readZdbMember(source, mapPath, suffix); } catch (e) { missing.push(`${mapPath} ${suffix}: ${why(e)}`); return null; }
  };

  const programs: EffectProgram[] = [];
  const lenses: [string, LensRows][] = [];
  const seen = new Set<string>();
  const autoStart: string[] = [];
  for (const archiveName of EFFECT_ARCHIVES) {
    const bytes = await member(archiveName);
    if (!bytes) continue;
    try {
      const zar = Zar.parse(bytes);
      for (const set of parseAnimSets(zar).sets) {
        for (const a of set.anims) {
          const key = a.name.toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);
          programs.push(searchedProgram(a));
          if (archiveName === 'MZANIM.ZAR' && (a.params.flags & 3) === 1) autoStart.push(a.name);
          if (LENS_ANIMS.includes(a.name)) {
            // The command's bytes out of the animation's `Seq_Data` (the ambience's walk reads its commands the same way).
            const seq = zar.find(`Anim_Sets/${set.name}/Animation_List/${a.name}/Seq_Data`);
            const data = seq ? zar.data(seq) : null;
            lenses.push([a.name, scaleColorRows(a.sequences, (at, n) => (data && at + n <= data.length ? data.subarray(at, at + n) : null))]);
          }
        }
      }
    } catch (e) { missing.push(`${archiveName}: ${why(e)}`); }
  }
  // The programs each donor lends: only the names asked for that this map's own sets (and an earlier donor) lack, with
  // the donor's programs they call (a switch's lent effect, `./forge/scriptAssets`: its calls are its own map's too).
  const lends: readonly EffectBorrow[] = borrow === undefined ? [] : 'path' in borrow ? [borrow as EffectBorrow] : (borrow as readonly EffectBorrow[]);
  for (const lend of lends) {
    const wanted = lend.names.filter((n) => !seen.has(n.toLowerCase()));
    if (!wanted.length) continue;
    try {
      // Its common set and its mission set, as the map's own are read (`EFFECT_ARCHIVES`): a common effect another map's
      // set holds and this one's lacks is lent too.
      const donor = new Map<string, EffectProgram>();
      for (const p of (await effectProgramsFromDisc(source, lend.path, missing)).all) if (!donor.has(p.name.toLowerCase())) donor.set(p.name.toLowerCase(), p);
      const queue = wanted.map((n) => n.toLowerCase());
      while (queue.length) {
        const key = queue.shift()!;
        const p = donor.get(key);
        if (seen.has(key) || !p) continue;
        seen.add(key);
        programs.push(p);
        for (const sq of p.sequences) for (const o of sq.ops) if (o.op === 'call') queue.push(o.anim.toLowerCase());
      }
      for (const n of wanted) if (!seen.has(n.toLowerCase())) missing.push(`${lend.path}: no effect ${n} to borrow`);
    } catch (e) { missing.push(`${lend.path} (borrowed effects): ${why(e)}`); }
  }

  const models: EffectModelData[] = [];
  const textureNames = new Set<string>(programs.flatMap(programTextures));
  const geo = await member(EFFECT_MEMBERS.geo), mdl = await member(EFFECT_MEMBERS.mdl);
  if (geo && mdl) {
    try {
      const lib = effectLibrary(Zar.parse(geo), Zar.parse(mdl));
      for (const name of lib.names()) {
        const m = lib.decode(name);
        for (const d of m.diagnostics) if (!/line strip/.test(d)) missing.push(`effect ${name}: ${d}`);
        if (m.parts.length === 0) continue;
        models.push({ name, parts: m.parts });
        for (const t of m.textures) textureNames.add(t.toLowerCase());
      }
    } catch (e) { missing.push(`EFFE_GEO/EFFE_MDL: ${why(e)}`); }
  }

  const materials: string[] = [];
  const marks: DecalEntry[] = [];
  const footprints: [string, string][] = [];
  try {
    const got = await readZarMembers(source, 'RUN/READERC.ZAR', ['materials.rdr', 'decals.rdr']);
    const mats = got.get('materials.rdr'), decals = got.get('decals.rdr');
    if (mats) materials.push(...parseSoils(parseRdr(mats)).map((m) => m.name)); else missing.push('READERC.ZAR: no materials.rdr');
    if (decals) {
      const root = parseRdr(decals);
      marks.push(...decalSetRows(root, MARK_SET));
      const list = rdrGet(root, 'FOOTSTEP_DECALS');
      for (const row of Array.isArray(list) ? list : []) {
        const m = rdrGet(row, 'MATERIALNAME'), t = rdrGet(row, 'TEXTURENAME');
        if (typeof m === 'string' && typeof t === 'string') footprints.push([m, t.toLowerCase()]);
      }
    } else missing.push('READERC.ZAR: no decals.rdr');
  } catch (e) { missing.push(`READERC.ZAR: ${why(e)}`); }
  for (const m of marks) textureNames.add(m.texture.toLowerCase());
  for (const [, t] of footprints) textureNames.add(t);
  textureNames.add('light_map.tif');                  // the `LIGHT` pass's spot (`FUN_00315110`'s default)

  let defaultMaterial = 0;
  const readerm = await member('READERM.ZAR');
  if (readerm) {
    try {
      const zar = Zar.parse(readerm);
      const key = zar.root.children.find((k) => k.name.toLowerCase() === `${archive.toLowerCase()}.rdr`);
      // `<map>.rdr` is `(fileinfo (...) world_params (name (mp2) ... DefaultMaterial (METAL_THICK) ...))`.
      const root = key ? parseRdr(zar.data(key)) : undefined;
      const top = Array.isArray(root) && Array.isArray(root[0]) ? root[0] : root;
      const params = top === undefined ? undefined : rdrGet(top, 'world_params');
      const name = params === undefined ? undefined : rdrGet(params, 'DefaultMaterial');
      if (typeof name === 'string') defaultMaterial = Math.max(0, materials.indexOf(name));
      else missing.push(`READERM.ZAR: no DefaultMaterial in ${archive.toLowerCase()}.rdr`);
    } catch (e) { missing.push(`READERM.ZAR: ${why(e)}`); }
  }

  const hitAnims: [string, string][] = [];
  const scriptWeapons: ThrowableRecord[] = [];
  try {
    const got = (await readZarMembers(source, 'RUN/ZWEAPON.ZAR', ['zweapon.rdr'])).get('zweapon.rdr');
    if (got) {
      const script = parseRdr(got);
      const list = rdrGet(script, 'ZWEAPON');
      const fired = new Set(programs.flatMap(p => p.sequences.flatMap(s => s.ops.flatMap(o => o.op === 'fireWeapon' ? [o.weapon] : []))));
      for (const r of Array.isArray(list) ? list : []) {
        if (!Array.isArray(r)) continue;
        const name = rdrGet(r, 'InternalName'), hit = rdrGet(r, 'HitAnimName');
        if (typeof name === 'string' && typeof hit === 'string') hitAnims.push([name, hit]);
        // Only the zero-muzzle, model-less round path is implemented here. Nonzero-muzzle scripted projectiles and
        // scene-controller FIRE_WEAPON remain separate; never substitute a grenade for an unread record.
        if (typeof name === 'string' && fired.has(name) && Number(rdrGet(r, 'Muzzle_Velocity')) === 0 && rdrGet(r, 'ModelName') === 'NONE') {
          try { scriptWeapons.push(throwableRecord(script, name)); }
          catch (e) { missing.push(`FIRE_WEAPON ${name}: ${why(e)}`); }
        }
      }
    } else missing.push('ZWEAPON.ZAR: no zweapon.rdr');
  } catch (e) { missing.push(`ZWEAPON.ZAR: ${why(e)}`); }

  const textures: [string, EffectTexture][] = [];
  const left = new Set([...textureNames].map((t) => t.toLowerCase()));
  const quiet = async (suffix: string): Promise<Uint8Array | null> => {
    try { return await readZdbMember(source, mapPath, suffix); } catch { return null; }
  };
  // Decodes the textures still `left` out of one library (`<lib>_TXR.ZED`), against its own palettes (`<lib>_PAL.ZED`).
  const decodeLibrary = (lib: string, txr: Uint8Array, pal: Uint8Array): void => {
    try {
      const zar = Zar.parse(txr);
      const palettes = PaletteTable.fromZars([Zar.parse(pal)]);
      for (const key of zar.find('textures')?.children ?? []) {
        const name = key.name.toLowerCase();
        if (!left.has(name)) continue;
        const texdat = zar.child(key, 'texdat');
        if (!texdat) continue;
        try {
          const record = parseTextureRecord(key.name, zar.data(texdat));
          const decoded = decodeTexture(record, palettes);
          for (const d of decoded.diagnostics) missing.push(`${name}: ${d}`);
          textures.push([name, { rgba: decoded.rgba, gs: record.gs }]);
          left.delete(name);
        } catch (e) { missing.push(`${name}: ${why(e)}`); }
      }
    } catch (e) { missing.push(`${lib}_TXR.ZED: ${why(e)}`); }
  };
  // The effect libraries first, then the map's own (a mission's ambient effects draw its own bitmaps: Blizzard's
  // `effect_snow*.tif`, Shadow Falls' butterflies), each against its own palettes.
  for (const lib of [...EFFECT_TEXTURE_LIBS, archive, 'CLIB', 'FLIB']) {
    if (left.size === 0) break;
    const own = EFFECT_TEXTURE_LIBS.includes(lib);
    const txr = own ? await member(`${lib}_TXR.ZED`) : await quiet(`${lib}_TXR.ZED`);
    const pal = own ? await member(`${lib}_PAL.ZED`) : await quiet(`${lib}_PAL.ZED`);
    if (txr && pal) decodeLibrary(lib, txr, pal);
  }
  // A browser adaptation (FG.R2; the owner, 2026-12-19, of the snow placed on a fan map drawing as grey squares: "oh
  // yeah do the snowflake too"): a lent program's bitmaps held only in its donor map's own library (MP82's
  // `snow_falling` draws `effect_snow*.tif` out of `MP82_TXR.ZED`) are read there, each donor in turn, against the
  // donor's own palettes. Searched after this map's own and the common libraries, which keep precedence; with no
  // borrow (every retail map, the test room) nothing more is read.
  for (const lend of lends) {
    if (left.size === 0) break;
    const donor = (lend.path.split(/[\\/]/).pop() ?? '').replace(/\.ZDB$/i, '');
    if (!donor || donor.toLowerCase() === archive.toLowerCase()) continue;
    const read = async (suffix: string): Promise<Uint8Array | null> => {
      try { return await readZdbMember(source, lend.path, suffix); } catch { return null; }
    };
    const txr = await read(`${donor}_TXR.ZED`), pal = await read(`${donor}_PAL.ZED`);
    if (txr && pal) decodeLibrary(`${lend.path} ${donor}`, txr, pal);
  }
  // A texture no library holds -- the effect libraries, the map's own, CLIB, FLIB, a donor's own (`fire_very_large`'s
  // `fire101.tif`, a mission's): its particles draw untextured.
  const absent = [...left];

  // The ambient effects and the scene nodes they sit at (the map's graph: the emitters' way, `./soundData`).
  const byName = new Map(programs.map((p) => [p.name.toLowerCase(), p]));
  const ambient = ambientOf(programs, autoStart);
  let sceneNodes: [string, Float32Array][] = [];
  const wantedNodes = new Set<string>();
  for (const n of ambient) for (const node of byName.get(n.toLowerCase())?.nodes ?? []) if (node !== 'NA' && node !== 'camera') wantedNodes.add(node);
  if (wantedNodes.size > 0) {
    const geo = await member(`${archive}_GEO.ZED`);
    if (geo) {
      try {
        const graph = parseSceneGraph(Zar.parse(geo));
        applyR0004MapPatch(graph, archive);   // LATER 707 (research 383): a node r0004 moves, its effect with it
        sceneNodes = sceneNodesOf(flattenScene(graph), wantedNodes);
      } catch (e) { missing.push(`${archive}_GEO.ZED: ${why(e)}`); }
    }
  }
  return { archive, programs, models, textures, absent, materials, defaultMaterial, marks, footprints, ambient, sceneNodes, hitAnims, scriptWeapons, lenses, missing };
}

/**
 * The scene nodes the ambient effects sit at (`EffectData.sceneNodes`): the first instance of each wanted node, in the
 * scene walk's order, with its world matrix. Split out of `effectsFromDisc` (XBOX-PERF piece 3) so the posted shape is
 * tested without the disc (test/postedKinds.test.ts). Each matrix is `world.slice()`, a fresh sixteen-float buffer: a
 * structured clone of a view would clone its whole underlying buffer (flattenScene's `world` is its own sixteen floats
 * today, `multiply`'s new Float32Array(16); the slice keeps the posted node apart from the instance whatever it is a
 * view of). The page's `Matrix4.fromArray` reads the same float32 values `Array.from` had widened to doubles before:
 * the same doubles reach the matrix.
 */
export function sceneNodesOf(instances: Iterable<{ node: { name: string }; world: Float32Array }>, wanted: ReadonlySet<string>): [string, Float32Array][] {
  const out: [string, Float32Array][] = [];
  for (const inst of instances) {
    if (wanted.has(inst.node.name) && !out.some(([n]) => n === inst.node.name)) out.push([inst.node.name, inst.world.slice()]);
  }
  return out;
}

/** The control-flow ops a camera-state program may hold besides its camera commands (`ambientOf`). */
const CAMERA_STATE_FLOW: ReadonlySet<EffectOp['op']> = new Set(['while', 'endWhile', 'wait', 'loop', 'if', 'elseif', 'else', 'endif']);

/**
 * The mission's ambient effects (`EffectData.ambient`, research 89 §12) out of its self-starting animations (`autoStart`,
 * activation 1: `params.flags & 3` == 1). The original starts every one of them with the set at the load, whatever it
 * holds (`FUN_0026c600` D:L116351-116371; research 209 `AUTOSTART_INITIAL_READING`); the port runs two kinds here:
 * - one that draws -- a particle source or a light, directly or through a call (four calls deep) -- as before;
 * - LATER 1669 (the Fable delta's F2; research 456 s4; reading, pending review): a camera-state program, which asks set 0's
 *   `CAMERA_INDOORS` (66, `ZANIM_CAMERA_INDOORS`) in a condition and holds nothing but control flow and commands the port
 *   does not run (`other`) -- mp62's `fog_color_indoors_mp62` (a forever WHILE, a 0.03 s WAIT, `IF set 0 cmd 66` with
 *   set 0's 69 in both branches), whose 66 tick makes r0004's colour write (0x00294b10, D4:L146415-146430) at the
 *   script's own cadence. On the dev disc it is the only one (`mp62FogScriptDisc.devdisc.test.ts`). A self-starting
 *   program with sounds or calls that asks 66 (MP1's and Frostfire's `check_camera_inside_state`) stays the ambience's
 *   (`@s2u/sound` `ambienceLayers`), and one that only carries 69 (every map's `init_lens_fx`) is not run: 69's tick is
 *   unread (`MP62_INDOORS_ELSE_COLOUR_READING`).
 */
export function ambientOf(programs: readonly EffectProgram[], autoStart: readonly string[]): string[] {
  const byName = new Map(programs.map((p) => [p.name.toLowerCase(), p]));
  const draws = (name: string, depth = 0): boolean => {
    const p = byName.get(name.toLowerCase());
    if (!p || depth > 4) return false;
    return p.sequences.some((s) => s.ops.some((o) => o.op === 'particles' || o.op === 'light' || (o.op === 'call' && draws(o.anim, depth + 1))));
  };
  const cameraState = (name: string): boolean => {
    const ops = byName.get(name.toLowerCase())?.sequences.flatMap((s) => s.ops) ?? [];
    const asks = ops.some((o) => (o.op === 'if' || o.op === 'elseif' || o.op === 'while') && (o.conditions ?? []).some((c) => c.kind === 'other' && c.set === 0 && c.cmd === ZANIM_CAMERA_INDOORS));
    return asks && ops.every((o) => o.op === 'other' || CAMERA_STATE_FLOW.has(o.op));
  };
  return autoStart.filter((n) => draws(n) || cameraState(n));
}

/** The buffers the data can hand over rather than copy. */
export function effectTransferables(data: EffectData): Transferable[] {
  const out = new Set<ArrayBufferLike>();
  for (const [, t] of data.textures) out.add(t.rgba.data.buffer);
  return [...out].filter((b): b is ArrayBuffer => b instanceof ArrayBuffer);
}
