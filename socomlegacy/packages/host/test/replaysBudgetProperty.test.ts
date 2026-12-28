import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ReplayRetention } from '../../match/src/replay/files';
import type { RetentionFs } from '../../match/src/replay/retention';
import { KINDS, MemDisk, NOW, Rng, store } from '../../match/test/helpers/replayStores';

/**
 * Reader B's F1 (LATER 900, R3136, R3139; GUARDED: a sweep that deletes stored data): **the host's supervisor's
 * `HostReplays` with no budget handed in -- no retention, or one with none -- is the default**, so its sweep keeps every
 * closed replay today's 2048 MB sweep keeps, as `hostEnv`'s unset budget does. Seeded stores on an in-memory disk (match
 * `test/helpers/replayStores`: sizes only); `HostReplays` sweeps its directory with node's file operations, so the
 * sweep it calls is wrapped here to run over the store, its options -- the budget, the days, the bound, the spare -- as
 * `HostReplays` hands them. Its `statfs` is the store's fake. A set budget is checked too: today's at that budget.
 */

const swept = vi.hoisted(() => ({ fs: undefined as RetentionFs | undefined }));
vi.mock('../../match/src/replay/retention', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../match/src/replay/retention')>();
  return { ...real, sweep: (dir: string, opts: Parameters<typeof real.sweep>[1]) => real.sweep(dir, swept.fs ? { ...opts, fs: swept.fs } : opts) };
});
const { HostReplays } = await import('../src/replays');
const { MB, sweep } = await import('../../match/src/replay/retention');

const STORES = 240;
let root = '';
beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'l900-host-prop-')); });
afterAll(() => { rmSync(root, { recursive: true, force: true }); });

/** One store swept by a `HostReplays` made by `make` over it, and by today's sweep at `todayMb` over its copy. */
async function both(disk: MemDisk, todayMb: number, make: (statfs: ReturnType<MemDisk['fs']>['statfs']) => InstanceType<typeof HostReplays>) {
  const todays = disk.clone();
  const t = await sweep(root, { budgetMb: todayMb, keepDays: 30, now: NOW, fs: todays.fs() });
  const replays = make(disk.fs().statfs);
  swept.fs = disk.fs();
  try {
    replays.sweep();
    await replays.idle(60_000);
  } finally {
    swept.fs = undefined;
  }
  return { t, todays };
}

describe('reader B\'s F1: HostReplays with no budget handed in is the default (R3136, R3139)', () => {
  it(`${STORES} seeded stores, no retention or none with a budget: every closed replay today's 2048 MB sweep keeps, it keeps`, async () => {
    const rng = new Rng(902);
    const none: (Partial<ReplayRetention> | undefined)[] = [undefined, {}, { keepDays: 30 }];
    const lost: string[] = [];
    let over2048 = 0, todayTrims = 0, smallFree = 0;
    for (let s = 0; s < STORES; s++) {
      const disk = store(KINDS[s % KINDS.length]!, rng, root);
      const r = none[s % none.length];
      const { t } = await both(disk, 2048, (statfs) => new HostReplays({ dir: root, now: () => NOW, ...(statfs ? { statfs } : {}), ...(r ? { retention: r } : {}) }));
      for (const rel of t.kept) if (!disk.has(rel)) lost.push(`store ${s} (${(disk.free / MB).toFixed(1)} MB free): ${rel}`);
      if (disk.holdsOver(2048) || t.over.some((o) => o.reason.startsWith('larger than'))) over2048++;
      if (t.deleted.some((rel) => rel.endsWith('.s2r'))) todayTrims++;
      if (disk.free < 2048 * MB) smallFree++;
    }
    expect(lost.slice(0, 8), `${lost.length} closed replays today keeps, lost by HostReplays with no budget`).toEqual([]);
    expect(over2048).toBeGreaterThan(50);
    expect(todayTrims).toBeGreaterThan(50);
    expect(smallFree).toBeGreaterThan(50);
  });

  it('a set budget changes nothing: its sweep is today\'s at that budget, exactly', async () => {
    const rng = new Rng(8);
    for (let s = 0; s < 60; s++) {
      const disk = store(KINDS[s % KINDS.length]!, rng, root);
      const set = [512, 2048, 8192, 100000][s % 4]!;
      const r: Partial<ReplayRetention> = s % 8 < 4 ? { budgetMb: set, keepDays: 30, budgetDefault: false } : { budgetMb: set };
      const { todays } = await both(disk, set, (statfs) => new HostReplays({ dir: root, now: () => NOW, ...(statfs ? { statfs } : {}), retention: r }));
      expect([...disk.files.keys()].sort(), `store ${s}, ${set} MB set`).toEqual([...todays.files.keys()].sort());
    }
  });
});
