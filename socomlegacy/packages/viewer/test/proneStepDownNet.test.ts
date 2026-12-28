// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { CollisionOwner, GridParams, WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { packGround, type Walker, type WalkInput } from '../src/mover';
import { NetClient, type WebSocketLike } from '../src/net/client';
import { encodeSnapshot } from '../src/net/codec';
import { PROTOCOL_VERSION, type ServerEvent } from '../src/net/protocol';
import { WalkMode } from '../src/walk';

/**
 * The second delta of 183b433128, FBL-1, and the third delta of 8abc30cf08, B1 (a browser adaptation, OT.R27: the room's
 * correction of the page's prediction, the port's own netcode with no original; nothing here changes what the room
 * does). Through a REAL NetClient tapping a REAL WalkMode: room snapshots at 30 Hz go through `reconcileFeet`,
 * `correctionPending` and the `SMOOTH_TICKS` installments (FBL-1's whole lay is gone: the walk holds the rise, B1).
 * The room holds the body still on a 5 u top while the page has gone over the lip onto the floor under it. A smoothed
 * RISE is taken back between its installments by the walk's own floor pick when the body's probe cannot reach the top
 * from a frame's share of the lift (prone: about 2.17 + 1 over the feet), every later snapshot alike, so before the fix
 * a prone page never rose (the reviewer's runs: 240 ticks, 119 corrections). Synthetic geometry, no game data.
 */

const quad = (pts: number[], path: string, ditype = 3): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from(pts),
});
/** A floor at 0 everywhere and a top `H` over it for z >= 0, its face on z = 0: a floor over a floor. */
const polysOf = (H: number): WorldPoly[] => [
  quad([-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200], 'worldmodel/floor'),
  quad([-100, H, 0, 100, H, 0, 100, H, 100, -100, H, 100], 'worldmodel/top'),
  quad([-100, 0, 0, -100, H, 0, 100, H, 0, 100, 0, 0], 'worldmodel/face', 2),
];
const ownersOf = (polys: WorldPoly[]): CollisionOwner[] => polys.map((p, first) => ({ modelName: p.modelName, path: `${p.path}${first}`, first, count: 1 }));
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
const STILL: WalkInput = { forward: 0, right: 0, boost: false };
const SLOW: WalkInput = { forward: 0.4, right: 0, boost: false };
const canvas = (): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined; c.releasePointerCapture = () => undefined; c.hasPointerCapture = () => false;
  return c;
};
function fakeSocket(): WebSocketLike & { server(ev: ServerEvent): void } {
  const s = {
    binaryType: 'blob', readyState: 1,
    send() { /* the room hears nothing here */ },
    close() { s.readyState = 3; s.onclose?.({ code: 1000, reason: '' }); },
    onopen: null as WebSocketLike['onopen'], onclose: null as WebSocketLike['onclose'],
    onmessage: null as WebSocketLike['onmessage'], onerror: null as WebSocketLike['onerror'],
    server(ev: ServerEvent) { s.onmessage?.({ data: JSON.stringify(ev) }); },
  };
  return s;
}
const open: { walk: WalkMode; client: NetClient }[] = [];
afterEach(() => { for (const o of open.splice(0)) { o.client.close(); o.walk.unbindKey(); } });

/** A networked page spawned on the top `H` high, 3 u short of the face, facing it, in `stance`. */
function netPage(stance: 'prone' | 'crouch' | 'stand', H: number) {
  const fly = new FlyCamera(canvas());
  fly.setScale(0.1);
  fly.setPose({ x: 0, y: 40, z: 3, yaw: 0, pitch: 0 });
  let wish: WalkInput = STILL;
  fly.groundWish = () => wish;
  const walk = new WalkMode(fly, () => undefined);
  const polys = polysOf(H);
  walk.setGround(packGround(PARAMS, polys, ownersOf(polys)), null);
  const socket = fakeSocket();
  const client = new NetClient({ url: 'mem', map: 'SYN', name: 'A', socket: () => socket }, walk);
  open.push({ walk, client });
  socket.server({ type: 'welcome', id: 3, version: PROTOCOL_VERSION, map: 'SYN', tick: 0, role: 'player', team: 'seal', queue: 0, epoch: 0, env: { revision: 0, epoch: 0, states: [] } } as unknown as ServerEvent);
  socket.server({ type: 'spawn', id: 3, at: [0, H, 3], yaw: 0, after: 0 } as unknown as ServerEvent);
  const w = (): Walker => (walk as unknown as { walker: Walker }).walker;
  if (stance !== 'stand') w().stance = stance;
  let tick = 10;
  const snap = (ack: number, at: readonly [number, number, number]): void => {
    socket.onmessage?.({ data: encodeSnapshot({ tick: tick++, own: { ack, x: at[0], y: at[1], z: at[2], vx: 0, vy: 0, vz: 0, facing: { yaw: 0, pitch: 0 } }, bodies: [], env: { revision: 0, epoch: 0, states: [] } } as never) });
  };
  return { walk, client, w, setWish: (v: WalkInput) => { wish = v; }, snap, sent: () => walk.nextCommand() - 1 };
}

/**
 * N = 24 ticks (0.4 s, twelve snapshots): a correction laid whole reaches the room's height at the first snapshot; a
 * spread one the walk's floor lets rise reaches it within a few installment windows (before the fix: a standing body
 * under a 12 u top at tick 18, under a 5 u top at tick 6-10; prone and, under 12 u, crouched never).
 */
const N = 24;

describe('the room holding the body on the top while the page went under it: the page rises to the room (FBL-1)', () => {
  for (const H of [5, 12]) {
    for (const stance of ['prone', 'crouch', 'stand'] as const) {
      for (const lag of [0, 6]) {
        it(`a ${H} u top, ${stance}, the room's acks ${lag} commands behind: at y ${H} within ${N} ticks, and kept there`, () => {
          const p = netPage(stance, H);
          for (let i = 0; i < 12; i++) p.walk.frame(1 / 60);
          p.setWish(SLOW);
          let n = 0;
          while (p.w().state.y > 0.01 && n++ < 3000) p.walk.frame(1 / 60);
          for (let i = 0; i < 6; i++) p.walk.frame(1 / 60);
          p.setWish(STILL);
          for (let i = 0; i < 60 && p.w().airborne; i++) p.walk.frame(1 / 60);
          for (let i = 0; i < 12; i++) p.walk.frame(1 / 60);
          expect(p.w().state.y, 'set-up: the page went under the top').toBeLessThan(0.5);
          let reached = -1;
          const ys: number[] = [];
          for (let i = 0; i < 120; i++) {
            if (i % 2 === 0) p.snap(Math.max(0, p.sent() - lag), [0, H, 2]);   // the room: still on the top, 2 short of the face
            p.walk.frame(1 / 60);
            ys.push(p.w().state.y);
            if (reached < 0 && Math.abs(p.w().state.y - H) < 0.05) reached = i;
          }
          expect(reached, `first at the room height: tick ${reached}`).toBeGreaterThanOrEqual(0);
          expect(reached).toBeLessThanOrEqual(N);
          expect(Math.min(...ys.slice(-60)), 'kept at the room height').toBeGreaterThan(H - 0.05);
          expect(Math.abs(p.w().state.z - 2), 'at the room z').toBeLessThan(0.05);
        });
      }
    }
  }
});
