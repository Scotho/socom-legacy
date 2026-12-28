import { afterAll, describe, expect, it } from 'vitest';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { encodeCommands, PROTOCOL_VERSION, simClipsFromBytes, simMapFromBytes, TICK_HZ, wrapYaw, type Command, type ServerEvent } from '../../viewer/src/sim';
import { probeLiftOf } from '../../viewer/src/mover';
import { setTurnStepClips } from '../../viewer/src/footPlant';
import { CATCHUP_WINDOW_TICKS_PLACEHOLDER, Room, type Conn } from '../src/room';
import { forkSimMap } from '../src/server';

/**
 * LATER 1934 (B06-ROOM-REPLACE-AFTER-TELEPORT). PRODUCT track: the trigger is the dev teleport (`../../viewer/src/main.ts`
 * `teleport`, `?devmode` only), a browser instrument with no original -- the game has no teleport. No room rule is judged
 * here; the test holds that the instrument places the room's body where it says.
 *
 * The cause (a cause read of 2026-11-30, agent-mail, READ-1934-room-replace): the page's teleport re-seeds the room seat's
 * mover but leaves the seat's queued commands -- made at the old leg, under the old leg's yaw -- to run at the new feet.
 * The free look gate (`lookRate: 'free'`, the test room's) lays the stale yaw with a derived turn, the foot plant (R4P-301)
 * steps for it, the step's displacement is no longer "still", the body's wall lines run along it, and by g373's face
 * (leg 8 of `../../viewer/e2e/throwWallB06.spec.ts`) one line meets the face 2.51 u deep: the deep-hit put-out moves the
 * body out (z 1383.65 -> 1385.18 with two stale commands). The page built a new mover and forgot those commands.
 *
 * What it does: a real `Room` on Desert Glory (the solo room's options: `solo`, `lookRate: 'free'`, as the test room's
 * `../../viewer/src/net/loopback.ts` builds it), the plant's clips set as the match server sets them (`setTurnStepClips`),
 * one seat idled at the old leg one command a tick, then k commands delivered under the old yaw and not yet run, then the
 * dev teleport, then commands under the new yaw. The room's feet must stay at the teleported spot.
 *
 * Evidence kind: unit test on the committed fixture disc data (`test-fixtures/RUN/MP6.ZDB`, `MOTION_P.ZAR`,
 * `READERC.ZAR`). No browser run, no capture. Skipped without the fixtures (said, never a pass).
 */

const MP6 = fixture('RUN/MP6.ZDB');
const MOTION = fixture('RUN/MOTION_P.ZAR');
const READER = fixture('RUN/READERC.ZAR');
const ABSENT = !MP6 || !MOTION || !READER;
const TICK_MS = 1000 / TICK_HZ;
/** The rest aim (`init_aim_pitch`), as the spec's legs stand. */
const REST_PITCH = -9.167;

type V3 = [number, number, number];
interface Leg { feet: V3; yaw: number }
const WALL_SQUARE: V3 = [1560.2, 30, 2125];
/** The spec's poses (`../../viewer/e2e/throwWallB06.spec.ts` LEGS). */
const LEG: Record<'4c' | '5' | '7a' | '8' | '8b', Leg> = {
  '4c': { feet: WALL_SQUARE, yaw: 0.68 },
  '5': { feet: WALL_SQUARE, yaw: 350.7 },
  '7a': { feet: [1555.75, 30, 2090], yaw: 270 },
  '8': { feet: [1640.1, 0, 1383.65], yaw: 0 },
  '8b': { feet: [1640.1, 0, 1384], yaw: 0 },
};

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* not used */ }
}

/** The page's dev teleport's room side (`main.ts` `teleport`), as the page calls it (RED: the seed's three lines alone). */
function teleport(room: Room, id: number, feet: V3, yaw: number): void {
  expect(room.devTeleport(id, ...feet, wrapYaw(yaw))).toBe(true);
}

