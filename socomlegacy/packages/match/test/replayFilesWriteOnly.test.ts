import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROTOCOL_VERSION, SNAPSHOT_HZ, TICK_HZ } from '../../viewer/src/sim';
import { ReplayFiles } from '../src/replay/files';
import { REPLAY_FORMAT_VERSION, type ReplayHeader } from '../src/replay/format';
import type { ReplaySidecar } from '../src/replay/sidecar';

/**
 * SA-7a (the server split; the seat's rulings 13 and §1.6 of the seams read): a match process **writes** its game's
 * replays and never sweeps the host's directory -- N processes sharing one directory would race their sweeps, each blind
 * to the others' live files -- so `ReplayFiles` takes `sweep: false`; and `onWritten` hands each finished file's
 * sidecar (its id) to the process, which sends `replay { id }` up the pipe. Both absent: today's behaviour.
 */

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const header = (startedAt: string): ReplayHeader => ({
  format: REPLAY_FORMAT_VERSION, protocol: PROTOCOL_VERSION, build: { commit: 'abc1234', dirty: false, branch: null, branchCreated: null },
  map: 'MP72', rules: 'classic', gameType: '2', tickHz: TICK_HZ, snapshotHz: SNAPSHOT_HZ, kind: 'game', serverName: null, startedAt, session: null,
});

/** A directory with another process's `.part` two days old: the one-day stale rule's prey under a sweep. */
function withStalePart(): { dir: string; stale: string } {
  const dir = mkdtempSync(join(tmpdir(), 'sa7a-replays-'));
  dirs.push(dir);
  mkdirSync(join(dir, 'game_MP72_9'), { recursive: true });
  const stale = join(dir, 'game_MP72_9', '2026-10-16T00-00-00.000Z.s2r.part');
  writeFileSync(stale, Buffer.from([1, 2, 3]));
  const old = new Date(Date.now() - 2 * 24 * 3600_000);
  utimesSync(stale, old, old);
  return { dir, stale };
}

async function recordOne(files: ReplayFiles): Promise<void> {
  const rec = files.open(header(new Date().toISOString()), 'game/MP72/5', 30, { accounts: () => [101] });
  rec.players(0, [{ id: 1, name: 'Alpha', team: 'seal', role: 'player', char: 0 }]);
  rec.close('removed');
  await files.idle();
}

describe('SA-7a: ReplayFiles for a match process -- write only, each finished file told', () => {
  it('sweep: false -- the finish writes its .s2r and sidecar and sweeps nothing (another\'s stale .part stays)', async () => {
    const { dir, stale } = withStalePart();
    const written: ReplaySidecar[] = [];
    const files = new ReplayFiles(dir, () => undefined, {}, { sweep: false, onWritten: (s) => written.push(s) });
    await recordOne(files);
    expect(existsSync(stale)).toBe(true);
    expect(written).toHaveLength(1);
    expect(written[0]!.room).toBe('game/MP72/5');
    expect(written[0]!.accounts).toEqual([101]);
    expect(written[0]!.id).toMatch(/^[0-9a-f]+$/);
    expect(existsSync(join(dir, 'game_MP72_5'))).toBe(true);
  });

  it('by default the finish sweeps as today: the stale .part goes', async () => {
    const { dir, stale } = withStalePart();
    const files = new ReplayFiles(dir, () => undefined);
    await recordOne(files);
    expect(existsSync(stale)).toBe(false);
  });
});
