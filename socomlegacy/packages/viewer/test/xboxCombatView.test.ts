// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { Matrix4 } from 'three';
import { EMPTY_ITEM, HELD_RIFLE, HELD_SIDEARM, ITEM, type CameraParams, type KitTable, type Loadout } from '@s2u/scene';
import { Accuracy, WORLD_HALF_HFOV } from '../src/accuracy';
import { FlyCamera } from '../src/camera';
import { BAKED_LOADOUT } from '../src/loadout';
import { Play } from '../src/play';
import { packGround, WalkMode } from '../src/walk';
import { bareMeta } from '../src/worldState';
import { Zoom } from '../src/zoom';
import { cameraAimCap, type FireSource } from '../src/fireCore';
import { prototypeCombat } from '../src/xboxPrototype/combatRuntime';
import type { BodyRig, WalkingMap } from '../src/xboxPrototype/runtimeAssets';
import { walkingRuntime } from '../src/xboxPrototype/walkingRuntime';

const disposers: (() => void)[] = [];
afterEach(() => { for (const dispose of disposers.splice(0)) dispose(); vi.restoreAllMocks(); });
function rig(inventory?: { table: KitTable; loadout(): Loadout }, up: { equipmentUp?(): boolean; handItem?(): number | null } = {}) {
  const fly = new FlyCamera(document.createElement('canvas')), walk = new WalkMode(fly), play = new Play();
  const map = { origin: [0, 0, 0], metersPerUnit: 0.1,
    camera: { hfov: 0.5, vfov: 0.4, mid: 640 }, ...(inventory ? { arsenal: { table: inventory.table } } : {}) } as unknown as WalkingMap;
  let enabled = true;
  vi.spyOn(walk, 'mode').mockReturnValue('walk');
  const combat = prototypeCombat({ map, fly, walk, play, loadout: () => inventory?.loadout() ?? BAKED_LOADOUT, client: () => null,
    enabled: () => enabled, online: false, event() {}, ...up });
  disposers.push(() => { combat.dispose(); fly.dispose(); });
  return { combat, fly, walk, play, enabled: (on: boolean) => { enabled = on; } };
}
it('applies native zoom movement and command flags before movement and refuses gated presses', () => {
  const { combat, walk, enabled } = rig();
  const scoped = vi.spyOn(walk, 'setScoped'), slow = vi.spyOn(walk, 'setScopedMove'), binoculars = vi.spyOn(walk, 'setBinoculars');
  enabled(false); expect(combat.stepZoom('in')).toBe(0);
  enabled(true); expect(combat.stepZoom('in')).toBe(1);
  combat.beforeMove(); expect(scoped).toHaveBeenLastCalledWith(true); expect(slow).toHaveBeenLastCalledWith(false);
  combat.setZoom(4); combat.beforeMove();
  expect(slow).toHaveBeenLastCalledWith(true); expect(binoculars).toHaveBeenLastCalledWith(true);
  vi.spyOn(walk, 'isDead').mockReturnValue(true); expect(combat.stepZoom('out')).toBe(4);
});
it('uses binocular fire/reload refusal without replacing magazine or raise rules', () => {
  const { combat, play } = rig();
  const source = (combat.fire as unknown as { source: FireSource }).source;
  combat.setZoom(4);
  expect(source.fireRefused?.()).toBe(true); expect(source.reloadRefused?.()).toBe(true);
  const stats = play.weaponStats(); vi.spyOn(play, 'weaponStats').mockReturnValue({ ...stats, raise: { ...stats.raise, weight: 0.9 } });
  combat.setZoom(1); expect(source.reloadRefused?.()).toBe(false); expect(source.raiseRefused?.()).toBe(true);
  const record = combat.fire.weaponRecord(); combat.fire.takeWeapon(record, [1, record.magazine]);
  combat.setZoom(4); combat.reload(); combat.fireFrame(2);
  expect(combat.fire.state().magazine.reloading).toBe(false); expect(combat.fire.state().magazine.rounds).toBe(1);
});

it('an accepted pickup replaces the held ring exactly, cancels its reload, keeps the hand and plays the base exchange pose', () => {
  const { combat, walk } = rig();
  const held = combat.state().weapon, swap = vi.spyOn(walk, 'pickupSwap'), models = vi.spyOn(walk, 'setHeldModels');
  const ring = combat.fire.weaponRecord(); combat.fire.takeWeapon(ring, [1, ring.magazine]); combat.fire.reload();
  expect(combat.fire.state().magazine.reloading).toBe(true);
  combat.event({ type: 'kit', loadout: [...BAKED_LOADOUT], slot: held, rounds: [[0], [0]] });
  expect(combat.state().weapon).toBe(held); expect(combat.fire.state().magazine.rounds).toBe(0);
  expect(combat.fire.state().magazine.reloading).toBe(false);
  expect(swap).toHaveBeenCalledWith('swapRifleExchange'); expect(models).toHaveBeenCalled();
});

