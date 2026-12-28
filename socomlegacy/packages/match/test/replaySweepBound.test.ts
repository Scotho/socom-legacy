// R591 (1): runs in '@s2u/match (alone)' (vitest.alone.config.ts), after every other file: its bound is wall-clock.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPLAYS_SWEEP_CAP_PLACEHOLDER, sweep, SweepState } from '../src/replay/retention';
import { replayId, type ReplaySidecar } from '../src/replay/sidecar';
import { REPLAYS_IDLE_LIMIT_MS } from '../src/server';

/**
 * RE-8 (web sprint 38; research 245 §7): the retention sweep's pass is bounded, so the server's stop -- which can wait
 * for two sweeps in a row (research 245 §3, "Its cost") within `REPLAYS_IDLE_LIMIT_MS` -- is never held past it by the
 * sweep at 12,000 replays. Before RE-8 one sweep walked every replay: about 5.9 s a sweep at 12,000 on a development host
 * (a scratch measure, 2026-10-10), so two passed the 10 s. A synthetic `REPLAYS_DIR` on a temporary directory: 12,000
 * replays of one byte each and their sidecars, over 120 room directories. The work is asserted (the entries visited per
 * pass, as PTT-6 asserts the records its fold visits), so a loaded host can slow the timing but not hide a second walk.
 * A replay instrument with no original (REPLAY_ADAPTATION).
 */

const N = 12_000, ROOMS = 120;
const NOW = Date.parse('2026-10-10T00:00:00.000Z');
let dir = '';

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 's2r-bound-'));
  const one = new Uint8Array([0x1f]);
  for (let i = 0; i < N; i++) {
    const room = `game_MP2_${i % ROOMS}`;
    if (i < ROOMS) mkdirSync(join(dir, room));
    const ended = new Date(NOW - 86_400_000 + i * 1000).toISOString();
    const name = `${ended.replace(/:/g, '-')}.s2r`;
    const side: ReplaySidecar = {
      id: replayId(`${room}/${name}`), room: `game/MP2/${i % ROOMS}`, kind: 'game', map: 'MP2', rules: 'classic', gameType: '5',
      startedAt: ended, endedAt: ended, ticks: 60, bytes: 1, reason: 'match-over', players: [{ name: 'A', team: 'seal' }], accounts: [1],
    };
    writeFileSync(join(dir, room, name), one);
    writeFileSync(join(dir, room, `${name}.json`), `${JSON.stringify(side)}\n`);
  }
}, 180_000);
afterAll(() => { if (dir) rmSync(dir, { recursive: true, force: true }); }, 180_000);

