// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { GameAudio, type AudioOut } from '../src/audio';
import type { LoadedMap } from '../src/loadMap';
import { buildPageWorld } from '../src/matchWorld';
import { mountSound, silentOut } from '../src/matchSound';
import { simMapFromBytes } from '../src/simMap';
import { soundFromDisc } from '../src/soundData';
import { GameplayAudioSource } from '../../../tools/gameplayAudioSource';

/**
 * Codex C85, the radio, end to end on the disc (the delta review's item 9; lane SUJO-FINISH's second builder; SIMULATION
 * track, GUARDED; research 174 s10.13). MP61 Whiskey's call played as the room's `action` event plays it on a page: the
 * match page's world (`buildPageWorld`) runs `airstrike_v1` as a presentation run; 5 s on, `radio_inbound`'s SOUND
 * (`^PO_0268`, flag 2: on the node `radio_static`) reaches the world's sound hook, which both full pages hand to
 * `mountSound`'s `sceneSound` (`./main`, `./matchMount`); a name the map's stream table holds streams (R124.3,
 * `FUN_00342240` D:L241797-241904), so `GameAudio.playStream` starts it on the output once, placed. The page's own draw
 * (`presentationRandom`) is held at 0.1: the first line. The Xbox lightweight page (`xboxPrototype/sound.ts`) streams such
 * a name too since XP-LITE-KEPT (`xboxLiteSceneRadio.test.ts`); it is not driven on the disc's data here.
 */
const DISC = process.env.SOCOM_DISC;
const SUJO = DISC ? join(DISC, 'RUN/MP61.ZDB') : '';
const here = !!SUJO && existsSync(SUJO);

/** The parts `mountSound` reads, at rest: a walking SEAL with no other player near. */
const parts = {
  walk: { mode: () => 'walk', drawnFeet: () => [1, 2, 3], posture: () => 'stand', stance: () => 'stand', grid: () => null },
  fly: { groundWish: () => ({ forward: 1, right: 0, boost: false }) },
  loadouts: { type: () => 1 }, side: () => 'seal',
  seat: () => ({ id: 1, role: 'player', team: 'seal' }),
  others: () => ({ teamOf: () => 'seal', playerType: () => 1, feet: () => [5, 6, 7] }),
  screenUp: () => false,
};

describe.skipIf(!here)(`MP61: Whiskey's radio voice from the world to the output's stream start (dev disc${here ? '' : ': SOCOM_DISC or the map absent -- SKIPPED'})`, () => {
  it('radio_inbound\'s ^PO_0268 reaches AudioOut.playStream once, placed at radio_static, through mountSound.sceneSound', async () => {
    const data = await soundFromDisc(new GameplayAudioSource(DISC!), 'RUN/MP61.ZDB', 'MP61', undefined, [], undefined, true);
    expect(data.streams?.some((s) => s.name === '^PO_0268')).toBe(true);
    const map = simMapFromBytes(readFileSync(SUJO), 'RUN/MP61.ZDB');
    let started = 0;
    const out = { ...silentOut(), unlocked: true, playStream: vi.fn(() => { started++; }) } as unknown as AudioOut;
    const audio = new GameAudio(out, () => 0.5, { inline: true, now: () => 1 });
    const sound = mountSound({ audio, ...parts } as never);
    sound.setData(data);
    const heard: { name: string; at: unknown }[] = [];
    const page = buildPageWorld(map as unknown as LoadedMap, {
      setNodeActive: () => undefined, effect: () => undefined, log: () => undefined,
      sound: (name, at, volume) => { heard.push({ name, at }); sound.sceneSound(name, at, volume); },
    })!;
    page.world.presentationRandom = () => 0.1;
    expect(page.world.executeAction('airstrike_v1', false, true)).toBe(true);
    for (let f = 0; f < 6 * 60; f++) page.world.step(1 / 60);
    const radio = heard.filter((h) => h.name.startsWith('^PO_'));
    expect(radio.map((h) => h.name)).toEqual(['^PO_0268']);
    expect(radio[0]!.at).not.toBeNull();                       // flag 2: at radio_static's point
    expect(started).toBe(1);
    expect(audio.stats().unknownNames).not.toContain('^PO_0268');
  }, 300_000);
});
