import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RIFLE, HELD_SIDEARM, ITEM, M67, arsenalOf, materialTable, segmentHits, surfaceWord, SURFACE_SKIP, type CollisionOwner, type GridParams,
  type Loadout, type SpawnSlot, type ThrowableRecord, type WeaponRecord, type WorldPoly,
} from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import {
  cameraLook, centreClaim, encodeCommands, EYE_HEIGHT, faceToward, groundGrid, launcherRaiseSeconds, packGround, PROTOCOL_VERSION,
  simMapFromBytes, TICK_HZ, type Command, type ServerEvent, type SimKits, type SimMap,
} from '../../viewer/src/sim';
import { applyHit, freshHealth, PART, quantiseHit } from '../../viewer/src/net/damage';
import { BODY_PENETRATION, Room, type Conn } from '../src/room';
import { forkSimMap } from '../src/server';
import { originalSeating } from './helpers/originalSeating';

/**
 * PF-24 (web sprint 28; research 219 s3, 179 s8.12, 194 s8; ruling PF.R42, the owner's H92 "bullets through bodies
 * yes"): a bullet goes on past a body. `FUN_003c8920` (D:L319342-319525) on a PERSON polygon (`DAT_003e14f8`,
 * D:L319391) runs the body's handler (D:L319418) and then (D:L319473-319518) cuts the range to
 * `min(range, (range + range x piercing x 0.1) x PERSON's PENETRATION)` and walks on while within it; a launched round
 * (0xab) or a rocket (0xb9) stops there (`FUN_003c5d20` D:L317260-317274); a body the round already struck is not
 * damaged again (`+0x78`, D:L319398). On a synthetic floor and a hand-built kit table, as `roomDamage.test.ts`; the
 * destructible case on Frostfire's `bdoor_4` pane (the fixture), as `roomWorld.test.ts`.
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

const kit = (...ids: number[]): Loadout => ids as unknown as Loadout;
const rec = (over: Partial<WeaponRecord>): WeaponRecord => ({ ...DEFAULT_RIFLE, fireModes: [1], maxFireMode: 1, ...over });
/** An 870 whose pellet is 2.45 x 14 = 34.3 (the room's 'scaled' pellet), four rays a shell, reaching 840 u. */
const SHOTGUN = rec({ name: '870', id: 84, fireWait: 0.75, magazine: 8, mags: 5, reloadAfterShot: true, reloadDelay: 1, pellets: 4, impactDamage: 2.45, damageModifier: 0, effectiveRange: 41, maximumRange: 84, piercing: 6 });
/**
 * A test rifle with no piercing and a 300-unit reach at full damage (Effective_Range = Maximum_Range = 30 m): a body
 * cuts what is left of its range to 300 x 0.97 = 291 units, so the cut shows (the M4A1's piercing 3 keeps 10000).
 */
