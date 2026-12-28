import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FsAssetSource } from '@s2u/archive/node';
import {
  launchGrenade, M67, materialTable, segmentHits, surfaceMaterial, surfaceWord, SURFACE_SKIP,
  type CollisionOwner, type EffectProgram, type Grenade, type GridParams, type SpawnSlot, type WorldPoly,
} from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { groundGrid, packGround, PROTOCOL_VERSION, simMapFromBytes, TICK_HZ, type MapMeta, type ServerEvent, type SimMap } from '../../viewer/src/sim';
import { loadSimMap } from '../../viewer/src/simMap';
import { Room, type Conn } from '../src/room';
import { forkSimMap } from '../src/server';

/**
 * LATER 851: a thrown grenade's every contact -- a bounce or a pass -- is a hit on the struck node. `HandleIntersections`
 * (`FUN_003c9b70` D:L320032-320042) sends a hand grenade's hit (category 0x79) to `HandleBounce` (`FUN_003c8f50`), which
 * ends, bounce (answer 1) or pass (answer 2) alike, by calling the intersect record's node's (`+0x1c`) `+0x94` handler
 * (D:L319747-319750). A scene destructible's handler is `FUN_00273a50` (vtable 0x406090 slot +8; research 209), which
 * hands `FUN_003c7490` the projectile in flight (its state 1, `SetProjectile` D:L320744; 5 and 6 are the blast's): the
 * impact branch -- the round's `ImpactDamage` (`FUN_003d4530`; the M67's 0.2, `zweapon.rdr` `M67 Ammo`) plus the
 * weapon's `Damage_Modifier` against the shield (D:L318606-318622), then `FUN_003c7600`'s range falloff and x14
 * (D:L318737-318768: 0.2 x 14 = 2.8) -- and a health-1 pane dies (`FUN_00273a50` D:L120980-120990: `breakapane`).
 * So an M67 thrown through a pane breaks it at the contact and flies on; the port broke it only by the blast, ~3 s
 * later and only within 150 u.
 */

type V3 = [number, number, number];
const GLASS = materialTable().findIndex((m) => m.name === 'GLASS');
const WOOD = materialTable().findIndex((m) => m.name === 'WOOD_THICK');

class Client implements Conn {
  readonly events: ServerEvent[] = [];
  send(frame: Uint8Array | string): void { if (typeof frame === 'string') this.events.push(JSON.parse(frame) as ServerEvent); }
  close(): void {}
  of<T extends ServerEvent['type']>(type: T): Extract<ServerEvent, { type: T }>[] {
    return this.events.filter((e) => e.type === type) as Extract<ServerEvent, { type: T }>[];
  }
}

type Flying = { owner: unknown; name: string; kind: string; g: Grenade; pid: number };

/** A room on `map` with two seats far from the line of the throw; `throwM67` puts seat 1's M67 in the air at `from`, `vel`. */
function roomOn(map: SimMap, stem: string, park: [V3, V3]) {
  let now = 0, seed = 1;
  const room = new Room(map, null, { now: () => now, random: () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, launchCountdownS: 0, roundSeconds: 60, ...(map.gameType ? { rules: 'classic' as const } : {}) });
  const clients: Client[] = [];
  for (const id of [1, 2]) {
    const c = new Client();
    clients.push(c);
    room.hello(id, c, { type: 'hello', version: PROTOCOL_VERSION, name: `p${id}`, map: stem }, `10.0.0.${id}`);
  }
  room.step();
  const step = (n = 1): void => {
    for (let i = 0; i < n; i++) {
      room.player(1)!.sim.walker.place(...park[0]);
      room.player(2)!.sim.walker.place(...park[1]);
      now += 1000 / TICK_HZ;
      room.step();
    }
  };
  step(10);
  const flying = (room as unknown as { flying: Flying[] }).flying;
  const throwM67 = (from: V3, vel: V3): Grenade => {
    const g = launchGrenade(from, vel, M67);
    flying.push({ owner: room.player(1)!, name: 'M67', kind: 'M67', g, pid: 9001 });
    return g;
  };
  return { room, step, throwM67, a: clients[0]! };
}

// ---- the synthetic map: a GLASS pane (health 1, shield 0), an HP-0 plank (WOOD_THICK) and a shield-17 wall ----------

const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]),   // its front UP (the grenade query is one-sided)
};
const PANE_ROOT = 'worldmodel/window', PANE = `${PANE_ROOT}=window/wframe/wglass`;
const PLANK_ROOT = 'worldmodel/plank', PLANK = `${PLANK_ROOT}=plank/di_good`;
const WALL_ROOT = 'worldmodel/barrier', WALL = `${WALL_ROOT}=barrier/di_good`;
/** A face across z at `z` (x -20..20, 0..40 high) of `material`, its front toward +z (`facing` 1) or -z (-1): the grenade query is one-sided. */
const faceZ = (path: string, z: number, material: number, facing: 1 | -1 = 1): WorldPoly =>
  ({ ...FLOOR, path, ditype: 2, material, points: Float32Array.from(facing > 0 ? [-20, 0, z, 20, 0, z, 20, 40, z, -20, 40, z] : [20, 0, z, -20, 0, z, -20, 40, z, 20, 40, z]) });