it('without an accepted kit the firearm stays unchanged; a changed accepted firearm renews its model and scope modes', () => {
  const sniper = { ...HELD_RIFLE, id: 99, name: 'Fixture sniper', zoomModes: [1.5, 6, 12] };
  const records = new Map([HELD_RIFLE, HELD_SIDEARM, sniper].map(record => [record.id, record]));
  const table = { records, arsenal: { items: new Map([...records].map(([id, record]) => [id, { ...record, model: `model-${id}` }])) } } as unknown as KitTable;
  let loadout: Loadout = [...BAKED_LOADOUT]; const { combat, walk } = rig({ table, loadout: () => loadout });
  const models = vi.spyOn(walk, 'setHeldModels');
  expect(combat.state().record.id).toBe(HELD_RIFLE.id); expect(models).not.toHaveBeenCalled();
  loadout = [sniper.id, BAKED_LOADOUT[1], BAKED_LOADOUT[2], BAKED_LOADOUT[3], BAKED_LOADOUT[4]];
  combat.event({ type: 'kit', loadout: [...loadout], slot: 0, rounds: [[0], [0]] });
  expect(combat.state().record.id).toBe(sniper.id); expect(models).toHaveBeenLastCalledWith(expect.objectContaining({ rifle: `model-${sniper.id}` }));
  combat.setZoom(1); combat.stepZoom('in'); expect(combat.zoom.target()).toBe(6);
  combat.stepZoom('in'); expect(combat.zoom.target()).toBe(12); expect(models).toHaveBeenCalled();
});
it('keeps scoped fire mode fixed and restores the base projection immediately on death', () => {
  const { combat, fly, walk } = rig();
  const before = combat.state().mode;
  combat.setZoom(5); combat.switchFireMode(); expect(combat.state().mode).toBe(before);
  vi.spyOn(walk, 'snapshot').mockReturnValue({ stance: 'stand', vx: 0, vy: 0, vz: 0, airborne: false } as ReturnType<WalkMode['snapshot']>);
  combat.poseFrame(0.5); expect(fly.camera.fov).toBeLessThan(0.8 * 180 / Math.PI);
  vi.spyOn(walk, 'isDead').mockReturnValue(true); combat.poseFrame(0.01);
  expect(combat.zoom.state()).toBe(0); expect(fly.camera.fov).toBeCloseTo(0.8 * 180 / Math.PI);
});
it("L50 re-review R5: the lean's gate asks the firearm's IsReloading, narrowed as the room's (page = room for Xbox prototype players, PLAN-2 s.4)", () => {
  const { combat, walk, play } = rig();
  const source = (combat.fire as unknown as { source: FireSource }).source;
  const lock = (walk as unknown as { reloadingLock: ((cmd: number) => boolean) | null }).reloadingLock;
  expect(lock).not.toBeNull();                                     // RED before: only the wider reload lock was set
  const asked = vi.spyOn(combat.fire, 'isReloading');
  lock!(7);
  expect(asked).toHaveBeenCalledWith(7);
  // FUN_005a7ab0 D:L462548-462553: the moving shotgun reload / pump read no -- the source answers as `../matchFirearm`'s.
  expect(source.reloadCounted).toBeTypeOf('function');
  const counted = vi.spyOn(play, 'reloadCounted').mockReturnValue(false);
  expect(source.reloadCounted!('pump')).toBe(false);
  expect(counted).toHaveBeenCalledWith('pump');
});
it("judges its cone by the world's 35 deg hfov, not the map record's (LATER 1765: the room's cone, one rule on both pages)", () => {
  const setFov = vi.spyOn(Accuracy.prototype, 'setFov');
  rig();
  expect(setFov).toHaveBeenCalledWith({ hfov: WORLD_HALF_HFOV, vfov: 0.4 });
});

// R4P-110 / B343 (r0004 0x547e50, `../src/sights` `thermalLensFitted`; `../src/zoom` `viewRangeExtra`): the thermal scope's
// lens keeps none of a scope's 300. The records are synthetic (the M40A1's and the M4A1's mode lists' shapes); the ids are the disc's.
const M40A1 = 102, M4A1 = 54, MARK23 = 15, MID = 640;
const thermalTable = (): KitTable => {
  const records = new Map([{ ...HELD_RIFLE, id: M40A1, zoomModes: [1.5, 6, 12] }, { ...HELD_RIFLE, id: M4A1, zoomModes: [1.5, 2.5] },
    { ...HELD_SIDEARM, id: MARK23 }].map(record => [record.id, record]));
  return { records, rounds: new Map(), throwables: new Map(), arsenal: { byName: new Map(),
    items: new Map([...records].map(([id, record]) => [id, { ...record, model: `model-${id}` }])) } } as unknown as KitTable;
};
const kitOf = (primary: number, attachment: number): Loadout => [primary, MARK23, attachment, EMPTY_ITEM, EMPTY_ITEM];
const RANGES: [string, Loadout, number][] = [
  ['the thermal scope and a sniper in hand: none', kitOf(M40A1, ITEM.THERMAL), 0],
  ['the thermal scope and a rifle in hand: the 300', kitOf(M4A1, ITEM.THERMAL), 300],
  ['a sniper without the thermal scope: the 300', kitOf(M40A1, EMPTY_ITEM), 300],
];
const aimCapOf = (combat: ReturnType<typeof rig>['combat']) => (combat.fire as unknown as { source: FireSource }).source.aimCap!();

