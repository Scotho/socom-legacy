// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * LATER 1978 FORGE-STATUS-PROGRESS-OUTLIVES-LOAD (R449; product track, a browser adaptation): the archive cache tells
 * the page when a map load settles (`Archives.onSettled`), so its progress line can give the status line back. The
 * decode thread is a stand-in here: its messages are dispatched by hand.
 */
class FakeWorker extends EventTarget {
  static last: FakeWorker | null = null;
  readonly posted: { kind: string; id: number }[] = [];
  constructor(..._args: unknown[]) { super(); FakeWorker.last = this; }
  postMessage(m: { kind: string; id: number }): void { this.posted.push(m); }
  terminate(): void {}
  send(data: unknown): void { this.dispatchEvent(new MessageEvent('message', { data })); }
}

describe('LATER 1978: Archives.onSettled -- a map load says when it settles', () => {
  beforeEach(() => { vi.stubGlobal('Worker', FakeWorker); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('once its map comes back, and once it fails -- never at a progress step', async () => {
    const { Archives } = await import('../../src/forge/archives');
    const a = new Archives({ kind: 'served' } as never);
    const settled: string[] = [];
    a.onSettled = (stem) => { settled.push(stem); };
    const w = FakeWorker.last!;
    const loaded = a.load('MP10');
    const id = w.posted.at(-1)!.id;
    w.send({ kind: 'progress', id, stage: 'textures', done: 49, total: 50 });
    expect(settled, 'a progress step is no settling').toEqual([]);
    w.send({ kind: 'map', id, map: {} });
    await loaded;
    expect(settled).toEqual(['MP10']);
    const failed = a.load('MP5');
    const id2 = w.posted.at(-1)!.id;
    w.send({ kind: 'error', id: id2, message: 'no such archive' });
    await failed.catch(() => null);
    expect(settled).toEqual(['MP10', 'MP5']);
  });
});

/**
 * LATER 1978 (Codex's review of 8dfcd05901): the page's own hooks, pinned at the source (as `archivesLabel.test.ts` pins
 * the palette's line) -- the light rig's skyChoices never asks the census (it runs at every draw, the page's boot
 * included); skyOpened does, for a blank base and a disc map (the owner, 2026-12-19); and the map loads' progress names its load and settles back.
 */
describe("LATER 1978: the Forge page's wiring, at the source", () => {
  const page = readFileSync(resolve(here, '../../src/forge/page.ts'), 'utf-8');
  const hook = (name: string): string => {
    const at = page.indexOf(`    ${name}: () => {`);
    expect(at, name).toBeGreaterThan(0);
    return page.slice(at, page.indexOf('\n    },', at));
  };

  it('skyChoices draws the list and asks nothing; skyOpened asks the census for a blank base and a disc map', () => {
    expect(hook('skyChoices')).not.toContain('askCensus(');
    expect(page).toContain("skyOpened: () => { if (base?.kind === 'blank' || base?.kind === 'map') askCensus(); },");
  });

  it('a progress line names its load, and a settled load gives the line back', () => {
    expect(page).toMatch(/notifier\.notify\(`\$\{stem\}: \$\{STAGE\[stage\] \?\? stage\} \$\{pct\}%`, \{ progress: true, load: stem \}\)/);
    expect(page).toContain('archives.onSettled = (stem) => { notifier.settled(stem); };');
  });
});