/** A face across x at `x` (z -20..20, 0..40 high) of `material`. */
const faceX = (path: string, x: number, material: number): WorldPoly =>
  ({ ...FLOOR, path, ditype: 2, material, points: Float32Array.from([x, 0, -20, x, 0, 20, x, 40, 20, x, 40, -20]) });

function contactMap(): SimMap {
  const polys = [FLOOR, faceZ(PANE, 100, GLASS, -1), faceZ(PLANK, -100, WOOD), faceX(WALL, 100, WOOD)];   // each faces the throw at it
  const owners: CollisionOwner[] = polys.map((q, i) => ({ modelName: 'worldmodel', path: q.path, first: i, count: 1, flags: 0x1001 }));
  const ground = packGround(PARAMS, polys, owners);
  const slot = (side: 0 | 1, index: number, x: number, z: number): SpawnSlot => ({
    side, index, position: [x, 0, z], onFloor: true, step: side === 0 ? 2 : 6, facing: side === 0 ? [1, 0] : [-1, 0], loc: { map: 0, x: 0, z: 0 },
  });
  const slots = [0, 1, 2, 3].flatMap((i) => [slot(0, i, -600, 400 + i * 50), slot(1, i, 600, 400 + i * 50)]);
  const roots = [PANE_ROOT, PLANK_ROOT, WALL_ROOT], targets = [PANE, PLANK, WALL];
  const paths = ['worldmodel/floor', ...roots, ...targets];
  const instances = paths.map((path, id) => ({ id, path, node: path.split(/[/=]/).pop()!, modelName: 'worldmodel', root: path }));
  const off = (name: string, flags: number): EffectProgram => ({
    name, root: 1, flags, nodes: ['NA', name, 'target'],
    sequences: [{ name: 'NA', activation: 1, ops: [{ op: 'active', node: 2, on: false }] }],
  });
  const save = (path: string) => ({ path, deactivate: false, saveActive: true, saveTransform: false, saveParent: false });
  const block = (id: number, anim: string, flags: number, health: number, shield: number) => ({
    id, key: `${anim}#0@${roots[id]}`, anim, instance: 1 + id, root: roots[id]!, targetPath: targets[id]!, health, armor: 0, shield,
    program: off(anim, flags), nodes: [null, roots[id]!, targets[id]!],
  });
  const meta: MapMeta = {
    stem: 'MP99', instances, instanceByPath: new Map(instances.map((i) => [i.path, i.id])), diagnostics: [], actions: [],
    initial: targets.map(save),
    scene: {
      programs: [],
      // Fish Hook's `wframe` (flags 0x823, health 1, shield 0), Fish Hook's planks (0x2b, HP 0, shield 0), Vigilance's
      // `access1` (shield 17).
      destructibles: [block(0, 'wframe', 0x823, 1, 0), block(1, 'plankaccess1', 0x2b, 0, 0), block(2, 'access1', 0x2b, 1, 17)],
    },
  };
  return { stem: 'MP99', name: 'FLAT', ground, grid: groundGrid(ground), spawns: null, slots, respawns: [], notes: [], meta };
}

describe('LATER 851: a thrown M67\'s contact is a hit on the struck destructible (FUN_003c8f50 D:L319747-319750)', () => {
  it('through a GLASS pane (health 1, shield 0): the pane dies at the pass, ~3 s before the fuse; the grenade flies on at x0.8 (the pass unchanged)', () => {
    const s = roomOn(contactMap(), 'MP99', [[-600, 0, 400], [600, 0, 400]]);
    const ids = s.room.world.health.list.map((d) => d.anim);
    expect(ids).toEqual(['wframe', 'plankaccess1', 'access1']);
    expect(s.room.world.isActive(PANE)).toBe(true);
    // 40 u short of the pane, 200 u/s along +z: the pass comes on the sixth game frame or so.
    const g = s.throwM67([0, 20, 60], [0, 0, 200]);
    for (let i = 0; i < 60 && g.pos[2] < 100; i++) s.step();
    expect(g.pos[2]).toBeGreaterThan(100);                              // it passed (GLASS 0.99: answer 2, the search goes on)
    expect(g.state).toBe('flight');
    expect(g.vel[2]).toBeCloseTo(200 * 0.8, 6);                         // GLASS's ELASTICITY_COEFF, once
    expect(s.room.world.health.hp(0)).toBe(0);
    expect(s.room.world.health.isSpent(0)).toBe(true);
    expect(s.room.world.isActive(PANE)).toBe(false);
    expect(segmentHits(s.room.map.grid, [0, 20, 90], [0, 20, 110]).map((h) => h.owner.path)).toEqual([]);
    // The other two untouched.
    expect([s.room.world.health.hp(1), s.room.world.health.hp(2)]).toEqual([0, 1]);
    expect([s.room.world.isActive(PLANK), s.room.world.isActive(WALL)]).toEqual([true, true]);
  });

  it('a bounce off an HP-0 plank (WOOD_THICK, shield 0) breaks it at the contact; a bounce off a shield-17 barrier leaves it (0.2 under 17)', () => {
    const s = roomOn(contactMap(), 'MP99', [[-600, 0, 400], [600, 0, 400]]);
    const g = s.throwM67([0, 20, -60], [0, 0, -200]);
    for (let i = 0; i < 60 && g.vel[2] < 0; i++) s.step();
    expect(g.vel[2]).toBeGreaterThan(0);                                // it bounced off the plank
    expect(g.pos[2]).toBeGreaterThan(-100);
    expect(s.room.world.isActive(PLANK)).toBe(false);
    expect(s.room.world.health.isSpent(1)).toBe(true);
    // The barrier across x 100: bounced off, not hurt (FUN_003c7490 D:L318622: the shield above the rating).
    const h = s.throwM67([60, 20, 0], [200, 0, 0]);
    for (let i = 0; i < 60 && h.vel[0] > 0; i++) s.step();
    expect(h.vel[0]).toBeLessThan(0);
    expect([s.room.world.health.hp(2), s.room.world.isActive(WALL)]).toEqual([1, true]);
  });
});

