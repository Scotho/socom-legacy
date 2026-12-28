import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROTOCOL_VERSION, SNAPSHOT_HZ, TICK_HZ, type EnvWire } from '../../viewer/src/sim';
import {
  DiskBound, diskBoundMb, REPLAYS_DISK_FLOOR_MB_RULING, REPLAYS_DISK_MARGIN_MB_ADAPTATION, type DiskStatFs,
} from '../src/replay/diskBound';
import {
  defaultBudgetSweep, REPLAYS_BUDGET_MB_OWNER, REPLAYS_DEFAULT_SPARE_MB_RULING, REPLAYS_KEEP_DAYS_PLACEHOLDER, ReplayFiles, replaysRetentionEnv,
} from '../src/replay/files';
import { REPLAY_FORMAT_VERSION, type ReplayHeader } from '../src/replay/format';
import { MB, sweep, type RetentionFs, type SweepResult } from '../src/replay/retention';
import { replayId, writeSidecar, type ReplaySidecar } from '../src/replay/sidecar';
import * as files from '../src/replay/files';

/**
 * LATER 900 (product track, a deploy default; REPLAY_ADAPTATION: a replay instrument with no original): the replay
 * budget's default is the owner's 8192 MB, named
 * `REPLAYS_BUDGET_MB_OWNER`; a set `REPLAYS_BUDGET_MB` always wins over it. The default -- and only the default -- is
 * bounded by the disk: each sweep trims to min(the default, max(the floor, the replays it counts + the disk's free
 * space - the margin, `REPLAYS_DISK_MARGIN_MB_ADAPTATION`)), read by `fs.statfs` through a seam (faked here: no disk is
 * ever filled). R3136 (the main controller's ruling): the floor is today's 2048 MB (`REPLAYS_DISK_FLOOR_MB_RULING`), and a
 * default pass spares, as today's, a replay larger than it (W36.R7) -- so a disk others filled never costs a replay
 * today's 2048 MB budget keeps: at the floor a pass is today's, the shortfall said once as a warning. A replay being
 * written is never touched. A `statfs` that fails or is missing leaves the default, said once; nothing is thrown at the
 * room or central. Temporary directories with replays of 1 MiB each; the floor's cases on an in-memory disk of replays
 * hundreds of MiB large (no byte written).
 */

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tempDir = (): string => { const d = mkdtempSync(join(tmpdir(), 'l900-replays-')); dirs.push(d); return d; };

const ENV: EnvWire = { revision: 0, epoch: 0, states: [] };
/** Waits (at most 5 s) for `ok`, polling every 10 ms. */
async function until(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(ok()).toBe(true);
}
const ROOM = 'game_MP72_3';

const header = (startedAt: string): ReplayHeader => ({
  format: REPLAY_FORMAT_VERSION, protocol: PROTOCOL_VERSION, build: { commit: 'abc1234', dirty: false, branch: null, branchCreated: null },
  map: 'MP72', rules: 'classic', gameType: '2', tickHz: TICK_HZ, snapshotHz: SNAPSHOT_HZ, kind: 'game', serverName: null, startedAt, session: null,
});

/** One closed replay of `bytes` under `<dir>/<ROOM>/`, ended `agoMs` before now, with its sidecar. */
async function plant(dir: string, name: string, agoMs: number, bytes = MB): Promise<string> {
  const rel = `${ROOM}/${name}.s2r`;
  mkdirSync(join(dir, ROOM), { recursive: true });
  const file = join(dir, ROOM, `${name}.s2r`);
  writeFileSync(file, Buffer.alloc(bytes));
  const ended = new Date(Date.now() - agoMs).toISOString();
  const side: ReplaySidecar = {
    id: replayId(rel), room: 'game/MP72/3', kind: 'game', map: 'MP72', rules: 'classic', gameType: '2',
    startedAt: ended, endedAt: ended, ticks: 600, bytes, reason: 'match-over', players: [{ name: 'Alpha', team: 'seal' }], accounts: [101],
  };
  await writeSidecar(file, side);
  return file;
}