/** Old leg `from` idled, k commands queued under its yaw, the teleport to `to`, then `after` commands at `to`'s yaw. */
function run(from: Leg, to: Leg, k: number, after = 120): { x: number; z: number; queued: number } {
  const clips = simClipsFromBytes(MOTION!, READER!);
  setTurnStepClips(clips.clips);
  let now = 0, s = 1;
  const room = new Room(forkSimMap(simMapFromBytes(MP6!, 'RUN/MP6.ZDB')), clips,
    { now: () => now, random: () => { s = (s * 16807) % 2147483647; return s / 2147483647; }, launchCountdownS: 0, solo: true, lookRate: 'free' }, null, null);
  room.hello(1, new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: 'P1', map: 'MP6' }, `10.0.0.${1}`);
  const step = (): void => { now += TICK_MS; room.step(); };
  step();
  const p = room.player(1)!;
  expect(p.alive, 'the seat lives').toBe(true);
  let seq = 0;
  const send = (yaw: number): void => {
    const cmd: Command = { seq: ++seq, forward: 0, right: 0, yaw, pitch: REST_PITCH, turn: 0, buttons: 0, stance: 0, weapon: 0 };
    room.binary(1, encodeCommands({ viewTick: room.tick, commands: [cmd] }));
  };
  p.sim.walker.place(from.feet[0], from.feet[1] + probeLiftOf('stand'), from.feet[2]);
  p.sim.walker.state.yaw = from.yaw;
  for (let i = 0; i < 180; i++) { send(from.yaw); step(); }
  for (let i = 0; i < k; i++) send(from.yaw);                  // made at the old leg, not yet run
  const queued = room.player(1)!.queue.length;
  teleport(room, 1, to.feet, to.yaw);
  for (let i = 0; i < after; i++) { send(to.yaw); step(); }
  const st = room.player(1)!.sim.walker.state;
  return { x: st.x, z: st.z, queued };
}

/** A seat idled at leg 4c one command a tick for 60 ticks, on Desert Glory's solo room (the run's own). */
function idled(): { room: Room; client: Client; step: () => void; mk: (seq: number, yaw: number) => Command; seq: number } {
  const clips = simClipsFromBytes(MOTION!, READER!);
  setTurnStepClips(clips.clips);
  let now = 0;
  const room = new Room(forkSimMap(simMapFromBytes(MP6!, 'RUN/MP6.ZDB')), clips,
    { now: () => now, random: () => 0.5, launchCountdownS: 0, solo: true, lookRate: 'free' }, null, null);
  const client = new Client();
  room.hello(1, client, { type: 'hello', version: PROTOCOL_VERSION, name: 'P1', map: 'MP6' }, `10.0.0.${1}`);
  const step = (): void => { now += TICK_MS; room.step(); };
  step();
  const mk = (seq: number, yaw: number): Command => ({ seq, forward: 0, right: 0, yaw, pitch: REST_PITCH, turn: 0, buttons: 0, stance: 0, weapon: 0 });
  let seq = 0;
  for (let i = 0; i < 60; i++) { room.binary(1, encodeCommands({ viewTick: room.tick, commands: [mk(++seq, 0.68)] })); step(); }
  return { room, client, step, mk, seq };
}

/** The run's own counters, read past `player`'s readonly view (the credit window's slack and the slot's spent time). */
interface Counters { credit: number; slack: number; spent: number[]; ran: number; gapSince: number; sim: { seq: number; gate: { skipped(n: number, since: number): void } } }

/**
 * The drop's accounting at leg 8 after 4c, the stale commands at `offsets` past the last run number: charged as `run`
 * charges them (the span, lost numbers to the gate), the number past them, late copies refused, then `after` ticks run
 * at the new feet with no gap waited.
 */
