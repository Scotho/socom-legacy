import { describe, expect, it } from 'vitest';
import { segmentHits, surfaceWord, SURFACE_SKIP } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import {
  aimPick, cameraLook, centreClaim, decodeSnapshot, encodeCommands, EYE_HEIGHT, faceToward, PROTOCOL_VERSION, simMapFromBytes, TICK_HZ,
  type ClientEvent, type Command, type ServerEvent,
} from '../../viewer/src/sim';
import { Room, type Conn } from '../src/room';
import { forkSimMap } from '../src/server';

/**
 * SUP-02 in the room on the fixture (research 210 s6; research 176 s4.1): Frostfire's `bdoor_4` pane broken by a rifle
 * round the room resolves (MAP-06's `fire` -> `world.health.hitAt`), its witness segment 2 -> 0 in the room's own grid,
 * the door swinging over it, and the next round's start (`startRound` -> `world.reset`) giving it back. The room plays
 * no effect: `breakapane`'s sound and debris are the page's (the world's hooks), the room lends none.
 */

const MP2 = fixture('RUN/MP2.ZDB');
type V3 = [number, number, number];
const PANE = 'worldmodel/bdoor_4/door1=door1/door_slab/pane1';
const WITNESS: [V3, V3] = [[582.257, 157.312, 1109.525], [582.257, 157.312, 1125.525]];

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  readonly frames: Uint8Array[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); else this.frames.push(frame); }
  last() { return decodeSnapshot(this.frames[this.frames.length - 1]!); }
  /** NET-WIRE (protocol 11): the environment the room last named to this connection -- the newest snapshot carrying one, else the welcome's. */
  env() {
    for (let i = this.frames.length - 1; i >= 0; i--) { const e = decodeSnapshot(this.frames[i]!)['env']; if (e) return e; }
    return this.of('welcome')[0]?.['env'];
  }
  close(): void {}
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] {
    return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[];
  }
}