const SHORT = rec({ name: 'SHORT', id: 900, piercing: 0, effectiveRange: 30, maximumRange: 30 });
/** The M4A1-M203 and its FRAG round (impact, armed at 100 u; a direct hit 1.85 x 14 = 25.9). */
const M203 = rec({ name: 'M4A1-M203', id: ITEM.M4_203, fireModes: [1, 2, 3], maxFireMode: 3 });
const round = (over: Partial<ThrowableRecord>): ThrowableRecord => ({ ...M67, ...over });
const FRAG = round({ name: 'M203 FRAG', id: ITEM.M203_FRAG, muzzleVelocity: 270, armingDistance: 100, impact: true, fuse: 10, removal: 10.1, explosionRadius: 150, impactDamage: 1.85, damageModifier: 0, effectiveRange: 3500, maximumRange: 100000 });
const HEAT = round({ name: 'LAW HEAT', id: ITEM.LAW_HEAT, muzzleVelocity: 200, acceleration: 980, armingDistance: 100, impact: true, hasBackblast: true, fuse: 20, removal: 20.1, capacity: 1, explosionDamage: 20, explosionRadius: 150, impactDamage: 1.85, damageModifier: 0, effectiveRange: 3500, maximumRange: 100000 });
const BACKBLAST = round({ name: 'Backblast', id: ITEM.BACKBLAST, muzzleVelocity: 0, fuse: 0, removal: 0.1, capacity: 1, explosionDamage: 6, explosionRadius: 70 });
const item = (name: string, id: number, extra: unknown[] = []): unknown[] => ['InternalName', [name], 'ID', [String(id)], 'Ammo_Capacity', ['6'], 'NumMags', ['1'], 'AMMO_TYPES', [[]], ...extra];
const arsenal = arsenalOf(['ZAMMO', [], 'ZWEAPON', [
  item('LAW', ITEM.LAW, ['SlotCost', ['2']]), item('LAW HEAT', ITEM.LAW_HEAT), item('Backblast', ITEM.BACKBLAST), item('M203 FRAG', ITEM.M203_FRAG), item('M67', 121),
] as never]);
const M4 = kit(DEFAULT_RIFLE.id, 15, 255, 255, 255);
function kits(terrorist: Loadout, seal: Loadout): SimKits {
  const r = (x: ThrowableRecord, fireWait: number) => ({ record: x, piercing: 0, fireWait, reloadAfterShot: true, reloadDelayAfterShot: 0.5, icon: null });
  return {
    table: {
      arsenal, records: new Map([DEFAULT_RIFLE, HELD_SIDEARM, SHOTGUN, SHORT, M203].map((x) => [x.id, x])),
      rounds: new Map([[ITEM.M203_FRAG, r(FRAG, 1)], [ITEM.LAW_HEAT, r(HEAT, 3)]]),
      throwables: new Map([M67, BACKBLAST].map((x) => [x.id, { record: x, piercing: 0 }])),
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
/**
 * Players 1 (T), 2 (S), 3 (S), 4 (T) -- the original's join rule, forced (`originalSeating`; the port's own ties to the
 * Terrorists, JOIN_TIE_SIDE_ADAPTATION) -- at `at[i]` (feet on the floor), the Terrorists' kit `terrorist`; the combat
 * report on (it changes nothing the room does) so each body's account can be read.
 */
function setup(at: readonly V3[], terrorist: Loadout = M4, seal: Loadout = M4, world: SimMap = map()) {
  let seed = 1;
  const random = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const room = new Room(world, null, { now: () => 0, random, combatReport: true }, null, kits(terrorist, seal));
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
    room.player(id)!.sim.allowSnap();   // staged as the room would set it (LATER 14: no free turn after a spawn)
    drive(id, 0.5);
  };
  /** `id`'s round at its last command, down the cone's centre to `point` (`n` rays at the one command: a volley). */
  const shoot = (id: number, point: V3, n = 1): void => {
    const p = room.player(id)!, seq = p.sim.seq, f = p.cone.frame(seq)!;
    const { eye: e } = cameraLook(f);
    const c = centreClaim(f, [f.feet[0], f.feet[1] + EYE_HEIGHT, f.feet[2]], Math.hypot(point[0] - e[0], point[1] - e[1], point[2] - e[2]));
    for (let i = 0; i < n; i++) room.text(id, { type: 'fire', seq, from: c.from, dir: c.dir, eye: c.eye, aim: c.aim, weapon: 0, viewTick: room.tick });
    drive(id, 1 / TICK_HZ);
  };
  const send = (id: number, kind: string, from: V3, velocity: V3): void => room.text(id, { type: 'throw', seq: room.player(id)!.sim.seq, kind, from, velocity });
  /** `id`'s launched round or rocket of `kind` from its eye toward `to` at `speed`. */
  const launch = (id: number, kind: string, to: V3, speed: number): void => {
    const from = eye(id), d: V3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]], l = Math.hypot(...d);
    send(id, kind, from, [d[0] / l * speed, d[1] / l * speed, d[2] / l * speed]);
  };
  /** The combat reports `c` was told of `request` that were applied, by target id. */
  const applied = (c: Client, request: string) => c.of('combat').filter((e) => e.status === 'applied' && e.request === request);
  const on = (c: Client, request: string, target: number) => c.of('combat').filter((e) => e.request === request && e.target?.id === target);
  return { room, c: cs, feet, eye, drive, run, face, shoot, send, launch, applied, on };
}

/** The room's shot counters of a player (`roundOver.stats`' names; PF-26), as `roundStats.test.ts` reads them. */
const counted = (r: Room, id: number): { fired: number; hit: number } => {
  const p = r.player(id)! as unknown as { shotsFired: number; shotsHit: number };
  return { fired: p.shotsFired, hit: p.shotsHit };
};
const PERSON = materialTable().find((m) => m.name === 'PERSON')!;

