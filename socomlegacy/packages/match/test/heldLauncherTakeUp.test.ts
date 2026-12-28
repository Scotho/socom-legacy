/**
 * A trigger held through a rocket launcher's take-up (`FUN_005c77f0`, r4 D4:L518112-518302; `viewer/src/matchThrow`'s
 * `launch`): the page now lets the rocket go on the FIRST frame its own take-up wait is over, so the room's count for the
 * same take-up (`room.ts` `raiseLauncher`: `heldReadyAt`, `launcherRaiseSeconds` rounded to its command ticks) is met on
 * its edge. The page's own part (`mountThrowables`, its real launcher) against the real room, one command a tick, the
 * page's frames at several rates and phases.
 *
 * `behind` is how many of the page's commands the room has still to run when the raise's `throw` arrives. The page sends
 * its commands, then the event, and the room runs a command on its own tick (LATER 501), so one is the ordinary case. At
 * none -- the room already level -- a take-up from the pistol (1.3776 s, 82.66 ticks, the room's 83) can come one
 * command early at a page rate above 60 Hz; the last test holds that edge as it is, so a change of either count shows.
 */
import { describe, expect, it, vi } from 'vitest';
import { Scene } from 'three';
import {
  arsenalOf, DEFAULT_RIFLE, HELD_SIDEARM, M67, type CollisionOwner, type GridParams, type Loadout, type SpawnSlot, type ThrowableRecord, type WorldPoly,
} from '@s2u/scene';
import { KitRounds } from '../../viewer/src/firearms';
import { PlayerLoadout } from '../../viewer/src/loadout';
import { mountThrowables, type MatchThrowDeps } from '../../viewer/src/matchThrow';
import {
  Button, encodeCommands, groundGrid, packGround, PROTOCOL_VERSION, TICK_HZ, type Command, type ServerEvent, type SimKits, type SimMap,
} from '../../viewer/src/sim';
import { Room, type Conn } from '../src/room';

type V3 = [number, number, number];

const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
};
function map(): SimMap {
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: `${FLOOR.path}0`, first: 0, count: 1 }];
  const ground = packGround(PARAMS, [FLOOR], owners);
  const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
    side, index, position: [x, 0, z], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  const slots = [0, 1, 2, 3].flatMap((i) => [slot(0, i, -400, -200 + i * 50), slot(1, i, 400, -200 + i * 50)]);
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots, respawns: [], notes: [] };
}
/** `roomEquipment.test.ts`'s records and table. */
const HEAT: ThrowableRecord = { ...M67, name: 'LAW HEAT', id: 185, muzzleVelocity: 200, acceleration: 980, armingDistance: 100, impact: true, fuse: 20, removal: 20.1, capacity: 1, explosionDamage: 20, explosionRadius: 150, impactDamage: 20, effectiveRange: 3500, maximumRange: 100000 };
const item = (name: string, id: number, extra: unknown[] = []): unknown[] => ['InternalName', [name], 'ID', [String(id)], 'Ammo_Capacity', ['1'], 'NumMags', ['1'], 'AMMO_TYPES', [[]], ...extra];
const arsenal = arsenalOf(['ZAMMO', [], 'ZWEAPON', [item('LAW', 145, ['SlotCost', ['2']]), item('LAW HEAT', 185), item('M67', 121)] as never]);
const LAW_KIT = [DEFAULT_RIFLE.id, HELD_SIDEARM.id, 145, 185, 185] as unknown as Loadout;
const kits = (): SimKits => ({
  table: {
    arsenal, records: new Map([DEFAULT_RIFLE, HELD_SIDEARM].map((x) => [x.id, x])),
    rounds: new Map([[185, { record: HEAT, piercing: 0, fireWait: 3, reloadAfterShot: true, reloadDelayAfterShot: 1, icon: null }]]),
    throwables: new Map([[M67.id, { record: M67, piercing: 4 }]]),
  },
  map: {
    valves: new Map(), selectable: { seal: [], terrorist: [] },
    kits: { seal: [{ type: 'S', character: 's', loadout: LAW_KIT }], terrorist: [{ type: 'T', character: 't', loadout: [62, 15, 121, 255, 255] as unknown as Loadout }] },
  },
});
class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* not used */ }
}

