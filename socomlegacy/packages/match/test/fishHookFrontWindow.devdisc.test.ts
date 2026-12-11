import { describe, expect, it } from 'vitest';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { encodeCommands, PROTOCOL_VERSION, simMapFromBytes, TICK_HZ, type ClientEvent, type Command, type SimMap } from '../../viewer/src/sim';
import { cameraLook } from '../../viewer/src/net/shotCone';
import { HOSTAGE_ID_BASE } from '../src/extraction';
import { HostageObstacles } from '../src/hostageObstacles';
import { HostagePathPlanner } from '../src/hostagePath';
import { Room, type Conn } from '../src/room';

/**
 * FISHHOOK-FRONT-WINDOW (LATER 1618; v0.4.33 row 3; simulation track; READING, PENDING CAPTURE, low confidence -- the main
 * controller's ruling, seat-controller-q 2026-11-27): a hostage left behind when its leader goes out h7wc3's front window
 * to the beach walks to access3's front gate (`access_frontgate`, not blown) and stays pressed there. By the original's
 * planner as read, that is the original's behaviour too, so this file PINS it; it is not a red.
 *
 * The reads (r0001 paper reads, the hub's pilot/shots/fishhook-barrier-climb-read.md and fishhook-hostage-drop-read.md;
 * every function's r0004 twin unchanged in the atlas: FUN_00556ee0 -> 0x0055c200, FUN_00512930 -> 0x00512930,
 * FUN_00556370 -> 0x0055b690):
 * - the nav grid never changes for a barrier: access3 stands on a two-cell gap of soil 1 (cells 231-232, rows 86-89), no
 *   marker, no link, no grid write on its death -- the planner routes through a SHUT barrier, only the wall's collision
 *   stops the body;
 * - a hull press matures a contact record and marks the contact cell and a command-direction neighbour soil 13
 *   (`FUN_00556ee0` D:L420925-421002, from the obstacle handler D:L420719-420720): base cost 25 against 1, NOT blocked
 *   (`FUN_00512930` D:L383317-383320), no expiry before the round's reset;
 * - the follower re-plans and walks whatever route the planner returns, never giving up (`FUN_005fb1c0`'s states 0, 2, 8).
 * On MP71 the gate route to the leader's beach cell (217,93), its two pressed cells at soil 13, costs 623 from the gate;
 * the long way round (east of h7wc4, by (250,76) and (251,89)) costs 1728. So the gate is re-chosen.
 *
 * OPEN (the capture owed: two consoles, a follower behind a shut access3): whether access_frontgate's collision stops the
 * hostage's body at all. (A footprint: none -- atlas-parity's r0004 read, 2026-11-27: the footprint list's one writer is
 * the vehicle init's, and no MP71 animation paints AI cells; LATER 1618.)
 *
 * TEST ADAPTATION (stated): the room cannot climb a window by command, so the leader is PLACED on the beach below
 * h7wc3's front window (cell (217,93)) after the order -- the follower plans to him as it would to a leader who climbed
 * out. The harness is `hostageShutDoor.devdisc.test.ts`'s (the room's own extraction, doors and follow). Run the same at
 * FISHHOOK-TRAIL's head (2ae5b2540e) and on agent/next with LEADER-CELL (472662760b): both pass.
 */
const MP71 = fixture('RUN/MP71.ZDB');
type V3 = [number, number, number];
const flat = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!);
const yawToward = (f: readonly number[], t: readonly number[]): number => (Math.atan2(-(t[0]! - f[0]!), -(t[2]! - f[2]!)) * 180) / Math.PI;
/** access3's gap on the AI map (sub-map 0): the two cells of each row the barrier stands on. */
const GAP = (c: { map: number; x: number; z: number }): boolean => c.map === 0 && (c.x === 231 || c.x === 232) && c.z >= 86 && c.z <= 89;
/** The beach cell below h7wc3's front window, where the leader stands. */
const BEACH = { map: 0, x: 217, z: 93 } as const;
class Quiet implements Conn { send(): void { /* nothing */ } close(): void { /* nothing */ } }
/** Every `doorUse` the room broadcasts, by the room's tick. */
class DoorUses implements Conn {
  readonly uses: { tick: number; door: number; pick: number }[] = [];
  constructor(private readonly tick: () => number) {}
  send(frame: Uint8Array | string): void {
    if (typeof frame !== 'string' || !frame.includes('"doorUse"')) return;
    const ev = JSON.parse(frame) as { type?: string; door?: number; pick?: number };
    if (ev.type === 'doorUse') this.uses.push({ tick: this.tick(), door: ev.door ?? -1, pick: ev.pick ?? -1 });
  }
  close(): void { /* nothing */ }
}

