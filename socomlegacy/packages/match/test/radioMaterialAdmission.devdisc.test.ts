// @vitest-environment node
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { probeGround, segmentHits, surfaceMaterial } from '@s2u/scene';
import { actionLine, actionRayDetail, plantPickFrom } from '../../viewer/src/equipment';
import { ACTION_TYPE_CODES, actionAtPick, actionForNode } from '../../viewer/src/mapActions';
import { loadSimMap } from '../../viewer/src/simMap';
import { Button, CAM_FAR, encodeCommands, headEye, headPoint, PROTOCOL_VERSION, TICK_HZ, type Command, type ServerEvent } from '../../viewer/src/sim';
import { Room, type Conn } from '../src/room';

const DISC = process.env.SOCOM_DISC;
const HAVE = !!DISC && existsSync(resolve(DISC, 'RUN/MP73.ZDB'));
type V3 = [number, number, number];
// MRP-12: a settled position from the two-page MP73 radio run, not an authored gameplay value.
// (Lane MAPS, 2026-12-19: that run was pull request #1082's own PORT in a browser. Nothing here says the original
// offers or takes the press from this stand: that needs a two-console capture of the original (the lane's C5), which a
// one-console rig cannot take. Every stand where the port's own page shows the prompt is radioStandSweep.devdisc's.)
const FEET: V3 = [936.283097230574, 105.30000305175781, 1171.7907300393153];
const YAW = 231.954345703125;
const EYE: V3 = [937.1185332536052, 121.18437805175782, 1172.4444235884132];
const SURFACE = { path: 'worldmodel/radio_control=radio_control/radio_call/radio_call_1',
  point: [939.7332127515434, 121.18261782448738, 1174.4922191850392] as V3 };
const farFrom = (eye: V3, point: V3): V3 => {
  const d = point.map((v, i) => v - eye[i]!), length = Math.hypot(...d);
  return eye.map((v, i) => v + d[i]! * CAM_FAR / length) as V3;
};
class Client implements Conn {
  events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void {}
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] {
    return this.events.filter(e => e.type === type) as Extract<ServerEvent, { type: T }>[];
  }
}

async function setup() {
  const map = await loadSimMap(new FsAssetSource(DISC!), 'RUN/MP73.ZDB');
  let now = 0;
  const room = new Room(map, null, { now: () => now, random: () => 0.5, launchCountdownS: 0, roundSeconds: 900 });
  const clients = [new Client(), new Client()];
  clients.forEach((client, i) => room.hello(i + 1, client,
    { type: 'hello', version: PROTOCOL_VERSION, name: `p${i + 1}`, map: 'MP73' }, `192.0.2.${i + 1}`));
  const seqs = new Map<number, number>();
  const look = { pitch: 0 };
  const step = (count = 1): void => {
    for (let k = 0; k < count; k++) {
      for (const id of [1, 2]) {
        const p = room.player(id)!;
        const seq = Math.max(seqs.get(id) ?? 0, p.sim.seq) + 1;
        seqs.set(id, seq);
        const command: Command = { seq, forward: 0, right: 0, yaw: p.sim.walker.state.yaw, pitch: id === actor ? look.pitch : 0,
          turn: 0, buttons: Button.Aim, stance: 0, weapon: 0 }; // the recorded first-person view
        room.binary(id, encodeCommands({ viewTick: room.tick, commands: [command] }));
      }
      now += 1000 / TICK_HZ; room.step();
    }
  };
  let actor = 0;
  step(10);
  const homes = [1, 2].map(id => { const s = room.player(id)!.sim.walker.state; return [s.x, s.y, s.z] as V3; });
  actor = [1, 2].find(id => room.player(id)!.team === 'terrorist')!;
  const p = room.player(actor)!;
  p.sim.walker.place(...FEET); p.sim.walker.state.yaw = YAW;
  step(TICK_HZ);
  const feet = (): V3 => { const s = p.sim.walker.state; return [s.x, s.y, s.z]; };
  feet().forEach((v, i) => expect(v).toBeCloseTo(FEET[i]!, 5));
  expect(p.sim.walker.airborne).toBe(false);
  expect(p.cone.frame(p.sim.seq)?.lens).toBe(true);
  const headAt = (at: V3): V3 => headEye(map.grid, at, headPoint({ feet: at, yaw: p.sim.walker.state.yaw,
    posture: 'stand', moveRoot: null, peek: 0, groundNormalY: p.sim.walker.floorNormal[1], aimProne: false, pitch: 0 }), () => true);
  const head = (): V3 => headAt(feet());
  /** The player's look turned onto `point`, as a press past the reach asks (RADIO_ROW_LOOK_ADAPTATION). */
  const lookAt = (point: V3): void => {
    const d = point.map((v, i) => v - head()[i]!);
    p.sim.walker.state.yaw = Math.atan2(-d[0]!, -d[2]!) * 180 / Math.PI;
    look.pitch = Math.asin(d[1]! / Math.hypot(...d)) * 180 / Math.PI;
    step(3);
  };
  const index = (node: string): number => room.world.meta.actions.findIndex(a => a.node === node);
  const ask = (node: string, eye: V3 | null = EYE, surface = SURFACE, id = actor): Record<string, number> => {
    clients.forEach(c => { c.events.length = 0; }); room.takeDrops();
    room.text(id, { type: 'action', seq: room.player(id)!.sim.seq, action: index(node), surface, ...(eye ? { eye } : {}) });
    step(2);
    return room.takeDrops() ?? {};
  };
  return { map, room, clients, actor, p, homes, feet, head, headAt, lookAt, index, step, ask };
}

