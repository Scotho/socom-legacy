import {
  DEFAULT_RIFLE, HELD_SIDEARM, ITEM, M67, arsenalOf, type CollisionOwner, type GridParams, type Loadout, type SpawnSlot, type ThrowableRecord,
  type WeaponRecord, type WorldPoly,
} from '@s2u/scene';
import {
  cameraLook, centreClaim, encodeCommands, EYE_HEIGHT, faceToward, groundGrid, launcherRaiseSeconds, packGround, PROTOCOL_VERSION, TICK_HZ,
  type Command, type ServerEvent, type SimKits, type SimMap,
} from '../../../viewer/src/sim';
import { simSkeletonsFromBytes } from '../../../viewer/src/simMap';
import { fixture } from '../../../archive/test/fixtures';
import { Room, type Conn } from '../../src/room';
import { originalSeating } from './originalSeating';

/**
 * LATER 1915 (the damage board counts trigger shots; PRODUCT TRACK, part of `DAMAGE_REPORT_ADAPTATION` -- a browser
 * adaptation with no original): real fights through the room's own fire, launch and blast paths, for the guard
 * (`roomDamageReportShotGuard.test.ts`: nothing the game does changes) and the shot cases (`roomDamageReportShotHits.test.ts`).
 * The synthetic flat floor and hand-built kit table of `roomDamage.test.ts` (no game data): players 1 (T), 2 (S), 3 (S),
 * 4 (T) -- the original's join rule, forced (`originalSeating`; the port's own ties to the Terrorists,
 * JOIN_TIE_SIDE_ADAPTATION) -- each side's kit, the combat report on (it changes nothing the room does), a seeded draw.
 */

type V3 = [number, number, number];
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),
};
function map(): SimMap {
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
  const ground = packGround(PARAMS, [FLOOR], owners);
  const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
    side, index, position: [x, 0, z], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  const slots = [0, 1, 2, 3].flatMap((i) => [slot(0, i, -400, -200 + i * 50), slot(1, i, 400, -200 + i * 50)]);
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots, respawns: [], notes: [] };
}

export const kit = (...ids: number[]): Loadout => ids as unknown as Loadout;
const rec = (over: Partial<WeaponRecord>): WeaponRecord => ({ ...DEFAULT_RIFLE, fireModes: [1], maxFireMode: 1, ...over });
/** `roomDamage.test.ts`'s synthetic shotgun: 2.45 a pellet, four rays a shell. */
export const SHOTGUN = rec({ name: '870', id: 84, fireWait: 0.75, magazine: 8, mags: 5, reloadAfterShot: true, reloadDelay: 1, pellets: 4, impactDamage: 2.45, damageModifier: 0, effectiveRange: 41, maximumRange: 84, piercing: 6.03 });
const round = (over: Partial<ThrowableRecord>): ThrowableRecord => ({ ...M67, ...over });
/** `roomDamage.test.ts`'s LAW HEAT: a direct hit of 1.85 x 14 = 25.9 (25 through the packet), armed at 100 u. */
export const HEAT = round({ name: 'LAW HEAT', id: 185, muzzleVelocity: 200, acceleration: 980, armingDistance: 100, impact: true, hasBackblast: true, fuse: 20, removal: 20.1, capacity: 1, explosionDamage: 20, explosionRadius: 150, impactDamage: 1.85, damageModifier: 0, effectiveRange: 3500, maximumRange: 100000 });
const BACKBLAST = round({ name: 'Backblast', id: ITEM.BACKBLAST, muzzleVelocity: 0, fuse: 0, removal: 0.1, capacity: 1, explosionDamage: 6, explosionRadius: 70 });
const item = (name: string, id: number, extra: unknown[] = []): unknown[] => ['InternalName', [name], 'ID', [String(id)], 'Ammo_Capacity', ['1'], 'NumMags', ['1'], 'AMMO_TYPES', [[]], ...extra];
const arsenal = arsenalOf(['ZAMMO', [], 'ZWEAPON', [
  item('LAW', ITEM.LAW, ['SlotCost', ['2']]), item('LAW HEAT', 185), item('Backblast', ITEM.BACKBLAST), item('M67', 121),
] as never]);
/** The M4A1, the Mark 23, the LAW and its round, an M67. */
export const KIT = kit(DEFAULT_RIFLE.id, 15, ITEM.LAW, 185, 121);
export const SHOTGUN_KIT = kit(84, 15, 255, 255, 255);
function kits(terrorist: Loadout, seal: Loadout): SimKits {
  return {
    table: {
      arsenal, records: new Map([DEFAULT_RIFLE, HELD_SIDEARM, SHOTGUN].map((x) => [x.id, x])),
      rounds: new Map([[185, { record: HEAT, piercing: 0, fireWait: 3, reloadAfterShot: true, reloadDelayAfterShot: 1, icon: null }]]),
      throwables: new Map([M67, BACKBLAST].map((x) => [x.id, { record: x, piercing: x.id === 121 ? 4 : 0 }])),
    },
    map: {
      valves: new Map(), selectable: { seal: [], terrorist: [] },
      kits: { seal: [{ type: 'S', character: 's', loadout: seal }], terrorist: [{ type: 'T', character: 't', loadout: terrorist }] },
    },
  };
}

