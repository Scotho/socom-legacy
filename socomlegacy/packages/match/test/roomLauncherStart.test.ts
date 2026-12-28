import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import {
  arsenalOf, DEFAULT_RIFLE, GAME_FRAME_DT, HELD_SIDEARM, M67, transformPoint, WEAPON_MEMBERS, weaponLibrary,
  type CollisionOwner, type GridParams, type Loadout, type Skeleton, type SpawnSlot, type ThrowableRecord, type WeaponPoint, type WorldPoly,
} from '@s2u/scene';
import { Animator, PLAY_CLIPS, type MoverSnapshot } from '../../viewer/src/animator';
import { rocketLaunch } from '../../viewer/src/equipment';
import { heldSkeleton, launcherFirePoint, muzzlePoint } from '../../viewer/src/heldItem';
import { clipsFromPack, motionTableFromArchive, type MotionTable } from '../../viewer/src/motionTable';
import { simSkeletonsFromBytes } from '../../viewer/src/simMap';
import {
  Button, encodeCommands, groundGrid, launcherRaiseSeconds, packGround, PROTOCOL_VERSION, TICK_HZ, type Command, type ServerEvent, type SimKits, type SimMap,
} from '../../viewer/src/sim';
import { startLines } from '../../viewer/src/net/startLine';
import { COMMAND_STANCE_CODES } from '../../viewer/src/net/protocol';
import { Room, START_REACH_PLACEHOLDER, type Conn } from '../src/room';

/**
 * LATER 2397 / LATER 2120 (lane SIM-LAUNCHERS; the second reader's finding 2 on 97b758583a): the page's NEW rocket start is
 * gameplay -- the room takes the page's stated start AS the rocket's (`room.ts` `launchRocket`: it bounds it,
 * `startRefused` -- `START_REACH_PLACEHOLDER` from the LEVEL head plus the root's slack, and a clear line from the head
 * -- then starts the authoritative round there, broadcasts it and lays the back-blast there). No server code changes; this
 * is the EVIDENCE that the room takes the new start, both launchers: the RPG-7's from its model's origin (its node is
 * spelled `firepont`, `launcherFirePoint`), the AT4's from its `firepoint`, each through the model's own matrix on the
 * launcher's own node under `rhand` (`hangLauncher` 'hand': the model at the node's identity), as the page now computes
 * it (`./rocket` `firepoint`). The page's raised body is posed as `Play` poses it: `heldSkeleton` over the SEAL's
 * skeleton, the animator with the launcher's set on (`Animator.setLauncherSet`, the aim's weight 1), the posture's idle,
 * settled; its point put in the world at the feet and the yaw as `./play` `actorToWorld` puts it. The repository's
 * fixtures (`RUN/MP2.ZDB`'s SEAL and weapon library, `RUN/MOTION_P.ZAR`, `RUN/READERC.ZAR`); skipped, and said so, without.
 * A start the room refuses in a pose an honest page reaches is a FINDING, never a bound to widen.
 */

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(here, '../../../test-fixtures'));
const NEEDS = ['RUN/MP2.ZDB', 'RUN/MOTION_P.ZAR', 'RUN/READERC.ZAR'];
const HAVE = NEEDS.every((p) => existsSync(join(FIXTURES, p)));
const read = (p: string): Uint8Array => new Uint8Array(readFileSync(join(FIXTURES, p)));

type V3 = [number, number, number];
type Posture = 'stand' | 'crouch' | 'prone';
type Model = 'AT4' | 'RPG7';

/** The SEAL's skeleton (the room's own, `simSkeletonsFromBytes`), the play clips and table, the two launchers' points. */
let data: { skeleton: Skeleton; clips: ReturnType<typeof clipsFromPack>; table: MotionTable | null; points: Record<Model, readonly WeaponPoint[]> } | undefined;
function fixtureData(): NonNullable<typeof data> {
  if (data) return data;
  const mp2 = read('RUN/MP2.ZDB'), readerc = read('RUN/READERC.ZAR'), pack = read('RUN/MOTION_P.ZAR');
  const seal = simSkeletonsFromBytes(mp2, readerc, pack).seal[0];
  if (!seal) throw new Error('the fixture map gave no SEAL skeleton');
  const toc = parseZdb(mp2);
  const library = weaponLibrary(Zar.parse(zdbMember(mp2, toc, WEAPON_MEMBERS.geo)), Zar.parse(zdbMember(mp2, toc, WEAPON_MEMBERS.mdl)));
  const byLower = new Map(library.names().map((n) => [n.toLowerCase(), n] as const));
  const points = (model: Model): readonly WeaponPoint[] => {
    const name = byLower.get(model.toLowerCase());
    if (name === undefined) throw new Error(`no ${model} in the fixture's weapon library`);
    return library.decode(name, 'high').points;
  };
  data = {
    skeleton: seal.skeleton, clips: clipsFromPack(pack, [...PLAY_CLIPS]), table: motionTableFromArchive(readerc),
    points: { AT4: points('AT4'), RPG7: points('RPG7') },
  };
  return data;
}

