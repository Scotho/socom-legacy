// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { RenderedSound } from '@s2u/sound';
import { GameAudio, type AudioOut } from '../src/audio';
import { mountSound, silentOut } from '../src/matchSound';
import type { SoundData } from '../src/soundData';

/**
 * Codex C85's radio finding (lane SUJO-FINISH's second builder; SIMULATION track, GUARDED: what players hear). A world
 * program's SOUND of a stream (a `^` name: the breach radios' `radio_inbound` and `radio_completion` voices,
 * `^PO_0268`..) reaches both full pages' audio through one dispatch, `mountSound`'s `sceneSound` (`./main` and
 * `./matchMount` both hand the world's sound hook to it; the Xbox lightweight page has its own, the same rule since
 * XP-LITE-KEPT: `xboxLiteSceneRadio.test.ts`). End to end on MP61's disc data: `sceneRadio.devdisc.test.ts`. The load decodes those streams (`./soundData`), but the
 * dispatch searched the banks alone (`GameAudio.play`) and fell back to the stream player only for a Forge-lent
 * stream, so on an ordinary map the radio's chosen voice was dropped. Driven here to the audio layer's own stream
 * start (`AudioOut.playStream`), on an ordinary map's data (no lent streams).
 */

const tone = (): RenderedSound => {
  const left = new Float32Array(100).fill(0.25);
  return { left, right: left.slice(), sendLeft: null, sendRight: null, sampleRate: 22050, voices: 1, samples: [], peak: 0.25 };
};
const data = (): SoundData => ({
  archive: 'MP61', banks: [], materials: [], params: [], weapons: [], callbacks: [], defaultMaterial: 0,
  beds: { outside: [], inside: [] }, emitters: [], reverb: { preset: null, indoor: [], outdoor: [] }, missing: [],
  streams: [{ name: '^PO_0270', file: 'PO_0270.VAG', sound: tone(), group: 2 }],
}) as unknown as SoundData;

function page() {
  const started: string[] = [];
  const base = silentOut();
  const out: AudioOut = { ...base, unlocked: true, playStream: vi.fn(() => { started.push('stream'); }) } as unknown as AudioOut;
  const audio = new GameAudio(out, () => 0.5, { inline: true, now: () => 1 });
  const sound = mountSound({
    audio,
    walk: { mode: () => 'walk', drawnFeet: () => [1, 2, 3], posture: () => 'stand', stance: () => 'stand', grid: () => null },
    fly: { groundWish: () => ({ forward: 1, right: 0, boost: false }) },
    loadouts: { type: () => 1 }, side: () => 'seal',
    seat: () => ({ id: 1, role: 'player', team: 'seal' }),
    others: () => ({ teamOf: () => 'seal', playerType: () => 1, feet: () => [5, 6, 7] }) as never,
    screenUp: () => false,
  });
  sound.setData(data());
  return { sound, audio, started, out };
}

describe('a world program\'s stream SOUND sounds on the page (Codex C85, the radio)', () => {
  it('the radio\'s voice, a `^` stream on an ordinary map (no lent streams), reaches the audio layer\'s stream start', () => {
    const p = page();
    const streams = vi.spyOn(p.audio, 'playStream');
    p.sound.sceneSound('^PO_0270', [611.5, 113.6, 452.1], 1);
    expect(streams).toHaveBeenCalledWith('^PO_0270', [611.5, 113.6, 452.1]);
    expect(p.started).toEqual(['stream']);
  });

  it('a bank sound still goes to the banks, and a `^` name no stream holds is dropped as unknown, not thrown', () => {
    const p = page();
    const streams = vi.spyOn(p.audio, 'playStream'), bank = vi.spyOn(p.audio, 'play');
    p.sound.sceneSound('.WOOD_DEBRIS', null, 1);
    expect(bank).toHaveBeenCalledWith('.WOOD_DEBRIS', null, 'play', 1);
    expect(streams).not.toHaveBeenCalled();
    p.sound.sceneSound('^PO_9999', null, 1);
    expect(p.started).toEqual([]);
  });
});
