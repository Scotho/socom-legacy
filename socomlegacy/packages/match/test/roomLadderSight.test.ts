import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Button, encodeCommands, groundPolygons, MoverSim, PROTOCOL_VERSION, quantiseCommand, simClipsFromBytes, Traversal, Walker,
  type Command, type ServerEvent, type SimClips,
} from '../../viewer/src/sim';

import { NetClient, type NetWalk, type WebSocketLike } from '../../viewer/src/net/client';
import { seenOnLadder, type SeenBody } from '../../viewer/src/ladderSight';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { Room, type Conn } from '../src/room';
import { Line, lineSocket } from './helpers/netMeasure';
import { ladderPolys, simMap } from './helpers/roomPagePair';

/**
 * R4-LADDER head 2's review F4 -- the occupied ladder through the REAL room and a REAL page client behind a live link's
 * delay (the main controller's ruling R2836: no new wire; the room counts from its body history at the batch's
 * `viewTick` with the page's own rule, and that is MEASURED first).
 *
 * The original (r0004): the take's mount is sent from the climber's console to every console and counted there
 * (`FUN_002bd790` D4:L169587 from the foot's and head's mounts D4:L482212, D4:L482119; handler `FUN_002bd720` registered
 * at D4:L167788; `FUN_0058d710` cases 5-6 D4:L486465-486470; the count D4:L509617-509624); the offer refuses at a count of
 * 1 (`FUN_005b9ff0` D4:L510524-510531) and an asked record is cleared once its console counts the climber
 * (D4:L509100-509106). The port's page counts the climbers its snapshots draw (`../../viewer/src/ladderSight`,
 * `SEEN_LADDER_HOLD_ADAPTATION`); the room's mirror of the page counts the same snapshot of its body history, picked by
 * the view tick the command's batch carried (`Room.seenLadders`).
 *
 * The rig: seat 2 climbs (its commands straight into the room, its grant taken on its next command); seat 1 is a page --
 * a real `NetClient` over netMeasure's `Line` each way (TCP-like: in order, `latencyMs` +- `jitterMs`) and a `MoverSim`
 * on its own `Walker` and `Traversal` with the fixtures' clips -- standing back while seat 2 mounts and climbs, then at
 * the foot while seat 2 is on the rungs, pressing CLIMB once seat 2 has climbed off at the head. For every command of seat
 * 1: the count its page read and the count the room's mirror read for the same command, its CLIMB offer and its pending
 * climb on both sides. The measure: the longest run of commands on which the two counts part (the ruling's bar: about one
 * snapshot interval, 2 commands at 60 Hz against `SNAPSHOT_HZ` 30), and the view's lag behind the room's hold (its mount,
 * its drop), printed. Evidence kind: unit test on the committed fixtures; no capture. Skipped without the fixtures.
 */

