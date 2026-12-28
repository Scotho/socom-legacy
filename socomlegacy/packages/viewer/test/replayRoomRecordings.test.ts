// test/replayRoomRecordings.test.ts -- RV-8a (web sprint 39; research 276 §8): the two recordings the browser spec's
// dance and rescue cases load (`../e2e/roomRecordings.ts`), produced in Node by a real `Room` on the disc's maps
// through `FileRecorder`, held here without a browser: what each recording holds, that its events are the ones the room
// broadcast to its seats, and what a seek into and across the event tells a watcher's page (`ReplayClient`).
// Fixture-backed: `test-fixtures/RUN` (MP2, MP6, READERC, ZWEAPON, MOTION_P); skipped, and said so, without it.
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipReplay, decodeRecords, type ReplayRecord } from '../../match/src/replay/format';
import { TICK_HZ, type ServerEvent } from '../src/net/protocol';
import { ReplayClient, type LoadedSegment } from '../src/replay/replayClient';
import {
  danceRecording, discSource, rescueRecording, RV8A_TAIL_S_PLACEHOLDER, SMOKE_KIND, smokeRecording, type RoomRecording,
} from '../e2e/roomRecordings';

const ROOT = process.env['S2U_TEST_FIXTURES'] ? resolve(process.env['S2U_TEST_FIXTURES']) : resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures');
const NEEDS = ['MP2.ZDB', 'MP6.ZDB', 'READERC.ZAR', 'ZWEAPON.ZAR', 'MOTION_P.ZAR'];
const HAVE = NEEDS.every((f) => existsSync(join(ROOT, 'RUN', f)));
const ABSENT = `fixtures absent (${NEEDS.join(', ')} under test-fixtures/RUN): run npm run extract-maps`;

type Ev = { tick: number; event: ServerEvent };
const eventsOf = (records: readonly ReplayRecord[]): Ev[] => records.flatMap((r) => (r.kind === 'event' ? [{ tick: r.tick, event: r.event }] : []));

/** The file as the page loads it: the gzip bytes read back through the format's own reader. */
function fromFile(rec: RoomRecording): LoadedSegment {
  const out = decodeRecords(gunzipReplay(rec.gz));
  return { header: rec.header, records: out.records, truncated: out.truncated };
}

/** A watcher's replay of `seg`: each seek's told events (the page's `NetPage` hears these). */
async function watcher(seg: LoadedSegment) {
  const replay = new ReplayClient(Promise.resolve(seg), { name: 'Watcher', map: seg.header.map, now: () => 0 });
  const told: ServerEvent[] = [];
  replay.on((ev) => told.push(ev));
  await replay.ready;
  return {
    seek: (tick: number): ServerEvent[] => { told.length = 0; replay.seek(tick); return [...told]; },
  };
}

describe.skipIf(!HAVE)(`RV-8a: the dance, recorded off a real room on MP2${HAVE ? '' : ` (${ABSENT})`}`, () => {
  const run = HAVE ? danceRecording(discSource(ROOT)) : null;

  it('a closed classic MP2 recording: the kill, the dance started by the room after it, and its stop before the end', async () => {
    const rec = await run!;
    expect(rec.header).toMatchObject({ map: 'MP2', rules: 'classic', kind: 'dedicated', session: null, tickHz: TICK_HZ });
    expect(rec.truncated).toBe(false);
    expect(rec.records.at(-1)).toMatchObject({ kind: 'end', reason: 'done' });
    // A dedicated server's file (`RoomRecording` over `FileRecorder`): no command records, opened at the first snapshot.
    expect(rec.records.some((r) => r.kind === 'cmd')).toBe(false);
    expect(rec.records[1]!.kind).toBe('players');                          // the carried roster, written at the open
    const ev = eventsOf(rec.records);
    expect(ev.find((e) => e.tick === rec.kill && e.event.type === 'kill')!.event).toMatchObject({ killer: rec.dancer, victim: rec.victim });
    const dances = ev.filter((e) => e.event.type === 'victory').map((e) => ({ tick: e.tick, ...(e.event as Extract<ServerEvent, { type: 'victory' }>) }));
    expect(dances.map(({ tick, id, serial, clip, elapsed }) => ({ tick, id, serial, clip, elapsed }))).toEqual([
      { tick: rec.start, id: rec.dancer, serial: rec.serial, clip: rec.clip, elapsed: 0 },
      { tick: rec.stop, id: rec.dancer, serial: rec.serial, clip: null, elapsed: 0 },
    ]);
    expect(rec.clip).toMatch(/^victory_/);
    expect(rec.start).toBeGreaterThan(rec.kill);
    // Stopped at its own length (`Room.tickVictories`: the first tick at or past `seconds`), not cut.
    expect(rec.stop!).toBe(rec.start + Math.ceil(rec.seconds * TICK_HZ));
    expect((rec.records.at(-1) as { tick: number }).tick - rec.stop!).toBeGreaterThanOrEqual(RV8A_TAIL_S_PLACEHOLDER * TICK_HZ - 1);
  });

  it("every recorded event is one the room sent its seats: each victory and the kill are what both seats' connections heard", async () => {
    const rec = await run!;
    const recorded = eventsOf(rec.records).map((e) => e.event);
    for (const type of ['victory', 'kill'] as const) {
      for (const id of [rec.dancer, rec.victim]) {
        expect(rec.heard.get(id)!.filter((e) => e.type === type), `seat ${id}'s ${type}`).toEqual(recorded.filter((e) => e.type === type));
      }
    }
  });

  it('the file (gzip) reads back to the same records; a seek into the dance tells it at its age, past its stop and before its start none', async () => {
    const rec = await run!;
    const seg = fromFile(rec);
    expect(seg.records).toEqual(rec.records);
    const w = await watcher(seg);
    const into = rec.start + TICK_HZ;
    expect(w.seek(into).filter((e) => e.type === 'victory')).toEqual([{ type: 'victory', id: rec.dancer, serial: rec.serial, clip: rec.clip, elapsed: 1 }]);
    // Past its stop: the dance the page holds is stopped, as the room stops one; none is told running.
    expect(w.seek(rec.stop! + TICK_HZ).filter((e) => e.type === 'victory')).toEqual([{ type: 'victory', id: rec.dancer, serial: rec.serial, clip: null, elapsed: 0 }]);
    expect(w.seek(rec.start - 30).filter((e) => e.type === 'victory' && e.clip)).toEqual([]);
    expect(w.seek(into).filter((e) => e.type === 'victory')).toEqual([{ type: 'victory', id: rec.dancer, serial: rec.serial, clip: rec.clip, elapsed: 1 }]);
  });
});

