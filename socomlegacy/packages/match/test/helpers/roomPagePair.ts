import { expect } from 'vitest';
import type { CollisionOwner, GridParams, SpawnSlot, WorldPoly } from '@s2u/scene';
import {
  encodeCommands, groundGrid, groundPolygons, MoverSim, packGround, PROTOCOL_VERSION, quantiseCommand, Traversal, Walker,
  type Command, type DoorSpec, type ServerEvent, type SimClips, type SimMap,
} from '../../../viewer/src/sim';
import { decodeSnapshot, frameKind } from '../../../viewer/src/net/codec';
import { Frame, type Snapshot } from '../../../viewer/src/net/protocol';
import type { SeenBody } from '../../../viewer/src/ladderSight';
import { Room, type Conn } from '../../src/room';
import { solidWalls } from './solidWalls';

/**
 * The room and the page's predictor on the same commands (R4-ACTION's harness, `../roomPeekClimbBlends.test.ts`, made
 * shared for the ladder family): a real `Room` with the disc's clips loaded (the committed fixtures, `simClipsFromBytes`,
 * as the server loads them), each command sent as bytes (`Room.binary`); beside it the page's `MoverSim` over its own
 * `Walker` and `Traversal` with the same clips, laid on the room's walker state where the script starts
 * (`Walker.restoreState`, as the page's re-run lays a kept state), running the same quantised commands.
 */

export const quad = (pts: number[], ditype: number, appflags = 0, path = 'worldmodel/q'): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags, points: Float32Array.from(pts),
});
export const floor = (x0: number, z0: number, x1: number, z1: number, y: number): WorldPoly => quad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], 3);
/** viewer `traversal.test.ts`'s box: `h` tall on the 0 floor, its four sides of `appflags`, its top a floor unless `top` false. */
export function box(x0: number, z0: number, x1: number, z1: number, h: number, appflags: number, top = true): WorldPoly[] {
  return [
    quad([x0, 0, z1, x1, 0, z1, x1, h, z1, x0, h, z1], 2, appflags),
    quad([x0, 0, z0, x1, 0, z0, x1, h, z0, x0, h, z0], 2, appflags),
    quad([x0, 0, z0, x0, 0, z1, x0, h, z1, x0, h, z0], 2, appflags),
    quad([x1, 0, z0, x1, 0, z1, x1, h, z1, x1, h, z0], 2, appflags),
    ...(top ? [floor(x0, z0, x1, z1, h)] : []),
  ];
}
const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
  side, index, position: [x, 0, z], onFloor: true, step: 0, facing: [0, -1], loc: { map: 0, x: 0, z: 0 } });

/**
 * A map of `polys` (walls given their back faces, `solidWalls`); `doors`: each door's leaf appended as it is (its owner
 * named by its path, its `sweep` kept, as central `room.test.ts`'s `doorMap`), the specs' `owners` the leaves' indices.
 */
export function simMap(polys: WorldPoly[], doors?: { leaves: { poly: WorldPoly; sweep: NonNullable<CollisionOwner['sweep']> }[]; specs: (owners: number[]) => DoorSpec[] }): SimMap {
  const solid = solidWalls(polys);
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 400, cellsX: 6, cellsZ: 6, originX: -1200, originZ: -1200 };
  const owners: CollisionOwner[] = solid.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  const leafAt: number[] = [];
  for (const l of doors?.leaves ?? []) {
    leafAt.push(owners.length);
    owners.push({ modelName: l.poly.modelName, path: l.poly.path, first: solid.length, count: 1, sweep: l.sweep });
    solid.push(l.poly);
  }
  const ground = packGround(params, solid, owners);
  return { stem: 'MP99', name: 'PAIR', ground, grid: groundGrid(ground), spawns: null, notes: [], respawns: [],
    slots: [slot(0, 0, -200, 600), slot(0, 1, -150, 600), slot(1, 0, 200, 600), slot(1, 1, 150, 600)],
    ...(doors ? { doors: doors.specs(leafAt) } : {}) };
}