describe('PF-24: bullets pass through bodies (research 219 s3; ruling PF.R42)', () => {
  it("two SEALs in line: one M4 round damages both, the second at the range left after PERSON's 0.97 x (1 + piercing x 0.1) (FUN_003c8920 D:L319473-319518); each hurt once, one shot event with the first body, one hit counted", () => {
    // The cut is PERSON's PENETRATION from the materials table, not a number of the room's own.
    expect(BODY_PENETRATION).toBe(PERSON.penetration);
    expect(BODY_PENETRATION).toBe(0.97);
    // The M4A1 (piercing 3): 1 (T) at the origin, 2 (S) at 100, 3 (S) at 200 behind it; 4 (T) a bystander.
    {
      const s = setup([[0, 0, 0], [100, 0, 0], [200, 0, 0], [0, 0, 600]]);
      s.face(1, [100, 12, 0]); s.shoot(1, [100, 12, 0]);
      expect(s.c[1]!.of('hurt')).toHaveLength(1);
      expect(s.c[2]!.of('hurt')).toHaveLength(1);
      const [first] = s.on(s.c[0]!, 'fire', 2), [second] = s.on(s.c[0]!, 'fire', 3);
      expect(first).toMatchObject({ status: 'applied', rawDamage: 36 });
      expect(second).toMatchObject({ status: 'applied', rawDamage: 36 });       // range' = min(10000, 10000 x 1.3 x 0.97)
      expect(second!.distance!).toBeGreaterThan(first!.distance!);
      for (const [id, r] of [[2, first!], [3, second!]] as const) {
        const want = freshHealth();
        applyHit(want, r.part!, 36, quantiseHit(36.4, DEFAULT_RIFLE.piercing).piercing);
        expect(s.room.player(id)!.health.hp, `player ${id}`).toEqual(want.hp);
      }
      // One `shot` to every other page, with the first body; the shooter's `impact` for the first body only.
      const shots = s.c[3]!.of('shot');
      expect(shots).toHaveLength(1);
      expect(shots[0]!.body).toBe(2);
      expect(shots[0]!.material).toBe(materialTable().findIndex((m) => m.name === 'PERSON'));
      expect(s.c[0]!.of('impact').map((e) => e.body)).toEqual([2]);
      // One shot fired, one hit counted (PF.R20: a hit a shell, not a body).
      expect(counted(s.room, 1)).toEqual({ fired: 1, hit: 1 });
    }
    // No piercing, a 300-unit reach: the body at 100 leaves 300 x (1 + 0) x 0.97 = 291. A body entered at about 294
    // (its torso, 2.4 round, at 296) is beyond it and untouched; alone in the line (the first body away) the same body
    // is struck: the cut spared it.
    const far: V3 = [296, 0, 0];
    for (const [front, struck] of [[[100, 0, 0], false], [[100, 0, 400], true]] as const) {
      const s = setup([[0, 0, 0], front as V3, far, [0, 0, 600]], kit(SHORT.id, 15, 255, 255, 255));
      s.face(1, [100, 14, 0]); s.shoot(1, [100, 14, 0]);
      expect(s.c[2]!.of('hurt').length, `front at ${front.join(',')}`).toBe(struck ? 1 : 0);
      if (struck) {
        const [r] = s.on(s.c[0]!, 'fire', 3);
        expect(r!.distance!).toBeGreaterThan(300 * BODY_PENETRATION);          // inside the reach, past the cut
        expect(r!.distance!).toBeLessThanOrEqual(300);
      } else expect(s.c[1]!.of('hurt')).toHaveLength(1);
    }
    // Inside the cut: a body at 200 behind the first is struck.
    {
      const s = setup([[0, 0, 0], [100, 0, 0], [200, 0, 0], [0, 0, 600]], kit(SHORT.id, 15, 255, 255, 255));
      s.face(1, [100, 12, 0]); s.shoot(1, [100, 12, 0]);
      expect(s.c[1]!.of('hurt')).toHaveLength(1);
      expect(s.c[2]!.of('hurt')).toHaveLength(1);
    }
  });

  it("a teammate in front of an enemy: the teammate's damage is refused by the gate and the round passes on to the enemy (the handler at D:L319418 precedes the continuation; BODY_PASS_FRIENDLY_READING)", () => {
    // 1 (T) shoots through 4 (T) at 100 into 2 (S) at 200; friendly fire off (the default).
    const s = setup([[0, 0, 0], [200, 0, 0], [0, 0, -600], [100, 0, 0]]);
    s.face(1, [100, 12, 0]); s.shoot(1, [100, 12, 0]);
    expect(s.on(s.c[0]!, 'fire', 4).map((e) => [e.status, e.reason])).toEqual([['rejected', 'friendly fire']]);
    expect(s.c[3]!.of('hurt')).toHaveLength(0);
    expect(s.room.player(4)!.health.hp).toEqual(freshHealth().hp);
    expect(s.on(s.c[0]!, 'fire', 2).map((e) => e.status)).toEqual(['applied']);
    expect(s.c[1]!.of('hurt')).toHaveLength(1);
    // The round's first body is the teammate's: the shot names it (it bleeds as any other, INT-NET-2).
    expect(s.c[2]!.of('shot').map((e) => e.body)).toEqual([4]);
    expect(counted(s.room, 1)).toEqual({ fired: 1, hit: 1 });                   // the enemy behind it is the hit
  });

  it('a launched round (0xab) and a rocket (0xb9) stop at the first body (FUN_003c5d20 D:L317260-317274): the SEAL behind is untouched by the impact', () => {
    // The M203 FRAG from 1 (T) at 2 (S) 150 away (armed past 100), 3 (S) at 190 behind it in the line.
    {
      const s = setup([[0, 0, 0], [150, 0, 0], [190, 0, 0], [0, 0, 600]], kit(ITEM.M4_203, 15, ITEM.M203, ITEM.M203_FRAG, 255));
      s.drive(1, 0.4);
      s.launch(1, 'M203 FRAG', [150, 27, 0], 270);                    // over the chest: it falls about 16 by 150
      expect(s.c[1]!.of('grenade')).toHaveLength(1);
      s.run(1.5);
      expect(s.on(s.c[0]!, 'impact', 2).map((e) => e.status)).toEqual(['applied']);
      expect(s.on(s.c[0]!, 'impact', 3)).toHaveLength(0);
    }
    // The LAW HEAT the same way.
    {
      const s = setup([[0, 0, 0], [150, 0, 0], [190, 0, 0], [0, 0, 600]], kit(DEFAULT_RIFLE.id, 15, ITEM.LAW, ITEM.LAW_HEAT, 255));
      s.drive(1, 0.1);
      s.send(1, 'LAW', s.eye(1), [0, 0, 0]);
      s.drive(1, launcherRaiseSeconds(0) + 0.05);
      s.launch(1, 'LAW HEAT', [150, 10, 0], 200);
      expect(s.c[1]!.of('grenade')).toHaveLength(1);
      s.run(1.5);
      expect(s.on(s.c[0]!, 'impact', 2).map((e) => e.status)).toEqual(['applied']);
      expect(s.on(s.c[0]!, 'impact', 3)).toHaveLength(0);
    }
  });

  it('on the placeholder (no skeleton) a body is one record: a round through a limb then the torso damages it once', () => {
    // BONE-BOXES (research 217 s3.6b): this room loads no skeleton, so its bodies are the hand-laid placeholder capsules,
    // a stand-in with no bones that gives one record a body (its nearest capsule). Was titled "(+0x78, D:L319398)": the
    // original's rule on the bones' boxes is research 398's (a limb then the trunk, both damaged), held by
    // `boneBoxes.test.ts`; this pins only the stand-in.
    // 2 (S) at 100 turned side-on (facing -z): 1's round along +x enters its arm, then its torso behind the arm.
    const s = setup([[0, 0, 0], [100, 0, 0], [0, 0, 600], [0, 0, -600]]);
    s.face(2, [100, 12, -300]);
    s.face(1, [100, 14, 0]); s.shoot(1, [100, 14, 0]);
    expect(s.c[1]!.of('hurt')).toHaveLength(1);
    const reports = s.on(s.c[0]!, 'fire', 2);
    expect(reports).toHaveLength(1);
    expect([PART.RARM, PART.LARM]).toContain(reports[0]!.part);             // the limb, nearest, takes the hit
    const want = freshHealth();
    applyHit(want, reports[0]!.part!, 36, quantiseHit(36.4, DEFAULT_RIFLE.piercing).piercing);
    expect(s.room.player(2)!.health.hp).toEqual(want.hp);
  });

  it('a 12-gauge volley through two bodies: each victim counted once (volleyHit\'s set), the pellets re-rolled per victim', () => {
    // Both inside the 8-pellet radius (80 u, `SHOTGUN_PELLET_RANGE_SQ`): 2 (S) at 40, 3 (S) at 70 behind it.
    // The shell's first ray alone reaches both: it goes on past the first body (the first may die of it, and a body
    // dead at a later ray of the shell is no longer in its way -- so the first ray is what shows the pass).
    {
      const s = setup([[0, 0, 0], [40, 0, 0], [70, 0, 0], [0, 0, 600]], kit(SHOTGUN.id, 15, 255, 255, 255));
      s.face(1, [40, 12, 0]); s.shoot(1, [40, 12, 0], 1);
      expect(s.c[1]!.of('hurt')).toHaveLength(1);
      expect(s.c[2]!.of('hurt')).toHaveLength(1);
      expect(s.c[3]!.of('shot').map((e) => e.body)).toEqual([2]);
    }
    const s = setup([[0, 0, 0], [40, 0, 0], [70, 0, 0], [0, 0, 600]], kit(SHOTGUN.id, 15, 255, 255, 255));
    s.face(1, [40, 12, 0]); s.shoot(1, [40, 12, 0], 4);
    expect(s.c[3]!.of('shot')).toHaveLength(4);                                // four rays, one shell
    expect(s.c[1]!.of('hurt')).toHaveLength(1);                               // once a volley each
    expect(s.c[2]!.of('hurt')).toHaveLength(1);
    const first = s.on(s.c[0]!, 'fire', 2), second = s.on(s.c[0]!, 'fire', 3);
    expect(first.map((e) => e.status)).toEqual(['applied']);
    expect(second.map((e) => e.status)).toEqual(['applied']);
    // Each victim's own count of pellets and parts, drawn for it (`shotgunPellets`, `fragmentPart`).
    expect(first[0]!.hitLocations!.length).toBeGreaterThan(0);
    expect(second[0]!.hitLocations!.length).toBeGreaterThan(0);
    expect(counted(s.room, 1)).toEqual({ fired: 1, hit: 1 });
  });
});