const PACK = fixture('RUN/MOTION_P.ZAR'), READERC = fixture('RUN/READERC.ZAR');
const noData = !PACK || !READERC;
const IDLE: Omit<Command, 'seq'> = { forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
const TICK_MS = 1000 / 60;

/** A socket pair: the page's end (`WebSocketLike`) and the room's `Conn` (as `rewindCurve.test.ts`'s). */
function pair(room: Room, id: number): (url: string) => WebSocketLike {
  return () => {
    const page: WebSocketLike = {
      binaryType: 'arraybuffer', readyState: 0, onopen: null, onclose: null, onmessage: null, onerror: null,
      send(data) {
        if (typeof data === 'string') {
          const ev = JSON.parse(data);
          if (ev.type === 'hello') room.hello(id, conn, ev);
          else room.text(id, ev);
        } else room.binary(id, data);
      },
      close() { room.leave(id); },
    };
    const conn = {
      send: (frame: Uint8Array | string) => page.onmessage?.({ data: typeof frame === 'string' ? frame : frame.slice().buffer }),
      close: () => page.onclose?.({ code: 1000, reason: '' }),
    };
    setTimeout(() => { page.readyState = 1; page.onopen?.({}); }, 0);
    return page;
  };
}

/** The page's walk as `WalkMode` drives it in a room: a `Traversal` mover, the client's grant taken on the next command. */
class LadderPage implements NetWalk {
  sim: MoverSim | null = null;
  tap: ((cmd: Omit<Command, 'seq'>, feet: [number, number, number], facing?: readonly [number, number]) => void) | null = null;
  locked = true;
  seen: ((seq: number) => readonly SeenBody[]) | null = null;
  private taps = 0;
  private take = false;
  constructor(private readonly room: Room, private readonly clips: SimClips) {}
  moves(): Traversal | null { return (this.sim?.moves as Traversal | undefined) ?? null; }
  setNetTap(tap: typeof this.tap): void { this.tap = tap; this.taps = 0; }
  setLocked(on: boolean): void { this.locked = on; }
  setLadderSight(seen: ((seq: number) => readonly SeenBody[]) | null): void { this.seen = seen; this.wire(); }
  granted = 0;
  climbGranted(ladder: number, seq: number): void {
    this.granted++;
    const a = this.moves()?.ladderAskState();
    if (a && a.state === 1 && a.ladder === ladder && a.seq === seq) this.take = true;
  }
  private wire(): void {
    const t = this.moves();
    if (!t) return;
    t.setLadderNet({ id: 0, selfGrant: false, send: () => false });   // `WalkMode`'s PAGE_LADDER_GUEST
    const seen = this.seen;
    t.setLadderSight(seen ? { seen } : null);
  }
  respawn(at: readonly [number, number, number], yaw: number, replay: readonly Command[] = [], told?: { seed?: readonly [number, number, number] }): boolean {
    const map = this.room.map;
    const w = new Walker(map.grid);
    w.actionRoots = this.clips.roots;
    const t = new Traversal(map.grid, groundPolygons(map.ground));
    t.setClips(this.clips.clips, this.clips.table);
    this.sim = new MoverSim(w, t);
    this.sim.allowSnap();
    this.wire();
    const seedAt = told ? told.seed : at;
    if (seedAt) { w.seed(seedAt[0], seedAt[1], seedAt[2]); w.state.yaw = yaw; w.runSeedFrame(); }
    else { w.adopt(at[0], at[1], at[2]); w.state.yaw = yaw; }
    for (const c of replay) this.sim.apply(c);
    return true;
  }
  nudge(dx: number, dy: number, dz: number): void { const s = this.sim!.walker.state; s.x += dx; s.y += dy; s.z += dz; }
  nudgeFacing(dyaw: number, dpitch: number): void { const s = this.sim!.walker.state; s.yaw += dyaw; s.pitch += dpitch; }
  /** One tick: the count this command reads (`ladderSeen`, the view fixed for it), the command, then the tap. */
  play(input: Omit<Command, 'seq'>, read: (seq: number, count: number) => void): Command | null {
    const seq = ++this.taps;
    if (!this.sim || this.locked) { this.tap?.({ ...input, forward: 0, right: 0, buttons: 0 }, [0, 0, 0]); return null; }
    const t = this.moves()!;
    read(seq, this.seen ? seenOnLadder(this.seen(seq), t.ladders, 0) : 0);
    const cmd = quantiseCommand({ ...input, ...(this.take ? { climbTake: true as const } : {}), seq });
    this.take = false;
    this.sim.apply(cmd);
    const s = this.sim.walker.state;
    this.tap?.(cmd, [s.x, s.y, s.z], [s.yaw, s.pitch]);
    return cmd;
  }
}

/** What one command of seat 1 read and did, on the page and in the room. */
interface Side { count: number; offered: boolean; asked: boolean; kind: string; jumps: number }
interface Cell {
  latencyMs: number; jitterMs: number;
  commands: number; parted: number; longestParted: number;
  mountLagMs: number; dropLagMs: number;
  offeredOccupied: number; askedOccupied: number;
  mounted: { page: string; room: string } | null;
  /** The window case: seat 1's ask inside the view's lag -- granted to it at all, the commands it stood, the jump after. */
  window?: { granted: number; askedFor: number; roomAskedFor: number; jumped: boolean };
}

afterEach(() => { vi.useRealTimers(); });

describe.skipIf(noData)(`R4-LADDER head 2's review F4: the occupied ladder under a live link's delay${noData ? ` (${FIXTURES_ABSENT})` : ''}`, () => {
  let loaded: SimClips | null = null;
  const clips = (): SimClips => (loaded ??= simClipsFromBytes(PACK!, READERC));

  function run(latencyMs: number, jitterMs: number, inWindow = false): Cell {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'], now: 1_000_000 });
    let seed = 7;
    const random = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const room = new Room(simMap(ladderPolys()), clips(), { now: () => Date.now(), random });
    // Seat 2, the climber: its commands straight in (the present as its view), its grant taken on its next command.
    const events: ServerEvent[] = [];
    const conn2: Conn = { send: (f) => { if (typeof f === 'string') events.push(JSON.parse(f) as ServerEvent); }, close: () => undefined };
    room.hello(2, conn2, { type: 'hello', version: PROTOCOL_VERSION, name: 'A', map: 'MP99', session: 'tab2'.padEnd(22, '_') });
    // Seat 1, the page under test, behind the line.
    const page = new LadderPage(room, clips());
    const up = new Line({ latencyMs, jitterMs }, random), down = new Line({ latencyMs, jitterMs }, random);
    const client = new NetClient({ url: 'mem', map: 'MP99', name: 'B', socket: (url) => lineSocket(pair(room, 1)(url), up, down) }, page);
    let seq2 = 0, take2 = false, read2 = 0;
    const send2 = (c: Partial<Omit<Command, 'seq'>>): void => {
      const a = room.player(2);
      if (!a) return;
      for (; read2 < events.length; read2++) {
        const ev = events[read2]!;
        const r = (a.sim.moves as Traversal).ladderAskState();
        if (ev.type === 'climbOk' && r.state === 1 && r.ladder === ev.ladder && r.seq === ev.seq) take2 = true;
      }
      seq2 = Math.max(seq2, a.sim.seq);
      const cmd = quantiseCommand({ ...IDLE, ...c, ...(take2 ? { climbTake: true as const } : {}), seq: ++seq2 });
      take2 = false;
      room.binary(2, encodeCommands({ viewTick: room.tick, commands: [cmd] }));
    };
    const pageSide = new Map<number, Side & { at: number }>(), roomSide = new Map<number, Side>();
    let wrapped: MoverSim | null = null;
    const watchRoom = (): void => {
      const b = room.player(1);
      if (!b || b.sim === wrapped) return;
      wrapped = b.sim;
      const sim = b.sim, apply = sim.apply.bind(sim);
      const seen = (room as unknown as { seenLadders(p: unknown): SeenBody[] }).seenLadders.bind(room);
      sim.apply = (c: Command) => {
        const t = sim.moves as Traversal;
        const count = seenOnLadder(seen(b), t.ladders, 0);
        const out = apply(c);
        roomSide.set(c.seq, { count, offered: t.climbPrompt()?.kind === 'ladder', asked: t.climbAsked(), kind: t.state().kind, jumps: sim.jumps });
        return out;
      };
    };
    let holdFrom = -1, holdTo = -1;                              // the room's hold of seat 2 (ms, the fake clock)
    const step = (b: Omit<Command, 'seq'>, a: Partial<Omit<Command, 'seq'>>): Command | null => {
      const cmd = page.play(b, (seq, count) => { pageSide.set(seq, { count, offered: false, asked: false, kind: 'none', jumps: 0, at: Date.now() }); });
      if (cmd) {
        const t = page.moves()!, e = pageSide.get(cmd.seq)!;
        e.offered = t.climbPrompt()?.kind === 'ladder'; e.asked = t.climbAsked(); e.kind = t.state().kind; e.jumps = page.sim!.jumps;
      }
      send2(a);
      watchRoom();
      room.step();
      const held = (room.player(2)?.sim.moves as Traversal | undefined)?.ladderHeld() ?? -1;
      if (held === 0 && holdFrom < 0) holdFrom = Date.now();
      if (held !== 0 && holdFrom >= 0 && holdTo < 0) holdTo = Date.now();
      vi.advanceTimersByTime(TICK_MS);
      return cmd;
    };
    // Both seated and the page standing; then both laid where the script starts, on idle commands either side.
    for (let i = 0; i < 240 && !(page.sim && !page.locked && room.player(1)?.alive && room.player(2)?.alive); i++) step(IDLE, {});
    expect(page.sim && !page.locked, 'the page stands in the room').toBeTruthy();
    for (let i = 0; i < 30; i++) step(IDLE, {});
    const a = room.player(2)!, b = room.player(1)!;
    // The window: seat 2 on the deck behind the ladder's head (its back to it, as roomLadderDoor's head case), seat 1 in front
    // of its foot -- forty apart in height, so the room's body push (`Room.seatBodies`, which this rig's page does not draw)
    // never moves either; the measure: seat 2 at the foot, seat 1 off to the side.
    const bAt: [number, number, number] = inWindow ? [0, 10, 24] : [30, 10, 40];
    if (inWindow) a.sim.walker.place(0, 60, -20); else a.sim.walker.place(0, 10, 24);
    a.sim.walker.state.yaw = 0; a.sim.allowSnap();
    b.sim.walker.place(...bAt); b.sim.walker.state.yaw = 0; b.sim.allowSnap();
    page.sim!.walker.place(...bAt); page.sim!.walker.state.yaw = 0;
    for (let i = 0; i < 90; i++) step(IDLE, {});
    const am = (): Traversal => room.player(2)!.sim.moves as Traversal;
    const pm = (): Traversal => page.moves()!;
    if (inWindow) {
      // THE WINDOW: CLIMB offered to each (seat 2 at the head, backing onto its short quad; seat 1 at the foot); seat 2
      // presses and mounts at the head; seat 1 presses on its next command, while its page still draws the ladder free --
      // the host refuses (its count 1); the page's tick clears the ask once it draws the climber (D4:L509100-509106), the
      // room's mirror on the same command.
      for (let i = 0; i < 400 && (am().climbPrompt()?.kind !== 'ladder' || pm().climbPrompt()?.kind !== 'ladder'); i++) {
        step(pm().climbPrompt()?.kind === 'ladder' ? IDLE : { ...IDLE, forward: 1 }, am().climbPrompt()?.kind === 'ladder' ? {} : { forward: -1 });
      }
      expect(am().climbPrompt()?.kind, "seat 2 offered the head's CLIMB").toBe('ladder');
      expect(pm().climbPrompt()?.kind, "seat 1's page offered CLIMB at the free ladder").toBe('ladder');
      step(IDLE, { forward: -1, buttons: Button.Action });
      for (let i = 0; i < 60 && holdFrom < 0; i++) step(IDLE, {});
      expect(holdFrom, 'seat 2 holds the ladder in the room').toBeGreaterThan(0);
      const press = step({ ...IDLE, buttons: Button.Action }, {});
      for (let i = 0; i < 90; i++) step(IDLE, {});
      step({ ...IDLE, buttons: Button.Jump }, {});
      for (let i = 0; i < 60; i++) step(IDLE, {});
      client.close();
      const pressSeq = press!.seq;
      const stood = (side: Map<number, Side>): number => { let n = 0; for (let s = pressSeq; side.get(s)?.asked; s++) n++; return n; };
      const after = [...pageSide].filter(([s]) => s > pressSeq + 90);
      const jumped = after.some(([s, e]) => e.jumps > pageSide.get(pressSeq)!.jumps && (roomSide.get(s)?.jumps ?? 0) > (roomSide.get(pressSeq)?.jumps ?? 0));
      // Compared from seat 1's press on: on the approach side by side, the room's mover pushes the two bodies apart
      // (`../../viewer/src/pushApart`) and this rig's page draws no bodies into its own mover, so the offer's onset there
      // can differ by a command or two (measured: 2, the counts equal) -- the rig's, not the ladder's.
      let commands = 0, parted = 0, run = 0, longest = 0;
      for (const [seq, e] of [...pageSide].sort((x, y) => x[0] - y[0])) {
        const r = roomSide.get(seq);
        if (!r || seq < pressSeq) continue;
        commands++;
        if (e.count !== r.count || e.offered !== r.offered || e.asked !== r.asked || e.kind !== r.kind || e.jumps !== r.jumps) { parted++; run++; longest = Math.max(longest, run); } else run = 0;
      }
      return {
        latencyMs, jitterMs, commands, parted, longestParted: longest, mountLagMs: Number.NaN, dropLagMs: Number.NaN,
        offeredOccupied: 0, askedOccupied: 0, mounted: null,
        window: { granted: page.granted, askedFor: stood(pageSide), roomAskedFor: stood(roomSide), jumped },
      };
    }
    // Seat 2 to the ladder's foot, its press, its take, up the rungs.
    for (let i = 0; i < 400 && am().climbPrompt()?.kind !== 'ladder'; i++) step(IDLE, { forward: 1 });
    step(IDLE, { buttons: Button.Action });
    for (let i = 0; i < 400 && am().state().kind !== 'ladder'; i++) step(IDLE, {});
    for (let i = 0; i < 400 && room.player(2)!.sim.walker.state.y < 14; i++) step(IDLE, { forward: 1 });
    // Seat 1 across to the ladder's foot while seat 2 stays on the rungs (the page facing -z: right is -x).
    for (let i = 0; i < 400 && page.sim!.walker.state.x > 0.5; i++) step({ ...IDLE, right: -1 }, {});
    for (let i = 0; i < 120; i++) step({ ...IDLE, forward: 1 }, {});
    // A press at the occupied foot: nothing to ask on either side.
    step({ ...IDLE, forward: 1, buttons: Button.Action }, {});
    for (let i = 0; i < 30; i++) step({ ...IDLE, forward: 1 }, {});
    // Seat 2 on up and off at the head; seat 1 waits at the foot until its page draws the ladder free, then presses.
    for (let i = 0; i < 900 && (am().state().kind !== 'none' || room.player(2)!.sim.walker.state.y < 39); i++) step({ ...IDLE, forward: 1 }, { forward: 1 });
    for (let i = 0; i < 120 && pm().climbPrompt()?.kind !== 'ladder'; i++) step({ ...IDLE, forward: 1 }, {});
    step({ ...IDLE, buttons: Button.Action }, {});
    for (let i = 0; i < 120; i++) step(IDLE, {});
    client.close();
    // The page's mount on the freed ladder, and the room's run of that command.
    const mountSeq = [...pageSide].filter(([, p]) => p.kind === 'ladderMount').map(([seq]) => seq).sort((x, y) => x - y)[0];
    const mounted: Cell['mounted'] = mountSeq === undefined ? null : { page: pageSide.get(mountSeq)!.kind, room: roomSide.get(mountSeq)?.kind ?? 'not run' };
    // The measure, command by command over the commands both sides ran.
    let commands = 0, parted = 0, run = 0, longest = 0, offeredOccupied = 0, askedOccupied = 0;
    let seenFrom = -1, seenTo = -1;
    for (const [seq, p] of [...pageSide].sort((x, y) => x[0] - y[0])) {
      const r = roomSide.get(seq);
      if (!r) continue;
      commands++;
      if (p.count !== r.count || p.offered !== r.offered || p.asked !== r.asked || p.kind !== r.kind || p.jumps !== r.jumps) { parted++; run++; longest = Math.max(longest, run); } else run = 0;
      if (p.count > 0 && p.offered) offeredOccupied++;
      if (p.count > 0 && p.asked) askedOccupied++;
      if (p.count > 0 && seenFrom < 0) seenFrom = p.at;
      if (p.count === 0 && seenFrom >= 0 && seenTo < 0) seenTo = p.at;
    }
    return {
      latencyMs, jitterMs, commands, parted, longestParted: longest,
      mountLagMs: seenFrom >= 0 && holdFrom >= 0 ? Math.round(seenFrom - holdFrom) : Number.NaN,
      dropLagMs: seenTo >= 0 && holdTo >= 0 ? Math.round(seenTo - holdTo) : Number.NaN,
      offeredOccupied, askedOccupied, mounted,
    };
  }

  for (const [latencyMs, jitterMs] of [[50, 10], [200, 40]] as const) {
    it(`${latencyMs} ms +- ${jitterMs} each way, the window: an ask made while the page still draws the ladder free is refused by the room and cleared once the climber is drawn -- on the same command on both sides; the jump after is taken`, () => {
      const c = run(latencyMs, jitterMs, true);
      console.log(`[F4 window] ${JSON.stringify(c)}`);
      const w = c.window!;
      expect(w.granted, 'no grant to the second asker').toBe(0);
      expect(w.askedFor, "the ask stood on the page (the view's lag), not 150 frames").toBeGreaterThan(0);
      expect(w.askedFor).toBeLessThan(40);
      expect(w.roomAskedFor, "the room's mirror stood as long").toBe(w.askedFor);
      expect(c.longestParted, 'page and room never part').toBe(0);
      expect(w.jumped, 'the jump after it taken on both').toBe(true);
    }, 120_000);
  }

  for (const [latencyMs, jitterMs] of [[50, 10], [100, 20], [200, 40]] as const) {
    it(`${latencyMs} ms +- ${jitterMs} each way: the page's count and the room's part for no more than a snapshot interval; no CLIMB at the occupied ladder; the freed ladder mounts on both`, () => {
      const c = run(latencyMs, jitterMs);
      console.log(`[F4 measure] ${JSON.stringify(c)}`);
      expect(c.commands, 'commands compared').toBeGreaterThan(600);
      expect(c.longestParted, 'the longest parting, commands (one snapshot interval: 2)').toBeLessThanOrEqual(2);
      expect(c.offeredOccupied, 'CLIMB never offered while the page draws the ladder occupied').toBe(0);
      expect(c.askedOccupied, 'no pending climb while the page draws the ladder occupied').toBe(0);
      expect(Number.isFinite(c.mountLagMs) && Number.isFinite(c.dropLagMs), 'the climber drawn on the ladder and off it').toBe(true);
      expect(c.mounted, 'the freed ladder mounted on the same command on the page and in the room').toEqual({ page: 'ladderMount', room: 'ladderMount' });
    }, 120_000);
  }
});
