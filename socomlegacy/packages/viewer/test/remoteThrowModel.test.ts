import { describe, expect, it } from 'vitest';
import { Group, type Object3D } from 'three';
import { AN_M8, buildGrid, CLAYMORE, CLAYMORE_RULES, HE, M67, MARK141, type Grid, type GridParams, type ThrowableRecord, type WorldPoly } from '@s2u/scene';
import { GrenadeThrower, THROWABLES, type GrenadeSource } from '../src/grenade';
import type { PlaySnapshot } from '../src/walk';

/**
 * S2U-305 (the playtest report, 2026-12-16: "if you have claymores equipped everyone on your screen appears to be
 * throwing claymores, same goes for PMN mines"): another player's thrown grenade is drawn with its own record's model
 * (`zweapon.rdr`'s `ModelName`, research 85 sections 1 and 8), whatever this page's own hand last took up. Before the
 * fix the copy was a clone of the page's own selected item's model (`GrenadeThrower.launchRemote` -> `createLive`'s
 * `'selected'`), so a page that had taken up the claymore, the PMN or the Detonator drew every other's grenade as one --
 * and a page with grenades only drew another's smoke or flashbang as its own frag.
 */

const PMN_RECORD: ThrowableRecord = { ...THROWABLES.Claymore, name: 'PMN Mine', id: 158, fuse: 8, removal: 10, explosionDamage: 6.5, explosionRadius: 40, proximity: 10, model: 'pmn', icon: 'pmn.tif', capacity: 4 };
const THROWN = [['M67', M67], ['HE', HE], ['AN-M8', AN_M8], ['Mark141', MARK141]] as const;
const MODELS = [...THROWN.map(([, r]) => r.model), CLAYMORE.model, PMN_RECORD.model, CLAYMORE_RULES.detonator.model];

const snap = (over: Partial<PlaySnapshot> = {}): PlaySnapshot => ({
  feet: [100, 50, 200], yaw: 0, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand',
  landing: null, jumps: 0, ...over,
} as PlaySnapshot);

function floor(): Grid {
  const poly: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/f', region: 0, ditype: 3, material: 7, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-2000, 50, 2000, 2000, 50, 2000, 2000, 50, -2000, -2000, 50, -2000]),
  };
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 500, cellsX: 8, cellsZ: 8, originX: -2000, originZ: -2000 };
  return buildGrid(params, [], [], [poly], [{ modelName: 'worldmodel', path: 'worldmodel/f0', first: 0, count: 1 }]);
}

/** A page with every throwable's model on its map, each template named after its `ModelName`. */
function page(extra: Partial<GrenadeSource> = {}): GrenadeThrower {
  const g = new GrenadeThrower({ grid: (): Grid | null => null, snapshot: () => snap(), view: () => 'third', ...extra });
  g.setRecords([PMN_RECORD]);
  g.setMap(Object.fromEntries(MODELS.map((name) => { const t = new Group(); t.name = `model:${name}`; return [name, t]; })), null);
  return g;
}

/** The models `act` adds to the page's scene (a projectile's copy is a child of `GrenadeThrower.object`). */
function added(g: GrenadeThrower, act: () => void): string[] {
  const before = new Set<Object3D>(g.object.children);
  act();
  return g.object.children.filter((o) => !before.has(o) && o.name.startsWith('model:')).map((o) => o.name);
}

const run = (g: GrenadeThrower, seconds: number): void => { for (let t = 0; t < seconds; t += 1 / 60) g.update(1 / 60); };

describe("S2U-305: another's thrown grenade is drawn with its own model, not the page's selected item's", () => {
  for (const own of ['Claymore', 'PMN Mine', 'M67', 'AN-M8'] as const) {
    it(`the page's hand on ${own}: another's M67, HE, AN-M8 and Mark141 each fly as their own ModelName`, () => {
      const g = page();
      g.setKit([own, null, null]);                              // the kit's first equipment slot: the pouch holds it
      expect(g.select(own)).toBe(true);
      expect(g.stats().held).toBe(own);
      for (const [item, record] of THROWN) {
        expect(added(g, () => g.launchRemote(item, [0, 500, 0], [300, 0, 0], 7)), `${item} beside the page's ${own}`).toEqual([`model:${record.model}`]);
      }
    });
  }

  it('the claymore taken up once and put away (the rifle back in the hand): another\'s grenade is still its own model', () => {
    const g = page();
    expect(g.select('Claymore')).toBe(true);
    g.select('rifle');
    expect(g.stats().held).toBeNull();
    expect(added(g, () => g.launchRemote('M67', [0, 500, 0], [300, 0, 0], 7))).toEqual([`model:${M67.model}`]);
  });

  it('the Detonator up after the page\'s own claymore went down: another\'s grenade is not drawn as a detonator', () => {
    const grid = floor();
    const g = page({ grid: () => grid, handPoint: () => [102, 62, 192] });
    expect(g.select('Claymore')).toBe(true);
    g.pull();
    run(g, 1.35);                                              // the page's own claymore down, the Detonator up
    expect(g.stats().held).toBe('Detonator');
    expect(added(g, () => g.launchRemote('HE', [0, 500, 0], [300, 0, 0], 7))).toEqual([`model:${HE.model}`]);
  });

  it('nothing else moves: the page\'s own throw is its selected item\'s model, another\'s charge its own', () => {
    const g = page();
    expect(g.select('HE')).toBe(true);
    expect(added(g, () => { expect(g.throwNow(1)).not.toBeNull(); })).toEqual([`model:${HE.model}`]);
    expect(added(g, () => g.launchRemote('Claymore', [300, 50.1, 200], [1, 0, 0], 3, { pid: 8 }))).toEqual([`model:${CLAYMORE.model}`]);
    expect(added(g, () => g.launchRemote('PMN Mine', [340, 50.1, 200], [1, 0, 0], 3, { pid: 9 }))).toEqual([`model:${PMN_RECORD.model}`]);
  });
});