/**
 * PEN-MATERIAL (Trello "Online, bullets go through walls that should stop them"): the room's round is cut at each world
 * surface by that surface's own material, as the page's is. `FUN_003c8920` reads the struck polygon's material byte
 * (`FUN_002dc1d0`, D:L319383), looks it up in the materials table (`DAT_0044f358`, D:L319388), takes its PENETRATION
 * (+0x24, D:L319473-319476) and cuts the range to `min(range, (range + range x piercing x 0.1) x PENETRATION)`
 * (D:L319510-319516); byte 0 is the map's `DefaultMaterial`. The table is `materials.rdr`'s SOILS after the two
 * built-ins (`@s2u/scene` `materialTable`): STONE 0, METAL_THIN and PIPE_STEAM 0.35, BARREL 0.5. Was: every surface
 * PENETRATION 0.5, so a round halved its range at each wall and passed several.
 */
const byteOf = (name: string): number => materialTable().findIndex((m) => m.name === name);
/** The flat floor with a wall across x = 50 (z -100..100, 200 high) of material byte `material`; `defaultMaterial` the map's. */
function walled(material: number, defaultMaterial?: string): SimMap {
  const wall: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/wall', region: 0, ditype: 2, material, ptcount: 4, cameratype: 0,
    points: Float32Array.from([50, 0, -100, 50, 0, 100, 50, 200, 100, 50, 200, -100]),
  };
  const owners: CollisionOwner[] = [
    { modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 },
    { modelName: 'worldmodel', path: 'worldmodel/wall0', first: 1, count: 1 },
  ];
  const ground = packGround(PARAMS, [FLOOR, wall], owners);
  return { ...map(), ground, grid: groundGrid(ground), ...(defaultMaterial !== undefined ? { defaultMaterial } : {}) };
}
/** 1 (T) at the origin fires one SHORT round (no piercing, 300 u) through the wall at 2 (S) at `x`: whether 2 was hurt. */
function through(world: SimMap, x: number, gun: Loadout = kit(SHORT.id, 15, 255, 255, 255)): { hurt: number; to: number } {
  const s = setup([[0, 0, 0], [x, 0, 0], [0, 0, 600], [0, 0, -600]], gun, M4, world);
  s.face(1, [x, 12, 0]); s.shoot(1, [x, 12, 0]);
  const shots = s.c[2]!.of('shot');
  expect(shots).toHaveLength(1);
  return { hurt: s.c[1]!.of('hurt').length, to: shots[0]!.to[0] };
}