/** research 86's ladder hull: the floor at 0, a 40 wall at z 0, the deck behind at 40, the rungs 6 wide on the wall. */
export function ladderPolys(): WorldPoly[] {
  return [
    floor(-1200, 0, 1200, 1200, 0),
    floor(-1200, -1200, 1200, 0, 40),
    quad([-1200, 0, 0, 1200, 0, 0, 1200, 40, 0, -1200, 40, 0], 2),
    quad([-3, 0, 0.2, 3, 0, 0.2, 3, 40, 0.2, -3, 40, 0.2], 2, 2, 'worldmodel/lad/ladder'),
    quad([3, 40, 0.2, -3, 40, 0.2, -3, 50, 0.2, 3, 50, 0.2], 2, 2, 'worldmodel/lad/ladder'),
  ];
}

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  /** R4-LADDER head 2's review F4: the snapshots the room sent this seat, the newest last (the page's draw). */
  readonly snaps: Snapshot[] = [];
  send(frame: Uint8Array | string): void {
    if (typeof frame === 'string') { this.events.push(JSON.parse(frame) as ServerEvent); return; }
    if (frameKind(frame) !== Frame.Snapshot) return;
    this.snaps.push(decodeSnapshot(frame));
    if (this.snaps.length > 40) this.snaps.shift();
  }
  close(): void { /* not used */ }
}

/**
 * R4-LADDER head 2's review F4: the other bodies the page draws for a command whose view tick is `v`, as the page's
 * client picks them (`../../../viewer/src/net/client` `NetClient.ladderSeen`): the oldest snapshot at or after `v`, else
 * the newest.
 */
function seenAt(snaps: readonly Snapshot[], v: number): SeenBody[] {
  if (!snaps.length) return [];
  let b = snaps.length - 1;
  while (b > 0 && snaps[b - 1]!.tick >= v) b--;
  return snaps[b]!.bodies.map((x) => ({ id: x.id, trav: x.trav, feet: x.feet }));
}
const tok = (tab: number): string => `tab${tab}`.padEnd(22, '_');

/** What one command did on one side. */
export interface Seen { peek: -1 | 0 | 1; clip: string | null; phase: number; kind: string; feet: [number, number, number]; jumps: number; airborne: boolean }

export const IDLE: Omit<Command, 'seq'> = { forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };

/**
 * What the pair is given beyond the map: `ladderGuest` (R4-LADDER head 2; default true), the page's `Traversal` the room's guest -- its
 * ladder ask waits for the room's `climbOk`, which the pair takes on the next command (`Command.climbTake`) as the page
 * does (`../../../viewer/src/walk` `WalkMode.climbGranted`: the record still asking that ladder from that command); seat
 * 2's `climbOk` taken the same way on its own next command (its page not modelled beyond it). `at2`: seat 2's place.
 */
export interface PairOptions { ladderGuest?: boolean; at2?: readonly [number, number, number] }

