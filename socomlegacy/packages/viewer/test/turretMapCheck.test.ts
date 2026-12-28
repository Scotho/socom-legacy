import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import { itemClass, type ThrowableRecord, type TurretPlacement } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { Room, type Conn } from '../../match/src/room';
import { forkSimMap } from '../../match/src/server';
import {
  decodeSnapshot, encodeCommands, freshHealth, loadKitSource, muzzleAt, PROTOCOL_VERSION, shortTurn, simKitsFromBytes, simMapFromBytes, TICK_HZ,
  type ClientEvent, type Command, type KitSource, type ServerEvent, type SimMap,
} from '../src/sim';
import { clampAim, gunLine } from '../src/net/emplacement';
import { MAPS_WITHOUT_TURRETS, RETAIL_MAPS, TURRET_CENSUS, censusByMap, type TurretCensusRow } from './turretCensus';

/**
 * Validation lock for every manual turret (research 215 section 2, research 177 section 3). The census shape holds
 * with no disc. Each map archive this host can read -- the fixtures, `public/maps`, or `SOCOM_DISC` -- is checked
 * against that census, then each of its turrets is mounted, aimed, fired, and released in a two-client room (the
 * offline match's room). A map with no archive is skipped, and the skip says so.
 */

const WEB = resolve(import.meta.dirname, '../../..');
const READERC = fixture('RUN/READERC.ZAR');
const ZWEAPON = fixture('RUN/ZWEAPON.ZAR');
const KITS_DIR = process.env.S2U_TEST_FIXTURES ? resolve(process.env.S2U_TEST_FIXTURES) : resolve(WEB, 'test-fixtures');
const ABSENT = 'no RUN/<map>.ZDB in the fixtures, public/maps or SOCOM_DISC';

type V3 = [number, number, number];

/** The map archive, wherever this host keeps it. The fixtures win, then the served tree, then the disc. */
function mapBytes(stem: string): Uint8Array | null {
  const fromFixture = fixture(`RUN/${stem}.ZDB`);
  if (fromFixture) return fromFixture;
  const disc = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT, 'game/disc') : '';
  for (const path of [resolve(WEB, 'public/maps', 'RUN', `${stem}.ZDB`), disc ? resolve(disc, 'RUN', `${stem}.ZDB`) : '']) {
    if (path && existsSync(path)) return new Uint8Array(readFileSync(path));
  }
  return null;
}

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  readonly frames: Uint8Array[] = [];
  send(frame: Uint8Array | string): void {
    if (typeof frame !== 'string') { this.frames.push(frame); return; }
    this.events.push(JSON.parse(frame) as ServerEvent);
  }
  close(): void {}
  last() { return decodeSnapshot(this.frames[this.frames.length - 1]!); }
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] {
    return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[];
  }
}

function openRoom(bytes: Uint8Array, stem: string, kits: KitSource): { room: Room; clients: Map<number, Client>; step: (n?: number) => void; aim: (id: number, yaw: number, pitch: number) => void } {
  const map = forkSimMap(simMapFromBytes(bytes, `RUN/${stem}.ZDB`, kits));
  let now = 0;
  const room = new Room(map, null, { now: () => now, random: () => 0.5, launchCountdownS: 0, roundSeconds: 180 }, null, simKitsFromBytes(kits, bytes));
  const clients = new Map<number, Client>();
  const aimAt = new Map<number, { yaw: number; pitch: number }>();
  for (const id of [1, 2]) {
    const c = new Client();
    clients.set(id, c);
    room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: '', map: stem }, `10.0.0.${id}`, {});
  }
  const step = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      for (const id of clients.keys()) {
        const p = room.player(id);
        if (!p) continue;
        const look = aimAt.get(id);
        const c: Command = {
          seq: p.sim.seq + 1, forward: 0, right: 0, yaw: look?.yaw ?? p.sim.walker.state.yaw, pitch: look?.pitch ?? 0,
          turn: 0, buttons: 0, stance: 0, weapon: 0,
        };
        room.binary(id, encodeCommands({ viewTick: room.tick, commands: [c] }));
      }
      now += 1000 / TICK_HZ;
      room.step();
    }
  };
  room.step();
  return {
    room, clients, step,
    aim(id, yaw, pitch) {
      aimAt.set(id, { yaw, pitch });
      room.player(id)!.sim.allowSnap();
    },
  };
}

