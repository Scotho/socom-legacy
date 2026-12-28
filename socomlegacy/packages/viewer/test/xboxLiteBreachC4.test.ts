// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { CLAYMORE, type CollisionOwner, type GridParams, type ThrowableRecord, type WorldPoly, type ZAnimArchive } from '@s2u/scene';
import { noInput } from '../src/gamepad';
import { GrenadeThrower } from '../src/grenade';
import { ACTION_RANGE_DEFAULT } from '../src/equipment';
import type { MapAction } from '../src/mapActions';
import type { MapInitial, MapMeta } from '../src/mapMeta';
import type { ClientEvent } from '../src/net/protocol';
import { ThrowWire } from '../src/net/throwWire';
import { destructiblesOf, type SceneProgram } from '../src/sceneHealth';
import { groundGrid, packGround, Walker, type GroundData, type PlaySnapshot, type TraversalHooks, type WalkMode } from '../src/walk';
import type { Traversal } from '../src/traversal';
import { WorldState } from '../src/worldState';
import { walkingGrenades } from '../src/xboxPrototype/walkingGrenades';
import { walkingObjectives, type WalkingObjectivesDeps } from '../src/xboxPrototype/walkingObjectives';

/**
 * LITE-BREACH part 1 (LATER 3007 (a); simulation track; reading, pending review): a Lite SEAL plants C4 on a breach
 * barrier as the full page does. The full page's way: the throwables' core is given the page's world (`../src/matchThrow`
 * `setMap`: `grenade.setWorld`, SUP-03), the picker's `c4` is the core's target (`../src/actionWiring` `pageSources`:
 * `c4Target() !== null`) and its fire the core's plant (`fireTable`: `plantC4`), the launcher in the hand refusing the
 * offer (`CHARGE_OFFER_LAUNCHER_READING`); the core's own gates -- the hip's reach and the shield against the charge's
 * `Explosion_Damage` (`../src/equipment` `c4TargetOf`, `FUN_002739b0` through `SceneHealth.c4TargetAt`), the 0.2 s settle
 * (`c4PlantAllowed`, `FUN_005be6f0`) -- are the core's, unchanged. The plant the room hears is the `throw` the core's
 * `place` makes (`../src/net/throwWire` `throwEvent`, as `../src/matchThrow`'s `place` sends it).
 *
 * The barrier is a stand-in for MP61's `access1` (research 174 section 4: health 1, shield 17, `di_good` under
 * `worldmodel/access1=access1`), built as `accessBarriers.test.ts` builds Vigilance's (data none); the control is the
 * same barrier at shield 21, MP61's base's (section 4), which C4's 18 does not reach (section 3, Weapon thresholds).
 */

const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 10, cellsZ: 10, originX: -1000, originZ: -1000 };
const FLAGS = 0x1001;
const X = 50;                                                          // the barrier's face, 15 u ahead of the SEAL's feet
const ROOT = 'worldmodel/access1', REAL = `${ROOT}=access1`, GOOD = `${REAL}/good_parts`, DI = `${GOOD}/di_good`;
const LEFT = `${REAL}/whats_left`, ACTION = `${REAL}/access_action1`;

const wall = (path: string, x: number): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype: 2, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([x, 0, -20, x, 0, 20, x, 40, 20, x, 40, -20]),
});

function ground(): GroundData {
  const floor: WorldPoly = { ...wall('worldmodel/floor', 0), ditype: 3, points: Float32Array.from([-1000, 0, 1000, 1000, 0, 1000, 1000, 0, -1000, -1000, 0, -1000]) };
  const owners: CollisionOwner[] = [
    { modelName: 'worldmodel', path: 'worldmodel/floor', first: 0, count: 1, flags: FLAGS },
    { modelName: 'worldmodel', path: DI, first: 1, count: 2, flags: FLAGS },
  ];
  return packGround(params, [floor, wall(DI, X), wall(DI, X + 2)], owners);
}

/** `access1`'s health animation (it runs `EXECUTE_ACTION set_access1`) and `destroy_access1`, as `accessBarriers.test.ts` holds them. */
const accessProgram: SceneProgram = {
  search: [0, 0, 1],
  program: { name: 'access1', root: 1, flags: 0x2b, nodes: ['NA', 'access1', 'di_good'], sequences: [{ name: 'NA', activation: 1, ops: [{ op: 'executeAction', anim: 'set_access1' }] }] },
};
const destroyProgram: SceneProgram = {
  search: [0, 0, 1, 1, 1],
  program: {
    name: 'destroy_access1', root: 1, flags: 0x22, nodes: ['NA', 'access1', 'good_parts', 'di_good', 'whats_left'],
    sequences: [
      { name: 'NA', activation: 1, ops: [
        { op: 'if', conditions: [{ kind: 'valve', valve: 'NA', operation: 2, operand: 0, context: true }] },
        { op: 'callSequence', sequence: 'access_destroy' },
        { op: 'valve', valve: 'NA', operation: 0x0b, operand: 1, context: true },
        { op: 'endif' },
      ] },
      { name: 'access_destroy', activation: 2, ops: [
        { op: 'active', node: 2, on: false }, { op: 'active', node: 3, on: false }, { op: 'active', node: 4, on: true },
      ] },
    ],
  },
};

