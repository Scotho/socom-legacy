import { describe, expect, it } from 'vitest';
import { probeGround, readKitTable, segmentHits, type EffectProgram } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { encodeCommands, PROTOCOL_VERSION, simMapFromBytes, TICK_HZ, type Command, type ServerEvent } from '../../viewer/src/sim';
import { advanceSceneProjectile } from '../../viewer/src/sceneProjectile';
import { Room, type Conn } from '../src/room';
import { forkSimMap } from '../src/server';

/**
 * Protocol 24 (lane MAPS, Sandstorm piece 4; research 174 section 11.6; `SCENE_FLIGHT_WIRE_ADAPTATION`): the pages are told
 * a flying scene round's flight -- a `sceneProjectile` phase at its launch, after each room step in which it met
 * something, and 'detonated' at its blast, told BEFORE the blast's `sceneRound` (which still draws the blast) -- and a
 * joiner is handed the rounds in the air in its welcome (`join.sceneProjectiles`). A stationary scene round sends no phase.
 *
 * The room on the fixture's MP72 and the fixture's kit table (no disc); a hand-built program whose one command is shaped
 * as a decoded one (`RPG` / `RPG Ammo`, no node: the offset is the world point; no direction node: the vector as stored),
 * fired straight down at the floor from 150 u over open ground near a spawn, no one standing there (the first seat's
 * spawn on MP72 has cover 77 u over it: a rocket meeting it before its 100 u arming distance duds and bounces, 2026-12-19).
 */
const MP72 = fixture('RUN/MP72.ZDB');
const ZWEAPON = fixture('RUN/ZWEAPON.ZAR');
const HAVE = MP72 !== null && ZWEAPON !== null;
type V3 = [number, number, number];

class Client implements Conn {
  readonly events: { tick: number; ev: ServerEvent }[] = [];
  tick = (): number => 0;
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push({ tick: this.tick(), ev: JSON.parse(frame) as ServerEvent }); }
  close(): void { /* nothing */ }
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] {
    return this.events.filter((e) => e.ev.type === type).map((e) => e.ev) as Extract<ServerEvent, { type: T }>[];
  }
}

function setUp() {
  const map = forkSimMap(simMapFromBytes(MP72!, 'RUN/MP72.ZDB'));
  const kits = { table: readKitTable(ZWEAPON!), map: null };
  let now = 0;
  const room = new Room(map, null, { now: () => now, random: () => 0.5, launchCountdownS: 0, roundSeconds: 600 }, null, kits);
  const clients = new Map<number, Client>();
  const join = (id: number, watch = false): Client => {
    const c = new Client();
    c.tick = () => room.tick;
    clients.set(id, c);
    room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: `p${id}`, map: 'MP72', ...(watch ? { watch: true } : {}) }, `10.0.0.${id}`);
    return c;
  };
  for (const id of [1, 2]) join(id);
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
  step(10);
  /**
   * Open ground no one stands on: the nearest floor to the first seat's spawn with nothing in the 160 u over it (a ring
   * search by 20 u), the two seats moved 400 u away from it first.
   */
  const spot = (): V3 => {
    const s = room.player(1)!.sim.walker.state;
    const clear = (x: number, y: number, z: number): boolean => segmentHits(map.grid, [x, y + 160, z], [x, y + 1, z]).length === 0;
    let at: V3 | null = clear(s.x, s.y, s.z) ? [s.x, s.y, s.z] : null;
    for (let r = 20; !at && r <= 400; r += 20) for (let deg = 0; !at && deg < 360; deg += 30) {
      const x = s.x + r * Math.cos(deg * Math.PI / 180), z = s.z + r * Math.sin(deg * Math.PI / 180);
      const floor = probeGround(map.grid, x, z).find((f) => f.normal[1] >= 0.8 && Math.abs(f.y - s.y) < 40 && clear(x, f.y, z));
      if (floor) at = [x, floor.y, z];
    }
    expect(at, 'open ground near the spawn').not.toBeNull();
    room.player(1)!.sim.walker.place(at![0] + 400, at![1] + 40, at![2] + 400);
    room.player(2)!.sim.walker.place(at![0] - 400, at![1] + 40, at![2] - 400);
    step(2);
    return at!;
  };
  const fire = (program: EffectProgram): void => { room.world.runProgram(program, { root: null, nodes: [null], caller: null, valve: null, silent: true }); };
  const rocketDown = (at: V3): EffectProgram => ({
    name: 'rocket_down', root: 0, flags: 0, nodes: ['NA'],
    sequences: [{ name: 'NA', activation: 1, ops: [{ op: 'fireWeapon', weapon: 'RPG', ammo: 'RPG Ammo', node: 0, f1: -1, f2: -1, offset: [at[0], at[1] + 150, at[2]], directionNode: 0, direction: [0, -1, 0] }] }],
  });
  /** The page's own record of a round by its weapon's name, as `GrenadeCore` holds `KitTable.rounds` (by name). */
  const roundNamed = (name: string) => [...kits.table.rounds.values()].find((r) => r.record.name === name)!.record;
  return { room, step, clients, join, spot, fire, rocketDown, roundNamed };
}