describe('RE-8: two sweep passes in a row stay under REPLAYS_IDLE_LIMIT_MS at 12,000 replays', () => {
  it(`each pass visits at most ${REPLAYS_SWEEP_CAP_PLACEHOLDER} entries; the worst of three pairs of passes is under ${REPLAYS_IDLE_LIMIT_MS} ms`, async () => {
    const state = new SweepState();
    const opts = { budgetMb: 2048, keepDays: 30, now: NOW, state, log: () => undefined };
    let worst = 0;
    for (let pair = 0; pair < 3; pair++) {
      const t0 = performance.now();
      await sweep(dir, opts);
      expect(state.visited).toBe(REPLAYS_SWEEP_CAP_PLACEHOLDER);   // the work: a full pass is exactly the cap, never more
      await sweep(dir, opts);
      expect(state.visited).toBe(REPLAYS_SWEEP_CAP_PLACEHOLDER);
      worst = Math.max(worst, performance.now() - t0);
    }
    expect(state.roundDone).toBe(false);                   // 6 passes of 2,000 of the 24,121 entries: the round goes on
    // What they judged, each once: the top's listing, then whole rooms (a listing, then each .s2r before its sidecar).
    const visits = 6 * REPLAYS_SWEEP_CAP_PLACEHOLDER - 1, perRoom = 1 + 2 * (N / ROOMS);
    const whole = Math.floor(visits / perRoom), rest = visits - whole * perRoom;
    expect(state.known.size).toBe(whole * (N / ROOMS) + Math.ceil(Math.max(0, rest - 1) / 2));
    expect(worst).toBeLessThan(REPLAYS_IDLE_LIMIT_MS);
  }, 120_000);

  it(`RE-8 review: a pair of passes that each delete up to ${REPLAYS_SWEEP_CAP_PLACEHOLDER} replays (an age backlog: two unlinks each) is under ${REPLAYS_IDLE_LIMIT_MS} ms`, async () => {
    const state = new SweepState();
    const opts = { budgetMb: 2048, keepDays: 30, now: NOW, state, log: () => undefined };
    for (let i = 0; i < 3; i++) await sweep(dir, opts);    // walked while young: about 3,000 replays known, none deleted
    const later = { ...opts, now: NOW + 40 * 86_400_000 }; // then every one is past keepDays: the backlog
    const replaysIn = (r: { deleted: string[] }): number => r.deleted.filter((d) => d.endsWith('.s2r')).length;
    const t0 = performance.now();
    const first = await sweep(dir, later);
    const one = performance.now() - t0;
    const second = await sweep(dir, later);
    const pair = performance.now() - t0;
    expect(replaysIn(first)).toBe(REPLAYS_SWEEP_CAP_PLACEHOLDER);   // the work: the cap's deletes, 2 unlinks each, and a full walk
    expect(first.deleted.filter((d) => d.endsWith('.s2r.json'))).toHaveLength(REPLAYS_SWEEP_CAP_PLACEHOLDER);
    expect(state.visited).toBe(REPLAYS_SWEEP_CAP_PLACEHOLDER);
    expect(replaysIn(second)).toBeGreaterThan(0);
    expect(replaysIn(second)).toBeLessThanOrEqual(REPLAYS_SWEEP_CAP_PLACEHOLDER);
    expect(one).toBeLessThan(REPLAYS_IDLE_LIMIT_MS);
    expect(pair).toBeLessThan(REPLAYS_IDLE_LIMIT_MS);
  }, 120_000);

  it(`RE-8 re-review: a pair of passes whose budget re-stats ${REPLAYS_SWEEP_CAP_PLACEHOLDER} known replays and then deletes is under ${REPLAYS_IDLE_LIMIT_MS} ms`, async () => {
    const state = new SweepState();
    const opts = { budgetMb: 2048, keepDays: 30, now: NOW, state, log: () => undefined };
    for (let i = 0; i < 3; i++) await sweep(dir, opts);    // walked under a large budget: about 3,000 replays known
    // A budget of 2,100 bytes over 1-byte replays: the re-stat finds 2,000 (the cap) without passing it, and the budget
    // then deletes the oldest known down to it.
    const tight = { ...opts, budgetMb: 2100 / (1024 * 1024) };
    const replaysIn = (r: { deleted: string[] }): number => r.deleted.filter((d) => d.endsWith('.s2r')).length;
    const t0 = performance.now();
    const first = await sweep(dir, tight);
    const one = performance.now() - t0;
    expect(state.restated).toBe(REPLAYS_SWEEP_CAP_PLACEHOLDER);   // the work: the cap's re-stats, a full walk, the deletes
    expect(state.visited).toBe(REPLAYS_SWEEP_CAP_PLACEHOLDER);
    expect(replaysIn(first)).toBeGreaterThan(1000);
    expect(replaysIn(first)).toBeLessThanOrEqual(REPLAYS_SWEEP_CAP_PLACEHOLDER);
    const second = await sweep(dir, tight);
    const pair = performance.now() - t0;
    expect(state.restated).toBe(REPLAYS_SWEEP_CAP_PLACEHOLDER);
    expect(replaysIn(second)).toBeLessThanOrEqual(REPLAYS_SWEEP_CAP_PLACEHOLDER);
    expect(one).toBeLessThan(REPLAYS_IDLE_LIMIT_MS);
    expect(pair).toBeLessThan(REPLAYS_IDLE_LIMIT_MS);
  }, 120_000);
});
