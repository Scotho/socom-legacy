import { afterAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPLAYS_DISK_MARGIN_MB_ADAPTATION, type DiskStatFs } from '../../match/src/replay/diskBound';
import { replaysRetentionEnv } from '../../match/src/replay/files';
import { MB } from '../../match/src/replay/retention';
import { replayId, writeSidecar, type ReplaySidecar } from '../../match/src/replay/sidecar';
import { HostReplays } from '../src/replays';

/**
 * LATER 900 (product track, a deploy default): the host's supervisor sweeps `<HOST_DATA_DIR>/replays` with the budget
 * `hostEnv` read -- the owner's 8192 MB when `REPLAYS_BUDGET_MB` is unset, bounded at each sweep by the disk's free space
 * less `REPLAYS_DISK_MARGIN_MB_ADAPTATION`, never below today's 2048 MB (`REPLAYS_DISK_FLOOR_MB_RULING`, R3136); a set
 * budget always wins and never asks the disk. `statfs` is faked (no disk filled); replays of 1 MiB in a temporary directory.
 */

const dirs: string[] = [];
afterAll(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tempDir = (): string => { const d = mkdtempSync(join(tmpdir(), 'l900-host-')); dirs.push(d); return d; };

const ROOM = 'game_MP2_7';
async function plant(dir: string, name: string, agoMs: number): Promise<string> {
  const rel = `${ROOM}/${name}.s2r`;
  mkdirSync(join(dir, ROOM), { recursive: true });
  const file = join(dir, ROOM, `${name}.s2r`);
  writeFileSync(file, Buffer.alloc(MB));
  const ended = new Date(Date.now() - agoMs).toISOString();
  const side: ReplaySidecar = {
    id: replayId(rel), room: 'game/MP2/7', kind: 'game', map: 'MP2', rules: 'classic', gameType: '5',
    startedAt: ended, endedAt: ended, ticks: 600, bytes: MB, reason: 'match-over', players: [{ name: 'Alpha', team: 'seal' }], accounts: [101],
  };
  await writeSidecar(file, side);
  return file;
}
async function three(dir: string): Promise<string[]> {
  const HOUR = 3_600_000;
  return [await plant(dir, 'A', 3 * HOUR), await plant(dir, 'B', 2 * HOUR), await plant(dir, 'C', HOUR)];
}
/** The retention the environment gives, a refusal thrown (the cases below set only good values). */
function retention(env: Parameters<typeof replaysRetentionEnv>[0]): Exclude<ReturnType<typeof replaysRetentionEnv>, { error: string }> {
  const r = replaysRetentionEnv(env);
  if ('error' in r) throw new Error(r.error);
  return r;
}
function disk(free: number): { statfs: DiskStatFs; asks: number } {
  const o = { asks: 0, statfs: (async () => { o.asks++; return { bavail: Math.floor(free / 4096), bsize: 4096 }; }) as DiskStatFs };
  return o;
}

describe('LATER 900: the host\'s replays -- the default bounded by the disk, a set budget the operator\'s', () => {
  it('unset, on a disk others filled: held at the floor (R3136, today\'s 2048 MB) -- nothing deleted, a structured warning once', async () => {
    const dir = tempDir();
    const files = await three(dir);
    const lines: Record<string, unknown>[] = [];
    const gone: string[][] = [];
    const d = disk(0);
    const replays = new HostReplays({ dir, retention: retention({}), statfs: d.statfs, log: (l) => lines.push(l), onGone: (ids) => gone.push(ids) });
    expect(replays.budgetMb).toBe(8192);
    replays.sweep();
    await replays.idle();
    expect(files.map((f) => existsSync(f))).toEqual([true, true, true]);
    expect(gone).toEqual([]);
    expect(d.asks).toBe(1);
    expect(lines).toEqual([{ level: 'warn', msg: 'replay: retention: the disk is short of its margin with the default budget at its floor: 2048 MB, no lower (0.0 MB free, a margin of 2048 MB, a floor of 2048 MB); the sweep keeps what a 2048 MB budget keeps' }]);
    replays.sweep();
    await replays.idle();
    expect(d.asks).toBe(2);
    expect(lines).toHaveLength(1);
  });

  it('unset, on a disk between: lowered at the start\'s sweep, said once in a structured line', async () => {
    const dir = tempDir();
    const files = await three(dir);
    const lines: Record<string, unknown>[] = [];
    const d = disk(REPLAYS_DISK_MARGIN_MB_ADAPTATION * MB + 4096 * MB);   // 3 MiB counted, 6144 MiB free: 4099 MB
    const replays = new HostReplays({ dir, retention: retention({}), statfs: d.statfs, log: (l) => lines.push(l) });
    replays.sweep();
    await replays.idle();
    expect(files.map((f) => existsSync(f))).toEqual([true, true, true]);
    expect(lines).toEqual([{ level: 'info', msg: 'replay: retention: the disk bounds the default budget: 4099 MB, not 8192 MB (6144.0 MB free, a margin of 2048 MB, 3.0 MB of replays counted)' }]);
  });

  it('a set budget above the disk\'s bound wins: nothing trimmed, the disk never asked', async () => {
    const dir = tempDir();
    const files = await three(dir);
    const d = disk(0);
    const replays = new HostReplays({ dir, retention: retention({ REPLAYS_BUDGET_MB: '100000' }), statfs: d.statfs });
    replays.sweep();
    await replays.idle();
    expect(files.map((f) => existsSync(f))).toEqual([true, true, true]);
    expect(d.asks).toBe(0);
  });

  it('a small set budget wins on a large disk: trimmed to it, the disk never asked', async () => {
    const dir = tempDir();
    const files = await three(dir);
    const d = disk(100 * 1024 * MB);
    const replays = new HostReplays({ dir, retention: retention({ REPLAYS_BUDGET_MB: '1' }), statfs: d.statfs });
    replays.sweep();
    await replays.idle();
    expect(files.map((f) => existsSync(f))).toEqual([false, false, true]);
    expect(d.asks).toBe(0);
  });

  it('statfs failing: the default stands, a warning once, the sweep goes on', async () => {
    const dir = tempDir();
    const files = await three(dir);
    const lines: Record<string, unknown>[] = [];
    const statfs: DiskStatFs = async () => { throw Object.assign(new Error('ENOSYS'), { code: 'ENOSYS' }); };
    const replays = new HostReplays({ dir, retention: retention({}), statfs, log: (l) => lines.push(l) });
    replays.sweep();
    await replays.idle();
    replays.sweep();
    await replays.idle();
    expect(files.map((f) => existsSync(f))).toEqual([true, true, true]);
    expect(lines).toEqual([{ level: 'warn', msg: 'replay: retention: the disk\'s free space was not read (ENOSYS): the default budget, 8192 MB, stands unbounded by the disk' }]);
  });
});