/** Three replays of 1 MiB, A the oldest. */
async function threeReplays(dir: string): Promise<{ a: string; b: string; c: string }> {
  const HOUR = 3_600_000;
  return { a: await plant(dir, 'A', 3 * HOUR), b: await plant(dir, 'B', 2 * HOUR), c: await plant(dir, 'C', HOUR) };
}

/** A finish, which asks the sweep (PT-25), and its wait. */
async function recordOne(rf: ReplayFiles): Promise<void> {
  const rec = rf.open(header(new Date().toISOString()), 'game/MP72/5', 30, { accounts: () => [101] });
  rec.players(0, [{ id: 1, name: 'Alpha', team: 'seal', role: 'player', char: 0 }]);
  rec.close('removed');
  await rf.idle();
}

/** The retention the environment gives, a refusal thrown (the cases below set only good values). */
function retention(env: Parameters<typeof replaysRetentionEnv>[0]): Exclude<ReturnType<typeof replaysRetentionEnv>, { error: string }> {
  const r = replaysRetentionEnv(env);
  if ('error' in r) throw new Error(r.error);
  return r;
}

/** A disk with `free` bytes free, its asks counted. */
function disk(free: number | bigint, bsize = 4096): { statfs: DiskStatFs; asks: string[] } {
  const asks: string[] = [];
  const statfs: DiskStatFs = async (path) => {
    asks.push(path);
    return typeof free === 'bigint' ? { bavail: free / BigInt(bsize), bsize: BigInt(bsize) } : { bavail: Math.floor(free / bsize), bsize };
  };
  return { statfs, asks };
}

describe('LATER 900: the budget\'s default is the owner\'s 8192 MB', () => {
  it('nothing set: 8192 MB, marked the default; the old placeholder\'s name is gone', () => {
    expect(REPLAYS_BUDGET_MB_OWNER).toBe(8192);
    expect('REPLAYS_BUDGET_MB_PLACEHOLDER' in files).toBe(false);
    expect(replaysRetentionEnv({})).toEqual({ budgetMb: 8192, keepDays: REPLAYS_KEEP_DAYS_PLACEHOLDER, budgetDefault: true });
    expect(replaysRetentionEnv({ REPLAYS_BUDGET_MB: '', REPLAYS_KEEP_DAYS: '' })).toEqual({ budgetMb: 8192, keepDays: 30, budgetDefault: true });
    expect(new ReplayFiles(tempDir())).toMatchObject({ budgetMb: 8192, keepDays: 30 });
  });

  it('a set REPLAYS_BUDGET_MB is itself, small or large, and never the default', () => {
    expect(replaysRetentionEnv({ REPLAYS_BUDGET_MB: '512' })).toEqual({ budgetMb: 512, keepDays: 30, budgetDefault: false });
    expect(replaysRetentionEnv({ REPLAYS_BUDGET_MB: '100000', REPLAYS_KEEP_DAYS: '7' })).toEqual({ budgetMb: 100000, keepDays: 7, budgetDefault: false });
    expect(replaysRetentionEnv({ REPLAYS_BUDGET_MB: '8192' })).toEqual({ budgetMb: 8192, keepDays: 30, budgetDefault: false });
  });
});

