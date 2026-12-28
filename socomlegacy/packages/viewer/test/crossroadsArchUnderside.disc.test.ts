// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import {
  ALL_LAYERS, applyR0004MapPatch, GAME_FRAME_DT, gridCast, hullModels, isLiquidSurface, launchGrenade, mapCollision, MARK141, modelGate, parseClutter,
  parseSceneGraph, probeGround, segmentHit, segmentHits, stepGrenade, surfaceWord, SURFACE_SKIP, type CollisionOwner, type Grid, type HullCast, type V3,
  type WorldPoly,
} from '@s2u/scene';
import { simMapFromBytes, type SimMap } from '../src/simMap';
import { cameraClassClear, groundGrid, groundPolygons, isCameraClassSurface, packGround } from '../src/mover';
import { Walker, type WalkInput } from '../src/walk';
import { roundAdmits } from '../src/round';
import { blastSeen } from '../src/net/blast';
import { aimHitKept, aimQueryAdmits } from '../src/net/aimQuery';
import { WorldState } from '../src/worldState';

/**
 * CROSSROADS-ARCH-UNDERSIDE (the owner's departure, MISSION OT.R236 (1): "Solid for everything"; not parity --
 * `CROSSROADS_ARCH_UNDERSIDE_OWNER`, research 171 s11). Crossroads' (MP72)
 * two bridge arches (`worldmodel/seal_demo_1`, `worldmodel/terrorist_demo_1`) hold their walkway (89.5) and parapet tops
 * (97.38) as faces facing up, 47 u and more over the street (42.5), with nothing facing down under the walkway: the
 * arch's ceiling is drawn only. Rounds (`roundPath`,
 * `segmentHits(..., true)`) and blasts (`blastSeen`, `'blast'`) meet a face only from its front (research 281 s4.3), so
 * from the street under the arch both went up through the walkway and reached a body standing on it. The divergence:
 * each upward face of the arch gets its twin facing down, in the arch's own intact (`healthy`) owner, so it goes with the bridge.
 * Every other face on MP72, and every other map, is unchanged. RED before the patch: the lines from below reached.
 * The original's side -- the hull as read, `mapCollision`'s `divergences: false` -- is held beside the departure where a
 * case says "as read". A dev-disc test: it reads MP72 from SOCOM_DISC, else the repository's test fixtures, and skips
 * without either.
 */
const DISC = process.env.SOCOM_DISC ? resolve(process.env.SOCOM_DISC) : '';
const FIXTURES = resolve(import.meta.dirname, '../../../test-fixtures');
const pathOf = (stem: string): string | null =>
  [DISC && resolve(DISC, 'RUN', `${stem}.ZDB`), resolve(FIXTURES, 'RUN', `${stem}.ZDB`)].find((p) => p && existsSync(p)) || null;
const MP72 = pathOf('MP72'), MP2 = pathOf('MP2');

const ARCHES = ['worldmodel/seal_demo_1', 'worldmodel/terrorist_demo_1'] as const;
/** The SEAL flat (a player's report with screenshots, 2026-12-05): the building over the covered passage, and its floor. */
const FLAT = 'worldmodel/b1_wc04';
const FLAT_FLOOR = 'worldmodel/b1_wc04/di_extfloor_b1_wc04';
const LINE1_OVER_FEET = 11.3;    // `BLAST_LINE1_END_PLACEHOLDER`, standing
const HEAD_OVER_FEET = 15.884;   // `BLAST_HEAD_OVER_READING`, standing
const BLAST_LIFT = 1;            // `BLAST_POINT_LIFT_READING`

