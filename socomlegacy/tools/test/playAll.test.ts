import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { SPLIT_DOOR_PORTS } from '../local-stack';
import {
  ALREADY_RUNNING_TEXT, NEED_DISC_TEXT, START_LOCK_PORT, extractOptions, findDisc, holdStart, main, nodeTooOld, otherDiscText, parsePlayArgs, portsProblem, prepareDisc,
  type Extract, type PlayPaths,
} from '../play-all';

/**
 * `npm run play:all` (product track, PLAY_ALL_ADAPTATION): which disc it takes, and that an image is prepared once. The
 * extract is a fake here (its own tests are materializeIso's and extractMaps'); the stack is localStack.test.ts's.
 */
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function clone(): PlayPaths & { iso: string } {
  const root = mkdtempSync(join(tmpdir(), 's2u-play-'));
  dirs.push(root);
  const app = join(root, 'socomlegacy');
  const iso = join(root, 'outside', 'my disc.iso');
  for (const d of [app, dirname(iso)]) mkdirSync(d, { recursive: true });
  writeFileSync(iso, 'image');
  return { clone: root, app, cwd: root, iso };
}
/** Writes what the real extract leaves: the disc tree and, last, the served index. */
function fakeExtract(p: PlayPaths): Extract & { calls: { iso?: string; disc: string }[] } {
  const calls: { iso?: string; disc: string }[] = [];
  return Object.assign(async (o: { iso?: string; disc: string }) => {
    calls.push(o);
    mkdirSync(join(o.disc, 'RUN'), { recursive: true });
    mkdirSync(join(p.app, 'public', 'maps'), { recursive: true });
    writeFileSync(join(p.app, 'public', 'maps', 'index.json'), '{}');
  }, { calls });
}

/** The disc check, faked: the US disc has no differing archive. */
const usDisc = async (): Promise<string[]> => [];

describe('parsePlayArgs', () => {
  it('takes the disc first, --no-open, and hands every other flag to the stack', () => {
    expect(parsePlayArgs([])).toEqual({ open: true, stack: [] });
    expect(parsePlayArgs(['a.iso', '--no-open', '--port', '5350'])).toEqual({ disc: 'a.iso', open: false, stack: ['--port', '5350'] });
    expect(parsePlayArgs(['--dev-port', '5351'])).toEqual({ open: true, stack: ['--dev-port', '5351'] });
  });
});

describe('nodeTooOld', () => {
  it('refuses a Node without node:sqlite\'s isTransaction, which central\'s result batches read', () => {
    for (const old of ['20.19.0', '22.13.0', '22.15.1', '23.11.0']) expect(nodeTooOld(old), old).toBe(true);
    for (const good of ['22.16.0', '24.0.0', '25.1.0']) expect(nodeTooOld(good), good).toBe(false);
  });
});

describe('findDisc', () => {
  it('prefers the argument, resolved where the command was typed, then SOCOM_DISC, then SOCOM_ISO', () => {
    const p = clone();
    const env = { SOCOM_DISC: '/tree', SOCOM_ISO: '/env.iso' };
    expect(findDisc('outside/my disc.iso', env, p)).toBe(p.iso);
    expect(findDisc(undefined, env, p)).toBe(resolve(p.cwd, '/tree'));
    expect(findDisc(undefined, { SOCOM_ISO: '/env.iso' }, p)).toBe(resolve(p.cwd, '/env.iso'));
  });
  it('finds the one .iso dropped in the clone, and never guesses between two', () => {
    const p = clone();
    expect(findDisc(undefined, {}, p)).toBeNull();
    writeFileSync(join(p.clone, 'SOCOM.ISO'), 'x');
    expect(findDisc(undefined, {}, p)).toBe(join(p.clone, 'SOCOM.ISO'));
    writeFileSync(join(p.clone, 'other.iso'), 'x');
    expect(findDisc(undefined, {}, p)).toBeNull();
  });
});

