// @vitest-environment jsdom
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { probeGround, surfaceMaterial } from '@s2u/scene';
import { ActionPage } from '../../viewer/src/actionPage';
import { FlyCamera } from '../../viewer/src/camera';
import { actionRayDetail } from '../../viewer/src/equipment';
import { loadSimMap } from '../../viewer/src/simMap';
import { encodeCommands, headPoint, PROTOCOL_VERSION, TICK_HZ, type ClientEvent, type Command, type ServerEvent } from '../../viewer/src/sim';
import { Traversal } from '../../viewer/src/traversal';
import { groundPolygons, WalkMode } from '../../viewer/src/walk';
import { WorldState } from '../../viewer/src/worldState';
import { Room, type Conn } from '../src/room';

/**
 * RADIO_ROW_NO_REACH_READING at MP73's radio, from the ORIGINAL's own stands (r0004, one console, 2026-12-23, research 174
 * section 12.2: the feet, the body's yaw and look pitch and the hit point at the pick's own frame; the camera's own matrix
 * was not recorded). There the command menu, opened by its own button, called the strike from 52, 90 and 140 units with no
 * prompt on; with the room's wall between no row was offered. The PORT's page stands there with the same look, its own
 * reticle names the plate (0.06 to 0.27 u from the original's hit point, 2026-12-23), its menu offers the rows and the port's ROOM takes the press. Past 140 units: not measured.
 */
const disc = process.env.SOCOM_DISC;
const have = !!disc && existsSync(resolve(disc, 'RUN', 'MP73.ZDB'));
type V3 = [number, number, number];
/** The event as a page sends it that carries no eye. */
const bare = (ev: ClientEvent): ClientEvent => JSON.parse(JSON.stringify(ev, (key, value: unknown) => (key === 'eye' ? undefined : value))) as ClientEvent;
interface Stand { name: string; feet: V3; yaw: number; pitch: number; hit: V3 }
const TAKEN: Stand[] = [
  { name: '52 u', feet: [902.465, 105, 1142.745], yaw: -131.84, pitch: -6.85, hit: [940.006, 120.5, 1176.406] },
  { name: '53 u', feet: [901.024, 105, 1143.088], yaw: -130.3, pitch: -6.9, hit: [939.956, 120.401, 1176.055] },
  { name: '90 u', feet: [875.56, 105.004, 1115.516], yaw: -133.07, pitch: -3.91, hit: [939.891, 120.499, 1175.6] },
  { name: '90 u, again', feet: [875.653, 105.004, 1115.138], yaw: -132.35, pitch: -3.91, hit: [939.541, 120.527, 1173.145] },
  { name: '140 u', feet: [802.984, 105, 1173.686], yaw: -90.83, pitch: -2.5, hit: [939.9, 120.397, 1175.667] },
  { name: '140 u, again', feet: [802.668, 105, 1173.007], yaw: -91.17, pitch: -2.45, hit: [939.931, 120.571, 1175.882] },
];
const WALL: Stand = { name: 'the wall between', feet: [915.13, 105.004, 1200.18], yaw: -44.01, pitch: -8.62, hit: [921.116, 125.34, 1194] };
const EAST: Stand = { name: 'from the east', feet: [1062.273, 61.773, 849.722], yaw: 159.25, pitch: 6.5, hit: [932.521, 125.06, 1192.5] };
/** The plate's middle and its front (toward -x), off the disc's four corners. */
const PLATE = 'worldmodel/radio_control=radio_control/radio_call/radio_call_1';
const MIDDLE: V3 = [939.779, 120.498, 1174.814], FRONT: V3 = [-0.99, 0, 0.141];

class Client implements Conn {
  events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* nothing */ }
}

/**
 * The room and the real page -- `WalkMode`'s own camera, `ActionPage`'s own menu -- standing where `at` says, the look
 * settled. `late`: how long, in ms, all the page sends is on its way, in the order sent (0: there at once). `older`: a
 * page whose press carries no eye.
 */