function meta(shield: number): MapMeta {
  const paths = ['worldmodel/floor', ROOT, REAL, GOOD, DI, LEFT, ACTION];
  const instances = paths.map((path, id) => ({ id, path, node: path.split(/[/=]/).pop()!, modelName: 'worldmodel', root: path }));
  const initial: MapInitial[] = [
    { path: GOOD, deactivate: false, saveActive: true, saveTransform: false, saveParent: false },
    { path: DI, deactivate: false, saveActive: true, saveTransform: false, saveParent: false },
    { path: LEFT, deactivate: true, saveActive: true, saveTransform: false, saveParent: false },
  ];
  const refs = [['NA', 0], ['access1', 0], ['di_good', 1]].map(([name, search]) => ({ name, search }));
  const anims = [
    { name: 'access1', params: { state: 1, flags: 0x2b, rootNodeIndex: 1 }, health: { nodeRef: 2, health: 1, healthReset: 1, armor: 0, armorReset: 0, shield }, nodeRefs: refs },
    { name: 'destroy_access1', params: { state: 1, flags: 0x22, rootNodeIndex: 1 }, health: null, nodeRefs: refs },
  ];
  const archive = { main: {}, names: [], sets: [{ name: 'mission', names: [], rdrPaths: [], siScripts: [], anims }] } as unknown as ZAnimArchive;
  const programs = [accessProgram, destroyProgram];
  const actions: MapAction[] = [{ node: 'access_action1', path: ACTION, at: [X - 5, 0, 0], type: '', typeCode: 8, valve: 'set_access1',
    anims: ['destroy_access1'], team: null, range: ACTION_RANGE_DEFAULT, elevation: -1, points: 2, bitmap: '' }];
  return { stem: 'SYN', actions, instances, instanceByPath: new Map(instances.map((i) => [i.path, i.id])), initial, diagnostics: [],
    scene: { destructibles: destructiblesOf({ instances }, archive, programs), programs } };
}

/** C4's record as the arsenal gives it (research 174 section 3: `C4 Ammo`, rating 18, radius 5 m; 235 s0: IgnoreExplosionDI). */
const C4: ThrowableRecord = { ...CLAYMORE, name: 'C4', id: 151, fuse: 6, removal: 6.1, explosionDamage: 18, explosionRadius: 50, ignoreExplosionDI: true, capacity: 4 };
const table = { rounds: new Map(), throwables: new Map([[C4.id, { record: C4, piercing: 0 }]]),
  arsenal: { byName: new Map([['C4', { id: C4.id, name: 'C4' }]]), items: new Map([[C4.id, { id: C4.id, name: 'C4' }]]) } } as never;
const FEET: [number, number, number] = [35, 0, 0];
const AIM = { eye: [35, 12, 0] as [number, number, number], far: [100, 12, 0] as [number, number, number] };
const SNAP = { feet: FEET, yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0, airborne: false, crouched: false, stance: 'stand', landing: null, jumps: 0 } as unknown as PlaySnapshot;
const BODY = { feet: FEET, yaw: 0, posture: 'stand' as const, moveRoot: null, peek: 0 };

