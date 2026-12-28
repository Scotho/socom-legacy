// @vitest-environment node
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { loadSimMap } from '../src/simMap';
import { PROTOCOL_VERSION, TICK_HZ } from '../src/sim';
import { Room, type Conn } from '../../match/src/room';
import { eliminationWatch } from '../e2e/breachWatch';

/**
 * LATER 2485 (issue #1088; PRODUCT track, a test instrument): `breachLines.spec.ts` slept a fixed 20 s of WALL CLOCK for
 * MP61's elimination watch -- the room's `start` waits, 5 + 10 s on BREACH (`../src/net/rules.ts` `modeRules`,
 * `eliminationWatchS`; research 174 section 2, 192 s2.1), counted on the room's ticks from the round's start
 * (`Room.clock`) -- so a loaded box, whose room ticks behind the wall, could eliminate the SEALs before the watch looked.
 * The spec now waits on the room's own state: `../e2e/breachWatch.ts` `eliminationWatch`, through the harness's `watch`
 * op. Pinned here: the reader on hand-built rooms; and, on the dev disc's MP61, the reader's first watching tick is the
 * very tick the room decides a round whose SEALs were all dead from its start (skipped without the disc).
 */

const BREACH = 1;
/** A room as the reader sees it: its tick, its state, its map's type, its bomb and extraction (the parts read). */
const roomOf = (tick: number, state: object, extra: object = {}) => ({ tick, state, map: { gameType: BREACH }, ...extra });

describe('eliminationWatch: whether the room watches for an elimination now (a read-only instrument)', () => {
  it('BREACH: not before 15 s of the round\'s ticks, watching from the tick 15 s are counted', () => {
    const start = 100;
    expect(eliminationWatch(roomOf(start + 15 * TICK_HZ - 1, { phase: 'play', startedAt: start })))
      .toEqual({ tick: start + 15 * TICK_HZ - 1, phase: 'play', since: 15 * TICK_HZ - 1, watchS: 15, watching: false });
    expect(eliminationWatch(roomOf(start + 15 * TICK_HZ, { phase: 'play', startedAt: start })))
      .toMatchObject({ since: 15 * TICK_HZ, watchS: 15, watching: true });
  });

  it('nothing watched outside play, with the bomb planted (BREACH stops start), or after an extraction stopped start', () => {
    const late = 1000 * TICK_HZ;
    expect(eliminationWatch(roomOf(late, { phase: 'waiting' }))).toMatchObject({ phase: 'waiting', since: null, watching: false });
    expect(eliminationWatch(roomOf(late, { phase: 'decided', startedAt: 0 }))).toMatchObject({ phase: 'decided', watching: false });
    expect(eliminationWatch(roomOf(late, { phase: 'play', startedAt: 0 }, { bomb: { planted: true } })).watching).toBe(false);
    expect(eliminationWatch(roomOf(late, { phase: 'play', startedAt: 0 }, { bomb: { planted: false } })).watching).toBe(true);
    expect(eliminationWatch(roomOf(late, { phase: 'play', startedAt: 0 }, { extraction: { startStopped: () => true } })).watching).toBe(false);
  });

  it('another mode\'s waits: DEMOLITION 13 s', () => {
    expect(eliminationWatch({ tick: 13 * TICK_HZ, state: { phase: 'play', startedAt: 0 }, map: { gameType: 2 } }))
      .toMatchObject({ watchS: 13, watching: true });
  });
});

const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && existsSync(join(d, 'RUN/MP61.ZDB')));

class Client implements Conn {
  send(): void { /* nothing */ }
  close(): void { /* nothing */ }
}

describe.skipIf(!DISC)(`MP61: the reader agrees with the room's own decision (dev disc${DISC ? '' : ': SOCOM_DISC absent -- skipped'})`, () => {
  /** An MP61 BREACH room with two seats, stepped into its first round's play. */
  async function playing() {
    const map = { ...await loadSimMap(new FsAssetSource(DISC!), 'RUN/MP61.ZDB'), gameType: BREACH as 1 };
    let now = 0;
    const room = new Room(map, null, { now: () => now, random: () => 0.5, launchCountdownS: 0, rules: 'classic', roundSeconds: 900 });
    for (const id of [1, 2]) room.hello(id, new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: `p${id}`, map: 'MP61' }, `192.0.2.${id}`);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const r = room as any;
    const step = (): void => { now += 1000 / TICK_HZ; room.step(); };
    for (let i = 0; i < 30 * TICK_HZ && r.state.phase !== 'play'; i++) step();
    expect(r.state.phase).toBe('play');
    return { room, r, step, startedAt: r.state.startedAt as number };
  }

  it('the room decides a round whose SEALs died at its start at the first tick the reader says it watches: 15 s in', async () => {
    // Room A, everyone alive: the first tick (after its step: `Room.step` counts the tick before its clock runs) at which
    // the reader says the room watches.
    const a = await playing();
    let watchingAt: number | null = null;
    for (let i = 0; i < 30 * TICK_HZ && watchingAt === null; i++) {
      a.step();
      if (eliminationWatch(a.room).watching) watchingAt = a.room.tick;
    }
    expect(watchingAt, 'the reader watched').not.toBeNull();
    expect(watchingAt! - a.startedAt).toBe(15 * TICK_HZ);
    // Room B, the same set-up, every SEAL killed by the world at the round's start (no killer: the harness's `eliminate`):
    // the room's own clock decides it -- at that very tick.
    const b = await playing();
    expect(b.startedAt).toBe(a.startedAt);
    for (const p of b.r.players.values()) if (p.alive && p.team === 'seal') b.r.kill(p, null, null, 'suicide', 5, 'death_stand_chest01');
    let decidedAt: number | null = null;
    for (let i = 0; i < 30 * TICK_HZ && decidedAt === null; i++) {
      expect(eliminationWatch(b.room).watching).toBe(false);
      b.step();
      if (b.r.state.phase !== 'play') decidedAt = b.room.tick;
    }
    expect(decidedAt, 'the room decided the round').not.toBeNull();
    expect(b.r.state.winner).toBe('terrorist');
    expect(decidedAt).toBe(watchingAt);
  }, 300_000);
});
