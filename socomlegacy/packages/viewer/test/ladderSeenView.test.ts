import { afterEach, describe, expect, it, vi } from 'vitest';
import { NetClient, type NetWalk, type WebSocketLike } from '../src/net/client';
import { decodeCommands, encodeSnapshot } from '../src/net/codec';
import type { BodyState, Command, ServerEvent } from '../src/net/protocol';
import type { SeenBody } from '../src/ladderSight';
import { TRAVERSAL_CLIP, TRAVERSAL_CLIPS } from '../src/traversal';

/**
 * R4-LADDER head 2's second review (L1, L3): the view tick the page's ladder count reads for a command is the one the room
 * reads for it (`NetClient.ladderSeen` against match `room.ts` `seenLadders`, which picks the oldest snapshot at or after
 * the command's batch `viewTick` -- the wire's 32-bit float). Through a real `NetClient` on a stand-in walk (the client
 * hands it the drawn bodies and a tap, as it hands `WalkMode`), its socket fed snapshot frames and its command frames read
 * back. No game data.
 */

/** The room's end of the page's socket: text and snapshot frames pushed down; the command frames sent up kept. */
function memSocket(): WebSocketLike & { server(ev: ServerEvent): void; frame(bytes: Uint8Array): void; up: Uint8Array[] } {
  const s = {
    binaryType: 'arraybuffer', readyState: 1, up: [] as Uint8Array[],
    send(data: unknown) { if (typeof data !== 'string') s.up.push(data instanceof Uint8Array ? data : new Uint8Array(data as ArrayBuffer)); },
    close() { s.readyState = 3; },
    onopen: null as WebSocketLike['onopen'], onclose: null as WebSocketLike['onclose'],
    onmessage: null as WebSocketLike['onmessage'], onerror: null as WebSocketLike['onerror'],
    server(ev: ServerEvent) { s.onmessage?.({ data: JSON.stringify(ev) }); },
    frame(bytes: Uint8Array) { s.onmessage?.({ data: bytes.slice().buffer }); },
  };
  return s;
}

/** Another SEAL on the ladder's rungs (its climb clip) or off them. */
function other(on: boolean): BodyState {
  return {
    id: 5, feet: on ? [0, 15, 1.4] : [60, 0, 80], yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, flags: 1, stance: 0, landing: 0, jumps: 0,
    ground: 0, groundForward: 0, groundRight: 0, groundCls: 0, action: 0, actionSerial: 0, actionT: 0, actionSeconds: -1,
    overlay: 0, overlayT: 0, overlaySeconds: 0, turnRate: 0,
    trav: on ? TRAVERSAL_CLIPS.indexOf(TRAVERSAL_CLIP.ladder) + 1 : 0, travFrame: 0, travRootY: Number.NaN, travBlend: 0, travBlendWeight: 0,
    peek: 0, weapon: 255, slot: 0,
  } as BodyState;
}

const IDLE: Omit<Command, 'seq'> = { forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };

/** A client on a stand-in walk, open and seated; the snapshots `at` pushed down (true: the climber on the rungs). */
function rig(at: readonly [number, boolean][]) {
  const socket = memSocket();
  let tap: Parameters<NetWalk['setNetTap']>[0] = null;
  let seen: ((seq: number) => readonly SeenBody[]) | null = null;
  const walk: NetWalk = {
    setNetTap: (t) => { tap = t; }, setLocked: () => undefined, respawn: () => true, nudge: () => undefined,
    setLadderSight: (s) => { seen = s as ((seq: number) => readonly SeenBody[]) | null; },
  };
  const client = new NetClient({ url: 'mem', map: 'SYN', name: 'A', socket: () => socket }, walk);
  socket.onopen?.({});
  socket.server({ type: 'welcome', id: 3, version: 11, map: 'SYN', tick: 0, role: 'player', team: 'seal', queue: 0, epoch: 0, env: { revision: 0, epoch: 0, states: [] } } as unknown as ServerEvent);
  for (const [tick, on] of at) socket.frame(encodeSnapshot({ tick, own: null, bodies: [other(on)] }));
  /** The page makes command `seq` (its count first, as the walk's mover reads it, then the tap): the count and its batch's view tick. */
  const make = (seq: number): { on: boolean; view: number } => {
    const on = (seen!(seq) ?? []).some((b) => b.trav !== 0);
    const before = socket.up.length;
    tap!(IDLE, [0, 0, 0]);
    expect(socket.up.length, 'the command sent').toBe(before + 1);
    return { on, view: decodeCommands(socket.up[socket.up.length - 1]!).viewTick };
  };
  return { client, seen: (seq: number) => (seen!(seq) ?? []).some((b) => b.trav !== 0), make };
}

/** The room's pick (`Room.seenLadders`): the oldest snapshot it sent at or after the view tick, else the newest. */
function roomPick(ticks: readonly [number, boolean][], v: number): boolean {
  const at = ticks.find(([t]) => t >= v) ?? ticks[ticks.length - 1]!;
  return at[1];
}

afterEach(() => { vi.restoreAllMocks(); });

describe("R4-LADDER head 2's second review: the page's ladder view is the room's", () => {
  it('L1: late in a long room, a view tick just past a snapshot\'s reads the snapshot the room reads from the wire\'s 32-bit value', () => {
    // Tick 300000 (83 min at 60 Hz): a 32-bit float steps by 1/32 there, so a view of 300000.004 is carried as 300000.
    const S = 300_000;
    const snaps: [number, boolean][] = [[S - 2, false], [S, true], [S + 2, false]];
    const r = rig(snaps);
    vi.spyOn(r.client, 'viewTick').mockReturnValue(S + 0.004);
    const c = r.make(1);
    expect(c.view, 'the wire carries the 32-bit value').toBe(Math.fround(S + 0.004));
    expect(c.on, "the page reads the room's snapshot").toBe(roomPick(snaps, c.view));
  });

  it("L3: a command run again (a respawn's or a resume's replay, a knock's or a dance's re-run) reads its own command's view, not the next command's", () => {
    const snaps: [number, boolean][] = [[10, true], [20, false]];
    const r = rig(snaps);
    const view = vi.spyOn(r.client, 'viewTick').mockReturnValue(9);
    const first = r.make(1);
    expect(first.on, 'command 1 reads the snapshot at 10: the climber on the rungs').toBe(true);
    view.mockReturnValue(15);
    const second = r.make(2);
    expect(second.on, 'command 2 reads the one at 20: off').toBe(false);
    view.mockReturnValue(19);
    expect(r.seen(3), 'the next command, being made: its own view (20, off)').toBe(false);
    expect(r.seen(1), "command 1 run again: its own batch's view (10, on), as the room ran it").toBe(roomPick(snaps, first.view));
    expect(r.seen(2), "command 2 run again: its own (20, off)").toBe(roomPick(snaps, second.view));
  });
});