const maps = new Map<string, { m: SimMap; polys: WorldPoly[]; owners: CollisionOwner[] }>();
/** The room's own map (`simMapFromBytes`): its grid, and its hull's polygons and owners (`SimMap.ground`). */
const load = (stem: string, path: string): { m: SimMap; polys: WorldPoly[]; owners: CollisionOwner[] } => {
  let e = maps.get(stem);
  if (!e) {
    const m = simMapFromBytes(new Uint8Array(readFileSync(path)), `RUN/${stem}.ZDB`);
    e = { m, polys: groundPolygons(m.ground), owners: m.ground.owners };
    maps.set(stem, e);
  }
  return e;
};
/** The hull as `simMapFromBytes` builds it (the r0004 patch, the joined libraries, `mapCollision`), the divergences on or off. */
function hullOf(path: string, stem: string, divergences: boolean): { polys: WorldPoly[]; owners: CollisionOwner[] } {
  const bytes = new Uint8Array(readFileSync(path)), toc = parseZdb(bytes);
  const models = parseSceneGraph(Zar.parse(zdbMember(bytes, toc, `${stem}_GEO.ZED`)));
  applyR0004MapPatch(models, stem);
  const joined = hullModels(bytes, toc, stem, models);
  return mapCollision(joined, stem, () => parseClutter(Zar.parse(zdbMember(bytes, toc, 'CLUTTER.ZAR'))), 'worldmodel', { divergences });
}
const intact = (p: WorldPoly): boolean => !p.path.includes('/destroyed');
const shot = (p: WorldPoly): boolean => roundAdmits(p) && intact(p);

/** Every sample point under an arch with a passage below its walkway: the street's and the walkway's heights. */
function passages(grid: Grid, polys: readonly WorldPoly[], root: string): { x: number; z: number; street: number; deck: number }[] {
  const mine = polys.filter((p) => p.path.startsWith(root) && intact(p));
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const p of mine) for (let k = 0; k < p.points.length; k += 3) {
    minX = Math.min(minX, p.points[k]!); maxX = Math.max(maxX, p.points[k]!);
    minY = Math.min(minY, p.points[k + 1]!); maxY = Math.max(maxY, p.points[k + 1]!);
    minZ = Math.min(minZ, p.points[k + 2]!); maxZ = Math.max(maxZ, p.points[k + 2]!);
  }
  const out: { x: number; z: number; street: number; deck: number }[] = [];
  for (let x = minX + 2; x < maxX; x += 4) for (let z = minZ + 2; z < maxZ; z += 4) {
    const all = segmentHits(grid, [x, maxY + 40, z], [x, minY - 60, z], intact).sort((a, b) => b.point[1] - a.point[1]);
    if (all.length < 2) continue;
    const deck = all[0]!.point[1];
    const street = all.find((h) => deck - h.point[1] > 20);
    if (street) out.push({ x, z, street: street.point[1], deck });
  }
  return out;
}

/**
 * Every sample point over the covered passage under the SEAL flat: the flat's floor (`FLAT_FLOOR`, 89.72) with the
 * street (42.5) more than 20 u under it -- the passage a player walks through from the arch at its south end -- and
 * open to the passage's middle (a point inside the arch's piers, whose road runs on under them, is no place to stand).
 */
function flatPassage(grid: Grid, polys: readonly WorldPoly[]): { x: number; z: number; street: number; deck: number }[] {
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const p of polys) if (p.path === FLAT_FLOOR) for (let k = 0; k < p.points.length; k += 3) {
    minX = Math.min(minX, p.points[k]!); maxX = Math.max(maxX, p.points[k]!);
    minY = Math.min(minY, p.points[k + 1]!); maxY = Math.max(maxY, p.points[k + 1]!);
    minZ = Math.min(minZ, p.points[k + 2]!); maxZ = Math.max(maxZ, p.points[k + 2]!);
  }
  const out: { x: number; z: number; street: number; deck: number }[] = [];
  const midX = (minX + maxX) / 2;
  for (let x = minX + 1.5; x < maxX; x += 3) for (let z = minZ + 2; z < maxZ; z += 4) {
    const all = segmentHits(grid, [x, maxY + 40, z], [x, minY - 80, z], intact).sort((a, b) => b.point[1] - a.point[1]);
    const floor = all.find((h) => h.poly.path === FLAT_FLOOR);
    if (!floor) continue;
    const street = all.find((h) => floor.point[1] - h.point[1] > 20);
    if (!street) continue;
    if (segmentHits(grid, [x, street.point[1] + 1, z], [midX, street.point[1] + 1, z], intact).length) continue;   // in a pier
    out.push({ x, z, street: street.point[1], deck: floor.point[1] });
  }
  return out;
}

