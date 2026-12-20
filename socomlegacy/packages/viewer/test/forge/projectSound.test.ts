import { describe, expect, it } from 'vitest';
import { bankTone, decodeVag, Envelope, note2Pitch, parseBankFile, renderSound, SampleCache, soundHash } from '@s2u/sound';
import {
  encodeVag, PROJECT_SOUND_ADSR1_ADAPTATION, PROJECT_SOUND_ADSR2_ADAPTATION, PROJECT_SOUND_BLOCK, PROJECT_SOUND_CENTER_NOTE_ADAPTATION, PROJECT_SOUND_RATE,
  convertLegacySounds, projectSoundBankOf, projectSoundNames, projectSoundParams, projectSoundPath, shippedSoundFile, soundForgeAsset, soundSampleOf, soundWavOf,
  wavOf, writeSoundBank, PROJECT_SOUND_OPUS_BITRATE_ADAPTATION, soundAudioOf, soundPcmOf,
} from '../../src/forge/projectSound';
import { readOggOpus, type OpusStream } from '../../src/forge/opusOgg';
import { readForgeAsset, sha256Hex, writeForgeAsset, type ForgeAsset } from '@s2u/creator-contracts';
import { projectAssets } from '../../src/forge/projectAssets';

/**
 * Phase 3 of "Forge: custom map projects and builds" (a browser adaptation, no original): a project's sound converted
 * into what the engine already plays -- a 989snd bank of the disc's layout over SPU ADPCM -- read back by the repo's own
 * readers (`@s2u/sound` `parseBankFile`, `decodeVag`, `renderSound`). No disc read.
 */

const tone = (hz: number, n: number): Int16Array => Int16Array.from({ length: n }, (_, i) => Math.round(12000 * Math.sin((2 * Math.PI * hz * i) / PROJECT_SOUND_RATE)));
const snr = (a: Int16Array, b: Int16Array): number => {
  let e = 0, p = 0;
  for (let i = 0; i < a.length; i++) { e += (b[i]! - a[i]!) ** 2; p += a[i]! ** 2; }
  return 10 * Math.log10(p / e);
};

describe('a project sound as an engine bank', () => {
  it('encodes PCM to VAG that the engine\'s decoder reads back close to the source', () => {
    const pcm = tone(440, 4800);
    const back = decodeVag(encodeVag(pcm)).pcm;
    expect(back.length).toBeGreaterThanOrEqual(pcm.length);
    expect(snr(pcm, back)).toBeGreaterThan(30);
  });

  it('writes a bank the bank reader takes: every name found, one tone each over its own sample', () => {
    const a = tone(440, 9600), b = tone(660, 4000);
    const bytes = writeSoundBank(PROJECT_SOUND_BLOCK, [{ name: '.P_ALARM', vag: encodeVag(a) }, { name: '.P_TONE', vag: encodeVag(b) }]);
    const bank = parseBankFile(bytes);
    expect(bank.name).toBe(PROJECT_SOUND_BLOCK);
    expect([...bank.names.entries()].sort()).toEqual([['.P_ALARM', 0], ['.P_TONE', 1]]);
    for (const [name, src] of [['.P_ALARM', a], ['.P_TONE', b]] as const) {
      const sound = bank.sounds[bank.names.get(name)!]!;
      expect(sound.grains).toHaveLength(1);
      const t = bankTone(bank, sound.grains[0]!)!;
      expect(t.centerNote).toBe(PROJECT_SOUND_CENTER_NOTE_ADAPTATION);
      expect(snr(src, decodeVag(bank.vag, t.sampleOffset).pcm)).toBeGreaterThan(30);
    }
  });

  it('plays 1:1 at the mixer\'s rate and holds at full level', () => {
    expect(note2Pitch(PROJECT_SOUND_CENTER_NOTE_ADAPTATION, 0, 60, 0)).toBe(4096);
    const env = new Envelope(PROJECT_SOUND_ADSR1_ADAPTATION, PROJECT_SOUND_ADSR2_ADAPTATION);
    for (let i = 0; i < PROJECT_SOUND_RATE; i++) env.tick();
    expect(env.level).toBe(0x7fff);
    const bank = parseBankFile(writeSoundBank(PROJECT_SOUND_BLOCK, [{ name: '.P_ONE', vag: encodeVag(tone(440, PROJECT_SOUND_RATE)) }]));
    const r = renderSound(bank, 0, new SampleCache(bank.vag));
    expect(Math.abs(r.left.length / r.sampleRate - 1)).toBeLessThan(0.01);
    expect(r.peak).toBeGreaterThan(0);
  });

  it('names each file once, within the name\'s 15 characters, and the shipped file gives the name back', () => {
    const names = projectSoundNames(['alarm beeps.wav', 'a-very-long-sound-file-name.wav', 'a-very-long-sound-file-name2.ogg']);
    for (const n of names.values()) { expect(n.length).toBeLessThanOrEqual(15); expect(n.startsWith('.P_')).toBe(true); }
    expect(new Set(names.values()).size).toBe(3);
    for (const n of names.values()) expect(projectSoundNames([shippedSoundFile(n)]).get(shippedSoundFile(n))).toBe(n);
    expect(projectSoundParams('.P_X').hash).toBe(soundHash('.P_X'));
  });

  it('writes the shipped WAV as 16-bit mono PCM at the mixer\'s rate', () => {
    const wav = wavOf(tone(440, 100));
    const v = new DataView(wav.buffer);
    expect(new TextDecoder().decode(wav.subarray(0, 4))).toBe('RIFF');
    expect([v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true), v.getUint32(40, true)]).toEqual([1, PROJECT_SOUND_RATE, 16, 200]);
  });
});