/** The page's raised body in `posture` (`./play`'s skeleton and animator, the launcher's set on), settled two seconds. */
function raisedPose(posture: Posture): Skeleton {
  const d = fixtureData();
  const sk = heldSkeleton(d.skeleton);
  const anim = new Animator(sk, d.clips, d.table, { random: () => 0 });
  anim.setLauncherSet(true);
  const snap: MoverSnapshot = {
    vx: 0, vz: 0, vy: 0, yaw: 0, airborne: false, crouched: posture === 'crouch', landing: null, jumps: 0, stance: posture,
    ground: { state: 'idle', forward: 0, right: 0, cls: -1 }, action: null, pitch: 0, turnRate: 0, aimWeight: 1,
  };
  for (let i = 0; i < 60; i++) anim.step(GAME_FRAME_DT, snap);
  sk.update();
  return sk;
}

/** `./play` `actorToWorld`: a point of the body's frame (x right, y up, z behind) at `feet`, turned by `yaw` degrees. */
function toWorld(feet: readonly number[], yaw: number, v: readonly number[]): V3 {
  const r = (yaw * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return [feet[0]! + v[0]! * c + v[2]! * s, feet[1]! + v[1]!, feet[2]! - v[0]! * s + v[2]! * c];
}

/** The NEW start: the model at the identity of the launcher's own node under `rhand`, its `launcherFirePoint`. */
function newStart(sk: Skeleton, model: Model, feet: readonly number[], yaw: number): V3 {
  const p = launcherFirePoint(fixtureData().points[model]);
  return toWorld(feet, yaw, transformPoint(sk.world[sk.indexOf('launcher')]!, p[0], p[1], p[2]));
}

/** The OLD page's start (v0.4.41, before 97b758583a): the model on the `rifle` prop, its `muzzlePoint` (the RPG-7's `firepont`). */
function oldStart(sk: Skeleton, model: Model, feet: readonly number[], yaw: number): V3 {
  const p = muzzlePoint(fixtureData().points[model]);
  if (!p) throw new Error(`${model} names no firepoint / firepont`);
  return toWorld(feet, yaw, transformPoint(sk.world[sk.indexOf('rifle')]!, p[0], p[1], p[2]));
}

// ---- the room ------------------------------------------------------------------------------------------------------

const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
};
/** A wall across x = `x` from z -60 to 60, 60 high, laid both ways round (whichever face a line meets). */
const wall = (x: number, n: number): WorldPoly[] => [
  { ...FLOOR, path: `worldmodel/wall${n}a`, ditype: 2, points: Float32Array.from([x, 0, -60, x, 0, 60, x, 60, 60, x, 60, -60]) },
  { ...FLOOR, path: `worldmodel/wall${n}b`, ditype: 2, points: Float32Array.from([x, 0, -60, x, 60, -60, x, 60, 60, x, 0, 60]) },
];
/**
 * The flat map; `beside`: a wall each side of a body at the origin facing -z, 3.6 off its axis (its radius 3.5, and a
 * hair); `extra`: more polygons (the refusal's panel, `across`).
 */
function map(beside = false, extra: readonly WorldPoly[] = []): SimMap {
  const polys: WorldPoly[] = [FLOOR, ...(beside ? [...wall(3.6, 0), ...wall(-3.6, 1)] : []), ...extra];
  const owners: CollisionOwner[] = polys.map((q, i) => ({ modelName: 'worldmodel', path: `${q.path}0`, first: i, count: 1 }));
  const ground = packGround(PARAMS, polys, owners);
  const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
    side, index, position: [x, 0, z], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  const slots = [0, 1, 2, 3].flatMap((i) => [slot(0, i, -400, -200 + i * 50), slot(1, i, 400, -200 + i * 50)]);
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots, respawns: [], notes: [] };
}