async function standing(at: Stand, late = 0, older = false) {
  const map = await loadSimMap(new FsAssetSource(disc!), 'RUN/MP73.ZDB');
  let now = 0, seq = 0;
  const room = new Room(map, null, { now: () => now, random: () => 0.5, launchCountdownS: 0, roundSeconds: 900 });
  const clients = [new Client(), new Client()];
  clients.forEach((c, i) => room.hello(i + 1, c, { type: 'hello', version: PROTOCOL_VERSION, name: `p${i + 1}`, map: 'MP73' }, `192.0.2.${i + 1}`));
  room.step();
  const actor = [1, 2].find((id) => room.player(id)!.team === 'terrorist')!, p = room.player(actor)!;
  const onItsWay: { due: number; land: () => void }[] = [];
  const send = (land: () => void): void => { if (late === 0) land(); else onItsWay.push({ due: now + late, land }); };
  const canvas = document.createElement('canvas');
  canvas.setPointerCapture = () => undefined; canvas.releasePointerCapture = () => undefined; canvas.hasPointerCapture = () => false;
  const fly = new FlyCamera(canvas), walk = new WalkMode(fly);
  fly.groundWish = () => ({ forward: 0, right: 0, boost: false });
  walk.useTraversal((w, ground) => new Traversal(w.grid, groundPolygons(ground)));
  walk.setGround(map.ground, [...at.feet], map.grid);
  walk.setNetTap((cmd: Omit<Command, 'seq'>) => {
    const frame = encodeCommands({ viewTick: room.tick, commands: [{ ...cmd, seq: ++seq }] });
    send(() => room.binary(actor, frame));
    now += 1000 / TICK_HZ;
    while (onItsWay.length > 0 && onItsWay[0]!.due <= now) onItsWay.shift()!.land();
    room.step();
  });
  fly.setPose({ x: at.feet[0], y: at.feet[1] + 15, z: at.feet[2], yaw: at.yaw, pitch: at.pitch });
  walk.setMode('fly'); walk.setMode('walk');
  const lift = 0.5;
  (walk as unknown as { walker: { place(x: number, y: number, z: number): void } }).walker.place(at.feet[0], at.feet[1] + lift, at.feet[2]);
  p.sim.walker.place(at.feet[0], at.feet[1] + lift, at.feet[2]);
  const frames = (n: number, yaw = at.yaw, pitch = at.pitch): void => { for (let i = 0; i < n; i++) { fly.setPose({ yaw, pitch }); walk.frame(1 / 60); } };
  frames(240);                                                             // the opening hold over and both movers settled
  const feet = walk.feet()!, rs = p.sim.walker.state;
  expect(Math.hypot(feet[0] - at.feet[0], feet[1] - at.feet[1], feet[2] - at.feet[2]), 'the original\'s stand').toBeLessThan(1);
  expect(Math.hypot(feet[0] - rs.x, feet[1] - rs.y, feet[2] - rs.z), 'the page and the room stand together').toBeLessThan(0.5);
  const world = new WorldState(map.meta!, map.ground, map.grid, {});
  const page = new ActionPage({
    world: () => world, feet: () => walk.feet(), aim: () => walk.lookAim(), team: () => 'terrorist',
    net: () => ({ role: 'player', id: actor, lastSeq: () => seq, send: (ev: ClientEvent) => send(() => room.text(actor, older ? bare(ev) : ev)) }),
  });
  const actions = room.world.meta.actions;
  const pick = () => { const aim = walk.lookAim()!; return actionRayDetail(map.grid, aim.eye, aim.far, actions, (n) => surfaceMaterial(n, '')).pick; };
  const told = () => clients[0]!.events.filter((e): e is Extract<ServerEvent, { type: 'action' }> => e.type === 'action');
  const drops = () => Object.fromEntries(Object.entries(room.takeDrops() ?? {}).filter(([k]) => k.startsWith('action')));
  /** A page that lies: row `row` asked with the plate named at `point`, whatever its reticle is on. */
  const forge = (row: string, point: readonly number[], withEye = true, yaw = at.yaw): Record<string, number> => {
    drops();
    const eye = withEye ? { eye: [...walk.lookAim()!.eye] as V3 } : {};
    room.text(actor, { type: 'action', seq, action: actions.findIndex((a) => a.node === row), surface: { path: PLATE, point: [...point] as V3 }, ...eye });
    frames(2, yaw);
    return drops();
  };
  /** One drawn frame of `dt` seconds with the look at `yaw`: at 144 a second, not every one runs a command. */
  const drawn = (dt: number, yaw: number): void => { fly.setPose({ yaw, pitch: at.pitch }); walk.frame(dt); };
  const eye = (): V3 => [...walk.lookAim()!.eye] as V3;
  return { map, room, page, walk, actions, actor, p, eye, frames, drawn, pick, told, drops, forge };
}
const enabled = (page: ActionPage): boolean[] => page.nodeAction()!.rows.map((r) => r.enabled);

