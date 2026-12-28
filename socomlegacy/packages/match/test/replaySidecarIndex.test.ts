import { afterAll, describe, expect, it } from 'vitest';
import { constants, linkSync, mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync, type ReadStream } from 'node:fs';
import { createServer, get, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import * as sidecarModule from '../src/replay/sidecar';
import { replayId, writeSidecar, type ReplaySidecar } from '../src/replay/sidecar';
import { NODE_REPLAYS_FS, REPLAYS_INDEX_RACY_MS, SidecarIndex, type ReplaysReadFs } from '../src/replay/sidecarIndex';
import { REPLAYS_STREAM_IDLE_PLACEHOLDER, serveReplayFile } from '../src/replay/serve';
import { NODE_RETENTION_FS } from '../src/replay/retention';

/**
 * SA-9 P1 (the server split, SA.R24): the replay directory's index and the fetch of one file, moved from central's
 * `replay/http.ts` into the match package so central's listing and a host's door read and serve the same way. Central's
 * route keeps its own tests (`packages/central/test/replayHttp.test.ts`, unedited) as the proof that the move changed
 * nothing there; these hold the two modules on their own. A replay instrument with no original (REPLAY_ADAPTATION).
 * Temporary directories and a local server on port 0 only; the names and ids are invented.
 */

const BODY = gzipSync(Buffer.from('a closed replay, gzipped whole'));
const dirs: string[] = [];
const tempDir = (): string => { const d = mkdtempSync(join(tmpdir(), 's2r-index-')); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const side = (rel: string, over: Partial<ReplaySidecar> = {}): ReplaySidecar => ({
  id: replayId(rel), room: 'game/MP2/7', kind: 'game', map: 'MP2', rules: 'classic', gameType: '5',
  startedAt: '2026-10-18T10:00:00.000Z', endedAt: '2026-10-18T10:20:00.000Z', ticks: 72_000, bytes: BODY.byteLength,
  reason: 'match-over', players: [{ name: 'Alpha One', team: 'seal' }], accounts: [918273], ...over,
});
async function plant(dir: string, rel: string, s: ReplaySidecar | null): Promise<string> {
  const file = join(dir, ...rel.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, BODY);
  if (s) await writeSidecar(file, s);
  return file;
}

const R7 = 'game_MP2_7/2026-10-18T10-00-00.000Z.s2r';
const LONE = 'game_MP2_7/2026-10-18T11-00-00.000Z.s2r';             // no sidecar: an orphan
const MOVED = 'game_MP2_8/2026-10-18T12-00-00.000Z.s2r';            // a sidecar carrying another path's id

describe('SidecarIndex (moved from central, unchanged)', () => {
  it('lists a closed replay by its own path\'s id, names an orphan, and passes over a sidecar copied beside another file', async () => {
    const dir = tempDir();
    const file = await plant(dir, R7, side(R7));
    await plant(dir, LONE, null);
    await plant(dir, MOVED, side(R7));
    writeFileSync(join(dir, 'game_MP2_7', '2026-10-18T13-00-00.000Z.s2r.part'), 'open');
    const { found, orphans } = await new SidecarIndex(NODE_REPLAYS_FS, dir).all();
    expect(found.map((f) => ({ id: f.side.id, file: f.file }))).toEqual([{ id: replayId(R7), file }]);
    expect(orphans.map((o) => ({ id: o.id, file: o.file, dir: o.dir, bytes: o.bytes }))).toEqual([{ id: replayId(LONE), file: LONE, dir: 'game_MP2_7', bytes: BODY.byteLength }]);
  });

  it('a directory read past REPLAYS_INDEX_RACY_MS of its mtime, unchanged, is not read again: no sidecar, no listing', async () => {
    const dir = tempDir();
    await plant(dir, R7, side(R7));
    const counts = { readdir: 0, readFile: 0 };
    const fs: ReplaysReadFs = {
      ...NODE_REPLAYS_FS,
      readdir: (p) => { counts.readdir++; return NODE_REPLAYS_FS.readdir(p); },
      readFile: (p) => { counts.readFile++; return NODE_REPLAYS_FS.readFile(p); },
    };
    const index = new SidecarIndex(fs, dir, () => Date.now() + REPLAYS_INDEX_RACY_MS + 10_000);
    expect((await index.all()).found).toHaveLength(1);
    const first = { ...counts };
    expect((await index.all()).found).toHaveLength(1);
    expect(counts).toEqual(first);
  });

  const failing = (code: string, at: { readdir?: string; stat?: string; readFile?: string }): ReplaysReadFs => {
    const no = (path: string, part: string | undefined): void => { if (part !== undefined && path.endsWith(part)) throw Object.assign(new Error(code), { code }); };
    return {
      ...NODE_REPLAYS_FS,
      readdir: async (p) => { no(p, at.readdir); return NODE_REPLAYS_FS.readdir(p); },
      stat: async (p) => { no(p, at.stat); return NODE_REPLAYS_FS.stat(p); },
      readFile: async (p) => { no(p, at.readFile); return NODE_REPLAYS_FS.readFile(p); },
    };
  };
  it('a read that failed is said (`unread`), by its path and its code: the directory, a room, a sidecar; nothing throws', async () => {
    const dir = tempDir();
    await plant(dir, R7, side(R7));
    const top = dir.slice(-8), room = 'game_MP2_7';
    for (const [at, path] of [[{ stat: top }, '.'], [{ readdir: top }, '.'], [{ stat: room }, room], [{ readdir: room }, room], [{ readFile: '.s2r.json' }, `${R7}.json`]] as const) {
      const read = await new SidecarIndex(failing('EIO', at), dir).all();
      expect(read, JSON.stringify(at)).toEqual({ found: [], orphans: [], unread: [{ path, code: 'EIO' }] });
    }
    expect('unread' in await new SidecarIndex(NODE_REPLAYS_FS, dir).all()).toBe(false);
  });

  it('what is gone, or refused for what it is, is no failed read: a room or a sidecar gone, one past the bound, a disk\'s lost+found', async () => {
    const dir = tempDir();
    await plant(dir, R7, side(R7));
    for (const [code, at] of [['ENOENT', { readdir: 'game_MP2_7' }], ['ENOENT', { readFile: '.s2r.json' }], ['EFBIG', { readFile: '.s2r.json' }]] as const) {
      expect('unread' in await new SidecarIndex(failing(code, at), dir).all(), code).toBe(false);
    }
    mkdirSync(join(dir, 'lost+found'));
    const read = await new SidecarIndex(failing('EACCES', { readdir: 'lost+found', stat: 'lost+found' }), dir).all();
    expect(read.found).toHaveLength(1);
    expect('unread' in read).toBe(false);
  });

  it('a room read with a sidecar\'s read failed is not kept: the next walk lists the replay', async () => {
    const dir = tempDir();
    await plant(dir, R7, side(R7));
    let fail = true;
    const fs: ReplaysReadFs = { ...NODE_REPLAYS_FS, readFile: async (p) => { if (fail) throw Object.assign(new Error('EIO'), { code: 'EIO' }); return NODE_REPLAYS_FS.readFile(p); } };
    const index = new SidecarIndex(fs, dir, () => Date.now() + REPLAYS_INDEX_RACY_MS + 10_000);
    expect((await index.all()).found).toEqual([]);
    fail = false;
    expect((await index.all()).found).toHaveLength(1);
  });

  it('a missing directory lists nothing and never throws', async () => {
    expect(await new SidecarIndex(NODE_REPLAYS_FS, join(tempDir(), 'none')).all()).toEqual({ found: [], orphans: [] });
  });
});

/** One request to a server whose handler calls `serve`; the answer's status, headers and body. */
async function fetchOnce(serve: (req: IncomingMessage, res: ServerResponse) => void): Promise<{ status: number; headers: Record<string, unknown>; body: Buffer }> {
  const server = createServer(serve);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const port = (server.address() as { port: number }).port;
  try {
    return await new Promise((ok, fail) => {
      get({ host: '127.0.0.1', port, path: '/', agent: false }, (res) => {          // no keep-alive: the close is at once
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => ok({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      }).on('error', fail);
    });
  } finally {
    await new Promise<void>((ok) => server.close(() => ok()));
  }
}

describe('serveReplayFile (moved from central, unchanged)', () => {
  it('the idle cut\'s default is the placeholder, 30 s', () => {
    expect(REPLAYS_STREAM_IDLE_PLACEHOLDER).toBe(30_000);
  });

  it('a file: 200 with the caller\'s headers first, then octet-stream and its length; the bytes as stored; opened once', async () => {
    const file = await plant(tempDir(), R7, side(R7));
    let opened = 0, missing = 0;
    const got = await fetchOnce((_req, res) => {
      void serveReplayFile(NODE_REPLAYS_FS, file, res, {
        headers: { 'access-control-allow-origin': 'https://play.redotcom.test', vary: 'Origin', 'cache-control': 'no-store' },
        idleMs: REPLAYS_STREAM_IDLE_PLACEHOLDER, missing: () => { missing++; res.writeHead(404); res.end(); }, opened: () => { opened++; },
      });
    });
    expect(got.status).toBe(200);
    expect(got.headers['content-type']).toBe('application/octet-stream');
    expect(got.headers['content-length']).toBe(String(BODY.byteLength));
    expect(got.headers['access-control-allow-origin']).toBe('https://play.redotcom.test');
    expect(got.headers['cache-control']).toBe('no-store');
    expect(got.body.equals(BODY)).toBe(true);
    expect({ opened, missing }).toEqual({ opened: 1, missing: 0 });
  });

  it('a file gone before the read: the caller\'s `missing` answers, and nothing else is written', async () => {
    let missing = 0, opened = 0;
    const got = await fetchOnce((_req, res) => {
      void serveReplayFile(NODE_REPLAYS_FS, join(tempDir(), 'gone.s2r'), res, {
        headers: {}, idleMs: 1000, missing: () => { missing++; res.writeHead(404); res.end(); }, opened: () => { opened++; },
      });
    });
    expect(got.status).toBe(404);
    expect({ missing, opened }).toEqual({ missing: 1, opened: 0 });
  });
});

/**
 * SA-39's review B1: the supervisor (`s2uhost`, the node key's owner) reads and serves the files a game (`s2umatch`) writes
 * in its own room's directory, so a game must never make it read a file of its choosing through a link -- a `.s2r` or a
 * sidecar renamed over by a symbolic link to `/keys/node.key` or the outbox. Every replay read opens with O_NOFOLLOW (and
 * O_NONBLOCK, so a planted FIFO cannot hold a thread) where the platform defines them, takes the opened descriptor's fstat
 * -- a regular file, its length the descriptor's -- and reads from that descriptor. Windows defines no O_NOFOLLOW: there
 * the regular-file check holds alone, and the link cases skip (said by their names).
 */
describe('SA-39 B1: a replay read never follows a link the game planted', () => {
  const mod = sidecarModule as Record<string, unknown>;
  const flags = mod['REPLAY_READ_FLAGS'] as number | undefined;
  const readRegularFile = mod['readRegularFile'] as ((path: string) => Promise<Uint8Array>) | undefined;
  const c = constants as unknown as Record<string, number | undefined>;
  const links = ((): boolean => {
    if (c['O_NOFOLLOW'] === undefined) return false;                     // Windows: no O_NOFOLLOW, nothing to hold
    const d = tempDir();
    try { writeFileSync(join(d, 't'), 'x'); symlinkSync(join(d, 't'), join(d, 'l')); return true; } catch { return false; }
  })();

  it('the read flags: read-only, with O_NOFOLLOW and O_NONBLOCK wherever the platform defines them', () => {
    expect(typeof flags).toBe('number');
    expect(flags! & (constants.O_WRONLY | constants.O_RDWR)).toBe(0);
    for (const name of ['O_NOFOLLOW', 'O_NONBLOCK']) {
      const bit = c[name];
      if (bit !== undefined) expect(flags! & bit, name).toBe(bit);
    }
  });

  it('the fetch\'s stream opens with those flags', async () => {
    expect(typeof flags).toBe('number');
    const file = await plant(tempDir(), R7, side(R7));
    const s = NODE_REPLAYS_FS.createReadStream(file) as ReadStream & { flags?: unknown };
    try { expect(s.flags).toBe(flags); } finally { s.destroy(); }
  });

  it('the length served is the opened descriptor\'s, never an earlier stat\'s', async () => {
    const file = await plant(tempDir(), R7, side(R7));
    const lying: ReplaysReadFs = {
      ...NODE_REPLAYS_FS,
      stat: async (p) => { const st = await NODE_REPLAYS_FS.stat(p); return { size: 3, mtimeMs: st.mtimeMs, isFile: () => st.isFile(), isDirectory: () => st.isDirectory() }; },
    };
    const got = await fetchOnce((_req, res) => {
      void serveReplayFile(lying, file, res, { headers: {}, idleMs: 1000, missing: () => { res.writeHead(404); res.end(); } });
    });
    expect(got.status).toBe(200);
    expect(got.headers['content-length']).toBe(String(BODY.byteLength));
    expect(got.body.equals(BODY)).toBe(true);
  });

  it('readRegularFile: a regular file\'s bytes; a directory refused', async () => {
    expect(typeof readRegularFile).toBe('function');
    const d = tempDir();
    writeFileSync(join(d, 'f'), 'bytes');
    expect(Buffer.from(await readRegularFile!(join(d, 'f'))).toString()).toBe('bytes');
    await expect(readRegularFile!(d)).rejects.toThrow();
  });

  it.skipIf(!links)('(skips without O_NOFOLLOW and symbolic links, as on Windows) a .s2r linked to the key is missing: none of its bytes served', async () => {
    const dir = tempDir();
    const key = join(tempDir(), 'node.key');
    writeFileSync(key, 's2u-node-key-bytes-never-served');
    const link = join(dir, 'game_MP2_7', '2026-10-18T10-00-00.000Z.s2r');
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(key, link);
    let missing = 0;
    const got = await fetchOnce((_req, res) => {
      void serveReplayFile(NODE_REPLAYS_FS, link, res, { headers: {}, idleMs: 1000, missing: () => { missing++; res.writeHead(404); res.end(); } });
    });
    expect(got.status).toBe(404);
    expect(missing).toBe(1);
    expect(got.body.toString()).not.toContain('s2u-node-key');
  });

  it.skipIf(!links)('(skips without O_NOFOLLOW and symbolic links, as on Windows) a sidecar that is a link is never read: its replay lists as an orphan', async () => {
    const dir = tempDir();
    const file = await plant(dir, R7, null);
    const elsewhere = await plant(tempDir(), R7, side(R7));
    symlinkSync(`${elsewhere}.json`, `${file}.json`);
    expect(readRegularFile).toBeDefined();
    await expect(readRegularFile!(`${file}.json`)).rejects.toThrow();
    const { found, orphans } = await new SidecarIndex(NODE_REPLAYS_FS, dir).all();
    expect(found).toEqual([]);
    expect(orphans.map((o) => o.id)).toEqual([replayId(R7)]);
  });
});

/**
 * SA-39's narrow re-check, medium 1: a hard link passes a regular-file check, so a game could link the supervisor's outbox
 * (`/data/results.outbox`, the same volume) into its room as a `.s2r` and have it served. The opened descriptor must have
 * one link, and -- where the caller names the uid its replays are written by (`owner`: the host's door, the match user
 * when separated) -- be that uid's. A hard link works on NTFS too, so this half runs everywhere.
 */
describe('SA-39 re-check 1: a served replay has one link, and its owner\'s uid where one is named', () => {
  type Fd = { isFile(): boolean; size: number; nlink: number; uid: number };

  it('a .s2r hard-linked to another file (the outbox) is missing: none of its bytes served', async () => {
    const dir = tempDir();
    const outbox = join(tempDir(), 'results.outbox');
    writeFileSync(outbox, 'signed-results-never-served');
    const room = join(dir, 'game_MP2_7');
    mkdirSync(room, { recursive: true });
    const linked = join(room, '2026-10-18T10-00-00.000Z.s2r');
    linkSync(outbox, linked);
    expect(statSync(linked).nlink).toBe(2);
    let missing = 0;
    const got = await fetchOnce((_req, res) => {
      void serveReplayFile(NODE_REPLAYS_FS, linked, res, { headers: {}, idleMs: 1000, missing: () => { missing++; res.writeHead(404); res.end(); } });
    });
    expect(got.status).toBe(404);
    expect(missing).toBe(1);
    expect(got.body.toString()).not.toContain('signed-results');
  });

  it('owner named: a descriptor of another uid is missing; of the owner\'s, served (an injected fstat)', async () => {
    const file = await plant(tempDir(), R7, side(R7));
    const serveAs = (uid: number): Promise<{ status: number }> => fetchOnce((_req, res) => {
      const fstatOf = async (): Promise<Fd> => ({ isFile: () => true, size: BODY.byteLength, nlink: 1, uid });
      void serveReplayFile(NODE_REPLAYS_FS, file, res, {
        headers: {}, idleMs: 1000, missing: () => { res.writeHead(404); res.end(); }, owner: 10002, fstatOf,
      } as Parameters<typeof serveReplayFile>[3]);
    });
    expect((await serveAs(10001)).status).toBe(404);                     // the supervisor's own file: never a game's replay
    expect((await serveAs(10002)).status).toBe(200);
  });

  it('owner not named (central, a development host): the uid is not checked, one link still is (an injected fstat)', async () => {
    const file = await plant(tempDir(), R7, side(R7));
    const serveWith = (fd: Fd): Promise<{ status: number }> => fetchOnce((_req, res) => {
      void serveReplayFile(NODE_REPLAYS_FS, file, res, {
        headers: {}, idleMs: 1000, missing: () => { res.writeHead(404); res.end(); }, fstatOf: async () => fd,
      } as Parameters<typeof serveReplayFile>[3]);
    });
    expect((await serveWith({ isFile: () => true, size: BODY.byteLength, nlink: 1, uid: 4242 })).status).toBe(200);
    expect((await serveWith({ isFile: () => true, size: BODY.byteLength, nlink: 3, uid: 4242 })).status).toBe(404);
  });
});

/**
 * SA-39's narrow re-check, medium 2: the retention sweep read each sidecar with a plain `readFile`, so a sidecar linked to
 * `/dev/zero` buffered without bound and a FIFO held the sweep for good. Its read is `readRegularFile` now, which also
 * refuses a file over `SIDECAR_READ_MAX_BYTES_ADAPTATION` from the descriptor's fstat, before reading a byte.
 */
describe('SA-39 re-check 2: a sidecar read is bounded and regular, the sweep\'s too', () => {
  const mod = sidecarModule as Record<string, unknown>;
  const readRegularFile = mod['readRegularFile'] as ((path: string) => Promise<Uint8Array>) | undefined;

  it('SIDECAR_READ_MAX_BYTES_ADAPTATION is 1 MiB; a file past it is refused (EFBIG); one at it is read', async () => {
    const cap = mod['SIDECAR_READ_MAX_BYTES_ADAPTATION'];
    expect(cap).toBe(1024 * 1024);
    const d = tempDir();
    writeFileSync(join(d, 'big.s2r.json'), Buffer.alloc((cap as number) + 1, 0x20));
    writeFileSync(join(d, 'edge.s2r.json'), Buffer.alloc(cap as number, 0x20));
    await expect(readRegularFile!(join(d, 'big.s2r.json'))).rejects.toMatchObject({ code: 'EFBIG' });
    expect((await readRegularFile!(join(d, 'edge.s2r.json'))).byteLength).toBe(cap);
  });

  it('the sweep reads its sidecars through readRegularFile: a directory refused, a regular file read', async () => {
    expect(NODE_RETENTION_FS.readFile).toBe(readRegularFile);
    const d = tempDir();
    writeFileSync(join(d, 'f.s2r.json'), '{}');
    expect(Buffer.from(await NODE_RETENTION_FS.readFile(join(d, 'f.s2r.json'))).toString()).toBe('{}');
    await expect(NODE_RETENTION_FS.readFile(d)).rejects.toThrow();
  });
});