describe.skipIf(!MP72)(`CROSSROADS-ARCH-UNDERSIDE: nothing goes up through the SEAL flat's floor from the passage under it${MP72 ? '' : ' (MP72 absent)'}`, () => {
  /** A blast from `from` reaching a body standing at `feet` (line 1 or the head), and a round from `eye` reaching its body. */
  const reach = (grid: Grid, from: [number, number, number], feet: [number, number, number]): { blast: boolean; round: boolean } => {
    const body: [number, number, number] = [feet[0], feet[1] + LINE1_OVER_FEET, feet[2]], head: [number, number, number] = [feet[0], feet[1] + HEAD_OVER_FEET, feet[2]];
    const eye: [number, number, number] = [from[0], from[1] - BLAST_LIFT + HEAD_OVER_FEET, from[2]];
    return { blast: blastSeen(grid, from, body) || blastSeen(grid, from, head), round: segmentHits(grid, eye, body, shot, undefined, true).length === 0 };
  };

  it('a blast and a round from the passage reach no body on the flat\'s floor over it, straight up or slanted (RED: they did)', () => {
    const { m, polys } = load('MP72', MP72!);
    const under = flatPassage(m.grid, polys);
    expect(under.length, 'the rig: the passage under the flat').toBeGreaterThan(300);
    const at = new Map(under.map((p) => [`${p.x},${p.z}`, p]));
    let blasts = 0, rounds = 0, lines = 0;
    for (const s of under) {
      for (const [dx, dz] of [[0, 0], [9, 0], [-9, 0], [0, 16], [0, -16], [9, 16], [-9, -16]] as const) {
        const t = at.get(`${s.x + dx},${s.z + dz}`);
        if (!t) continue;
        const r = reach(m.grid, [s.x, s.street + BLAST_LIFT, s.z], [t.x, t.deck, t.z]);
        lines++;
        if (r.blast) blasts++;
        if (r.round) rounds++;
      }
    }
    expect(lines, 'the rig: lines from the passage to the floor').toBeGreaterThan(1500);
    expect(blasts, 'lines where a blast from the passage reaches a body on the flat\'s floor').toBe(0);
    expect(rounds, 'lines where a round from the passage reaches a body on the flat\'s floor').toBe(0);
  });

  it('a blast and a round from the street beside the passage, in through its arches, reach no body on the flat\'s floor (RED: they did)', () => {
    const { m, polys } = load('MP72', MP72!);
    const under = flatPassage(m.grid, polys);
    const west = Math.min(...under.map((p) => p.x)) - 16;   // the open street west of the passage's arcade
    let blasts = 0, rounds = 0, lines = 0;
    for (const t of under) {
      if (t.x > west + 30) continue;   // a body over the passage's western half
      const ground = probeGround(m.grid, west, t.z).filter((h) => h.y < 50).sort((a, b) => b.y - a.y)[0];
      if (!ground) continue;
      const r = reach(m.grid, [west, ground.y + BLAST_LIFT, t.z], [t.x, t.deck, t.z]);
      lines++;
      if (r.blast) blasts++;
      if (r.round) rounds++;
    }
    expect(lines, 'the rig: lines from the street beside the passage').toBeGreaterThan(100);
    expect(blasts, 'lines where a blast from the street beside the passage reaches a body on the flat\'s floor').toBe(0);
    expect(rounds, 'lines where a round from the street beside the passage reaches a body on the flat\'s floor').toBe(0);
  });

  it('from above, nothing changes -- the flat\'s floor is stood on, and a blast on it reaches a body on it', () => {
    const { m, polys } = load('MP72', MP72!);
    const under = flatPassage(m.grid, polys);
    for (const { x, z, deck } of under.filter((_, i) => i % 9 === 0)) {
      const floors = probeGround(m.grid, x, z).filter((h) => Math.abs(h.y - deck) < 0.5);
      expect(floors.length, `(${x}, ${z}): the flat's floor is a floor`).toBeGreaterThan(0);
      if (segmentHits(m.grid, [x, deck + 1, z], [x + 3, deck + HEAD_OVER_FEET, z], intact).length) continue;   // a crate on the floor
      expect(blastSeen(m.grid, [x, deck + BLAST_LIFT, z], [x + 3, deck + HEAD_OVER_FEET, z]), `(${x}, ${z}): a blast on the floor`).toBe(true);
    }
  });

  it('in the passage, a blast still reaches a body in the passage', () => {
    const { m, polys } = load('MP72', MP72!);
    for (const { x, z, street } of flatPassage(m.grid, polys).filter((_, i) => i % 9 === 0)) {
      if (segmentHits(m.grid, [x, street + 1, z], [x + 3, street + HEAD_OVER_FEET, z], intact).length) continue;
      expect(blastSeen(m.grid, [x, street + BLAST_LIFT, z], [x + 3, street + HEAD_OVER_FEET, z]), `(${x}, ${z}): a blast in the passage`).toBe(true);
    }
  });
});