function fishHook() {
  const map: SimMap = { ...simMapFromBytes(MP71!, 'RUN/MP71.ZDB'), gameType: 4 };
  let now = 0;
  const room = new Room(map, null, { now: () => now, random: () => 0.01, launchCountdownS: 0, rules: 'classic', roundSeconds: 360 }, null);
  const input = new Map<number, { yaw: number; forward: number }>();
  const seqs = new Map<number, number>();
  const heard = new DoorUses(() => room.tick);
  for (const id of [1, 2]) room.hello(id, id === 1 ? heard : new Quiet(), { type: 'hello', version: PROTOCOL_VERSION, name: `P${id}`, map: 'MP71' } as Extract<ClientEvent, { type: 'hello' }>, `10.0.0.${id}`);
  const tick = (): void => {
    for (const id of [1, 2]) {
      const p = room.player(id)!, seq = Math.max(seqs.get(id) ?? 0, p.sim.seq) + 1, w = input.get(id);
      seqs.set(id, seq);
      const c: Command = { seq, forward: w?.forward ?? 0, right: 0, yaw: w?.yaw ?? p.sim.walker.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
      room.binary(id, encodeCommands({ viewTick: room.tick, commands: [c] }));
    }
    now += 1000 / TICK_HZ;
    room.step();
  };
  for (let i = 0; i < 8; i++) tick();
  const seal = [1, 2].find((id) => room.player(id)!.team === 'seal')!;
  const other = seal === 1 ? 2 : 1;
  const walkerOf = (id: number) => room.player(id)!.sim.walker;
  const walker = () => walkerOf(seal);
  const feet = (): V3 => { const s = walker().state; return [s.x, s.y, s.z]; };
  const stand = (): void => { input.set(seal, { yaw: walker().state.yaw, forward: 0 }); };
  const put = (at: readonly number[]): void => { walker().place(at[0]!, at[1]!, at[2]!); stand(); for (let k = 0; k < 40; k++) tick(); };
  const doors = room.doors as unknown as { specs: { node: string }[]; leaf(i: number): Float32Array[]; state(i: number): { open: boolean; busy: boolean; valve: number } };
  const doorIndex = (node: string): number => doors.specs.findIndex((d) => d.node === node);
  const useDoor = (id: number, i: number): void => (room as unknown as { useDoor(id: number, i: number, k: number): void }).useDoor(id, i, 0);
  /** The leader's own use of a door (the room's `useDoor`), from its leaf; the swing run out. */
  const open = (node: string): void => {
    const i = doorIndex(node), at = doors.leaf(i)[0]!;
    walker().place(at[0]!, at[1]!, at[2]!);
    useDoor(seal, i);
    for (let k = 0; k < 2 * TICK_HZ; k++) tick();
  };
  /** The other seat's use of a door (the rig's teammate): placed at the leaf, the use, put back where it stood; the swing run out. */
  const shutByTeammate = (node: string, each: () => void): void => {
    const i = doorIndex(node), at = doors.leaf(i)[0]!, w = walkerOf(other), back: V3 = [w.state.x, w.state.y, w.state.z];
    w.place(at[0]!, at[1]!, at[2]!);
    useDoor(other, i);
    w.place(back[0], back[1] + 1, back[2]);
    for (let k = 0; k < 2 * TICK_HZ; k++) { tick(); each(); }
  };
  const planner = new HostagePathPlanner(map.ai!);
  const point = (c: { map: number; x: number; z: number }): V3 => planner.point(c) as V3;
  const route = (a: readonly number[], b: readonly number[]): V3[] => {
    const la = planner.locate([a[0]!, a[1]!, a[2]!]), lb = planner.locate([b[0]!, b[1]!, b[2]!]);
    const path = la && lb ? planner.plan(la, lb) : null;
    if (!path) throw new Error('no route');
    return path.points.map((q) => planner.point(q) as V3);
  };
  const doorPoint = (node: string): V3 => {
    const a = (map.meta?.actions ?? []).find((x) => x.node.toLowerCase() === node.toLowerCase());
    if (!a) throw new Error(`no action ${node}`);
    return [a.at[0], a.at[1], a.at[2]];
  };
  type Hostage = { ai: { state?: number }; leader: number | null; at: V3; motion?: { sub: number; goal: V3 | null; doorAction?: unknown } };
  const hostage = (index: number): Hostage => (room as unknown as { extraction: { hostages: Hostage[] } }).extraction.hostages[index]!;
  /** FOLLOW! (4) on hostage `index`, aimed from the SEAL's camera eye at its body (+9.5), as `extractionWalkway`'s `order`. */
  const order = (index: number): void => {
    const p = room.player(seal)! as unknown as { cone: { frame(seq: number): Parameters<typeof cameraLook>[0] | undefined }; sim: { seq: number } };
    tick();
    const eye = cameraLook(p.cone.frame(p.sim.seq)!).eye, h = hostage(index).at;
    const to = [h[0], h[1] + 9.5, h[2]], d = [to[0]! - eye[0], to[1]! - eye[1], to[2]! - eye[2]], l = Math.hypot(d[0]!, d[1]!, d[2]!);
    room.text(seal, { type: 'hostageOrder', seq: p.sim.seq, hostage: HOSTAGE_ID_BASE + index, cmd: 4, eye: [eye[0], eye[1], eye[2]], dir: [d[0]! / l, d[1]! / l, d[2]! / l] });
    tick(); tick();
  };
  /** The SEAL walked straight at `to` (the look snapped toward it, W held) until within `within`; `each` runs every tick. */
  const walkTo = (to: readonly number[], within: number, each: () => void, maxS = 30): boolean => {
    for (let k = 0; k < maxS * TICK_HZ; k++) {
      const f = feet();
      if (flat(f, to) <= within) { stand(); return true; }
      input.set(seal, { yaw: (yawToward(f, to) + 360) % 360, forward: 1 });
      tick(); each();
    }
    stand();
    return false;
  };
  return { room, tick, feet, put, open, shutByTeammate, doors, doorIndex, doorPoint, planner, point, route, hostage, order, walkTo, stand, seal, heard };
}


describe.skipIf(!MP71)(`FISHHOOK-FRONT-WINDOW: a follower left behind h7wc3's front window stays at the shut front gate, as the original's planner does (reading, pending capture)${MP71 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it("the planner: the gate route with its pressed cells at soil 13 costs 623 from the gate to the beach cell, the long way round 1728 -- the gate is re-chosen", () => {
    const map: SimMap = { ...simMapFromBytes(MP71!, 'RUN/MP71.ZDB'), gameType: 4 };
    const from = { map: 0, x: 231, z: 88 };
    const runtime = new HostageObstacles(), planner = new HostagePathPlanner(map.ai!, runtime);
    for (const x of [231, 232]) runtime.markCollision({ map: 0, x, z: 89 }, planner.word({ map: 0, x, z: 89 })!);
    expect(planner.word({ map: 0, x: 231, z: 89 })! & 31, 'the authored gap: soil 1').toBe(1);
    const gate = planner.plan(from, BEACH)!;
    expect(gate.points.some(GAP), 'the re-plan keeps the gate').toBe(true);
    expect(gate.cost).toBe(623);
    class Closed extends HostagePathPlanner { override traversable(l: { map: number; x: number; z: number }): boolean { return !GAP(l) && super.traversable(l); } }
    const around = new Closed(map.ai!).plan({ map: 0, x: 230, z: 84 }, BEACH)!;
    expect(around.points.some(GAP)).toBe(false);
    expect(around.cost).toBe(1728);
    expect(gate.cost).toBeLessThan(around.cost);
  });

  it("the room: the follower walks to the gate and stays pressed in its cells, the two pressed cells at soil 13, its route still through the gate", () => {
    const s = fishHook();
    const H = 1, h = s.hostage(H);
    s.put([h.at[0] + 6, h.at[1] + 1, h.at[2]]);
    s.walkTo([h.at[0] + 6, h.at[1], h.at[2] - 30], 2, () => {});
    s.walkTo([h.at[0] + 6, h.at[1], h.at[2] + 10], 2, () => {});
    s.order(H);
    for (let k = 0; k < 3 * TICK_HZ; k++) s.tick();
    expect(h.leader, 'following').toBe(s.seal);
    const beach = s.point(BEACH);
    s.put([beach[0], beach[1] + 1, beach[2]]);
    let atGate = 0;
    const seconds = 60;
    for (let t = 0; t < seconds; t++) {
      for (let k = 0; k < TICK_HZ; k++) s.tick();
      const c = s.planner.locate(h.at);
      if (t >= 20 && c && GAP(c)) atGate++;
    }
    expect(atGate, 'from 20 s on, every sampled second in the gap').toBe(seconds - 20);
    const motion = (h as unknown as { motion: { planner: { runtime: { word(l: unknown, w: number): number } }; route: { map: number; x: number; z: number }[] } }).motion;
    for (const x of [231, 232]) expect(motion.planner.runtime.word({ map: 0, x, z: 89 }, 1) & 31, `(${x},89) marked`).toBe(13);
    expect(motion.route.some(GAP), 'the route still through the gate').toBe(true);
  }, 300000);
});