function accounting(offsets: number[], after = 5): {
  ranBy: number; creditBy: number; slackBy: number; spentBy: number; skipped: number[]; seqAt: number; lateQueued: number;
  afterRan: number; afterSeq: number[]; afterQueued: number; feet: [number, number];
} {
  const { room, step, mk, seq: last } = idled();
  const stale = offsets.map((o) => mk(last + o, 0.68));
  room.binary(1, encodeCommands({ viewTick: room.tick, commands: stale }));
  const c = room.player(1)! as unknown as Counters;
  const slot = room.tick % CATCHUP_WINDOW_TICKS_PLACEHOLDER;
  const before = { ran: c.ran, credit: c.credit, slack: c.slack, spent: c.spent[slot]! };
  const skipped: number[] = [];
  const real = c.sim.gate.skipped.bind(c.sim.gate);
  c.sim.gate.skipped = (n: number, since: number): void => { skipped.push(n); real(n, since); };
  teleport(room, 1, LEG['8'].feet, 0);
  const got = {
    ranBy: c.ran - before.ran, creditBy: c.credit - before.credit, slackBy: c.slack - before.slack, spentBy: c.spent[slot]! - before.spent,
    skipped, seqAt: c.sim.seq - stale[stale.length - 1]!.seq,
  };
  room.binary(1, encodeCommands({ viewTick: room.tick, commands: stale }));   // the page's redundancy re-sends them
  const lateQueued = room.player(1)!.queue.length;
  const ranAt = c.ran;
  let seq = stale[stale.length - 1]!.seq;
  const afterSeq: number[] = [];
  for (let i = 0; i < after; i++) { room.binary(1, encodeCommands({ viewTick: room.tick, commands: [mk(++seq, 0)] })); step(); afterSeq.push(c.sim.seq - seq); }
  const st = room.player(1)!.sim.walker.state;
  return {
    ...got, lateQueued, afterRan: c.ran - ranAt, afterSeq, afterQueued: room.player(1)!.queue.length,
    feet: [Math.abs(st.x - LEG['8'].feet[0]), Math.abs(st.z - LEG['8'].feet[2])],
  };
}

/**
 * Review F1: an event waiting for a dropped command (a reload naming the first stale one) is refused 'stale' at the
 * teleport, the page told as `decide`'s stale bound tells it, never decided at the new feet after it.
 */
function pendingAtDrop(): { told: ServerEvent[]; pending: number; toldAfter: ServerEvent[]; last: number } {
  const { room, client, step, mk, seq: last } = idled();
  room.binary(1, encodeCommands({ viewTick: room.tick, commands: [mk(last + 1, 0.68), mk(last + 2, 0.68)] }));
  room.text(1, { type: 'reload', seq: last + 1 } as never);
  expect(room.player(1)!.pending.length, 'the reload waits for its command').toBe(1);
  const mark = client.events.length;
  teleport(room, 1, LEG['8'].feet, 0);
  const named = (e: ServerEvent): boolean => (e as { seq?: number }).seq === last + 1;
  const told = client.events.slice(mark).filter(named);
  const pending = room.player(1)!.pending.length;
  const mark2 = client.events.length;
  let seq = last + 2;
  for (let i = 0; i < 5; i++) { room.binary(1, encodeCommands({ viewTick: room.tick, commands: [mk(++seq, 0)] })); step(); }
  return { told, pending, toldAfter: client.events.slice(mark2).filter(named), last };
}

/**
 * The review's widened case (cx-1934-fold): nothing queued, nothing dropped, but a round waiting at the last run number
 * (`due` decides a round once the command after its own has run, so one naming `sim.seq` waits for its successor). The
 * teleport refuses it 'stale' as `decide`'s stale bound tells it, never decided at the new feet after it.
 */
function pendingAtRun(): { queued: number; waiting: number; told: ServerEvent[]; pending: number; toldAfter: ServerEvent[]; last: number } {
  const { room, client, step, mk, seq: last } = idled();
  const v: V3 = [0, 0, 1];
  room.text(1, { type: 'fire', seq: last, viewTick: room.tick, from: LEG['4c'].feet, dir: v, eye: LEG['4c'].feet, aim: v } as never);
  const queued = room.player(1)!.queue.length;
  const waiting = room.player(1)!.pending.length;
  const mark = client.events.length;
  teleport(room, 1, LEG['8'].feet, 0);
  const named = (e: ServerEvent): boolean => (e as { seq?: number }).seq === last;
  const told = client.events.slice(mark).filter(named);
  const pending = room.player(1)!.pending.length;
  const mark2 = client.events.length;
  let seq = last;
  for (let i = 0; i < 5; i++) { room.binary(1, encodeCommands({ viewTick: room.tick, commands: [mk(++seq, 0)] })); step(); }
  return { queued, waiting, told, pending, toldAfter: client.events.slice(mark2).filter(named), last };
}

