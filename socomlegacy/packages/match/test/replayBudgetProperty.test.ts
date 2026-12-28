import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ReplayFiles, replaysRetentionEnv, type ReplayRetention } from '../src/replay/files';
import { MB, sweep } from '../src/replay/retention';
import { DAY, ENV, KINDS, MemDisk, NOW, replayHeader, Rng, store } from './helpers/replayStores';

/**
 * LATER 900, R3136 and R3139 (the main controller's rulings; product track, a deploy default; GUARDED: a sweep that
 * deletes stored data): **with no budget set, every closed replay today's sweep keeps, the new sweep keeps**, and a live
 * `.part` is never touched. Reader A's probe of the head ae0ebbba34 (4,000 stores, its scratch `probe.ts`) made a
 * property test: seeded and deterministic, a few hundred stores, in memory (`./helpers/replayStores`: sizes only).
 *
 * Each store is swept twice from the same files at the same instant: by **today's sweep** -- `sweep` with the 2048 MB
 * budget and no bound, as every box ran before LATER 900 -- and by **the new sweep**: a `ReplayFiles` over the in-memory
 * store and its fake `statfs`, its own sweep asked as a finish asks it. "No budget set" is both of its ways: central's
 * from an unset environment (`replaysRetentionEnv({})`, `budgetDefault`), and reader B's F1 -- a `ReplayFiles` handed no
 * retention, or one with no budget (`tools/mp-bots.ts`' `--spawn-server --replays`), which is the default too. The live
 * `.part`s are the `ReplayFiles`' own open recordings (some three days quiet: never stale while live); today's sweep is
 * told the same ones live. The stores cover replays over 2048 MB (spared by W36.R7 today), small and zero free space,
 * about two default budgets' worth of counted bytes, orphans, stale and fresh `.part`s of no recording. A set budget is
 * checked too: its sweep is today's at that budget, exactly.
 */

const STORES = 480;

/** The retention the environment gives, a refusal thrown (the cases here set only good values). */
function retention(env: Parameters<typeof replaysRetentionEnv>[0]): Exclude<ReturnType<typeof replaysRetentionEnv>, { error: string }> {
  const r = replaysRetentionEnv(env);
  if ('error' in r) throw new Error(r.error);
  return r;
}

/** Up to two recordings open in `rf` (their `.part` flushed), some made three days quiet; their `<room>/<name>.s2r`. */
async function openSome(rf: ReplayFiles, disk: MemDisk, rng: Rng): Promise<string[]> {
  const live: string[] = [];
  for (let k = 0, n = rng.between(0, 2); k < n; k++) {
    const room = rng.between(0, 2), at = new Date(NOW - (k + 1) * 1000).toISOString();
    const rec = rf.open(replayHeader(at), `game/MP${room}/1`, 1);
    rec.snapshot(1, [], undefined, ENV);
    const rel = `game_MP${room}_1/${at.replace(/:/g, '-')}.s2r`;
    for (let i = 0; i < 50 && !disk.has(`${rel}.part`); i++) await new Promise((ok) => setImmediate(ok));
    expect(disk.has(`${rel}.part`), `${rel}.part written`).toBe(true);
    if (rng.next() < 0.5) disk.get(`${rel}.part`)!.mtimeMs = NOW - 3 * DAY;   // quiet three days: still live, never stale
    live.push(rel);
  }
  return live;
}

/** `ReplayFiles`' own sweep, asked as a finish asks it (the sweep after a finish, PT-25), and waited for. */
async function sweepOf(rf: ReplayFiles): Promise<void> {
  (rf as unknown as { askSweep(): void }).askSweep();
  await rf.idle();
}

/**
 * The property over `STORES` seeded stores, each new sweep a `ReplayFiles` built by `make` with no budget set: what today
 * keeps, it keeps; no live `.part` touched; and the cases all reached.
 */
