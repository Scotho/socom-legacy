import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync } from 'node:fs';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROTOCOL_VERSION, SNAPSHOT_HZ, TICK_HZ, type EnvWire, type ServerEvent } from '../../viewer/src/sim';
import { ReplayFiles, REPLAY_WRITE_BACKLOG_BYTES_ADAPTATION, REPLAY_WRITE_BACKLOG_CAP_BYTES_ADAPTATION, type ReplayFs } from '../src/replay/files';
import { gunzipReplay, REPLAY_FORMAT_VERSION, type ReplayHeader } from '../src/replay/format';
import { FileRecorder } from '../src/replay/recorder';

/**
 * The replay flush off the room's step (product track; REPLAY_ADAPTATION, no original: the recorder is ours and nothing
 * here changes a game value or behaviour). A `.part`'s flush -- about once a second, from the room's `snapshots()` -- was
 * `appendFileSync` on the 60 Hz loop; on a slow disk each one stalled the step. Now it is queued: one write in flight per file, the chunks in order behind it, a backlog past
 * `REPLAY_WRITE_BACKLOG_BYTES_ADAPTATION` said once and still queued (the step never waits), a write error failing the
 * recorder once as before, and the close's gzip (the seal) waiting for the queue's drain -- so the file is byte for byte
 * what the synchronous writer made.
 */

const dirs: string[] = [];
const tempDir = (): string => { const d = mkdtempSync(join(tmpdir(), 's2r-async-')); dirs.push(d); return d; };
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const header = (): ReplayHeader => ({
  format: REPLAY_FORMAT_VERSION, protocol: PROTOCOL_VERSION, build: { commit: 'abc1234', dirty: false, branch: null, branchCreated: null },
  map: 'MP2', rules: 'classic', gameType: null, tickHz: TICK_HZ, snapshotHz: SNAPSHOT_HZ, kind: 'dedicated', serverName: null,
  startedAt: '2026-11-02T10:00:00.000Z', session: null,
});
const env: EnvWire = { revision: 0, epoch: 0, states: [] };
const STEM = 'MP2/2026-11-02T10-00-00.000Z';

/** A gate the test opens: a write held on it is in flight until then. */
function gate(): { wait: Promise<void>; open(): void } {
  let open!: () => void;
  const wait = new Promise<void>((r) => { open = r; });
  return { wait, open };
}
const tick = (): Promise<void> => new Promise((r) => setImmediate(r));
async function until(cond: () => boolean): Promise<void> {
  for (const end = Date.now() + 5000; !cond() && Date.now() < end;) await tick();   // a real disk's write lands in its own time
  expect(cond()).toBe(true);
}
const filesUnder = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  .map((e) => join(e.parentPath, e.name).slice(dir.length + 1).replace(/\\/g, '/')).sort();

/** A slow disk: each append held until the test releases it, the real append done then; the calls logged in order. */
function slowFs(): { fs: Partial<ReplayFs>; held: { bytes: Uint8Array; release(): void }[]; order: string[]; inFlight: () => number; maxInFlight: () => number } {
  const held: { bytes: Uint8Array; release(): void }[] = [];
  const order: string[] = [];
  let inFlight = 0, maxInFlight = 0;
  const fs: Partial<ReplayFs> = {
    appendFile: async (path, data) => {
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      const g = gate();
      held.push({ bytes: new Uint8Array(data), release: g.open });
      await g.wait;
      await appendFile(path, data);
      order.push(`append ${data.byteLength}`);
      inFlight--;
    },
    readFile: (path) => { order.push(`read ${path.endsWith('.part') ? '.part' : path}`); return readFile(path); },
  };
  return { fs, held, order, inFlight: () => inFlight, maxInFlight: () => maxInFlight };
}