describe.skipIf(!HAVE)(`MU2-14f: an AN-M8 thrown in a real room on MP2, for the laid smoke seen rendered${HAVE ? '' : ` (${ABSENT})`}`, () => {
  const run = HAVE ? smokeRecording(discSource(ROOT)) : null;
  /** The welcome's `join.projectiles` a seek to `tick` tells, the room's AN-M8 record handed, the room's hull or none. */
  const projectilesAt = async (rec: Awaited<ReturnType<typeof smokeRecording>>, tick: number, hull: boolean) => {
    const seg = fromFile(rec);
    const replay = new ReplayClient(Promise.resolve(seg), {
      name: 'Watcher', map: seg.header.map, now: () => 0, throwable: (k) => (k === SMOKE_KIND ? rec.record : null), ...(hull ? { hull: () => rec.hull } : {}),
    });
    const told: ServerEvent[] = [];
    replay.on((ev) => told.push(ev));
    await replay.ready;
    told.length = 0;
    replay.seek(tick);
    const welcome = told.find((e) => e.type === 'welcome') as Extract<ServerEvent, { type: 'welcome' }> | undefined;
    return welcome ? [...(welcome.join?.projectiles ?? [])] : null;
  };

  it("a closed classic MP2 recording: the SEAL's AN-M8 thrown (the room's grenade event, its pid), detonated by the room, pouring at the spec's target, recorded past it", async () => {
    const rec = await run!;
    expect(rec.header).toMatchObject({ map: 'MP2', rules: 'classic', kind: 'dedicated', session: null, tickHz: TICK_HZ });
    expect(rec.truncated).toBe(false);
    expect(rec.records.some((r) => r.kind === 'cmd')).toBe(false);
    expect(rec.records.at(-1)).toMatchObject({ kind: 'end', reason: 'done' });
    const thrown = eventsOf(rec.records).filter((e) => e.event.type === 'grenade');
    expect(thrown.map((e) => ({ tick: e.tick, ...(e.event as Extract<ServerEvent, { type: 'grenade' }>) })).map(({ tick, id, kind, pid }) => ({ tick, id, kind, pid })))
      .toEqual([{ tick: rec.thrown, id: rec.thrower, kind: SMOKE_KIND, pid: rec.pid }]);
    expect(rec.record.name).toBe(SMOKE_KIND);
    expect(rec.detonated).toBeGreaterThan(rec.thrown);
    expect(rec.into).toBeGreaterThan(rec.detonated);
    expect(rec.roomAt).toMatchObject({ pid: rec.pid, owner: rec.thrower, kind: SMOKE_KIND, state: 'detonated' });
    expect((rec.records.at(-1) as { tick: number }).tick - rec.into).toBeGreaterThanOrEqual(RV8A_TAIL_S_PLACEHOLDER * TICK_HZ - 1);
  });

  it('the grenade event recorded is the one the room sent the other seat', async () => {
    const rec = await run!;
    const other = rec.thrower === 1 ? 2 : 1;
    const recorded = eventsOf(rec.records).map((e) => e.event).filter((e) => e.type === 'grenade');
    expect(rec.heard.get(other)!.filter((e) => e.type === 'grenade')).toEqual(recorded);
  });

  it("a seek to the spec's target with the room's hull lays the room's own entry (REPLAY_SMOKE_FLIGHT_READING: a throw decided between two steps, exact); without the hull none; before the throw none", async () => {
    const rec = await run!;
    expect(await projectilesAt(rec, rec.into, true)).toEqual([rec.roomAt]);
    expect(await projectilesAt(rec, rec.into, false)).toEqual([]);
    expect(await projectilesAt(rec, rec.thrown - TICK_HZ, true)).toEqual([]);
  });
});