describe(`Frostfire's panes in the room (SUP-02)${MP2 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it.skipIf(!MP2)("Frostfire: a rifle round through bdoor_4's pane breaks it, the witness segment goes 2 -> 0, the next round restores it; the door swings throughout", () => {
    const map = forkSimMap(simMapFromBytes(MP2!, 'RUN/MP2.ZDB'));
    let now = 0, seed = 1;
    const room = new Room(map, null, { now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0, roundSeconds: 10 });
    const witness = (): string[] => segmentHits(room.map.grid, WITNESS[0], WITNESS[1], (q) => (surfaceWord(q) & SURFACE_SKIP) === 0).map((h) => h.owner.path);
    const join = (id: number): Client => {
      const c = new Client();
      room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: '', map: 'MP2' }, `10.0.0.${id}`);
      return c;
    };
    const a = join(1), b = join(2);
    room.step();
    const pa = room.player(1)!;
    let seq = pa.sim.seq, look = { yaw: pa.sim.walker.state.yaw, pitch: 0 };
    const step = (n = 1): void => {
      for (let i = 0; i < n; i++) {
        const c: Command = { seq: ++seq, forward: 0, right: 0, yaw: look.yaw, pitch: look.pitch, turn: 0, buttons: 0, stance: 0, weapon: 0 };
        room.binary(1, encodeCommands({ viewTick: room.tick, commands: [c] }));
        now += 1000 / TICK_HZ;
        room.step();
      }
    };
    // Outside the barracks, 18 units from the shut door, the pane at the eye's height (the floor 142, the eye 15.4 up).
    pa.sim.walker.place(582.257, 150, 1135);
    room.player(2)!.sim.walker.place(900, 150, 600);
    step(20);
    expect(pa.sim.walker.state.y).toBeCloseTo(142, 0);
    const target: V3 = [582.257, 157.31, 1117.26];
    look = faceToward({ feet: [pa.sim.walker.state.x, pa.sim.walker.state.y, pa.sim.walker.state.z], posture: pa.sim.walker.posture }, target);
    pa.sim.allowSnap();                                          // staged: the test sets the facing, as the room would (OT.R38)
    step(2);
    const shoot = (): void => {
      const s = pa.sim.seq, f = pa.cone.frame(s)!;
      const { eye } = cameraLook(f);
      const c = centreClaim(f, [f.feet[0], f.feet[1] + EYE_HEIGHT, f.feet[2]], Math.hypot(target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]));
      const ev: ClientEvent = { type: 'fire', seq: s, from: c.from, dir: c.dir, eye: c.eye, aim: c.aim, weapon: 0, viewTick: room.tick };
      room.text(1, ev);
    };
    expect(room.world.isActive(PANE)).toBe(true);
    expect(witness()).toEqual([PANE, PANE]);
    const revision = room.map.grid.revision;
    shoot(); step(9);
    // FUN_003c7490: the M4A1's 2.3 + 0.3 reaches shield 0; health 1 is spent and door_slab calls breakapane.
    expect(room.world.isActive(PANE)).toBe(false);
    expect(room.map.grid.revision).toBeGreaterThan(revision);
    expect(witness()).toEqual([]);
    // The round went on past the pane it broke (P11, research 209 s13: the handler's return is discarded,
    // `FUN_003c8920` D:L319417-319418, and GLASS's 0.99 cut decides, D:L319506-319518): its end is inside the barracks.
    // *Was* (MAP-06 to P11): the round stopped at the pane, `to` at 1117.26.
    expect(b.of('shot')).toHaveLength(1);
    expect(b.of('shot')[0]!.to[2]).toBeLessThan(1110);
    // The next round passes the empty frame: the pane is spent and no longer a surface the round meets.
    shoot(); step(9);
    expect(b.of('shot')).toHaveLength(2);
    expect(b.of('shot')[1]!.to[2]).toBeLessThan(1110);
    expect(room.world.health.hp(0)).toBeLessThanOrEqual(0);
    // The door swings over the broken pane: open and shut again, the pane off throughout.
    room.text(1, { type: 'door', seq: pa.sim.seq, door: 0 });
    step(80);
    expect(room.doors.state(0)).toMatchObject({ open: true, busy: false });
    expect(room.world.isActive(PANE)).toBe(false);
    room.text(1, { type: 'door', seq: pa.sim.seq, door: 0 });
    step(80);
    expect(room.doors.state(0)).toMatchObject({ open: false, busy: false });
    expect(witness()).toEqual([]);
    // Opened once more and left open: the next round's start restores the pane and shuts the door.
    room.text(1, { type: 'door', seq: pa.sim.seq, door: 0 });
    step(80);
    expect(room.doors.state(0).open).toBe(true);
    // The other two slabs' panes broken too (their own records, SCENE_INSTANCE_SCOPE_READING): all three come back.
    const others = ['wdoor_1', 'wdoor_2'].map((d) => `worldmodel/${d}/door1=door1/door_slab/pane1`);
    for (const p of others) expect(room.world.health.hitAt(p, { kind: 'impact', rating: 2.3, modifier: 0.3, point: [0, 0, 0] }).died).toBe(true);
    expect(others.map((p) => room.world.isActive(p))).toEqual([false, false]);
    for (let i = 0; i < (10 + 16 + 23) * TICK_HZ && a.of('roundStart').length === 0; i++) step();
    expect(a.of('roundStart')).toHaveLength(1);
    expect(room.world.isActive(PANE)).toBe(true);
    expect(room.world.health.hp(0)).toBe(1);
    expect(others.map((p) => room.world.isActive(p))).toEqual([true, true]);
    expect([1, 2].map((id) => room.world.health.hp(id))).toEqual([1, 1]);
    expect(room.doors.state(0)).toEqual({ open: false, busy: false, valve: 0 });
    expect(witness()).toEqual([PANE, PANE]);
  });
});

/**
 * XR-04 in the room on the fixture (research 213 s4; 171 s3-s5): Crossroads' bridge switches pressed through the wire's
 * `action` event, the room's checks (`Room.useAction`), its silent world (the swap, the street closed to its own mover),
 * the `action` event to every page, the snapshot's `env`, and the round's reset.
 */
const MP72 = fixture('RUN/MP72.ZDB');
const SEAL_STREET: [V3, V3] = [[812.408, 54, 1488.049], [932.408, 54, 1488.049]];
const ARCH = (bridge: string, node: string): string => `worldmodel/${bridge}/arch=arch/${node}`;
/** The SEAL switch's face at z 1831.6, aimed at from the south (its polygons' box, research 213 s4). */
const SWITCH_FACE: V3 = [1089.5, 100.27, 1831.6];

describe(`Crossroads' bridge switches in the room (XR-04)${MP72 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  const setUp = () => {
    const map = forkSimMap(simMapFromBytes(MP72!, 'RUN/MP72.ZDB'));
    let now = 0, seed = 7;
    const room = new Room(map, null, { now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0, roundSeconds: 10 });
    const join = (id: number): Client => {
      const c = new Client();
      room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: '', map: 'MP72' }, `10.0.0.${id}`);
      return c;
    };
    const a = join(1), b = join(2);
    room.step();
    const seqs = new Map<number, number>();
    const step = (n = 1): void => {
      for (let i = 0; i < n; i++) {
        for (const id of [1, 2]) {
          const p = room.player(id);
          if (!p) continue;
          const seq = Math.max(seqs.get(id) ?? 0, p.sim.seq) + 1;
          seqs.set(id, seq);
          const c: Command = { seq, forward: 0, right: 0, yaw: p.sim.walker.state.yaw, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 };
          room.binary(id, encodeCommands({ viewTick: room.tick, commands: [c] }));
        }
        now += 1000 / TICK_HZ;
        room.step();
      }
    };
    const actions = room.world.meta.actions;
    const index = (node: string): number => actions.findIndex((x) => x.node === node);
    /** Player `id` stood at (x, y, z) (on the floor under it); its feet once it settled. */
    const stand = (id: number, x: number, y: number, z: number): V3 => {
      const p = room.player(id)!;
      p.sim.walker.place(x, y, z);
      step(10);
      const s = p.sim.walker.state;
      return [s.x, s.y, s.z];
    };
    /** What the page's aim from the eye over `feet` toward `at` strikes (`aimPick`), as the page names it. */
    const struck = (feet: V3, at: V3) => {
      const eye: V3 = [feet[0], feet[1] + EYE_HEIGHT, feet[2]];
      const d = [at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]], l = Math.hypot(d[0]!, d[1]!, d[2]!);
      const far: V3 = [eye[0] + (d[0]! / l) * 200, eye[1] + (d[1]! / l) * 200, eye[2] + (d[2]! / l) * 200];
      const hit = aimPick(room.map.grid, eye, far)!;
      return { path: hit.path, point: hit.point as V3 };
    };
    const press = (id: number, action: number, surface: { path: string; point: V3 }): void => {
      room.text(id, { type: 'action', seq: room.player(id)!.sim.seq, action, surface });
    };
    const street = (): number => segmentHits(room.map.grid, SEAL_STREET[0], SEAL_STREET[1], (q) => (surfaceWord(q) & SURFACE_SKIP) === 0).length;
    const stateOf = (env: { states: { id: number; active: boolean }[] } | undefined, path: string): boolean | undefined =>
      env?.states.find((x) => x.id === room.world.meta.instanceByPath.get(path))?.active;
    // The SEAL presses (S); the other seat (O) waits by the other arch.
    const S = room.player(1)!.team === 'seal' ? 1 : 2, O = 3 - S;
    const [sc, oc] = S === 1 ? [a, b] : [b, a];
    return { room, a: sc, b: oc, S, O, step, join, index, stand, struck, press, street, stateOf, actions };
  };

  it.skipIf(!MP72)("Crossroads: a living SEAL's action on seal_callstrike_1 from 20 u with the struck point runs seal_demo_site1: destroyed on in the next snapshot's env, the street closed to the room's mover, an action event with its id; a second press finds the switch hidden ('missed'), and shown again is taken, scored once", () => {
    const { room, a, b, S, O, step, index, stand, struck, press, street, stateOf } = setUp();
    expect(room.player(S)!.team).toBe('seal');
    room.player(O)!.sim.walker.place(1700, 60, 1300);
    const feet = stand(S, 1089.5, 95, 1851.4);
    const hit = struck(feet, SWITCH_FACE);
    expect(hit.path).toBe('worldmodel/seal_callstrike_1');
    expect(Math.hypot(hit.point[0] - feet[0], hit.point[2] - feet[2])).toBeCloseTo(20, 0);
    expect(street()).toBe(0);
    room.takeDrops();
    press(S, index('seal_callstrike_1'), hit);
    expect(room.takeDrops()).toBeNull();
    expect(a.of('action')).toEqual([{ type: 'action', action: index('seal_callstrike_1'), by: S }]);
    expect(b.of('action')).toEqual([{ type: 'action', action: index('seal_callstrike_1'), by: S }]);
    expect(room.world.isActive(ARCH('seal_demo_1', 'destroyed'))).toBe(true);
    expect(room.world.isActive(ARCH('seal_demo_1', 'healthy'))).toBe(false);
    expect(room.world.isActive(ARCH('terrorist_demo_1', 'healthy'))).toBe(true);
    step();
    expect(stateOf(b.env(), ARCH('seal_demo_1', 'destroyed'))).toBe(true);
    expect(stateOf(b.env(), ARCH('seal_demo_1', 'healthy'))).toBe(false);
    expect(stateOf(b.env(), 'worldmodel/seal_callstrike_1')).toBe(false);
    expect(street()).toBe(4);
    // The room's mover: walked down the street toward the arch, the rubble stops it short of x 851.434.
    const p2 = room.player(O)!;
    p2.sim.walker.place(820, 60, 1488.049);
    p2.sim.walker.state.yaw = -90;
    for (let k = 0; k < 120; k++) p2.sim.walker.tick({ forward: 1, right: 0, boost: false });
    expect(p2.sim.walker.state.x).toBeLessThan(851.434);
    // A second press with the old point: the switch is hidden (offset 264), so no line reaches it ...
    step(200);
    press(S, index('seal_callstrike_1'), hit);
    expect(room.takeDrops()).toEqual({ 'action: missed': 1 });
    // ... and with its node shown again (as a page that saw it), nothing else refuses it (LATER 976: the original refuses a
    // second use only while the program runs, or a `one_shot` record's; the hidden node is what ends Crossroads' use) --
    // taken, but scored once a round (the record's `+0x3f` bit 1, D:L160627-160646).
    const scoreBefore = JSON.stringify(room.player(S)!.score ?? null);
    room.world.setActive('worldmodel/seal_callstrike_1', true);
    press(S, index('seal_callstrike_1'), hit);
    expect(room.takeDrops()).toBeNull();
    expect(a.of('action')).toHaveLength(2);
    expect(JSON.stringify(room.player(S)!.score ?? null), 'scored once a round').toBe(scoreBefore);
  });

  it.skipIf(!MP72)('the action is refused dead, beyond 30 u of the struck point (D:L463895), from behind a wall, on a node naming no action, and while the program runs', () => {
    const { room, a, S, O, step, index, stand, struck, press, actions } = setUp();
    room.player(O)!.sim.walker.place(1700, 60, 1300);
    const i = index('seal_callstrike_1');
    const feet = stand(S, 1089.5, 95, 1851.4);
    const hit = struck(feet, SWITCH_FACE);
    const p = room.player(S)!;
    room.takeDrops();
    // Dead.
    p.alive = false;
    press(S, i, hit);
    expect(room.takeDrops()).toEqual({ 'action: not alive': 1 });
    p.alive = true;
    // Beyond 30 u along the ground from the struck point (strict, D:L463895).
    const far = stand(S, hit.point[0], 95, hit.point[2] + 30.5);
    expect(Math.hypot(hit.point[0] - far[0], hit.point[2] - far[2])).toBeGreaterThanOrEqual(30);
    press(S, i, hit);
    expect(room.takeDrops()).toEqual({ 'action: reach': 1 });
    // From behind a wall: on the roof over the switch's room, within reach along the ground.
    const roof = stand(S, 1094.5, 170, 1851.16);
    expect(roof[1]).toBeGreaterThan(140);
    press(S, i, hit);
    expect(room.takeDrops()).toEqual({ 'action: walled': 1 });
    // A node naming no action, and a record that is no switch (a bomb tent).
    stand(S, 1089.5, 95, 1851.4);
    press(S, i, { path: 'worldmodel/terrorist_callstrike_1', point: hit.point });
    press(S, actions.findIndex((x) => x.node === 'terrorist_tent'), hit);
    expect(room.takeDrops()).toEqual({ 'action: no action': 1, 'action: no switch': 1 });
    // While its program runs (started by another path, as a program's EXECUTE_ACTION would), unused: busy.
    expect(room.world.executeAction('seal_strike1')).toBe(true);
    room.world.setActive('worldmodel/seal_callstrike_1', true);
    press(S, i, hit);
    expect(room.takeDrops()).toEqual({ 'action: busy': 1 });
    expect(a.of('action')).toEqual([]);
    step(200);
    expect(room.world.busy).toBe(false);
  });

  it.skipIf(!MP72)("a new round restores both arches (healthy on, destroyed off) and a late joiner's welcome env lists a fallen arch only", () => {
    const { room, a, S, O, step, index, stand, struck, press, street, stateOf, join } = setUp();
    room.player(O)!.sim.walker.place(1700, 60, 1300);
    const feet = stand(S, 1089.5, 95, 1851.4);
    press(S, index('seal_callstrike_1'), struck(feet, SWITCH_FACE));
    expect(a.of('action')).toHaveLength(1);
    step();
    const late = join(3);
    const welcome = late.of('welcome')[0]!;
    expect(stateOf(welcome.env, ARCH('seal_demo_1', 'destroyed'))).toBe(true);
    expect(stateOf(welcome.env, ARCH('seal_demo_1', 'healthy'))).toBe(false);
    for (const n of ['destroyed', 'healthy', 'parts']) expect(stateOf(welcome.env, ARCH('terrorist_demo_1', n)), n).toBeUndefined();
    expect(welcome.env!.states.every((s) => room.world.meta.instances[s.id]!.path.startsWith('worldmodel/seal_'))).toBe(true);
    expect(welcome.env!.states.some((s) => /part_\d+$/.test(room.world.meta.instances[s.id]!.path))).toBe(false);
    expect(late.of('action')).toEqual([]);                               // a late joiner hears nothing (JOIN_SILENT_READING)
    // The round's end and the next round's start (FUN_002ac0e0): both arches whole, the use cleared.
    const rounds = a.of('roundStart').length;
    for (let k = 0; k < (10 + 16 + 23) * TICK_HZ && a.of('roundStart').length === rounds; k++) step();
    expect(a.of('roundStart').length).toBe(rounds + 1);
    for (const bridge of ['seal_demo_1', 'terrorist_demo_1']) {
      expect(room.world.isActive(ARCH(bridge, 'healthy')), bridge).toBe(true);
      expect(room.world.isActive(ARCH(bridge, 'destroyed')), bridge).toBe(false);
    }
    expect(room.world.actionUsed(index('seal_callstrike_1'))).toBe(false);
    expect(street()).toBe(0);
    step();
    expect(a.env()!.states).toEqual([]);
  });

  it.skipIf(!MP72)("a hostile 'action' with a bad index, a non-string path or a non-finite point is ignored", () => {
    const { room, a, b, S, O, index, stand, struck } = setUp();
    room.player(O)!.sim.walker.place(1700, 60, 1300);
    const feet = stand(S, 1089.5, 95, 1851.4);
    const hit = struck(feet, SWITCH_FACE), i = index('seal_callstrike_1');
    const shapes = [
      { action: -1, surface: hit }, { action: 99, surface: hit }, { action: 1.5, surface: hit }, { action: '2', surface: hit },
      { action: i, surface: { path: 7, point: hit.point } }, { action: i, surface: { path: null, point: hit.point } },
      { action: i, surface: { path: hit.path, point: [NaN, 0, 0] } }, { action: i, surface: { path: hit.path, point: [Infinity, 1, 1] } },
      { action: i, surface: { path: hit.path, point: [1, 2] } }, { action: i, surface: null }, { action: i },
    ];
    const revision = room.world.revision;
    for (const ev of shapes) for (const id of [1, 2, 99]) expect(() => room.text(id, { type: 'action', seq: 1, ...ev } as unknown as ClientEvent)).not.toThrow();
    expect(room.world.revision).toBe(revision);
    expect(room.world.isActive(ARCH('seal_demo_1', 'healthy'))).toBe(true);
    expect([...a.of('action'), ...b.of('action')]).toEqual([]);
  });
});
