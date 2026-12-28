import { describe, expect, it } from 'vitest';
import { NetClient, type NetWalk, type WebSocketLike } from '../src/net/client';
import { encodeSnapshot } from '../src/net/codec';
import { PROTOCOL_VERSION, type ServerEvent } from '../src/net/protocol';

/**
 * HS-064 part 4 (research 179 s11.6): which posture report the client offers the walk as a refused hit's own
 * (`NetClient`, the third argument of `reconcilePosture`). The room sends that report in the hit's own step, straight after
 * its `hurt`; nothing on the wire marks it, so the client says no more than "a `hurt` was heard in this step and no flinch
 * of mine since", and the walk settles it by the report (`WalkMode.reconcilePosture`; match `hitStanceReturn.test.ts`).
 */
const HURT = { type: 'hurt', health: [1, 1, 1, 1, 1, 1], from: [0, 0, 0], part: 0, n: 1 };
const flinch = (id: number) => ({ type: 'flinch', id, clip: 'seal_flinch_rarm', from: 41, until: 60 });
const RESUME = { type: 'resume', id: 1, at: [0, 0, 0], yaw: 0, posture: 'stand', seq: 40, health: [1, 1, 1, 1, 1, 1], armour: [0, 0, 0, 0, 0, 0] };
/** The room's welcome, whole as the wire names it, so that a field left out is a type error; no world, so no `env` and its `epoch`. */
const WELCOME: Omit<Extract<ServerEvent, { type: 'welcome' }>, 'env' | 'epoch'> = {
  type: 'welcome', id: 1, version: PROTOCOL_VERSION, map: 'MP99', tick: 0, role: 'player', team: 'seal', queue: 0, name: 'A', players: [],
  rules: 'classic', round: 1, rounds: 3, ghost: false,
};

function client() {
  const socket: WebSocketLike = { binaryType: 'arraybuffer', readyState: 1, onopen: null, onclose: null, onmessage: null, onerror: null, send: () => undefined, close: () => undefined };
  const hurts: boolean[] = [];
  const walk: NetWalk = {
    setNetTap: () => undefined, respawn: () => true, nudge: () => undefined, setLocked: () => undefined, knock: () => true,
    reconcilePosture: (_r, _replayed, hurt) => { hurts.push(hurt === true); return 'agree'; },
  };
  const net = new NetClient({ url: 'ws://x', map: 'MP99', name: 'A', socket: () => socket }, walk);
  socket.onopen?.({});
  const hear = (ev: object): void => { socket.onmessage?.({ data: JSON.stringify(ev) }); };
  let seq = 40;
  const report = (): void => hear({ type: 'ownPosture', seq: ++seq, stance: 'stand', pending: null, clip: true });
  const snapshot = (): void => { socket.onmessage?.({ data: encodeSnapshot({ tick: 9, own: null, bodies: [] }) }); };
  hear(WELCOME);
  hear({ type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 0 });
  return { net, hear, report, snapshot, hurts };
}

describe('HS-064 part 4: the posture report a refused hit may have sent', () => {
  it('is the one after a hurt in the same step, once', () => {
    const c = client();
    c.report(); c.hear(HURT); c.report(); c.report();
    expect(c.hurts).toEqual([false, true, false]);
    c.net.close();
  });
  for (const [name, between, offered] of [
    ['the page\'s own flinch (the hit was taken)', (c: ReturnType<typeof client>) => c.hear(flinch(1)), false],
    ['another\'s flinch', (c: ReturnType<typeof client>) => c.hear(flinch(2)), true],
    ['a snapshot (the step is over)', (c: ReturnType<typeof client>) => c.snapshot(), false],
    ['a spawn of its own', (c: ReturnType<typeof client>) => c.hear({ type: 'spawn', id: 1, at: [0, 0, 0], yaw: 0, after: 40 }), false],
    ['a resume', (c: ReturnType<typeof client>) => c.hear(RESUME), false],
    ['its own flinch, then a second hurt', (c: ReturnType<typeof client>) => { c.hear(flinch(1)); c.hear(HURT); }, true],
  ] as const) {
    it(`${name} between: ${offered ? 'offered' : 'not offered'}`, () => {
      const c = client();
      c.hear(HURT); between(c); c.report();
      expect(c.hurts).toEqual([offered]);
      c.net.close();
    });
  }
});