describe('prepareDisc', () => {
  it('lays an image out once: the next run, with no argument, reuses it even if the image is gone', async () => {
    const p = clone();
    const extract = fakeExtract(p);
    const disc = join(p.app, '.disc');
    const ready = { disc, differs: [] };
    expect(await prepareDisc(p.iso, p, extract, usDisc)).toEqual(ready);
    expect(await prepareDisc(p.iso, p, extract, usDisc)).toEqual(ready);
    rmSync(p.iso);
    expect(await prepareDisc(null, p, extract, usDisc)).toEqual(ready);
    expect(extract.calls).toEqual([{ iso: p.iso, disc }]);
  });
  it('lays it out again when the image changed, and when the last extract did not finish', async () => {
    const p = clone();
    const extract = fakeExtract(p);
    await prepareDisc(p.iso, p, extract, usDisc);
    utimesSync(p.iso, 1, 1);
    await expect(prepareDisc(p.iso, p, async () => { throw new Error('stopped'); }, usDisc)).rejects.toThrow('stopped');
    await expect(prepareDisc(null, p, extract, usDisc)).rejects.toThrow(NEED_DISC_TEXT);
    await prepareDisc(p.iso, p, extract, usDisc);
    expect(extract.calls).toHaveLength(2);
  });
  it('reads an extracted folder where it is, extracting the served maps only when there are none', async () => {
    const p = clone();
    const tree = join(p.clone, 'outside', 'tree');
    mkdirSync(join(tree, 'RUN'), { recursive: true });
    const extract = fakeExtract(p);
    expect(await prepareDisc(tree, p, extract, usDisc)).toEqual({ disc: tree, differs: [] });
    expect(await prepareDisc(tree, p, extract, usDisc)).toEqual({ disc: tree, differs: [] });
    expect(extract.calls).toEqual([{ disc: tree }]);
  });
  it('says at every start that a disc is not the US one: an image\'s answer is kept, a folder is read again', async () => {
    const p = clone();
    const extract = fakeExtract(p);
    let checks = 0;
    const other = async (): Promise<string[]> => { checks++; return ['RUN/MP2.ZDB']; };
    for (const source of [p.iso, p.iso, null]) expect((await prepareDisc(source, p, extract, other)).differs).toEqual(['RUN/MP2.ZDB']);
    expect(checks).toBe(1);
    const tree = join(p.app, '.disc');
    for (let i = 0; i < 2; i++) expect((await prepareDisc(tree, p, extract, other)).differs).toEqual(['RUN/MP2.ZDB']);
    expect(checks).toBe(3);
    expect(otherDiscText(['RUN/MP2.ZDB'])).toMatch(/not the US release/);
    expect(otherDiscText(['RUN/MP2.ZDB'])).toMatch(/no online game/);
  });
  it('says what is wrong with a path that is no disc, and what to type when there is none', async () => {
    const p = clone();
    const extract = fakeExtract(p);
    await expect(prepareDisc(join(p.clone, 'nope.iso'), p, extract, usDisc)).rejects.toThrow(/no file or folder/);
    await expect(prepareDisc(join(p.clone, 'outside'), p, extract, usDisc)).rejects.toThrow(/no RUN folder/);
    await expect(prepareDisc(null, p, extract, usDisc)).rejects.toThrow('npm run play:all');
    expect(extract.calls).toEqual([]);
  });
});

describe('extractOptions', () => {
  it('takes the music, the voices and the movies too, and never the test fixtures', () => {
    const o = extractOptions('/app', { iso: '/a.iso', disc: '/app/.disc' });
    expect(o).toMatchObject({ iso: '/a.iso', disc: '/app/.disc', maps: join('/app', 'public', 'maps'), streams: true });
    expect(o.fixtures ?? null).toBeNull();
  });
});

describe('portsProblem', () => {
  const busy = (...taken: number[]) => async (port: number): Promise<boolean> => !taken.includes(port);
  it('is silent when the three ports are free', async () => {
    expect(await portsProblem({ open: true, stack: [] }, '/app', busy())).toBeNull();
  });
  const taken = (port: number): string => `play:all: port ${port} is in use, perhaps because play:all is already running in another window. Stop that program first, then start again.`;
  it('names the busy port and says to stop its program first, whichever of the start\'s ports it is', async () => {
    for (const port of [5340, 5342, 5343]) expect(await portsProblem({ open: true, stack: [] }, '/app', busy(port))).toBe(taken(port));
    expect(await portsProblem({ open: true, stack: ['--hosts', '2'] }, '/app', busy(5344))).toBe(taken(5344));   // the second host's door
    expect(await portsProblem({ open: true, stack: ['--port', '5350'] }, '/app', busy(5350))).toBe(taken(5350));
  });
  it('advises no other port and no command: one play:all at a time (LATER 3919 is two beside each other)', async () => {
    for (const free of [busy(5340), busy(5340, 5342, 5343), busy(5342), busy(5343, 5344)]) {
      const text = await portsProblem({ disc: 'my disc.iso', open: false, stack: ['--data', 'D:/Game Data'] }, '/app', free);
      expect(text).toContain('Stop that program first');
      expect(text).not.toMatch(/--|another port|npm run/);
    }
  });
  it('looks only at the ports that this start uses', async () => {
    expect(await portsProblem({ open: true, stack: ['--port', '5350'] }, '/app', busy(5340))).toBeNull();
    expect(await portsProblem({ open: true, stack: ['--no-dev'] }, '/app', busy(5342))).toBeNull();
    expect(await portsProblem({ open: true, stack: [] }, '/app', busy(5344))).toBeNull();
  });
  it('names the "--" when npm took a flag and left its number, whatever port is busy', async () => {
    for (const free of [busy(), busy(5340)]) {
      const text = await portsProblem({ disc: '5350', open: true, stack: [] }, '/app', free);
      expect(text).toContain('npm run play:all -- --port 5350');
      expect(text).not.toContain('play:all "5350"');
    }
  });
  it('refuses a flag the stack does not know before the disc is touched', async () => {
    expect(await portsProblem({ open: true, stack: ['--prot', '1'] }, '/app', busy())).toMatch(/--prot/);
  });
});

