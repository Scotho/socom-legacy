import { decodeVag, OUTPUT_RATE, parseBankFile, SOUND_DEFAULT_RANGE, soundHash, type SoundParams } from '@s2u/sound';
import type { SoundData } from '../soundData';

/**
 * A project's own sounds as the engine already plays them (phase 3 of "Forge: custom map projects and builds"; the owner,
 * 2026-11-26: "convert our imported sound into a format the engine can read already"; a browser adaptation, no
 * original): the project's `sounds/` files -- any the browser decodes -- written as ONE 989snd sound bank of the disc's own
 * layout (`@s2u/sound` `bank.ts`: the `FileAttributes` head, the `SBlk` block, its names, the VAG chunk), each sound one
 * TONE grain over its sample in SPU ADPCM (`vag.ts`, encoded here as its decoder reads), and a `sounds.rdr`-shaped entry
 * (`SoundParams`) for each. The page lends the bank to the editor's preview and to the match beside the map's own banks,
 * so a placed sound plays through the game's own sound path (`GameAudio`), unchanged.
 *
 * What the disc decides for its own sounds and a project's file does not carry is ours, each named here: the tone's
 * envelope, its range, and its pitch (a sample at the mixer's own rate, played 1:1).
 */

/** The bank's block name (`BlockName`, at most 8 characters). No disc block is named so. */
export const PROJECT_SOUND_BLOCK = 'PROJECT';
/** The bank's member name, as the match's bank list names its banks (`SoundData.banks[].file`). */
export const PROJECT_SOUND_BANK_FILE = 'PROJECT.bnk';
/** The prefix of a project sound's name: its sigil `.` (a one-shot, as the disc's `.` names are) and `P_`. */
export const PROJECT_SOUND_NAME_PREFIX = '.P_';
/** A sound name's longest (`SFXName.Name` is 16 bytes with its terminator). */
const NAME_MAX = 15;
/**
 * The tone's centre note (an adaptation): the mixer plays a tone at note 60 (`render.ts` `startTone`), and a negative
 * centre note is not the PS1 scale (`note2Pitch`), so -60 is pitch 0x1000 -- the sample at `OUTPUT_RATE`, 1:1.
 */
export const PROJECT_SOUND_CENTER_NOTE_ADAPTATION = -60;
/** The rate a project sound is resampled to: the mixer's own (`OUTPUT_RATE`), so the centre note plays it 1:1. */
export const PROJECT_SOUND_RATE = OUTPUT_RATE;
/**
 * The tone's envelope (an adaptation; SPU ADSR words as `render.ts` `Envelope` reads them): ADSR1 0x00FF -- linear attack
 * at the fastest rate, then decay at the slowest (shift 0xF: one small step, at once under the sustain level) to a
 * sustain level of 0xF (full; a fast decay would drop the level to half before it held) -- and ADSR2 0x1F0A -- a linear
 * sustain at the slowest rate (it holds at full), a linear release at shift 10 (about 40 ms from full). The sample at its
 * own level, faded when stopped.
 */
export const PROJECT_SOUND_ADSR1_ADAPTATION = 0x00ff;
export const PROJECT_SOUND_ADSR2_ADAPTATION = 0x1f0a;
/** The tone's volume and the sound's (0-127), full: the file's own level. */
export const PROJECT_SOUND_VOLUME_ADAPTATION = 127;
/**
 * A project sound's `RANGE` (an adaptation): the game's own fallback where its script names none (`@s2u/sound`
 * `SOUND_DEFAULT_RANGE`, `FUN_00342670`'s defaults, 160 to 430 units: full to 16 m, silent past 43 m).
 */
export const PROJECT_SOUND_RANGE_ADAPTATION: [number, number] = [SOUND_DEFAULT_RANGE[0], SOUND_DEFAULT_RANGE[1]];
/** The longest a project sound is kept, in seconds (an adaptation: a bank sample is an effect, not a stream). */
export const PROJECT_SOUND_SECONDS_MAX_ADAPTATION = 30;

const FILTERS: readonly (readonly [number, number])[] = [[0, 0], [60, 0], [115, -52], [98, -55], [122, -60]];

/**
 * 16-bit mono PCM as SPU ADPCM ("VAG", `vag.ts`): 28 samples a 16-byte block, each block the filter and shift whose
 * decode (the decoder's own arithmetic, run here) comes nearest its samples, the decode's history carried; the last
 * block flagged the run's end (bit 0), no loop. `decodeVag` reads it back.
 */
