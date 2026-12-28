import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { TicketKeys, memoryKeyStore } from '../../central/src/tickets';
import { replayId, writeSidecar, type ReplaySidecar } from '../../match/src/replay/sidecar';
import { NODE_REPLAYS_FS, type ReplaysReadFs } from '../../match/src/replay/sidecarIndex';
import { startDoor, type Door } from '../src/door';
import { HostReplays, replayRoute } from '../src/replays';

/**
 * SA-9's fresh review, its folds on the host (product track, an adaptation): **F3 (a)** a replay told by its process is
 * found though a walk of the directory begun before its sidecar landed is under way (the index's shared walk is not
 * trusted for it); and the owed test -- **the idle cut frees a stream's slot**: a download stalled past the idle bound is
 * cut, and the streams' cap then serves the next. Temporary directories; a door on 127.0.0.1 port 0; keys made here.
 */

const ORIGIN = 'https://site.test';
const HOST_ID = `host-under-test_${'h'.repeat(27)}`;
const dirs: string[] = [];
const tempDir = (): string => { const d = mkdtempSync(join(tmpdir(), 'sa9-folds-')); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const doors: Door[] = [];
afterEach(async () => { for (const d of doors.splice(0)) await d.stop(); });

const R7 = 'game_MP2_7/2026-10-18T10-00-00.000Z.s2r';
const side = (rel: string, bytes: number): ReplaySidecar => ({
  id: replayId(rel), room: 'game/MP2/7', kind: 'game', map: 'MP2', rules: 'classic', gameType: '5',
  startedAt: '2026-10-18T10:00:00.000Z', endedAt: '2026-10-18T10:20:00.000Z', ticks: 72_000, bytes, reason: 'match-over',
  players: [{ name: 'Alpha One', team: 'seal' }], accounts: [918273],
});
async function plant(dir: string, rel: string, body: Uint8Array): Promise<void> {
  const file = join(dir, ...rel.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
  await writeSidecar(file, side(rel, body.byteLength));
}

describe('F3 (a): a told replay is found though a walk begun before its sidecar is under way', () => {
  it('find after a replay message walks again rather than trust the walk in flight', async () => {
    const dir = tempDir();
    let hold!: () => void;
    const held = new Promise<void>((ok) => { hold = ok; });
    let first = true;
    const fs: ReplaysReadFs = {
      ...NODE_REPLAYS_FS,
      // the first listing of the top is read now (before the sidecar lands) and handed back only later
      readdir: async (p) => {
        if (first && p === dir) { first = false; const listed = await NODE_REPLAYS_FS.readdir(p); await held; return listed; }
        return NODE_REPLAYS_FS.readdir(p);
      },
    };
    const replays = new HostReplays({ dir, fs, now: () => Date.now() + 10_000 });
    const walking = replays.rows();                                          // a walk under way: the top listed empty
    await new Promise((r) => setTimeout(r, 20));
    await plant(dir, R7, Buffer.from('a replay'));                          // the process writes its file and tells
    const found = replays.find(replayId(R7));
    hold();
    expect(await walking).toEqual([]);
    expect((await found)?.side.id).toBe(replayId(R7));
  });
});

describe('the re-check\'s low: the inventory reads a walk begun after it is asked', () => {
  it('a walk in flight before the inventory (a door\'s find), then a sidecar landing: the inventory still holds it', async () => {
    const dir = tempDir();
    let hold!: () => void;
    const held = new Promise<void>((ok) => { hold = ok; });
    let first = true;
    const fs: ReplaysReadFs = {
      ...NODE_REPLAYS_FS,
      readdir: async (p) => {
        if (first && p === dir) { first = false; const listed = await NODE_REPLAYS_FS.readdir(p); await held; return listed; }
        return NODE_REPLAYS_FS.readdir(p);
      },
    };
    const replays = new HostReplays({ dir, fs, now: () => Date.now() + 10_000 });
    const probing = replays.find('ffffffffffffffff');                      // a door's find: a walk under way, the top listed empty
    await new Promise((r) => setTimeout(r, 20));
    await plant(dir, R7, Buffer.from('a replay written while the link was down'));
    const inventory = replays.rows();                                         // the welcome's inventory, asked now
    hold();
    expect(await probing).toBeNull();
    expect((await inventory).map((r) => r.id)).toEqual([replayId(R7)]);
  });
});

describe('the owed test: the idle cut frees a stream\'s slot', () => {
  it('a download stalled past the idle bound is cut; the cap then serves the next', async () => {
    const dir = tempDir();
    await plant(dir, R7, Buffer.alloc(16 * 1024 * 1024, 7));               // more than the sockets' buffers hold
    const keys = TicketKeys.open(memoryKeyStore(), Date.now(), 's2u-central');
    const logs: Record<string, unknown>[] = [];
    const route = replayRoute({
      replays: new HostReplays({ dir }), hostId: HOST_ID, iss: 's2u-central', keys: () => keys.publicKeys(Date.now()), refreshKeys: async () => null,
      idleMs: 300, streams: { perAddress: 1, total: 1 }, log: (l) => logs.push(l),
    });
    const door = await startDoor({ port: 0, host: '127.0.0.1', fronts: [], log: () => undefined, allowedOrigins: [ORIGIN], replays: route });
    doors.push(door);
    const held: { destroy(): void }[] = [];
    const ask = (): Promise<number> => new Promise((ok, fail) => {
      const grant = keys.signReplayGrant({ host: HOST_ID, rid: replayId(R7), acct: 918273 }, Date.now());
      const req = request({ host: '127.0.0.1', port: door.port, path: `/replays/${replayId(R7)}`, headers: { origin: ORIGIN, authorization: `Bearer ${grant}` }, agent: false }, (res) => {
        if (res.statusCode !== 200) { res.resume(); ok(res.statusCode ?? 0); return; }
        res.pause();                                                         // the reader stalls, and never reads again
        held.push(req);
        ok(200);
      });
      req.on('error', (e) => { if (!held.includes(req)) fail(e); });         // a stalled one's reset after its cut is expected
      req.end();
    });
    try {
      expect(await ask()).toBe(200);
      expect(await ask()).toBe(503);                                         // the slot is held
      await vi.waitFor(() => expect(logs.some((l) => l.error === 'stalled')).toBe(true), { timeout: 5_000 });   // cut at the idle bound
      await vi.waitFor(async () => { expect(await ask()).toBe(200); }, { timeout: 5_000, interval: 100 });   // the slot freed
    } finally {
      for (const r of held) r.destroy();
    }
  }, 20_000);
});