describe('the disk\'s bound: min(the default, max(the floor, the counted replays + free - the margin))', () => {
  it('diskBoundMb', () => {
    expect(REPLAYS_DISK_MARGIN_MB_ADAPTATION).toBe(2048);
    expect(REPLAYS_DISK_FLOOR_MB_RULING).toBe(2048);                          // R3136: today's budget, no lower
    expect(diskBoundMb(8192, 0, 100 * 1024 * MB)).toBe(8192);                // a large disk: the default
    expect(diskBoundMb(8192, 0, 6144 * MB)).toBe(4096);                      // 6 GiB free, nothing kept: 4 GiB
    expect(diskBoundMb(8192, 0, 6144 * MB + MB / 2)).toBe(4096);             // whole megabytes, rounded down
    expect(diskBoundMb(8192, 3072 * MB, 1024 * MB)).toBe(2048);              // 3 GiB kept, 1 GiB free: 2 GiB, the floor exactly
    expect(diskBoundMb(8192, 100 * MB, MB)).toBe(2048);                      // past the margin by others' files: the floor
    expect(diskBoundMb(8192, 0, 0)).toBe(2048);                              // a full disk: the floor
    expect(diskBoundMb(1024, 0, 6144 * MB)).toBe(1024);                      // never above the budget it bounds
    expect(diskBoundMb(8192, 0, 6144 * MB, 1024)).toBe(5120);                // the margin is a parameter
    expect(diskBoundMb(8192, 0, 0, 2048, 512)).toBe(512);                    // and the floor
  });

  it('at its floor, today\'s 2048 MB: never lower; the margin\'s shortfall said once as a warning (free, margin, floor), no path', async () => {
    const lines: [string, string][] = [];
    const { statfs } = disk(0);
    const d = new DiskBound({ dir: 'X:/replays-under-test', budgetMb: 8192, statfs, log: (l, level) => lines.push([level, l]) });
    expect(await d.bound(100 * MB)).toBe(2048);
    expect(await d.bound(0)).toBe(2048);
    expect(lines).toEqual([['warn', 'replay: retention: the disk is short of its margin with the default budget at its floor: 2048 MB, no lower (0.0 MB free, a margin of 2048 MB, a floor of 2048 MB); the sweep keeps what a 2048 MB budget keeps']]);
    expect(lines[0]![1]).not.toContain('replays-under-test');
    expect(defaultBudgetSweep(d)).toEqual({ bound: d.bound, spareAboveMb: 2048 });   // R3139: a default pass spares as today's
  });

  it('lowers the default on a small disk, said once: the budget used, the free space, the margin -- never the path', async () => {
    const lines: string[] = [];
    const { statfs, asks } = disk(6144 * MB);
    const d = new DiskBound({ dir: 'X:/replays-under-test', budgetMb: 8192, statfs, log: (l) => lines.push(l) });
    expect(await d.bound(0)).toBe(4096);
    expect(await d.bound(MB)).toBe(4097);
    expect(asks).toEqual(['X:/replays-under-test', 'X:/replays-under-test']);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^replay: retention: the disk bounds the default budget: 4096 MB, not 8192 MB \(6144\.0 MB free, a margin of 2048 MB, 0\.0 MB of replays counted\)$/);
    expect(lines[0]).not.toContain('replays-under-test');
  });

  it('a bigint statfs (`{ bigint: true }`) is read the same', async () => {
    const { statfs } = disk(BigInt(6144 * MB));
    expect(await new DiskBound({ dir: 'X', budgetMb: 8192, statfs, log: () => undefined }).bound(0)).toBe(4096);
  });

  it('a large disk says nothing', async () => {
    const lines: string[] = [];
    const { statfs } = disk(100 * 1024 * MB);
    expect(await new DiskBound({ dir: 'X', budgetMb: 8192, statfs, log: (l) => lines.push(l) }).bound(5 * MB)).toBe(8192);
    expect(lines).toEqual([]);
  });

  it('statfs failing, or missing: the default, said once, never thrown, never the error\'s path', async () => {
    const lines: string[] = [];
    const failing: DiskStatFs = async () => { throw Object.assign(new Error('ENOENT: no such file or directory, statfs \'/home/someone/replays\''), { code: 'ENOENT' }); };
    const d = new DiskBound({ dir: 'X', budgetMb: 8192, statfs: failing, log: (l) => lines.push(l) });
    expect(await d.bound(0)).toBe(8192);
    expect(await d.bound(0)).toBe(8192);
    expect(lines).toEqual(['replay: retention: the disk\'s free space was not read (ENOENT): the default budget, 8192 MB, stands unbounded by the disk']);
    const none: string[] = [];
    expect(await new DiskBound({ dir: 'X', budgetMb: 8192, statfs: null, log: (l) => none.push(l) }).bound(0)).toBe(8192);
    expect(none).toEqual(['replay: retention: the disk\'s free space was not read (fs.statfs is not available): the default budget, 8192 MB, stands unbounded by the disk']);
    const odd: string[] = [];
    const nonsense: DiskStatFs = async () => ({ bavail: -1, bsize: 4096 });
    expect(await new DiskBound({ dir: 'X', budgetMb: 8192, statfs: nonsense, log: (l) => odd.push(l) }).bound(0)).toBe(8192);
    expect(odd).toHaveLength(1);
  });
});