export function encodeVag(pcm: Int16Array): Uint8Array {
  const blocks = Math.max(1, Math.ceil(pcm.length / 28));
  const out = new Uint8Array(blocks * 16);
  let s1 = 0, s2 = 0;
  const at = (i: number): number => (i < pcm.length ? pcm[i]! : 0);
  for (let b = 0; b < blocks; b++) {
    let best: { err: number; filter: number; shift: number; nibbles: number[]; s1: number; s2: number } | null = null;
    for (let filter = 0; filter < 5; filter++) {
      const [f0, f1] = FILTERS[filter]!;
      for (let shift = 0; shift <= 12; shift++) {
        let h1 = s1, h2 = s2, err = 0;
        const nibbles: number[] = [];
        for (let i = 0; i < 28; i++) {
          const want = at(b * 28 + i);
          const predicted = Math.trunc((f0 * h1 + f1 * h2 + 32) / 64);
          const scale = 1 << (12 - shift);
          let raw = Math.round((want - predicted) / scale);
          raw = raw < -8 ? -8 : raw > 7 ? 7 : raw;
          const filtered = raw * scale + predicted;
          const v = filtered < -32768 ? -32768 : filtered > 32767 ? 32767 : filtered;
          err += (v - want) * (v - want);
          nibbles.push(raw & 0x0f);
          h2 = h1; h1 = v;
          if (best && err >= best.err) break;
        }
        if (nibbles.length === 28 && (!best || err < best.err)) best = { err, filter, shift, nibbles, s1: h1, s2: h2 };
      }
    }
    const o = b * 16;
    out[o] = (best!.filter << 4) | best!.shift;
    out[o + 1] = b === blocks - 1 ? 0x01 : 0x00;
    for (let i = 0; i < 14; i++) out[o + 2 + i] = best!.nibbles[i * 2]! | (best!.nibbles[i * 2 + 1]! << 4);
    s1 = best!.s1; s2 = best!.s2;
  }
  return out;
}

/** `snd_CalcSoundNameHash` (`bank.ts` `soundNameHash`), over the name's signed bytes. */
const nameBucket = (name: string): number => {
  const c = (i: number): number => (((name.charCodeAt(i) || 0) & 0xff) << 24) >> 24;
  return Math.abs(c(0) + c(4) + c(8) + c(12)) % 32;
};

/**
 * One sound bank of the disc's layout holding `sounds`, each one TONE grain over its VAG sample: what `parseBankFile`
 * reads (`bank.ts`'s field offsets, the names' hash buckets, each bucket's entries consecutive and ended by an empty one).
 */