/** Behind the gun on its line, `dist` out, at the root's height. The facing is the body's yaw (0 down -z). */
function behind(origin: readonly number[], facing: number, dist: number): V3 {
  const a = (facing * Math.PI) / 180;
  return [origin[0]! + dist * Math.sin(a), origin[1]!, origin[2]! + dist * Math.cos(a)];
}

/** The held line crosses a standing body: within 4 of its feet in the plan, and between the hips and the head. */
function rayMeetsBody(from: readonly number[], dir: readonly number[], feet: readonly number[]): boolean {
  const dh = dir[0]! * dir[0]! + dir[2]! * dir[2]!;
  if (dh < 1e-6) return false;
  const t = ((feet[0]! - from[0]!) * dir[0]! + (feet[2]! - from[2]!) * dir[2]!) / dh;
  if (t < 2 || t > 600) return false;
  const px = from[0]! + dir[0]! * t, py = from[1]! + dir[1]! * t, pz = from[2]! + dir[2]! * t;
  return Math.hypot(px - feet[0]!, pz - feet[2]!) < 4 && py > feet[1]! + 3 && py < feet[1]! + 18;
}

/** In front of the gun, `dist` out along a level aim at `yaw`. Yaw 0 looks down -z (`gunLine`). */
function ahead(origin: readonly number[], yaw: number, dist: number): V3 {
  const dir = gunLine(yaw, 0);
  return [origin[0]! + dir[0]! * dist, origin[1]!, origin[2]! + dir[2]! * dist];
}

/** Where a round is aimed on a standing body: above the feet, inside the hips-to-head span `rayMeetsBody` accepts. */
const CHEST = 11;
/**
 * Stands in front of the gun. A high mount's level line at 96 never meets the body on the ground under it; the hits
 * sit further out, inside the gun's own depression. The nearer band is tried before the long one.
 */
const STANDS = [150, 120, 100, 80, 180, 220, 260, 320, 400, 480, 560];
/** An MGL is a few shots, not a sweep: the arc is scored in vacuum and only the best pitch at a stand is fired. */
const ARC_ATTEMPTS = 3;

/** The round an MGL placement launches, as the room's `turretLaunched`: class 230's projectile record, or null. */
function launcherRound(kits: KitSource, weapon: string): ThrowableRecord | null {
  const item = kits.table.arsenal.byName.get(weapon);
  if (!item || itemClass(item.id) !== 'turret2') return null;
  return kits.table.rounds.get(item.id)?.record ?? null;
}

/**
 * Yaw and pitch (degrees) that put `point` on the muzzle line. The muzzle moves with the aim, so the aim is iterated.
 * This is the look the body would need; it is not yet held to the placement's limits.
 */
function lookAt(live: TurretPlacement, point: V3): { yaw: number; pitch: number } | null {
  let yaw = live.facing, pitch = 0;
  for (let i = 0; i < 6; i++) {
    const muzzle = muzzleAt(live, yaw, pitch);
    const dx = point[0]! - muzzle[0], dy = point[1]! - muzzle[1], dz = point[2]! - muzzle[2];
    const horiz = Math.hypot(dx, dz);
    if (horiz < 1) return null;
    yaw = Math.atan2(-dx, -dz) * 180 / Math.PI;
    pitch = Math.atan2(dy, horiz) * 180 / Math.PI;
  }
  return { yaw, pitch };
}

