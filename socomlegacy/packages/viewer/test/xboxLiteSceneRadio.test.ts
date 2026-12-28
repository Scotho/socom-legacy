// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { RenderedSound } from '@s2u/sound';
import { GameAudio, type AudioOut } from '../src/audio';
import type { FlyCamera } from '../src/camera';
import { mountSound, silentOut } from '../src/matchSound';
import type { SoundData } from '../src/soundData';
import type { WalkMode } from '../src/walk';
import { walkingSound } from '../src/xboxPrototype/sound';

/**
 * XP-LITE-KEPT (2), the radio's voice on the Xbox lightweight page (the main controller's R2685 (3); research 174
 * s10.13's "NOT the Xbox lightweight page"; SIMULATION track, GUARDED: what players hear). A world program's SOUND of a
 * name the map's stream table holds -- the breach radios' `^PO_02xx` voices at `radio_static` -- streams on both full
 * pages (`../src/matchSound` `sceneSound`, Codex C85; `sceneStreamDispatch.test.ts`); the Lite page's own `sceneSound`
 * (`../src/xboxPrototype/sound`) searched the banks alone and dropped it. Both pages are driven here over the same
 * `GameAudio` construction (`sceneStreamDispatch.test.ts`'s) on an ordinary map's data, and compared call for call.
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

function audio() {
  const started: string[] = [];
  const out: AudioOut = { ...silentOut(), unlocked: true, playStream: vi.fn(() => { started.push('stream'); }) } as unknown as AudioOut;
  return { game: new GameAudio(out, () => 0.5, { inline: true, now: () => 1 }), started };
}
/** The Lite page's sound (`walkingSound`, no worker: the plays render at their call). */
function lite() {
  const a = audio();
  const walk = { mode: () => 'walk', drawnFeet: () => [1, 2, 3], posture: () => 'stand', grid: () => null, gridOfGround: () => null } as unknown as WalkMode;
  const sound = walkingSound(a.game, walk, { groundWish: () => ({ forward: 1, right: 0, boost: false }) } as unknown as FlyCamera, null);
  sound.setData(data());
  return { sound, ...a };
}
/** The full page's (`mountSound`, as `sceneStreamDispatch.test.ts` mounts it). */
function full() {
  const a = audio();
  const sound = mountSound({
    audio: a.game,
    walk: { mode: () => 'walk', drawnFeet: () => [1, 2, 3], posture: () => 'stand', stance: () => 'stand', grid: () => null },
    fly: { groundWish: () => ({ forward: 1, right: 0, boost: false }) },
    loadouts: { type: () => 1 }, side: () => 'seal',
    seat: () => ({ id: 1, role: 'player', team: 'seal' }),
    others: () => ({ teamOf: () => 'seal', playerType: () => 1, feet: () => [5, 6, 7] }) as never,
    screenUp: () => false,
  });
  sound.setData(data());
  return { sound, ...a };
}

describe('XP-LITE-KEPT (2): the radio\'s voice on the Lite page, as on the full pages', () => {
  it('a `^` stream on an ordinary map reaches the same stream start the full page\'s does, not the banks', () => {
    const l = lite(), f = full(), at: [number, number, number] = [611.5, 113.6, 452.1];
    const liteStream = vi.spyOn(l.game, 'playStream'), fullStream = vi.spyOn(f.game, 'playStream');
    const liteBank = vi.spyOn(l.game, 'play'), fullBank = vi.spyOn(f.game, 'play');
    l.sound.sceneSound('^PO_0270', at, 1); f.sound.sceneSound('^PO_0270', at, 1);
    expect(fullStream).toHaveBeenCalledWith('^PO_0270', at);
    expect(liteStream.mock.calls).toEqual(fullStream.mock.calls);
    expect(l.started).toEqual(['stream']); expect(l.started).toEqual(f.started);
    expect(liteBank.mock.calls).toEqual(fullBank.mock.calls);   // neither searched the banks for it
  });

  it('a bank sound goes to the banks on both pages; under a round screen the Lite page plays neither (OBF-31)', () => {
    const l = lite(), f = full();
    const liteStream = vi.spyOn(l.game, 'playStream'), liteBank = vi.spyOn(l.game, 'play'), fullBank = vi.spyOn(f.game, 'play');
    l.sound.sceneSound('.WOOD_DEBRIS', null, 1); f.sound.sceneSound('.WOOD_DEBRIS', null, 1);
    expect(liteBank.mock.calls).toEqual(fullBank.mock.calls);
    expect(liteBank).toHaveBeenCalledWith('.WOOD_DEBRIS', null, 'play', 1);
    l.sound.screen(true);
    l.sound.sceneSound('^PO_0270', null, 1); l.sound.sceneSound('.WOOD_DEBRIS', null, 1);
    expect(liteStream).not.toHaveBeenCalled(); expect(liteBank).toHaveBeenCalledTimes(1); expect(l.started).toEqual([]);
  });
});