/** `roomEquipment.test.ts`'s records and table: the LAW HEAT, the RPG round, the back-blast. */
const round = (over: Partial<ThrowableRecord>): ThrowableRecord => ({ ...M67, ...over });
const HEAT = round({ name: 'LAW HEAT', id: 185, muzzleVelocity: 200, acceleration: 980, armingDistance: 100, impact: true, hasBackblast: true, fuse: 20, removal: 20.1, capacity: 1, explosionDamage: 20, explosionRadius: 150, impactDamage: 20, effectiveRange: 3500, maximumRange: 100000 });
const RPG = round({ ...HEAT, name: 'RPG', id: 186, muzzleVelocity: 400 });
const BACKBLAST = round({ name: 'Backblast', id: 159, muzzleVelocity: 0, fuse: 0, removal: 0.1, capacity: 1, explosionDamage: 6, explosionRadius: 70 });
const item = (name: string, id: number, extra: unknown[] = []): unknown[] => ['InternalName', [name], 'ID', [String(id)], 'Ammo_Capacity', ['1'], 'NumMags', ['1'], 'AMMO_TYPES', [[]], ...extra];
const arsenal = arsenalOf(['ZAMMO', [], 'ZWEAPON', [
  item('LAW', 145, ['SlotCost', ['2']]), item('LAW HEAT', 185), item('RPG LAUNCHER', 146, ['SlotCost', ['2']]), item('RPG', 186),
  item('Backblast', 159), item('M67', 121),
] as never]);
const kit = (...ids: number[]): Loadout => ids as unknown as Loadout;
function kits(terrorist: Loadout, seal: Loadout): SimKits {
  const r = (x: ThrowableRecord) => ({ record: x, piercing: 0, fireWait: 3, reloadAfterShot: true, reloadDelayAfterShot: 1, icon: null });
  return {
    table: {
      arsenal, records: new Map([DEFAULT_RIFLE, HELD_SIDEARM].map((x) => [x.id, x])),
      rounds: new Map([[185, r(HEAT)], [186, r(RPG)]]),
      throwables: new Map([M67, BACKBLAST].map((x) => [x.id, { record: x, piercing: x.id === 121 ? 4 : 0 }])),
    },
    map: {
      valves: new Map(), selectable: { seal: [], terrorist: [] },
      kits: { seal: [{ type: 'S', character: 's', loadout: seal }], terrorist: [{ type: 'T', character: 't', loadout: terrorist }] },
    },
  };
}
class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void { /* not used */ }
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] {
    return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[];
  }
}
const tok = (tab: number): string => `tab${tab}`.padEnd(22, '_');

/** The room's own body for its start (`startBody`), and its bound (`startRefused`): read through the class. */
type StartBody = { feet: V3; yaw: number; posture: Posture; moveRoot: number | null; peek: number; pitch?: number; rootSlack: number };
type RoomStart = { startBody(p: unknown): StartBody; startRefused(b: StartBody, from: readonly number[], placed?: boolean, admits?: unknown, walls?: boolean): 'far' | 'walled' | null };
type Flying = { kind: string; g: { pos: number[] } };

/** Player 1 (a Terrorist) far off; player 2 (a SEAL with `seal`) at the origin -- `roomEquipment.test.ts`'s `setup`. */
function setup(seal: Loadout, on: SimMap = map()) {
  const room = new Room(on, null, { now: () => 0, random: () => 0.5 }, null, kits(kit(62, 15, 121, 255, 255), seal));
  const join = (id: number): Client => {
    const c = new Client();
    room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: `P${id}`, map: 'MP99', session: tok(id) }, `10.0.0.${id}`);
    return c;
  };
  const a = join(1), b = join(2);
  room.step();
  room.player(1)!.sim.walker.place(0, 20, 700);
  room.player(2)!.sim.walker.place(0, 20, 0);
  for (let i = 0; i < 30; i++) room.step();
  /**
   * `seconds` of still commands; `ask`: a stance press on the first (`Button.Stance` with its `COMMAND_STANCE_CODES`
   * code: a stance, or the prone-pop's `pop`, which the room's mover runs as `popStance` -> `Walker.popStand`).
   */
  const drive = (seconds: number, ask: Posture | 'pop' | null = null): void => {
    for (let i = 0; i < Math.round(seconds * TICK_HZ); i++) {
      const p = room.player(2)!;
      const first = ask !== null && i === 0;
      const cmd: Command = {
        seq: p.sim.seq + 1, forward: 0, right: 0, yaw: p.sim.walker.state.yaw, pitch: 0, turn: 0,
        buttons: first ? Button.Stance : 0, stance: first ? COMMAND_STANCE_CODES.indexOf(ask!) : 0, weapon: 0,
      };
      room.binary(2, encodeCommands({ viewTick: room.tick, commands: [cmd] }));
      room.step();
    }
  };
  const send = (kind: string, from: V3, velocity: V3, seq = room.player(2)!.sim.seq): void => room.text(2, { type: 'throw', seq, kind, from, velocity });
  const flying = (): Flying[] => (room as unknown as { flying: Flying[] }).flying;
  return { room, a, b, drive, send, flying, starts: room as unknown as RoomStart };
}