/** `lookAt` when `clampAim` keeps both axes. Null when the point sits outside this gun's own limits. */
function aimAtPoint(live: TurretPlacement, point: V3): { yaw: number; pitch: number; muzzle: V3; dir: V3 } | null {
  const look = lookAt(live, point);
  if (!look) return null;
  const held = clampAim(live, look.yaw, look.pitch);
  if (Math.abs(shortTurn(held.yaw, look.yaw)) > 1 || Math.abs(held.pitch - look.pitch) > 1) return null;
  const muzzle = muzzleAt(live, held.yaw, held.pitch);
  const dir = gunLine(held.yaw, held.pitch);
  return { yaw: held.yaw, pitch: held.pitch, muzzle, dir };
}

/** Low and high pitches (degrees, up positive) whose vacuum arc passes through `point`. `gravity` pulls down. */
function loftPitches(muzzle: V3, point: V3, speed: number, gravity: number): number[] {
  const dx = point[0]! - muzzle[0], dy = point[1]! - muzzle[1], dz = point[2]! - muzzle[2];
  const d = Math.hypot(dx, dz);
  if (d < 1 || speed < 1 || gravity <= 0) return [];
  const v2 = speed * speed;
  const disc = v2 * v2 - gravity * (gravity * d * d + 2 * dy * v2);
  if (disc < 0) return [];
  const root = Math.sqrt(disc), gd = gravity * d;
  return [Math.atan((v2 - root) / gd), Math.atan((v2 + root) / gd)].map((r) => r * 180 / Math.PI);
}

/**
 * How close the vacuum arc comes to the body after the round has armed: the chest, or the ground at the feet when the
 * arc meets it. A grenade detonates on impact, so a landing inside the blast radius is a hit even though the line misses.
 */
function arcGap(muzzle: V3, yaw: number, pitch: number, round: ThrowableRecord, feet: V3): number {
  const dir = gunLine(yaw, pitch);
  const vx = dir[0] * round.muzzleVelocity, vy = dir[1] * round.muzzleVelocity, vz = dir[2] * round.muzzleVelocity;
  const arm = round.armingDistance ?? 0;
  let best = Infinity, traveled = 0, prev = muzzle;
  const limit = Math.min(round.fuse > 0 ? round.fuse : 6, 6);
  for (let t = 0.05; t <= limit; t += 0.05) {
    const p: V3 = [muzzle[0] + vx * t, muzzle[1] + vy * t - 0.5 * round.gravity * t * t, muzzle[2] + vz * t];
    traveled += Math.hypot(p[0] - prev[0], p[1] - prev[1], p[2] - prev[2]);
    prev = p;
    if (traveled < arm) continue;
    const gap = Math.hypot(p[0] - feet[0], p[1] - (feet[1] + CHEST), p[2] - feet[2]);
    if (gap < best) best = gap;
    if (p[1] <= feet[1] + 1) {
      const ground = Math.hypot(p[0] - feet[0], p[2] - feet[2]);
      if (ground < best) best = ground;
      break;
    }
  }
  return best;
}

/**
 * One placement in the room: it is the census row, a player behind it mounts and dismounts, the aim stops at its
 * limits, a round leaves and reaches the other client, and that round hurts an enemy stood on ground the gun can
 * actually aim at. The dismount sync runs after the damage search, including when no stand was hit.
 */