describe.skipIf(!HAVE)(`RV-8a: the rescue, recorded off a real room on MP6${HAVE ? '' : ` (${ABSENT})`}`, () => {
  const run = HAVE ? rescueRecording(discSource(ROOT)) : null;

  it('a closed classic MP6 recording: the roster of three at the open, the hostage led by the SEAL, then rescued by him (0x11) after the test placed it', async () => {
    const rec = await run!;
    expect(rec.header).toMatchObject({ map: 'MP6', rules: 'classic', gameType: '4', kind: 'dedicated' });
    expect(rec.records.some((r) => r.kind === 'cmd')).toBe(false);
    expect(rec.records.at(-1)).toMatchObject({ kind: 'end', reason: 'done' });
    const roster = rec.records.filter((r): r is Extract<ReplayRecord, { kind: 'hostages' }> => r.kind === 'hostages');
    expect(roster[0]!.hostages.map((h) => h.id)).toEqual([240, 241, 242]);
    const states = eventsOf(rec.records).filter((e) => e.event.type === 'hostageState' && e.event.id === rec.hostage);
    const led = states.find((e) => e.tick === rec.led)!.event as Extract<ServerEvent, { type: 'hostageState' }>;
    const rescued = states.find((e) => e.tick === rec.rescued)!.event as Extract<ServerEvent, { type: 'hostageState' }>;
    expect([led.ai, led.leader, led.alive]).toEqual([9, rec.leader, true]);
    expect([rescued.ai, rescued.rescuer, rescued.alive]).toEqual([0x11, rec.leader, true]);
    expect(rec.led).toBeLessThan(rec.placed);
    expect(rec.placed).toBeLessThanOrEqual(rec.rescued);
    expect(rec.rescued - rec.placed).toBeLessThanOrEqual(2);              // the next game frame's rescue test (30 Hz)
  });

  it("the hostage's body stands in the jail until the test's placement, then at the zone's centre; the room credits the rescuer (+3) on the scoreboard", async () => {
    const rec = await run!;
    const bodyAt = (tick: number) => rec.records.filter((r): r is Extract<ReplayRecord, { kind: 'snap' }> => r.kind === 'snap' && r.tick <= tick).at(-1)!
      .bodies.find((b) => b.id === rec.hostage)!;
    const before = bodyAt(rec.placed - 1), after = bodyAt(rec.rescued);
    expect(Math.hypot(before.feet[0] - rec.cell[0], before.feet[2] - rec.cell[2])).toBeLessThan(1);
    expect(Math.hypot(after.feet[0] - rec.zone[0], after.feet[2] - rec.zone[2])).toBeLessThan(1);
    const scores = eventsOf(rec.records).filter((e) => e.event.type === 'score') as { tick: number; event: Extract<ServerEvent, { type: 'score' }> }[];
    const row = (s: { event: Extract<ServerEvent, { type: 'score' }> } | undefined) => s?.event.rows.find((x) => x.id === rec.leader)?.score ?? 0;
    expect(row(scores.filter((s) => s.tick >= rec.rescued).at(0)) - row(scores.filter((s) => s.tick < rec.rescued).at(-1))).toBe(3);
  });

  it('the hostageState events recorded are the ones the room sent both seats', async () => {
    const rec = await run!;
    const recorded = eventsOf(rec.records).map((e) => e.event).filter((e) => e.type === 'hostageState');
    for (const id of [1, 2]) expect(rec.heard.get(id)!.filter((e) => e.type === 'hostageState')).toEqual(recorded);
  });

  it("a seek past the rescue tells the hostage rescued (0x11); back before it, led and not rescued; forward again, rescued (RE-3's welcome)", async () => {
    const rec = await run!;
    const w = await watcher(fromFile(rec));
    const stateAt = (tick: number) => {
      const welcome = w.seek(tick).find((e) => e.type === 'welcome') as Extract<ServerEvent, { type: 'welcome' }> | undefined;
      return welcome?.hostages?.find((h) => h.id === rec.hostage) ?? null;
    };
    const before = rec.led + TICK_HZ, after = rec.rescued + 2 * TICK_HZ;
    expect(stateAt(after)).toMatchObject({ ai: 0x11, rescuer: rec.leader, alive: true });
    expect(stateAt(before)).toMatchObject({ ai: 9, leader: rec.leader, rescuer: null, alive: true });
    expect(stateAt(after)).toMatchObject({ ai: 0x11, rescuer: rec.leader });
  });
});