describe.skipIf(!MP72)(`CROSSROADS-ARCH-UNDERSIDE: nothing goes up through the arch walkways${MP72 ? '' : ' (MP72 absent)'}`, () => {
  for (const root of ARCHES) {
    it(`${root}: a blast and a round from the street under it reach no body on its walkway (RED: they did)`, () => {
      const { m, polys } = load('MP72', MP72!);
      const under = passages(m.grid, polys, root);
      expect(under.length, 'the rig: a passage under the walkway').toBeGreaterThan(100);
      let blasts = 0, rounds = 0;
      for (const { x, z, street, deck } of under) {
        const from: [number, number, number] = [x, street + BLAST_LIFT, z];
        const body: [number, number, number] = [x, deck + LINE1_OVER_FEET, z], head: [number, number, number] = [x, deck + HEAD_OVER_FEET, z];
        if (blastSeen(m.grid, from, body) || blastSeen(m.grid, from, head)) blasts++;
        const eye: [number, number, number] = [x, street + HEAD_OVER_FEET, z];
        if (segmentHits(m.grid, eye, body, shot, undefined, true).length === 0) rounds++;
      }
      expect(blasts, 'sample points where a blast from the street reaches a body on the walkway').toBe(0);
      expect(rounds, 'sample points where a round from the street reaches a body on the walkway').toBe(0);
    });

    it(`${root}: from above, nothing changes -- the walkway is stood on, and a blast on it reaches a body on it`, () => {
      const { m, polys } = load('MP72', MP72!);
      for (const { x, z, deck } of passages(m.grid, polys, root).slice(0, 40)) {
        const floors = probeGround(m.grid, x, z).filter((h) => Math.abs(h.y - deck) < 0.5);
        expect(floors.length, `(${x}, ${z}): the walkway is a floor`).toBeGreaterThan(0);
        expect(blastSeen(m.grid, [x, deck + BLAST_LIFT, z], [x + 3, deck + HEAD_OVER_FEET, z]), `(${x}, ${z}): a blast on top`).toBe(true);
      }
    });
  }

  it('the added faces are only the two walkways\' downward twins, in each arch\'s intact owner, and the SEAL flat passage\'s ceiling twin; every other face is as read', () => {
    const { polys, owners } = load('MP72', MP72!);
    const added = owners.filter((o) => o.added);
    expect(added.map((o) => o.path).sort()).toEqual([...ARCHES.map((r) => `${r}/arch=arch/healthy`), FLAT].sort());
    for (const o of added) {
      const twins = polys.slice(o.first + o.count - o.added!, o.first + o.count);
      const tops = polys.slice(o.first, o.first + o.count - o.added!);
      // an arch: its six upward faces; the flat: the one upward face over the passage, its ceiling at 87.78
      expect(twins.length).toBe(o.path === FLAT ? 1 : 6);
      if (o.path === FLAT) {
        const ys = Array.from({ length: twins[0]!.points.length / 3 }, (_, k) => twins[0]!.points[k * 3 + 1]!);
        expect(Math.min(...ys)).toBeGreaterThan(87.7);
        expect(Math.max(...ys)).toBeLessThan(87.9);
      }
      for (const t of twins) {
        expect(t.path).toBe(o.path);
        // each twin is one of the owner's own upward faces with its winding reversed: the same points, the normal down;
        // the arch's six upward faces, the walkway's two and the parapets' four
        const match = tops.find((p) => p.points.length === t.points.length && p.points.every((_, k) => {
          const n = p.points.length / 3, i = Math.floor(k / 3), c = k % 3;
          return p.points[(n - 1 - i) * 3 + c] === t.points[k];
        }));
        expect(match, 'a twin of one of the owner\'s upward faces').toBeDefined();
      }
    }
    // Nothing else moved: with the twins taken out, the hull is the unpatched build's, face for face and owner for owner.
    const patched = hullOf(MP72!, 'MP72', true), plain = hullOf(MP72!, 'MP72', false);
    expect(plain.owners.some((o) => o.added)).toBe(false);
    const strip = (h: { polys: WorldPoly[]; owners: CollisionOwner[] }): { polys: WorldPoly[]; owners: { path: string; count: number }[] } => ({
      polys: h.owners.flatMap((o) => h.polys.slice(o.first, o.first + o.count - (o.added ?? 0))),
      owners: h.owners.map((o) => ({ path: o.path, count: o.count - (o.added ?? 0) })),
    });
    expect(strip(patched)).toEqual(strip(plain));
    expect(patched.polys.length - plain.polys.length).toBe(added.reduce((n, o) => n + o.added!, 0));
  });
});