afterAll(() => setTurnStepClips(null));

describe(`LATER 1934: the dev teleport places the room's body where it says${ABSENT ? ` (${FIXTURES_ABSENT})` : ''}`, () => {
  const cases: [string, Leg, Leg, number][] = [
    ['leg 8 after 4c, two stale commands', LEG['4c'], LEG['8'], 2],
    ['leg 8 after 4c, one stale command', LEG['4c'], LEG['8'], 1],
    ['leg 8b after 7a, one stale command', LEG['7a'], LEG['8b'], 1],
    ['leg 8b after 7a, two stale commands', LEG['7a'], LEG['8b'], 2],
    ['leg 7a after 5, two stale commands', LEG['5'], LEG['7a'], 2],
  ];
  for (const [name, from, to, k] of cases) {
    it.skipIf(ABSENT)(`${name}: the feet stay on the mark`, () => {
      const got = run(from, to, k);
      expect(got.queued, 'the stale commands were waiting at the teleport').toBe(k);
      expect(Math.abs(got.x - to.feet[0]), `x ${got.x}`).toBeLessThan(1e-3);
      expect(Math.abs(got.z - to.feet[2]), `z ${got.z}`).toBeLessThan(1e-3);
    });
  }
  it.skipIf(ABSENT)('the dropped commands are charged as run charges them, the number moves past them, late copies refused, then run on', () => {
    expect(accounting([1, 2])).toEqual({
      ranBy: 2, creditBy: -2, slackBy: -2, spentBy: -2, skipped: [], seqAt: 0, lateQueued: 0,
      afterRan: 5, afterSeq: [0, 0, 0, 0, 0], afterQueued: 0, feet: [expect.closeTo(0, 3), expect.closeTo(0, 3)],
    });
  });
  it.skipIf(ABSENT)('a number lost between the dropped commands is charged by span and told to the gate, as run does', () => {
    expect(accounting([1, 3])).toEqual({
      ranBy: 3, creditBy: -3, slackBy: -3, spentBy: -3, skipped: [1], seqAt: 0, lateQueued: 0,
      afterRan: 5, afterSeq: [0, 0, 0, 0, 0], afterQueued: 0, feet: [expect.closeTo(0, 3), expect.closeTo(0, 3)],
    });
  });
  it.skipIf(ABSENT)('an event waiting for a dropped command is refused stale at the teleport, never decided at the new feet', () => {
    const got = pendingAtDrop();
    expect(got).toEqual({ told: [{ type: 'stale', request: 'reload', seq: got.last + 1 }], pending: 0, toldAfter: [], last: got.last });
  });
  it.skipIf(ABSENT)('a round waiting at the last run number, nothing queued, is refused stale at the teleport, never decided after', () => {
    const got = pendingAtRun();
    expect(got).toEqual({
      queued: 0, waiting: 1, told: [{ type: 'stale', request: 'fire', seq: got.last }], pending: 0, toldAfter: [], last: got.last,
    });
  });
  it.skipIf(ABSENT)('the guard: a teleport with no command queued keeps the feet as before', () => {
    for (const [from, to] of [[LEG['4c'], LEG['8']], [LEG['7a'], LEG['8b']], [LEG['5'], LEG['7a']]] as const) {
      const got = run(from, to, 0);
      expect(got.queued).toBe(0);
      expect(Math.abs(got.x - to.feet[0]), `x ${got.x}`).toBeLessThan(1e-3);
      expect(Math.abs(got.z - to.feet[2]), `z ${got.z}`).toBeLessThan(1e-3);
    }
  });
});
