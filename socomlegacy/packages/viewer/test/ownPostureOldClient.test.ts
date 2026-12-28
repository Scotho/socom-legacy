import { describe, expect, it } from 'vitest';
import { NetClient, type NetWalk, type WebSocketLike } from '../src/net/client';
import { PROTOCOL_VERSION, type Command, type ServerEvent } from '../src/net/protocol';
import type { Knock } from '../src/net/blast';

/**
 * lane-stance PART 2 (GUARDED: the wire): the room's new `ownPosture` event is additive -- no PROTOCOL_VERSION change --
 * because a page that does not know it ignores it: `NetClient`'s event switch falls to `default: break` for an unknown
 * type, then hands it to its listeners, none of which acts on it (`client.ts` `event`). Here a client whose walk has no
 * `reconcilePosture` (an older page's walk, or any `NetWalk` without the member) hears the event, before and after its
 * welcome: nothing throws, nothing reaches the walk, its listeners hear it as heard, and its counters are untouched.
 */

/** The room's welcome, whole as the wire names it, so that a field left out is a type error; no world, so no `env` and its `epoch`. */
const WELCOME: Omit<Extract<ServerEvent, { type: 'welcome' }>, 'env' | 'epoch'> = {
  type: 'welcome', id: 1, version: PROTOCOL_VERSION, map: 'MP99', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'Old', players: [],
  rules: 'classic', round: 1, rounds: 3, ghost: false,
};

class FakeSocket implements WebSocketLike {
  binaryType = 'arraybuffer';
  readyState = 1;
  onopen: ((ev: unknown) => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  sent: (string | Uint8Array)[] = [];
  send(data: string | Uint8Array): void { this.sent.push(data); }
  close(): void { this.readyState = 3; }
  hear(ev: object): void { this.onmessage?.({ data: JSON.stringify(ev) }); }
}

/** A walk that records every call the client makes on it -- and has no `reconcilePosture`. */
class OldWalk implements NetWalk {
  calls: string[] = [];
  setNetTap(_tap: ((cmd: Omit<Command, 'seq'>, feet: [number, number, number]) => void) | null): void { this.calls.push('setNetTap'); }
  respawn(): boolean { this.calls.push('respawn'); return true; }
  nudge(): void { this.calls.push('nudge'); }
  setLocked(on: boolean): void { this.calls.push(`setLocked ${on}`); }
  knock(_k: Knock): boolean { this.calls.push('knock'); return true; }
}

describe('PART 2: an older page ignores the room\'s own posture report (additive JSON, the version kept)', () => {
  it('heard before and after the welcome: no throw, no call on the walk, the listeners hear it, the counters untouched', () => {
    const socket = new FakeSocket();
    const walk = new OldWalk();
    const client = new NetClient({ url: 'ws://x', map: 'MP99', name: 'Old', socket: () => socket }, walk);
    const heard: string[] = [];
    client.on((ev: ServerEvent) => heard.push(ev.type));
    socket.onopen?.({});
    const report = { type: 'ownPosture', seq: 12, stance: 'crouch', pending: null, clip: true };
    walk.calls.length = 0;
    expect(() => socket.hear(report)).not.toThrow();
    socket.hear(WELCOME);
    walk.calls.length = 0;
    const before = JSON.stringify(client.corrections);
    expect(() => socket.hear({ ...report, seq: 40, stance: 'prone' })).not.toThrow();
    expect(walk.calls, 'nothing reached the walk').toEqual([]);
    expect(heard.filter((t) => t === 'ownPosture')).toHaveLength(2);
    expect(JSON.stringify(client.corrections)).toBe(before);
    client.close();
  });
});