export function writeSoundBank(blockName: string, sounds: readonly { name: string; vag: Uint8Array }[]): Uint8Array {
  const n = sounds.length;
  // The sample chunk: each sample at a 16-byte offset.
  const offsets: number[] = [];
  let vagSize = 0;
  for (const s of sounds) { offsets.push(vagSize); vagSize += s.vag.length; }
  const vag = new Uint8Array(vagSize);
  sounds.forEach((s, i) => vag.set(s.vag, offsets[i]!));
  // The block: head 0x40, sounds (12 each), grains (8 each), tones (24 each), names (head 0x58, entries 20 each).
  const firstSound = 0x40, firstGrain = firstSound + 12 * n, grainData = firstGrain + 8 * n, namesAt = grainData + 24 * n;
  // Names in bucket order, each bucket's run ended by an empty entry.
  const buckets = new Map<number, number[]>();
  sounds.forEach((s, i) => { const h = nameBucket(s.name); if (!buckets.has(h)) buckets.set(h, []); buckets.get(h)!.push(i); });
  const order: (number | null)[] = [];
  const bucketStart = new Array<number>(32).fill(-1);
  for (let h = 0; h < 32; h++) {
    const list = buckets.get(h);
    if (!list) continue;
    bucketStart[h] = order.length;
    order.push(...list, null);
  }
  const tableAt = 0x58;                                         // from the names' head
  const blockSize = namesAt + tableAt + 20 * Math.max(1, order.length);
  const block = new Uint8Array(blockSize);
  const v = new DataView(block.buffer);
  v.setUint32(0x00, 0x6b6c4253, true);                          // "SBlk"
  v.setUint32(0x04, 3, true);                                   // version 3
  v.setUint32(0x08, 0x104, true);                               // flags: BLOCK_HAS_NAMES (and the disc's 0x4)
  block.set([0x50, 0x52, 0x4a, 0x54], 0x0c);                    // BlockID "PRJT"
  v.setInt16(0x16, n, true);                                    // NumSounds
  v.setInt16(0x18, n, true);                                    // NumGrains
  v.setInt16(0x1a, n, true);                                    // NumVAGs
  v.setUint32(0x1c, firstSound, true);
  v.setUint32(0x20, firstGrain, true);
  v.setUint32(0x24, 0, true);                                   // VagsInSR
  v.setUint32(0x28, vagSize, true);                             // VagDataSize
  v.setUint32(0x2c, vagSize, true);                             // SRAMAllocSize
  v.setUint32(0x34, grainData, true);
  v.setUint32(0x38, namesAt, true);
  sounds.forEach((_, i) => {
    const so = firstSound + 12 * i;
    block[so] = PROJECT_SOUND_VOLUME_ADAPTATION;                // Vol
    block[so + 1] = 0;                                          // VolGroup
    v.setInt16(so + 2, 0, true);                                // Pan
    block[so + 4] = 1;                                          // NumGrains
    block[so + 5] = 0;                                          // InstanceLimit
    v.setUint16(so + 6, 0, true);                               // Flags
    v.setInt32(so + 8, 8 * i, true);                            // FirstGrain: byte offset into the grain array
    const go = firstGrain + 8 * i;
    v.setUint32(go, (1 << 24) | (24 * i), true);                // TONE, its tone at 24 x i in the grain-data pool
    v.setInt32(go + 4, 0, true);                                // Delay
    const to = grainData + 24 * i;
    block[to] = 0;                                              // Priority
    block[to + 1] = PROJECT_SOUND_VOLUME_ADAPTATION;            // Vol
    block[to + 2] = PROJECT_SOUND_CENTER_NOTE_ADAPTATION & 0xff;// CenterNote
    block[to + 3] = 0;                                          // CenterFine
    v.setInt16(to + 4, 0, true);                                // Pan
    block[to + 6] = 0; block[to + 7] = 127;                     // MapLow, MapHigh
    block[to + 8] = 0; block[to + 9] = 0;                       // PBLow, PBHigh
    v.setUint16(to + 10, PROJECT_SOUND_ADSR1_ADAPTATION, true);
    v.setUint16(to + 12, PROJECT_SOUND_ADSR2_ADAPTATION, true);
    v.setUint16(to + 14, 0, true);                              // Flags: no reverb send, dry
    v.setUint32(to + 16, offsets[i]!, true);                    // VAGInSR
  });
  // The names: BlockName[8], SFXNameTableOffset (from BlockName), three empty tables, 32 bucket starts.
  const name8 = blockName.slice(0, 8);
  for (let i = 0; i < name8.length; i++) block[namesAt + i] = name8.charCodeAt(i) & 0x7f;
  v.setUint32(namesAt + 8, tableAt, true);
  for (let h = 0; h < 32; h++) v.setInt16(namesAt + 0x18 + 2 * h, bucketStart[h]!, true);
  order.forEach((idx, e) => {
    if (idx === null) return;                                   // the bucket's end: an empty entry
    const o = namesAt + tableAt + 20 * e;
    const name = sounds[idx]!.name;
    for (let i = 0; i < name.length; i++) block[o + i] = name.charCodeAt(i) & 0x7f;
    v.setInt16(o + 16, idx, true);
  });
  // The file: FileAttributes (type 3, two chunks: the block, then the samples).
  const head = 24;
  const file = new Uint8Array(head + blockSize + vagSize);
  const f = new DataView(file.buffer);
  f.setUint32(0, 3, true); f.setUint32(4, 2, true);
  f.setUint32(8, head, true); f.setUint32(12, blockSize, true);
  f.setUint32(16, head + blockSize, true); f.setUint32(20, vagSize, true);
  file.set(block, head);
  file.set(vag, head + blockSize);
  return file;
}

/**
 * Each project sound file's name in the bank, by file: `.P_` and its stem in upper case, `A-Z 0-9 _` only, cut to fit
 * (`NAME_MAX`), a number added where two would meet. Files in name order, so the same files give the same names.
 */
