import { isRanged, looseMemberOverride, parseRdr, rdrGet, readZarMembers, readZdbMember, Zar, ZAR_HEAD, zarIndexLength, type AssetSource, type RdrNode } from '@s2u/archive';
import {
  applyR0004MapPatch, decodeEffectProgram, flattenScene, mapLocArchive, parseAnimSets, parseCharacterTable, parseSceneGraph, parseWorldRoot, readLocArchive, spawnsFor, teamCharacter, UNITS_PER_METRE, worldCollision,
  type CharacterTable, type SceneNode, type ZAnimArchive,
} from '@s2u/scene';
import {
  ambienceLayers, callbackPlays, findReverbPresets, fixSoundName, globalRegister2, parseBankFile, parseSoils, parseSoundScript,
  renderLoopAtLeastOneVoice, renderLoopCycle, reverbImpulse, SampleCache, SOUND_FALLBACKS, type AmbienceLayers, type ReverbImpulse, type SoundBank,
  SOCOM_REVERB_MODE, soundHash, soundParams, weaponGlobals, weaponSounds, zanimEmitters, zanimSounds, type Material, type RenderedSound,
  type SoundParams, type SoundSet, type WeaponSounds, type ZAnimPayload,
  decodeVagStreamPcm16, decodeVpkPcm16, floatStream, missionSoundBlocks, parseStreamEntries, streamFile, streamFor, vagStreamGroup, type StreamEntry, type StoredStream, type Pcm16Stream,
} from '@s2u/sound';
import { heldSlotLoops } from './heldSlots';
import { cueNames, needsTexts, roundCuesFromArchive, withObjectiveTexts, type RoundCues } from './roundCues';
import { perimeterCuesFromArchive } from './perimeterCues';
import { readTauntData, type TauntData } from './tauntData';
import {readTacticalSoundGroups,type TacticalGroupDefinition} from './tacticalSounds';

/**
 * The walk's sound, read off the disc in the worker (socomlegacy/docs/research/81; ruling W2.R6: at run time, never written
 * into the source) for one map:
 *
 * - **the banks**: the map's `<map>_am.bnk` (the steps, the landings, the jump, the world's impacts), `_fx.bnk` (the
 *   weapons) and `_vc.bnk` (the voices), and `HUDUI.bnk` (the interface's, the night vision's goggles among them), which
 *   the game loads with every map (`SOUND_GLOBAL_BANKS`), out of `RUN/SOUNDS/BNKSTORE.ZAR` by range -- about 1.9 MB of
 *   its 67 for Frostfire (research 81 s1: 986,408 + 687,344 + 176,088 B and HUDUI's), plus the one or two banks lent
 *   for names the map's lack (`borrowMissing`) -- sent as their bytes; the page parses and decodes them (`./audio`);
 * - **the script**: `RUN/SOUNDRDR.ZAR/sounds.rdr`, each of those banks' sounds' `RANGE` and flags, by name;
 * - **the materials**: `READERC.ZAR/materials.rdr`, the step, stealth, crawl and landing sound of every surface;
 * - **the weapons**: `ZWEAPON.ZAR/zweapon.rdr`'s fire and reload sounds of every record (`weaponNames`: the loadout may
 *   hold any, web sprint 4), and its `WEAPON_GLOBAL`
 *   distances that pick a remote round's close, medium or far sound (`fireDistances`);
 * - **the callbacks**: the map's own `CZANIM.ZAR` and `MZANIM.ZAR`, which zAnim a `zanim_callback` name plays which
 *   sounds, through the animations it starts;
 * - **the ambience** (research 81 §10): the layers the mission's camera-state scripts start on each side
 *   (`ambienceLayers`: the beds `~OUTDOOR_AMB` / `~INDOOR_AMB` of `outside_noise` / `inside_noise`, Frostfire's wind
 *   gusts), each at its command's volume, and its emitters -- the self-starting zAnims that loop a `~` sound at a scene
 *   node, placed at the node's world position out of the map's `_GEO.ZED`;
 * - **the reverb** (§9): libsd's preset for the game's mode out of `RUN/IRX/LIBSD.IRX`, and the mission's
 *   `IndoorReverb`/`OutdoorReverb` depths (`READERM.ZAR/mission.rdr`);
 * - **the map's `DefaultMaterial`** (its world root, `<map>.ZED`), what a polygon's material byte 0 is
 *   (`FUN_002dc1d0`);
 * - **the character voices** (PF-10): each team character's `CHRSND_DAMAGE`, `CHRSND_DEATH` and `CHRSND_DEATH_QUIET`
 *   -- the map's `READERM.ZAR/chartype.rdr` four a side, the ARMORY's columns, through `character.rdr`'s bases
 *   (`characterSlot`).
 *
 * - **the round's streams** (research 124, an interim slice of PLAT-22): the cues the map's `objectives` script plays
 *   at the round's start and end (`./roundCues`), each name resolved through `sounds.rdr` to its member of
 *   `RUN/SOUNDS/VAGSTORE.ZAR` (`streamFor`), read by range in one batch and decoded whole (`decodeVpk`,
 *   `decodeVagStream`); only from a source that reads by range, and only where VAGSTORE is served (`--with-streams`).
 *
 * Each part is optional: a source without `BNKSTORE.ZAR` (an index extracted before socomlegacy/docs/research/81) answers
 * null and the walk is silent; a missing script, table or archive leaves that part empty and says so in `missing`.
 */

export const SOUND_BANKS_PATH = 'RUN/SOUNDS/BNKSTORE.ZAR';
export const SOUND_SCRIPT_PATH = 'RUN/SOUNDRDR.ZAR';
export const SOUND_MATERIALS_PATH = 'RUN/READERC.ZAR';
export const SOUND_WEAPONS_PATH = 'RUN/ZWEAPON.ZAR';
/** The 989snd streams, 577 MB: the music (VPK) and the voice (VAGp) of research 124, read by range only. */
export const SOUND_STREAMS_PATH = 'RUN/SOUNDS/VAGSTORE.ZAR';
/**
 * LATER 1229 (`STREAM_PCM16_MAX_SECONDS_ADAPTATION`; the controller's split C of PR #790's PCM16 storage; product track, a
 * browser storage adaptation -- no sample, gain or timing changed): Web Audio plays floats, so a PCM16 stream is expanded
 * into its buffer at its start (`./audio` `WebAudioOut.stream`): ~0.7-1.35 ms per million samples on the hub, so the round
 * music (up to 38 s at 32 kHz on MP2/MP51/MP72) cost ~1.7-3.3 ms at a start there and several times that on an Xbox (a
 * reading), over the controller's 2 ms bar -- the bomb's sting starts mid-round. A stream under 10 s AT 22,050 HZ (the
 * voices' rate) -- a cap in samples a channel, so the bound holds at any rate (its review's F2): two channels of it are
 * ~0.3-0.6 ms here -- is kept as the decoder's Int16 (half a float's bytes); a longer one is expanded once, here at load,
 * and kept as floats as before #790. The samples are the same either way (x / 32768).
 */
export const STREAM_PCM16_MAX_SECONDS_ADAPTATION = 10;
/** LATER 1229: the cap in samples a channel: 10 s at the voices' 22,050 Hz. */
export const STREAM_PCM16_MAX_SAMPLES = STREAM_PCM16_MAX_SECONDS_ADAPTATION * 22050;

/** The array alone, its buffer exactly its length: `decodeVag` hands a view of a block-sized buffer (its review's F1). */
const tight = (a: Int16Array): Int16Array => (a.byteOffset === 0 && a.byteLength === a.buffer.byteLength ? a : a.slice());

/**
 * LATER 1229: a decoded stream as stored -- PCM16 under the cap (each channel its own tight buffer, mono's one shared), else
 * expanded to floats now (`floatStream`).
 *
 * LW-MUSIC-PCM16 (the Xbox lightweight fork; a browser memory adaptation, product track -- no sample, gain or timing
 * rule changed): `compact` keeps a stream over the cap as PCM16 too. The lightweight match asks for it
 * (`./matchMount` `askSound`): its page lives under the console's 1,024 MiB app limit, and a map's round music held as
 * floats is 27.6-43.9 MiB (MP2, MP8, MP6, MP72), half that as PCM16. Series X, a 38 s 32 kHz pair into a new
 * AudioBuffer: 9-12 ms expanded from PCM16 at its start against 6.5-8 ms copied from floats (the buffer's own
 * allocation is most of either).
 */
export function storedStreamOf(s: Pcm16Stream, compact = false): StoredStream {
  if (!compact && s.left.length >= STREAM_PCM16_MAX_SAMPLES) return floatStream(s);
  const left = tight(s.left), right = s.right === s.left ? left : tight(s.right);
  return left === s.left && right === s.right ? s : { ...s, left, right };
}
/** libsd, whose data holds the SPU2 reverb presets (socomlegacy/docs/research/81 §9). */
export const SOUND_LIBSD_PATH = 'RUN/IRX/LIBSD.IRX';
/** A map's three banks, in the order a name is looked up in them. */
export const SOUND_BANK_KINDS = ['am', 'fx', 'vc'] as const;
/**
 * The banks the game loads with every map, before the map's own: `FUN_00344450` (decomp 242785, called from the map's
 * load at 152105) loads `HUDUI`, `SMUS` and `TCM_ECHO`, then `<map>_vc`, `_fx`, `_am`, `_svo`, `_smu` (and `MULTI`,
 * `HOSTAGE` or a mission's cast). Of these only `HUDUI` is on the disc (`BNKSTORE.ZAR` holds HUDUI and the maps' three);
 * it holds the interface's 24 sounds -- `.NV_GOGGLES_ON` and `_OFF` (research 90 item 24), the countdowns, the menus'.
 * No name of it is in any map's bank, so where it sits in the lookup does not matter (the game's is one sorted table,
 * `FUN_00344bf0`); the viewer looks it up after the map's.
 */
