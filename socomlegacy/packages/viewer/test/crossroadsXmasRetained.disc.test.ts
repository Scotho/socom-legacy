// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { CROSSROADS_XMAS, CROSSROADS_XMAS_REVISION } from '@s2u/archive/mapNames';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { encodeRecord, readReplayHeader, replayMapHeader, type ReplayHeader } from '../../match/src/replay/format';
import type { LoadedMap } from '../src/loadMap';
import { groundPolygons } from '../src/mover';
import { PROTOCOL_VERSION } from '../src/net/protocol';
import type { ViewerInbound, ViewerResponse } from '../src/worker';

/**
 * OT.R251 (product track): a recording made on a retired live revision of Frostroads still plays on the pair it was made
 * on. The revision is read from a recording's header and asked of the real decode worker, the disc and the page's data
 * files served by a stand-in `fetch` that notes what was asked for. The third pair (v0.4.45's) has no collision at the
 * cell table p2190; the current one has five polygons there. `S2U_XMAS_RECORDING` names a real `.s2r` made on it (never
 * in git: it holds players' names); without one, the header is written by the recorder's own functions. Reads the disc
 * (`SOCOM_DISC`) and both pairs; skips without them, which is a skip, never a pass.
 */
const OLD = 'de0d804f6d84d56b961251b5e75ea0e975d18f5ddc8bc834c463133eef0524c1';
const disc = process.env.SOCOM_DISC;
const viewer = fileURLToPath(new URL('..', import.meta.url));
const data = join(viewer, 'src/variants/data/');
const pairs = existsSync(data + CROSSROADS_XMAS.layout) && existsSync(`${data}MP72-xmas/revisions/${OLD}/layout.json`);

const recordedRevision = (): string | undefined => {
  const real = process.env['S2U_XMAS_RECORDING'];
  const written: ReplayHeader = { ...replayMapHeader('MP72', 'xmas', OLD), protocol: PROTOCOL_VERSION, rules: 'classic', gameType: '2',
    build: { commit: 'test', dirty: false, branch: null, branchCreated: null }, tickHz: 30, snapshotHz: 30, kind: 'game', serverName: null,
    startedAt: '2026-12-21T20:00:00.000Z', session: null };
  const bytes = real ? new Uint8Array(gunzipSync(readFileSync(real))) : encodeRecord({ kind: 'header', header: written });
  console.log(real ? 'the revision is a real recording\'s' : 'no S2U_XMAS_RECORDING: the header is the recorder\'s own, written here');
  return readReplayHeader(bytes)?.mapRevision;
};

const BOX = [[1789.82, 1812.66], [89.71, 99.95], [1482.89, 1495.51]] as const;
const table = (map: LoadedMap): number => groundPolygons(map.ground!)
  .filter(({ points: q }) => Array.from(q).every((v, i) => v >= BOX[i % 3]![0] && v <= BOX[i % 3]![1])).length;
const posters = (map: LoadedMap): number => map.world.filter((w) => w.textureName === 'frostroads_smoop.png').length;

describe.skipIf(!disc || !pairs)('the decode worker on Frostroads\' revisions', () => {
  let ask: (revision?: string) => Promise<{ answer: ViewerResponse; files: string[] }>;
  beforeAll(async () => {
    let receive!: (event: MessageEvent<ViewerInbound>) => void;
    let done!: (message: ViewerResponse) => void;
    let files: string[] = [];
    vi.stubGlobal('self', {
      addEventListener: (_name: string, handler: typeof receive) => { receive = handler; },
      postMessage(message: ViewerResponse) { if (message.kind === 'map' || message.kind === 'error') done(message); },
    });
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = decodeURIComponent(String(input instanceof Request ? input.url : input)).replace(/\?.*$/, '');
      const at = url.indexOf('variants/data/');
      if (at >= 0) files.push(url.slice(at + 'variants/data/'.length));
      const path = at >= 0 ? data + url.slice(at + 'variants/data/'.length) : join(disc!, url.replace('http://disc.test/', ''));
      if (!existsSync(path)) return new Response(null, { status: 404 });
      const all = readFileSync(path), range = /bytes=(\d+)-(\d+)/.exec(new Headers(init?.headers).get('range') ?? '');
      if (init?.method === 'HEAD') return new Response(null, { headers: { 'content-length': String(all.length) } });
      if (!range) return new Response(new Uint8Array(all));
      return new Response(new Uint8Array(all.subarray(Number(range[1]), Number(range[2]) + 1)), { status: 206, headers: { 'content-range': `bytes ${range[1]}-${range[2]}/${all.length}` } });
    });
    await import('../src/worker');
    let id = 0;
    ask = (revision) => new Promise((resolve) => {
      files = [];
      done = (answer) => resolve({ answer, files });
      receive({ data: { kind: 'load', id: ++id, source: { kind: 'http', baseUrl: 'http://disc.test/' }, path: 'RUN/MP72.ZDB',
        ...(revision === undefined ? {} : { crossroadsXmasRevision: revision }) } } as MessageEvent<ViewerInbound>);
    });
  }, 60_000);
  afterAll(() => { vi.unstubAllGlobals(); });

  it('a recording of the retired live revision loads the pair it was made on, and only that pair is fetched', async () => {
    const revision = recordedRevision();
    expect(revision).toBe(OLD);
    const { answer, files } = await ask(revision);
    expect(answer).toMatchObject({ kind: 'map', crossroadsXmasRevision: OLD });
    const { map } = answer as Extract<ViewerResponse, { kind: 'map' }>;
    expect(table(map)).toBe(0);                                                 // as it was played: the table not solid
    expect(groundPolygons(map.ground!)).toHaveLength(13516);
    expect(posters(map)).toBe(0);                                              // the credit prints are the current revision's
    expect(files.sort()).toEqual([`MP72-xmas/revisions/${OLD}/geometry.slge`, `MP72-xmas/revisions/${OLD}/layout.json`]);
  }, 120_000);

  it('the current revision loads the current pair, and nothing of a retained one is fetched', async () => {
    const { answer, files } = await ask(CROSSROADS_XMAS_REVISION);
    expect(answer).toMatchObject({ kind: 'map', crossroadsXmasRevision: CROSSROADS_XMAS_REVISION });
    const { map } = answer as Extract<ViewerResponse, { kind: 'map' }>;
    expect(table(map)).toBe(5);
    expect(groundPolygons(map.ground!)).toHaveLength(13521);
    expect(files.filter((f) => f.includes('revisions'))).toEqual([]);
    expect(files).toContain(CROSSROADS_XMAS.layout);
  }, 120_000);

  it('any other revision is refused in the same words as before, with no file fetched and no stock Crossroads; stock fetches none', async () => {
    for (const other of ['b'.repeat(64), 'f192aba72c04d9cb2511e5bdebff19626c5e4a869227f4ca76d647b2502fdfd3', '']) {
      const { answer, files } = await ask(other);
      expect(answer).toMatchObject({ kind: 'error', message: 'This client does not have the requested Frostroads revision.' });
      expect(files).toEqual([]);
    }
    const stock = await ask();
    expect(stock.answer).toMatchObject({ kind: 'map' });
    expect(stock.files).toEqual([]);
  }, 120_000);
});