describe.skipIf(!have)(`MP73's radio from afar, at the original's own stands${have ? '' : ' (SKIPPED: SOCOM_DISC with RUN/MP73.ZDB)'}`, () => {
  it.each(TAKEN)('$name: no prompt, the menu offers both rows and the room takes the one picked', async (at) => {
    const s = await standing(at), got = s.pick()!;
    expect(got.path, 'the reticle on the plate, as the original\'s').toBe(PLATE);
    const apart = Math.hypot(got.point[0] - at.hit[0], got.point[1] - at.hit[1], got.point[2] - at.hit[2]);
    expect(apart, 'the hit point against the original\'s').toBeLessThan(0.5);
    expect([s.page.prompt(), s.page.action(), s.page.takeNodeActionAsk()], 'the prompt and the action button keep the reach').toEqual([null, false, false]);
    expect(enabled(s.page)).toEqual([true, true]);
    s.drops();
    s.page.nodeAction()!.rows[0]!.pick();
    s.frames(2);
    expect(s.drops()).toEqual({});
    expect(s.told()).toMatchObject([{ action: s.actions.findIndex((a) => a.tcm), by: s.actor }]);
  }, 120_000);

  // RADIO_ROW_LOOK_ADAPTATION: past the reach the row asks that the player looks at the plate; every honest press does.
  const TRAVEL = [0, 100, 200].flatMap((late) => [0, 0.5, 3].flatMap((turn) => [60, 144].map((hz) => ({ late, turn, hz }))));
  it.each(TRAVEL)('a press $late ms on its way, the view turning $turn degrees a tick at $hz frames a second: taken from every far stand', async ({ late, turn, hz }) => {
    for (const at of TAKEN) for (const way of turn === 0 ? [1] : [1, -1]) {
      const s = await standing(at, late), step = way * turn * TICK_HZ / hz, before = Math.round(hz / 4);
      // The view goes across the plate; the row is picked at the first frame that offers it, and the view goes on turning.
      let i = -before;
      do s.drawn(1 / hz, at.yaw + i++ * step); while (!enabled(s.page)[0] && i <= before);
      expect(enabled(s.page), `${at.name}, turning ${way * turn}: the reticle on a plate as the view goes over it`).toEqual([true, true]);
      s.drops();
      s.page.nodeAction()!.rows[0]!.pick();
      for (const end = i + hz / 2; i < end; i++) s.drawn(1 / hz, at.yaw + i * step);
      expect(s.drops(), `${at.name}, turning ${way * turn}`).toEqual({});
      expect(s.told(), `${at.name}, turning ${way * turn}`).toHaveLength(1);
    }
  }, 240_000);

  it.each([-1, 1].flatMap((side) => [false, true].map((older) => ({ side, older }))))('peeking to $side (a press without its eye: $older): taken from every far stand', async ({ side, older }) => {
    for (const at of TAKEN) for (const turn of [0, 1]) {
      const s = await standing(at, 100, older);
      s.walk.lean(side as -1 | 1);
      s.frames(60, at.yaw - 12);
      expect(Math.sign(s.p.sim.moves!.peek()), 'the room\'s body peeks').toBe(side);
      let yaw = at.yaw - 12;
      while (!enabled(s.page)[0] && yaw < at.yaw + 12) s.frames(1, yaw += 0.2);
      expect(enabled(s.page), `${at.name}: the reticle on a plate`).toEqual([true, true]);
      s.drops();
      s.page.nodeAction()!.rows[0]!.pick();
      for (let i = 0; i < 30; i++) s.frames(1, yaw += turn);
      expect(s.drops(), at.name).toEqual({});
      expect(s.told(), at.name).toHaveLength(1);
    }
  }, 240_000);

  it.each([0, 200])('a press without its eye, $0 ms on its way: taken from every far stand', async (late) => {
    for (const at of TAKEN) {
      const s = await standing(at, late, true);
      s.page.nodeAction()!.rows[0]!.pick();
      s.frames(30);
      expect(s.drops(), at.name).toEqual({});
      expect(s.told(), at.name).toHaveLength(1);
    }
  }, 240_000);

  it.each(TAKEN)('$name: a row past the radio\'s reach asks that the player looks at the plate', async (at) => {
    for (const away of [90, -90, 180, 60, -60, 20]) {
      const s = await standing(at);
      s.frames(30, at.yaw + away);
      expect(enabled(s.page), `turned ${away}`).toEqual([false, false]);
      expect(s.forge('radio_call_1', MIDDLE, true, at.yaw + away), `turned ${away}`).toEqual({ 'action: walled': 1 });
      expect(s.forge('radio_call_1', MIDDLE, false, at.yaw + away), `turned ${away}, again`).toEqual({ 'action: walled': 1 });
      // The look is asked whatever the page sends.
      const toward = (from: readonly number[], k: number): number[] => { const d = MIDDLE.map((v, i) => v - from[i]!), l = Math.hypot(...d); return from.map((v, i) => v + d[i]! / l * k); };
      const from = { head: () => headPoint(s.p.cone.latest()!), camera: () => (s.room as unknown as { orderOrigin(p: unknown, seq?: number): V3 }).orderOrigin(s.p, s.p.sim.seq), page: () => s.eye() };
      for (const [name, at0, k, eye] of [['head', from.head, 1, false], ['camera', from.camera, 0.7, false], ['page', from.page, 0.01, true]] as const) {
        s.frames(10, at.yaw + away);
        expect(s.forge('radio_call_1', toward(at0(), k), eye, at.yaw + away), `turned ${away}, ${name}`).toEqual({ 'action: walled': 1 });
      }
      expect(s.told()).toEqual([]);
    }
  }, 240_000);

  it('the room\'s wall between, as the original: no row offered, and a page that lies is refused', async () => {
    const s = await standing(WALL);
    expect(s.pick()!.path).not.toContain('radio_call');
    expect(enabled(s.page)).toEqual([false, false]);
    s.page.nodeAction()!.rows[0]!.pick();
    expect(s.forge('radio_call_1', MIDDLE)).toEqual({ 'action: walled': 1 });
    expect(s.told()).toEqual([]);
  }, 120_000);

  it('from behind: the plate answers from its front alone, and a page that lies there is refused', async () => {
    const s = await standing(EAST);
    expect(s.pick()?.path ?? '').not.toContain('radio_call');
    expect(enabled(s.page)).toEqual([false, false]);
    expect(s.forge('radio_call_1', MIDDLE)).toEqual({ 'action: walled': 1 });
    expect(s.told()).toEqual([]);
    // The face itself, nothing else near: named from 3 u before it, not from 3 u behind it.
    const from = (k: number): string => {
      const eye = MIDDLE.map((v, i) => v + FRONT[i]! * 3 * k), far = MIDDLE.map((v, i) => v - FRONT[i]! * 3 * k);
      return actionRayDetail(s.map.grid, eye, far, s.actions, (n) => surfaceMaterial(n, '')).pick?.path ?? '';
    };
    expect(from(1)).toBe(PLATE);
    expect(from(-1)).not.toBe(PLATE);
  }, 120_000);

  it('from close behind the plate, looking at it: the room refuses', async () => {
    const s = await standing(TAKEN[0]!);
    let stands = 0;
    for (const back of [4, 6, 8, 12, 16, 20, 24]) {
      const x = MIDDLE[0] - FRONT[0] * back, z = MIDDLE[2] - FRONT[2] * back;
      for (const floor of probeGround(s.map.grid, x, z)) {
        if (floor.normal[1] < 0.8 || Math.abs(floor.y - 105) > 12) continue;
        s.p.sim.walker.place(x, floor.y + 0.5, z);
        const toPlate = Math.atan2(-FRONT[0], -FRONT[2]) * 180 / Math.PI;
        s.frames(30, toPlate, 0);
        const at = s.p.sim.walker.state;
        if (Math.hypot(at.x - x, at.y - floor.y, at.z - z) > 2) continue;     // pushed off by what stands there
        stands++;
        expect(s.forge('radio_call_1', MIDDLE, true, toPlate), `${back} u behind`).toEqual({ 'action: walled': 1 });
      }
    }
    expect(stands, 'stands close behind the plate').toBeGreaterThan(0);
    expect(s.told()).toEqual([]);
  }, 120_000);

  it('the reticle beside the plate at 140 u: no row offered, and the plate\'s name with the point beside it is refused', async () => {
    const at = TAKEN[4]!, s = await standing(at);
    s.frames(30, at.yaw + 6);
    const off = s.pick()!;
    expect(off.path).not.toContain('radio_call');
    expect(enabled(s.page)).toEqual([false, false]);
    s.page.nodeAction()!.rows[0]!.pick();
    expect(s.forge('radio_call_1', off.point)).toEqual({ 'action: walled': 1 });
    expect(s.told()).toEqual([]);
  }, 120_000);
});
