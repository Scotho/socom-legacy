// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import type { ViewerInbound, ViewerResponse } from '../src/worker';

// Browser adaptation. The recording names a package by content. A closed event may still be watched.
const fixture = vi.hoisted(() => ({
  revision: 'a'.repeat(64),
  authored: vi.fn(async () => ({ archive: 'MP72', name: 'event' })),
  stock: vi.fn(async () => ({ archive: 'MP72', name: 'original' })),
}));
vi.mock('@s2u/archive/mapNames', async (original) => ({
  ...await original<typeof import('@s2u/archive/mapNames')>(),
  CROSSROADS_XMAS_OPEN: false, CROSSROADS_XMAS_REVISION: fixture.revision,
}));
vi.mock('../src/loadingAssets', () => ({
  loadWithScreen: async (_screen: unknown, _show: unknown, load: () => Promise<unknown>) => load(),
}));
vi.mock('../src/loadMap', () => ({ loadMap: fixture.stock, transferables: () => [] }));
vi.mock('../src/variants/crossroadsXmasMap', () => ({
  loadCrossroadsXmasMap: fixture.authored,
  christmasEffects: () => [{ path: 'RUN/MP1.ZDB', names: ['snow_falling'] }],
  christmasSounds: async () => ({ lend: [{ from: 'M53', names: ['~FIRE_SM'] }], emitters: [{ anim: 'loop_cfire2', sound: '~FIRE_SM', node: 'forge/object_2', position: [1, 2, 3] }] }),
}));

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

// Its own limit: the case imports the whole worker (`../src/worker`), 2.6 to 3.8 s alone, and three lanes met vitest's 5 s
// default beside other runs. Slow, not hung: 30 s still ends a real hang.
it('restores the exact revision, refuses missing or replaced content, and still loads stock Crossroads', async () => {
  let receive!: (event: MessageEvent<ViewerInbound>) => void;
  let done!: (message: ViewerResponse) => void;
  vi.stubGlobal('self', {
    addEventListener: (_name: string, handler: typeof receive) => { receive = handler; },
    postMessage(message: ViewerResponse) { if (message.kind === 'map' || message.kind === 'error') done(message); },
  });
  await import('../src/worker');
  const run = (revision?: string): Promise<ViewerResponse> => new Promise((resolve) => {
    done = resolve;
    receive({ data: { kind: 'load', id: 5, source: { kind: 'http', baseUrl: 'https://fixture.invalid/' }, path: 'RUN/MP72.ZDB',
      ...(revision === undefined ? {} : { crossroadsXmasRevision: revision }) } } as MessageEvent<ViewerInbound>);
  });
  expect(await run(fixture.revision)).toMatchObject({ kind: 'map', map: { name: 'event' }, crossroadsXmasRevision: fixture.revision,
    borrowedEffects: [{ path: 'RUN/MP1.ZDB', names: ['snow_falling'] }],
    // XMAS-FIRE-AUDIO: the borrowed ambients' sounds ride the same reply, for the sound request's lend and emitters.
    borrowedSounds: { lend: [{ from: 'M53', names: ['~FIRE_SM'] }], emitters: [{ anim: 'loop_cfire2', sound: '~FIRE_SM', node: 'forge/object_2', position: [1, 2, 3] }] } });
  expect(fixture.authored).toHaveBeenCalledWith(expect.anything(), 'RUN/MP72.ZDB', fixture.revision);
  expect(await run('b'.repeat(64))).toMatchObject({ kind: 'error', message: expect.stringContaining('Frostroads revision') });
  expect(fixture.authored).toHaveBeenCalledTimes(1);
  fixture.authored.mockRejectedValueOnce(new Error('Missing layout'));
  expect(await run(fixture.revision)).toMatchObject({ kind: 'error', message: 'Missing layout' });
  expect(fixture.stock).not.toHaveBeenCalled();
  const stock = await run();
  expect(stock).toMatchObject({ kind: 'map', map: { name: 'original' } });
  expect(stock).not.toHaveProperty('borrowedSounds');
}, 30_000);