describe("PEN-MATERIAL: the room cuts a round by the struck surface's material (FUN_003c8920 D:L319383-319516)", () => {
  it('the bytes are the table\'s: 7 STONE 0, 25 METAL_THICK 0, 26 METAL_THIN 0.35, 31 PIPE_STEAM 0.35, 38 BARREL 0.5', () => {
    const t = materialTable();
    expect([byteOf('STONE'), byteOf('METAL_THICK'), byteOf('METAL_THIN'), byteOf('PIPE_STEAM'), byteOf('BARREL')]).toEqual([7, 25, 26, 31, 38]);
    expect([7, 25, 26, 31, 38].map((b) => t[b]!.penetration)).toEqual([0, 0, 0.35, 0.35, 0.5]);
  });

  it('a STONE wall (byte 7, PENETRATION 0) stops the round: no damage behind it, the shot ends at the wall', () => {
    const r = through(walled(7), 90);
    expect(r.hurt).toBe(0);
    expect(r.to).toBeCloseTo(50, 3);
    // METAL_THICK (byte 25) the same, and the M4A1's piercing 3 does not help: (range + range x 0.3) x 0 = 0.
    expect(through(walled(25), 90, M4).hurt).toBe(0);
  });

  it('a METAL_THIN (26) or PIPE_STEAM (31) wall: a close body is hit, one past the cut range (300 x 0.35 = 105) is not', () => {
    for (const b of [26, 31]) {
      expect(through(walled(b), 90).hurt, `byte ${b} at 90`).toBe(1);
      expect(through(walled(b), 130).hurt, `byte ${b} at 130`).toBe(0);        // inside 0.5's 150, past 0.35's 105
      // The M4A1 (piercing 3, 10000 u): 10000 x 1.3 x 0.35 = 4550 left, the body at 130 is struck.
      expect(through(walled(b), 130, M4).hurt, `byte ${b} M4 at 130`).toBe(1);
    }
    // BARREL (38, 0.5): the body at 130 is inside 150.
    expect(through(walled(38), 130).hurt).toBe(1);
  });

  it("a byte-0 wall takes the map's DefaultMaterial (FUN_002dc1d0; UNKNOWN when the map names none)", () => {
    expect(through(walled(0, 'STONE'), 90).hurt).toBe(0);
    expect(through(walled(0, 'PIPE_STEAM'), 90).hurt).toBe(1);
    expect(through(walled(0, 'PIPE_STEAM'), 130).hurt).toBe(0);
    expect(through(walled(0, 'BARREL'), 130).hurt).toBe(1);
    expect(through(walled(0), 90).hurt).toBe(0);                                  // UNKNOWN: PENETRATION 0
  });
});

/**
 * Frostfire's `bdoor_4` pane (SUP-02, `roomWorld.test.ts`): a scene destructible a rifle round breaks and goes on past
 * (P11; research 209 s13): the original calls the struck node's handler and discards its return (`FUN_003c8920`
 * D:L319417-319418), the destructibles' `FUN_00273a50` answers 0 on every path (D:L121065), and the round goes on by the
 * polygon's PENETRATION alone (D:L319506-319518; the walk on `FUN_003c8920`'s answer, `FUN_003c9b70` D:L320039,
 * D:L320044-320055) -- the pane is GLASS, 0.99.
 */
const MP2 = fixture('RUN/MP2.ZDB');
const PANE = 'worldmodel/bdoor_4/door1=door1/door_slab/pane1';
const WITNESS: [V3, V3] = [[582.257, 157.312, 1109.525], [582.257, 157.312, 1125.525]];