describe('the sweep honours the effective budget (`bound`)', () => {
  it('trims to the bound, oldest first, asked once a pass with the bytes it counts', async () => {
    const dir = tempDir();
    const { a, b, c } = await threeReplays(dir);
    const asked: number[] = [];
    const lines: string[] = [];
    const r = await sweep(dir, { budgetMb: 8192, keepDays: 30, now: Date.now(), log: (l) => lines.push(l), bound: (counted) => { asked.push(counted); return 2; } });
    expect(asked).toEqual([3 * MB]);
    expect(r.deleted).toEqual([`${ROOM}/A.s2r`, `${ROOM}/A.s2r.json`]);
    expect([existsSync(a), existsSync(b), existsSync(c)]).toEqual([false, true, true]);
    expect(lines).toEqual([`replay: retention: deleted 1 replays (0 by age, 1 by budget): ${ROOM}/A.s2r, ${ROOM}/A.s2r.json; kept 2 (2.0 of 2 MB, bounded by the disk from 8192 MB, 30 days)`]);
  });

  it('spareAboveMb: the size past which one replay is spared (W36.R7), apart from the trim; absent, budgetMb', async () => {
    const dir = tempDir();
    await threeReplays(dir);
    const r = await sweep(dir, { budgetMb: 8192, keepDays: 30, now: Date.now(), spareAboveMb: 0, bound: () => 0 });
    expect(r.kept).toEqual([]);                                                     // spared at 0 MB: none counted, none trimmed
    expect(r.deleted).toEqual([]);
    expect(r.over.map((o) => o.reason)).toEqual(Array(3).fill(`larger than the whole budget (${MB} bytes > 0 MB): spared by the budget, the operator's`));
  });

  it('a bound above the budget is the budget; a bound that throws leaves the budget', async () => {
    const dir = tempDir();
    await threeReplays(dir);
    const up = await sweep(dir, { budgetMb: 2, keepDays: 30, now: Date.now(), bound: () => 100 });
    expect(up.deleted).toEqual([`${ROOM}/A.s2r`, `${ROOM}/A.s2r.json`]);
    const thrown = await sweep(dir, { budgetMb: 8192, keepDays: 30, now: Date.now(), bound: () => { throw new Error('no disk'); } });
    expect(thrown.kept).toEqual([`${ROOM}/B.s2r`, `${ROOM}/C.s2r`]);
  });

  it('no bound: the budget as before', async () => {
    const dir = tempDir();
    await threeReplays(dir);
    const lines: string[] = [];
    const r = await sweep(dir, { budgetMb: 2, keepDays: 30, now: Date.now(), log: (l) => lines.push(l) });
    expect(r.deleted).toEqual([`${ROOM}/A.s2r`, `${ROOM}/A.s2r.json`]);
    expect(lines[0]).toMatch(/; kept 2 \(2\.0 of 2 MB, 30 days\)$/);
  });
});

// ---- R3136: the floor on an in-memory disk (sizes only: no byte written) ----

const NOW = Date.parse('2026-12-17T12:00:00.000Z');
const HOUR = 3_600_000, DAY = 86_400_000;
const R = 'game_MP2_7';
const goneError = (p: string): Error => Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });

