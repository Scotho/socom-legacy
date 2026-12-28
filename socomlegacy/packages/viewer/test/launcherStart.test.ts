import { describe, expect, it } from 'vitest';
import { Group, Vector3 } from 'three';
import type { KitRound, KitTable, Loadout, ThrowableRecord, V3, WeaponPoint } from '@s2u/scene';
import { RocketLauncher, type RocketSource } from '../src/rocket';
import { KitRounds } from '../src/firearms';
import { muzzlePoint } from '../src/heldItem';
import type { PlaySnapshot } from '../src/walk';

/**
 * LATER 2120 (lane SIM-LAUNCHERS, step B; SIMULATION track; a reading, pending review, its result measured on the
 * original): where a rocket leaves a raised launcher. The body looks the drawn launcher model's `firepoint` up by that
 * name at the raise (`FUN_005a6d30` D:L462128-462131, the name at 0x65f668, into `+0x14bc`); the RPG-7's model spells its
 * node `firepont`, so it finds none (`./weaponLine` `WEAPON_LINE_NO_FIREPOINT`: the RPG-7's `+0x14bc` null). Measured on
 * the original (LAUNCHERS-3P-r0004, a capture): six RPG rounds of six born at the MODEL's origin, within 0.0001 u; three
 * AT4 rounds of three at its `firepoint`, within 0.0006 u. The back-blast is born where the round is (`backblastLaunch`).
 * The point is carried through the MODEL's own world matrix, which differs from its node's as soon as the model has a
 * local place -- each case below gives it one. Red before: the RPG-7's round left its `firepont` node (`muzzlePoint`,
 * which takes that spelling for a firearm's muzzle), 12 u down the tube here.
 */