/**
 * The Forge's owner (crispy, OT.R112), 2026-12-19: "All assets we import must save as a .forgeasset file", and of a sound's
 * payload: "Use Opus". A project sound is `sounds/<name>.forgeasset`: its audio Opus in Ogg (64 kbps, mono, at the
 * mixer's rate), decoded once an open into the PS2 sample its bank plays. The browser's encoder and decoder are stood in
 * for here (node has neither): a packet carries its frame's samples as they are. No disc read.
 */
describe('a project sound as a .forgeasset', () => {
  const read = (b: Uint8Array): ForgeAsset => { const r = readForgeAsset(b); if (Array.isArray(r)) throw new Error(r[0]!.text); return r; };
  const source = { file: 'Alarm Beeps.WAV', size: 99, sha256: 'c'.repeat(64) };
  /** A stand-in Opus encoder: 20 ms packets (a CELT one-frame head byte), each its frame's 16-bit samples, padded. */
  const encode = async (pcm: Int16Array): Promise<OpusStream> => {
    const packets: OpusStream['packets'] = [];
    for (let at = 0; at < pcm.length; at += 960) {
      const frame = new Int16Array(960);
      frame.set(pcm.subarray(at, at + 960));
      const data = new Uint8Array(1 + 1920);
      data[0] = 31 << 3;
      data.set(new Uint8Array(frame.buffer), 1);
      packets.push({ data, samples: 960 });
    }
    return { head: { channels: 1, preSkip: 312, inputRate: PROJECT_SOUND_RATE }, packets };
  };
  /** Its decoder: the packets' samples joined, past the pre-skip's silence (a real decoder's own), to the stream's end. */
  const decode = async (ogg: Uint8Array): Promise<Int16Array | null> => {
    const r = readOggOpus(ogg);
    if (!r) return null;
    const all = r.packets.map((p) => new Int16Array(p.slice(1).buffer));
    const joined = new Int16Array(all.reduce((n, a) => n + a.length, 0));
    let o = 0;
    for (const a of all) { joined.set(a, o); o += a.length; }
    return joined.slice(0, r.granule - r.head.preSkip);
  };
  const none = async (): Promise<null> => null;

  it('names its file after the sound: sounds/<name>.forgeasset', () => {
    expect(projectSoundPath('alarm.wav')).toBe('sounds/alarm.forgeasset');
  });

  it('keeps its audio as Opus in Ogg, its rate, channels, length, bit rate and the file it came from', async () => {
    const pcm = tone(440, 4800);
    const a = read((await soundForgeAsset({ name: 'alarm.wav', pcm, source, encode }))!);
    expect(a.kind).toBe('sound');
    expect(a.kindVersion).toBe(2);
    expect(a.name).toBe('alarm.wav');
    expect(a.data).toEqual({ codec: 'opus', rate: PROJECT_SOUND_RATE, channels: 1, samples: 4800, bitrate: PROJECT_SOUND_OPUS_BITRATE_ADAPTATION });
    expect(a.source).toEqual(source);
    expect(a.blobs.map((b) => [b.name, b.type])).toEqual([['audio', 'audio/ogg']]);
    const ogg = readOggOpus(soundAudioOf(a)!)!;
    expect(ogg.head.preSkip).toBe(312);
    expect(ogg.granule).toBe(312 + 4800);
  });

  it('is not made where the browser cannot encode Opus', async () => {
    expect(await soundForgeAsset({ name: 'alarm.wav', pcm: tone(440, 100), encode: none })).toBeNull();
  });

  it('gives back its samples, the bank\'s PS2 sample made from them, and the build\'s WAV', async () => {
    const pcm = tone(440, 1000);
    const a = read((await soundForgeAsset({ name: 'alarm.wav', pcm, encode }))!);
    expect([...(await soundPcmOf(a, decode))!]).toEqual([...pcm]);
    expect([...(await soundSampleOf(a, decode))!]).toEqual([...encodeVag(pcm)]);
    const wav = (await soundWavOf(a, decode))!;
    expect(new DataView(wav.buffer).getUint32(40, true)).toBe(2000);
    expect([...new Int16Array(wav.slice(44).buffer)]).toEqual([...pcm]);
  });

  it('joins a bank from the samples, the same bank the files made', () => {
    const a = tone(440, 9600), b = tone(660, 4000);
    const bank = projectSoundBankOf([{ file: 'tone.wav', vag: encodeVag(b) }, { file: 'alarm.wav', vag: encodeVag(a) }]);
    const names = projectSoundNames(['alarm.wav', 'tone.wav']);
    expect([...bank.names]).toEqual([...names]);
    expect(bank.params.map(([n]) => n)).toEqual([names.get('alarm.wav'), names.get('tone.wav')]);
    expect([...bank.bytes!]).toEqual([...writeSoundBank(PROJECT_SOUND_BLOCK, [{ name: names.get('alarm.wav')!, vag: encodeVag(a) }, { name: names.get('tone.wav')!, vag: encodeVag(b) }])]);
    expect(projectSoundBankOf([]).bytes).toBeNull();
  });

  it("is listed by the project's assets", async () => {
    const p = await projectAssets([{ path: projectSoundPath('alarm.wav'), bytes: (await soundForgeAsset({ name: 'alarm.wav', pcm: tone(440, 280), encode }))! }]);
    expect(p.sounds).toEqual(['alarm.wav']);
    expect(p.sound('alarm.wav')!.kindVersion).toBe(2);
    expect(p.sound('nope.wav')).toBeNull();
  });

  it("converts an older project's loose sound files and its PS2-sample sounds on open, keeping any that will not convert", async () => {
    const pcm = tone(440, 280);
    const fileDecode = async (b: Uint8Array): Promise<Int16Array | null> => (b[0] === 1 ? pcm : null);
    const v1 = await writeForgeAsset({ kind: 'sound', kindVersion: 1, name: 'old.wav', source, data: { rate: PROJECT_SOUND_RATE, samples: 280 }, blobs: [{ name: 'sample', type: 'audio/x-vag', bytes: encodeVag(pcm) }] });
    const r = await convertLegacySounds([
      { path: 'sounds/alarm.wav', bytes: new Uint8Array([1, 2]) },
      { path: 'sounds/odd.ogg', bytes: new Uint8Array([2]) },
      { path: 'sounds/old.wav.forgeasset', bytes: v1 },
      { path: 'textures/a.png.forgeasset', bytes: new Uint8Array([3]) },
    ], fileDecode, encode);
    expect(r.converted.sort()).toEqual(['alarm.wav', 'old.wav']);
    expect(r.failed).toEqual(['odd.ogg']);
    expect(r.files.map((f) => f.path).sort()).toEqual(['sounds/alarm.forgeasset', 'sounds/odd.ogg', 'sounds/old.forgeasset', 'textures/a.png.forgeasset']);
    const a = read(r.files.find((f) => f.path === 'sounds/alarm.forgeasset')!.bytes);
    expect(a.source).toEqual({ file: 'alarm.wav', size: 2, sha256: await sha256Hex(new Uint8Array([1, 2])) });
    const old = read(r.files.find((f) => f.path === projectSoundPath('old.wav'))!.bytes);
    expect(old.kindVersion).toBe(2);
    expect(old.source).toEqual(source);
    expect((await soundPcmOf(old, decode))!.length).toBe(280);
  });

  it('keeps a PS2-sample sound as it is where the browser cannot encode Opus, and still reads it', async () => {
    const pcm = tone(440, 280);
    const v1 = await writeForgeAsset({ kind: 'sound', kindVersion: 1, name: 'old.wav', data: { rate: PROJECT_SOUND_RATE, samples: 280 }, blobs: [{ name: 'sample', type: 'audio/x-vag', bytes: encodeVag(pcm) }] });
    const r = await convertLegacySounds([{ path: projectSoundPath('old.wav'), bytes: v1 }], fileDecodeNone, none);
    expect(r.failed).toEqual(['old.wav']);
    expect([...r.files[0]!.bytes]).toEqual([...v1]);
    expect((await soundSampleOf(read(v1)))!.length).toBe(encodeVag(pcm).length);
  });
});
const fileDecodeNone = async (): Promise<null> => null;