/** A disk under the root `M`: files by '/'-path, each a size, its bytes (a sidecar's) and an mtime; directories implied. */
class MemFs implements RetentionFs {
  readonly files = new Map<string, { size: number; data: Uint8Array; mtimeMs: number }>();
  private static key(p: string): string { return p.replace(/\\/g, '/'); }
  put(rel: string, size: number, mtimeMs = NOW, data: Uint8Array = new Uint8Array(0)): void { this.files.set(`M/${rel}`, { size, data, mtimeMs }); }
  /** A closed replay of `size` bytes ended at `ended`, and its sidecar. */
  replay(rel: string, ended: number, size: number): void {
    this.put(rel, size, ended);
    const at = new Date(ended).toISOString();
    const side: ReplaySidecar = {
      id: replayId(rel), room: 'game/MP2/7', kind: 'game', map: 'MP2', rules: 'classic', gameType: '5', startedAt: at, endedAt: at,
      ticks: 600, bytes: size, reason: 'match-over', players: [{ name: 'Alpha', team: 'seal' }], accounts: [101],
    };
    const text = new TextEncoder().encode(`${JSON.stringify(side)}\n`);
    this.put(`${rel}.json`, text.byteLength, ended, text);
  }
  has(rel: string): boolean { return this.files.has(`M/${rel}`); }
  async list(dir: string): Promise<{ name: string; dir: boolean }[]> {
    const d = MemFs.key(dir), out = new Map<string, boolean>();
    for (const k of this.files.keys()) {
      if (!k.startsWith(`${d}/`)) continue;
      const rest = k.slice(d.length + 1), i = rest.indexOf('/');
      out.set(i < 0 ? rest : rest.slice(0, i), i >= 0);
    }
    if (out.size === 0 && d !== 'M') throw goneError(d);
    return [...out].map(([name, isDir]) => ({ name, dir: isDir }));
  }
  private file(p: string): { size: number; data: Uint8Array; mtimeMs: number } {
    const f = this.files.get(MemFs.key(p));
    if (!f) throw goneError(p);
    return f;
  }
  async size(p: string): Promise<number> { return this.file(p).size; }
  async stat(p: string): Promise<{ size: number; mtimeMs: number }> { const f = this.file(p); return { size: f.size, mtimeMs: f.mtimeMs }; }
  async readFile(p: string): Promise<Uint8Array> { return this.file(p).data; }
  async unlink(p: string): Promise<void> { this.file(p); this.files.delete(MemFs.key(p)); }
  rmdirSync(p: string): void {
    const d = MemFs.key(p);
    if ([...this.files.keys()].some((k) => k.startsWith(`${d}/`))) throw Object.assign(new Error('ENOTEMPTY'), { code: 'ENOTEMPTY' });
  }
}

/** The fixture's one replay larger than today's 2048 MB (W36.R7: spared today): its size and how long ago it ended. */
interface Big { mb: number; agoMs: number }
const BIG_OLDER: Big = { mb: 2300, agoMs: 7 * HOUR };

/**
 * The fixture: OLD past the 30 days; BIG, by default 2300 MiB and older than the rest -- larger than today's whole 2048 MB
 * budget (W36.R7: spared); R1..R6, 500 MiB each, R1 the oldest -- 3000 MiB that today's 2048 MB budget trims to 2000 (R1
 * and R2 go). And three files being written: LIVE's `.part` (its recording open), FIN's `.s2r` (finished, its sidecar not
 * yet written: live), and another process's FRESH `.part` an hour old.
 */
function fixture(big: Big = BIG_OLDER): MemFs {
  const fs = new MemFs();
  fs.replay(`${R}/OLD.s2r`, NOW - 40 * DAY, 500 * MB);
  fs.replay(`${R}/BIG.s2r`, NOW - big.agoMs, big.mb * MB);
  for (let i = 1; i <= 6; i++) fs.replay(`${R}/R${i}.s2r`, NOW - (7 - i) * HOUR, 500 * MB);
  fs.put(`${R}/LIVE.s2r.part`, 900 * MB);
  fs.put(`${R}/FIN.s2r`, 700 * MB);
  fs.put(`${R}/FRESH.s2r.part`, 900 * MB, NOW - HOUR);
  return fs;
}
const BEING_WRITTEN = [`${R}/LIVE.s2r.part`, `${R}/FIN.s2r`, `${R}/FRESH.s2r.part`];
const live = (rel: string): boolean => rel === `${R}/LIVE.s2r` || rel === `${R}/FIN.s2r`;

/** Today's pass: the 2048 MB budget, no bound. */
const today = (big?: Big): Promise<SweepResult> => sweep('M', { budgetMb: 2048, keepDays: 30, now: NOW, fs: fixture(big), live });
/**
 * The default's pass on a disk with `free` bytes free, with the options a default budget's store hands its sweep
 * (`defaultBudgetSweep`: the bound, R3139's spare); its lines kept, and the bytes the bound was asked with.
 */
