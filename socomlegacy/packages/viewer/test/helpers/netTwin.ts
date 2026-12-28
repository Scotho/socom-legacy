// The page's prediction against the room, for R0004-MOVER row 2 (e)'s correction tests (a browser adaptation, OT.R27:
// the port's own netcode, no original). A REAL WalkMode tapped by a REAL NetClient; a twin room mover (a plain Walker
// on the same grid, ticked with the same inputs, never told of any correction -- as the room's) whose positions the
// snapshots carry, acked `lag` commands behind. Synthetic geometry, no game data. After the third delta of 8abc30cf08's
// reviewer harness (`zzRevNetHarness.ts`, scratch).
// WHAT WAS WRONG (found by the hub run at fc7629e346): the twin ticked its walker with no command number, so its game
// frames ended on its own tick count, a tick out of phase with the page's (whose frames end on the command's seq, as the
// room's mover's do: `MoverSim.apply` sets `commandSeq`, net/moverSim.ts:185). The twin's body crossed a lip or stored a
// floor contact one tick apart from the page's -- the reviewer's L2-B room stored its contact a tick after the page
// (2.47 u apart at once) and L2-A's ack found the room already on the floor (a 6.2 u error). `Twin.follow` now numbers
// each tick as the room does.
import type { CollisionOwner, GridParams, WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../../src/camera';
import { type GroundData, groundGrid, packGround, type Stance, Walker, type WalkInput } from '../../src/mover';
import { NetClient, type WebSocketLike } from '../../src/net/client';
import { encodeSnapshot } from '../../src/net/codec';
import { PROTOCOL_VERSION, type ServerEvent } from '../../src/net/protocol';
import { WalkMode } from '../../src/walk';

export const quad = (pts: number[], path: string, ditype = 3): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, points: Float32Array.from(pts),
});
export const ownersOf = (polys: WorldPoly[]): CollisionOwner[] => polys.map((p, first) => ({ modelName: p.modelName, path: `${p.path}${first}`, first, count: 1 }));
export const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
export const STILL: WalkInput = { forward: 0, right: 0, boost: false };
export const SLOW: WalkInput = { forward: 0.4, right: 0, boost: false };
/** A floor at 0 everywhere and a top `H` over it for -100 <= x <= 100, 0 <= z <= `depth`, its face on z = 0. */
export const ledgePolys = (H: number, depth = 100): WorldPoly[] => [
  quad([-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200], 'worldmodel/floor'),
  quad([-100, H, 0, 100, H, 0, 100, H, depth, -100, H, depth], 'worldmodel/top'),
  quad([-100, 0, 0, -100, H, 0, 100, H, 0, 100, 0, 0], 'worldmodel/face', 2),
];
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
const opened: { walk: WalkMode; client: NetClient }[] = [];
/** Closes every page this module opened (an `afterEach`). */
export function closeAll(): void { for (const o of opened.splice(0)) { o.client.close(); o.walk.unbindKey(); } }

/** A networked page spawned at `spawn`, facing -z, in `stance`. */
export function netPage(polys: WorldPoly[] | GroundData, spawn: readonly [number, number, number], stance: Stance) {
  const fly = new FlyCamera(canvas());
  fly.setScale(0.1);
  fly.setPose({ x: spawn[0], y: 40, z: spawn[2], yaw: 0, pitch: 0 });
  let wish: WalkInput = STILL;
  fly.groundWish = () => wish;
  const walk = new WalkMode(fly, () => undefined);
  const ground = Array.isArray(polys) ? packGround(PARAMS, polys, ownersOf(polys)) : polys;   // a synthetic world, or a map's ground
  walk.setGround(ground, null);
  const socket = fakeSocket();
  const client = new NetClient({ url: 'mem', map: 'SYN', name: 'A', socket: () => socket }, walk);
  opened.push({ walk, client });
  socket.server({ type: 'welcome', id: 3, version: PROTOCOL_VERSION, map: 'SYN', tick: 0, role: 'player', team: 'seal', queue: 0, epoch: 0, env: { revision: 0, epoch: 0, states: [] } } as unknown as ServerEvent);
  socket.server({ type: 'spawn', id: 3, at: [...spawn], yaw: 0, after: 0 } as unknown as ServerEvent);
  const w = (): Walker => (walk as unknown as { walker: Walker }).walker;
  if (stance !== 'stand') w().stance = stance;
  let tick = 10;
  // The room's own state at `ack`: its feet and (the review of e036f3b903, L2) its body's velocity as `room.ts` sends it
  // (the walker's own `vx`/`vy`/`vz`, `Twin.vel`), zero when the caller names none.
  const snap = (ack: number, at: readonly [number, number, number], v: readonly [number, number, number] = [0, 0, 0]): void => {
    socket.onmessage?.({ data: encodeSnapshot({ tick: tick++, own: { ack, x: at[0], y: at[1], z: at[2], vx: v[0], vy: v[1], vz: v[2], facing: { yaw: 0, pitch: 0 } }, bodies: [], env: { revision: 0, epoch: 0, states: [] } } as never) });
  };
  /** The client's correction not yet laid (its private record) and the installments left. */
  const pending = (): { c: [number, number, number]; ticks: number } => {
    const k = client as unknown as { correction: [number, number, number]; correctionTicks: number };
    return { c: [k.correction[0], k.correction[1], k.correction[2]], ticks: k.correctionTicks };
  };
  return { walk, client, socket, w, grid: groundGrid(ground), setWish: (v: WalkInput) => { wish = v; }, snap, sent: () => walk.nextCommand() - 1, pending };
}
export type NetPage = ReturnType<typeof netPage>;

