import { describe, expect, it } from 'vitest';
import { buildGrid, CLAYMORE, HE, type Grid, type GridParams, type ThrowableRecord, type WorldPoly } from '@s2u/scene';
import { GrenadeThrower, type GrenadeItem } from '../src/grenade';
import type { PlaySnapshot } from '../src/walk';

/**
 * HS-127: the throwing hand after a pickup, a hit and a blocked throw, each as r0004 leaves it (reading, pending review;
 * research 85 §9.7.1 and §9.8, research 361 §2): the Detonator with no claymore slot (`FUN_005d0130`), an install into the slot
 * in the hand (`FUN_005c2fc0`), a hand-open that meets a wall (`FUN_005c8860`), and a non-lethal hit while a turret's
 * take waits for the room (`FUN_005bf4f0`; LATER 790's held press beside it).
 */
const DT = 1 / 60;
/** The disc's C4 by the fields the hand reads: without its record the core has no such item, and a slot naming it holds none. */
const C4: ThrowableRecord = { ...CLAYMORE, name: 'C4', id: 151, fuse: 6, removal: 0.1, explosionDamage: 18, explosionRadius: 50, model: 'c4', icon: 'c4.tif', capacity: 4 };
const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 500, cellsX: 8, cellsZ: 8, originX: -2000, originZ: -2000 };
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/f', region: 0, ditype: 3, material: 7, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-2000, 50, 2000, 2000, 50, 2000, 2000, 50, -2000, -2000, 50, -2000]),
};
/** A wall 10 units ahead of the SEAL (he faces -z from z 200), both faces. */
const WALL: WorldPoly[] = [[60, 50, 190, 140, 50, 190, 140, 120, 190, 60, 120, 190], [60, 120, 190, 140, 120, 190, 140, 50, 190, 60, 50, 190]]
  .map((p, i) => ({ ...FLOOR, path: `worldmodel/w${i}`, ditype: 2, points: Float32Array.from(p) }));
const world = (polys: WorldPoly[]): Grid => buildGrid(PARAMS, [], [], polys, polys.map((p, i) => ({ modelName: 'worldmodel', path: `${p.path}0`, first: i, count: 1 })));
const OPEN = world([FLOOR]), WALLED = world([FLOOR, ...WALL]);