/** The Lite's own throwables and its action lane over one world, the page's client a recorder. */
function lite(shield: number, launcher = false, o: { hurts?: () => number; viewState?: () => number; zoomOne?: () => void } = {}) {
  const g = ground(), grid = groundGrid(g), world = new WorldState(meta(shield), g, grid);
  world.applyInitial();
  const sent: ClientEvent[] = [];
  const client = { id: 7, team: 'seal', role: 'player', state: 'open', serverTick: () => 1000, lastSeq: () => 42,
    send: (ev: ClientEvent) => { sent.push(ev); }, on: () => () => {} };
  const startBody = vi.fn(() => BODY);
  const grenades = walkingGrenades({ table, models: [], grid: () => grid, hull: () => grid, snapshot: () => SNAP, view: () => 'third' as never,
    feet: () => FEET, dead: () => false, fly: { shakeScreen: () => {} }, effects: null, sound: () => {}, ownId: () => 7,
    world: () => world,
    own: { play: { partPoint: () => [35, 12, -8] },
      walk: { hold: () => true, fireAim: () => AIM, fireAllowed: () => true, mode: () => 'walk', startBody } as never,
      pose: { start: () => true, cut: () => {}, released: () => {}, letGo: () => {} } as never,
      client: () => client as never, loadout: () => [0, 0, C4.id, 0, 0] as never, pistol: () => false, viewState: o.viewState ?? (() => 0), handSeq: (s) => s,
      suspendFirearm: () => {}, hand: () => null, ...(o.hurts ? { hurts: o.hurts } : {}), ...(o.zoomOne ? { zoomOne: o.zoomOne } : {}) } });
  grenades.spawn();
  // `xboxWalkingObjectives.test.ts`'s walk, the real Traversal on the same ground.
  const walker = new Walker(grid);
  let moves: Traversal | null = null, filter: (() => boolean) | null = null;
  const walk = {
    useTraversal(factory: ((w: Walker, ground: GroundData) => TraversalHooks) | null) { moves = factory?.(walker, g) as Traversal | undefined ?? null; walker.driver = moves; },
    traversal: () => moves, mode: () => 'walk', isLocked: () => false, isDead: () => false,
    actionGateShut: () => false, lean: vi.fn(), feet: () => FEET, drawnFeet: () => FEET, lookAim: () => null,
    posture: () => 'stand', hold: vi.fn(() => true), pickupClaimed: vi.fn(), cancelAction: () => moves?.holdAction?.(false),
    setActionFilter: (next: typeof filter) => { filter = next; }, action: () => { if (filter?.()) return true; moves?.action(); return true; },
    setNetTap() {},
  } as unknown as WalkMode;
  const hud = { setExtraMarks: vi.fn(), setDefuseTimer: vi.fn(), setHoldBar: vi.fn(), setBombCarrier: vi.fn(),
    postMessage: vi.fn(), setAction: vi.fn(), setClimbPrompt: vi.fn(), setNearbyAction: vi.fn() };
  const objectives = walkingObjectives({ walk, client: () => client as never, enabled: () => true, respawnInputActive: () => false,
    world: { world: () => world, doors: { target: () => null, action: () => false }, gates: { press: () => false, present: () => {} },
      supportsSwitch: () => true, setActionPressure: () => {} },
    hands: { start: vi.fn() }, pistol: () => false, sound: () => null, hud,
    setGearVisible: () => {}, teamOf: () => 'seal', bodyAt: () => FEET, clips: null,
    grenade: { c4Target: () => grenades.c4Target(), plantC4: () => grenades.plantC4() },
    launcherUp: () => launcher,
  } as unknown as WalkingObjectivesDeps);
  objectives.follow();
  const frames = (seconds: number) => { for (let t = 0; t < seconds - 1e-9; t += 1 / 60) grenades.frame(1 / 60, 1 / 60); };
  const press = () => { objectives.input({ ...noInput(), action: true }, 1 / 60); objectives.input(noInput(), 1 / 60); };
  return { world, grenades, objectives, hud, sent, frames, press, startBody,
    dispose: () => { objectives.dispose(); grenades.dispose(); } };
}

/** The full page's plant on the same world: `GrenadeThrower` (`../src/matchThrow`'s source), its `place` sent through a `ThrowWire`. */
function fullPage(shield: number, o: { hurts?: () => number } = {}) {
  const g = ground(), grid = groundGrid(g), world = new WorldState(meta(shield), g, grid);
  world.applyInitial();
  const sent: ClientEvent[] = [];
  const wire = new ThrowWire({ client: () => ({ state: 'open', lastSeq: () => 42, send: (ev: ClientEvent) => { sent.push(ev); } }) as never });
  const core = new GrenadeThrower({ grid: () => grid, hullGrid: () => grid, view: () => 'third', online: () => true, snapshot: () => SNAP,
    handPoint: () => [35, 12, -8], aim: () => AIM, startBody: () => BODY as never, ...(o.hurts ? { hurts: o.hurts } : {}) });
  core.setRecords([{ record: C4, piercing: 0 }]);
  core.setWorld(() => world);
  core.setKit(['C4', null, null]);
  core.on('place', (info) => { wire.throwEvent(info.item, info.pos, info.facing, info); });
  const frames = (seconds: number) => { for (let t = 0; t < seconds - 1e-9; t += 1 / 60) core.update(1 / 60, 1 / 60); };
  return { core, sent, frames };
}

