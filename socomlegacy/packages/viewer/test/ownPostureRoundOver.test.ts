import { describe, expect, it } from 'vitest';
import { NetClient, type NetWalk, type WebSocketLike } from '../src/net/client';
import { PROTOCOL_VERSION, type Command, type OwnPosture, type ServerEvent } from '../src/net/protocol';
import type { Knock } from '../src/net/blast';

/**
 * lane-stance, the review of record of 8eb8652866, finding 7 (product half; the adoption is page prediction): no adoption
 * while the round is over on the page's OWN knowledge -- from the `roundOver` the client heard to the next `roundStart` --
 * so a page that installs no round hold (the lightweight page on this base) never snaps its body, hidden under the round
 * screens, up to four times a second; the next round's spawn stands both bodies anyway. Held in `NetClient`, not in any
 * page, so it does not depend on which page laid a hold: a walk with `reconcilePosture` is not asked while the round is over.
 */

/** The room's welcome, whole as the wire names it, so that a field left out is a type error; no world, so no `env` and its `epoch`. */
const WELCOME: Omit<Extract<ServerEvent, { type: 'welcome' }>, 'env' | 'epoch'> = {
  type: 'welcome', id: 1, version: PROTOCOL_VERSION, map: 'MP99', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'Lite', players: [],
  rules: 'classic', round: 1, rounds: 3, ghost: false,
};

class FakeSocket implements WebSocketLike {
  binaryType = 'arraybuffer';
  readyState = 1;
  onopen: ((ev: unknown) => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  send(): void {}
  close(): void { this.readyState = 3; }
  hear(ev: object): void { this.onmessage?.({ data: JSON.stringify(ev) }); }
}

class AdoptingWalk implements NetWalk {
  asked: OwnPosture[] = [];
  setNetTap(_tap: ((cmd: Omit<Command, 'seq'>, feet: [number, number, number]) => void) | null): void {}
  respawn(): boolean { return true; }
  nudge(): void {}
  setLocked(): void {}
  knock(_k: Knock): boolean { return true; }
  reconcilePosture(report: OwnPosture): string { this.asked.push(report); return 'debounce'; }
}

describe('the round over on the page\'s own knowledge: no posture adoption until the next round', () => {
  it('a report heard after roundOver is not passed to the walk; after roundStart it is again', () => {
    const socket = new FakeSocket();
    const walk = new AdoptingWalk();
    const client = new NetClient({ url: 'ws://x', map: 'MP99', name: 'Lite', socket: () => socket }, walk);
    socket.onopen?.({});
    socket.hear(WELCOME);
    socket.hear({ type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 0 });
    const report = (seq: number): object => ({ type: 'ownPosture', seq, stance: 'crouch', pending: null, clip: false });
    socket.hear(report(5));
    expect(walk.asked.map((r) => r.seq), 'in play: asked').toEqual([5]);
    expect(client.roundIsOver()).toBe(false);
    socket.hear({ type: 'roundOver', round: 1, winner: 'seal', wins: { seal: 1, terrorist: 0 }, matchOver: false, screens: [] });
    expect(client.roundIsOver()).toBe(true);
    socket.hear(report(13));
    socket.hear(report(21));
    expect(walk.asked.map((r) => r.seq), 'over: not asked').toEqual([5]);
    socket.hear({ type: 'roundStart', round: 2, seconds: 360, wins: { seal: 1, terrorist: 0 }, rounds: 3 });
    expect(client.roundIsOver()).toBe(false);
    socket.hear(report(29));
    expect(walk.asked.map((r) => r.seq), 'the next round: asked again').toEqual([5, 29]);
    client.close();
  });

  // C103-2 (the third reader of db1cb9e471, FIX BEFORE LANDING; and its other reader's LATER): the guard learned only from
  // the events. A page that joins or resumes under the round screens hears no `roundOver` -- the welcome names the phase
  // (`phase: 'over'`, the room's `wirePhase`) and the join envelope the result the full page draws -- so it adopted under
  // them; and the room's abandonment (`abandoned`: the waiting room, every seat spawned again, `room.ts` `abandon`) clears
  // the full page's screens but left the guard set, so the waiting room's reports were never asked. Both sequences, on the
  // shared client the full and the lightweight pages use.
  const report = (seq: number): object => ({ type: 'ownPosture', seq, stance: 'crouch', pending: null, clip: false });
  const over = { type: 'roundOver', round: 1, winner: 'seal', wins: { seal: 1, terrorist: 0 }, matchOver: false, screens: [] };
  const start = { type: 'roundStart', round: 2, seconds: 360, wins: { seal: 1, terrorist: 0 }, rounds: 3 };
  const join = (welcome: object): { socket: FakeSocket; walk: AdoptingWalk; client: NetClient } => {
    const socket = new FakeSocket();
    const walk = new AdoptingWalk();
    const client = new NetClient({ url: 'ws://x', map: 'MP99', name: 'Lite', socket: () => socket }, walk);
    socket.onopen?.({});
    socket.hear({ ...WELCOME, ...welcome });
    return { socket, walk, client };
  };

  it('C103-2: a join under the round screens (the welcome\'s phase "over"): not asked until the next round\'s start', () => {
    const { socket, walk, client } = join({ phase: 'over' });
    socket.hear({ type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 0 });
    expect(client.roundIsOver(), 'the welcome named the round screens').toBe(true);
    socket.hear(report(5));
    expect(walk.asked.map((r) => r.seq), 'under the screens: not asked').toEqual([]);
    socket.hear(start);
    socket.hear(report(13));
    expect(walk.asked.map((r) => r.seq), 'the next round: asked').toEqual([13]);
    client.close();
  });

  it('C103-2: a resume under the round screens: not asked after its `resume` either', () => {
    const { socket, walk, client } = join({ phase: 'over', resumed: true });
    socket.hear({ type: 'resume', id: 1, seq: 40, at: [0, 0, 0], yaw: 0 });
    socket.hear(report(41));
    expect(walk.asked.map((r) => r.seq), 'resumed under the screens: not asked').toEqual([]);
    expect(client.roundIsOver()).toBe(true);
    client.close();
  });

  it('C103-2: a join in play, or in the decided hold (a page there through the round hears `roundOver` only at its end): asked', () => {
    for (const phase of ['play', 'decided', 'expired', 'waiting']) {
      const { socket, walk, client } = join({ phase, ...(phase === 'decided' ? { decided: { winner: 'seal', reason: 'elimination' } } : {}) });
      socket.hear({ type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 0 });
      expect(client.roundIsOver(), phase).toBe(false);
      socket.hear(report(5));
      expect(walk.asked.map((r) => r.seq), phase).toEqual([5]);
      client.close();
    }
  });

  it('C103-2: the round abandoned under its screens: the waiting room\'s reports are asked again', () => {
    const { socket, walk, client } = join({ phase: 'play' });
    socket.hear({ type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 0 });
    socket.hear(over);
    expect(client.roundIsOver()).toBe(true);
    socket.hear({ type: 'abandoned' });
    socket.hear({ type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 9 });   // the waiting room's spawn (`abandon`)
    expect(client.roundIsOver(), 'abandoned: no round is over').toBe(false);
    socket.hear(report(13));
    expect(walk.asked.map((r) => r.seq), 'the waiting room: asked').toEqual([13]);
    client.close();
  });
});