describe.skipIf(!HAVE)('MP73 radio material admission (SOCOM_DISC required; research174 section12)', () => {
  it.each(['radio_call_1', 'radio_call_2'])('%s: accepts the real menu pick through INVISIBLE_DI', async node => {
    const s = await setup();
    const pick = actionRayDetail(s.map.grid, EYE, farFrom(EYE, SURFACE.point), s.room.world.meta.actions, byte => surfaceMaterial(byte, '')).pick;
    expect(pick?.path).toBe(SURFACE.path);
    const shell = segmentHits(s.map.grid, s.head(), SURFACE.point).find(h => h.owner.path === 'worldmodel/mywc31');
    expect(shell, 'the actual invisible collision shell before the radio').toBeDefined();
    expect(surfaceMaterial(shell!.poly.material, '')).toMatchObject({ name: 'INVISIBLE_DI', penetration: 1 });
    expect(actionLine(s.map.grid, s.head(), SURFACE, s.map.defaultMaterial ?? '')).toEqual({ clear: false, why: 'walled' });
    expect(s.ask(node)).toEqual({});
    expect(s.clients[0]!.of('action')).toMatchObject([{ action: s.index(node), by: s.actor }]);
    expect(s.clients[1]!.of('action')).toEqual(s.clients[0]!.of('action'));
  });

  it('accepts an older request without an eye through a trusted head re-pick', async () => {
    const s = await setup();
    expect(s.ask('radio_call_1', null)).toEqual({});
    expect(s.clients[0]!.of('action')).toHaveLength(1);
  });

  it('takes the row on the room\'s own intersection when the claim names a distant point on the same ray', async () => {
    const s = await setup(), head = s.head();
    const invented = { ...SURFACE, point: farFrom(head, SURFACE.point) };
    expect(actionAtPick(s.room.world.meta.actions, invented, s.feet())).toBeNull();
    expect(s.ask('radio_call_1', null, invented)).toEqual({});
    expect(s.clients[0]!.of('action')).toHaveLength(1);
  });

  it('takes a row past the record\'s authored reach: the room\'s own re-pick on the plate decides, no distance (RADIO_ROW_NO_REACH_READING)', async () => {
    const s = await setup();
    const actions = s.room.world.meta.actions, range = actions[s.index('radio_call_1')]!.range;
    let beyond: V3 | null = null;
    search: for (const scale of [1.2, 1.4, 1.6]) for (let deg = 0; deg < 360; deg += 15) {
      const x = SURFACE.point[0] + range * scale * Math.cos(deg * Math.PI / 180);
      const z = SURFACE.point[2] + range * scale * Math.sin(deg * Math.PI / 180);
      for (const floor of probeGround(s.map.grid, x, z)) {
        if (floor.normal[1] < 0.8 || Math.abs(floor.y - FEET[1]) > 20) continue;
        const at: V3 = [x, floor.y, z], eye = s.headAt(at);
        const pick = plantPickFrom(s.map.grid, eye, farFrom(eye, SURFACE.point), SURFACE, actions, byte => surfaceMaterial(byte, ''));
        if (!pick || actionAtPick(actions, pick, at) !== null) continue;
        // A ground ray can hit a ledge the full body cannot stand on. Require normal settling and
        // recheck the actual settled view before choosing the negative case's starting position.
        s.p.sim.walker.place(...at); s.step(TICK_HZ);
        if (s.p.sim.walker.airborne || Math.hypot(...s.feet().map((v, i) => v - at[i]!)) >= 1) continue;
        const settledHead = s.head();
        const settledPick = plantPickFrom(s.map.grid, settledHead, farFrom(settledHead, SURFACE.point),
          SURFACE, actions, byte => surfaceMaterial(byte, ''));
        if (settledPick && actionAtPick(actions, settledPick, s.feet()) === null) { beyond = at; break search; }
      }
    }
    expect(beyond, 'a genuine visible radio intersection beyond its authored reach').not.toBeNull();
    expect(Math.hypot(...s.feet().map((v, i) => v - beyond![i]!)), 'ordinary floor settling stays at the chosen site').toBeLessThan(1);
    expect(s.p.sim.walker.airborne).toBe(false);
    s.lookAt(SURFACE.point);
    const head = s.head();
    const real = plantPickFrom(s.map.grid, head, farFrom(head, SURFACE.point), SURFACE, actions, byte => surfaceMaterial(byte, ''))!;
    expect(real).not.toBeNull();
    expect(actionAtPick(actions, real, s.feet())).toBeNull();
    // The original's row asks no reach (`FUN_0022ef10` D:L81192; r0004 watched at 52 to 140 u, research 174 section
    // 12.2). Whatever point on the ray the claim names, near or real, the re-pick lands on the plate and the row is taken.
    const invented = { ...SURFACE, point: head.map((v, i) => v + (real.point[i]! - v) * 0.6) as V3 };
    expect(actionAtPick(s.room.world.meta.actions, invented, s.feet())).not.toBeNull();
    expect(s.ask('radio_call_1', null, invented)).toEqual({});
    expect(s.clients[0]!.of('action')).toMatchObject([{ action: s.index('radio_call_1'), by: s.actor }]);
    // The reticle beside the plate from there: another surface, so the claim's name of the plate admits nothing.
    const across = [real.point[0] - head[0], real.point[2] - head[2]], l = Math.hypot(...across);
    const beside = { ...SURFACE, point: [real.point[0] - across[1]! / l * 12, real.point[1], real.point[2] + across[0]! / l * 12] as V3 };
    expect(plantPickFrom(s.map.grid, head, farFrom(head, beside.point), SURFACE, actions, byte => surfaceMaterial(byte, ''))).toBeNull();
    expect(s.ask('radio_call_2', null, beside)).toEqual({ 'action: walled': 1 });
    expect(s.clients[0]!.of('action')).toEqual([]);
  });

  it('a real opaque map face still blocks the radio and a forged eye cannot rescue that request', async () => {
    const s = await setup();
    const pickFrom = (eye: V3) => actionRayDetail(s.map.grid, eye, farFrom(eye, SURFACE.point),
      s.room.world.meta.actions, byte => surfaceMaterial(byte, ''));
    let blocked: V3 | null = null;
    search: for (const radius of [12, 18, 24, 6]) for (let deg = 0; deg < 360; deg += 15) {
      const x = SURFACE.point[0] + radius * Math.cos(deg * Math.PI / 180);
      const z = SURFACE.point[2] + radius * Math.sin(deg * Math.PI / 180);
      for (const floor of probeGround(s.map.grid, x, z)) {
        const at: V3 = [x, floor.y, z];
        if (floor.normal[1] < 0.8 || Math.abs(floor.y - FEET[1]) > 20
          || actionAtPick(s.room.world.meta.actions, SURFACE, at) === null) continue;
        const detail = pickFrom(s.headAt(at));
        if (detail.opaque && detail.pick?.path === detail.opaque.path && detail.pick.path !== SURFACE.path) {
          blocked = at; break search;
        }
      }
    }
    expect(blocked, 'an actual grounded radio approach behind opaque map geometry').not.toBeNull();
    s.p.sim.walker.place(...blocked!); s.step(TICK_HZ);
    expect(Math.hypot(...s.feet().map((v, i) => v - blocked![i]!)), 'ordinary floor settling stays at the chosen site').toBeLessThan(1);
    expect(s.p.sim.walker.airborne).toBe(false);
    const detail = pickFrom(s.head());
    expect(detail.opaque).not.toBeNull();
    expect(detail.pick?.path).not.toBe(SURFACE.path);
    expect(actionAtPick(s.room.world.meta.actions, SURFACE, s.feet())).not.toBeNull();
    expect(s.ask('radio_call_1', null)).toEqual({ 'action: walled': 1 });
    // This eye really sees the radio from the accepted fixture, but is not this body's trusted view.
    expect(pickFrom(EYE).pick?.path).toBe(SURFACE.path);
    expect(s.p.cone.eyeOnFrames(s.p.cone.framesAround(s.p.sim.seq), EYE)).toBe(false);
    expect(s.ask('radio_call_1', EYE)).toEqual({ 'action: walled': 1 });
    expect(s.clients[0]!.of('action')).toEqual([]);
  });

  it('an untrusted optional eye does not invalidate an independently valid head re-pick', async () => {
    const s = await setup();
    expect(s.ask('radio_call_1', [EYE[0] + 1000, EYE[1], EYE[2]])).toEqual({});
  });

  it('a re-pick that lands on ANOTHER tcm record in reach is taken: the current action need only be a tcm record', async () => {
    // Sandstorm piece 7, the second fresh review's F2: the original takes the press when the player's current action --
    // the record at or over the node the action query names (`FUN_005aa240` with `FUN_005aa470`) -- is a tcm record
    // (`FUN_0022ef10` D:L81192-81206); which of the radio's nodes the query names does not matter, as one radio offers
    // every row. Here the request names `radio_call_2`'s node with a point the room's re-pick finds on `radio_call_1`
    // (two owners of the same radio): taken. Before F2 the room asked the re-pick for the claim's exact path and refused.
    const s = await setup();
    const other = { path: 'worldmodel/radio_control=radio_control/radio_call/radio_call_2', point: SURFACE.point };
    expect(s.room.world.meta.actions.find((a) => a.node === 'radio_call_2')?.tcm).toBe(true);
    const repick = actionRayDetail(s.map.grid, s.head(), farFrom(s.head(), SURFACE.point), s.room.world.meta.actions, byte => surfaceMaterial(byte, '')).pick;
    expect(repick?.path).toBe(SURFACE.path);
    expect(s.ask('radio_call_1', null, other)).toEqual({});
    expect(s.clients[0]!.of('action')).toMatchObject([{ action: s.index('radio_call_1'), by: s.actor }]);
  });

  it('a re-pick that lands on a different action (the bomb tent before the radio) admits nothing', async () => {
    // Sandstorm piece 7 (the main controller's limit on RADIO_ACTION_PICK_READING): the room takes a press when its
    // re-pick names ANY tcm record in reach -- one radio offers every row, as the original's `FUN_0022ef10` asks only that
    // the current action be a tcm record -- but never when it names another kind of action. A real MP73 case, found by
    // scanning settled stands around the radio (a probe of 2026-12-19, not kept): from this stand the action query from
    // the body's head toward the radio's claimed point names `terrorist_tent`, the bomb's MPBOMB record, first -- a page
    // there shows no radio prompt -- while the claimed point itself is within the radio's reach, so the word is 'walled'.
    const s = await setup();
    const STAND: V3 = [944.73, 116.93, 1180.49];
    s.p.sim.walker.place(...STAND); s.step(TICK_HZ);
    expect(s.p.sim.walker.airborne).toBe(false);
    const head = s.head();
    const repick = actionRayDetail(s.map.grid, head, farFrom(head, SURFACE.point), s.room.world.meta.actions, byte => surfaceMaterial(byte, '')).pick;
    expect(repick?.path).toBe('worldmodel/terrorist_tent');
    expect(actionAtPick(s.room.world.meta.actions, repick!, s.feet())).toBeNull();   // the tent beyond its own 15 u here
    expect(actionAtPick(s.room.world.meta.actions, SURFACE, s.feet())?.tcm).toBe(true);   // the claim alone would be in reach
    expect(Object.keys(s.ask('radio_call_1', null))).toEqual(['action: walled']);
    expect(s.clients[0]!.of('action')).toEqual([]);
  });

  it('a re-pick that lands on a different action IN its own reach (the bomb tent from beside it) admits nothing', async () => {
    // The third fresh review's F3: the case above has the tent out of its own reach, so a room that admitted on ANY action
    // record in reach would pass it. Here the tent IS in reach (its range 15): from (912.25, 105.3, 1166.25), found by a
    // probe of 2026-12-19 (not kept), the head's ray at the tent names it at about (925.99, 105.3, 1165.78), 13.7 u off.
    // A forged row claims the radio's node at that point -- in the radio's reach too -- and is refused: the tent is not a
    // tcm record, so the menu was never the radio's.
    const s = await setup();
    const STAND: V3 = [912.25, 105.3, 1166.25], AIM: V3 = [923.25, 109, 1166.25];
    s.p.sim.walker.place(...STAND); s.step(TICK_HZ);
    expect(s.p.sim.walker.airborne).toBe(false);
    const actions = s.room.world.meta.actions, head = s.head();
    const repick = actionRayDetail(s.map.grid, head, farFrom(head, AIM), actions, byte => surfaceMaterial(byte, '')).pick;
    expect(repick?.path).toBe('worldmodel/terrorist_tent');
    expect(actionAtPick(actions, repick!, s.feet())?.node).toBe('terrorist_tent');            // in the tent's own reach
    const claim = { path: SURFACE.path, point: [repick!.point[0], repick!.point[1], repick!.point[2]] as V3 };
    expect(actionAtPick(actions, claim, s.feet())?.tcm).toBe(true);                         // and the claim in the radio's
    expect(Object.keys(s.ask('radio_call_1', null, claim))).toEqual(['action: walled']);
    expect(s.clients[0]!.of('action')).toEqual([]);
  });

  /** The record the trusted head re-picks from the setup's stand, and the OTHER radio row. */
  const picked = (s: Awaited<ReturnType<typeof setup>>) => {
    const actions = s.room.world.meta.actions, head = s.head();
    const repick = actionRayDetail(s.map.grid, head, farFrom(head, SURFACE.point), actions, byte => surfaceMaterial(byte, '')).pick!;
    const record = actionForNode(actions, repick.path)!;
    expect(record.tcm).toBe(true);
    return { record, index: actions.indexOf(record), other: record.node === 'radio_call_1' ? 'radio_call_2' : 'radio_call_1' };
  };

  it("RED: a row picked while the plate under the crosshair is busy runs when the row's own record is free, and is 'busy' when it is not (CLIFFS + 41 s, the command menu opened by its own button)", async () => {
    // The original's pick asks nothing of the record under the crosshair: `FUN_0022f000` starts the ROW's action after the
    // type test (r0001 D:L81226-81238; r0004 D4:L87557-87572) and `FUN_002b44e0` / r0004 `FUN_002b5ef0` refuses only that
    // record's own running program (D:L156798; D4:L165466-165533). Only the PRESS on the plate asks whether the plate's
    // program runs (`FUN_00592d50` D:L452009; r0004 `FUN_00598580` D4:L492867-492878), and the command menu has a button of
    // its own. The plate's record is held running by a hand-built 60 s program (no node turned off). Was: 'busy' for every row.
    const s = await setup();
    const { record, index, other } = picked(s);
    const hold = { name: 'hold', root: 0, flags: 0, nodes: ['NA'], sequences: [{ name: 'NA', activation: 1, ops: [{ op: 'wait' as const, seconds: 60, range: 0, frames: null }] }] };
    s.room.world.runProgram(hold, { root: null, nodes: [null], caller: null, valve: null, silent: true }, index);
    expect(s.room.world.actionRefusal(index)).toBe('busy');
    expect(s.room.world.actionRefusal(s.index(other))).toBeNull();
    expect(s.ask(record.node, null), "the plate's own row").toEqual({ 'action: busy': 1 });
    expect(s.clients[0]!.of('action')).toEqual([]);
    expect(s.ask(other, null), 'the free row').toEqual({});
    expect(s.clients[0]!.of('action')).toMatchObject([{ action: s.index(other), by: s.actor }]);
  });

  it("the menu's open gates the re-picked record: one whose mask is not the seat's team opens no menu ('team')", async () => {
    // F1's other gate: the record's own mask against the team word (`FUN_00592d50` D:L452008). MP73's two radios carry
    // team 8 alike, so the test makes the re-picked one a SEAL's (mask bit 0) on its own copy of the map; the OTHER row
    // stays the Terrorist's.
    const s = await setup();
    const { record, other } = picked(s);
    (record as { teams?: number[] }).teams = [0];
    expect(Object.keys(s.ask(other, null))).toEqual(['action: team']);
    expect(s.clients[0]!.of('action')).toEqual([]);
  });

  it('refuses a forged radio surface and a wrong-team seat at the valid pose', async () => {
    const s = await setup();
    expect(Object.keys(s.ask('radio_call_1', EYE, { ...SURFACE, path: 'worldmodel/not-a-radio' }))).not.toEqual([]);
    expect(s.clients[0]!.of('action')).toEqual([]);
    const wrong = 3 - s.actor;
    s.p.sim.walker.place(...s.homes[s.actor - 1]!);
    const other = s.room.player(wrong)!;
    other.sim.walker.place(...FEET); other.sim.walker.state.yaw = YAW; s.step(TICK_HZ);
    expect(s.ask('radio_call_1', EYE, SURFACE, wrong)).toEqual({ 'action: team': 1 });
    expect(s.clients[0]!.of('action')).toEqual([]);
  });

  it('retains current-TCM, selected-row type and selected-row valve gates', async () => {
    const s = await setup();
    const current = s.room.world.meta.actions[s.index('radio_call_1')]!;
    const selected = s.room.world.meta.actions[s.index('radio_call_2')]!;
    // Only these record flags are synthetic negatives; geometry, actor, selected row and request path stay actual.
    current.tcm = false;
    expect(s.ask('radio_call_2')).toEqual({ 'action: no action': 1 });
    current.tcm = true;
    const type = selected.typeCode;
    selected.typeCode = ACTION_TYPE_CODES.ACT_BREACH!;
    expect(s.ask('radio_call_2')).toEqual({ 'action: no switch': 1 });
    selected.typeCode = type;
    s.room.world.setValve(selected.valve, 99);
    expect(s.ask('radio_call_2')).toEqual({ 'action: locked': 1 });
    expect(s.clients[0]!.of('action')).toEqual([]);
  });
  it("protocol 24's journal on the wire: the row's action event carries it to the pages present; a joiner's welcome never", async () => {
    // The fourth fresh review's F2 and the wire reader's F2 (SCENE_PRESENTATION_JOURNAL_ADAPTATION, viewer `net/protocol.ts`):
    // the room's `action` event for an action whose tree flies a node by command 26 carries the room's journal
    // (`presentation`), the action's tree in it at age 0 with the valves it started from. A joiner is sent none while the
    // strike runs (JOIN_SILENT_READING): the original replays a joiner only the actions whose valve is non-zero
    // (`FUN_002b4440` D:L156776-156778), and MP73's radio valve stays 0 through the strike -- held here too.
    const s = await setup();
    expect(s.ask('radio_call_1')).toEqual({});
    const [ev] = s.clients[0]!.of('action');
    expect(ev).toMatchObject({ action: s.index('radio_call_1'), by: s.actor });
    const journal = ev!.presentation!;
    expect(journal.actions).toHaveLength(1);
    expect(journal.actions[0]).toMatchObject({ action: s.index('radio_call_1'), age: 0 });
    expect(Array.isArray(journal.actions[0]!.valves)).toBe(true);
    expect(new Map(journal.valves).get('setairstrike')).toBe(s.room.world.valve('setairstrike'));   // the room's own
    expect(s.clients[1]!.of('action')[0]!.presentation).toEqual(journal);
    s.step(TICK_HZ);
    expect(s.room.world.presentationState().actions.map((a) => a.action)).toEqual([s.index('radio_call_1')]);   // running
    expect(s.room.world.valve('airstrike1')).toBe(0);                    // the radio's own valve: 0, so the original replays nothing
    expect(s.room.joinWire().scenePresentation).toBeUndefined();
    const watcher = new Client();
    s.room.hello(9, watcher, { type: 'hello', version: PROTOCOL_VERSION, name: 'w', map: 'MP73', watch: true }, '192.0.2.9');
    expect(watcher.of('welcome')[0]!.join?.scenePresentation).toBeUndefined();
    let seconds = 1;
    for (; seconds < 120 && s.room.world.presentationState().actions.length; seconds++) s.step(TICK_HZ);   // the tree ends
    expect(s.room.world.presentationState().actions).toEqual([]);
    expect(seconds).toBeGreaterThan(16);                     // past the last fire window (16 s); 31 s on the dev disc, 2026-12-19
    expect(s.room.world.valve('airstrike1')).toBe(0);
  }, 120_000);
});