export const SOUND_GLOBAL_BANKS: readonly string[] = ['HUDUI.bnk'];
/**
 * `~LADDER_SLIDE` (ELF 0x65f558, looked up into `DAT_0044ce20` by `FUN_005a49f0` D:L461031): the ladder slide's loop,
 * one local placed handle held while the top action is "Ladderslide" (`FUN_00550ef0` D:L418407-418422; research 305
 * s3). In the `_am.bnk` of 12 of the 22 maps; `sounds.rdr` files it held (not `ONESHOT`), `RANGE (80 100)`.
 */
export const LADDER_SLIDE_SOUND = '~LADDER_SLIDE';
/**
 * The scope's heartbeat, by band (HS-074, research 81 s18): the three names `FUN_00543b40` looks up into `DAT_0044ce00`,
 * `04` and `08` (D:L410350-410359; ELF 0x65c2c8, 0x65c2d8, 0x65c2f0; r0004 `FUN_005485f0` D4:L450731-450738). In the
 * `_am.bnk` of 23 multiplayer maps; MP99's lacks the three, and MP54 and MP74 have no such bank. The death camera's `~HEART_FAST` (`FUN_00295660`) is another sound, not one of these.
 */
export const HEARTBEAT_SOUNDS = ['~HEART_SLOW', '~HEART_MED', '~HEART_MED_FAST'] as const;
/** Whether `name` is one of the three: rendered as one turn of its grains (`renderLoopCycle`), so its beat never breaks. */
export function isHeartbeat(name: string): boolean { return (HEARTBEAT_SOUNDS as readonly string[]).includes(name); }
/** The band an exertion picks (`FUN_005437d0` D:L410230-410233): under 0.33 the first, under 0.66 the second, else the third; single precision. */
export function heartbeatBand(exertion: number): 0 | 1 | 2 {
  const v = Math.fround(exertion);
  return v < Math.fround(0.33) ? 0 : v < Math.fround(0.66) ? 1 : 2;
}
/** Every `ZWEAPON` record's `InternalName`, file order: whose sounds are read (a loadout may hold any record). */
export function weaponNames(zweapon: RdrNode): string[] {
  const list = rdrGet(zweapon, 'ZWEAPON');
  if (!Array.isArray(list)) return [];
  return list.flatMap((r) => { const n = Array.isArray(r) ? rdrGet(r, 'InternalName') : undefined; return typeof n === 'string' ? [n] : []; });
}

export interface SoundData {
  tacticalGroups?:TacticalGroupDefinition[];
  taunts?: TauntData;
  /** The map's archive id, `MP2`. */
  archive: string;
  /**
   * Each bank's member name and its bytes (their own buffers: transferred); a bank borrowed from another map
   * (`borrowMissing`) carries the names it was borrowed for in `only`.
   */
  banks: { file: string; bytes: Uint8Array; only?: string[] }[];
  materials: Material[];
  /** `sounds.rdr`'s entry for a bank sound, by the sound's name, for the sounds it lists. */
  params: [string, SoundParams][];
  weapons: WeaponSounds[];
  /** zAnim callback name to the sounds it plays. */
  callbacks: [string, string[]][];
  /** Each callback's sounds' command volumes, in the same order (1 unless the command's flag 0x10 gives its own). */
  callbackVolumes?: [string, number[]][];
  /**
   * LATER 1209: each callback's sounds' delays in seconds, in the same order (`callbackPlays`' `delay`: the timed WAITs
   * ahead of each -- frag_start's `.THROW_OBJECT` 0.2); absent or 0, at once.
   */
  callbackDelays?: [string, number[]][];
  /**
   * `WEAPON_GLOBAL`'s `SoundDistanceClose/Med/Far` in units (metres x `UNITS_PER_METRE`): a remote round past `med`
   * plays its weapon's `FireSoundMed`, past `far` its `FireSoundFar` (`fireVariant`); null without `zweapon.rdr`.
   */
  fireDistances?: { close: number; med: number; far: number } | null;
  /** The SOILS index a material byte 0 stands for: the map's `DefaultMaterial` (0 when it names none). */
  defaultMaterial: number;
  /** The beds: the `loop` layers' sounds per side (`~OUTDOOR_AMB`, `~INDOOR_AMB`), empty where a map has none. */
  beds: { outside: string[]; inside: string[] };
  /**
   * The camera-state scripts' layers per side (`ambienceLayers`): the beds with their volumes, and the one-shots a
   * script replays (Frostfire's wind gusts). Absent in data made before them: the beds alone, at 1.0.
   */
  layers?: AmbienceLayers;
  /** The emitters: a looping sound at a world position, at its command's volume (absent: 1.0). */
  emitters: SoundEmitter[];
  /**
   * LATER 2025 (2) (the crane review's F1): the scene programs' held-slot loops (`./heldSlots` `heldSlotLoops`), each at
   * the volume its start plays it -- MP81's `~CRANE`, MP52 / MP53's choppers -- for the worker to render (`ambienceLoops`).
   * Absent in data made before them: none.
   */
  heldLoops?: { name: string; volume: number }[];
  /**
   * The reverb: the preset's 32 registers (null without `LIBSD.IRX`), the depth zones (depth 0..1, ramp seconds), and
   * the preset's response, computed in the worker (`renderReverb`) so the page's unlock does no arithmetic.
   */
  reverb: { preset: number[] | null; indoor: [number, number][]; outdoor: [number, number][]; ir?: ReverbImpulse | null };
  /**
   * PF-10: the voices of each side's character types (index the ARMORY's column, 0 SEAL 1 / TERRORIST 1), the map's
   * `chartype.rdr` characters' `CHRSND_DAMAGE`, `CHRSND_DEATH` and `CHRSND_DEATH_QUIET` (null where none is named, or
   * the name and its fallback resolve to no sound: `characterVoicesOf`); absent without the map's `chartype.rdr` or `character.rdr` (the page then plays no hurt or death voice).
   */
  characterVoices?: { seal: CharacterVoices[]; terrorist: CharacterVoices[] };
  /**
   * HX-2 (research 238 §1): the map's hostages' voices, `chartype.rdr`'s `escortees` in order (`escorteeVoicesOf`: their
   * `CHRSND_DAMAGE`, `CHRSND_DEATH` and `CHRSND_YES`); absent on a map with none, or without the tables.
   */
  escorteeVoices?: EscorteeVoices[];
  /** True when the worker renders the loops after (`renderAmbienceLoops`, a second message): the page waits for them. */
  loopsFollow?: boolean;
  /** `mission.rdr`'s `elevation` (max, min): global register 2's band (`globalRegister2`); null when absent. */
  elevation?: [number, number] | null;
  /** The camera's height at spawn A (`BED_CAMERA_ABOVE_FEET_PLACEHOLDER` over its floor): what the beds are rendered at. */
  standHeight?: number | null;
  /**
   * Research 124: the round's streams, decoded whole, by their script name (`MUS_MP_SEAL_WIN_RUS`, `^PH_0014`) and the
   * member they were read from, and the 989snd group the entry's class plays it in (`vagStreamGroup`: its level, research
   * 186 §3.1); absent or empty without VAGSTORE (the page's round is then silent).
   */
  streams?: { name: string; file: string; sound: StoredStream; group?: number }[];
  /**
   * FORGE_SCRIPT_SOUND_ADAPTATION (the owner, 2026-11-10; a browser adaptation): the streams a Forge switch's script
   * plays (`SoundLend`), which its `SOUND` plays as a stream where no bank holds the name (`./matchSound` `sceneSound`).
   */
  lentStreams?: string[];
  /** Research 124: the round's cues read off the map's `objectives` script, null when it has none. */
  roundCues?: RoundCues | null;
  /** The parts that could not be read, and why. */
  missing: string[];
}

/**
 * A character's hurt and death voices -- `FUN_00597b00`'s slot 0x3b, `FUN_005979a0`'s 0x3c and 0x3d -- null where the
 * character names none or its handle resolves to no sound (`characterVoicesOf`).
 */
export interface CharacterVoices { damage: string | null; death: string | null; quiet: string | null }

/**
 * HX-2: a hostage's voices -- a character's three, and its `CHRSND_YES` (the order's answer, HX-4a's cue). R4P-254
 * (ESCORTEE-YES): the placed character's name (`teamCharacter`'s, the hostage's `character` on the wire) and its
 * `CHRSND_NO` (0x38: OnCommand's case 2, `FUN_0058fbe0` D:L450342, inferred unreachable online; resolved, never played).
 */
export interface EscorteeVoices extends CharacterVoices { character: string; yes: string | null; no: string | null }

