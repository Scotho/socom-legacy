// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FlyCamera } from '../src/camera';
import { freshSavesDb } from './forge/fakeSaves';
import type { LoadedMap } from '../src/loadMap';

/**
 * The forge's floor scenes keep their clip near of 4 (the main controller's R2849 (4) / R2851 (1), 2026-12-16): the game
 * camera's 0.2 (`gameCameraNear`, research 90 §10.4) is passed by the callers that draw the game's own camera, never applied
 * inside `FlyCamera.setClipPlanes`, so a caller with no reading of the original keeps what it has. The blank floor
 * (`/forge?floor`) and the development bench (`/forge?bench`) are the forge's instruments: each passes a literal 4 and its
 * camera clips at 4. The forge's opened-map view passes the map's own `m_near_plane` unscaled (its editor camera; research
 * 90 §10.4 says why). Mounted as `forgeAgentPage.test.ts` mounts it: only the GPU and disc I/O are replaced.
 */

const archiveLoad = vi.hoisted(() => vi.fn<(stem: string) => Promise<LoadedMap>>());

vi.mock('../src/renderer', () => ({ createRenderer: async () => ({
  backend: 'webgl2', resize: () => undefined, presentation: () => 'native', render: () => undefined,
  setPresentation: () => undefined, setClearColor: () => undefined,
}) }));
vi.mock('../src/forge/archives', () => ({ Archives: class {
  onProgress = null;
  clips = async () => null;
  list = async () => ({ entries: [], problems: [] });
  load = archiveLoad;
  census = async () => null;
  props = async () => null;
  scriptNames = async () => null;
  sourceRequest = () => ({ kind: 'http', baseUrl: '/maps' });
}, labelOf: (_entries: unknown, _stem: string, fallback: string) => fallback }));

describe('the forge\'s floor scenes keep their clip near of 4 (no reading of the original: an instrument)', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    vi.stubGlobal('requestAnimationFrame', () => 0);
    localStorage.clear();
    freshSavesDb();
    archiveLoad.mockReset().mockRejectedValue(new Error('No disc supplied'));
  });
  afterEach(() => { window.dispatchEvent(new PageTransitionEvent('pagehide')); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  for (const address of ['/forge?floor', '/forge?bench']) {
    it(`${address}: every near the page gives its camera is 4, and the camera clips at 4`, async () => {
      document.body.replaceChildren();
      history.replaceState(null, '', address);
      const clip = vi.spyOn(FlyCamera.prototype, 'setClipPlanes');
      const { mountForge } = await import('../src/forge/page');
      let ready = false;
      await mountForge(document, { onAgentReady: () => { ready = true; } });
      await vi.waitFor(() => expect(ready).toBe(true));
      expect(clip).toHaveBeenCalled();
      expect(clip.mock.calls.map((c) => c[0])).toEqual(clip.mock.calls.map(() => 4));
      expect((clip.mock.contexts.at(-1) as FlyCamera).camera.near).toBe(4);
    }, 60_000);                                                     // the page's first import is most of it
  }

  it('the source: both floor scenes pass a literal 4, and the opened map its own m_near_plane unscaled', () => {
    const page = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/forge/page.ts'), 'utf8');
    const calls = page.match(/fly\.setClipPlanes\([^\n]*/g) ?? [];
    expect(calls).toEqual([
      'fly.setClipPlanes(opened.camera?.nearPlane ?? 4, Math.max(2000, world.box.min.distanceTo(world.box.max) * 1.6));',
      'fly.setClipPlanes(4, FLOOR_SIZE * 2);',
      'fly.setClipPlanes(4, FLOOR_SIZE * 2);',
    ]);
  });
});