describe.skipIf(!MP72)(`CROSSROADS-ARCH-UNDERSIDE: walking on and under the arches is unchanged${MP72 ? '' : ' (MP72 absent)'}`, () => {
  /** A walker on `grid` placed over (x, z) from `fromY`, walked `ticks` at `yaw` with the stick forward: its feet after. */
  const walk = (grid: Grid, x: number, fromY: number, z: number, yaw: number, ticks: number): number[] => {
    const w = new Walker(grid);
    w.place(x, fromY, z); w.settle(); w.state.yaw = yaw;
    const run: WalkInput = { forward: 1, right: 0, boost: false };
    for (let i = 0; i < ticks; i++) w.tick(run);
    return [w.state.x, w.state.y, w.state.z].map((v) => Math.round(v * 1e4) / 1e4);
  };
  for (const root of ARCHES) {
    it(`${root}: a walker on its walkway and one in the street under it go exactly where they went before`, () => {
      const { m, polys } = load('MP72', MP72!);
      const plain = hullOf(MP72!, 'MP72', false);
      const before = groundGrid(packGround(m.ground.grid, plain.polys, plain.owners));
      const under = passages(m.grid, polys, root);
      const deck = under.filter((p) => Math.abs(p.deck - 89.5) < 0.1);
      expect(deck.length, 'the rig: points over the walkway').toBeGreaterThan(10);
      const mid = deck[Math.floor(deck.length / 2)]!, street = under[Math.floor(under.length / 2)]!;
      for (const yaw of [0, 90, 180, 270]) {
        expect(walk(m.grid, mid.x, mid.deck + 5, mid.z, yaw, 90), `on the walkway, yaw ${yaw}`).toEqual(walk(before, mid.x, mid.deck + 5, mid.z, yaw, 90));
        expect(walk(m.grid, street.x, street.street + 5, street.z, yaw, 90), `in the street, yaw ${yaw}`)
          .toEqual(walk(before, street.x, street.street + 5, street.z, yaw, 90));
      }
    });
  }

  it('the SEAL flat: a walker on its floor and one in the passage under it go exactly where they went before', () => {
    const { m, polys } = load('MP72', MP72!);
    const plain = hullOf(MP72!, 'MP72', false);
    const before = groundGrid(packGround(m.ground.grid, plain.polys, plain.owners));
    const under = flatPassage(m.grid, polys);
    expect(under.length, 'the rig: the passage under the flat').toBeGreaterThan(300);
    for (const p of [under[Math.floor(under.length / 4)]!, under[Math.floor(under.length / 2)]!, under[Math.floor(under.length * 3 / 4)]!]) {
      for (const yaw of [0, 90, 180, 270]) {
        expect(walk(m.grid, p.x, p.deck + 5, p.z, yaw, 90), `on the floor at (${p.x}, ${p.z}), yaw ${yaw}`).toEqual(walk(before, p.x, p.deck + 5, p.z, yaw, 90));
        expect(walk(m.grid, p.x, p.street + 5, p.z, yaw, 90), `in the passage at (${p.x}, ${p.z}), yaw ${yaw}`)
          .toEqual(walk(before, p.x, p.street + 5, p.z, yaw, 90));
      }
    }
  });
});

/**
 * MP72 as the room plays it, twice, each in the world's initial state (`WorldState.applyInitial`: the arches intact, their
 * rubble off; research 171 s4): `solid`, the room's own hull (`simMapFromBytes`, the departure in it), and `plain`, the
 * hull as read (`mapCollision`'s `divergences: false`) on the same grid -- the original's. Built once.
 */