/** A rocket's velocity from `from` straight ahead of a body at `yaw` (yaw 0 faces -z), as the page's `rocketLaunch` gives it. */
function ahead(record: ThrowableRecord, from: V3, yaw: number): V3 {
  const r = (yaw * Math.PI) / 180;
  return rocketLaunch(record, from, [from[0] - Math.sin(r) * 500, from[1], from[2] - Math.cos(r) * 500]).velocity;
}

const BODY = (posture: Posture, yaw = 0): StartBody => ({ feet: [0, 0, 0], yaw, posture, moveRoot: null, peek: 0, pitch: 0, rootSlack: 0 });
const MODELS: readonly Model[] = ['AT4', 'RPG7'];

describe.skipIf(!HAVE)(`LATER 2397 / 2120: the room takes the page's NEW rocket start, both launchers${HAVE ? '' : ' -- skipped: no fixtures (RUN/MP2.ZDB, MOTION_P.ZAR, READERC.ZAR)'}`, () => {
  /**
   * The lane's line: no shot the room takes from a v0.4.41 page is refused from this head's page. Every posture, launcher
   * and yaw is asked, the room's answer for the NEW start and for v0.4.41's (`oldStart`) of the same body, every pair
   * collected before the assertions, so no later pair hides behind an earlier one (the box at 674628c57b stopped at the
   * AT4's prone, yaw 0). Standing and crouched: the new start taken (null). PRONE: the original has no prone body with a
   * settled raised launcher, nor has the port since 2026-12-22 (LATER 2451): this row is an older page's or room's. There
   * a prone raised launcher's shot is refused by the room and refunded, as at v0.4.41 (measured on a real
   * GPU at both builds, PC 4, MP51, rendered, 2026-12-12); so prone the new start is asserted only NO WORSE than v0.4.41's
   * (never v0.4.41's taken and the new refused), and each prone pair is logged.
   */
  function pairs(beside: boolean, yaws: readonly number[]) {
    const room = new Room(map(beside), null, { now: () => 0, random: () => 0.5 }, null, null) as unknown as RoomStart;
    const out: { model: Model; posture: Posture; yaw: number; old: string | null; now: string | null }[] = [];
    for (const posture of ['stand', 'crouch', 'prone'] as const) {
      const sk = raisedPose(posture);
      for (const model of MODELS) {
        for (const yaw of yaws) {
          const old = room.startRefused(BODY(posture, yaw), oldStart(sk, model, [0, 0, 0], yaw), false, undefined, true);
          const now = room.startRefused(BODY(posture, yaw), newStart(sk, model, [0, 0, 0], yaw), false, undefined, true);
          out.push({ model, posture, yaw, old, now });
        }
      }
    }
    return out;
  }
  function judge(label: string, all: ReturnType<typeof pairs>): void {
    const line = (q: (typeof all)[number]): string => `${q.model} ${q.posture} yaw ${q.yaw}: old=${q.old ?? 'null'} new=${q.now ?? 'null'}`;
    console.log(`LATER 2397 ${label}, prone (LATER 2451's state): ${all.filter((q) => q.posture === 'prone').map(line).join('; ')}`);
    expect(all.filter((q) => q.posture !== 'prone' && q.now !== null).map(line), 'standing and crouched: the new start taken').toEqual([]);
    expect(all.filter((q) => q.posture === 'prone' && q.old === null && q.now !== null).map(line), 'prone: the new start no worse than v0.4.41\'s').toEqual([]);
  }

  it('standing, crouched and prone, at four yaws, both launchers: standing and crouched the new start is taken; prone it is refused only where v0.4.41\'s is (each prone pair logged)', () => {
    judge('the open room', pairs(false, [0, 90, 180, 270]));
  });

  it('beside a wall each side (3.6 off the body\'s axis), standing, crouched and prone, both launchers: standing and crouched the new start is not walled; prone it is refused only where v0.4.41\'s is', () => {
    judge('beside the walls', pairs(true, [0]));
  });

  it('crouched (the settled raise), the room\'s own body: both rockets fly from the new start, their back-blast laid there, a rocket sent ahead of its command too', () => {
    for (const [model, launcher, rnd, record, name] of [['AT4', 145, 185, HEAT, 'LAW'], ['RPG7', 146, 186, RPG, 'RPG LAUNCHER']] as const) {
      const s = setup(kit(62, 15, launcher, rnd, rnd));
      s.send(name, [0, 0, 0], [0, 0, 0]);                                // the raise (`room.ts` `raiseLauncher`)
      s.drive(launcherRaiseSeconds(0) + 0.05);
      const p = s.room.player(2)!;
      const body = s.starts.startBody(p);
      const from = newStart(raisedPose(body.posture), model, body.feet, body.yaw);
      const reach = Math.hypot(...[0, 1, 2].map((k) => from[k]! - body.feet[k]!));
      expect(reach, `${model}: a start on the body`).toBeLessThan(START_REACH_PLACEHOLDER + 25);
      s.send(record.name, from, ahead(record, from, body.yaw));
      expect(s.a.of('grenade'), `${model}: taken`).toEqual([expect.objectContaining({ id: 2, kind: record.name, from })]);
      const blast = s.flying().find((f) => f.kind === 'Backblast');
      expect(blast, `${model}: its back-blast`).toBeDefined();
      for (let k = 0; k < 3; k++) expect(blast!.g.pos[k]!, `${model}: the back-blast at the new start [${k}]`).toBeCloseTo(from[k]!, 6);
      // A second round, sent ahead of its command as the page sends it (LATER 501): judged once its command runs, on the
      // present body -- the same start, taken (the two-round kit; the room's wait first: 215 / 275 ticks).
      s.drive(5);
      const ahead2 = s.room.player(2)!.sim.seq + 1;
      s.send(record.name, from, ahead(record, from, body.yaw), ahead2);
      expect(s.a.of('grenade'), `${model}: not before its command`).toHaveLength(1);
      s.drive(1 / TICK_HZ);
      expect(s.a.of('grenade'), `${model}: the late command's rocket taken`).toHaveLength(2);
    }
  });

  it('an OLD page (v0.4.41: the model on the rifle prop, the RPG-7 from its `firepont`) against the same room: taken standing and crouched at four yaws; its prone answers logged, not asserted', () => {
    const room = new Room(map(), null, { now: () => 0, random: () => 0.5 }, null, null) as unknown as RoomStart;
    const refused: string[] = [], prone: string[] = [];
    for (const posture of ['stand', 'crouch', 'prone'] as const) {
      const sk = raisedPose(posture);
      for (const model of MODELS) {
        for (const yaw of [0, 90, 180, 270]) {
          const why = room.startRefused(BODY(posture, yaw), oldStart(sk, model, [0, 0, 0], yaw), false, undefined, true);
          if (posture === 'prone') prone.push(`old ${model} yaw ${yaw}: ${why ?? 'null'}`);
          else if (why !== null) refused.push(`old ${model} ${posture} yaw ${yaw}: ${why}`);
        }
      }
    }
    console.log(`LATER 2397 v0.4.41's start of a prone body (LATER 2451's state): ${prone.join('; ')}`);
    expect(refused).toEqual([]);
  });

  /**
   * LATER 2451 (research 215 s8.5): with the launcher up no press leaves the room's body prone or standing. The prone request
   * (`Button.Stance`, the prone code) is refused, and so the prone-pop behind it finds no drop to stand from; the shot is the
   * crouched body's, taken.
   */
  it.each([
    ['AT4', 'prone', 145, 185, HEAT, 'LAW'], ['RPG7', 'prone', 146, 186, RPG, 'RPG LAUNCHER'],
    ['AT4', 'pop', 145, 185, HEAT, 'LAW'], ['RPG7', 'pop', 146, 186, RPG, 'RPG LAUNCHER'],
  ] as [Model, 'prone' | 'pop', number, number, ThrowableRecord, string][])(
    '%s, the %s press under the raised launcher: the room\'s own body stays crouched and its shot is taken',
    (model, press, launcher, rnd, record, name) => {
      const s = setup(kit(62, 15, launcher, rnd, rnd));
      s.send(name, [0, 0, 0], [0, 0, 0]);                              // the raise (`room.ts` `raiseLauncher`)
      s.drive(launcherRaiseSeconds(0) + 0.05);
      if (press === 'prone') s.drive(3, 'prone');
      else { s.drive(0.1, 'prone'); s.drive(3, 'pop'); }
      const p = s.room.player(2)!, body = s.starts.startBody(p);
      expect(body.posture).toBe('crouch');
      expect(p.held, 'the launcher still up').toBe(launcher);
      const from = newStart(raisedPose(body.posture), model, body.feet, body.yaw), stale = s.b.of('stale').length;
      s.send(record.name, from, ahead(record, from, body.yaw), p.sim.seq);
      expect(s.a.of('grenade')).toEqual([expect.objectContaining({ id: 2, kind: record.name, from })]);
      expect(s.b.of('stale').length, 'not told stale').toBe(stale);
    },
  );
});