async function bounded(free: number, big?: Big): Promise<{ r: SweepResult; fs: MemFs; lines: [string, string][]; asked: number[] }> {
  const fs = fixture(big), lines: [string, string][] = [], asked: number[] = [];
  const d = new DiskBound({ dir: 'M', budgetMb: REPLAYS_BUDGET_MB_OWNER, statfs: disk(free).statfs, log: (l, level) => lines.push([level, l]) });
  const o = defaultBudgetSweep(d);
  const r = await sweep('M', { budgetMb: REPLAYS_BUDGET_MB_OWNER, keepDays: 30, now: NOW, fs, live, ...o, bound: (c) => { asked.push(c); return o.bound(c); } });
  return { r, fs, lines, asked };
}
const sizeOf = (rels: string[]): number => rels.reduce((n, rel) => n + (rel.includes('/BIG.') ? 2300 : 500) * MB, 0);

describe('R3136: a disk others filled never costs a replay today\'s 2048 MB budget keeps', () => {
  it('today\'s pass on the fixture (the reference): OLD by age, R1 and R2 by budget; BIG spared; the three being written untouched', async () => {
    const t = await today();
    expect(t.deleted).toEqual([`${R}/OLD.s2r`, `${R}/OLD.s2r.json`, `${R}/R1.s2r`, `${R}/R1.s2r.json`, `${R}/R2.s2r`, `${R}/R2.s2r.json`]);
    expect(t.kept).toEqual([`${R}/R3.s2r`, `${R}/R4.s2r`, `${R}/R5.s2r`, `${R}/R6.s2r`]);
    expect(t.over.map((o) => o.file)).toEqual([`${R}/BIG.s2r`, `${R}/FIN.s2r`, `${R}/FRESH.s2r.part`, `${R}/LIVE.s2r.part`]);
  });

  for (const [what, free] of [['a full disk (0 free)', 0], ['a tiny free space (1 MiB)', MB]] as const) {
    it(`${what}: held at the floor, the same survivors, deletes and untouched files as today's pass; within 2048 MB; one warning`, async () => {
      const t = await today();
      const { r, lines } = await bounded(free);
      expect(r).toEqual(t);
      expect(sizeOf(r.kept)).toBeLessThanOrEqual(2048 * MB);
      expect(lines).toEqual([['warn', `replay: retention: the disk is short of its margin with the default budget at its floor: 2048 MB, no lower (${(free / MB).toFixed(1)} MB free, a margin of 2048 MB, a floor of 2048 MB); the sweep keeps what a 2048 MB budget keeps`]]);
    });
  }

  it('R3139 (reader A\'s F3): one replay of 2049-8192 MiB -- spared and not counted, as today -- older or newest, at any free space: the same survivors', async () => {
    expect(REPLAYS_DEFAULT_SPARE_MB_RULING).toBe(2048);                     // W36.R7's whole budget until LATER 900
    expect(REPLAYS_DEFAULT_SPARE_MB_RULING).toBe(REPLAYS_DISK_FLOOR_MB_RULING);   // two jobs, one value today
    const NEWEST: Big = { mb: 7000, agoMs: HOUR / 2 };                       // reader A's probe: counted at 8192, it cost small ones
    for (const big of [BIG_OLDER, NEWEST, { mb: 8192, agoMs: 9 * HOUR }]) {
      const t = await today(big);
      for (const free of [0, MB, 1148 * MB, 10_000 * MB, 100 * 1024 * MB]) {
        const { r } = await bounded(free, big);
        for (const rel of t.kept) expect(r.kept, `${big.mb} MiB, ${free / MB} MB free: ${rel}`).toContain(rel);
        expect(r.over.map((o) => o.file), `${big.mb} MiB, ${free / MB} MB free`).toContain(`${R}/BIG.s2r`);
        expect(r.deleted, `${big.mb} MiB, ${free / MB} MB free`).not.toContain(`${R}/BIG.s2r`);
      }
    }
  });

  it('a spared replay is not counted, yet its megabytes count as used disk: the bound is asked without them and never goes under the floor', async () => {
    const BIGGER: Big = { mb: 5000, agoMs: 7 * HOUR };
    const t = await today(BIGGER);
    const { r, lines, asked } = await bounded(0, BIGGER);
    expect(asked).toEqual([3500 * MB]);                                      // OLD and R1..R6; BIG's 5000 left to the free space
    expect(r).toEqual(t);
    expect(lines).toEqual([['warn', 'replay: retention: the disk is short of its margin with the default budget at its floor: 2048 MB, no lower (0.0 MB free, a margin of 2048 MB, a floor of 2048 MB); the sweep keeps what a 2048 MB budget keeps']]);
  });

  it('a set budget changes nothing: W36.R7 measures against the set budget, as today (a set 8192 counts a 7000 MiB replay)', async () => {
    const NEWEST: Big = { mb: 7000, agoMs: HOUR / 2 };
    const set = await sweep('M', { budgetMb: 8192, keepDays: 30, now: NOW, fs: fixture(NEWEST), live });
    // 3000 + 7000 MiB counted against 8192: the four oldest small ones go, BIG and the two newest stay
    expect(set.deleted).toEqual([`${R}/OLD.s2r`, `${R}/OLD.s2r.json`, ...[1, 2, 3, 4].flatMap((i) => [`${R}/R${i}.s2r`, `${R}/R${i}.s2r.json`])]);
    expect(set.kept).toEqual([`${R}/BIG.s2r`, `${R}/R5.s2r`, `${R}/R6.s2r`]);
  });

  it('a bound between 2048 and 8192 still lowers the default: it trims, and only replays today\'s pass also deletes', async () => {
    const t = await today();
    const wide = await bounded(100 * 1024 * MB);                                     // a large disk: the default, 8192
    expect(wide.r.deleted).toEqual([`${R}/OLD.s2r`, `${R}/OLD.s2r.json`]);
    expect(wide.lines).toEqual([]);
    // 3500 MiB counted (OLD and R1..R6; BIG spared), 1148 MiB free: 3500 + 1148 - 2048 = 2600 MB
    const mid = await bounded(1148 * MB);
    expect(mid.r.deleted).toEqual([`${R}/OLD.s2r`, `${R}/OLD.s2r.json`, `${R}/R1.s2r`, `${R}/R1.s2r.json`]);
    expect(mid.r.kept).toEqual([`${R}/R2.s2r`, `${R}/R3.s2r`, `${R}/R4.s2r`, `${R}/R5.s2r`, `${R}/R6.s2r`]);
    for (const rel of mid.r.deleted) expect(t.deleted, rel).toContain(rel);
    expect(mid.lines).toEqual([['info', 'replay: retention: the disk bounds the default budget: 2600 MB, not 8192 MB (1148.0 MB free, a margin of 2048 MB, 3500.0 MB of replays counted)']]);
  });

  it('a replay being written (an open recording\'s .part, a .s2r awaiting its sidecar, another process\'s fresh .part) is never touched, at any free space', async () => {
    for (const free of [0, MB, 1148 * MB, 2048 * MB, 100 * 1024 * MB]) {
      const { r, fs } = await bounded(free);
      for (const rel of BEING_WRITTEN) {
        expect(r.deleted, `${rel} at ${free}`).not.toContain(rel);
        expect(r.over.map((o) => o.file), `${rel} at ${free}`).toContain(rel);
        expect(fs.has(rel), `${rel} at ${free}`).toBe(true);
      }
      expect(fs.has(`${R}/BIG.s2r`), `BIG at ${free}`).toBe(true);
    }
  });
});