let initial: { solid: Grid; plain: Grid; polys: WorldPoly[]; defaultMaterial: string } | null = null;
const played = (): NonNullable<typeof initial> => {
  if (!initial) {
    const fresh = simMapFromBytes(new Uint8Array(readFileSync(MP72!)), 'RUN/MP72.ZDB');
    new WorldState(fresh.meta!, fresh.ground, fresh.grid).applyInitial();
    const read = hullOf(MP72!, 'MP72', false);
    const ground = packGround(fresh.ground.grid, read.polys, read.owners), grid = groundGrid(ground);
    new WorldState(fresh.meta!, ground, grid).applyInitial();
    initial = { solid: fresh.grid, plain: grid, polys: groundPolygons(fresh.ground), defaultMaterial: fresh.defaultMaterial ?? '' };
  }
  return initial;
};
/** The arch's points over its walkway's floor (89.5), the parapets left out. */
const walkway = (grid: Grid, polys: readonly WorldPoly[], root: string) => passages(grid, polys, root).filter((p) => Math.abs(p.deck - 89.5) < 0.1);
/** The healthy owner of an arch (`CROSSROADS_ARCH_WALKWAYS_OWNER`), its rubble and its parts (research 171 s4). */
const arch = (root: string) => ({ healthy: `${root}/arch=arch/healthy`, destroyed: `${root}/arch=arch/destroyed`, parts: `${root}/arch=arch/parts` });