/** The room (seat 1 the body under test, seat 2 standing far off) and the page's predictor for seat 1, both on `map`. */
export function roomPagePair(map: SimMap, clips: SimClips, at: readonly [number, number, number], opts: PairOptions = {}) {
  const room = new Room(map, clips, { now: () => 0, random: () => 0.5 });
  const clients = new Map<number, Client>();
  for (const i of [1, 2]) { const c = new Client(); clients.set(i, c); room.hello(i, c, { type: 'hello', version: PROTOCOL_VERSION, name: `P${i}`, map: 'MP99', session: tok(i) }, `10.0.0.${i}`); }
  room.step();
  const seat = room.player(1)!, other = room.player(2)!;
  seat.sim.walker.place(at[0], at[1], at[2]); seat.sim.walker.state.yaw = 0;     // facing -z
  const at2 = opts.at2 ?? [400, 10, 600];
  other.sim.walker.place(at2[0], at2[1], at2[2]); other.sim.walker.state.yaw = 0;
  other.sim.allowSnap();
  seat.sim.allowSnap();
  const moves = seat.sim.moves as Traversal;
  const send = (id: number, c: Omit<Command, 'seq'>): Command => {
    const cmd = quantiseCommand({ ...c, seq: room.player(id)!.sim.seq + 1 });
    room.binary(id, encodeCommands({ viewTick: room.tick, commands: [cmd] }));
    return cmd;
  };
  for (let i = 0; i < 30; i++) { send(1, IDLE); send(2, IDLE); room.step(); }
  expect(moves.state().kind).toBe('none');
  expect(seat.sim.walker.airborne).toBe(false);
  const w = new Walker(map.grid);
  w.actionRoots = clips.roots;
  const t = new Traversal(map.grid, groundPolygons(map.ground));
  t.setClips(clips.clips, clips.table);
  // The page's guest console, as the live page's (`WalkMode`'s `PAGE_LADDER_GUEST`); `ladderGuest: false` keeps the
  // offline mover (the mount on the press), which disagrees with the room on a ladder since R4-LADDER head 2.
  if (opts.ladderGuest !== false) t.setLadderNet({ id: 0, selfGrant: false, send: () => false });
  // R4-LADDER head 2's review F4: the page counts the climbers it draws -- the snapshots the room sent seat 1, picked at
  // the command's view tick (the room's present here: the pair has no delay), fixed when the command is sent.
  let seen: SeenBody[] = [];
  t.setLadderSight({ seen: () => seen });
  const page = new MoverSim(w, t);
  w.restoreState(seat.sim.walker.saveState());
  page.seq = seat.sim.seq;
  page.allowSnap();
  const look = (m: MoverSim): Seen => {
    const tr = m.moves as Traversal, c = tr.clip(), s = m.walker.state;
    return { peek: tr.peeking(), clip: c?.clip ?? null, phase: c?.phase ?? 0, kind: tr.state().kind, feet: [s.x, s.y, s.z], jumps: m.jumps, airborne: m.walker.airborne };
  };
  /** R4-LADDER head 2: the grants heard and not yet taken, by seat; `lost`: the seats whose `climbOk` never arrives. */
  const takes = new Map<number, boolean>(), lost = new Set<number>(), heard: { id: number; ladder: number; seq: number }[] = [];
  const read = new Map<number, number>([[1, 0], [2, 0]]);
  const hear = (): void => {
    for (const [id, c] of clients) {
      for (let k = read.get(id)!; k < c.events.length; k++) {
        const ev = c.events[k]!;
        if (ev.type !== 'climbOk') continue;
        heard.push({ id, ladder: ev.ladder, seq: ev.seq });
        if (lost.has(id)) continue;
        // `WalkMode.climbGranted`'s rule: the asker's record still asks that ladder from that command. Seat 1's is the
        // page's predictor; seat 2's page is not modelled, its room mirror stands for it.
        const a = (id === 1 ? t : room.player(id)!.sim.moves as Traversal).ladderAskState();
        if (a.state === 1 && a.ladder === ev.ladder && a.seq === ev.seq) takes.set(id, true);
      }
      read.set(id, c.events.length);
    }
  };
  const take = (id: number): Partial<Command> => {
    if (!takes.get(id)) return {};
    takes.delete(id);
    return { climbTake: true };
  };
  /** One command on both sides: the room's from the wire, the page's the same quantised command; `c2` seat 2's. */
  const step = (c: Partial<Omit<Command, 'seq'>>, c2: Partial<Omit<Command, 'seq'>> = {}): { room: Seen; page: Seen; seq: number } => {
    seen = seenAt(clients.get(1)!.snaps, room.tick);              // the page's view for this command, its batch's viewTick
    const cmd = send(1, { ...IDLE, ...c, ...take(1) });
    send(2, { ...IDLE, ...c2, ...take(2) });
    room.step();
    page.apply(cmd);
    hear();
    expect(seat.sim.seq, 'the room ran the command').toBe(cmd.seq);
    return { room: look(seat.sim), page: look(page), seq: cmd.seq };
  };
  return { room, seat, other, moves, page, pageMoves: t, step, clients, lost, heard };
}

/** The commands of a run side by side: the two the same on every one (the peek, the clip, the move, the jumps, the feet). */
export function agree(log: readonly { room: Seen; page: Seen }[]): void {
  log.forEach((e, i) => {
    expect([e.page.peek, e.page.clip, e.page.kind, e.page.jumps, e.page.airborne], `command ${i}: the page against the room`)
      .toEqual([e.room.peek, e.room.clip, e.room.kind, e.room.jumps, e.room.airborne]);
    for (let k = 0; k < 3; k++) expect(Math.abs(e.page.feet[k]! - e.room.feet[k]!), `command ${i}: the feet's axis ${k}`).toBeLessThan(1e-4);
  });
}