/** The twin room's mover: a plain Walker on the same grid, its position recorded per page command. */
export class Twin {
  readonly r: Walker;
  readonly at = new Map<number, [number, number, number]>();
  /** The room's body's velocity after each command (`room.ts`'s snapshot sends the walker's own `vx`, `vy`, `vz`). */
  readonly v = new Map<number, [number, number, number]>();
  constructor(page: NetPage, start: readonly [number, number, number], stance: Stance) {
    this.r = new Walker(page.grid);
    if (!this.r.place(start[0], start[1] + 2, start[2])) throw new Error('twin: no floor');
    this.r.state.yaw = 0;
    if (stance !== 'stand') this.r.stance = stance;
    for (let i = 0; i < 60; i++) this.r.tick(STILL);              // the stance's transition played out before the run
  }
  /**
   * Ticks the room's mover once per page command sent after `fromSent` up to `toSent`, with `input`, numbered as the room
   * numbers it (`commandSeq` = the command's seq, `../../src/net/moverSim` `MoverSim.apply`), so its game frames end on
   * the same commands as the page's; records each.
   */
  follow(fromSent: number, toSent: number, input: WalkInput): void {
    for (let s = fromSent + 1; s <= toSent; s++) {
      this.r.commandSeq = s;
      this.r.tick(input);
      this.at.set(s, [this.r.state.x, this.r.state.y, this.r.state.z]);
      this.v.set(s, [this.r.state.vx, this.r.state.vy, this.r.state.vz]);
    }
  }
  pos(seq: number): [number, number, number] {
    return this.at.get(seq) ?? [this.r.state.x, this.r.state.y, this.r.state.z];
  }
  vel(seq: number): [number, number, number] {
    return this.v.get(seq) ?? [this.r.state.vx, this.r.state.vy, this.r.state.vz];
  }
}

/** The page put under a top `H` (crawled or walked off its lip, settled on the floor beneath), facing -z. */
export function underTheTop(H: number, stance: Stance, depth = 100): NetPage {
  const p = netPage(ledgePolys(H, depth), [0, H, 3], stance);
  for (let i = 0; i < 12; i++) p.walk.frame(1 / 60);
  p.setWish(SLOW);
  let n = 0;
  while (p.w().state.y > 0.01 && n++ < 3000) p.walk.frame(1 / 60);
  for (let i = 0; i < 6; i++) p.walk.frame(1 / 60);
  p.setWish(STILL);
  for (let i = 0; i < 90 && p.w().airborne; i++) p.walk.frame(1 / 60);
  for (let i = 0; i < 90; i++) p.walk.frame(1 / 60);            // the landing's own clip and lock played out
  return p;
}

/**
 * The room holding its body still on the top at (0, H, 6) -- far enough from the lip that its own stance transition keeps
 * it there -- while the page is under it: `ticks` page frames, a snapshot
 * every 2 (30 Hz), acked `lag` commands behind. The first tick the page stands at the room's height (or -1), its
 * height at the end, the longest run of ticks the walk held its feet for a pending rise, the largest rise in one tick.
 */
export function riseRun(p: NetPage, H: number, stance: Stance, lag: number, ticks: number) {
  const twin = new Twin(p, [0, H, 6], stance);
  let last = p.sent(), reached = -1, run = 0, longest = 0, biggestRise = 0;
  const ys: number[] = [];
  for (let i = 0; i < ticks; i++) {
    if (i % 2 === 0) { const a = Math.max(0, p.sent() - lag); p.snap(a, twin.pos(a)); }
    const y0 = p.w().state.y;
    p.walk.frame(1 / 60);
    twin.follow(last, p.sent(), STILL); last = p.sent();
    const held = (p.w() as unknown as { heldForCorrection?: boolean }).heldForCorrection === true;
    run = held ? run + 1 : 0;
    longest = Math.max(longest, run);
    biggestRise = Math.max(biggestRise, p.w().state.y - y0);
    ys.push(p.w().state.y);
    if (reached < 0 && Math.abs(p.w().state.y - twin.r.state.y) < 0.05) reached = i;
  }
  return { reached, endY: p.w().state.y, ys, longestHold: longest, biggestRise, twin };
}