describe('LITE-BREACH part 1: C4 on the Lite (LATER 3007 (a))', () => {
  it('a Lite SEAL facing a qualifying barrier (shield 17) gets the C4 context, and its press sends the plant the full page sends', () => {
    const l = lite(17), f = fullPage(17);
    l.frames(1 / 3); f.frames(1 / 3);                                // past C4_AIM_SETTLE_S (0.2 s) on both
    expect(f.core.c4Target()).not.toBeNull();
    expect(l.grenades.c4Target()).toBe(f.core.c4Target());           // the same destructible
    expect(l.startBody).toHaveBeenCalled();                          // the core asks the walk's body, as `../src/matchThrow` lends it
    expect(l.objectives.report().context).toBe('c4');
    l.objectives.frame();
    expect(l.hud.setNearbyAction).toHaveBeenLastCalledWith([{ prompt: 'c4' }]);
    l.press();
    expect(f.core.plantC4()).toBe(true);
    l.frames(3); f.frames(3);
    const liteThrows = l.sent.filter((ev) => ev.type === 'throw'), fullThrows = f.sent.filter((ev) => ev.type === 'throw');
    expect(fullThrows).toHaveLength(1);
    expect(liteThrows).toEqual(fullThrows);
    expect(liteThrows[0]).toMatchObject({ kind: 'C4', target: f.core.c4Target() ?? 0, surface: { path: DI, point: [X, 12, 0] } });
    // ROOM-HAND: the item in the hand told as `../src/matchThrow`'s `equip` tells it (`handEvent`), C4's id while it is up.
    expect(l.sent.filter((ev) => ev.type === 'hand').map((ev) => (ev as { item: number | null }).item)).toEqual([C4.id, null]);
    expect(l.grenades.kit.left('C4')).toBe(f.core.stats().leftByItem.C4);
    l.dispose();
  });

  it('a barrier the charge does not qualify for (shield 21, the MP61 base\'s) gets neither the context nor a plant', () => {
    const l = lite(21), f = fullPage(21);
    l.frames(1 / 3); f.frames(1 / 3);
    expect(f.core.c4Target()).toBeNull();
    expect(l.grenades.c4Target()).toBeNull();
    expect(l.objectives.report().context).toBeNull();
    l.objectives.frame();
    expect(l.hud.setNearbyAction).toHaveBeenLastCalledWith(null);
    l.press();
    expect(f.core.plantC4()).toBe(false);
    l.frames(3);
    expect(l.sent.filter((ev) => ev.type === 'throw')).toEqual([]);
    l.dispose();
  });

  it('a rocket launcher in the hand refuses the offer (CHARGE_OFFER_LAUNCHER_READING), as the full page\'s picker does', () => {
    const l = lite(17, true);
    l.frames(1 / 3);
    expect(l.grenades.c4Target()).not.toBeNull();
    expect(l.objectives.report().context).toBeNull();
    l.press(); l.frames(3);
    expect(l.sent.filter((ev) => ev.type === 'throw')).toEqual([]);
    l.dispose();
  });

  it('the report no longer lists C4 among the unsupported actions; what the Lite still lacks of it is named', () => {
    const l = lite(17);
    expect(l.objectives.report().unsupported.join(' ')).not.toMatch(/C4/);
    expect(l.grenades.report().unsupported).toContain('the own C4\'s fuse bar');
    l.dispose();
  });

  it('F1 (R4P-248): a non-lethal hit during Put on wall cancels the plant on the Lite as on the full page -- no throw', () => {
    // `../src/grenadeCore` `update`: a `hurts` count above the one seen cancels a release not yet out (`hitCancel`;
    // D4:L453015); `../src/matchThrow` lends `NetPage.ownHurts`. The count rises once inside the clip, before its callback.
    let count = 0;
    const l = lite(17, false, { hurts: () => count }), f = fullPage(17, { hurts: () => count });
    l.frames(1 / 3); f.frames(1 / 3);
    l.press();
    expect(f.core.plantC4()).toBe(true);
    l.frames(0.3); f.frames(0.3);                                    // inside Put on wall (C4_PLANT_SECONDS, 1.098 s)
    count = 1;
    l.frames(3); f.frames(3);
    const throws = (sent: ClientEvent[]) => sent.filter((ev) => ev.type === 'throw');
    expect(throws(f.sent)).toEqual([]);
    expect(throws(l.sent)).toEqual(throws(f.sent));
    expect(l.grenades.kit.left('C4')).toBe(f.core.stats().leftByItem.C4);
    l.dispose();
  });

  it('an item up brings a scope (zoom 5 or more) down to 1, as `../src/matchThrow`\'s equip does; under 5 it stays', () => {
    const zoom = vi.fn();
    const scoped = lite(17, false, { viewState: () => 6, zoomOne: zoom });
    scoped.frames(1 / 3); scoped.press();                            // the plant takes C4 up (`equip`)
    expect(zoom).toHaveBeenCalledOnce();
    scoped.dispose();
    const low = vi.fn();
    const aimed = lite(17, false, { viewState: () => 4, zoomOne: low });
    aimed.frames(1 / 3); aimed.press();
    expect(low).not.toHaveBeenCalled();
    aimed.dispose();
  });
});