// ---- the refusal (the second reader's finding 2 on 3afa8e4c0c) --------------------------------------------------------

/** Both launchers: the model, the launcher's id, its round's id and record, the name the raise's `throw` sends. */
const LAUNCHERS: [Model, number, number, ThrowableRecord, string][] = [['AT4', 145, 185, HEAT, 'LAW'], ['RPG7', 146, 186, RPG, 'RPG LAUNCHER']];

/** The room's own crouched raised body (the case at `:228`'s steps) on `on`, and the launcher's NEW start from it. */
function raisedOn(model: Model, launcher: number, rnd: number, name: string, on: SimMap) {
  const s = setup(kit(62, 15, launcher, rnd, rnd), on);
  s.send(name, [0, 0, 0], [0, 0, 0]);                                    // the raise (`room.ts` `raiseLauncher`)
  s.drive(launcherRaiseSeconds(0) + 0.05);
  const body = s.starts.startBody(s.room.player(2)!);
  return { s, body, from: newStart(raisedPose(body.posture), model, body.feet, body.yaw) };
}

/**
 * A square panel standing ACROSS the line from `head` to `to`, at its middle, square to it (a wall between the body's head
 * and the start), laid both ways round as `wall`. Off-centre by (0.3, 0.17) of its own axes, so the line meets it inside a
 * face and on no diagonal; half a side of 2, or a quarter of the line where that is shorter (never under 1).
 */
