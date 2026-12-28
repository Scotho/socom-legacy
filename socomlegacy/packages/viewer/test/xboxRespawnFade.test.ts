// @vitest-environment jsdom
/**
 * LATER 1843 on the Xbox lightweight fork (atlas LEADS L204; reading, pending review; research 91 §4.1): the room takes
 * the dead Action once more than 5 s have passed and the body's fade from the alpha it died with has run out (0.1 a
 * second; a spawn fades in at 4.0 a second), so a body killed inside its spawn's 0.25 s fade-in waits less than 10 s.
 * The fork's walking runtime on a fake room socket, end to end: the room's snapshots and events go through the real
 * `NetClient` (its `deathAlpha`, dated by the snapshots heard), the runtime's own-corpse time (`walkingRuntime`'s
 * `corpseShownS(..., deathAlpha)`) through the real `Play`, and the ready through the real `walkingMatch`.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { Matrix4 } from 'three';
import { packGround } from '../src/walk';
import { bareMeta } from '../src/worldState';
import { TICK_HZ, type ServerEvent } from '../src/net/protocol';
import { RESPAWN_FADE_S, RESPAWN_PROMPT_S } from '../src/net/deaths';
import type { WebSocketLike } from '../src/net/client';
import { encodeSnapshot } from '../src/net/codec';
import type { BodyRig, WalkingMap } from '../src/xboxPrototype/runtimeAssets';
import { walkingRuntime } from '../src/xboxPrototype/walkingRuntime';

const clean: (() => void)[] = [];
afterEach(() => { for (const dispose of clean.splice(0).reverse()) dispose(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/**
 * The fork's runtime in a respawn game: the snapshot at `spawnTick` heard, the seat's spawn, the snapshots `between`
 * heard, the kill, then the room's next snapshot heard at `afterKill` (LATER 1843's review: the room sends on even
 * ticks only, and a kill inside its tick before that tick's snapshot, so each sequence below is one a room can send).
 */