describe('the start lock', () => {
  const freePort = (): Promise<number> => new Promise((done) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); });
  });
  it('goes to one of two starts at the same moment, and to a new one once the first has ended', async () => {
    const port = await freePort();
    const both = await Promise.all([holdStart(port), holdStart(port)]);
    expect(both.filter((l) => l === null)).toHaveLength(1);
    expect(await holdStart(port)).toBeNull();
    await both.find((l) => l !== null)!.release();
    const next = await holdStart(port);
    expect(next).not.toBeNull();
    await next!.release();
  });
  it('is let go by the system when the start that has it is killed', async () => {
    const port = await freePort();
    const tool = JSON.stringify(pathToFileURL(resolve(import.meta.dirname, '../play-all.ts')).href);
    const first = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e',
      `import { holdStart } from ${tool}; console.log(await holdStart(${port}) === null ? 'refused' : 'has it'); setInterval(() => {}, 1000);`],
    { cwd: resolve(import.meta.dirname, '../..'), stdio: ['ignore', 'pipe', 'inherit'] });
    const ended = once(first, 'exit');
    try {
      expect(await Promise.race([once(first.stdout, 'data').then((d) => String(d[0]).trim()), ended.then(() => 'ended')])).toBe('has it');
      expect(await holdStart(port)).toBeNull();
    } finally { first.kill('SIGKILL'); await ended; }
    const next = await holdStart(port);
    expect(next).not.toBeNull();
    await next!.release();
  }, 60_000);
  // Only a path where nothing is: were the lock broken, these starts would end at that path and never prepare a disc for real.
  const nowhere = join(tmpdir(), 's2u-play-no-such-disc.iso');
  it('refuses a second start before the disc is looked at, whatever ports or folder it is given', async () => {
    const port = await freePort();
    const first = await holdStart(port);
    for (const flags of [[], ['--port', '5360', '--door-port', '5346', '--dev-port', '5361'], ['--data', join(tmpdir(), 's2u-play-other')]]) {
      await expect(main([nowhere, '--no-open', ...flags], port)).rejects.toThrow(ALREADY_RUNNING_TEXT);
    }
    await first!.release();
  });
  it('is kept by the start that has it, also while it ends in an error', async () => {
    const port = await freePort();
    await expect(main([nowhere, '--no-open'], port)).rejects.toThrow(/no file or folder at|is in use/);
    expect(await holdStart(port)).toBeNull();
  });
  it('stops nobody when the system keeps the port for itself', async () => {
    const server = createServer();
    server.listen = (() => { queueMicrotask(() => server.emit('error', Object.assign(new Error('kept by the system'), { code: 'EACCES' }))); return server; }) as typeof server.listen;
    expect(await holdStart(START_LOCK_PORT, server)).not.toBeNull();
  });
  it('lies apart from the stack\'s ports and below those that systems hand out', () => {
    expect([5340, 5342, ...SPLIT_DOOR_PORTS]).not.toContain(START_LOCK_PORT);
    expect(START_LOCK_PORT).toBeLessThan(32768);
  });
});

describe('the root scripts', () => {
  it('are play (the client) and play:all (the client, central and a match host)', () => {
    const read = (file: string) => (JSON.parse(readFileSync(join(import.meta.dirname, file), 'utf8')) as { scripts: Record<string, string> }).scripts;
    const scripts = read('../../../package.json');
    expect(scripts['play']).toBe('npm run dev -w @s2u/socomlegacy -- --open');
    expect(scripts['play:all']).toBe('npm run play:all -w @s2u/socomlegacy --');
    expect(read('../../package.json')['play:all']).toBe('tsx tools/play-all.ts');
  });
});