describe('the replay flush is off the step: queued, in order, drained before the seal', () => {
  it('a flush returns before its write resolves; one write in flight per file; the chunks land in order; the gzip waits for the drain', async () => {
    const dir = tempDir();
    const slow = slowFs();
    const files = new ReplayFiles(dir, () => undefined, slow.fs, { sweep: false });
    const rec = files.open(header(), 'MP2', 1 /* a flush at every snapshot */);
    const sync: Uint8Array[] = [];
    const ref = new FileRecorder(header(), (b) => sync.push(b), 1);   // today's writer: what the file must hold, byte for byte

    for (const r of [rec, ref]) r.snapshot(1, [], undefined, env);   // the step's flush: returns with its write not done
    await until(() => slow.held.length === 1);
    expect(existsSync(join(dir, `${STEM}.s2r.part`))).toBe(false);  // nothing on disk yet: the step did not wait for it
    for (const r of [rec, ref]) { r.snapshot(2, [], undefined, env); r.event(2, { type: 'abandoned' } as ServerEvent); r.snapshot(3, [], undefined, env); }
    await tick();
    expect(slow.held).toHaveLength(1);                               // one in flight; the two later flushes queued behind it
    for (const r of [rec, ref]) r.close('removed');
    await tick();
    expect(slow.order.filter((o) => o.startsWith('read'))).toEqual([]);   // the seal (the gzip's read) waits for the drain

    slow.held[0]!.release();
    await until(() => slow.held.length === 2);                       // the queued chunks go as one write, after the first
    expect(slow.order.filter((o) => o.startsWith('read'))).toEqual([]);
    slow.held[1]!.release();
    await files.idle();

    expect(slow.maxInFlight()).toBe(1);
    expect(slow.order.at(-1)).toBe('read .part');                    // read only after every append
    const want = Buffer.concat(sync);
    expect(Buffer.concat(slow.held.map((h) => h.bytes)).equals(want)).toBe(true);
    expect(Buffer.from(gunzipReplay(new Uint8Array(readFileSync(join(dir, `${STEM}.s2r`))))).equals(want)).toBe(true);
    expect(filesUnder(dir)).toEqual([`${STEM}.s2r`, `${STEM}.s2r.json`]);
  });

  it('byte-identical to the synchronous writer over a long recording with a jittery disk (many flushes coalesced)', async () => {
    const dir = tempDir();
    let n = 0;
    const jitter: Partial<ReplayFs> = {
      appendFile: async (path, data) => { await new Promise((r) => setTimeout(r, (n++ * 7) % 5)); await appendFile(path, data); },
    };
    const files = new ReplayFiles(dir, () => undefined, jitter, { sweep: false });
    const rec = files.open(header(), 'MP2', 3);
    const sync: Uint8Array[] = [];
    const ref = new FileRecorder(header(), (b) => sync.push(b), 3);
    for (let t = 0; t < 400; t++) {
      for (const r of [rec, ref]) {
        r.snapshot(t, [], undefined, { revision: t, epoch: 0, states: [] });
        if (t % 17 === 0) r.event(t, { type: 'abandoned' } as ServerEvent);
        if (t % 41 === 0) r.players(t, [{ id: 1, name: `P${t}`, team: 'seal', role: 'player', char: 0 }]);
      }
      if (t % 25 === 0) await tick();                                // some writes land mid-recording, some queue
    }
    for (const r of [rec, ref]) r.close('match-over');
    await files.idle();
    expect(Buffer.from(gunzipReplay(new Uint8Array(readFileSync(join(dir, `${STEM}.s2r`))))).equals(Buffer.concat(sync))).toBe(true);
  });

  it('a write error fails the recorder once, logs one line, drops the rest, and seals nothing (the .part stays as written)', async () => {
    const dir = tempDir();
    const lines: string[] = [];
    let calls = 0;
    const failing: Partial<ReplayFs> = {
      appendFile: async (path, data) => { if (++calls === 2) throw new Error('EIO: i/o error'); await appendFile(path, data); },
    };
    const files = new ReplayFiles(dir, (l) => lines.push(l), failing, { sweep: false });
    const rec = files.open(header(), 'MP2', 1);
    rec.snapshot(1, [], undefined, env);
    await until(() => existsSync(join(dir, `${STEM}.s2r.part`)));
    rec.snapshot(2, [], undefined, env);                             // this one's write fails
    await until(() => rec.failed);
    rec.snapshot(3, [], undefined, env);                             // a failed recorder records nothing more
    rec.close('removed');
    await files.idle();
    expect(calls).toBe(2);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/stopped.*EIO/);
    expect(filesUnder(dir)).toEqual([`${STEM}.s2r.part`]);
  });

  it('a backlog past the bound is said once and still queued: the step never blocks, nothing is dropped', async () => {
    const dir = tempDir();
    const lines: string[] = [];
    const slow = slowFs();
    const files = new ReplayFiles(dir, (l) => lines.push(l), slow.fs, { sweep: false });
    const rec = files.open(header(), 'MP2', 1);
    const sync: Uint8Array[] = [];
    const ref = new FileRecorder(header(), (b) => sync.push(b), 1);
    // A large event before each snapshot, so a few flushes pass the bound while the first write is held.
    const big = { type: 'abandoned', pad: 'x'.repeat(256 * 1024) } as unknown as ServerEvent;
    for (const r of [rec, ref]) r.snapshot(0, [], undefined, env);
    await until(() => slow.held.length === 1);                       // the first write in flight, held: the disk stalls
    let size = 0;
    for (let t = 1; size <= 2 * REPLAY_WRITE_BACKLOG_BYTES_ADAPTATION; t++) {
      for (const r of [rec, ref]) { r.event(t, big); r.snapshot(t, [], undefined, env); }
      size = sync.reduce((s, b) => s + b.byteLength, 0);
    }
    expect(slow.held).toHaveLength(1);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/behind/);
    expect(rec.failed).toBe(false);
    for (const r of [rec, ref]) r.close('removed');
    slow.held[0]!.release();
    await until(() => slow.held.length === 2);
    slow.held[1]!.release();
    await files.idle();
    expect(lines).toHaveLength(1);
    expect(Buffer.from(gunzipReplay(new Uint8Array(readFileSync(join(dir, `${STEM}.s2r`))))).equals(Buffer.concat(sync))).toBe(true);
  });

  it('LATER 630: a backlog past the cap fails the recording once, named, drops what it queued; the step never blocks; it seals nothing', async () => {
    const dir = tempDir();
    const lines: string[] = [];
    const slow = slowFs();
    const files = new ReplayFiles(dir, (l) => lines.push(l), slow.fs, { sweep: false });
    const rec = files.open(header(), 'MP2', 1);
    const other = files.open({ ...header(), startedAt: '2026-11-02T10-00-01.000Z' }, 'MP2', 1);   // a second room's file: untouched
    const pad = 'x'.repeat(256 * 1024);                              // the event's padding, kept to count what the step pushed
    const big = { type: 'abandoned', pad } as unknown as ServerEvent;
    rec.snapshot(0, [], undefined, env);
    await until(() => slow.held.length === 1);                       // the first write in flight and never settled: a hung disk
    let pushed = 0, t = 1;
    for (; pushed <= 6 * REPLAY_WRITE_BACKLOG_BYTES_ADAPTATION; t++) {   // the step goes on well past the cap: never throws
      rec.event(t, big); rec.snapshot(t, [], undefined, env);
      pushed += pad.length;
    }
    expect(rec.failed).toBe(true);                                   // failed at the cap, not grown without bound
    expect(REPLAY_WRITE_BACKLOG_CAP_BYTES_ADAPTATION).toBeGreaterThan(REPLAY_WRITE_BACKLOG_BYTES_ADAPTATION);
    expect(REPLAY_WRITE_BACKLOG_CAP_BYTES_ADAPTATION).toBeLessThan(6 * REPLAY_WRITE_BACKLOG_BYTES_ADAPTATION);
    expect(slow.held).toHaveLength(1);                               // no second write began: the queue let go of its chunks
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/behind/);
    expect(lines[1]).toMatch(/stopped \(the room plays on\).*REPLAY_WRITE_BACKLOG_CAP_BYTES_ADAPTATION/);
    rec.snapshot(t, [], undefined, env);                             // a failed recorder records nothing more
    rec.close('removed');
    await files.idle();                                              // the close does not wait on the hung write
    expect(files.pending()).toEqual([]);
    // The other room's recording plays on and seals whole.
    other.snapshot(0, [], undefined, env);
    other.close('removed');
    await until(() => slow.held.length === 2);
    slow.held[1]!.release();
    await files.idle();
    expect(other.failed).toBe(false);
    slow.held[0]!.release();                                         // the hung write lands at last: still one line for it
    await tick(); await tick();
    expect(lines).toHaveLength(2);
    expect(filesUnder(dir).filter((f) => f.endsWith('.s2r'))).toEqual(['MP2/2026-11-02T10-00-01.000Z.s2r']);
  });

  it('a room directory removed before the first append lands (a sweep\'s empty-room rmdir) is made again; the recording goes on', async () => {
    const dir = tempDir();
    let first = true;
    const fs: Partial<ReplayFs> = {
      mkdir: async (path, opts) => { await mkdir(path, opts); if (first) { first = false; rmdirSync(path); } },
    };
    const lines: string[] = [];
    const files = new ReplayFiles(dir, (l) => lines.push(l), fs, { sweep: false });
    const rec = files.open(header(), 'MP2', 1);
    rec.snapshot(1, [], undefined, env);
    rec.close('removed');
    await files.idle();
    expect(lines).toEqual([]);
    expect(rec.failed).toBe(false);
    expect(filesUnder(dir)).toEqual([`${STEM}.s2r`, `${STEM}.s2r.json`]);
  });
});
