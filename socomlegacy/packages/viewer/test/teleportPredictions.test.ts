import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NetClient, type NetWalk, type WebSocketLike } from '../src/net/client';
import type { ServerEvent } from '../src/net/protocol';
import { encodeSnapshot } from '../src/net/codec';

/**
 * LATER 1630 (a dev instrument, product track): the dev teleport (`../src/main.ts` `teleport`, `?devmode`, the page's
 * own match only) moves the page's mover and the room's at once, but the net client still held its predictions of the
 * commands sent BEFORE it, at the old feet. A snapshot acking one of those after the room's seed carried the new feet,
 * so `reconcileFeet` found an error of the teleport's whole length, snapped the body out by it, and a later ack snapped
 * it back a few units off (throwWallB06.spec's ":612 the body re-placed after the teleport", 14 box failures, every one
 * "still", 1.5-4.3 u off; "largest ever 864 u", "snapped +2"). `NetClient.placedAfter` forgets them, as a spawn does
 * (`spawnedAfter`). No game path calls it: the game's own reconcile is unchanged.
 */

const STILL = { forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
const FAR: [number, number, number] = [500, 0, 0];

function fakeSocket(): WebSocketLike & { server(ev: ServerEvent): void } {
  const s = {
    binaryType: 'blob', readyState: 1,
    send() { /* the commands go nowhere */ },
    close() { s.readyState = 3; s.onclose?.({ code: 1000, reason: '' }); },
    onopen: null as WebSocketLike['onopen'], onclose: null as WebSocketLike['onclose'],
    onmessage: null as WebSocketLike['onmessage'], onerror: null as WebSocketLike['onerror'],
    server(ev: ServerEvent) { s.onmessage?.({ data: JSON.stringify(ev) }); },
  };
  return s;
}

/** A spawned client, one still command sent at the spawn's feet (seq 1); the walk's nudges recorded. */
function spawned() {
  const nudges: number[][] = [];
  let tap: Parameters<NetWalk['setNetTap']>[0] = null;
  const walk: NetWalk = {
    setNetTap: (t) => { tap = t; }, respawn: () => true, setLocked: () => undefined, setDead: () => undefined,
    nudge: (dx, dy, dz) => { nudges.push([dx, dy, dz]); },
  };
  const socket = fakeSocket();
  const client = new NetClient({ url: 'mem', map: 'SYN', name: 'A', socket: () => socket }, walk);
  socket.server({ type: 'welcome', id: 3, version: 11, map: 'SYN', tick: 0, role: 'player', team: 'seal', queue: 0 } as unknown as ServerEvent);
  socket.server({ type: 'spawn', id: 3, at: [0, 0, 0], yaw: 0, after: 0 });
  tap!(STILL, [0, 0, 0]);                                          // seq 1, predicted at the old feet
  const ack = (seq: number, at: readonly number[]): void => socket.onmessage?.({
    data: encodeSnapshot({ tick: seq + 1, own: { ack: seq, x: at[0]!, y: at[1]!, z: at[2]!, vx: 0, vy: 0, vz: 0, facing: { yaw: 0, pitch: 0 } }, bodies: [] }),
  });
  return { client, nudges, tap: (feet: readonly number[]) => tap!(STILL, [feet[0]!, feet[1]!, feet[2]!]), ack };
}

describe('LATER 1630: the dev teleport forgets the predictions sent before it (NetClient.placedAfter)', () => {
  it('without it (the flake): a pre-teleport command acked at the new feet snaps the body by the teleport\'s length', () => {
    const { client, nudges, ack } = spawned();
    ack(1, FAR);                                                   // the room ran seq 1 after its seed at FAR
    expect(client.corrections.snapped).toBe(1);
    expect(nudges).toEqual([FAR]);
  });

  it('with it: the same ack makes no correction and moves nothing', () => {
    const { client, nudges, ack } = spawned();
    client.placedAfter();                                          // the dev teleport, after both movers stood at FAR
    ack(1, FAR);
    expect(client.corrections.snapped).toBe(0);
    expect(client.corrections.small).toBe(0);
    expect(client.corrections.largest).toBe(0);
    expect(nudges).toEqual([]);
  });

  it('the game\'s reconcile after it is unchanged: a command sent after the teleport, acked off its prediction, is corrected', () => {
    const { client, nudges, tap, ack } = spawned();
    client.placedAfter();
    tap(FAR);                                                      // seq 2, predicted at the new feet
    ack(1, FAR);                                                   // forgotten: nothing
    ack(2, [FAR[0] + 40, 0, 0]);                                   // the room's body 40 u on: a snapped correction
    expect(client.corrections.snapped).toBe(1);
    expect(nudges).toEqual([[40, 0, 0]]);
  });

  it('no game path calls it: placedAfter is called from the dev teleport in main.ts alone', () => {
    const src = join(__dirname, '..', 'src');
    const callers: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(name)) {
          readFileSync(p, 'utf8').split('\n').forEach((line, i) => {
            if (/\.placedAfter\(/.test(line)) callers.push(`${p.slice(src.length + 1).replace(/\\/g, '/')}:${i + 1}`);
          });
        }
      }
    };
    walk(src);
    expect(callers.map((c) => c.split(':')[0])).toEqual(['main.ts']);
    const main = readFileSync(join(src, 'main.ts'), 'utf8');
    const body = main.slice(main.indexOf('function teleport('), main.indexOf('\n}\n', main.indexOf('function teleport(')));
    expect(body, 'the one call sits in the dev teleport').toMatch(/\.placedAfter\(/);
  });
});