function checkTurret(sim: SimMap, bytes: Uint8Array, stem: string, kits: KitSource, row: TurretCensusRow): void {
  const placed = sim.turrets ?? [];
  expect(placed.map((t) => t.name), `${stem} placement order`).toEqual(TURRET_CENSUS.filter((r) => r.map === stem).map((r) => r.name));
  const t = placed.find((p) => p.name === row.name);
  expect(t, `${row.name} placed`).toBeTruthy();
  expect(t!.id).toBe(row.id);
  expect(t!.root).toBe(`worldmodel/${row.name}`);
  expect(t!.weapon).toBe(row.weapon);
  expect(t!.ammoInit).toBe(row.ammo);
  expect(t!.mountRange).toBe(row.range);
  expect(t!.def.manual, `${row.name} is a manual turret (research 215 section 2)`).toBe(true);
  expect(t!.def.limitsDeg.yaw).toEqual([...row.yaw]);
  expect(t!.def.limitsDeg.pitch).toEqual([...row.pitch]);
  expect(t!.parts.turret.length).toBeGreaterThan(0);
  expect(t!.parts.gun.startsWith(t!.parts.turret)).toBe(true);
  expect(t!.parts.firepoint.startsWith(t!.parts.gun)).toBe(true);
  t!.origin.forEach((v, i) => expect(v, `${row.name} origin ${i}`).toBeCloseTo(row.origin[i]!, 2));

  const { room, clients, step, aim } = openRoom(bytes, stem, kits);
  const live = room.map.turrets!.find((p) => p.name === row.name)!;
  const other = room.player(2)!;
  expect(other.team).not.toBe(room.player(1)!.team);
  other.sim.walker.place(live.origin[0] + 500, live.origin[1], live.origin[2] + 500);

  let feet: V3 = [0, 0, 0];
  let mounted = false;
  for (const dist of [6, 10, 14]) {
    const at = behind(live.origin, live.facing, dist);
    const p = room.player(1)!;
    p.sim.walker.place(at[0], at[1], at[2]);
    p.sim.allowSnap();
    aim(1, live.facing, 0);
    step(12);
    const s = p.sim.walker.state;
    feet = [s.x, s.y, s.z];
    room.takeDrops();
    room.text(1, { type: 'mount', seq: p.sim.seq, turret: live.id });
    step();
    if (room.turretState(live.id)!.occupant === 1) { mounted = true; break; }
  }
  const reach = Math.hypot(feet[0] - live.origin[0], feet[1] - live.origin[1], feet[2] - live.origin[2]);
  expect(mounted, `${row.name} mounts from the floor behind it (feet ${feet.map((v) => v.toFixed(2)).join(',')} are ${reach.toFixed(2)} from the root, range ${live.mountRange}; drops ${JSON.stringify(room.takeDrops())})`).toBe(true);
  for (const c of clients.values()) {
    expect(c.of('turret').some((e) => e.id === live.id && e.occupant === 1), `${row.name} occupant told to every client`).toBe(true);
  }

  const pastYaw = live.facing + row.yaw[1] + 40;
  const pastPitch = row.pitch[1] + 30;
  aim(1, pastYaw, pastPitch);
  step(8);
  const held = clampAim(live, pastYaw, pastPitch);
  const seen = clients.get(2)!.last().bodies.find((b) => b.id === 1)!;
  expect(Math.abs(shortTurn(seen.yaw, held.yaw)), `${row.name} yaw held to ${row.yaw.join('..')}`).toBeLessThan(1.5);
  expect(seen.pitch, `${row.name} pitch held to ${row.pitch.join('..')}`).toBeCloseTo(held.pitch, 0);
  expect(Math.abs(shortTurn(held.yaw, live.facing + row.yaw[1]))).toBeLessThan(0.05);

  aim(1, live.facing, 0);
  step(8);
  room.takeDrops();
  for (const c of clients.values()) c.events.length = 0;
  const ammoBefore = room.turretState(live.id)!.ammo;
  const bodyNow = room.player(1)!.sim.walker.state;
  const gun = clampAim(live, bodyNow.yaw, bodyNow.pitch);
  const from = muzzleAt(live, gun.yaw, gun.pitch);
  const line = gunLine(gun.yaw, gun.pitch);
  const p = room.player(1)!;
  room.text(1, { type: 'fire', seq: p.sim.seq, from, dir: line, eye: [0, 0, 0], aim: line, weapon: 0, viewTick: room.tick } as ClientEvent);
  step();
  expect(room.takeDrops(), `${row.name} first round`).toBeNull();
  expect(room.turretState(live.id)!.ammo, `${row.name} spends one round`).toBe(ammoBefore - 1);
  const mgl = row.weapon.startsWith('MGL');
  if (mgl) expect(clients.get(2)!.of('grenade').length, `${row.name} round told to the other client`).toBeGreaterThan(0);
  else expect(clients.get(2)!.of('shot').some((s) => s.id === 1), `${row.name} shot told to the other client`).toBe(true);
  step(mgl ? 70 : 12);

  // The gun sits above the ground it covers. A level line at a short range passes over a body stood there, so the
  // stand and the pitch are searched inside this gun's own limits. An MGL is not that line: its round drops, and a
  // few pitches whose arc reaches the body are fired.
  const round = mgl ? launcherRound(kits, row.weapon) : null;
  const faults: string[] = [];
  const notes: string[] = [];
  let hurt = false;
  let fired = 0;
  const seated = (): boolean => room.turretState(live.id)!.occupant === 1 && room.player(1)!.alive !== false;
  const enemyHurt = (): boolean => clients.get(2)!.of('hurt').length > 0 || other.alive === false;
  const note = (text: string): void => { if (notes.length < 12) notes.push(text); };

  const shoot = (yaw: number, pitch: number, flight: number): void => {
    if (!seated()) return;
    aim(1, yaw, pitch);
    step(8);
    const body = room.player(1)!.sim.walker.state;
    const held = clampAim(live, body.yaw, body.pitch);
    const muzzle = muzzleAt(live, held.yaw, held.pitch);
    const dir = gunLine(held.yaw, held.pitch);
    for (const c of clients.values()) c.events.length = 0;
    room.takeDrops();
    room.text(1, { type: 'fire', seq: room.player(1)!.sim.seq, from: muzzle, dir, eye: [0, 0, 0], aim: dir, weapon: 0, viewTick: room.tick } as ClientEvent);
    // A grenade keeps flying after the blast drops the gunner: stopping there would hide whether it reached the enemy.
    if (flight > 2) {
      for (let i = 0; i < flight && !enemyHurt(); i += 20) step(Math.min(20, flight - i));
    } else step(flight);
    const drops = room.takeDrops();
    hurt = enemyHurt();
    fired++;
    const shot = clients.get(2)!.of('shot')[0];
    note(`pitch ${held.pitch.toFixed(1)} drops ${JSON.stringify(drops)} body ${shot?.body ?? '-'} hurt ${hurt}`);
  };

  /** The enemy dropped onto the floor at `dist` along `yaw`. Null when that floor is not a place to stand. */
  const standAt = (dist: number, yaw: number): { x: number; y: number; z: number } | null => {
    const at = ahead(live.origin, yaw, dist);
    other.sim.walker.place(at[0], at[1] + 40, at[2]);
    other.sim.allowSnap();
    let prevY = Number.NaN, stable = 0;
    for (let n = 0; n < 8 && stable < 2; n++) {
      step(15);
      const y = other.sim.walker.state.y;
      if (Number.isFinite(prevY) && Math.abs(y - prevY) < 0.5) stable++;
      else stable = 0;
      prevY = y;
    }
    const w = other.sim.walker.state;
    if (other.alive === false) {
      note(`d${dist} the fall killed the enemy`);
      other.alive = true;
      other.health = freshHealth();
      return null;
    }
    if (stable < 2 || w.y < live.origin[1] - 400) { note(`d${dist} no floor (y ${w.y.toFixed(0)})`); return null; }
    if (Math.hypot(w.x - at[0], w.z - at[2]) > 48) { note(`d${dist} pushed to ${w.x.toFixed(0)},${w.z.toFixed(0)}`); return null; }
    return { x: w.x, y: w.y, z: w.z };
  };

  const tryGun = (dist: number, offset: number): void => {
    if (hurt || !seated() || fired >= 6) return;
    const yaw = live.facing + offset;
    if (Math.abs(shortTurn(clampAim(live, yaw, 0).yaw, yaw)) > 1) return;
    const feet = standAt(dist, yaw);
    if (!feet || hurt || !seated()) return;
    const point: V3 = [feet.x, feet.y + CHEST, feet.z];
    const look = lookAt(live, point);
    const aimed = look ? aimAtPoint(live, point) : null;
    if (!look || !aimed) {
      note(`d${dist}${offset ? ` yaw ${offset}` : ''} needs pitch ${look ? look.pitch.toFixed(1) : '?'} (limits ${row.pitch.join('..')})`);
      return;
    }
    aim(1, aimed.yaw, aimed.pitch);
    step(8);
    const w = other.sim.walker.state;
    const held = clampAim(live, room.player(1)!.sim.walker.state.yaw, room.player(1)!.sim.walker.state.pitch);
    const muzzle = muzzleAt(live, held.yaw, held.pitch);
    const dir = gunLine(held.yaw, held.pitch);
    if (!rayMeetsBody(muzzle, dir, [w.x, w.y, w.z])) { note(`d${dist} pitch ${held.pitch.toFixed(1)} misses the body`); return; }
    const before = fired;
    shoot(held.yaw, held.pitch, 2);
    if (fired > before) notes[notes.length - 1] = `d${dist} ${notes[notes.length - 1]}`;
  };

  const tryArc = (dist: number, offset: number): void => {
    if (hurt || !seated() || fired >= ARC_ATTEMPTS || !round) return;
    const yaw = live.facing + offset;
    if (Math.abs(shortTurn(clampAim(live, yaw, 0).yaw, yaw)) > 1) return;
    const feet = standAt(dist, yaw);
    if (!feet || hurt || !seated() || !round) return;
    const body: V3 = [feet.x, feet.y, feet.z];
    const look = lookAt(live, [feet.x, feet.y + CHEST, feet.z]);
    const yawHeld = look ? clampAim(live, look.yaw, 0).yaw : yaw;
    if (!look || Math.abs(shortTurn(yawHeld, look.yaw)) > 1) { note(`d${dist} the body is outside the yaw limits`); return; }
    let bestPitch = Number.NaN, bestGap = Infinity;
    const consider = (pitch: number): void => {
      const held = clampAim(live, yawHeld, pitch);
      if (Math.abs(held.pitch - pitch) > 1 || Math.abs(shortTurn(held.yaw, yawHeld)) > 1) return;
      const muzzle = muzzleAt(live, held.yaw, held.pitch);
      const gap = arcGap(muzzle, held.yaw, held.pitch, round, body);
      if (gap > round.explosionRadius || gap >= bestGap) return;
      bestGap = gap;
      bestPitch = held.pitch;
    };
    for (const pointY of [feet.y + CHEST, feet.y + 2]) {
      let guess = row.pitch[0];
      for (let i = 0; i < 3; i++) {
        const muzzle = muzzleAt(live, yawHeld, guess);
        const sols = loftPitches(muzzle, [feet.x, pointY, feet.z], round.muzzleVelocity, round.gravity);
        if (sols.length === 0) break;
        guess = sols[0]!;
        for (const s of sols) consider(s);
      }
    }
    for (let pitch = row.pitch[0]; pitch <= row.pitch[1] + 1e-6; pitch += 5) consider(pitch);
    if (!Number.isFinite(bestPitch)) { note(`d${dist}${offset ? ` yaw ${offset}` : ''} no arc inside ${row.pitch.join('..')}`); return; }
    const before = fired;
    shoot(yawHeld, bestPitch, 140);
    if (fired > before) notes[notes.length - 1] = `d${dist} arc pitch ${bestPitch.toFixed(1)} gap ${bestGap.toFixed(0)} ${notes[notes.length - 1]}`;
  };

  if (mgl && !round) note(`${row.name} has no launcher round to arc`);
  for (const dist of STANDS) {
    if (hurt || !seated() || fired >= (mgl ? ARC_ATTEMPTS : 6)) break;
    const tryStand = mgl ? tryArc : tryGun;
    tryStand(dist, 0);
    if (hurt || !seated() || fired >= (mgl ? ARC_ATTEMPTS : 6)) break;
    // A centre stand the limits or the world refused: the same distance, off to either side of the arc.
    if (!hurt && fired === 0) { tryStand(dist, -25); tryStand(dist, 25); }
  }
  if (!hurt) faults.push(`${row.name} round hurts an enemy stood inside its aim (${notes.join('; ') || 'no stand'})`);

  // The release is checked whether or not a round landed. A blast that already dropped the gunner has told the
  // clients; a gunner still seated is released here, and that tell is the sync.
  const seat = room.turretState(live.id)!.occupant;
  if (seat === 1) {
    for (const c of clients.values()) c.events.length = 0;
    room.text(1, { type: 'dismount', seq: room.player(1)!.sim.seq, turret: live.id });
    step();
    if (room.turretState(live.id)!.occupant !== null) faults.push(`${row.name} dismount leaves occupant ${String(room.turretState(live.id)!.occupant)}`);
    for (const c of clients.values()) {
      if (!c.of('turret').some((e) => e.id === live.id && e.occupant === null)) faults.push(`${row.name} release not told to a client`);
    }
  } else if (seat === null) {
    for (const c of clients.values()) {
      if (!c.of('turret').some((e) => e.id === live.id && e.occupant === null)) faults.push(`${row.name} left the gun during the shots but a client was not told`);
    }
  } else faults.push(`${row.name} occupant is ${seat} after the shots`);
  expect(faults, faults.join('\n')).toEqual([]);
}