function killedAfterSpawn(spawnTick: number | null, between: readonly number[], afterKill: number, welcomeTick = 0) {
  let socket!: WebSocketLike, now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('WebSocket', class {
    readyState = 1; bufferedAmount = 0; binaryType = 'arraybuffer';
    onopen = null; onclose = null; onmessage = null; onerror = null;
    constructor() { socket = this; }
    send() {}
    close() { this.readyState = 3; }
  });
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const canvas = document.createElement('canvas'); document.body.append(canvas); clean.push(() => canvas.remove());
  const ground = packGround({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
    [{ modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
      points: Float32Array.from([-200, 0, 200, 200, 0, 200, 200, 0, -200, -200, 0, -200]) }],
    [{ modelName: 'worldmodel', path: 'worldmodel/ground', first: 0, count: 1 }]);
  const identity = () => new Float32Array(new Matrix4().elements);
  const body: BodyRig = { model: 'fixture', height: 20, at: null, fittings: [],
    parts: ['skel_root', 'rhand'].map((name, i) => ({ name, parent: i ? 0 : -1,
      bindLocal: identity(), bindWorld: identity(), bbox: new Float32Array([-1, -1, -1, 1, 1, 1]) })) };
  const runtime = walkingRuntime(canvas, { ground, meta: bareMeta(), doors: [], camera: null, origin: [0, 0, 0], metersPerUnit: 0.1 } as unknown as WalkingMap,
    { clips: [], table: null }, [body], { url: 'ws://fixture.invalid', map: 'MP2', name: 'Fixture' });
  clean.push(() => runtime.dispose()); canvas.focus(); socket.onopen?.({});
  const server = (event: ServerEvent) => socket.onmessage?.({ data: JSON.stringify(event) });
  /** The room's snapshot at its tick `tick` (no bodies): the room's clock as this page hears it. */
  const snapshot = (tick: number) => socket.onmessage?.({ data: encodeSnapshot({ tick, own: null, bodies: [] }) });
  server({ type: 'welcome', id: 7, version: 4, map: 'MP2', tick: welcomeTick, role: 'player', team: 'seal', queue: 0, name: 'Me', rules: 'respawn', round: 1, rounds: 3,
    players: [{ id: 7, name: 'Me', team: 'seal' }, { id: 9, name: 'Enemy', team: 'terrorist' }], phase: 'play' } as unknown as ServerEvent);
  if (spawnTick !== null) snapshot(spawnTick);                  // null: none heard before the spawn (a spawn at the hello)
  server({ type: 'spawn', id: 7, at: [0, 0, 0], yaw: 0, after: 0 } as ServerEvent);
  runtime.step(1 / 60, now);
  for (const tick of between) snapshot(tick);
  server({ type: 'kill', killer: 9, victim: 7, weapon: 'AK47', how: 'weapon', clip: null } as unknown as ServerEvent);
  snapshot(afterKill);
  const client = runtime.client()!;
  /** `seconds` of the page's real time in quarter-second frames (sums exact in binary), the room's clock left where it was. */
  const run = (seconds: number) => { for (let i = 0; i < seconds * 4; i++) { now += 250; runtime.step(1 / 60, now, 0.25); } };
  /** The room's snapshot heard `ticks` past the first one heard after the kill. */
  const room = (ticks: number) => snapshot(afterKill + ticks);
  const ready = () => runtime.report().match!.respawnReady;
  return { runtime, client, run, room, ready };
}

/** The even ticks from `from` to `to`, both included: every snapshot a room sends between them. */
const evens = (from: number, to: number) => Array.from({ length: (to - from) / 2 + 1 }, (_, i) => from + 2 * i);

it('LATER 1843: killed at alpha 0.8 (inside the fade-in), the own corpse goes at 8 s and the ready comes at 8 s, not 10 s', () => {
  // Every snapshot to 510 heard, the kill, then 512: twelve ticks from the spawn's last heard to the kill's first after,
  // 12/60 s at 4.0 a second. The room's kill was 511 or 512, so a press sent on the snapshot 480 ticks on (992) runs 480
  // ticks or more after it.
  const { runtime, client, run, room, ready } = killedAfterSpawn(500, evens(502, 510), 512);
  expect(client.deathAlpha()).toBeCloseTo(0.8, 12);
  expect(runtime.walk.isDead()).toBe(true);
  run(7.75);
  expect(runtime.play.ownCorpseExpired(), 'the own corpse at 7.75 s: still drawn').toBe(false);
  run(0.25);
  expect(runtime.play.ownCorpseExpired(), 'the own corpse at 8 s (10 x 0.8): gone').toBe(true);
  room(Math.round(7.5 * TICK_HZ));
  expect(ready(), 'the room at 7.5 s: its fade not run out').toBe(false);
  room(8 * TICK_HZ);
  expect(ready(), 'the room at 8 s: past 5 s and the fade run out').toBe(true);
});

it('LATER 1843: killed at alpha 0.4, the own corpse goes at 4 s and the ready comes only past 5 s', () => {
  // LATER 1843's review (the sampling LATER): snapshots on even ticks only. 502 and 504 heard, the kill, then 506: six
  // ticks, 6/60 s at 4.0 a second.
  const { runtime, client, run, room, ready } = killedAfterSpawn(500, [502, 504], 506);
  expect(client.deathAlpha()).toBeCloseTo(0.4, 12);
  run(3.75);
  expect(runtime.play.ownCorpseExpired(), 'the own corpse at 3.75 s: still drawn').toBe(false);
  run(0.25);
  expect(runtime.play.ownCorpseExpired(), 'the own corpse at 4 s (10 x 0.4): gone').toBe(true);
  room(Math.round(4.5 * TICK_HZ));
  expect(ready(), 'the room at 4.5 s: the fade run out, the page\'s own 5 s not').toBe(false);
  run(2);
  expect(ready(), 'the room at 4.5 s with the page at 6 s: the room\'s 5 s not').toBe(false);
  room(RESPAWN_PROMPT_S * TICK_HZ - 2);
  expect(ready(), 'a press now runs at most 5.0 s past the kill at the room: refused there').toBe(false);
  room(RESPAWN_PROMPT_S * TICK_HZ);
  expect(ready(), 'a press now runs past 5 s at the room').toBe(true);
});

it("LATER 1843's review (1): every snapshot lost across the fade-in -- the kill dated by the first after it, the room's 10 s", () => {
  // 502 to 530 lost: the room's body lives 0.5 s, past its 0.25 s fade-in, and is killed at 531, before its snapshot 532.
  // Dated by the last snapshot heard before the kill (500) the alpha was 0.13 and the ready came just past 5 s, a press
  // the room refuses until its 10 s.
  const { runtime, client, run, room, ready } = killedAfterSpawn(500, [], 532);
  expect(client.deathAlpha(), 'the kill may be 0.5 s after the spawn: whole').toBe(1);
  run(9.75);
  expect(runtime.play.ownCorpseExpired(), 'the own corpse at 9.75 s: still drawn').toBe(false);
  run(0.25);
  expect(runtime.play.ownCorpseExpired(), 'the own corpse at 10 s: gone').toBe(true);
  room(RESPAWN_PROMPT_S * TICK_HZ + 2);
  expect(ready(), 'past the room\'s 5 s: it still wants its 10 s').toBe(false);
  room(RESPAWN_FADE_S * TICK_HZ - 2);
  expect(ready(), 'a press now runs 599 ticks past a kill at 532').toBe(false);
  room(RESPAWN_FADE_S * TICK_HZ);
  expect(ready(), 'the room\'s 10 s at the press').toBe(true);
});

it("LATER 1843's review (2): a fresh joiner's first spawn at its hello, no snapshot heard -- dated by the welcome's tick", () => {
  // The room's hello sends the welcome (its `tick`, 500), then spawns the seat at that same tick in the same call; its
  // snapshots go out at a step's end, so none is heard before the spawn. 502 and 504 heard, the kill, then 506: six ticks
  // from the welcome's, alpha 0.4 -- as the case above where 500 was a snapshot heard.
  const { runtime, client, run, room, ready } = killedAfterSpawn(null, [502, 504], 506, 500);
  expect(client.deathAlpha()).toBeCloseTo(0.4, 12);
  run(3.75);
  expect(runtime.play.ownCorpseExpired(), 'the own corpse at 3.75 s: still drawn').toBe(false);
  run(0.25);
  expect(runtime.play.ownCorpseExpired(), 'the own corpse at 4 s (10 x 0.4): gone').toBe(true);
  run(2);
  room(RESPAWN_PROMPT_S * TICK_HZ - 2);
  expect(ready(), 'a press now runs at most 5.0 s past the kill at the room').toBe(false);
  room(RESPAWN_PROMPT_S * TICK_HZ);
  expect(ready(), 'a press now runs past 5 s at the room').toBe(true);
});
