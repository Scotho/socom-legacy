import { describe, expect, it } from 'vitest';
import type { CollisionOwner, GridParams, SpawnSlot, WorldPoly } from '@s2u/scene';
import {
  Button, encodeCommands, groundGrid, groundPolygons, MoverSim, packGround, PROTOCOL_VERSION, quantiseCommand, simClipsFromBytes,
  Traversal, Walker, type Command, type ServerEvent, type SimClips, type SimMap,
} from '../../viewer/src/sim';
import { CLIMB_NO_INTERRUPT } from '../../viewer/src/traversal';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { Room, type Conn } from '../src/room';
import { solidWalls } from './helpers/solidWalls';

/**
 * CanStartAction kind 1 at r0004 (ledger row r0001 0x005b4340 / r0004 0x005ba680; research 86 s4.1, "r0004's kind 1";
 * reading, pending review), held through the REAL room. Kind 1 is the peek's gate (its one caller, the side test r4
 * 0x59c800, D4:L494882), asked every frame the d-pad lean is held (r4 CSealCtrl::PreTick 0x59a6e0 writes the request
 * each frame, D4:L494368-494399): r0004 adds the six climb blends (D4:L510728-510741) and the ladder's own (r4
 * 0x554630(actor, 1, 1, 1), D4:L510704). So a lean pressed mid-blend is not dropped: while it stays held the gate is
 * asked again each frame, and the first frame the blend no longer refuses it the peek starts.
 *
 * The port carries the refusal by the order of `Traversal.step` (a move under way, the ladder's kinds and the hang take
 * the tick before `leanTick` is asked; viewer `peekClimbBlends.test.ts` holds the page's movers). Here the room runs it
 * from the wire: a `Room` with the disc's clips loaded (the committed fixtures `RUN/MOTION_P.ZAR`, `RUN/READERC.ZAR`,
 * through `simClipsFromBytes`, as the server loads them -- the clips' own lengths and `NoInterrupt`, not the clip-less
 * fallback), each command sent as encoded bytes (`Room.binary`). Beside it the page's predictor -- a `MoverSim` over a
 * `Walker` and a `Traversal` with the same clips, laid on the room's walker state where the script starts
 * (`Walker.restoreState`, as the page's re-run lays a kept state) -- runs the SAME quantised commands. On every command
 * the two must agree on whether the body peeks and which clip it plays: a page that peeked where the room refused would
 * draw a lean the room never told anyone of.
 *
 * Evidence kind: unit test on the committed fixture data and a synthetic hull; no capture. Skipped without the fixtures
 * (said, never a pass).
 */

const PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const noData = !PACK || !READERC;

const quad = (pts: number[], ditype: number, appflags = 0, path = 'worldmodel/q'): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags, points: Float32Array.from(pts),
});
const floor = (x0: number, z0: number, x1: number, z1: number, y: number): WorldPoly => quad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], 3);
/** viewer `traversal.test.ts`'s box: `h` tall on the 0 floor, its four sides of `appflags`, its top a floor. */
function box(x0: number, z0: number, x1: number, z1: number, h: number, appflags: number): WorldPoly[] {
  return [
    quad([x0, 0, z1, x1, 0, z1, x1, h, z1, x0, h, z1], 2, appflags),
    quad([x0, 0, z0, x1, 0, z0, x1, h, z0, x0, h, z0], 2, appflags),
    quad([x0, 0, z0, x0, 0, z1, x0, h, z1, x0, h, z0], 2, appflags),
    quad([x1, 0, z0, x1, 0, z1, x1, h, z1, x1, h, z0], 2, appflags),
    floor(x0, z0, x1, z1, h),
  ];
}
const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
  side, index, position: [x, 0, z], onFloor: true, step: 0, facing: [0, -1], loc: { map: 0, x: 0, z: 0 } });

function simMap(polys: WorldPoly[]): SimMap {
  const solid = solidWalls(polys);
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 400, cellsX: 6, cellsZ: 6, originX: -1200, originZ: -1200 };
  const owners: CollisionOwner[] = solid.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  const ground = packGround(params, solid, owners);
  return { stem: 'MP99', name: 'PEEK', ground, grid: groundGrid(ground), spawns: null, notes: [], respawns: [],
    slots: [slot(0, 0, -200, 600), slot(0, 1, -150, 600), slot(1, 0, 200, 600), slot(1, 1, 150, 600)] };
}

/** A crate 12 high (appflags 4: the low climb, `Climb crate`) with its near face at z 0, on a floor at 0. */
const crateMap = (): SimMap => simMap([floor(-1200, -1200, 1200, 1200, 0), ...box(-10, -30, 10, 0, 12, 4)]);