describe('the turret census names every retail map once', () => {
  it('43 placements on 15 maps, and the other 7 retail maps place none (research 177 section 3, research 215 section 2)', () => {
    expect(TURRET_CENSUS).toHaveLength(43);
    expect(new Set(TURRET_CENSUS.map((r) => r.map)).size).toBe(15);
    expect(MAPS_WITHOUT_TURRETS).toHaveLength(7);
    const named = [...new Set([...TURRET_CENSUS.map((r) => r.map), ...MAPS_WITHOUT_TURRETS.map((m) => m.map)])].sort();
    expect(named).toEqual([...RETAIL_MAPS].sort());
    expect(new Set(TURRET_CENSUS.map((r) => `${r.map}/${r.name}`)).size).toBe(43);
    for (const group of censusByMap()) {
      expect(group.rows.map((r) => r.id)).toEqual(group.rows.map((_, i) => i));
    }
    expect(TURRET_CENSUS.find((r) => r.map === 'MP62' && r.id === 0)!.name).toBe('mp62MGLturret ');
  });
});

describe.skipIf(!READERC || !ZWEAPON)(`every turret on the archives this host has${READERC && ZWEAPON ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  let kits: KitSource;
  beforeAll(async () => { kits = (await loadKitSource(new FsAssetSource(KITS_DIR)))!; }, 180_000);

  for (const group of censusByMap()) {
    const bytes = mapBytes(group.map);
    describe.skipIf(bytes === null)(`${group.title} (${group.map})${bytes ? '' : ` -- skipped, ${ABSENT}`}`, () => {
      let sim: SimMap;
      beforeAll(() => { sim = simMapFromBytes(bytes!, `RUN/${group.map}.ZDB`, kits); }, 180_000);
      for (const row of group.rows) {
        it(`${row.name}: spawns on the census point, mounts, holds its aim, fires, hurts an enemy, and both clients see it`, () => {
          checkTurret(sim, bytes!, group.map, kits, row);
        }, 120_000);
      }
    });
  }

  for (const empty of MAPS_WITHOUT_TURRETS) {
    const bytes = mapBytes(empty.map);
    it.skipIf(bytes === null)(`${empty.title} (${empty.map}) places no manual turret${bytes ? '' : ` -- skipped, ${ABSENT}`}`, () => {
      const sim = simMapFromBytes(bytes!, `RUN/${empty.map}.ZDB`, kits);
      expect(sim.turrets, empty.map).toBeUndefined();
    }, 180_000);
  }
});
