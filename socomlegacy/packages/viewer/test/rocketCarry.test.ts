import { describe, expect, it } from 'vitest';
import { Group, Matrix4, Quaternion, Vector3 } from 'three';
import type { KitRound, KitTable, Loadout, ThrowableRecord } from '@s2u/scene';
import { RocketLauncher, type RocketSource } from '../src/rocket';
import { KitRounds } from '../src/firearms';
import { launcherCarryMatrix } from '../src/heldItem';
import type { PlaySnapshot } from '../src/walk';

/**
 * R726 / AT4-DRAW-r0004 difference (2) (simulation track; a reading, pending review; the capture AT4-PARITY-r0004-p1's
 * carried still): the page's OWN carried launcher hangs on the `launcher` node at the node's origin, so its tube's end
 * sits inside the body (the "orange line at the neck"); other players' carried launchers already take the gear's
 * offset (`remotePlayers.ts` ~:1665, `launcherCarryMatrix`, `REMOTE_LAUNCHER_MOUNT_READING`: character.rdr's `launcher`
 * gear on `spinehi`, written into the node at the lower, the kit switch and a claim -- FUN_005a60d0 D:L461769-461784,
 * FUN_005c50b0 D:L479053, FUN_0059f0c0 D:L458241-458249). The page's own takes the same offset; raised, unchanged.
 */