function rig(kit: (string | null)[] = ['M67', 'HE', null]) {
  let grid = OPEN, hurts = 0, throws: GrenadeItem[] = [];
  const equips: [boolean, string | null][] = [];
  const g = new GrenadeThrower({
    grid: () => grid, view: () => 'third' as never, hurts: () => hurts, handPoint: (): [number, number, number] => [102, 62, 192],
    snapshot: () => ({ feet: [100, 50, 200], yaw: 0, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand', landing: null, jumps: 0 }) as unknown as PlaySnapshot,
  });
  g.setRecords([C4]);
  g.setKit(kit);
  g.on('throw', (t) => { throws.push(t.item); });
  g.on('equip', (on, item) => { equips.push([on, item]); });
  const run = (updates: number): void => { for (let i = 0; i < updates; i++) g.update(DT); };
  /** Updates until the phase is `phase`; how many it took. */
  const until = (phase: string): number => { let n = 0; for (; g.phase() !== phase && n < 600; n++) g.update(DT); expect(g.phase()).toBe(phase); return n; };
  /** Pressed, held 40 updates, let go and asked: the clip runs, the hand still to open. */
  const ask = (): void => { g.pull(); run(40); g.release(); run(1); expect(g.diag()).toMatchObject({ phase: 'throwing', pending: true }); };
  /** To the hand-open: how many updates. */
  const open = (): number => { let n = 0; for (; g.diag().pending && n < 600; n++) g.update(DT); return n; };
  return { g, throws, equips, run, until, ask, open, wall: (): void => { grid = WALLED; }, clear: (): void => { grid = OPEN; }, hit: (): void => { hurts++; } };
}
const ring = (n: number): number[] => [n, 0, 0, 0, 0, 0, 0, 0, 0, 0];

describe('HS-127: a hand-open that meets a wall leaves the clip to its end', () => {
  it('the hand is free when a thrown one\'s would be, nothing spent, and a trigger held again under the clip winds up again', () => {
    const free = rig();
    free.g.select('M67'); free.ask(); free.open();
    const tail = free.until('ready');
    expect(free.throws).toEqual(['M67']);

    const r = rig();
    r.g.select('M67');
    const left = r.g.stats().left;
    r.ask(); r.wall(); r.run(2);
    r.g.pull();                                                 // pressed again before the hand opens, and held
    r.open();
    expect(r.g.diag().lastAbort?.path).toBe('handOpen');
    expect(r.g.phase()).toBe('throwing');
    r.clear();
    expect(r.until('ready')).toBe(tail);
    r.run(10);
    expect(r.g.phase()).toBe('holding');
    r.g.release(); r.run(1); r.open();
    expect(r.throws).toEqual(['M67']);
    expect(r.g.stats().left).toBe(left - 1);
  });
  it('let go again before the clip\'s end, nothing winds up', () => {
    const r = rig();
    r.g.select('M67'); r.ask(); r.wall(); r.g.pull(); r.run(2); r.g.release(); r.open();
    r.until('ready'); r.run(30);
    expect(r.g.phase()).toBe('ready');
    expect(r.throws).toEqual([]);
  });
});

describe('HS-127: a new item in the slot in the hand is in the hand (FUN_005c2fc0 leaves the index, D4:L515502-515562)', () => {
  /** The last M67 thrown, the clip still playing. */
  const lastThrown = (): ReturnType<typeof rig> => {
    const r = rig();
    r.g.setLeft({ M67: 1, HE: HE.capacity });
    r.g.select('M67'); r.ask(); r.open();
    expect(r.g.phase()).toBe('throwing');
    expect(r.g.stats().left).toBe(0);
    return r;
  };
  const take = (r: ReturnType<typeof rig>): void => { r.g.takeRoomEquipment(['HE', 'HE', null], [{ slot: 2, kind: 'HE', rounds: ring(HE.capacity), current: 0 }]); };
  it('under the last grenade\'s clip: the new one at once, the clip played on, a trigger held through it winding up on the new one', () => {
    const r = lastThrown();
    r.equips.length = 0;
    r.g.pull();
    take(r);
    expect([r.g.held(), r.g.heldSlot(), r.g.phase(), r.g.stats().left]).toEqual(['HE', 2, 'throwing', HE.capacity]);
    expect(r.equips).toEqual([[true, 'HE']]);
    r.until('ready'); r.run(40);
    expect(r.g.phase()).toBe('holding');
    r.g.release(); r.run(1); r.open();
    expect(r.throws).toEqual(['M67', 'HE']);
  });
  it('with no clip playing: the new one too, not the rifle', () => {
    const r = lastThrown();
    r.until('ready');
    take(r);
    expect([r.g.held(), r.g.heldSlot(), r.g.phase()]).toEqual(['HE', 2, 'ready']);
  });
  it('the power of the throw just made is 0 at the install, not at the clip\'s end (FUN_005c2fc0 calls FUN_00598570 whatever the clip)', () => {
    const r = lastThrown();
    expect(r.g.diag().power).toBeGreaterThan(0);
    take(r);
    expect(r.g.diag()).toMatchObject({ phase: 'throwing', power: 0 });
  });
  it('a claymore there under the clip: in the hand, and the throw\'s clip still refuses the zoom to its end', () => {
    const r = lastThrown();
    expect(r.g.throwClipActive()).toBe(true);
    r.g.takeRoomEquipment(['Claymore', 'HE', null], [{ slot: 2, kind: 'Claymore', rounds: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0], current: 0 }]);
    expect([r.g.held(), r.g.throwClipActive()]).toEqual(['Claymore', true]);
    r.until('ready');
    expect(r.g.throwClipActive()).toBe(false);
  });
  it('KIT_CHANGE_ROUND_IN_HAND_PLACEHOLDER: C4 there gives the rifle, so no press plays a plant with no target', () => {
    for (const clip of [true, false]) {
      const r = lastThrown();
      if (!clip) r.until('ready');
      r.g.takeRoomEquipment(['C4', 'HE', null], [{ slot: 2, kind: 'C4', rounds: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0], current: 0 }]);
      expect((r.g as unknown as { slotAmmo: { kind(slot: number): string | null } }).slotAmmo.kind(2)).toBe('C4');   // the slot does hold it
      r.run(200);
      expect([r.g.held(), r.g.phase()]).toEqual([null, 'holstered']);
      r.g.pull(); r.run(1);
      expect([r.g.phase(), r.g.placingClipActive()]).toEqual(['holstered', false]);
    }
  });
  it('a wind-up is dropped, its power 0', () => {
    const r = rig();
    r.g.select('M67'); r.g.pull(); r.run(30);
    take(r);
    expect(r.g.diag()).toMatchObject({ phase: 'ready', power: 0, pressure: 0 });
    r.run(60);
    expect(r.throws).toEqual([]);
  });
  it('an item in another slot changes nothing in the hand', () => {
    const r = lastThrown();
    r.g.takeRoomEquipment(['M67', 'M67', null], [{ slot: 3, kind: 'M67', rounds: ring(3), current: 0 }]);
    expect([r.g.held(), r.g.heldSlot(), r.g.phase()]).toEqual(['M67', 2, 'throwing']);
  });
  it('KIT_CHANGE_ROUND_IN_HAND_PLACEHOLDER: a launcher round there gives the rifle, once the clip is done', () => {
    const r = lastThrown();
    r.g.takeKit(['LAW HEAT', 'HE', null]);
    r.run(200);
    expect([r.g.held(), r.g.phase()]).toEqual([null, 'holstered']);
    const still = rig();
    still.g.select('M67');
    still.g.takeKit(['LAW HEAT', 'HE', null]);
    expect(still.g.held()).toBeNull();
  });
});