export function projectSoundNames(files: readonly string[]): Map<string, string> {
  const out = new Map<string, string>(), taken = new Set<string>();
  for (const file of [...files].sort()) {
    const stem = file.replace(/\.[^.]*$/, '').toUpperCase().replace(/[^A-Z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'SOUND';
    const room = NAME_MAX - PROJECT_SOUND_NAME_PREFIX.length;
    // Cut to the room, never ending in `_` (the file's stem read back drops a trailing one: the name would not come back).
    const cut = (n: number): string => stem.slice(0, n).replace(/_+$/, '') || 'SOUND';
    let name = `${PROJECT_SOUND_NAME_PREFIX}${cut(room)}`;
    for (let k = 2; taken.has(name); k++) name = `${PROJECT_SOUND_NAME_PREFIX}${cut(room - String(k).length - 1)}_${k}`;
    taken.add(name);
    out.set(file, name);
  }
  return out;
}

/** A project sound's script entry (`SoundParams`): a one-shot at the game's fallback range, its own volume. */
export const projectSoundParams = (name: string): SoundParams => ({
  hash: soundHash(name), oneShot: true, ambient: false, doppler: false, range: [...PROJECT_SOUND_RANGE_ADAPTATION], volume: null, med: false, far: false,
});

/** Float samples (-1..1, any channel count mixed down) as 16-bit mono. */
export function pcm16(channels: readonly Float32Array[]): Int16Array {
  const length = channels[0]?.length ?? 0;
  const out = new Int16Array(length);
  for (let i = 0; i < length; i++) {
    let s = 0;
    for (const c of channels) s += c[i]!;
    s /= Math.max(1, channels.length);
    out[i] = Math.max(-32768, Math.min(32767, Math.round(s * 32767)));
  }
  return out;
}

/** A sound file decoded by the browser and resampled to `PROJECT_SOUND_RATE`, as 16-bit mono; null when it does not decode. */
export async function decodeSoundFile(bytes: Uint8Array): Promise<Int16Array | null> {
  try {
    const Offline = (globalThis as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext;
    if (!Offline) return null;
    const probe = new Offline(1, 1, PROJECT_SOUND_RATE);
    const buffer = await probe.decodeAudioData(bytes.slice().buffer);
    const seconds = Math.min(buffer.duration, PROJECT_SOUND_SECONDS_MAX_ADAPTATION);
    const ctx = new Offline(1, Math.max(1, Math.ceil(seconds * PROJECT_SOUND_RATE)), PROJECT_SOUND_RATE);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);                               // the context's one channel: the browser mixes down
    src.start();
    const rendered = await ctx.startRendering();
    return pcm16([rendered.getChannelData(0)]);
  } catch { return null; }
}

export interface ProjectSoundBank {
  /** The bank's bytes (`PROJECT_SOUND_BANK_FILE`), or null with no sound that decodes. */
  bytes: Uint8Array | null;
  /** Each file's sound name in the bank. */
  names: Map<string, string>;
  /** Each sound's script entry, by its name. */
  params: [string, SoundParams][];
  /** The files that would not decode. */
  failed: string[];
}

/** The project's sound files as one bank (`writeSoundBank`) and their entries. */
export async function projectSoundBank(files: readonly { file: string; bytes: Uint8Array }[]): Promise<ProjectSoundBank> {
  const names = projectSoundNames(files.map((f) => f.file));
  const sounds: { name: string; vag: Uint8Array }[] = [];
  const failed: string[] = [];
  for (const f of [...files].sort((a, b) => (a.file < b.file ? -1 : 1))) {
    const pcm = await decodeSoundFile(f.bytes);
    if (!pcm) { failed.push(f.file); continue; }
    sounds.push({ name: names.get(f.file)!, vag: encodeVag(pcm) });
  }
  return {
    bytes: sounds.length ? writeSoundBank(PROJECT_SOUND_BLOCK, sounds) : null,
    names: new Map([...names].filter(([file]) => !failed.includes(file))),
    params: sounds.map((s) => [s.name, projectSoundParams(s.name)]),
    failed,
  };
}

/** The decoder reading a written sample back (for a caller's own check). */
export const decodeProjectSample = (vag: Uint8Array): Int16Array => decodeVag(vag).pcm;

/** A written bank's sound names and their entries (`projectSoundParams`): what a built map's bank carries back. */
export function projectBankParams(bytes: Uint8Array): [string, SoundParams][] {
  try { return [...parseBankFile(bytes).names.keys()].map((name) => [name, projectSoundParams(name)]); } catch { return []; }
}

/**
 * The editor's preview of a project sound (`./previewAssets` `playAmbientSounds`' `data`): the bank alone as a map's sound
 * data -- no materials, weapons, beds, emitters or reverb -- so `GameAudio` plays it as it plays a map's.
 */
export function projectSoundData(bytes: Uint8Array, params: [string, SoundParams][]): SoundData {
  return {
    archive: PROJECT_SOUND_BLOCK, banks: [{ file: PROJECT_SOUND_BANK_FILE, bytes: bytes.slice() }], materials: [], params: [...params], weapons: [],
    callbacks: [], defaultMaterial: 0, beds: { outside: [], inside: [] }, emitters: [], reverb: { preset: null, indoor: [], outdoor: [] }, missing: [],
  };
}

/**
 * What a build ships of the project's sounds (the pack contract's open formats, `@s2u/creator-contracts` `packs.ts`
 * `ROLE_TYPES`: an audio member is `.ogg` or `.wav`, never a bank): each as the converter's own input -- 16-bit mono PCM at
 * `PROJECT_SOUND_RATE` in a WAV -- named so its sound's name comes back the same (`shippedSoundFile`), and their list
 * (`PROJECT_SOUND_LIST`). A built map converts them to the bank as it opens (`projectSoundBank`), the encoder's output
 * the same on every page.
 */
export const PROJECT_SOUND_LIST = 'sounds/sounds.json' as const;
/**
 * A built map's own sounds as the project's bank (the Forge's owner (crispy, OT.R112), 2026-12-17: custom sounds played in the Forge "but not in
 * the test room"): its pack's WAVs (`PROJECT_SOUND_LIST`, the build's list of `sounds/<file>`) converted as an open
 * project's are, by `make` (`projectSoundBank`). One reader for every place a built map plays -- the Forge's match
 * (`./page` `projectSoundsForMatch`) and the test room (`../testroomContent`). Null with no list, no listed file that
 * reads, or a bank that holds no sound.
 */
export async function builtProjectSounds(member: (path: string) => Uint8Array | null | undefined | Promise<Uint8Array | null | undefined>,
  make: (files: readonly { file: string; bytes: Uint8Array }[]) => Promise<ProjectSoundBank> = projectSoundBank): Promise<{ bytes: Uint8Array; params: ProjectSoundBank['params'] } | null> {
  const read = async (path: string): Promise<Uint8Array | null> => (await Promise.resolve(member(path)).catch(() => null)) ?? null;
  const listed = await read(PROJECT_SOUND_LIST);
  let files: string[] = [];
  try { files = listed ? (((JSON.parse(new TextDecoder().decode(listed)) as { files?: unknown }).files as unknown[]) ?? []).filter((f): f is string => typeof f === 'string') : []; } catch { files = []; }
  const got: { file: string; bytes: Uint8Array }[] = [];
  for (const file of files) { const bytes = await read(`sounds/${file}`); if (bytes) got.push({ file, bytes }); }
  if (!got.length) return null;
  const bank = await make(got);
  return bank.bytes ? { bytes: bank.bytes, params: bank.params } : null;
}

/** A sound's shipped file: its name less `PROJECT_SOUND_NAME_PREFIX`, `.wav` -- `projectSoundNames` gives the name back. */
export const shippedSoundFile = (name: string): string => `${name.slice(PROJECT_SOUND_NAME_PREFIX.length)}.wav`;

/** 16-bit mono PCM as a WAV file (RIFF, PCM format 1). */
export function wavOf(pcm: Int16Array, rate: number = PROJECT_SOUND_RATE): Uint8Array {
  const data = pcm.length * 2;
  const out = new Uint8Array(44 + data);
  const v = new DataView(out.buffer);
  const tag = (at: number, t: string): void => { for (let i = 0; i < 4; i++) out[at + i] = t.charCodeAt(i); };
  tag(0, 'RIFF'); v.setUint32(4, 36 + data, true); tag(8, 'WAVE');
  tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  tag(36, 'data'); v.setUint32(40, data, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, pcm[i]!, true);
  return out;
}
