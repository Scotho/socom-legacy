import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { CollisionOwner, GridParams, WorldPoly } from '@s2u/scene';
import { groundGrid, packGround, type SimMap } from '../../viewer/src/sim';
import { buildMapNavigation, discMapStems, navigationFile, writeBotNavigation, writeWhole, type WholeFileIo, type WrittenNavigation } from '../src/bots/buildNavigation';
import { validateBotNavigation } from '../src/bots/navigation';
import {
  NAVIGATION_NICE_ADAPTATION, NAVIGATION_OOM_SCORE_ADJ_ADAPTATION, raiseOwnOomScore, runNavigationBuild,
} from '../src/navigationProcess';

/**
 * LATER 389 (product track, a deploy adaptation): the graph a host writes from its own disc at its start, and the one line
 * its builder says (LATER 388's comparison across hosts). A synthetic floor stands in for a map; Frostfire's own build is
 * the deploy seat's measured run (the plan's Log), not this suite's -- it takes about a minute.
 */

const dirs: string[] = [];
const tempDir = (): string => { const d = mkdtempSync(join(tmpdir(), 'bot-nav-build-')); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function arena(): SimMap {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const floor: WorldPoly = { modelName: 'worldmodel', path: 'floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-190, 0, 190, 190, 0, 190, 190, 0, -190, -190, 0, -190]) };
  const owners: CollisionOwner[] = [{ modelName: floor.modelName, path: floor.path, first: 0, count: 1 }];
  const ground = packGround(params, [floor], owners);
  return { stem: 'MP99', name: 'BOT NAV TEST', ground, grid: groundGrid(ground), slots: [], respawns: [], spawns: null, notes: [] };
}

describe('LATER 389: a map\'s bot navigation written whole, validated, and the same every time', () => {
  it('writes <dir>/<stem>.json that validates for the map, no part left beside it, its sha256 the file\'s', () => {
    const dir = join(tempDir(), 'nav', '20261024-abcdef0');
    const w = writeBotNavigation(arena(), dir);
    expect(w.file).toBe(navigationFile(dir, 'MP99'));
    expect(readdirSync(dir)).toEqual(['MP99.json']);
    const text = readFileSync(w.file, 'utf8');
    expect(w.sha256).toBe(createHash('sha256').update(text).digest('hex'));
    expect(w.bytes).toBe(Buffer.byteLength(text));
    const parsed = validateBotNavigation(arena(), JSON.parse(text));
    expect(parsed?.nodes.length).toBe(w.nodes);
    expect(w.nodes).toBeGreaterThan(0);
  });

  it('deterministic (LATER 388): the same map writes the same bytes, wherever it is written', () => {
    const a = writeBotNavigation(arena(), tempDir()), b = writeBotNavigation(arena(), tempDir());
    expect(b.sha256).toBe(a.sha256);
    expect(readFileSync(b.file)).toEqual(readFileSync(a.file));
  });

  // The review of 528119884, finding 4: the bytes on the disk before the name -- a crash never leaves a short graph named
  it('the part file is written, fsynced and closed before it is renamed over the graph', () => {
    const steps: string[] = [];
    const io: WholeFileIo = {
      open: (p) => { steps.push(`open ${p}`); return 3; }, write: (fd, text) => { steps.push(`write ${fd} ${text}`); },
      fsync: (fd) => { steps.push(`fsync ${fd}`); }, close: (fd) => { steps.push(`close ${fd}`); }, rename: (a, b) => { steps.push(`rename ${a} ${b}`); },
    };
    writeWhole('/nav/MP2.json', '{}', io);
    expect(steps).toEqual(['open /nav/MP2.json.part', 'write 3 {}', 'fsync 3', 'close 3', 'rename /nav/MP2.json.part /nav/MP2.json']);
  });

  // dot's narrow re-check of c65614822: the real write is the whole text (writeFileSync on the descriptor loops past a
  // short write), never one write's count -- a multi-megabyte graph written by the default io reads back byte for byte
  it('the default io writes the whole text, however large, and leaves no part file', () => {
    const dir = tempDir(), file = join(dir, 'MP2.json');
    const text = JSON.stringify({ version: 2, map: 'MP2', nodes: Array.from({ length: 60_000 }, (_, i) => ({ at: [i, 0, -i], edges: [(i + 1) % 60_000] })) });
    expect(Buffer.byteLength(text)).toBeGreaterThan(2_000_000);
    writeWhole(file, text);
    expect(readFileSync(file, 'utf8')).toBe(text);
    expect(readdirSync(dir)).toEqual(['MP2.json']);
  });

  it('a map with no walkable floor writes nothing and throws', () => {
    const empty = { ...arena(), stem: 'MP98' };
    empty.ground = packGround({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 }, [], []);
    empty.grid = groundGrid(empty.ground);
    const dir = tempDir();
    expect(() => writeBotNavigation(empty, dir)).toThrow(/no valid MP98 navigation/);
    expect(existsSync(navigationFile(dir, 'MP98'))).toBe(false);
  });
});

describe('LATER 389: the builder\'s process -- one line with the Node, the nodes and the sha256; never a game\'s priority', () => {
  const W: WrittenNavigation = { file: '/nav/MP2.json', nodes: 4321, edges: 20000, sha256: 'ab'.repeat(32), bytes: 999 };

  it('built: exit 0, at the lowest priority, one line naming process.version, the nodes and the sha256 (LATER 388\'s hook)', async () => {
    const logs: Record<string, unknown>[] = [];
    let lowered = 0;
    let t = 0;
    const code = await runNavigationBuild({
      env: { SOCOM_DISC: '/disc', S2U_BOT_NAV_DIR: '/nav', S2U_BOT_NAV_MAPS: 'MP2' }, log: (l) => logs.push(l), lower: () => { lowered++; }, raiseOom: () => undefined,
      build: async (disc, dir) => { expect([disc, dir]).toEqual(['/disc', '/nav']); t = 49_000; return W; }, now: () => t, peakKb: () => 600 * 1024,
    });
    expect(code).toBe(0);
    expect(lowered).toBe(1);
    expect(NAVIGATION_NICE_ADAPTATION).toBe(19);
    expect(logs).toEqual([{ level: 'info', msg: 'bot navigation built', map: 'MP2', node: process.version, nodes: 4321, edges: 20000, sha256: W.sha256, bytes: 999, seconds: 49, peakMb: 600 }]);
  });

  // dot's review B of 528119884 (P2): never a game's priority -- a refused nice is one warning and no build (bots off)
  it('a refused priority builds nothing (exit 1, one warning); a failed build is exit 1 and one warning', async () => {
    const logs: Record<string, unknown>[] = [];
    let built = 0;
    const refused = await runNavigationBuild({ env: { SOCOM_DISC: '/disc', S2U_BOT_NAV_DIR: '/nav', S2U_BOT_NAV_MAPS: 'MP2' }, log: (l) => logs.push(l), lower: () => { throw Object.assign(new Error('no'), { code: 'EACCES' }); }, raiseOom: () => undefined, build: async () => { built++; return W; } });
    expect(refused).toBe(1);
    expect(built).toBe(0);
    expect(logs.at(-1)).toMatchObject({ level: 'warn', maps: ['MP2'], error: 'EACCES' });
    const failed = await runNavigationBuild({ env: { SOCOM_DISC: '/disc', S2U_BOT_NAV_DIR: '/nav', S2U_BOT_NAV_MAPS: 'MP2' }, log: (l) => logs.push(l), lower: () => undefined, raiseOom: () => undefined, build: async () => { throw new Error('ENOENT: RUN/MP2.ZDB'); } });
    expect(failed).toBe(1);
    expect(logs.at(-1)).toMatchObject({ level: 'warn', map: 'MP2', error: 'ENOENT: RUN/MP2.ZDB' });
  });

  // The review of 528119884, finding 3: under the container's limit the builder dies before any game (a game's score is 500)
  it('the builder raises its own OOM score to the most killable before it builds', async () => {
    expect(NAVIGATION_OOM_SCORE_ADJ_ADAPTATION).toBe(1000);
    const steps: string[] = [];
    const code = await runNavigationBuild({
      env: { SOCOM_DISC: '/disc', S2U_BOT_NAV_DIR: '/nav', S2U_BOT_NAV_MAPS: 'MP2' }, log: () => undefined, lower: () => { steps.push('nice'); },
      raiseOom: () => { steps.push('oom'); }, build: async () => { steps.push('build'); return W; },
    });
    expect(code).toBe(0);
    expect(steps).toEqual(['nice', 'oom', 'build']);
  });

  // dot's narrow re-check of c65614822 (B1's residual): a refused raise leaves the builder at a game's score, so a game
  // could die before it -- one warning and no build (bots off, the host up), as a refused nice
  it('a refused OOM raise builds nothing: exit 1, one warning', async () => {
    const logs: Record<string, unknown>[] = [];
    let built = 0;
    expect(await runNavigationBuild({ env: { SOCOM_DISC: '/disc', S2U_BOT_NAV_DIR: '/nav', S2U_BOT_NAV_MAPS: 'MP2' }, log: (l) => logs.push(l), lower: () => undefined,
      raiseOom: () => { throw Object.assign(new Error('no'), { code: 'EACCES' }); }, build: async () => { built++; return W; } })).toBe(1);
    expect(built).toBe(0);
    expect(logs).toEqual([expect.objectContaining({ level: 'warn', maps: ['MP2'], error: 'EACCES' })]);
  });

  // The review of the bots-all-maps batch, finding 2: the builder keeps every graph already held (a finished file of the
  // release) and builds only the missing ones: a restart resumes.
  it('a map whose graph is already held is not built again; one line says so, and the rest are built', async () => {
    const logs: Record<string, unknown>[] = [];
    const order: string[] = [];
    const code = await runNavigationBuild({ held: (_dir, stem) => stem !== 'MP51',
      env: { SOCOM_DISC: '/disc', S2U_BOT_NAV_DIR: '/nav', S2U_BOT_NAV_MAPS: 'MP2,MP51' }, log: (l) => logs.push(l), lower: () => undefined, raiseOom: () => undefined,
      build: async (_d, _n, stem) => { order.push(stem); return W; }, now: () => 0, peakKb: () => 0 });
    expect([code, order]).toEqual([0, ['MP51']]);
    expect(logs.map((l) => [l['msg'], l['map']])).toEqual([['bot navigation held', 'MP2'], ['bot navigation built', 'MP51']]);
  });

  it('the default held check reads the directory: a finished file is held, an empty or cut-short one is built again', async () => {
    const dir = tempDir();
    const good = { version: 2, map: 'MP2', nodes: [{ at: [0, 0, 0], edges: [1] }, { at: [1, 0, 0], edges: [0] }] };
    writeFileSync(join(dir, 'MP2.json'), JSON.stringify(good));
    writeFileSync(join(dir, 'MP51.json'), '{"version":2,"map":"MP51","nod');
    const order: string[] = [];
    await runNavigationBuild({ env: { SOCOM_DISC: '/disc', S2U_BOT_NAV_DIR: dir, S2U_BOT_NAV_MAPS: 'MP2,MP51' }, log: () => undefined,
      lower: () => undefined, raiseOom: () => undefined, build: async (_d, _n, stem) => { order.push(stem); return W; } });
    expect(order).toEqual(['MP51']);
  });

  it('discMapStems: RUN/MP<n>.ZDB in number order, nothing else; buildMapNavigation refuses a name that is no map stem', async () => {
    const source = { list: async () => ['RUN/MP12.ZDB', 'RUN/MP2.ZDB', 'run/mp1.zdb', 'RUN/MP123.ZDB', 'RUN/READERC.ZAR', 'RUN/MP2.ZDB.bak', 'OVERLAY/MP5.ZDB', 'RUN/MOVIES/MP9.ZDB'], read: async () => new Uint8Array(0) };
    expect(await discMapStems(source)).toEqual(['MP1', 'MP2', 'MP12']);
    for (const stem of ['../MP2', 'MP123', 'M51', '']) await expect(buildMapNavigation(source, tempDir(), stem)).rejects.toThrow(/not a map stem/);
  });

  it('raiseOwnOomScore writes /proc/self/oom_score_adj on Linux only', () => {
    const writes: [string, string][] = [];
    expect(raiseOwnOomScore({ platform: 'linux', write: (p, t) => { writes.push([p, t]); } })).toBe(true);
    expect(writes).toEqual([['/proc/self/oom_score_adj', '1000']]);
    expect(raiseOwnOomScore({ platform: 'win32', write: () => { throw new Error('never'); } })).toBe(false);
  });

  it('without the disc or the directory: exit 2, nothing built', async () => {
    let built = 0;
    const logs: Record<string, unknown>[] = [];
    expect(await runNavigationBuild({ env: { SOCOM_DISC: '/disc' }, log: (l) => logs.push(l), build: async () => { built++; return W; } })).toBe(2);
    expect(await runNavigationBuild({ env: { S2U_BOT_NAV_DIR: '/nav', S2U_BOT_NAV_MAPS: 'MP2' }, log: (l) => logs.push(l), build: async () => { built++; return W; } })).toBe(2);
    expect(built).toBe(0);
  });
});