function across(head: readonly number[], to: readonly number[], n: number): WorldPoly[] {
  const d = [0, 1, 2].map((k) => to[k]! - head[k]!), len = Math.hypot(d[0]!, d[1]!, d[2]!);
  const u = d.map((v) => v / len);
  // a horizontal side (u x up), then the third axis (side x u)
  const side0 = [-u[2]!, 0, u[0]!], sl = Math.hypot(side0[0]!, side0[2]!);
  const s1 = side0.map((v) => v / sl);
  const s2 = [s1[1]! * u[2]! - s1[2]! * u[1]!, s1[2]! * u[0]! - s1[0]! * u[2]!, s1[0]! * u[1]! - s1[1]! * u[0]!];
  const h = Math.max(1, Math.min(2, len / 4));
  const c = [0, 1, 2].map((k) => head[k]! + d[k]! / 2 + 0.3 * s1[k]! + 0.17 * s2[k]!);
  const at = (a: number, b: number): number[] => [0, 1, 2].map((k) => c[k]! + a * h * s1[k]! + b * h * s2[k]!);
  const ring = [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
  return [
    { ...FLOOR, path: `worldmodel/panel${n}a`, ditype: 2, points: Float32Array.from(ring.flat()) },
    { ...FLOOR, path: `worldmodel/panel${n}b`, ditype: 2, points: Float32Array.from([...ring].reverse().flat()) },
  ];
}

/**
 * LATER 2397 / LATER 2120 (the second reader's finding 2 on 3afa8e4c0c): the room REFUSES the launcher's NEW start a wall
 * stands before, through its throw entry point -- `room.ts` `launchRocket` (:11272), its bound `startRefused` (:7578;
 * `startWalled`, `../../viewer/src/net/startLine.ts` :58, the head's line and the axis's) at :11302, refused at :11303
 * `told(\`start ${start}\`)`, before the round is spent (`ring.fire()`, :11308), the wait laid (`rocketWaitUntil`, :11310)
 * or anything flown or broadcast (:11312-11321). The notice the page's refund needs is `told`'s (:11283-11286): `{ type:
 * 'stale', request: 'throw', seq }` to the thrower alone (`send(p.id, ..)`, `../../viewer/src/net/protocol.ts` :2077);
 * the page takes it at `../../viewer/src/netPage.ts` :3301 (`throwWire.stale`), `../../viewer/src/net/throwWire.ts`
 * :74-78 hands the throw's journal shot to `staleThrow`, `../../viewer/src/matchThrow.ts` :1012-1016 to
 * `RocketLauncher.refund` (`../../viewer/src/rocket.ts` :251: the round and the wait put back). The wall: a panel across
 * the line from the room's own LEVEL head (`startLines`, as `startRefused` measures it) to the new start, laid in a second
 * room that runs the same commands; the body is the same in both (asserted), and the open room TAKES the same throw, so
 * the wall alone refuses it.
 */
describe.skipIf(!HAVE)(`LATER 2397 / 2120: the room refuses the NEW rocket start a wall stands before, both launchers${HAVE ? '' : ' -- skipped: no fixtures (RUN/MP2.ZDB, MOTION_P.ZAR, READERC.ZAR)'}`, () => {
  it.each(LAUNCHERS)('%s: a wall across the line from the head to the new start -- refused (start walled): no rocket, no back-blast, the round and the wait kept, the thrower told stale', (model, launcher, rnd, record, name) => {
    // The open room: the start is the bound's own null, and the throw is taken there.
    const openMap = map();
    const open = raisedOn(model, launcher, rnd, name, openMap);
    expect(open.s.starts.startRefused(open.body, open.from, false, undefined, true), `${model}: open, not refused`).toBeNull();
    const { head } = startLines(openMap.grid, open.body as unknown as Parameters<typeof startLines>[1]);
    expect(Math.hypot(...[0, 1, 2].map((k) => open.from[k]! - head[k]!)), `${model}: a line to stand a panel across`).toBeGreaterThan(2);
    open.s.send(record.name, open.from, ahead(record, open.from, open.body.yaw));
    expect(open.s.a.of('grenade'), `${model}: taken in the open room`).toHaveLength(1);

    // The walled room: the same commands, the same body, the same start -- a panel across its line from the head.
    const shut = raisedOn(model, launcher, rnd, name, map(false, across(head, open.from, 0)));
    expect(shut.body.feet, `${model}: the panel moved no body`).toEqual(open.body.feet);
    expect(shut.body.yaw).toBe(open.body.yaw);
    expect(shut.body.posture).toBe(open.body.posture);
    expect(shut.from).toEqual(open.from);
    expect(shut.s.starts.startRefused(shut.body, shut.from, false, undefined, true), `${model}: the bound's answer`).toBe('walled');

    const p = shut.s.room.player(2)!;
    const ring = p.rounds.ring(rnd)!;
    const rounds = ring.rounds(), wait = p.rocketWaitUntil, seq = p.sim.seq;
    expect(rounds, `${model}: a round to spend`).toBeGreaterThan(0);
    const staleBefore = shut.s.b.of('stale').length;
    shut.s.send(record.name, shut.from, ahead(record, shut.from, shut.body.yaw), seq);
    shut.s.drive(1 / TICK_HZ);                                         // a frame on: nothing laid late either
    expect(shut.s.a.of('grenade'), `${model}: no rocket broadcast`).toEqual([]);
    expect(shut.s.b.of('grenade'), `${model}: none to the thrower`).toEqual([]);
    expect(shut.s.flying().filter((f) => f.kind === record.name || f.kind === 'Backblast'), `${model}: no rocket, no back-blast`).toEqual([]);
    expect(ring.rounds(), `${model}: the round not spent`).toBe(rounds);
    expect(p.rocketWaitUntil, `${model}: the wait not laid`).toBe(wait);
    expect(shut.s.b.of('stale').slice(staleBefore), `${model}: the thrower told, for its refund`).toEqual([{ type: 'stale', request: 'throw', seq }]);
    expect(shut.s.a.of('stale'), `${model}: no one else told`).toEqual([]);
  });
});