/** research 86's ladder hull (`./hitPoseClimbRewind.test.ts`'s): the floor at 0, a 40 wall at z 0, the deck behind at 40. */
const ladderMap = (): SimMap => simMap([
  floor(-1200, 0, 1200, 1200, 0),
  floor(-1200, -1200, 1200, 0, 40),
  quad([-1200, 0, 0, 1200, 0, 0, 1200, 40, 0, -1200, 40, 0], 2),
  quad([-3, 0, 0.2, 3, 0, 0.2, 3, 40, 0.2, -3, 40, 0.2], 2, 2, 'worldmodel/lad/ladder'),
  quad([3, 40, 0.2, -3, 40, 0.2, -3, 50, 0.2, 3, 50, 0.2], 2, 2, 'worldmodel/lad/ladder'),
]);

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* not used */ }
}
const tok = (tab: number): string => `tab${tab}`.padEnd(22, '_');

/** What one command did on one side. */
interface Seen { peek: -1 | 0 | 1; clip: string | null; phase: number; kind: string; feet: [number, number, number] }

/** The room (seat 1 the climber, seat 2 standing far off) and the page's predictor for seat 1, both on `map`. */
function pair(map: SimMap, clips: SimClips) {
  const room = new Room(map, clips, { now: () => 0, random: () => 0.5 });
  const own = new Client();
  for (const i of [1, 2]) room.hello(i, i === 1 ? own : new Client(), { type: 'hello', version: PROTOCOL_VERSION, name: `P${i}`, map: 'MP99', session: tok(i) }, `10.0.0.${i}`);
  room.step();
  const seat = room.player(1)!, other = room.player(2)!;
  seat.sim.walker.place(0, 10, 24); seat.sim.walker.state.yaw = 0;     // facing -z, the face at z 0 ahead
  other.sim.walker.place(400, 10, 600);
  seat.sim.allowSnap();
  const moves = seat.sim.moves as Traversal;
  const send = (id: number, c: Omit<Command, 'seq'>): Command => {
    const cmd = quantiseCommand({ ...c, seq: room.player(id)!.sim.seq + 1 });
    room.binary(id, encodeCommands({ viewTick: room.tick, commands: [cmd] }));
    return cmd;
  };
  const idle: Omit<Command, 'seq'> = { forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
  // Settled on the floor before the page's predictor takes the room's state.
  for (let i = 0; i < 30; i++) { send(1, idle); send(2, idle); room.step(); }
  expect(moves.state().kind).toBe('none');
  expect(seat.sim.walker.airborne).toBe(false);
  // The page's predictor, as the page builds it (the clips and their roots; `Room.newSim`'s), laid on the room's state.
  const w = new Walker(map.grid);
  w.actionRoots = clips.roots;
  const t = new Traversal(map.grid, groundPolygons(map.ground));
  t.setClips(clips.clips, clips.table);
  // R4-LADDER head 2: the page's ladder console is the room's guest (`../../viewer/src/walk` `PAGE_LADDER_GUEST`): its ask
  // waits for the room's `climbOk`, taken on the next command (`Command.climbTake`; `WalkMode.climbGranted`'s rule).
  t.setLadderNet({ id: 0, selfGrant: false, send: () => false });
  let heard = 0, takeNext = false;
  const page = new MoverSim(w, t);
  w.restoreState(seat.sim.walker.saveState());
  page.seq = seat.sim.seq;
  page.allowSnap();
  const look = (m: MoverSim): Seen => {
    const tr = m.moves as Traversal, c = tr.clip(), s = m.walker.state;
    return { peek: tr.peeking(), clip: c?.clip ?? null, phase: c?.phase ?? 0, kind: tr.state().kind, feet: [s.x, s.y, s.z] };
  };
  /** One command on both sides: the room's from the wire, the page's the same quantised command. */
  const step = (c: Partial<Omit<Command, 'seq'>>): { room: Seen; page: Seen } => {
    const cmd = send(1, { ...idle, ...c, ...(takeNext ? { climbTake: true as const } : {}) });
    takeNext = false;
    send(2, idle);
    room.step();
    page.apply(cmd);
    for (; heard < own.events.length; heard++) {
      const ev = own.events[heard]!, a = t.ladderAskState();
      if (ev.type === 'climbOk' && a.state === 1 && a.ladder === ev.ladder && a.seq === ev.seq) takeNext = true;
    }
    expect(seat.sim.seq, 'the room ran the command').toBe(cmd.seq);
    return { room: look(seat.sim), page: look(page) };
  };
  return { room, seat, moves, page: t, step };
}

const LEAN = Button.LeanRight;
const SIX = new Set(['seal_climbcrate', 'seal_climb_medium', 'seal_stand2hang', 'seal_climb_over', 'seal_step_up', 'seal_stand2ladder']);
const LADDER = new Set(['seal_stand2ladder', 'seal_climbladder']);

/** The commands of a run, side by side: the two must be the same on every one (the peek, the clip, its kind, the feet). */
function agree(log: readonly { room: Seen; page: Seen }[]): void {
  log.forEach((e, i) => {
    expect([e.page.peek, e.page.clip, e.page.kind], `command ${i}: the page's peek, clip and move against the room's`).toEqual([e.room.peek, e.room.clip, e.room.kind]);
    for (let k = 0; k < 3; k++) expect(Math.abs(e.page.feet[k]! - e.room.feet[k]!), `command ${i}: the feet's axis ${k}`).toBeLessThan(1e-4);
  });
}

describe.skipIf(noData)(`r0004 CanStartAction kind 1 through the room: no peek through a climb blend, page and room on the same commands${noData ? ` (${FIXTURES_ABSENT})` : ''}`, () => {
  let loaded: SimClips | null = null;
  const clips = (): SimClips => (loaded ??= simClipsFromBytes(PACK!, READERC));

  it('Climb crate (0x2a), the lean held from the push: refused on every command of the clip, past its NoInterrupt; taken on the same command on both once it ends', () => {
    const { step, moves } = pair(crateMap(), clips());
    for (let i = 0; i < 200 && moves.climbPrompt()?.kind !== 'low'; i++) step({ forward: 1 });
    expect(moves.climbPrompt()?.kind).toBe('low');
    const log = [step({ buttons: Button.Action })];                // the press pushes the clip; the lean from the next command
    expect(log[0]!.room.kind).toBe('climb');
    for (let i = 0; i < 600 && moves.state().kind !== 'none'; i++) log.push(step({ buttons: LEAN }));
    expect(moves.state().kind).toBe('none');
    let firstPeek = -1;
    for (let i = 0; i < 30 && firstPeek < 0; i++) { log.push(step({ buttons: LEAN })); if (log.at(-1)!.room.peek === 1) firstPeek = log.length - 1; }
    agree(log);
    const onClip = log.filter((e) => e.room.clip !== null && SIX.has(e.room.clip));
    expect(onClip.some((e) => e.room.clip === 'seal_climbcrate'), 'the crate clip played (the loaded clip)').toBe(true);
    expect(onClip.filter((e) => e.room.clip === 'seal_climbcrate' && e.room.phase > CLIMB_NO_INTERRUPT.seal_climbcrate!).length, 'commands past its NoInterrupt').toBeGreaterThan(0);
    expect(onClip.filter((e) => e.room.peek !== 0).length, 'commands peeking on a climb clip').toBe(0);
    expect(firstPeek, 'the held lean peeks once the climb is over (not dropped)').toBeGreaterThan(0);
    expect(log[firstPeek]!.page.peek, 'the page peeks on the same command').toBe(1);
  });

  it('Climb crate: a lean first pressed mid-clip, past its NoInterrupt, is refused there and taken when the clip ends, on both', () => {
    const { step, moves } = pair(crateMap(), clips());
    for (let i = 0; i < 200 && moves.climbPrompt()?.kind !== 'low'; i++) step({ forward: 1 });
    const log = [step({ buttons: Button.Action })];
    expect(log[0]!.room.kind).toBe('climb');
    // The stick at rest, no lean, until the clip is past its NoInterrupt; then the lean pressed and held.
    for (let i = 0; i < 600; i++) {
      const e = step({});
      log.push(e);
      if (e.room.clip === 'seal_climbcrate' && e.room.phase > CLIMB_NO_INTERRUPT.seal_climbcrate!) break;
    }
    const pressedAt = log.length;
    expect(moves.state().kind, 'still climbing when the lean is pressed').toBe('climb');
    for (let i = 0; i < 600 && moves.state().kind !== 'none'; i++) log.push(step({ buttons: LEAN }));
    const climbCommands = log.slice(pressedAt);
    expect(climbCommands.length, 'commands of the clip the lean was held on').toBeGreaterThan(0);
    expect(climbCommands.filter((e) => e.room.peek !== 0).length).toBe(0);
    let firstPeek = -1;
    for (let i = 0; i < 30 && firstPeek < 0; i++) { log.push(step({ buttons: LEAN })); if (log.at(-1)!.room.peek === 1) firstPeek = log.length - 1; }
    agree(log);
    expect(firstPeek).toBeGreaterThan(0);
  });

  it("Stand -> Ladder (0x2c) at the foot, and the rungs (state 5; r4 0x554630): the lean held through both peeks on no command, on both", () => {
    const { step, moves } = pair(ladderMap(), clips());
    for (let i = 0; i < 400 && moves.climbPrompt()?.kind !== 'ladder'; i++) step({ forward: 1 });
    expect(moves.climbPrompt()?.kind).toBe('ladder');
    // The press asks the room (R4-LADDER head 2); the next command takes its grant and mounts; the lean from the one after.
    const log = [step({ buttons: Button.Action })];
    expect(moves.state().kind).toBe('none');
    log.push(step({}));
    expect(moves.state().kind).toBe('ladderMount');
    for (let i = 0; i < 400 && moves.state().kind !== 'ladder'; i++) log.push(step({ buttons: LEAN }));
    expect(moves.state().kind).toBe('ladder');
    for (let i = 0; i < 60; i++) log.push(step({ forward: 1, buttons: LEAN }));       // up the rungs, the lean held
    agree(log);
    const onLadder = log.filter((e) => e.room.clip !== null && LADDER.has(e.room.clip));
    expect(onLadder.some((e) => e.room.clip === 'seal_stand2ladder')).toBe(true);
    expect(onLadder.some((e) => e.room.clip === 'seal_climbladder')).toBe(true);
    expect(onLadder.filter((e) => e.room.peek !== 0).length).toBe(0);
  });
});