// ---- the disc's panes: Frostfire's (the fixture) and Fish Hook's (the dev disc) -------------------------------------

const MP2 = fixture('RUN/MP2.ZDB');
const FF_PANE = 'worldmodel/bdoor_4/door1=door1/door_slab/pane1';
const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? join(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => !!d && existsSync(join(d, 'RUN/MP71.ZDB')));
const FH_PANE = 'worldmodel/h8wc1/window01=window01/wframe/wglass';

/** The materials the line from `a` to `b` meets on `path`, as the grenade's cast resolves them (`gridCast`). */
const materialsOn = (map: SimMap, a: V3, b: V3, path: string): string[] =>
  segmentHits(map.grid, a, b, (q) => (surfaceWord(q) & SURFACE_SKIP) === 0).filter((h) => h.owner.path === path)
    .map((h) => surfaceMaterial(h.poly.material, map.defaultMaterial ?? '').name);

describe(`LATER 851 on Frostfire's bdoor_4 pane (the fixture)${MP2 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it.skipIf(!MP2)('an M67 thrown through bdoor_4\'s pane from outside breaks it at the contact, before the fuse', () => {
    const map = forkSimMap(simMapFromBytes(MP2!, 'RUN/MP2.ZDB'));
    // Research 176 s4.1's witness line through the pane (z 1109.5 -> 1125.5 at x 582.257, y 157.312).
    expect(materialsOn(map, [582.257, 157.312, 1125.525], [582.257, 157.312, 1109.525], FF_PANE)).toEqual(['GLASS', 'GLASS']);
    const s = roomOn(map, 'MP2', [[900, 150, 600], [950, 150, 600]]);
    const id = s.room.world.health.list.findIndex((d) => d.targetPath === FF_PANE);
    expect(s.room.world.health.hp(id)).toBe(1);
    const g = s.throwM67([582.257, 157.312, 1135], [0, 0, -200]);
    for (let i = 0; i < 60 && g.pos[2] > 1117.3; i++) s.step();
    expect(g.pos[2]).toBeLessThan(1117.3);                              // passed into the barracks
    expect(g.state).toBe('flight');
    expect(s.room.world.isActive(FF_PANE)).toBe(false);
    expect(s.room.world.health.hp(id)).toBe(0);
  });
});

describe.skipIf(!DISC)(`LATER 851 on Fish Hook's h8wc1 pane (dev disc${DISC ? '' : ': SOCOM_DISC / SOCOM_PC_ROOT with RUN/MP71.ZDB absent -- skipped'})`, () => {
  it('an M67 thrown through h8wc1\'s wglass breaks it at the contact, before the fuse', async () => {
    const map = forkSimMap(await loadSimMap(new FsAssetSource(DISC!), 'RUN/MP71.ZDB'));
    // The pane's witness line (panes.parity.test.ts' FH_WITNESS[0]: z 591.3 -> 607.3 at x 2497.076, y 198).
    expect(materialsOn(map, [2497.076, 198, 591.305], [2497.076, 198, 607.305], FH_PANE)).toEqual(['GLASS', 'GLASS']);
    const s = roomOn({ ...map, gameType: 4 } as SimMap, 'MP71', [[2114, 180, 761], [2124, 180, 791]]);
    const id = s.room.world.health.list.findIndex((d) => d.targetPath === FH_PANE);
    expect(s.room.world.health.hp(id)).toBe(1);
    const g = s.throwM67([2497.076, 198, 580], [0, 0, 200]);
    for (let i = 0; i < 60 && g.pos[2] < 599.3; i++) s.step();
    expect(g.pos[2]).toBeGreaterThan(599.3);
    expect(g.state).toBe('flight');
    expect(s.room.world.isActive(FH_PANE)).toBe(false);
    expect(s.room.world.health.hp(id)).toBe(0);
  }, 180_000);
});