export class Client implements Conn {
  readonly events: ServerEvent[] = [];
  readonly frames: string[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') { this.frames.push(frame); this.events.push(JSON.parse(frame) as ServerEvent); } }
  close(): void { /* not used */ }
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] {
    return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[];
  }
}

const tok = (tab: number): string => `tab${tab}`.padEnd(22, '_');

const MP2 = fixture('RUN/MP2.ZDB'), READERC = fixture('RUN/READERC.ZAR'), PACK = fixture('RUN/MOTION_P.ZAR');
/** The committed fixtures' MP2 skeletons (`test-fixtures/RUN`), for the bone boxes (BONE-BOXES); absent: the capsules alone. */
export const BONES_ABSENT = !(MP2 && READERC && PACK);
let bones: ReturnType<typeof simSkeletonsFromBytes> | null = null;
const skeletons = (): ReturnType<typeof simSkeletonsFromBytes> => (bones ??= simSkeletonsFromBytes(MP2!, READERC!, PACK!));

/** A fight's room: players 1-n at `at` (feet on the floor), the terrorists' and the seals' kits, a seeded draw. */
export function fight(at: readonly V3[], terrorist: Loadout = KIT, seal: Loadout = KIT, opts: { rules?: 'classic' | 'respawn'; bones?: boolean } = {}) {
  let seed = 1;
  const random = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const { bones: boxes, ...rest } = opts;
  const room = new Room(map(), null, { now: () => 0, random, combatReport: true, ...rest }, boxes ? skeletons() : null, kits(terrorist, seal));
  const sides = originalSeating(at.length);                     // the original's join rule, forced (JOIN_TIE_SIDE_ADAPTATION)
  const cs = at.map((_, i) => {
    const c = new Client();
    room.hello(i + 1, c, { type: 'hello', version: PROTOCOL_VERSION, name: `P${i + 1}`, map: 'MP99', session: tok(i + 1) }, `10.0.0.${i + 1}`, { side: sides[i] });
    return c;
  });
  room.step();
  at.forEach((p, i) => room.player(i + 1)!.sim.walker.place(p[0], p[1] + 20, p[2]));
  for (let i = 0; i < 30; i++) room.step();
  const look = new Map<number, { yaw: number; pitch: number }>();
  const feet = (id: number): V3 => { const w = room.player(id)!.sim.walker.state; return [w.x, w.y, w.z]; };
  const eye = (id: number): V3 => { const f = feet(id); return [f[0], f[1] + EYE_HEIGHT, f[2]]; };
  const drive = (id: number, seconds: number): void => {
    for (let i = 0; i < Math.max(1, Math.round(seconds * TICK_HZ)); i++) {
      const p = room.player(id)!;
      const l = look.get(id) ?? { yaw: p.sim.walker.state.yaw, pitch: 0 };
      const cmd: Command = { seq: p.sim.seq + 1, forward: 0, right: 0, yaw: l.yaw, pitch: l.pitch, turn: 0, buttons: 0, stance: 0, weapon: 0 };
      room.binary(id, encodeCommands({ viewTick: room.tick, commands: [cmd] }));
      room.step();
    }
  };
  const run = (seconds: number): void => { for (let i = 0; i < Math.round(seconds * TICK_HZ); i++) room.step(); };
  const face = (id: number, point: V3): void => {
    look.set(id, faceToward({ feet: feet(id), posture: room.player(id)!.sim.walker.posture }, point));
    room.player(id)!.sim.allowSnap();
    drive(id, 0.5);
  };
  /** The body at `yaw` (degrees; yaw 0 faces -z, -90 faces +x). */
  const turn = (id: number, yaw: number): void => { look.set(id, { yaw, pitch: 0 }); room.player(id)!.sim.allowSnap(); drive(id, 0.5); };
  /** `id`'s round at its last command, down the cone's centre to `point` (`n` rays at the one command: a volley). */
  const shoot = (id: number, point: V3, n = 1): void => {
    const p = room.player(id)!, seq = p.sim.seq, f = p.cone.frame(seq)!;
    const { eye: e } = cameraLook(f);
    const c = centreClaim(f, [f.feet[0], f.feet[1] + EYE_HEIGHT, f.feet[2]], Math.hypot(point[0] - e[0], point[1] - e[1], point[2] - e[2]));
    for (let i = 0; i < n; i++) room.text(id, { type: 'fire', seq, from: c.from, dir: c.dir, eye: c.eye, aim: c.aim, weapon: 0, viewTick: room.tick });
    drive(id, 1 / TICK_HZ);
  };
  const send = (id: number, kind: string, from: V3, velocity: V3): void => room.text(id, { type: 'throw', seq: room.player(id)!.sim.seq, kind, from, velocity });
  /** The LAW raised and past its raise. */
  const raise = (id: number, yaw?: number): void => {
    if (yaw !== undefined) look.set(id, { yaw, pitch: 0 });
    drive(id, 0.1);
    send(id, 'LAW', eye(id), [0, 0, 0]);
    drive(id, launcherRaiseSeconds(0) + 0.05);
  };
  /** The LAW HEAT from the eye toward `to` at its muzzle velocity. */
  const rocket = (id: number, to: V3, from: V3 = eye(id)): void => {
    const d: V3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]], l = Math.hypot(...d);
    send(id, 'LAW HEAT', from, [d[0] / l * 200, d[1] / l * 200, d[2] / l * 200]);
  };
  /** An M67 let go at rest at `id`'s feet. */
  const drop = (id: number): void => send(id, 'M67', [feet(id)[0], feet(id)[1] + 15.4, feet(id)[2]], [0, 0, 0]);
  const applied = (c: Client, request?: string) => c.of('combat').filter((e) => e.status === 'applied' && (request === undefined || e.request === request));
  /** The room's round book (`damageRound`): victim -> attacker -> its tally, as the room holds it. */
  const book = (): Map<number, Map<number, { hits: number; health: number; shots: unknown[] }>> =>
    (room as unknown as { damageRound: Map<number, Map<number, { hits: number; health: number; shots: unknown[] }>> }).damageRound;
  /** Each player's round report as `reportRoundDamage` sends it, by id (the raw JSON frames). */
  const reports = (): Map<number, Extract<ServerEvent, { type: 'damageReport' }>> => {
    const before = cs.map((c) => c.frames.length);
    (room as unknown as { reportRoundDamage(): void }).reportRoundDamage();
    const out = new Map<number, Extract<ServerEvent, { type: 'damageReport' }>>();
    cs.forEach((c, i) => {
      for (const f of c.frames.slice(before[i])) {
        const ev = JSON.parse(f) as ServerEvent;
        if (ev.type === 'damageReport') out.set(i + 1, ev);
      }
    });
    return out;
  };
  return { room, c: cs, feet, eye, drive, run, face, turn, shoot, send, raise, rocket, drop, applied, book, reports };
}
export type Fight = ReturnType<typeof fight>;