const snap = (): PlaySnapshot => ({ feet: [100, 50, 200], yaw: 0, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand', landing: null, jumps: 0 } as PlaySnapshot);
const HEAT = { name: 'LAW HEAT', id: 185, muzzleVelocity: 200, icon: 'firemode_AT4.tif' } as unknown as ThrowableRecord;
const round = (r: ThrowableRecord): KitRound => ({ record: r, piercing: 0, fireWait: 3, reloadAfterShot: true, reloadDelayAfterShot: 1, icon: r.icon });
const items = new Map([
  [145, { id: 145, name: 'LAW', cls: 'rocketLauncher', magazine: 1, mags: 1, icon: 'AT4_icon.tif', model: 'AT4' }],
  [185, { id: 185, name: 'LAW HEAT', cls: 'rocketRound', magazine: 1, mags: 1, icon: 'firemode_AT4.tif', model: 'AT4_Heat' }],
]);
const table = { arsenal: { items }, records: new Map(), rounds: new Map([[185, round(HEAT)]]) } as unknown as KitTable;
const loadout = [54, 15, 145, 185, 121] as unknown as Loadout;

function rig() {
  const carry = new Group(), hand = new Group();
  const src: RocketSource = {
    snapshot: snap, grid: () => null, aim: () => ({ eye: [100, 65, 200], far: [100, 65, -5000] }),
    carryNode: () => carry, heldNode: () => hand, model: (name) => { const g = new Group(); g.name = name; return g; },
  };
  const r = new RocketLauncher(src);
  r.setKit(table, loadout, new KitRounds(table, loadout));
  return { r, carry, hand };
}

describe('the wait after a launch outlasts the launcher being put away and raised again', () => {
  const RPG = { name: 'RPG', id: 186, muzzleVelocity: 200, icon: 'firemode_RPG.tif' } as unknown as ThrowableRecord;
  const rpgItems = new Map([
    [146, { id: 146, name: 'RPG-7', cls: 'rocketLauncher', magazine: 1, mags: 1, icon: 'rpg_icon.tif', model: 'RPG' }],
    [186, { id: 186, name: 'RPG', cls: 'rocketRound', magazine: 1, mags: 1, icon: 'firemode_RPG.tif', model: 'RPG_round' }],
  ]);
  const rpg = { arsenal: { items: rpgItems }, records: new Map(), rounds: new Map([[186, round(RPG)]]) } as unknown as KitTable;
  /** Frames from a launch to the next pull that fires, the launcher lowered and raised `at` frames after it (null: never). */
  const nextShot = (at: number | null, refusedAt = -1): number => {
    const { r } = rig();
    const two = [54, 15, 146, 186, 186] as unknown as Loadout;
    r.setKit(rpg, two, new KitRounds(rpg, two));
    expect(r.selectSlot(1)).toBe(true);
    for (let i = 0; i < 200; i++) r.update(1 / 60);
    const first = r.pull();
    expect(first, 'the first rocket').not.toBeNull();
    for (let i = 1; i < 1000; i++) {
      r.update(1 / 60);
      if (i === refusedAt) expect(r.refund(first!.shot)).toBe(true);
      if (i === at) { r.lower('stick'); expect(r.selectSlot(1)).toBe(true); }
      if (r.pull()) return i;
    }
    return -1;
  };

  it('raised again early: no rocket sooner than with the launcher kept up; raised again late: the raise is still waited', () => {
    const kept = nextShot(null);
    expect(kept).toBeGreaterThan(120);
    expect(nextShot(20)).toBe(kept);
    expect(nextShot(60)).toBe(kept);
    expect(nextShot(kept - 10)).toBeGreaterThan(kept);
  });

  it('a rocket the room refused leaves no wait behind it, the launcher raised again since: the raise alone is waited, as in the room', () => {
    const late = nextShot(null) - 10, raise = nextShot(late) - late;   // raised again as the round's wait runs out: the raise is the longer
    expect(raise).toBeGreaterThan(30);
    expect(nextShot(20, 25)).toBe(20 + raise);
    expect(nextShot(null, 25)).toBe(25);
  });

  it('fired, put away, raised, fired again and that second rocket refused: its wait goes with it, and the next may be fired at once', () => {
    const { r } = rig();
    const two = [54, 15, 146, 186, 186] as unknown as Loadout;
    r.setKit(rpg, two, new KitRounds(rpg, two));
    r.selectSlot(1);
    const shots: number[] = [];
    for (let i = 0; i < 1500 && shots.length < 2; i++) {
      r.update(1 / 60);
      const shot = r.pull();
      if (!shot) continue;
      shots.push(shot.shot);
      if (shots.length === 1) { r.lower('stick'); expect(r.selectSlot(1)).toBe(true); }
    }
    expect(shots).toHaveLength(2);
    r.update(1 / 60);
    expect(r.pull()).toBeNull();
    expect(r.refund(shots[1]!)).toBe(true);
    expect(r.pull()).not.toBeNull();
  });
});

describe('AT4 difference (2): the page\'s own carried launcher takes the gear offset', () => {
  it('carried: the tube on the launcher node is placed by launcherCarryMatrix, not at the node\'s origin', () => {
    const { r, carry } = rig();
    r.update(1 / 60);
    const object = carry.children[0];
    expect(object, 'the carried AT4 is drawn').toBeDefined();
    const want = { p: new Vector3(), q: new Quaternion(), s: new Vector3() };
    new Matrix4().fromArray(launcherCarryMatrix()).decompose(want.p, want.q, want.s);
    expect(object!.position.distanceTo(want.p)).toBeLessThan(1e-5);
    // Component by component (seat-door: angleTo's acos near 1 magnifies a float32 matrix's not-quite-unit quaternion).
    for (const k of ['x', 'y', 'z', 'w'] as const) expect(Math.abs(object!.quaternion[k] - want.q[k])).toBeLessThan(1e-6);
    expect(want.p.length()).toBeGreaterThan(1);              // the reading's offset is not the origin (0, -1.61, -1.5)
  });

  it('raised: the tube on the hand keeps the identity (difference (1) is not this change)', () => {
    const { r, hand } = rig();
    expect(r.selectSlot(1)).toBe(true);
    for (let i = 0; i < 120; i++) r.update(1 / 60);
    const object = hand.children[0];
    expect(object, 'the raised AT4 is drawn on the hand').toBeDefined();
    expect(object!.position.length()).toBeLessThan(1e-9);
    expect(object!.quaternion.angleTo(new Quaternion())).toBeLessThan(1e-9);
  });
});