const why = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * A character's sound for a slot through its bases (`CHRSND_DEATH` of `mp9_seal1 : mp_seal1 : mp_seal`): the character
 * loader copies its base's slots (`+0x14` the names, `+0x168` the handles, D:L406771-406772) and its own `sounds` list
 * writes the slots it names over them (`FUN_0053bef0`, D:L405682), so a slot is the nearest in the chain that names it;
 * null when none does (`FUN_0053b710`'s null slot then plays nothing, D:L405264-405266).
 */
export function characterSlot(table: CharacterTable, character: string, slot: string): string | null {
  let c = table.characters.get(character);
  for (let depth = 0; c && depth < 32; depth++) {
    const sounds = rdrGet([c.record], 'sounds');
    // The slot names compare case-folded, as `FUN_0053bef0`'s `FUN_00198b80` does (it lowers both sides' capitals).
    if (Array.isArray(sounds)) {
      for (let i = 0; i + 1 < sounds.length; i++) {
        const key = sounds[i];
        if (typeof key !== 'string' || key.toUpperCase() !== slot.toUpperCase()) continue;
        const v = sounds[i + 1];
        const name = Array.isArray(v) && v.length === 1 ? v[0] : v;
        if (typeof name === 'string') return name;
      }
    }
    c = c.base === null ? undefined : table.characters.get(c.base);
  }
  return null;
}

/** The ARMORY's columns a side (research 95 §6): `chartype.rdr` lists four characters a team. */
const TYPES_A_SIDE = 4;

/**
 * The sound a slot falls back to when its own name finds none: after the map's banks and `sounds.rdr` blocks load
 * (`FUN_00344450`, D:L152105; `FUN_00344910`, D:L152106), `FUN_0053c200` (D:L152173, and D:L151863 in `FUN_002abd40`;
 * D:L405734-405784) turns every character's named slot into a handle, `FUN_00344f30(name)` -- the name's CRC-32 among
 * the loaded script's entries (the sorted table `FUN_00344090` and `FUN_00348130` fill from the map's `SETS` and
 * `GROUPS` blocks, `FUN_00343f90`; `scriptFiles`), 0 when none files it -- and then gives a null `CHRSND_DAMAGE` handle
 * (slot 0x3b, `+0x254`) `MALE_DAMAGE` (ELF 0x65b378) and a null `CHRSND_DEATH` (0x3c, `+0x258`) `DEATH_SOUNDS`
 * (0x65b388); `CHRSND_DEATH_QUIET` has none. A reading (research 81 §7).
 */
export const CHARACTER_SLOT_FALLBACKS: Readonly<Record<string, string>> = { CHRSND_DAMAGE: 'MALE_DAMAGE', CHRSND_DEATH: 'DEATH_SOUNDS' };

/**
 * Each side's character types' voices, off the map's `chartype.rdr` and `character.rdr` (`characterSlot`), each slot
 * resolved as `FUN_0053c200` makes its handle: its name when `files` says the sound script files it, else the slot's
 * fallback (`CHARACTER_SLOT_FALLBACKS`) when filed, else null -- `FUN_0053b710`'s null handle, which plays nothing.
 * Without `files` (no script to resolve against) the data's names stand.
 */
export function characterVoicesOf(
  table: CharacterTable, chartype: RdrNode, files: (name: string) => boolean = () => true,
): { seal: CharacterVoices[]; terrorist: CharacterVoices[] } {
  const side = (team: 'navyseals' | 'terrorists'): CharacterVoices[] => Array.from({ length: TYPES_A_SIDE }, (_, i) => {
    const c = teamCharacter(chartype, team, i);
    const slot = (name: string): string | null => {
      const own = c ? characterSlot(table, c, name) : null;
      if (own !== null && files(own)) return own;
      const fallback = CHARACTER_SLOT_FALLBACKS[name];
      return fallback !== undefined && files(fallback) ? fallback : null;
    };
    return { damage: slot('CHRSND_DAMAGE'), death: slot('CHRSND_DEATH'), quiet: slot('CHRSND_DEATH_QUIET') };
  });
  return { seal: side('navyseals'), terrorist: side('terrorists') };
}

/**
 * HOSTAGE_VOICES_READING (HX-2, web sprint 31; research 238 §1.4, §5): the slots a hostage voices, and what they resolve
 * to on Desert Glory. `mp_fem1-3` name three of their own (`CHRSND_YES` `^CO_0343`, `CHRSND_DAMAGE` `.FEMALE_DAMAGE`,
 * `CHRSND_DEATH` `.FEMALE_DEATH`) and their parent `mp_hostage_extract` names none: no RESTRAINED, HELPME, PANIC, WAIT_UP
 * or NO, whose null handles play nothing (`FUN_0053b710` D:L405260-405266; the tables zeroed D:L406662-406663, copied from
 * the parent D:L406771-406772; 189 §2, 199 §8, §12.9). The slots resolve as a player's (`FUN_0053c200`: the name's CRC
 * among the loaded script's entries, else the slot's fallback, else none), and on MP6 (the disc, `deathVoice.test.ts`):
 * `.FEMALE_DAMAGE` and `.FEMALE_DEATH` are filed by no block MP6 loads -- only the `_vc` banks of the maps with a female
 * team character (MP51-MP83) hold them -- nor are `MALE_DAMAGE` / `DEATH_SOUNDS`, so a hostage's hurt and death are
 * silent there, as `mp_terror3_alg`'s `.DEATH` is; `^CO_0343` is the `HOSTAGE` group's line (`DYNAMIC_WEIGHTS` 0.05 over
 * `^*CO_0343A-C`), three streams `CO_0343A-C.VAG` in the `HOSTAGE` block MP6 loads (`missionSoundBlocks`): a stream the
 * page plays through the stream path, not a bank sound. [reading: the console's own play of the three, C2]
 */
export const HOSTAGE_VOICES_READING = {
  slots: ['CHRSND_YES', 'CHRSND_DAMAGE', 'CHRSND_DEATH'],
  mp6: { damage: null, death: null, yes: '^CO_0343' },
} as const;

/**
 * The map's hostages' voices (HX-2): each `chartype.rdr` `escortees` entry's slots as `characterVoicesOf` resolves a
 * player's (the name when filed, else the slot's fallback when filed, else none), and its YES and NO (no fallback); one
 * entry an escortee, named by its character (R4P-254: `mp_vip1-3` on MP82 name `^CO_0284` / `^CO_0285`), none on a map
 * that lists none.
 */
export function escorteeVoicesOf(table: CharacterTable, chartype: RdrNode, files: (name: string) => boolean = () => true): EscorteeVoices[] {
  const out: EscorteeVoices[] = [];
  for (let i = 0; ; i++) {
    const c = teamCharacter(chartype, 'escortees', i);
    if (c === null) return out;
    const slot = (name: string): string | null => {
      const own = characterSlot(table, c, name);
      if (own !== null && files(own)) return own;
      const fallback = CHARACTER_SLOT_FALLBACKS[name];
      return fallback !== undefined && files(fallback) ? fallback : null;
    };
    out.push({ character: c, damage: slot('CHRSND_DAMAGE'), death: slot('CHRSND_DEATH'), quiet: slot('CHRSND_DEATH_QUIET'), yes: slot('CHRSND_YES'), no: slot('CHRSND_NO') });
  }
}

/**
 * The `GROUPS` blocks a multiplayer map's load puts in the table: `FUN_00344910` (D:L242941-242956, called right after
 * `FUN_00344450` at D:L152106) runs `FUN_00348130` on `MP_COMMON` (ELF 0x3f7928) and `HOSTAGE` (0x3f78b0) for a map
 * whose name's second letter is `p`.
 */
export const MP_SOUND_GROUPS: readonly string[] = ['MP_COMMON', 'HOSTAGE'];

/**
 * Whether map `archive`'s load files a sound name in the table `FUN_00344f30` searches: a `SETS` entry under its
 * CRC-32 (`soundHash`) in one of the blocks `FUN_00344450` loads (`missionSoundBlocks`), or an entry of the `GROUPS`
 * `FUN_00344910` loads (`MP_SOUND_GROUPS`) under its name. A name filed only in another map's or mode's block finds
 * nothing on the console, so a character slot naming it is null (`characterVoicesOf`), not lent by `borrowMissing`.
 */
export function scriptFiles(root: RdrNode, sets: ReadonlyMap<string, SoundSet>, archive: string): (name: string) => boolean {
  const loaded = missionSoundBlocks(archive).flatMap((b) => { const s = sets.get(b); return s ? [s] : []; });
  const groups = new Set<string>();
  const list = rdrGet(root, 'GROUPS');
  if (Array.isArray(list)) {
    for (let i = 0; i + 1 < list.length; i += 2) {
      const block = list[i + 1];
      if (typeof list[i] !== 'string' || !MP_SOUND_GROUPS.includes(list[i] as string) || !Array.isArray(block)) continue;
      for (const e of block) if (Array.isArray(e) && typeof e[0] === 'string') groups.add(e[0]);
    }
  }
  return (name) => {
    const hash = soundHash(name);
    return loaded.some((s) => s.has(hash)) || groups.has(name);
  };
}

/**
 * Where an emitter sounds: the play-sound command's place (`FUN_002659c0`, decomp 112317) starts at 0, adds the
 * command's offset with flag 4 (`FUN_00309240`) and is carried through the node's matrices up to the world
 * (`FUN_00310980`) only when the node resolves. Vigilance's `water_drain` (a copy of Crossroads', whose node is
 * `waterpipe`) names a node `pipe` that no model of the map has, so the game sounds it at its bare offset (0, -60, 30).
 * `world` is the node's world matrix, column-major (`flattenScene`); null when the scene has no such node. Null back:
 * no node and no offset -- the game plays that without a place, which the emitters do not model.
 */
export function emitterPosition(world: ArrayLike<number> | null, offset: readonly number[] | undefined): [number, number, number] | null {
  const [x, y, z] = offset ?? [0, 0, 0];
  if (!world) return offset ? [x!, y!, z!] : null;
  const w = world;
  return [
    w[0]! * x! + w[4]! * y! + w[8]! * z! + w[12]!,
    w[1]! * x! + w[5]! * y! + w[9]! * z! + w[13]!,
    w[2]! * x! + w[6]! * y! + w[10]! * z! + w[14]!,
  ];
}

/**
 * The SOILS index a map's `DefaultMaterial` names, matched exactly (case-sensitive), as the game's soil lookup does
 * (r0001 `FUN_002de9e0` D:L181709-181726; r0004 `FUN_002fb9d0`); 0 -- the engine's `UNKNOWN`, whose step, crawl and
 * land handles are null and play nothing (`FUN_005a39b0` D:L460419) -- for a name no entry spells exactly: MP11's
 * `none`, and Shadow Falls' (MP64) lower-case `stone`, so its byte-0 floors are silent as on the console (ATLAS L202;
 * `defaultMaterialCensus.devdisc.test.ts` holds every map's result). Reading, pending review.
 */
export function defaultMaterialIndex(materials: readonly Material[], name: string): number {
  const i = materials.findIndex((m) => m.name === name);
  return i > 0 ? i : 0;
}

/** Data with no banks: the walk is silent, and `missing` says why (the page warns once). */
function silent(archive: string, missing: string[]): SoundData {
  return {
    archive, banks: [], materials: [], params: [], weapons: [], callbacks: [], defaultMaterial: 0,
    beds: { outside: [], inside: [] }, emitters: [], reverb: { preset: null, indoor: [], outdoor: [] }, missing,
    fireDistances: null,
  };
}

/**
 * The map whose banks and streams map `archive` loads: the one its mission script's `LoadSoundsForMission` names, else
 * itself. The original stores the name when it reads the script (`FUN_003418d0` D:L241422-241435, called at D:L152526
 * as a map is chosen), and both sound loaders take it over their argument (`FUN_00344450` D:L242792, `FUN_00344910`
 * D:L242946) when the world opens after that (D:L152105-152106). Only the three downloadable maps carry the line; no
 * map on the disc does. Upper-cased as the banks are named here. [reading, pending review; research 367 section 9]
 */
export function soundMapOf(mission: RdrNode | null, archive: string): string {
  const named = mission === null ? undefined : rdrGet(mission, 'LoadSoundsForMission');
  const name = Array.isArray(named) ? named[0] : named;
  return typeof name === 'string' && /^mp?\d+$/i.test(name) ? name.toUpperCase() : archive;
}

/**
 * Reads a map's sound data off `source`. A source without `SOUNDS/BNKSTORE.ZAR` (a tree extracted before research
 * 81) gives data with no banks and the archive named in `missing`.
 */
/**
 * `cuesFrom` (the owner, 2026-11-06; a browser adaptation, FG.R2 -- the forge's game type over a map of another): the
 * round's cues -- its `objectives` script, the lines its locale ids name and the streams it plays -- read off this map
 * instead of `mapPath`'s, every other sound the map's own. The game has one script a map, its own mode's: a layout that
 * plays another mode there borrows a map of that mode's script (CUES_FROM_DONOR_ADAPTATION: its generic valves --
 * `mp_bomb`, `bomb_owner`, `mp_winner`, `player_team` -- drive it as on its own map; a line testing one of its own map's
 * names -- a VIP's valve, a tent -- may not fire on this one [reading: not run against the original]).
 *
 * `lend` (the owner, 2026-11-10; a browser adaptation, FG.R2): sounds a forge switch's script plays, each from the map
 * it was chosen from (`./forge/scriptAssets`) -- out of that map's own banks (`lendBankSounds`), else, a name none of
 * them holds (a `MUS_` cue, a `^` line), that map's streams (`readSoundStreams` over its blocks, `lentStreams`); one
 * neither holds is named in `missing`.
 *
 * `surfaces` (the Forge's owner (crispy, OT.R112), 2026-11-20: "if I pick say broken glass in desert glory, it doesn't make any sound when I walk on
 * it"; a browser adaptation, FG.R2): the materials a forge layout's hull is made of beyond the map's own, by SOILS name --
 * its floors' and all of its polygons'. Their steps, crawls, landings and rounds' impacts are wanted as the map's own
 * surfaces' are, so one the map's banks lack is borrowed as any missing sound is (`borrowMissing`). The original's map
 * has only its own surfaces; a layout made of another's would be silent on it.
 */
export async function soundFromDisc(source: AssetSource, mapPath: string, archive: string, cuesFrom?: { path: string; archive: string }, lend: readonly SoundLend[] = [], surfacesIn?: LayoutSurfaces, compactStreams = false, ambienceFrom?: { path: string; archive: string }): Promise<SoundData> {
  const cues = cuesFrom ?? { path: mapPath, archive };
  // The mission script comes before the banks, as the original reads it (`soundMapOf`); a failure is named below, once.
  let readerm: Zar | null = null, mission: RdrNode | null = null, readermWhy: unknown = null;
  try {
    readerm = Zar.parse(await readZdbMember(source, mapPath, 'READERM.ZAR'));
    const key = readerm.root.children.find((k) => k.name.toLowerCase() === 'mission.rdr');
    if (key) mission = parseRdr(readerm.data(key));
  } catch (e) { readermWhy = e; }
  const soundMap = soundMapOf(mission, archive);
  const files = [...mapBankFiles(soundMap), ...SOUND_GLOBAL_BANKS];
  let found: Map<string, Uint8Array>;
  try {
    found = await readZarMembers(source, SOUND_BANKS_PATH, files);
  } catch (e) {
    return silent(archive, [`${SOUND_BANKS_PATH}: ${why(e)}`]);
  }
  // A member of a whole-archive read is a view of the 67 MB buffer: copied, so only its own bytes cross.
  const banks: SoundData['banks'] = files.filter((f) => found.has(f)).map((file) => ({ file, bytes: found.get(file)!.slice() }));
  if (!banks.some((b) => !SOUND_GLOBAL_BANKS.includes(b.file))) return silent(archive, [`${SOUND_BANKS_PATH}: no bank of ${soundMap}`]);
  const missing: string[] = files.filter((f) => !found.has(f)).map((f) => `${f}: not in ${SOUND_BANKS_PATH}`);
  const one = async (path: string, member: string): Promise<Uint8Array | null> => {
    try {
      const got = (await readZarMembers(source, path, [member])).get(member);
      if (!got) missing.push(`${path}: no ${member}`);
      return got ?? null;
    } catch (e) {
      missing.push(`${path}: ${why(e)}`);
      return null;
    }
  };

  const params: [string, SoundParams][] = [];
  let sets: Map<string, SoundSet> | null = null;
  let streamEntries: Map<string, Map<number, StreamEntry>> | null = null;
  let scriptRoot:RdrNode|null=null;
  /** The lent names no bank of their map holds: its streams' (`lend`). */
  const streamLend: SoundLend[] = [];
  let filed: ((name: string) => boolean) | undefined;
  const script = await one(SOUND_SCRIPT_PATH, 'sounds.rdr');
  if (script) {
    try {
      const root = parseRdr(script);
      scriptRoot=root;
      sets = parseSoundScript(root);
      streamEntries = parseStreamEntries(root);
      filed = scriptFiles(root, sets, soundMap);
    } catch (e) { missing.push(`sounds.rdr: ${why(e)}`); }
  }

  let materials: Material[] = [];
  const mats = await one(SOUND_MATERIALS_PATH, 'materials.rdr');
  if (mats) { try { materials = parseSoils(parseRdr(mats)); } catch (e) { missing.push(`materials.rdr: ${why(e)}`); } }

  const weapons: WeaponSounds[] = [];
  let fireDistances: SoundData['fireDistances'] = null;
  const zweapon = await one(SOUND_WEAPONS_PATH, 'zweapon.rdr');
  if (zweapon) {
    try {
      const table = parseRdr(zweapon);
      for (const name of weaponNames(table)) { const w = weaponSounds(table, name); if (w) weapons.push(w); }
      // `FUN_003cd810`: metres x `DAT_003dfe10` (1 / MetersPerUnit, 10 on every map: `UNITS_PER_METRE`).
      const g = weaponGlobals(table);
      fireDistances = { close: g.soundDistanceClose * UNITS_PER_METRE, med: g.soundDistanceMed * UNITS_PER_METRE, far: g.soundDistanceFar * UNITS_PER_METRE };
    } catch (e) { missing.push(`zweapon.rdr: ${why(e)}`); }
  }

  // The map's scene graph: the emitters' nodes, and the materials its floors are made of.
  let models: SceneNode[] | null = null;
  try {
    models = parseSceneGraph(Zar.parse(await readZdbMember(source, mapPath, `${archive}_GEO.ZED`)));
    applyR0004MapPatch(models, archive);   // LATER 707 (research 383): r0004's per-map edits, as the page's `place` reads the graph
  }
  catch (e) { missing.push(`${archive}_GEO.ZED: ${why(e)}`); }

  // The zAnims: the common set and the mission's, a command's bytes out of its animation's Seq_Data.
  let callbacks: [string, string[]][] = [];
  let callbackVolumes: [string, number[]][] = [];
  let callbackDelays: [string, number[]][] = [];
  const beds = { outside: [] as string[], inside: [] as string[] };
  let layers: AmbienceLayers = { outside: [], inside: [] };
  let emitters: SoundData['emitters'] = [];
  let heldLoops: { name: string; volume: number }[] = [];
  let roundCues: RoundCues | null = null;
  const casingSounds = new Set<string>();
  // The rendered round's finding 2 (research 174 s10.13): the streams the map's own programs play (a SOUND of a `^` name:
  // the breach radios' `radio_inbound` / `radio_completion` voices, `^PO_0268`..): read with the round's, or never heard.
  const programStreams = new Set<string>();
  try {
    // PAR-92 B3 (research 319 §3 D5): each archive read on its own, so one the reader refuses costs only its own set --
    // the port's own error handling (the original's loader refuses none, research 319 §1.1); no value changes.
    const zars: Zar[] = [];
    const archives: ZAnimArchive[] = [];
    let mission: ZAnimArchive | null = null;
    for (const member of ['CZANIM.ZAR', 'MZANIM.ZAR'] as const) {
      try {
        const zar = Zar.parse(await readZdbMember(source, mapPath, member));
        const parsed = parseAnimSets(zar);
        zars.push(zar);
        archives.push(parsed);
        if (member === 'MZANIM.ZAR') mission = parsed;
      } catch (e) { missing.push(`${mapPath} ${member}: ${why(e)}`); }
    }
    // Research 124 §5: the round's cues are the mission set's `objectives` script's -- the donor's, where one is named.
    let cueSet: ZAnimArchive | null = mission;
    if (cues.path !== mapPath) {
      try { cueSet = parseAnimSets(Zar.parse(await readZdbMember(source, cues.path, 'MZANIM.ZAR'))); }
      catch (e) { cueSet = null; missing.push(`${cues.path} MZANIM.ZAR (the round's cues): ${why(e)}`); }
    }
    if (cueSet) { try { roundCues = roundCuesFromArchive(cueSet, cues.archive); } catch (e) { missing.push(`${cues.path} objectives: ${why(e)}`); } }
    // LATER 2303 (`./perimeterCues`): the breach maps' PERIMETER BREACHED watchers, off the same `objectives`, laid on the
    // round cues where the map has any (the derived cues themselves unchanged).
    if (cueSet && roundCues) {
      try { const perimeter = perimeterCuesFromArchive(cueSet); if (perimeter.length) roundCues = { ...roundCues, perimeter }; }
      catch (e) { missing.push(`${cues.path} objectives (perimeter): ${why(e)}`); }
    }
    const payload: ZAnimPayload = (set, anim, offset, length) => {
      for (const z of zars) {
        const key = z.find(`Anim_Sets/${set}/Animation_List/${anim}/Seq_Data`);
        if (key && offset + length <= key.size) return z.data(key).subarray(offset, offset + length);
      }
      return null;
    };
    if (mission) for (const set of mission.sets) for (const a of set.anims) {
      let program;
      try { program = decodeEffectProgram(a); } catch { continue; }
      for (const q of program.sequences) for (const o of q.ops) if (o.op === 'sound' && o.sound.startsWith('^')) programStreams.add(o.sound);
    }
    const blocks = missionSoundBlocks(soundMap), script = sets;
    const plays = [...callbackPlays(archives, payload, (sound) => !!script && soundParams(script, blocks, sound)?.oneShot === false)];   // HS-207: not ONESHOT
    callbacks = plays.map(([name, p]) => [name, p.map((x) => x.sound)]);
    callbackVolumes = plays.map(([name, p]) => [name, p.map((x) => x.volume)]);
    callbackDelays = plays.filter(([, p]) => p.some((x) => (x.delay ?? 0) > 0)).map(([name, p]) => [name, p.map((x) => x.delay ?? 0)]);   // LATER 1209
    const infos = zanimSounds(archives, payload);
    // The casings' sounds are named in the shell_eject zAnims' name tables, played from inside their particle command.
    for (const a of archives) for (const set of a.sets) for (const anim of set.anims) {
      if (/^shell_eject/.test(anim.name)) for (const n of anim.names) if (/^[.~!][A-Z0-9_]/.test(n)) casingSounds.add(n);
    }
    // The camera-state scripts' start/stop walk (research 81 §10): the beds and the replayed one-shots of each side.
    layers = ambienceLayers(archives, payload);
    if (ambienceFrom && ambienceFrom.archive !== archive) layers = await lentAmbience(source, ambienceFrom, banks, layers, missing);
    for (const side of ['outside', 'inside'] as const) {
      for (const l of layers[side]) if (l.kind === 'loop' && !beds[side].includes(l.sound)) beds[side].push(l.sound);
    }
    // LATER 2025 (2): the held-slot loops of every program of the sets (a program the decoder refuses holds none).
    heldLoops = heldSlotLoops(archives.flatMap((a) => a.sets.flatMap((set) => set.anims.flatMap((anim) => {
      try { return [decodeEffectProgram(anim)]; } catch { return []; }
    }))));
    const wanted = zanimEmitters(infos);
    if (wanted.length > 0 && models) {
      const at = new Map<string, number[]>();
      for (const inst of flattenScene(models)) {
        if (!at.has(inst.node.name)) at.set(inst.node.name, Array.from(inst.world));
      }
      emitters = wanted.flatMap((e) => {
        const position = emitterPosition(at.get(e.node) ?? null, e.offset);
        if (!position) { missing.push(`emitter ${e.anim}: no node ${e.node}`); return []; }
        return [{ anim: e.anim, sound: e.sound, node: e.node, position, ...(e.volume !== undefined ? { volume: e.volume } : {}) }];
      });
    }
  } catch (e) { missing.push(`${mapPath} zAnims: ${why(e)}`); }

  // The map's DefaultMaterial, a SOILS name on its world root.
  let defaultMaterial = 0;
  try {
    const name = parseWorldRoot(Zar.parse(await readZdbMember(source, mapPath, `${archive}.ZED`))).defaultMaterial;
    // A name no SOILS entry spells is the game's 0, UNKNOWN, which has no sounds: `FUN_002de9e0` (decomp, the map's
    // load at 152109) answers 0 for a name its table lacks, and `FUN_002ddc30` sets that as the default. Death Trap
    // (MP11) writes `none`, so its byte-0 floors are silent on the console too (research 90 item 26): no error. The
    // compare is case-sensitive (r0001 `FUN_002de9e0` D:L181709-181726; r0004 `FUN_002fb9d0`): Shadow Falls (MP64)
    // writes `stone`, which is UNKNOWN too -- its nine byte-0 floor faces are silent (ATLAS L202; reading, pending review).
    defaultMaterial = defaultMaterialIndex(materials, name);
  } catch (e) { missing.push(`${archive}.ZED: ${why(e)}`); }

  // The reverb: libsd's preset, and the mission's zones.
  const reverb: SoundData['reverb'] = { preset: null, indoor: [], outdoor: [] };
  let elevation: [number, number] | null = null, standHeight: number | null = null;
  try {
    const presets = findReverbPresets(await source.read(SOUND_LIBSD_PATH));
    if (presets) reverb.preset = Array.from(presets[SOCOM_REVERB_MODE - 1]!);
    else missing.push(`${SOUND_LIBSD_PATH}: no reverb preset table`);
  } catch (e) { missing.push(`${SOUND_LIBSD_PATH}: ${why(e)}`); }
  let chartype: RdrNode | null = null;
  try {
    if (!readerm) throw readermWhy;
    // PF-10: the team characters, for their voices (`characterVoicesOf`).
    const types = readerm.root.children.find((k) => k.name.toLowerCase() === 'chartype.rdr');
    if (types) { try { chartype = parseRdr(readerm.data(types)); } catch (e) { missing.push(`${mapPath} chartype.rdr: ${why(e)}`); } }
    if (readermWhy) throw readermWhy;
    if (mission) {
      reverb.indoor = reverbZones(rdrGet(mission, 'IndoorReverb'));
      reverb.outdoor = reverbZones(rdrGet(mission, 'OutdoorReverb'));
      // `elevation (max (100) min (142))`: the band global register 2 maps the camera's height through.
      const elev = rdrGet(mission, 'elevation');
      const num = (k: string): number => { const v = elev === undefined ? undefined : rdrGet(elev, k); return typeof v === 'string' ? Number(v) : NaN; };
      if (Number.isFinite(num('max')) && Number.isFinite(num('min'))) elevation = [num('max'), num('min')];
      const description = rdrGet(mission, 'description');
      const spawn = typeof description === 'string' ? spawnsFor(description) : undefined;
      if (spawn) standHeight = spawn.a[1] + BED_CAMERA_ABOVE_FEET_PLACEHOLDER;
    }
  } catch (e) { missing.push(`${mapPath} mission.rdr: ${why(e)}`); }

  let characterVoices: SoundData['characterVoices'];
  let escorteeVoices: EscorteeVoices[] | undefined;
  const character = await one(SOUND_MATERIALS_PATH, 'character.rdr');
  if (character) {
    try {
      const root = parseRdr(character);
      // Resolved as the game makes the slots' handles: the six Algerian-cast maps' third terrorist (`mp_terror3_alg`)
      // names `.DEATH`, which nothing files, nor `DEATH_SOUNDS`: his death is silent (research 81 §7).
      if (chartype) characterVoices = characterVoicesOf(parseCharacterTable(root), chartype, filed);
      // HX-2: the hostages' (MP6's three), as the players' are resolved
      if (chartype) { const e = escorteeVoicesOf(parseCharacterTable(root), chartype, filed); if (e.length) escorteeVoices = e; }
    } catch (e) { missing.push(`character.rdr: ${why(e)}`); }
  }

  // Borrowed sounds (PLACEHOLDER, see `borrowMissing`), then each bank's sounds' script entries.
  if (sets) {
    // The surfaces of the map: its floors (the steps, crawls, landings) and every polygon (a grenade's bounce).
    const floors = new Set<number>(), surfaces = new Set<string>();
    if (models) {
      for (const p of worldCollision(models)) {
        const m = p.material === 0 ? defaultMaterial : p.material;
        if (p.ditype & 1) floors.add(m);
        if (materials[m]) surfaces.add(materials[m]!.name.toLowerCase());
      }
    }
    // A forge layout's own surfaces, by name (`surfacesIn`), as the map's.
    const byName = (n: string): number => materials.findIndex((x) => x.name.toUpperCase() === n.toUpperCase());
    for (const n of surfacesIn?.floors ?? []) { const m = byName(n); if (m >= 0) floors.add(m); }
    for (const n of surfacesIn?.all ?? []) if (byName(n) >= 0) surfaces.add(n.toLowerCase());
    const wanted = new Set<string>();
    const grenadeWanted = new Set<string>();
    for (const m of floors) for (const n of [materials[m]?.step, materials[m]?.stealthStep, materials[m]?.crawl, materials[m]?.land]) if (n) wanted.add(n);
    for (const [cb, sounds] of callbacks) {
      // A grenade's bounce and a round's impact on the map's own surfaces, the explosions, the casings' bounces.
      // Keep the older borrowing algorithm's bank selection stable for unrelated footsteps/casings,
      // then remove grenade-only registrations below. Research 304: no cross-map grenade replacement.
      const grenadeHit = /^grenade_hit_(.+)$/.exec(cb);
      if ((grenadeHit && surfaces.has(grenadeHit[1]!)) || /^(frag_grenade|he_grenade)/.test(cb)) {
        for (const n of sounds) grenadeWanted.add(fixSoundName(n));
      }
      const hit = /^bullet_hit_(.+)$/.exec(cb);
      if (hit && surfaces.has(hit[1]!)) {
        for (const n of sounds) wanted.add(fixSoundName(n));
      }
    }
    for (const n of casingSounds) wanted.add(fixSoundName(n));   // `.BUL_CASE_METAL` lent as the banks spell it
    for (const l of [...layers.outside, ...layers.inside]) if (l.kind !== 'loop') wanted.add(l.sound);   // the gusts
    for (const v of [...(characterVoices?.seal ?? []), ...(characterVoices?.terrorist ?? [])]) for (const n of [v.damage, v.death, v.quiet]) if (n) wanted.add(n);
    // HX-2: a hostage's bank voices (its YES, `^CO_0343`, is a stream group: never a bank's, HOSTAGE_VOICES_READING)
    for (const v of escorteeVoices ?? []) for (const n of [v.damage, v.death]) if (n) wanted.add(n);
    try { await borrowMissing(source, banks, sets, new Set([...wanted, ...grenadeWanted]), archive, missing, borrowBanksMax(surfacesIn)); } catch (e) { missing.push(`borrowing: ${why(e)}`); }
    // Research 304: a grenade's sound only from the map's own banks -- the borrowing keeps its bank choice for the rest.
    for (const b of banks) if (b.only) b.only = b.only.filter((n) => !grenadeWanted.has(n) || wanted.has(n));
    // A forge switch's sounds, out of the banks of the map each was chosen from (`lend`).
    try { streamLend.push(...await lendBankSounds(source, banks, lend, missing)); } catch (e) { missing.push(`lent sounds: ${why(e)}`); }
    // Bank by bank: one that will not parse is named in `missing`, and the others' entries still come.
    for (const { file, bytes } of banks) {
      let bank: SoundBank;
      try { bank = parseBankFile(bytes); } catch (e) { missing.push(`${file}: ${why(e)}`); continue; }
      for (const name of bank.names.keys()) {
        const p = soundParams(sets, [bank.name], name);
        if (p) params.push([name, p]);
      }
    }
  }

  // PF-12 (research 192 s3.1): the objective lines' locale ids (MP51, MP71, MP72, MP73, MP83) read through the map's
  // own `MPnnLOC`, a member of its archive.
  if (roundCues && needsTexts(roundCues)) {                // the objective's lines and the bomb's (XR-06: mp72LOC 7206-7213)
    try {
      // The cues' own map's strings (the donor's, where the cues are its).
      const strings = readLocArchive(await readZdbMember(source, cues.path, mapLocArchive(cues.archive).archive.split('/').pop()!), cues.archive);
      const byId = new Map(strings.entries.map((e) => [e.id, e.text]));
      roundCues = withObjectiveTexts(roundCues, (id) => byId.get(id));
    } catch (e) { missing.push(`${cues.path} ${cues.archive}LOC.ZAR: ${why(e)}`); }
  }

  // Research 124 §4: the round's streams, by range out of VAGSTORE.
  let taunts: TauntData | undefined;
  try { taunts = await readTauntData(source, mapPath); } catch (e) { missing.push(`taunts: ${why(e)}`); }
  const tauntNames = taunts ? [...new Set([...taunts.vocals.seal.flat(), ...taunts.vocals.terrorist.flat(),
    ...(taunts.tactical?.seal.flat() ?? []), ...(taunts.tactical?.terrorist.flat() ?? []),
    ...(taunts.grenadeWarnings?.seal.flat() ?? []), ...(taunts.grenadeWarnings?.terrorist.flat() ?? [])].flatMap(v => v?.sound.startsWith('^') ? [v.sound] : []))] : [];
  // Research 304 section 8: mission cues can name MP_COMMON groups too (breach success ^*PT_0024).
  const roundNames = roundCues ? cueNames(roundCues) : [];
  // R4P-254: the escortees' YES, a group of this map's streams (`^CO_0284` on MP82: PlayAt's member pick `FUN_00348450`
  // -> PlaySound3D `FUN_00342b20`), read with the taunts' (the NO is never played online: not read).
  const escorteeNames = [...new Set((escorteeVoices ?? []).flatMap((v) => (v.yes?.startsWith('^') ? [v.yes] : [])))];
  // Finding 2: the map's own programs' streams, from its own blocks -- those the round cues already read (the `objectives`
  // program's own lines) left to them, so no stream is read twice.
  const sceneNames = [...programStreams].filter((n) => !roundNames.includes(n));
  const tacticalGroups=scriptRoot&&streamEntries?readTacticalSoundGroups(scriptRoot,[...roundNames,...tauntNames,...escorteeNames,...sceneNames],n=>!!streamFor(streamEntries!,missionSoundBlocks(soundMap),n)):[];
  const groups=new Map(tacticalGroups.map(g=>[g.name,g]));
  const membersOf = (name: string): string[] => groups.get(name)?.members.map(m => m.name) ?? [name];
  const streamNames=[...new Set([...tauntNames, ...escorteeNames, ...sceneNames].flatMap(membersOf))];
  if (sets) for (const name of streamNames) { const p = soundParams(sets, missionSoundBlocks(soundMap), name); if (p) params.push([name, p]); }
  // The round's streams out of the cues' own map's blocks (a donor's lines are its blocks', not this map's).
  const streams = !streamEntries ? []
    : cues.archive === archive ? await readSoundStreams(source, streamEntries, soundMap, [...new Set([...roundNames.flatMap(membersOf), ...streamNames])], missing, compactStreams)
    : [...await readSoundStreams(source, streamEntries, cues.archive, roundNames, missing, compactStreams), ...await readSoundStreams(source, streamEntries, soundMap, streamNames, missing, compactStreams)];

  // A forge switch's streams (`lend`), out of the blocks of the map each was chosen from, with their params.
  const lentStreams: string[] = [];
  if (streamEntries) for (const l of streamLend) {
    const got = await readSoundStreams(source, streamEntries, l.from, l.names, missing, compactStreams);
    for (const s of got) if (!streams.some((x) => x.name === s.name)) { streams.push(s); lentStreams.push(s.name); }
    if (sets) for (const s of got) { const p = soundParams(sets, missionSoundBlocks(l.from), s.name); if (p) params.push([s.name, p]); }
  }

  return {
    ...(lentStreams.length ? { lentStreams } : {}),
    archive, banks, materials, params, weapons, callbacks, callbackVolumes, callbackDelays, fireDistances, defaultMaterial, beds, layers, emitters, heldLoops,
    reverb, ...(characterVoices ? { characterVoices } : {}), ...(escorteeVoices ? { escorteeVoices } : {}), missing, elevation, standHeight, streams, roundCues, taunts, tacticalGroups,
  };
}

/**
 * The streams `names` play on map `archive` (socomlegacy/docs/research/124 §4): each name resolved among the blocks the
 * map loads (`missionSoundBlocks`, `streamFor`) to its member (`streamFile`: `MUMP0019.VPK`, `PH_0014.VAG`), matched
 * without case as the game's stream table does; VAGSTORE's head and index read once, then each member by range, and
 * each decoded whole (`decodeVpk` for the `MUS` class, else `decodeVagStream`). A source that cannot read by range is
 * refused: the whole-archive fallback would read 577 MB. Whatever cannot be had is named in `missing`, never thrown.
 */
export async function readSoundStreams(
  source: AssetSource, entries: ReadonlyMap<string, ReadonlyMap<number, StreamEntry>>, archive: string, names: readonly string[], missing: string[], compact = false,
): Promise<{ name: string; file: string; sound: StoredStream; group: number }[]> {
  if (names.length === 0) return [];
  if (!isRanged(source)) { missing.push(`${SOUND_STREAMS_PATH}: not read by range; the round's streams are left out`); return []; }
  const blocks = missionSoundBlocks(archive);
  const wanted: { name: string; file: string; music: boolean; group: number }[] = [];
  for (const name of names) {
    const e = streamFor(entries, blocks, name);
    // The group by class (`FUN_00342240`); the script's HQ bit is not parsed, and no MP line carries it (research 205 §2.4).
    if (e) wanted.push({ name, file: streamFile(e), music: e.music, group: vagStreamGroup({ music: e.music, efx: e.efx, hq: false, headset: false, loop: e.loop }) });
    else missing.push(`${SOUND_STREAMS_PATH}: ${name} is no stream of the blocks ${archive} loads`);
  }
  if (wanted.length === 0) return [];
  let zar: Zar;
  try {
    const head = await source.readRange(SOUND_STREAMS_PATH, 0, ZAR_HEAD);
    zar = Zar.parse(await source.readRange(SOUND_STREAMS_PATH, 0, zarIndexLength(head)));
  } catch (e) { missing.push(`${SOUND_STREAMS_PATH}: ${why(e)}`); return []; }
  const byUpper = new Map(zar.root.children.map((k) => [k.name.toUpperCase(), k]));
  const out: { name: string; file: string; sound: StoredStream; group: number }[] = [];
  for (const w of wanted) {
    const key = byUpper.get(w.file.toUpperCase());
    // A member override is the whole file. The disc read is a range at the key's offset, which a mod has no offset for.
    const replaced = looseMemberOverride(SOUND_STREAMS_PATH, key?.name ?? w.file);
    if (!key && !replaced) { missing.push(`${SOUND_STREAMS_PATH}: no ${w.file}`); continue; }
    try {
      const bytes = replaced ?? await source.readRange(SOUND_STREAMS_PATH, zar.dataOffset + key!.offset, key!.size);
      // Browser storage adaptation: retain exact decoder PCM, expand only into the playback buffer.
      out.push({ name: w.name, file: w.file, sound: storedStreamOf(w.music ? decodeVpkPcm16(bytes) : decodeVagStreamPcm16(bytes), compact), group: w.group });
    } catch (e) { missing.push(`${w.file}: ${why(e)}`); }
  }
  return out;
}

/**
 * PLACEHOLDER (not the game's behaviour): a sound the map's floors, grenades or SEAL ask for by name that none of the
 * map's own banks holds -- Rat's Nest's `DefaultMaterial` is `DIRT` and `MP8_am` has no `.STEP_DIRT` (85% of its
 * floors); Frostfire's metal has no `.GREN_METAL` -- is borrowed, by the same name, from another map's bank that holds
 * it: the same recording out of the game's own library. The console looks names up in the loaded banks only
 * (`FUN_00344f30`), so there such a sound is presumably silent -- not established by a capture (research/81 §7).
 * The bank is found through `sounds.rdr`'s sets (a set is a bank's block, `MP9_AM` is `MP9_am.bnk`), greedily, the bank
 * that covers the most still-missing names first; its other sounds are not registered (`SoundData.banks[].only`).
 */
/** One of the guns' sounds (`weaponSoundCatalog`): its bank name, its weapon's `InternalName` and which key names it. */
export interface WeaponSoundEntry { name: string; weapon: string; kind: 'fire close' | 'fire med' | 'fire far' | 'reload' | 'reload after shot' }

/**
 * The guns' sounds (the owner, 2026-11-10: "move all the gun sounds to a separate category"; the forge's Sound choice):
 * every `ZWEAPON` record's `FireSoundClose`/`Med`/`Far`, `ReloadSound` and `ReloadAfterShotSound` (`weaponSounds`,
 * `RUN/ZWEAPON.ZAR` `zweapon.rdr`), each name once (its first weapon's), trailing blanks trimmed, by name. Every disc
 * map's banks hold all of them (read on the disc, 2026-11-10: MP2, MP72, MP6, M51 -- 146 each), so a switch plays one
 * out of its own map's banks.
 */
export async function weaponSoundCatalog(source: AssetSource): Promise<WeaponSoundEntry[]> {
  const bytes = (await readZarMembers(source, SOUND_WEAPONS_PATH, ['zweapon.rdr'])).get('zweapon.rdr');
  if (!bytes) return [];
  const table = parseRdr(bytes);
  const out = new Map<string, WeaponSoundEntry>();
  for (const weapon of weaponNames(table)) {
    const w = weaponSounds(table, weapon);
    if (!w) continue;
    const keys: [string | null, WeaponSoundEntry['kind']][] = [[w.fireClose, 'fire close'], [w.fireMed, 'fire med'], [w.fireFar, 'fire far'], [w.reload, 'reload'], [w.afterShot, 'reload after shot']];
    for (const [n, kind] of keys) if (n && !out.has(n.trim())) out.set(n.trim(), { name: n.trim(), weapon, kind });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** One of `SoundData.emitters`. */
export interface SoundEmitter { anim: string; sound: string; node: string; position: [number, number, number]; volume?: number }

/** Sounds a forge switch plays from a map (`soundFromDisc` `lend`): the map's archive stem and the names. */
export interface SoundLend { from: string; names: readonly string[] }

/**
 * `ambienceFrom` (the Forge's owner (crispy, OT.R112), 2026-11-25: "add the ambient sound"; a browser adaptation, FG.R2 -- `LayoutSettings.ambience`):
 * another disc map's ambience -- its camera-state scripts' layers (`ambienceLayers` over its `CZANIM.ZAR` and
 * `MZANIM.ZAR`), their sounds out of its own banks, put ahead of the map's (`banks`: the first bank holding a name is the
 * one played, `GameAudio`'s lookup and `renderAmbienceLoops` alike), since every map names its beds alike
 * (`~OUTDOOR_AMB`, `~INDOOR_AMB`). The map's own layers back where the donor's will not read, or name none (`missing`).
 */
async function lentAmbience(source: AssetSource, from: { path: string; archive: string }, banks: SoundData['banks'], own: AmbienceLayers, missing: string[]): Promise<AmbienceLayers> {
  const zars: Zar[] = [];
  const archives: ZAnimArchive[] = [];
  for (const member of ['CZANIM.ZAR', 'MZANIM.ZAR'] as const) {
    try {
      const zar = Zar.parse(await readZdbMember(source, from.path, member));
      archives.push(parseAnimSets(zar));
      zars.push(zar);
    } catch (e) { missing.push(`${from.path} ${member} (the ambience): ${why(e)}`); }
  }
  const payload: ZAnimPayload = (set, anim, offset, length) => {
    for (const z of zars) {
      const key = z.find(`Anim_Sets/${set}/Animation_List/${anim}/Seq_Data`);
      if (key && offset + length <= key.size) return z.data(key).subarray(offset, offset + length);
    }
    return null;
  };
  const layers = archives.length ? ambienceLayers(archives, payload) : { outside: [], inside: [] };
  const names = [...new Set([...layers.outside, ...layers.inside].map((l) => l.sound))];
  if (!names.length) { missing.push(`${from.archive}: no ambience to lend`); return own; }
  const files = mapBankFiles(from.archive);
  let read: Map<string, Uint8Array>;
  try { read = await readZarMembers(source, SOUND_BANKS_PATH, files); } catch (e) { missing.push(`${from.archive} banks (the ambience): ${why(e)}`); return own; }
  const lent: SoundData['banks'] = [];
  const left = new Set(names);
  for (const file of files) {
    const bytes = read.get(file);
    if (!bytes || !left.size) continue;
    let held: string[] = [];
    try { held = [...parseBankFile(bytes).names.keys()].filter((n) => left.has(n) || left.has(n.trim())); } catch { continue; }
    if (!held.length) continue;
    for (const n of held) left.delete(n.trim());
    lent.push({ file, bytes: bytes.slice(), only: held });
  }
  if (!lent.length) { missing.push(`${from.archive}: its ambience's sounds are in none of its banks`); return own; }
  for (const n of left) missing.push(`${from.archive} ambience: no ${n}`);
  banks.unshift(...lent);
  return layers;
}

/** A forge layout's surfaces by SOILS name (`soundFromDisc` `surfacesIn`): its floors', and every polygon's. */
export interface LayoutSurfaces { floors: readonly string[]; all: readonly string[] }

/** The sound banks of map `archive` (`SOUND_BANK_KINDS`): `MP72_am.bnk`, `MP72_fx.bnk`, `MP72_vc.bnk`. */
export const mapBankFiles = (archive: string): string[] => SOUND_BANK_KINDS.map((k) => `${archive}_${k}.bnk`);

/** A map's bank a sound is in: `am` its ambience's, `fx` its effects', `vc` its voices' (`SOUND_BANK_KINDS`). */
export type SoundBankKind = (typeof SOUND_BANK_KINDS)[number];
/**
 * Each sound of a map's three banks with the bank it is in, the first in the lookup's order (`SOUND_BANK_KINDS`): the
 * asset browser's Sounds category (the Forge's owner (OT.R112), 2026-12-01: "split it like textures").
 */
export async function bankSoundKinds(source: AssetSource, archive: string): Promise<Record<string, SoundBankKind>> {
  const files = mapBankFiles(archive);
  const found = await readZarMembers(source, SOUND_BANKS_PATH, files);
  const out: Record<string, SoundBankKind> = {};
  files.forEach((file, i) => {
    const bytes = found.get(file);
    if (!bytes) return;
    try { for (const n of parseBankFile(bytes).names.keys()) out[n.trim()] ??= SOUND_BANK_KINDS[i]!; } catch { /* a bank that will not parse lends nothing */ }
  });
  return out;
}

/**
 * Every sound name map `archive`'s banks hold (the forge's Sound choice, `./forge/scriptAssets`): each once, trailing
 * blanks trimmed, sorted. None where the source has no banks of it.
 */
export async function bankSoundNames(source: AssetSource, archive: string): Promise<string[]> {
  const found = await readZarMembers(source, SOUND_BANKS_PATH, mapBankFiles(archive));
  const out = new Set<string>();
  for (const bytes of found.values()) { try { for (const n of parseBankFile(bytes).names.keys()) out.add(n.trim()); } catch { /* a bank that will not parse lends nothing */ } }
  return [...out].sort();
}

/**
 * `lend`'s sounds into `banks`, each out of its own map's banks: a name the banks can play already is left (the same
 * name, the map's own); else the first of its map's banks holding it is added lending only it (`only`), or its `only`
 * widened where that bank is in already. What no bank of its map holds comes back, by map: its streams' to try.
 */
export async function lendBankSounds(source: AssetSource, banks: SoundData['banks'], lend: readonly SoundLend[], missing: string[]): Promise<SoundLend[]> {
  const namesOf = new Map<string, Set<string>>();
  const names = (file: string, bytes: Uint8Array): Set<string> => {
    let got = namesOf.get(file);
    if (!got) { got = new Set(); try { for (const n of parseBankFile(bytes).names.keys()) { got.add(n); got.add(n.trim()); } } catch { /* none */ } namesOf.set(file, got); }
    return got;
  };
  const plays = (n: string): boolean => banks.some((b) => names(b.file, b.bytes).has(n) && (!b.only || b.only.includes(n) || b.only.includes(`${n} `)));
  const rest: SoundLend[] = [];
  for (const l of lend) {
    const need = l.names.filter((n) => !plays(n));
    if (!need.length) continue;
    const files = mapBankFiles(l.from);
    const have = new Map(banks.filter((b) => files.includes(b.file)).map((b) => [b.file, b]));
    const read = await readZarMembers(source, SOUND_BANKS_PATH, files.filter((f) => !have.has(f)));
    const left: string[] = [];
    for (const n of need) {
      const file = files.find((f) => { const b = have.get(f); const bytes = b?.bytes ?? read.get(f); return !!bytes && names(f, bytes).has(n); });
      if (!file) { left.push(n); continue; }
      const own = names(file, have.get(file)?.bytes ?? read.get(file)!);
      const spelt = own.has(n) ? [...own].find((x) => x === n || x.trim() === n) ?? n : n;
      const b = have.get(file);
      if (b) { if (b.only && !b.only.includes(spelt)) b.only.push(spelt); continue; }
      const added = { file, bytes: read.get(file)!.slice(), only: [spelt] };
      banks.push(added);
      have.set(file, added);
    }
    if (left.length) rest.push({ from: l.from, names: left });
  }
  void missing;
  return rest;
}

/**
 * The most other maps' banks `borrowMissing` reads (a browser adaptation, bounding the reads): 16 for a forge layout's
 * own surfaces (the Forge's owner (crispy, OT.R112), 2026-11-20 -- `soundFromDisc` `surfacesIn` wants more: Desert Glory's own lacks took the six
 * before Broken Glass's steps were reached); six for a disc map (PR #5's import, item B3: a disc map borrows from no more
 * banks than before the PR). `surfacesIn` comes from the Forge alone (its Play and its lobby match), and it names every
 * material of the layout's hull, the base map's own included -- so in practice every Forge layout reads up to sixteen,
 * and only the Forge does.
 */
const BORROW_BANKS_MAX = 16;
const BORROW_BANKS_DISC_MAX = 6;
/** `borrowMissing`'s bound for a map: sixteen where a Forge layout's surfaces are given (`surfacesIn`, any), else six. */
export const borrowBanksMax = (surfacesIn: LayoutSurfaces | undefined): number =>
  surfacesIn && (surfacesIn.floors.length > 0 || surfacesIn.all.length > 0) ? BORROW_BANKS_MAX : BORROW_BANKS_DISC_MAX;

export async function borrowMissing(
  source: AssetSource, banks: SoundData['banks'], sets: ReadonlyMap<string, SoundSet>, wanted: ReadonlySet<string>,
  archive: string, missing: string[], max = BORROW_BANKS_DISC_MAX,
): Promise<void> {
  const have = new Set<string>();
  for (const b of banks) {
    let names: Iterable<string>;
    try { names = parseBankFile(b.bytes).names.keys(); } catch { continue; }   // named in `missing` by the params loop
    for (const n of names) { have.add(n); have.add(n.trim()); }
  }
  let need = [...wanted].filter((n) => !have.has(n) && !have.has(n.trim()));
  if (need.length === 0) return;
  const own = new Set(banks.map((b) => b.file.toUpperCase()));
  const bankOf = (set: string): string | null => {
    const m = /^(M[P]?\d+|T\d+)_(AM|FX|VC)$/.exec(set);
    return m ? `${m[1]}_${m[2]!.toLowerCase()}.bnk` : null;
  };
  const tried = new Set<string>();
  for (let guard = 0; guard < max && need.length > 0; guard++) {
    const cover = new Map<string, string[]>();
    for (const [name, set] of sets) {
      const file = bankOf(name);
      if (!file || own.has(file.toUpperCase()) || tried.has(file)) continue;
      const got = need.filter((n) => set.has(soundHash(n)) || set.has(soundHash(n.trim())));
      if (got.length > 0) cover.set(file, got);
    }
    const best = [...cover].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))[0];
    if (!best) break;
    tried.add(best[0]);
    const bytes = (await readZarMembers(source, SOUND_BANKS_PATH, [best[0]])).get(best[0]);
    if (!bytes) continue;
    const names = parseBankFile(bytes).names;
    const only = need.filter((n) => names.has(n) || names.has(`${n} `));
    if (only.length === 0) continue;
    banks.push({ file: best[0], bytes: bytes.slice(), only });
    need = need.filter((n) => !only.includes(n));
  }
  // A name with a stand-in the banks now hold is not missing: the play takes the stand-in (`soundFor`).
  const held = new Set([...have, ...banks.flatMap((b) => b.only ?? [])]);
  for (const n of need) if (!SOUND_FALLBACKS[n]?.some((f) => held.has(f))) missing.push(`${archive}: no bank holds ${n}`);
}

/**
 * `FUN_00341500`/`FUN_003416b0`'s lists: each entry's `Depth` (0..1, times 32767 for the SPU) and `Seconds` (the ramp).
 * A mission may carry the key twice (Frostfire: `IndoorReverb` 0.45 after `UiVehicles`, 0.3 before `OutdoorReverb`);
 * the reader's find (`FUN_0032f0d0`) takes the first, as `rdrGet` does [reading: its scan order was not traced].
 */
export function reverbZones(list: RdrNode | undefined): [number, number][] {
  if (!Array.isArray(list)) return [];
  return list.filter((e): e is RdrNode[] => Array.isArray(e)).map((e) => {
    const n = (k: string): number => { const v = rdrGet(e, k); return typeof v === 'string' && Number.isFinite(Number(v)) ? Number(v) : 0; };
    return [n('Depth'), n('Seconds')];
  });
}

/**
 * The banks' buffers and the decoded streams' (research 124), for the worker's transfer list: each buffer once -- a mono
 * stream's two channels are one array (`decodeVagStream`, PR #631), and a buffer named twice would make `postMessage` throw.
 */
export function soundTransferables(data: SoundData): Transferable[] {
  const streams = (data.streams ?? []).flatMap((s) => [s.sound.left.buffer as ArrayBuffer, s.sound.right.buffer as ArrayBuffer]);
  return [...data.banks.map((b) => b.bytes.buffer as ArrayBuffer), ...new Set(streams)];
}

/**
 * The name a loop is rendered and played under: the sound's name at the game's 1.0, else the name and the command's
 * volume -- Desert Glory loops `~OUTDOOR_AMB` at 1.0 outdoors and at 0.6 indoors (its mission `inside_noise`), two
 * renders, since 989snd applies a play's volume inside the voice (`(app x orig) >> 10`, clamped at 127) and not as a
 * gain after it.
 */
export function loopKey(name: string, volume = 1): string {
  return volume === 1 ? name : `${name}@${volume}`;
}

/**
 * The loops the worker renders (`renderAmbienceLoops`): each bed layer's and each emitter's sound at its volume, once
 * each; and the ladder slide's (research 305 s3.5), which `GameAudio.setLadderSlide` plays -- not an ambience loop, but a
 * page made without `inline` plays only the worker's renders. A map whose banks lack it renders nothing for it. The scope's
 * heartbeats (research 81 s18; `GameAudio.setHeartbeat`) likewise.
 */
export function ambienceLoops(data: SoundData): { key: string; name: string; volume: number }[] {
  const out: { key: string; name: string; volume: number }[] = [];
  const add = (name: string, volume: number): void => {
    const key = loopKey(name, volume);
    if (!out.some((l) => l.key === key)) out.push({ key, name, volume });
  };
  if (data.layers) { for (const l of [...data.layers.outside, ...data.layers.inside]) if (l.kind === 'loop') add(l.sound, l.volume); }
  else for (const n of [...data.beds.outside, ...data.beds.inside]) add(n, 1);
  for (const e of data.emitters) add(e.sound, e.volume ?? 1);
  for (const l of data.heldLoops ?? []) add(l.name, l.volume);   // LATER 2025 (2): the held slots' (the crane review's F1)
  add(LADDER_SLIDE_SOUND, 1);   // FUN_00550ef0's placed play at volume 1.0 (0x3f800000, D:L418417-418418)
  for (const name of HEARTBEAT_SOUNDS) add(name, 1);   // FUN_005437d0's unplaced play (vtable +0xc, D:L410236, 410250)
  return out;
}

/**
 * The map's beds and emitters rendered as loops (`renderLoop`), one per sound and volume (`loopKey`), in the worker:
 * `seconds` long with a `fade` folded in, at the play volume 0x400 x the command's volume (`FUN_002659c0`). A sound the
 * banks lack is left out; so is one whose grains start no voice (the crickets' conductors wait on a global register the
 * game sets and the viewer does not); so is a bank that will not parse (`soundFromDisc` names it in `missing`).
 */
export function renderAmbienceLoops(data: SoundData, seconds: number, fade: number, longSeconds = seconds): { name: string; sound: RenderedSound }[] {
  const banks: SoundBank[] = [];
  for (const { bytes } of data.banks) { try { banks.push(parseBankFile(bytes)); } catch { /* named in `missing` */ } }
  const caches = banks.map((b) => new SampleCache(b.vag));
  const out: { name: string; sound: RenderedSound }[] = [];
  const state = new Map<string, number>();
  // Global register 2 at the stand's height (the beds that test it take their layers from it once, not per frame).
  const globals = data.elevation && data.standHeight !== null && data.standHeight !== undefined
    ? [0, globalRegister2(data.standHeight, data.elevation)] : [];
  for (const { key, name, volume } of ambienceLoops(data)) {
    const at = banks.findIndex((b) => b.names.has(name) || b.names.has(`${name} `));
    if (at < 0) continue;
    const bank = banks[at]!, index = bank.names.get(name) ?? bank.names.get(`${name} `)!;
    const options = { state, globals, vol: Math.round(0x400 * volume) };
    const sound = (isHeartbeat(name) ? renderLoopCycle(bank, index, caches[at]!, options) : null)
      ?? renderLoopAtLeastOneVoice(bank, index, caches[at]!, seconds, fade, longSeconds, options);
    if (sound.voices > 0) out.push({ name: key, sound });
  }
  return out;
}

/** The reverb's response for the data's preset, in the worker (`reverbImpulse`: tens of milliseconds). */
export function renderReverb(data: SoundData): void {
  data.reverb.ir = data.reverb.preset ? reverbImpulse(Uint16Array.from(data.reverb.preset)) : null;
}

/** The response's buffers, for the transfer list. */
export function reverbTransferables(data: SoundData): Transferable[] {
  const ir = data.reverb.ir;
  return ir ? [ir.ll, ir.lr, ir.rl, ir.rr].map((x) => x.buffer as ArrayBuffer) : [];
}

/**
 * PLACEHOLDER (not the game's): how far over spawn A's floor the camera is taken to be when the beds are rendered with
 * global register 2 -- the standing third-person camera's height over the feet (about 25.7, `playerCamera.ts`).
 */
export const BED_CAMERA_ABOVE_FEET_PLACEHOLDER = 25;

/** The loops' buffers, for the transfer list. */
export function loopTransferables(loops: readonly { sound: RenderedSound }[]): Transferable[] {
  return loops.flatMap(({ sound: s }) => [s.left, s.right, s.sendLeft, s.sendRight]
    .filter((x): x is Float32Array => x !== null).map((x) => x.buffer as ArrayBuffer));
}
