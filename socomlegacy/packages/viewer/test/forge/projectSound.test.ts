import { describe, expect, it } from 'vitest';
import { bankTone, decodeVag, Envelope, note2Pitch, parseBankFile, renderSound, SampleCache, soundHash } from '@s2u/sound';
import {
  encodeVag, PROJECT_SOUND_ADSR1_ADAPTATION, PROJECT_SOUND_ADSR2_ADAPTATION, PROJECT_SOUND_BLOCK, PROJECT_SOUND_CENTER_NOTE_ADAPTATION, PROJECT_SOUND_RATE,
  projectSoundNames, projectSoundParams, shippedSoundFile, wavOf, writeSoundBank,
} from '../../src/forge/projectSound';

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