describe('ReplayFiles: the default bounded by the disk at each sweep; a set budget never asks the disk', () => {
  it('the default on a disk others filled: held at the floor, nothing deleted that today\'s 2048 MB keeps, the warning once across sweeps', async () => {
    const dir = tempDir();
    const { a, b, c } = await threeReplays(dir);
    const lines: string[] = [];
    const { statfs, asks } = disk(0);
    const rf = new ReplayFiles(dir, (l) => lines.push(l), { statfs }, retention({}));
    expect(rf.budgetMb).toBe(8192);
    await recordOne(rf);
    expect([existsSync(a), existsSync(b), existsSync(c)]).toEqual([true, true, true]);
    expect(asks).toEqual([dir]);
    const said = lines.filter((l) => l.includes('short of its margin'));
    expect(said).toEqual(['replay: retention: the disk is short of its margin with the default budget at its floor: 2048 MB, no lower (0.0 MB free, a margin of 2048 MB, a floor of 2048 MB); the sweep keeps what a 2048 MB budget keeps']);
    expect(said[0]).not.toContain(dir);
    await recordOne(rf);
    expect(asks).toHaveLength(2);
    expect(lines.filter((l) => l.includes('short of its margin'))).toHaveLength(1);
    expect(lines.filter((l) => l.includes('bounds the default budget'))).toEqual([]);
  });

  it('the default on a disk between: lowered (said once), nothing deleted under the bound', async () => {
    const dir = tempDir();
    const { a, b, c } = await threeReplays(dir);
    const lines: string[] = [];
    const { statfs } = disk(6144 * MB);
    const rf = new ReplayFiles(dir, (l) => lines.push(l), { statfs }, retention({}));
    await recordOne(rf);
    expect([existsSync(a), existsSync(b), existsSync(c)]).toEqual([true, true, true]);
    // 3 MiB and the new file counted, 6144 MiB free: floor(3 + 6144 - 2048) = 4099 MB
    expect(lines.filter((l) => l.includes('bounds the default budget'))).toEqual([
      'replay: retention: the disk bounds the default budget: 4099 MB, not 8192 MB (6144.0 MB free, a margin of 2048 MB, 3.0 MB of replays counted)',
    ]);
  });

  it('an open recording\'s .part is never touched by the bound, at a full disk', async () => {
    const dir = tempDir();
    await threeReplays(dir);
    const { statfs } = disk(0);
    const rf = new ReplayFiles(dir, () => undefined, { statfs }, retention({}));
    const open = rf.open(header('2026-12-17T10:00:00.000Z'), 'game/MP72/9', 1, { accounts: () => [101] });
    open.snapshot(1, [], undefined, ENV);                                   // flushEvery 1: the .part is written
    await until(() => existsSync(join(dir, 'game_MP72_9', '2026-12-17T10-00-00.000Z.s2r.part')));
    await recordOne(rf);                                                    // another's finish: a sweep at the floor
    expect(existsSync(join(dir, 'game_MP72_9', '2026-12-17T10-00-00.000Z.s2r.part'))).toBe(true);
    open.close('removed');
    await rf.idle();
    expect(existsSync(join(dir, 'game_MP72_9', '2026-12-17T10-00-00.000Z.s2r'))).toBe(true);
  });

  it('a small set budget wins: trimmed to it, the disk never asked', async () => {
    const dir = tempDir();
    const { a, b, c } = await threeReplays(dir);
    const { statfs, asks } = disk(100 * 1024 * MB);
    const rf = new ReplayFiles(dir, () => undefined, { statfs }, retention({ REPLAYS_BUDGET_MB: '1' }));
    await recordOne(rf);
    expect([existsSync(a), existsSync(b), existsSync(c)]).toEqual([false, false, false]);
    expect(asks).toEqual([]);
  });

  it('a large set budget, above the disk\'s bound, wins: nothing trimmed, the disk never asked', async () => {
    const dir = tempDir();
    const { a, b, c } = await threeReplays(dir);
    const { statfs, asks } = disk(0);
    const rf = new ReplayFiles(dir, () => undefined, { statfs }, retention({ REPLAYS_BUDGET_MB: '100000' }));
    await recordOne(rf);
    expect([existsSync(a), existsSync(b), existsSync(c)]).toEqual([true, true, true]);
    expect(asks).toEqual([]);
  });

  it('statfs failing: the default stands (nothing trimmed), said once, the room\'s recorder untouched', async () => {
    const dir = tempDir();
    const { a, b, c } = await threeReplays(dir);
    const lines: string[] = [];
    const statfs: DiskStatFs = async () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); };
    const rf = new ReplayFiles(dir, (l) => lines.push(l), { statfs }, retention({}));
    await recordOne(rf);
    await recordOne(rf);
    expect([existsSync(a), existsSync(b), existsSync(c)]).toEqual([true, true, true]);
    expect(lines.filter((l) => l.includes('free space was not read'))).toEqual([
      'replay: retention: the disk\'s free space was not read (EACCES): the default budget, 8192 MB, stands unbounded by the disk',
    ]);
    expect(lines.filter((l) => l.includes('stopped') || l.includes('not finished'))).toEqual([]);
  });
});