const snap = (): PlaySnapshot => ({ feet: [100, 50, 200], yaw: 0, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand', landing: null, jumps: 0 } as PlaySnapshot);
const record = (name: string, id: number, muzzleVelocity: number): ThrowableRecord =>
  ({ name, id, muzzleVelocity, hasBackblast: true, icon: `firemode_${name}.tif` } as unknown as ThrowableRecord);
const round = (r: ThrowableRecord): KitRound => ({ record: r, piercing: 0, fireWait: 3, reloadAfterShot: true, reloadDelayAfterShot: 1, icon: r.icon });
const items = new Map([
  [145, { id: 145, name: 'LAW', cls: 'rocketLauncher', magazine: 1, mags: 1, icon: 'AT4_icon.tif', model: 'AT4' }],
  [185, { id: 185, name: 'LAW HEAT', cls: 'rocketRound', magazine: 1, mags: 1, icon: 'firemode_AT4.tif', model: 'AT4_Heat' }],
  [146, { id: 146, name: 'RPG LAUNCHER', cls: 'rocketLauncher', magazine: 1, mags: 1, icon: 'RPG_icon.tif', model: 'RPG7' }],
  [186, { id: 186, name: 'RPG', cls: 'rocketRound', magazine: 1, mags: 1, icon: 'firemode_RPG.tif', model: 'RPG_round' }],
]);
const table = {
  arsenal: { items }, records: new Map(), rounds: new Map([[185, round(record('LAW HEAT', 185, 200))], [186, round(record('RPG', 186, 400))]]),
} as unknown as KitTable;
/** The models' named points, in their own frames: the RPG-7 spells its node `firepont`, the AT4 `firepoint`. */
const POINTS: Record<string, readonly WeaponPoint[]> = {
  RPG7: [{ name: 'aimpoint', at: [2, 1, 0] }, { name: 'firepont', at: [12, 0.5, 0] }],
  AT4: [{ name: 'aimpoint', at: [2, 1, 0] }, { name: 'firepoint', at: [9, 0.4, 0.1] }],
};

/** A launcher raised from `loadout`'s first equipment slot on a hand node placed and turned in the world; its model drawn or not. */
function raised(loadout: readonly number[], drawn = true) {
  const hand = new Group(), carry = new Group();
  hand.position.set(5, 60, 190);
  hand.rotation.set(0.3, -1.1, 0.2);
  const src: RocketSource = {
    snapshot: snap, grid: () => null, aim: () => ({ eye: [100, 65, 200], far: [100, 65, -5000] }),
    heldNode: () => hand, carryNode: () => carry,
    model: (name) => { if (!drawn) return null; const g = new Group(); g.name = name; return g; },
    points: (name) => POINTS[name] ?? [],
  };
  const r = new RocketLauncher(src);
  const kit = loadout as unknown as Loadout;
  r.setKit(table, kit, new KitRounds(table, kit));
  expect(r.selectSlot(1)).toBe(true);
  for (let i = 0; i < 120; i++) r.update(1 / 60);                  // past the raise's wait
  const model = hand.children[0] ?? null;
  // The model given a place of its own under the node: the launch point must ride the MODEL's matrix, not the node's.
  if (model) { model.position.set(0.3, -0.2, 0.1); model.rotation.set(0, 0.4, 0.15); }
  let blast: { pos: V3; dir: V3 } | null = null;
  r.on('backblast', (b) => { blast = b; });
  const fire = () => { const e = r.pull(); return { e, blast: blast as { pos: V3; dir: V3 } | null }; };
  return { r, hand, model, fire };
}

const worldOf = (model: Group | null, p: readonly number[]): Vector3 => {
  model!.updateWorldMatrix(true, false);
  return new Vector3(p[0], p[1], p[2]).applyMatrix4(model!.matrixWorld);
};
const near = (a: readonly number[], b: Vector3, tol: number): void => {
  expect(Math.hypot(a[0]! - b.x, a[1]! - b.y, a[2]! - b.z)).toBeLessThan(tol);
};

describe('LATER 2120: where a raised launcher\'s round and back-blast are born (LAUNCHERS-3P-r0004)', () => {
  it('the RPG-7 (its node spelled `firepont`, no `firepoint`): the round and the back-blast at the MODEL\'s origin, through the model\'s own matrix', () => {
    const { model, fire } = raised([54, 15, 146, 186, 121]);
    expect(model, 'the RPG-7 drawn on the hand').not.toBeNull();
    const { e, blast } = fire();
    expect(e, 'a rocket leaves').not.toBeNull();
    const origin = worldOf(model as Group, [0, 0, 0]);
    near(e!.from, origin, 1e-6);                                                // was its `firepont`, 12 u down the tube
    expect(blast, 'the RPG round\'s back-blast').not.toBeNull();
    near(blast!.pos, origin, 1e-6);                                             // born where the round is
    const node = new Vector3().setFromMatrixPosition((model as Group).parent!.matrixWorld);
    expect(origin.distanceTo(node), 'the model\'s origin is not its node\'s here').toBeGreaterThan(0.1);
  });

  it('the AT4: at its `firepoint`, through the model\'s own matrix; its back-blast there too', () => {
    const { model, fire } = raised([54, 15, 145, 185, 121]);
    const { e, blast } = fire();
    const at = worldOf(model as Group, [9, 0.4, 0.1]);
    near(e!.from, at, 1e-6);
    near(blast!.pos, at, 1e-6);
  });

  it('no model drawn: the eye, as before', () => {
    const { model, fire } = raised([54, 15, 146, 186, 121], false);
    expect(model).toBeNull();
    expect(fire().e!.from).toEqual([100, 65, 200]);
  });

  it('a firearm\'s muzzle keeps the RPG-7 spelling (`muzzlePoint`, `weapon.test.ts`): the launcher\'s rule is its own', () => {
    expect(muzzlePoint([{ name: 'firepont', at: [1, 0, 0] }])).toEqual([1, 0, 0]);
    expect(muzzlePoint([{ name: 'firepoint', at: [7, 0, 0] }, { name: 'firepont', at: [1, 0, 0] }])).toEqual([7, 0, 0]);
  });
});