describe.skipIf(!MP72)(`CROSSROADS-ARCH-UNDERSIDE: everything that crosses a walkway from below (OT.R236 (1))${MP72 ? '' : ' (MP72 absent)'}`, () => {
  /** A grenade's flight up from 5 u under the walkway for 8 game frames (`stepGrenade` through `cast`): whether it got above it. */
  const goesUp = (cast: HullCast, x: number, deck: number, z: number): boolean => {
    const g = launchGrenade([x, deck - 5, z], [0, 300, 0], MARK141);        // MARK141: muzzle velocity 1, so 300 u/s up
    let top = g.pos[1];
    for (let i = 0; i < 8 && g.state === 'flight'; i++) { stepGrenade(g, GAME_FRAME_DT, cast); top = Math.max(top, g.pos[1]); }
    return top > deck + 1;
  };

  for (const root of ARCHES) {
    it(`${root}: a grenade thrown up under the walkway bounces off it; on the hull as read it went up through (the original)`, () => {
      const { solid, plain, polys, defaultMaterial } = played();
      const points = walkway(solid, polys, root);
      expect(points.length, 'the rig: points over the walkway').toBeGreaterThan(10);
      const met = gridCast(solid, defaultMaterial), asRead = gridCast(plain, defaultMaterial);
      expect(points.filter((p) => goesUp(met, p.x, p.deck, p.z)).length, 'grenades through the walkway from below').toBe(0);
      expect(points.filter((p) => goesUp(asRead, p.x, p.deck, p.z)).length, 'as read: grenades through it from below').toBeGreaterThan(0);
    });

    it(`${root}: the third-person camera's probe and the walk's overhead cast (the jump's, the headroom's) meet it from below as from above`, () => {
      const { solid, plain, polys } = played();
      const points = walkway(solid, polys, root);
      const probe = (grid: Grid, a: V3, b: V3): boolean => segmentHits(grid, a, b, isCameraClassSurface, ALL_LAYERS, true).length > 0;   // `cameraPass`'s cast
      let above = 0, asRead = 0;
      for (const { x, z, deck } of points) {
        const lo: V3 = [x, deck - 3, z], hi: V3 = [x, deck + 3, z];
        if (probe(solid, hi, lo)) above++;
        expect(probe(solid, lo, hi), `(${x}, ${z}): the camera's probe from below as from above`).toBe(probe(solid, hi, lo));
        expect(cameraClassClear(solid, lo, hi), `(${x}, ${z}): the overhead cast from below as from above`).toBe(cameraClassClear(solid, hi, lo));
        if (probe(solid, hi, lo) && !probe(plain, lo, hi)) asRead++;
      }
      expect(above, 'the rig: the walkway is a camera surface from above').toBeGreaterThan(10);
      expect(asRead, 'as read: the probe passed it from below where it met it from above').toBeGreaterThan(0);
    });

    it(`${root}: a jump in the street under it is as it was -- the jump's cast ends short of the walkway (47 u up)`, () => {
      const { solid, plain, polys } = played();
      const street = passages(solid, polys, root).filter((_, i) => i % 7 === 0);
      expect(street.length, 'the rig').toBeGreaterThan(10);
      for (const p of street) {
        const clear = (grid: Grid): boolean => { const w = new Walker(grid); w.place(p.x, p.street + 5, p.z); w.settle(); return w.jumpClear(); };
        expect(clear(solid), `(${p.x}, ${p.z})`).toBe(clear(plain));
      }
    });

    it(`${root}: the bots' sight line and the eye's aim pick (two-sided) met the walkway from below already, as read, and still do`, () => {
      const { solid, plain, polys } = played();
      const bots = (p: WorldPoly): boolean => !isLiquidSurface(p) && (surfaceWord(p) & SURFACE_SKIP) === 0;          // `MatchBots` sight (matchBots.ts)
      const eye = (p: WorldPoly): boolean => aimQueryAdmits(p, 'eye') && aimHitKept(p, null);                       // `shotCone`, the reticle's pick
      let seen = 0, picked = 0;
      for (const { x, z, street, deck } of passages(solid, polys, root)) {
        const from: V3 = [x, street + HEAD_OVER_FEET, z], to: V3 = [x, deck + LINE1_OVER_FEET, z];
        const sight = segmentHit(solid, from, to, bots), pick = segmentHit(solid, from, to, eye);
        expect(sight === null, `(${x}, ${z}): the bots' sight as read`).toBe(segmentHit(plain, from, to, bots) === null);
        expect(pick === null, `(${x}, ${z}): the eye's pick as read`).toBe(segmentHit(plain, from, to, eye) === null);
        if (sight === null) seen++;
        if (pick === null) picked++;
      }
      expect(seen, 'a body on the walkway seen by a bot in the street under it').toBe(0);
      expect(picked, 'a body on the walkway picked by an eye in the street under it').toBe(0);
    });
  }

  it('blown, the twins go with the arch\'s healthy owner; the round\'s reset brings them back (each arch)', () => {
    const fresh = simMapFromBytes(new Uint8Array(readFileSync(MP72!)), 'RUN/MP72.ZDB');     // its own: the world's switches are flipped
    const world = new WorldState(fresh.meta!, fresh.ground, fresh.grid);
    world.applyInitial();
    const polys = groundPolygons(fresh.ground);
    const reached = (points: { x: number; z: number; street: number; deck: number }[]): number => points.filter(({ x, z, street, deck }) =>
      blastSeen(fresh.grid, [x, street + BLAST_LIFT, z], [x, deck + LINE1_OVER_FEET, z])).length;
    const twinsMet = (points: { x: number; z: number; street: number; deck: number }[], healthy: string): number => points.filter(({ x, z, street, deck }) =>
      segmentHits(fresh.grid, [x, street + BLAST_LIFT, z], [x, deck + LINE1_OVER_FEET, z], () => true, undefined, true).some((h) => h.owner.path === healthy)).length;
    for (const root of ARCHES) {
      const s = arch(root), points = walkway(fresh.grid, polys, root);
      const healthy = fresh.ground.owners.find((o) => o.path === s.healthy)!;
      expect(healthy.added, `${root}: the twins ride in the healthy owner`).toBe(6);
      expect(points.length, 'the rig').toBeGreaterThan(10);
      expect(reached(points), `${root} intact: blasts from below reaching the walkway`).toBe(0);
      expect(twinsMet(points, s.healthy), `${root} intact: the twins met from below`).toBe(points.length);
      world.setActive(s.destroyed, true);
      world.setActive(s.parts, true);
      world.setActive(s.healthy, false);
      expect(modelGate(healthy), `${root} blown: the healthy owner off`).toBe(false);
      expect(twinsMet(points, s.healthy), `${root} blown: no twin met`).toBe(0);
      world.reset();
      expect(modelGate(healthy), `${root} reset: the healthy owner on`).toBe(true);
      expect(twinsMet(points, s.healthy), `${root} reset: the twins met from below again`).toBe(points.length);
      expect(reached(points), `${root} reset: blasts from below reaching the walkway`).toBe(0);
    }
  });
});

describe.skipIf(!MP2)(`CROSSROADS-ARCH-UNDERSIDE: no other map is touched${MP2 ? '' : ' (MP2 absent)'}`, () => {
  it('Frostfire (MP2) builds no added face', () => {
    const { owners } = load('MP2', MP2!);
    expect(owners.some((o) => o.added)).toBe(false);
    const on = hullOf(MP2!, 'MP2', true), off = hullOf(MP2!, 'MP2', false);
    expect(on.polys).toEqual(off.polys);
  });
});
