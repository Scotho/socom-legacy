// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { pinnedMatchSocket } from '../../src/connectHost';
import type { LoadedMap } from '../../src/loadMap';
import type { NetClient } from '../../src/net/client';
import type { ForgeLobbyHandOff } from '../../src/forge/lobbyClient';
import type { MatchMountOptions } from '../../src/matchMount';

/**
 * The Forge's two match starts name their mount the Forge's (`forgeMount`), so the match page's clear-colour rule
 * (research 456 s6: the clear follows the record's fog colour whatever the enable) does not reach them: Play's match and
 * the lobby's match keep the grey-100 fallback under a disabled fog, as before the rule (the fresh review of f7cad8ec57,
 * SHOULD-FIX 1). The mount's own behaviour under the flag: `../clearColourForgeMount.test.ts`.
 */

const seen = vi.hoisted(() => ({ mounts: [] as unknown[] }));

vi.mock('../../src/matchMount', () => ({
  mountMatch: vi.fn((_t: unknown, o: unknown) => { seen.mounts.push(o); return { ended: () => null, close: () => {} }; }),
}));
vi.mock('../../src/audio', async (actual) => ({
  ...await actual<typeof import('../../src/audio')>(),
  WebAudioOut: class { dispose(): void {} setSoundMode(): void {} },
  GameAudio: class { setData(): void {} setTunerVars(): void {} },
}));
vi.mock('../../src/brightness', async (actual) => ({ ...await actual<typeof import('../../src/brightness')>(), setBrightness: () => {} }));
vi.mock('../../src/net/loopback', () => ({ LoopbackMatch: class { socket = null; room = { player: () => null, stats: () => null }; stop(): void {} }, simClipsOfPlay: () => null, simMapOfLoaded: () => null }));
vi.mock('../../src/net/client', () => ({
  NetClient: class {
    id = 1;
    on(cb: (ev: unknown) => void): () => void { queueMicrotask(() => cb({ type: 'welcome' })); return () => {}; }
    close(): void {}
  },
}));

const { startForgeLobbyMatch, startForgeMatch } = await import('../../src/forge/match');
const MAP = { archive: 'MP2', name: 'Frostfire' } as LoadedMap;
const last = (): MatchMountOptions => seen.mounts.at(-1) as MatchMountOptions;

describe('the Forge\'s match starts mount as the Forge\'s (`forgeMount`), lighting Original or not', () => {
  it('Play\'s match', async () => {
    const match = await startForgeMatch({} as HTMLElement, { map: MAP, clips: null, effects: null, sound: null, name: 'FORGE', forgeLighting: null });
    expect(last().forgeMount).toBe(true);
    expect(last().forgeLighting).toBeUndefined();   // "Original": no time of day, so no Forge lighting
    match.close();
  });

  it('the lobby\'s match', () => {
    const match = startForgeLobbyMatch({} as HTMLElement, {
      map: MAP, clips: null, effects: null, sound: null, forgeLighting: null,
      handOff: { client: { reportLoaded: () => {}, close: () => {} } as unknown as NetClient, welcome: null, roundStart: null, events: [] } as ForgeLobbyHandOff,
      pinned: pinnedMatchSocket('', { protocol: 'http:', host: '127.0.0.1:5303' }, false), gameName: 'Forge: FROSTFIRE', lateJoiner: false,
    });
    expect(last().forgeMount).toBe(true);
    match.close();
  });
});