it.each(RANGES)("B343: a scope's extra range at the aim's cap -- %s", (_, loadout, extra) => {
  const { combat } = rig({ table: thermalTable(), loadout: () => loadout });
  expect(combat.state().record.id).toBe(loadout[0]);
  expect(aimCapOf(combat)).toBe(cameraAimCap(MID, 0));
  combat.setZoom(5); expect(combat.zoom.state()).toBe(5);
  expect(aimCapOf(combat)).toBe(cameraAimCap(MID, extra));
});

it("B343: the hand slot is the switch's write (0x5cc314), and an item or a launcher up is the hand's, not the sniper behind it", () => {
  let up = false, item: number | null = null;
  const { combat, walk } = rig({ table: thermalTable(), loadout: () => kitOf(M40A1, ITEM.THERMAL) }, { equipmentUp: () => up, handItem: () => item });
  combat.setZoom(5); expect(aimCapOf(combat)).toBe(cameraAimCap(MID, 0));
  up = true; item = 126; expect(aimCapOf(combat)).toBe(cameraAimCap(MID, 300));    // a grenade up
  item = null; expect(aimCapOf(combat)).toBe(cameraAimCap(MID, 300));              // a launcher up: the page names no item
  up = false; expect(aimCapOf(combat)).toBe(cameraAimCap(MID, 0));
  // The pistol to the sniper: the slot is the sniper's from the press, while the pistol is still in the hand (`m_item`).
  combat.kit.place('pistol'); vi.spyOn(walk, 'swapWeapon').mockReturnValue({ action: null, overlay: false, reversed: false, seconds: 1 });
  expect(combat.kit.select('rifle')).toBe(true); combat.setZoom(5);
  expect([combat.kit.swapping(), combat.state().weapon, combat.zoom.state()]).toEqual([true, 1, 5]);
  expect(aimCapOf(combat)).toBe(cameraAimCap(MID, 0));
});

/** The real walking runtime over a flat floor, offline, its SEAL kit `loadout` (`./xboxClipNear.test.ts`'s mount). */
function mountWalking(loadout: Loadout) {
  const zooms = new Set<Zoom>(), update = Zoom.prototype.update;
  vi.spyOn(Zoom.prototype, 'update').mockImplementation(function (this: Zoom, dt: number) { zooms.add(this); return update.call(this, dt); });
  const canvas = document.createElement('canvas'); document.body.append(canvas); disposers.push(() => canvas.remove());
  const ground = packGround({ atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
    [{ modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
      points: Float32Array.from([-200, 0, 200, 200, 0, 200, 200, 0, -200, -200, 0, -200]) }],
    [{ modelName: 'worldmodel', path: 'worldmodel/ground', first: 0, count: 1 }]);
  const identity = () => new Float32Array(new Matrix4().elements);
  const body = (model: string): BodyRig => ({ model, height: 20, at: null, fittings: [],
    parts: ['skel_root', 'rhand'].map((name, i) => ({ name, parent: i ? 0 : -1,
      bindLocal: identity(), bindWorld: identity(), bbox: new Float32Array([-1, -1, -1, 1, 1, 1]) })) });
  const camera: CameraParams = { fogColor: [0.18, 0.18, 0.23], fogNear: 300, fogFar: 590, fogTop: 0, fogBottom: 0, fogEnabled: true,
    fogAltitude: false, fogDirectional: false, nearPlane: 4, farPlane: 640, mid: MID, hfov: 0.6, vfov: 0.45 };
  const runtime = walkingRuntime(canvas, { ground, meta: bareMeta(), doors: [], camera, origin: [0, 0, 0], metersPerUnit: 0.1,
    typeModels: { seal: [0, 2], terrorist: [1, 3] },
    arsenal: { table: thermalTable(), map: { kits: { seal: [{ loadout }], terrorist: [{ loadout }] } } } } as unknown as WalkingMap,
  { clips: [], table: null }, [body('seal'), body('terrorist'), body('seal2'), body('terrorist2')]);
  disposers.push(() => runtime.dispose());
  const step = () => runtime.step(1 / 60, performance.now());
  step(); expect(zooms.size).toBe(1);
  return { step, zoom: [...zooms][0]! };
}
it.each(RANGES)("B343: a scope's extra range in the walking frame -- %s", (_, loadout, extra) => {
  const { step, zoom } = mountWalking(loadout);
  expect(step().farExtra).toBe(0);
  zoom.set(5);
  const frame = step();
  expect([zoom.state(), frame.farExtra]).toEqual([5, extra]);
});