async function property(seed: number, make: (disk: MemDisk, log: (l: string) => void, s: number) => ReplayFiles): Promise<void> {
  const rng = new Rng(seed);
  const lost: string[] = [], liveTouched: string[] = [];
  const seen = { over2048: 0, zeroFree: 0, smallFree: 0, twoBudgets: 0, todayTrims: 0, floored: 0, lowered: 0, liveParts: 0, newKeepsMore: 0 };
  for (let s = 0; s < STORES; s++) {
    const kind = KINDS[s % KINDS.length]!;
    const disk = store(kind, rng, 'M');
    const lines: string[] = [];
    const rf = make(disk, (l) => lines.push(l), s);
    const live = await openSome(rf, disk, rng);
    const todays = disk.clone();
    const t = await sweep('M', { budgetMb: 2048, keepDays: 30, now: NOW, fs: todays.fs(), live: (rel) => live.includes(rel) });
    await sweepOf(rf);
    for (const rel of t.kept) if (!disk.has(rel)) lost.push(`store ${s} (${kind}, ${(disk.free / MB).toFixed(1)} MB free): ${rel}`);
    for (const rel of live) if (!disk.has(`${rel}.part`)) liveTouched.push(`store ${s}: ${rel}.part`);
    if (todays.holdsOver(2048) || disk.holdsOver(2048) || t.over.some((o) => o.reason.startsWith('larger than'))) seen.over2048++;
    if (disk.free < MB) seen.zeroFree++;
    if (disk.free < 2048 * MB) seen.smallFree++;
    if (kind === 'twoBudgets') seen.twoBudgets++;
    if (t.deleted.some((rel) => rel.endsWith('.s2r'))) seen.todayTrims++;
    if (lines.some((l) => l.includes('short of its margin'))) seen.floored++;
    if (lines.some((l) => l.includes('bounds the default budget'))) seen.lowered++;
    if (disk.files.size > todays.files.size) seen.newKeepsMore++;
    seen.liveParts += live.length;
  }
  expect(lost.slice(0, 8), `${lost.length} closed replays today keeps, lost by the new sweep`).toEqual([]);
  expect(liveTouched.slice(0, 8), `${liveTouched.length} live .part touched`).toEqual([]);
  const reached = JSON.stringify(seen);
  expect(seen.over2048, reached).toBeGreaterThan(100);
  expect(seen.zeroFree, reached).toBeGreaterThan(20);
  expect(seen.smallFree, reached).toBeGreaterThan(100);
  expect(seen.twoBudgets, reached).toBe(STORES / KINDS.length);
  expect(seen.todayTrims, reached).toBeGreaterThan(100);
  expect(seen.floored, reached).toBeGreaterThan(20);
  expect(seen.lowered, reached).toBeGreaterThan(5);
  expect(seen.liveParts, reached).toBeGreaterThan(200);
  expect(seen.newKeepsMore, reached).toBeGreaterThan(50);
}

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW); });
afterAll(() => { vi.useRealTimers(); });

describe('R3136 + R3139, a property: with no budget set, every closed replay today\'s sweep keeps, the new sweep keeps', () => {
  it(`${STORES} seeded stores, REPLAYS_BUDGET_MB unset (central's): none lost against today's 2048 MB sweep, no live .part touched; the cases all reached`, async () => {
    await property(900, (disk, log) => new ReplayFiles('M', log, disk.fs(), retention({})));
  });

  it(`reader B's F1: ${STORES} seeded stores, a ReplayFiles handed no retention or none with a budget (mp-bots' --replays): the same`, async () => {
    const none: (Partial<ReplayRetention> | undefined)[] = [undefined, {}, { keepDays: 30 }];
    await property(901, (disk, log, s) => {
      const r = none[s % none.length];
      return r === undefined ? new ReplayFiles('M', log, disk.fs()) : new ReplayFiles('M', log, disk.fs(), r);
    });
  });

  it('a set budget changes nothing: its sweep is today\'s at that budget, exactly (W36.R7 measured against it), on every store', async () => {
    const rng = new Rng(7);
    for (let s = 0; s < 120; s++) {
      const kind = KINDS[s % KINDS.length]!;
      const disk = store(kind, rng, 'M');
      const set = ['512', '2048', '8192', '100000'][s % 4]!;
      // set by the environment, or handed in as a budget (a test's, a tool's): both a set budget
      const r = s % 8 < 4 ? retention({ REPLAYS_BUDGET_MB: set }) : { budgetMb: Number(set) };
      const rf = new ReplayFiles('M', () => undefined, disk.fs(), r);
      const live = await openSome(rf, disk, rng);
      const todays = disk.clone();
      const t = await sweep('M', { budgetMb: Number(set), keepDays: 30, now: NOW, fs: todays.fs(), live: (rel) => live.includes(rel) });
      await sweepOf(rf);
      expect([...disk.files.keys()].sort(), `store ${s}, ${set} MB set`).toEqual([...todays.files.keys()].sort());
      expect(t.kept.every((rel) => disk.has(rel)), `store ${s}`).toBe(true);
    }
  });
});