describe(`PF-24 on Frostfire: a destructible between bodies${MP2 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it.skipIf(!MP2)("a body behind a GLASS pane that took the round is struck (P11: the walk goes on by PENETRATION alone, FUN_003c8920 D:L319417-319418, D:L319506-319518); the round meets one of its two faces (LATER 1636 leg C), so it dies once", () => {
    const map2 = forkSimMap(simMapFromBytes(MP2!, 'RUN/MP2.ZDB'));
    let now = 0, seed = 1;
    const room = new Room(map2, null, { now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0, roundSeconds: 600, combatReport: true });
    const witness = (): string[] => segmentHits(room.map.grid, WITNESS[0], WITNESS[1], (q) => (surfaceWord(q) & SURFACE_SKIP) === 0).map((h) => h.owner.path);
    const sides = originalSeating(3);                           // T, S, S: the original's join rule, forced (JOIN_TIE_SIDE_ADAPTATION)
    const clients = [1, 2, 3].map((id) => {
      const c = new Client();
      room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: '', map: 'MP2' }, `10.0.0.${id}`, { side: sides[id - 1] });
      return c;
    });
    room.step();
    const [a, b, d] = clients as [Client, Client, Client];
    const pa = room.player(1)!;
    expect([room.player(2)!.team, room.player(3)!.team]).toEqual([pa.team === 'seal' ? 'terrorist' : 'seal', pa.team === 'seal' ? 'terrorist' : 'seal']);
    let look = { yaw: pa.sim.walker.state.yaw, pitch: 0 };
    const step = (n = 1): void => {
      for (let i = 0; i < n; i++) {
        const c: Command = { seq: pa.sim.seq + 1, forward: 0, right: 0, yaw: look.yaw, pitch: look.pitch, turn: 0, buttons: 0, stance: 0, weapon: 0 };
        room.binary(1, encodeCommands({ viewTick: room.tick, commands: [c] }));
        now += 1000 / TICK_HZ;
        room.step();
      }
    };
    // The shooter outside the barracks 43 u from the shut door; 2 between him and the pane, 3 inside behind it.
    pa.sim.walker.place(582.257, 150, 1160);
    room.player(2)!.sim.walker.place(582.257, 150, 1140);
    room.player(3)!.sim.walker.place(582.257, 150, 1095);
    step(20);
    for (const id of [1, 2, 3]) expect(room.player(id)!.sim.walker.state.y, `player ${id} on the floor`).toBeCloseTo(142, 0);
    const target: V3 = [582.257, 157.31, 1117.26];
    look = faceToward({ feet: [pa.sim.walker.state.x, pa.sim.walker.state.y, pa.sim.walker.state.z], posture: pa.sim.walker.posture }, target);
    pa.sim.allowSnap();   // staged as the room would set it (LATER 14: no free turn after a spawn)
    step(2);
    const shoot = (): void => {
      const s = pa.sim.seq, f = pa.cone.frame(s)!;
      const { eye } = cameraLook(f);
      const c = centreClaim(f, [f.feet[0], f.feet[1] + EYE_HEIGHT, f.feet[2]], Math.hypot(target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]));
      room.text(1, { type: 'fire', seq: s, from: c.from, dir: c.dir, eye: c.eye, aim: c.aim, weapon: 0, viewTick: room.tick });
    };
    expect(witness()).toEqual([PANE, PANE]);
    // LATER 1636 leg C (BULLET_LINE_ONE_SIDED_READING; AK-CLUTTER-r0004): the pane's two polygons face opposite ways, one
    // to each side of the door, and a round meets a polygon from its front only -- so from either side it meets ONE of
    // them (the round's own query lists the pane once here), and the pane breaks from either side. Was: both listed,
    // the second asked of the handler with the pane already spent.
    const oneSided = segmentHits(room.map.grid, WITNESS[1], WITNESS[0], (q) => (surfaceWord(q) & SURFACE_SKIP) === 0, undefined, true).map((h) => h.owner.path);
    const otherSide = segmentHits(room.map.grid, WITNESS[0], WITNESS[1], (q) => (surfaceWord(q) & SURFACE_SKIP) === 0, undefined, true).map((h) => h.owner.path);
    expect([oneSided, otherSide]).toEqual([[PANE], [PANE]]);
    // The pin: every `hitAt` on the pane, the deaths `actionDied` is handed (PF-14), and the pane's death program's
    // starts -- one call, one death, one action. Were the spent pane asked again (a later round, below), the original's
    // second entry: `FUN_00273a50` at HP <= 0 re-enters its death branch (D:L120980-120990, no test
    // of the old HP), `FUN_003c7490` leaving the health floored at 0 (D:L318634-318638), and asks `FUN_00270ef0` for an
    // instance of the death's animation (D:L120991-120992), which answers 0 while the first entry's instance still runs
    // and the animation allows no second (D:L119142-119216; the call of a running animation starts none, `FUN_002734b0`
    // D:L120717-120801, as `WorldState.runDisplay` reads it); the action's points are once a round (`+0x3f` bit 1, PF-14's
    // `markUsed`) -- so one death, one action.
    const health = room.world.health;
    const hits: { owner: string; applied: boolean; died: boolean }[] = [];
    const hitAt = health.hitAt.bind(health);
    health.hitAt = (owner, hit) => { const r = hitAt(owner, hit); hits.push({ owner, ...r }); return r; };
    const died: number[][] = [];
    const r = room as unknown as { actionDied(d: readonly number[], actor: unknown): void };
    const actionDied = r.actionDied.bind(room);
    r.actionDied = (d, actor) => { died.push([...d]); actionDied(d, actor); };
    const paneId = health.at(PANE)!;
    expect(paneId).not.toBeNull();
    const deathProgram = health.list[paneId]!.program;
    let deathRuns = 0;
    const runProgram = room.world.runProgram.bind(room.world);
    room.world.runProgram = (program, ctx, action) => { if (program === deathProgram) deathRuns++; return runProgram(program, ctx, action); };
    shoot(); step(9);
    // The first body is struck and passed; the pane behind it takes the hit and breaks; the round goes on past it (GLASS
    // 0.99, the M4A1's piercing 3: the range is kept) into the body behind.
    expect(b.of('hurt')).toHaveLength(1);
    expect(room.world.isActive(PANE)).toBe(false);
    expect(d.of('hurt')).toHaveLength(1);
    const onBody = (id: number) => a.of('combat').filter((e) => e.target?.id === id);
    expect(onBody(2).map((e) => e.status)).toEqual(['applied']);
    expect(onBody(3).map((e) => e.status)).toEqual(['applied']);
    expect(onBody(3)[0]!.distance!).toBeGreaterThan(onBody(2)[0]!.distance!);
    // The shot names the first body (SHOT_EVENT_BODIES_READING): its `to` is body 2's struck point, before the pane.
    const shots = d.of('shot');
    expect(shots).toHaveLength(1);
    expect(shots[0]!.body).toBe(2);
    expect(shots[0]!.to).toEqual(onBody(2)[0]!.point);
    expect(shots[0]!.to[2]).toBeGreaterThan(target[2]);
    // The pin: the pane met once, from its front (LATER 1636 leg C), applied and died. Was: two calls, the second nothing.
    expect(hits.filter((h) => h.owner === PANE)).toEqual([{ owner: PANE, applied: true, died: true }]);
    expect(died).toEqual([[paneId]]);
    expect(deathRuns).toBe(1);
    expect(health.isSpent(paneId)).toBe(true);
    expect(health.hp(paneId)).toBe(0);
    // Body 3 took one round at its torso (34 at the torso, 16.5 through 25 armour, of 50): alive for the next.
    expect(room.player(3)!.alive).toBe(true);
    // The next round, the pane spent and off: no pane surface, no death; the round reaches the body inside again.
    hits.length = 0;
    shoot(); step(9);
    expect(hits.filter((h) => h.owner === PANE)).toEqual([]);
    expect(died).toEqual([[paneId]]);
    expect(deathRuns).toBe(1);
    expect(d.of('hurt')).toHaveLength(2);
  });
});

/**
 * P12 (the online-parity sweep's SW-3, = EP-6b; research 219 s3.2, 91 s23): every console walks the shooter's round and
 * plays an impact at each surface it strikes (`FUN_003c8920`: the material D:L319383, the impact D:L319497-319500), so
 * the room's `shot` carries, beside the one end it names (`to`), every other world surface the round struck in the
 * walk's order (`through`: point, normal, material byte; bodies never -- the first body's blood is `to`'s), and an older
 * page ignores the field (additive JSON, the version kept). SHOT_EVENT_THROUGH_READING.
 */
/** The flat floor with walls across x (z -100..100, 200 high), each `[x, material byte]`. */
function walls(...list: [number, number][]): SimMap {
  const polys: WorldPoly[] = list.map(([x, material], i) => ({
    modelName: 'worldmodel', path: `worldmodel/wall${i}`, region: 0, ditype: 2, material, ptcount: 4, cameratype: 0,
    points: Float32Array.from([x, 0, -100, x, 0, 100, x, 200, 100, x, 200, -100]),
  }));
  const owners: CollisionOwner[] = [
    { modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 },
    ...polys.map((p, i) => ({ modelName: 'worldmodel', path: `${p.path}_0`, first: i + 1, count: 1 })),
  ];
  const ground = packGround(PARAMS, [FLOOR, ...polys], owners);
  return { ...map(), ground, grid: groundGrid(ground) };
}

describe('P12 (SW-3): the shot names the world surfaces the round struck besides its end (shot.through)', () => {
  const CHAINLINK = byteOf('CHAINLINK_FENCE'), STONE = byteOf('STONE');
  const round = (world: SimMap, at: V3[], aim: V3, gun: Loadout = M4) => {
    const s = setup(at, gun, M4, world);
    s.face(1, aim); s.shoot(1, aim);
    const shots = s.c[2]!.of('shot');
    expect(shots).toHaveLength(1);
    return { shot: shots[0]!, s };
  };

  it('a CHAINLINK fence (0.98) pierced before a STONE wall (0) that stops the round: through lists the fence, to the wall', () => {
    expect(materialTable()[CHAINLINK]!.penetration).toBe(0.98);
    const { shot, s } = round(walls([50, CHAINLINK], [100, STONE]), [[0, 0, 0], [0, 0, 400], [0, 0, 600], [0, 0, -600]], [100, 12, 0]);
    expect(shot.to[0]).toBeCloseTo(100, 3);
    expect(shot.material).toBe(STONE);
    expect(shot.through).toHaveLength(1);
    expect(shot.through![0]!.point[0]).toBeCloseTo(50, 3);
    expect(shot.through![0]!.material).toBe(CHAINLINK);
    expect(shot.through![0]!.normal[0]).toBeLessThan(0);                     // faces the shooter
    // The shooter's own page is told nothing of it (no own `shot`, no `impact` without a body): it walked the round itself.
    expect(s.c[0]!.of('shot')).toEqual([]);
    expect(s.c[0]!.of('impact')).toEqual([]);
  });

  it('a round pierced and then spent in the air (the SHORT rifle, 300 u, through the fence at 50): to is the range\'s end, through the fence', () => {
    const { shot } = round(walls([50, CHAINLINK]), [[0, 0, 0], [0, 0, 400], [0, 0, 600], [0, 0, -600]], [200, 12, 0], kit(SHORT.id, 15, 255, 255, 255));
    expect(shot.normal).toBeNull();
    expect(shot.material).toBeNull();
    expect(shot.through!.map((t) => [Math.round(t.point[0]), t.material])).toEqual([[50, CHAINLINK]]);
  });

  it('a body before the fence: to is the body (PERSON), through every world surface past it -- the fence and the wall that stopped the round -- and no body', () => {
    const { shot, s } = round(walls([50, CHAINLINK], [100, STONE]), [[0, 0, 0], [30, 0, 0], [0, 0, 600], [0, 0, -600]], [100, 12, 0]);
    expect(shot.body).toBe(2);
    expect(shot.material).toBe(byteOf('PERSON'));
    expect(shot.through!.map((t) => [Math.round(t.point[0]), t.material])).toEqual([[50, CHAINLINK], [100, STONE]]);
    // The shooter's `impact` is the body's alone: its own walk drew the fence and the wall.
    const impacts = s.c[0]!.of('impact');
    expect(impacts.map((e) => e.body)).toEqual([2]);
    expect('through' in impacts[0]!).toBe(false);
  });

  it('nothing pierced: no `through` field (an older page reads the same shot as before)', () => {
    const { shot } = round(walls([100, STONE]), [[0, 0, 0], [0, 0, 400], [0, 0, 600], [0, 0, -600]], [100, 12, 0]);
    expect(shot.to[0]).toBeCloseTo(100, 3);
    expect('through' in shot).toBe(false);
  });
});

/**
 * P12b (P12's owed tracer half; research 219 s3.2, 91 s23; SHOT_EVENT_BODIES_READING): the `shot` names the first body
 * as `to` (its blood, the body hit, the report), so another page's tracer flew to the body while the impacts P12 added
 * (`through`) played on the wall behind it -- an impact no tracer reaches, a difference between the pages that the
 * original, every console walking the round (`FUN_003c8920` D:L319383, D:L319497-319500), would not show. The `shot`
 * carries the round's end beside `to` (`end`: the walk's stop, else its range spent, as the shooter's page draws its own
 * tracer) when it is not `to`; absent otherwise, and never on the shooter's `impact`. Additive JSON, the version kept.
 */
describe('P12b: the shot names the round\'s end when it is not `to` (shot.end)', () => {
  const STONE = byteOf('STONE'), CHAINLINK = byteOf('CHAINLINK_FENCE');
  const round = (world: SimMap, at: V3[], aim: V3, gun: Loadout = M4) => {
    const s = setup(at, gun, M4, world);
    s.face(1, aim); s.shoot(1, aim);
    const shots = s.c[2]!.of('shot');
    expect(shots).toHaveLength(1);
    return { shot: shots[0]!, s };
  };

  it('a round through a body that stops at a STONE wall: to is the body, end the wall\'s point; the shooter\'s impact carries no end', () => {
    const { shot, s } = round(walls([100, STONE]), [[0, 0, 0], [30, 0, 0], [0, 0, 600], [0, 0, -600]], [100, 12, 0]);
    expect(shot.body).toBe(2);
    expect(shot.to[0]).toBeLessThan(40);                                    // the body's point
    expect(shot.end).toBeDefined();
    expect(shot.end![0]).toBeCloseTo(100, 3);                               // the wall that stopped the round
    expect(shot.end![0]).toBeCloseTo(shot.through!.at(-1)!.point[0], 6);    // the last surface P12 names
    expect(shot.end![1]).toBeCloseTo(shot.through!.at(-1)!.point[1], 6);
    expect(shot.end![2]).toBeCloseTo(shot.through!.at(-1)!.point[2], 6);
    const impacts = s.c[0]!.of('impact');
    expect(impacts.map((e) => e.body)).toEqual([2]);
    expect('end' in impacts[0]!).toBe(false);
  });

  it('a round through a body spent in the air (the SHORT rifle, 300 u): end is the range\'s end, 300 x 0.97 = 291 from the muzzle', () => {
    const { shot } = round(walls([600, STONE]), [[0, 0, 0], [100, 0, 0], [0, 0, 600], [0, 0, -600]], [100, 14, 0], kit(SHORT.id, 15, 255, 255, 255));
    expect(shot.body).toBe(2);
    expect('through' in shot).toBe(false);
    const d = Math.hypot(shot.end![0] - shot.from[0], shot.end![1] - shot.from[1], shot.end![2] - shot.from[2]);
    expect(d).toBeCloseTo(300 * BODY_PENETRATION, 3);
  });

  it('a round that stops at the first body carries no end: the SHORT rifle\'s body entered past the cut range (296, cut to 291)', () => {
    // PF-24's lone far body: entered at about 294, the range cut there to 300 x 0.97 = 291 (`penetrate`: the surface past
    // what is left), so the walk stops at the body -- the round's end is `to`.
    const { shot } = round(map(), [[0, 0, 0], [296, 0, 0], [0, 0, 600], [0, 0, -600]], [100, 14, 0], kit(SHORT.id, 15, 255, 255, 255));
    expect(shot.body).toBe(2);
    expect(shot.to[0]).toBeGreaterThan(291);
    expect('end' in shot).toBe(false);
    expect('through' in shot).toBe(false);
  });

  it('a round that ends at `to` carries no end: a STONE wall with no body, and a fence pierced before it', () => {
    for (const world of [walls([100, STONE]), walls([50, CHAINLINK], [100, STONE])]) {
      const { shot } = round(world, [[0, 0, 0], [0, 0, 400], [0, 0, 600], [0, 0, -600]], [100, 12, 0]);
      expect(shot.to[0]).toBeCloseTo(100, 3);
      expect('end' in shot).toBe(false);
    }
  });
});