/** The page's throwables part, its launcher's kit laid; `send` its events to the room, `feet` the body's. */
function page(table: SimKits['table'], feet: () => V3, send: (kind: string, from: readonly number[], velocity: readonly number[]) => void) {
  const loadouts = new PlayerLoadout();
  vi.spyOn(loadouts, 'tables').mockReturnValue(table as never);
  const deps = {
    scene: new Scene(),
    walk: {
      grid: () => null, gridOfGround: () => null, view: () => ({}), feet, drawnFeet: feet, hold: () => {}, mode: () => 'walk', isDead: () => false,
      snapshot: () => ({ feet: feet(), yaw: 0, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand', landing: null, jumps: 0 }),
      fireAim: () => { const [x, y, z] = feet(); return { eye: [x, y + 17, z], far: [x, y + 17, z - 5000] }; },
      fireAllowed: () => true, placeRefused: () => null, swapGate: () => true, onActionEnd: () => () => {},
      launcherRaised: () => {}, launcherLowered: () => {}, launcherCleared: () => {}, onLauncherStickLower: () => () => {}, setHandRefusesClimb: () => {},
    },
    fly: { shakeScreen: () => {} },
    play: { partPoint: () => null, heldNode: () => null, itemNode: () => null, launcherNode: () => null, motionSource: () => null, setRifleStowed: () => {}, addPoseLayer: () => {} },
    loadouts, view: () => null, map: () => null,
    net: () => ({ throwEvent: send, client: { bodies: () => [] } }),
    firearm: () => ({
      shotRumble: () => {}, fire: { release: () => {}, magazineOf: () => ({ rounds: 0, capacity: 0, spare: 0, reloading: false }) }, zoom: { state: () => 1 },
      kit: { swapping: () => false, item: () => 'rifle', state: () => ({ swap: null }) }, setZoom: () => {}, showFireMode: () => {},
      item: () => 'rifle', record: () => ({ name: 'M4A1' }), records: () => [{}, {}], icon: () => '', selectFirearm: () => true, shoulderGate: () => true, kitFree: () => true,
    }),
    audio: { onAnimCallback: () => null, onFire: () => null, play: () => {} },
  } as unknown as MatchThrowDeps;
  const t = mountThrowables(deps);
  t.rocket.setKit(table as never, LAW_KIT, new KitRounds(table as never, LAW_KIT));
  return t;
}

/** The launcher taken up `from` a firearm on a page at `hz`, its command clock at `phase` of a tick, R1 held from 0.3 s on. */
function takeUpHeld(hz: number, phase: number, from: 0 | 1, behind: 0 | 1): { flew: number; stale: number } {
  const k = kits(), room = new Room(map(), null, { now: () => 0, random: () => 0.5 }, null, k);
  const join = (id: number): Client => {
    const c = new Client();
    room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: `P${id}`, map: 'MP99', session: `tab${id}`.padEnd(22, '_') }, `10.0.0.${id}`);
    return c;
  };
  const other = join(1), own = join(2);
  room.step();
  room.player(1)!.sim.walker.place(0, 20, 700);
  room.player(2)!.sim.walker.place(0, 20, 0);
  for (let i = 0; i < 30; i++) room.step();
  let seq = room.player(2)!.sim.seq, owed = 0;
  const command = (buttons = 0): void => {
    if (owed > 0) { room.step(); owed--; }                                // `behind`: the last one runs as the next arrives
    const cmd: Command = { seq: ++seq, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons, stance: 0, weapon: from };
    room.binary(2, encodeCommands({ viewTick: room.tick, commands: [cmd] }));
    if (behind) owed++; else room.step();
  };
  for (let i = 0; i < 180; i++) command(i === 0 && from === 1 ? Button.Swap : 0);   // the pistol taken, the swap long over
  expect(room.player(2)!.sim.weapon).toBe(from);
  const s = room.player(2)!.sim.walker.state;
  const t = page(k.table, () => [s.x, s.y, s.z], (kind, at, v) => {
    room.text(2, { type: 'throw', seq, kind, from: [at[0]!, at[1]!, at[2]!], velocity: [v[0]!, v[1]!, v[2]!] });
  });
  expect(t.rocket.selectSlot(1, from)).toBe(true);
  const hands = t.hands();
  let acc = phase;
  for (let f = 0; f < 2 * hz; f++) {
    if (f === Math.round(0.3 * hz)) hands.trigger(true);
    for (acc += TICK_HZ / hz; acc >= 1 - 1e-9; acc--) command();
    t.frame(1 / hz);
  }
  for (let i = 0; i < 3; i++) command();
  return { flew: other.events.filter((e) => e.type === 'grenade').length, stale: own.events.filter((e) => e.type === 'stale').length };
}
const RATES = [30, 60, 75, 100, 144, 165, 240], PHASES = [0, 0.2, 0.4, 0.6, 0.8];

describe('a rocket held through the take-up leaves the page on its first allowed frame, and the room takes it', () => {
  it.each([[0, 'rifle'], [1, 'pistol']] as const)('from %i (the %s), the room a command behind as it runs: every rate and phase flies, none refused', (from, _name) => {
    for (const hz of RATES) for (const phase of PHASES) expect({ hz, phase, ...takeUpHeld(hz, phase, from, 1) }).toEqual({ hz, phase, flew: 1, stale: 0 });
  });
  it('from the rifle, the room level with the page: every rate and phase flies too', () => {
    for (const hz of RATES) for (const phase of PHASES) expect({ hz, phase, ...takeUpHeld(hz, phase, 0, 0) }).toEqual({ hz, phase, flew: 1, stale: 0 });
  });
  it('from the pistol, the room level with the page: at 60 Hz it flies; above it the edge can fall one command short, told stale (the round given back)', () => {
    for (const phase of PHASES) expect(takeUpHeld(60, phase, 1, 0)).toEqual({ flew: 1, stale: 0 });
    expect(takeUpHeld(240, 0, 1, 0)).toEqual({ flew: 0, stale: 1 });
    expect(takeUpHeld(240, 0.8, 1, 0)).toEqual({ flew: 1, stale: 0 });
  });
});