describe(`protocol 24: a flying scene round's flight on the wire${HAVE ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it.skipIf(!HAVE)('a phase at the launch; detonated before the blast it draws; the welcome carries the round in the air', () => {
    const s = setUp();
    const at = s.spot();
    const c1 = s.clients.get(1)!;
    c1.events.length = 0;
    s.fire(s.rocketDown(at));
    const launch = c1.of('sceneProjectile');
    expect(launch).toHaveLength(1);
    const p0 = launch[0]!.projectile;
    expect(p0).toMatchObject({ frame: 0, state: 'flight', kind: 'RPG', ammo: 'RPG Ammo', launch: [at[0], at[1] + 150, at[2]] });
    expect(Math.hypot(...p0.vel)).toBeCloseTo(400, 6);                       // SCENE_ROCKET_LAUNCH_SPEED_READING
    // In the air: the room's join envelope carries it, and a watcher's welcome is exactly that envelope's.
    s.step(3);
    const flying = s.room.joinWire().sceneProjectiles ?? [];
    expect(flying.map((p) => [p.pid, p.state])).toEqual([[p0.pid, 'flight']]);
    expect(flying[0]!.frame).toBeGreaterThan(0);
    const watcher = s.join(9, true);
    const welcome = watcher.of('welcome')[0]!;
    expect(welcome.join?.sceneProjectiles).toEqual(s.room.joinWire().sceneProjectiles);
    expect(watcher.of('sceneProjectile')).toEqual([]);                        // a join is told no past phase
    // The launch phase, brought to the join's tick on the kernel with no collision, is where the room's round is.
    const advanced = advanceSceneProjectile(p0, s.roundNamed(p0.kind), welcome.tick);
    welcome.join!.sceneProjectiles![0]!.pos.forEach((v, i) => expect(advanced.g.pos[i]).toBeCloseTo(v, 9));
    expect(advanced.frame).toBe(welcome.join!.sceneProjectiles![0]!.frame);
    // To the ground: one 'detonated' phase, told before the blast's sceneRound, to every page; the blast drawn once.
    s.step(TICK_HZ);
    const order = c1.events.map((e) => e.ev).filter((e) => e.type === 'sceneProjectile' || e.type === 'sceneRound')
      .map((e) => e.type === 'sceneProjectile' ? `phase ${e.projectile.state}` : `blast ${e.kind}`);
    expect(order.slice(-2)).toEqual(['phase detonated', 'blast RPG']);
    expect(order.filter((o) => o === 'blast RPG')).toHaveLength(1);
    expect(s.clients.get(2)!.of('sceneProjectile')).toEqual(c1.of('sceneProjectile'));
    expect(watcher.of('sceneProjectile').map((e) => e.projectile.state)).toContain('detonated');
    // Gone off: no longer in the envelope.
    expect(s.room.joinWire().sceneProjectiles ?? []).toEqual([]);
  });

  it.skipIf(!HAVE)('a stationary scene round sends no phase (its blast is the sceneRound alone, as before)', () => {
    const s = setUp();
    const at = s.spot();
    const c1 = s.clients.get(1)!;
    c1.events.length = 0;
    s.fire({ name: 'blow', root: 0, flags: 0, nodes: ['NA'],
      sequences: [{ name: 'NA', activation: 1, ops: [{ op: 'fireWeapon', weapon: 'M67', ammo: 'M67 Ammo', node: 0, f1: 0.001, f2: 0.01, offset: at }] }] });
    s.step(5);
    expect(c1.of('sceneProjectile')).toEqual([]);
    expect(c1.of('sceneRound').map((e) => e.kind)).toEqual(['M67']);
    expect(s.room.joinWire().sceneProjectiles).toBeUndefined();
  });

  it.skipIf(!HAVE)("a new round drops the rounds in the air: none in the envelope, no phase after", () => {
    const s = setUp();
    const at = s.spot();
    s.fire(s.rocketDown(at));
    s.step(2);
    expect((s.room.joinWire().sceneProjectiles ?? []).length).toBe(1);
    (s.room as unknown as { startRound(newMatch: boolean): void }).startRound(false);
    expect(s.room.joinWire().sceneProjectiles).toBeUndefined();
    const c1 = s.clients.get(1)!, before = c1.of('sceneProjectile').length;
    s.step(TICK_HZ);
    expect(c1.of('sceneProjectile')).toHaveLength(before);
  });
});
