// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { CollisionOwner, GridParams, WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { NetClient, SNAP_DISTANCE, type WebSocketLike } from '../src/net/client';
import { encodeSnapshot } from '../src/net/codec';
import { PROTOCOL_VERSION, type ServerEvent } from '../src/net/protocol';
import type { Walker } from '../src/mover';
import { packGround, WalkMode } from '../src/walk';

/**
 * The second reader's finding (4) on C105 6a606ee91f, unchanged by C113 (LATER 1176's K + 1 landing, `LANDING_FRAME_READING`).
 * Under the flag the contact frame K lifts the feet to the floor and clears the flag (`FUN_0059ad30` D:L456314-456323); the
 * NEXT frame's `FUN_0059b440` adds g dt to the fall speed, moves the altitude by it (D:L456496-456498) and only then tests
 * the altitude against the bare floor, handing the speed to the landing when it is on or under it (D:L456513-456516; r0004
 * `FUN_005a0f60` D4:L497520-497540). The port committed the K + 1 landing from the vertical speed alone and put the feet
 * back at the K lift's height. Between the two frames the page's net client may move the body: a server correction
 * (`NetClient.reconcileFeet` -> `WalkMode.nudge`, walk.ts) laid after the K tick. Here it raises the feet 30 u -- a snapped
 * correction, over `SNAP_DISTANCE` -- so frame K + 1's step leaves them well over the floor: by the original's rule no
 * landing; the body falls on and lands on its later contact.
 *
 * The rig: a real WalkMode and a real NetClient on a socket that answers nothing but the snapshots the test hands it; one
 * flat floor (synthetic geometry, no disc); the page's mover placed 26 u up (`setAirborne`: flagged, `FALL_FLAG_PLACED_READING`).
 */

const G = 235, F = 525 / 15734;
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
};
const ground = packGround(PARAMS, [FLOOR], [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 } as CollisionOwner]);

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

function rig() {
  const socket = fakeSocket();
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined; c.releasePointerCapture = () => undefined; c.hasPointerCapture = () => false;
  const fly = new FlyCamera(c);
  const walk = new WalkMode(fly);
  walk.setGround(ground, [0, 0, 0]);
  fly.setPose({ x: 0, y: 40, z: 0, yaw: 0, pitch: 0 });
  fly.groundWish = () => ({ forward: 0, right: 0, boost: false });
  const client = new NetClient({ url: 'mem', map: 'SYN', name: 'A', socket: () => socket }, walk);
  socket.server({ type: 'welcome', id: 3, version: PROTOCOL_VERSION, map: 'SYN', tick: 0, role: 'player', team: 'seal', queue: 0 } as unknown as ServerEvent);
  socket.server({ type: 'spawn', id: 3, at: [0, 0, 0], yaw: 0, after: 0 } as unknown as ServerEvent);
  const walker = (): Walker => (walk as unknown as { walker: Walker }).walker;
  const frame = (): void => { fly.update(1 / 60); walk.frame(1 / 60); };
  /** The room's word on the newest command: the page's own feet then, raised `dy` (its facing the page's own). */
  const ack = (dy: number): void => {
    const s = walker().state, seq = client.lastSeq();
    socket.onmessage?.({
      data: encodeSnapshot({ tick: seq + 1, own: { ack: seq, x: s.x, y: s.y + dy, z: s.z, vx: 0, vy: 0, vz: 0, facing: { yaw: s.yaw, pitch: s.pitch } }, bodies: [] }),
    });
  };
  return { client, walker, frame, ack };
}

describe('(4) the K + 1 landing steps the height and tests the floor before it lands (FUN_0059b440 D:L456496-456516; D4:L497520-497540)', () => {
  it('a correction that raises the feet 30 u between the K lift and frame K + 1: K + 1 does not land, and the body lands on its later contact', () => {
    const { client, walker, frame, ack } = rig();
    for (let i = 0; i < 30; i++) frame();
    const w = walker();
    expect(w.airborne, 'stood on the floor').toBe(false);
    w.state.y += 26;
    w.setAirborne(true);
    let k = 0;
    for (let i = 0; i < 120 && !(w.airborne && Math.abs(w.state.y) < 1e-9); i++) frame();
    expect(w.airborne && Math.abs(w.state.y) < 1e-9, 'frame K: lifted to the floor, still airborne').toBe(true);
    k = Math.round(-w.state.vy / (G * F));                        // the contact frame's speed is K g dt from rest
    ack(30);                                                      // the room's body 30 u higher at that command
    expect(client.corrections.snapped, 'a snapped correction (over SNAP_DISTANCE)').toBe(1);
    expect(30).toBeGreaterThan(SNAP_DISTANCE);
    expect(w.state.y).toBeCloseTo(30, 6);
    frame(); frame();                                             // frame K + 1's two ticks
    expect(w.airborne, 'frame K + 1: its step leaves the feet over the floor -- no landing').toBe(true);
    expect(w.state.y).toBeCloseTo(30 - (k + 1) * G * F * F, 6);
    for (let i = 0; i < 120 && w.airborne; i++) frame();
    expect(w.airborne).toBe(false);
    expect(w.state.y, 'landed on the floor').toBeCloseTo(0, 6);
    expect(w.landing!.speed, 'on a later contact, faster than frame K + 1').toBeGreaterThan((k + 1) * G * F + 1);
    client.close();
  });
});