describe('HS-127, LATER 790: a turret\'s take the room refuses, as if it never ran', () => {
  it('a hit in the wait cancels the throw kept: nothing thrown or spent, the clip\'s rest handed back', () => {
    const plain = rig();
    plain.g.select('M67'); plain.ask();
    plain.hit(); plain.run(1);
    const rest = plain.until('ready');                            // the same hit with no turret: how long the clip plays on

    const r = rig();
    const back: number[] = [];
    r.g.on('mountHandedBack', (h) => { back.push(h.overrun); });
    r.g.select('M67'); r.ask();
    const left = r.g.stats().left;
    r.g.mountTake();
    r.hit(); r.run(6);
    r.g.mountUntake(false);
    expect(back).toEqual([0]);
    expect(r.g.diag()).toMatchObject({ phase: 'throwing', pending: false });
    expect(Math.abs(r.until('ready') - (rest - 5))).toBeLessThanOrEqual(1);
    r.run(120);
    expect(r.throws).toEqual([]);
    expect(r.g.stats().left).toBe(left);
  });
  it('a hit on the very update the hand would open is in time, as with no take', () => {
    const opens = ((): number => { const f = rig(); f.g.select('M67'); f.ask(); return f.open(); })();
    for (const taken of [false, true]) {
      const r = rig();
      r.g.select('M67'); r.ask();
      if (taken) r.g.mountTake();
      r.run(opens - 1);
      r.hit(); r.run(1);
      if (taken) r.g.mountUntake(false);
      r.run(2);
      expect(r.throws, String(taken)).toEqual([]);
    }
  });
  it('a hit after the hand would have opened is too late: the grenade goes', () => {
    const r = rig();
    r.g.select('M67'); r.ask();
    r.g.mountTake();
    r.run(60);
    r.hit(); r.run(1);
    r.g.mountUntake(false); r.run(2);
    expect(r.throws).toEqual(['M67']);
  });
  it('a wind-up kept is not the hit\'s to cancel', () => {
    const r = rig();
    r.g.select('M67'); r.g.pull(); r.run(40);
    r.g.mountTake();
    r.hit(); r.run(3);
    r.g.mountUntake(true);
    expect(r.g.phase()).toBe('holding');
  });
  it('LATER 790: a trigger pressed again under the clip and still held at the refusal winds up at the clip\'s end; let go, it does not', () => {
    for (const held of [true, false]) {
      const r = rig();
      r.g.select('M67'); r.ask();
      r.g.pull();
      r.g.mountTake(); r.run(3);
      r.g.mountUntake(held);
      r.open(); r.until('ready'); r.run(10);
      expect(r.g.phase()).toBe(held ? 'holding' : 'ready');
      expect(r.throws).toEqual(['M67']);
    }
  });
});

describe('HS-127: the Detonator with no claymore slot stays in the hand, as in the original (FUN_005c6d20, FUN_005d0130; not a fault)', () => {
  it('another item in the spent slot: fired twice, still the Detonator; no claymore near enough to go off changes nothing', () => {
    const r = rig(['M67', 'Claymore', null]);
    r.g.select('Claymore'); r.g.pull(); r.run(240);
    expect(r.g.held()).toBe('Detonator');
    r.g.takeRoomEquipment(['M67', 'HE', null], [{ slot: 3, kind: 'HE', rounds: ring(3), current: 0 }], true);
    r.g.pull(); r.g.release(); r.run(5);
    expect([r.g.held(), r.g.claymoresDown(), r.g.takeable('detonator')]).toEqual(['Detonator', 0, null]);
    r.g.pull(); r.g.release(); r.run(5);
    expect(r.g.held()).toBe('Detonator');
    expect(r.g.select('rifle')).toBe(true);
    expect(r.g.held()).toBeNull();
  });
  it('the slot spent and not refilled: the empty claymore comes to the hand', () => {
    const r = rig(['M67', 'Claymore', null]);
    r.g.setLeft({ M67: 3, Claymore: 1 });
    r.g.select('Claymore'); r.g.pull(); r.run(240);
    r.g.pull(); r.g.release(); r.run(5);
    expect([r.g.held(), r.g.stats().left]).toEqual(['Claymore', 0]);
  });
});
