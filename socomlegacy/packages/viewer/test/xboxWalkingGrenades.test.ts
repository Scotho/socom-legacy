import { describe, expect, it, vi } from 'vitest';
import { buildGrid, CLAYMORE, M67, type CollisionOwner, type GridParams, type WorldPoly } from '@s2u/scene';
import { walkingGrenades } from '../src/xboxPrototype/walkingGrenades';
import { RocketLauncher } from '../src/rocket';
import { launcherKitRounds } from '../src/net/pickupRules';

/** The lightweight match's throwables, first part: another player's grenade as the room tells it. */
function deck() {
  const poly: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/deck', region: 0, ditype: 2, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-100, 0, 100, 100, 0, 100, 100, 0, -100, -100, 0, -100]),
  };
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/deck0', first: 0, count: 1 }];
  return buildGrid(params, [], [], [poly], owners);
}

it('unrelated firearm/ammo kits keep spent launcher rounds and its active state; a launcher claim alone installs its accepted round', () => {
  const setKit = vi.spyOn(RocketLauncher.prototype, 'setKit');
  const loadout = [62, 4, 145, 0, 0, 185];
  const table = { rounds: new Map(), throwables: new Map(), arsenal: { byName: new Map(), items: new Map([
    [145, { id: 145, name: 'Fixture LAW', cls: 'rocketLauncher' }],
    [185, { id: 185, name: 'Fixture LAW round', cls: 'rocketRound', magazine: 1, mags: 1 }],
  ]) } } as never;
  const grenades = walkingGrenades({ table, models: [], grid: () => null, hull: () => null, snapshot: () => null, view: () => 'third' as never,
    feet: () => [0, 0, 0], dead: () => false, fly: { shakeScreen() {} }, effects: null, sound() {}, ownId: () => 1,
    own: { play: { partPoint: () => null }, walk: { mode: () => 'walk', fireAllowed: () => true, fireAim: () => null, hold: () => true } as never,
      pose: { letGo() {} } as never, client: () => null, loadout: () => loadout as never, pistol: () => false, viewState: () => 0,
      handSeq: seq => seq, suspendFirearm() {}, hand: () => null } });
  try {
    grenades.spawn(); const rounds = setKit.mock.calls[0]![2];
    expect(rounds.ring(185)?.fire()).toBe(true); expect(grenades.pickupKit()![5]!.rounds).toBe(0);
    grenades.kitChanged(); expect(setKit).toHaveBeenCalledOnce(); expect(grenades.pickupKit()![5]!.rounds).toBe(0);
    grenades.launcherTaken(2, 5, 1); expect(setKit).toHaveBeenCalledTimes(2); expect(grenades.pickupKit()![5]!.rounds).toBe(1);
  } finally { grenades.dispose(); setKit.mockRestore(); }
});

// Review F2 (#1071): `../src/matchFirearm`'s `launcherTaken` returns on a null round and otherwise hands the launcher the
// shared `launcherKitRounds` (`../src/net/pickupRules`, the room's rule too); the fork does the same, no copied loop.
it('a kit with no launcher round leaves the launcher untouched; a launcher round takes the shared launcherKitRounds', () => {
  const setKit = vi.spyOn(RocketLauncher.prototype, 'setKit');
  const loadout = [62, 4, 145, 0, 0, 185];
  const table = { rounds: new Map(), throwables: new Map(), arsenal: { byName: new Map(), items: new Map([
    [145, { id: 145, name: 'Fixture LAW', cls: 'rocketLauncher' }],
    [185, { id: 185, name: 'Fixture LAW round', cls: 'rocketRound', magazine: 1, mags: 1 }],
  ]) } } as never;
  const grenades = walkingGrenades({ table, models: [], grid: () => null, hull: () => null, snapshot: () => null, view: () => 'third' as never,
    feet: () => [0, 0, 0], dead: () => false, fly: { shakeScreen() {} }, effects: null, sound() {}, ownId: () => 1,
    own: { play: { partPoint: () => null }, walk: { mode: () => 'walk', fireAllowed: () => true, fireAim: () => null, hold: () => true } as never,
      pose: { letGo() {} } as never, client: () => null, loadout: () => loadout as never, pistol: () => false, viewState: () => 0,
      handSeq: seq => seq, suspendFirearm() {}, hand: () => null } });
  try {
    grenades.spawn(); const rounds = setKit.mock.calls[0]![2];
    expect(rounds.ring(185)?.fire()).toBe(true);
    const held = grenades.heldRounds();
    grenades.launcherTaken(0, null, 0);
    expect(setKit).toHaveBeenCalledOnce();                 // the launcher and its pending state not cleared
    expect(grenades.heldRounds()).toEqual(held);
    const expected = launcherKitRounds(rounds, table, loadout as never, loadout[5]!, 1).held();
    grenades.launcherTaken(2, 5, 1);
    expect(setKit).toHaveBeenCalledTimes(2);
    expect(setKit.mock.calls[1]![2].held()).toEqual(expected);
    expect(grenades.heldRounds()).toEqual(expected);
  } finally { grenades.dispose(); setKit.mockRestore(); }
});

describe('the lightweight match: another player\'s grenade', () => {
  const mount = () => {
    const grid = deck(), heard: string[] = [], shakes: unknown[] = [];
    const grenades = walkingGrenades({ table: null, models: [M67.model], grid: () => grid, hull: () => grid, snapshot: () => null, view: () => 'third' as never,
      feet: () => [0, 0, 0], dead: () => false, fly: { shakeScreen: (s) => { shakes.push(s); } }, effects: null,
      sound: (name) => { heard.push(name); }, ownId: () => 1 });
    return { grenades, heard, shakes };
  };

  it('is drawn as its record\'s model from the room\'s event, flies, and goes off with its sound; then it is gone', () => {
    const { grenades, heard } = mount();
    grenades.event({ type: 'grenade', id: 2, kind: M67.name, from: [0, 12, 0], velocity: [20, 30, 0], pid: 7 } as never);
    grenades.frame(1 / 30, 1 / 30);
    expect(grenades.objects).toHaveLength(1);
    expect(grenades.objects[0]!.model).toBe(M67.model);
    const first = [...grenades.objects[0]!.matrix.slice(12, 15)];
    for (let i = 0; i < 15; i++) grenades.frame(1 / 30, 1 / 30);
    const later = [...grenades.objects[0]!.matrix.slice(12, 15)];
    expect(later[0]).toBeGreaterThan(first[0]!);                       // it travelled along its throw
    for (let i = 0; i < 30 * 12 && grenades.report().explosions === 0; i++) grenades.frame(1 / 30, 1 / 30);
    expect(grenades.report().explosions).toBe(1);
    expect(grenades.report().withoutAnimation).toBe(1);                // no effect data here: the animation's name goes to the sound
    expect(heard.length).toBeGreaterThan(0);
    for (let i = 0; i < 30 * 12; i++) grenades.frame(1 / 30, 1 / 30);
    expect(grenades.objects).toHaveLength(0);
    grenades.dispose();
  });

  it('ignores the page\'s own throw and a model the map does not hold is counted, not drawn', () => {
    const { grenades } = mount();
    grenades.event({ type: 'grenade', id: 1, kind: M67.name, from: [0, 12, 0], velocity: [20, 30, 0], pid: 8 } as never);
    grenades.frame(1 / 30, 1 / 30);
    expect(grenades.report().launched).toBe(0);
    expect(grenades.objects).toHaveLength(0);
    const bare = walkingGrenades({ table: null, models: [], grid: () => null, hull: () => null, snapshot: () => null, view: () => 'third' as never,
      feet: () => null, dead: () => false, fly: { shakeScreen: () => {} }, effects: null, sound: () => {}, ownId: () => 1 });
    bare.event({ type: 'grenade', id: 2, kind: M67.name, from: [0, 12, 0], velocity: [20, 30, 0], pid: 9 } as never);
    bare.frame(1 / 30, 1 / 30);
    expect(bare.report().missingModels).toBe(1);
    expect(bare.objects).toHaveLength(0);
    grenades.dispose(); bare.dispose();
  });
});

/**
 * LATER 929/930 on the Xbox page (product track; the page's source answers `online: () => true`): a placed charge the
 * room refused `stale` is taken back through the page's `staleThrow` -> `GrenadeCore.giveBack` (its drawn copy gone,
 * the charge back), and a PMN copy is never tripped by the page's own proximity test (`roomTrips`): the room's
 * `detonate` is the one trip.
 */
describe('the lightweight match: LATER 929/930 (the room tells and trips the charges)', () => {
  const PMN_RECORD = { ...CLAYMORE, name: 'PMN Mine', id: 158, fuse: 8, removal: 10, explosionDamage: 6.5, explosionRadius: 40, proximity: 10, model: 'pmn', icon: 'pmn.tif', capacity: 4 };
  const frames = (g: { frame(dt: number, real: number): void }, seconds: number): void => { for (let t = 0; t < seconds - 1e-9; t += 1 / 30) g.frame(1 / 30, 1 / 30); };
  const snapAt = (feet: [number, number, number]) => ({ feet, yaw: 0, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand', landing: null, jumps: 0 }) as never;

  it('RED: LATER 929 -- a claymore the room refused stale is taken back: its copy gone, the charge back', () => {
    const grid = deck(), sent: { type: string; seq?: number; kind?: string }[] = [];
    let seq = 40;
    const client = { state: 'open', role: 'player', lastSeq: () => seq, send: (m: { type: string }) => { sent.push(m); } };
    const loadout = [0, 0, CLAYMORE.id, 0, 0];
    const grenades = walkingGrenades({ table: null, models: [CLAYMORE.model], grid: () => grid, hull: () => grid, snapshot: () => snapAt([0, 0, 0]), view: () => 'third' as never,
      feet: () => [0, 0, 0], dead: () => false, fly: { shakeScreen: () => {} }, effects: null, sound: () => {}, ownId: () => 1,
      own: {
        play: { partPoint: () => [2, 12, -8] }, walk: { hold: () => true, fireAim: () => null, fireAllowed: () => true, mode: () => 'walk' } as never,
        pose: { start: () => true, cut: () => {}, released: () => {}, letGo: () => {} } as never,
        client: () => client as never, loadout: () => loadout as never, pistol: () => false, viewState: () => 0, handSeq: (s) => s,
        suspendFirearm: () => {}, hand: () => null,
      } });
    grenades.spawn();
    expect(grenades.kit.selectEquipment(1)).toBe(true);
    grenades.trigger(true); frames(grenades, 3); grenades.trigger(false); frames(grenades, 0.5);
    const placed = sent.filter((m) => m.type === 'throw' && m.kind === 'Claymore');
    expect(placed).toHaveLength(1);
    expect(grenades.report().shown).toBe(1);
    expect(grenades.kit.left('Claymore')).toBe(CLAYMORE.capacity - 1);
    seq++;
    grenades.event({ type: 'stale', request: 'throw', seq: placed[0]!.seq! } as never);
    expect(grenades.report().stale).toBe(1);
    expect(grenades.report().shown).toBe(0);                          // trunk: the refused copy stays drawn
    expect(grenades.kit.left('Claymore')).toBe(CLAYMORE.capacity);
    grenades.dispose();
  });

  it('RED: LATER 930 -- a PMN copy is not tripped by the page\'s own feet inside 10 u; the room\'s `detonate` sets it off', () => {
    const grid = deck();
    let feet: [number, number, number] = [90, 0, 90];
    const table = { throwables: new Map([[PMN_RECORD.id, PMN_RECORD]]), rounds: new Map(), arsenal: { items: new Map(), byName: new Map() } } as never;
    const grenades = walkingGrenades({ table, models: ['pmn'], grid: () => grid, hull: () => grid, snapshot: () => snapAt(feet), view: () => 'third' as never,
      feet: () => feet, dead: () => false, fly: { shakeScreen: () => {} }, effects: null, sound: () => {}, ownId: () => 1 });
    grenades.event({ type: 'grenade', id: 2, kind: 'PMN Mine', from: [40, 0.1, 0], velocity: [1, 0, 0], pid: 5 } as never);
    frames(grenades, PMN_RECORD.fuse + 0.5);                         // armed, no one near
    expect(grenades.report().explosions).toBe(0);
    feet = [43, 0, 0];                                              // the page's own feet 3 u from it
    frames(grenades, 1);
    expect(grenades.report().explosions).toBe(0);                   // trunk: the page trips its copy itself
    grenades.event({ type: 'detonate', pid: 5 } as never);
    frames(grenades, 0.5);
    expect(grenades.report().explosions).toBe(1);
    grenades.dispose();
  });
});

/**
 * The launcher's own waits under a held trigger, as `../src/matchThrow`'s (`matchThrow.test.ts`, "a held launcher pull
 * waits out the launcher's own wait"; `FUN_005c77f0`, r4 D4:L518112-518302, the RPG's lock D4:L518305-518345).
 */
describe("the lightweight match: a held launcher pull waits out the launcher's own wait (FUN_005c77f0)", () => {
  const round = (name: string, id: number) => ({ record: { ...M67, name, id, muzzleVelocity: 200, gravity: 0, armingDistance: 0, impact: true },
    piercing: 0, fireWait: 3, reloadAfterShot: true, reloadDelayAfterShot: 1, icon: '' });
  const table = { throwables: new Map(), rounds: new Map([[185, round('LAW HEAT', 185)], [186, round('RPG', 186)]]), arsenal: { byName: new Map(), items: new Map([
    [145, { id: 145, name: 'LAW', cls: 'rocketLauncher', magazine: 1, mags: 1 }], [185, { id: 185, name: 'LAW HEAT', cls: 'rocketRound', magazine: 5, mags: 1 }],
    [146, { id: 146, name: 'RPG LAUNCHER', cls: 'rocketLauncher', magazine: 1, mags: 1 }], [186, { id: 186, name: 'RPG', cls: 'rocketRound', magazine: 5, mags: 1 }],
  ]) } } as never;
  function up(launcher: 145 | 146) {
    const loadout = [62, 4, launcher, launcher === 145 ? 185 : 186, 0], sent: string[] = [];
    let seq = 1, thrownAt = 0;                                       // a command a frame, and the one the last throw named
    const client = { state: 'open', role: 'player', lastSeq: () => seq, send: (m: { type: string; kind?: string; seq?: number }) => { if (m.type === 'throw') { sent.push(m.kind!); thrownAt = m.seq!; } } };
    const snap = { feet: [0, 0, 0], yaw: 0, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand', landing: null, jumps: 0 };
    const grenades = walkingGrenades({ table, models: [], grid: () => null, hull: () => null, snapshot: () => snap as never, view: () => 'third' as never,
      feet: () => [0, 0, 0], dead: () => false, fly: { shakeScreen() {} }, effects: null, sound() {}, ownId: () => 1,
      own: { play: { partPoint: () => null }, walk: { mode: () => 'walk', fireAllowed: () => true, fireAim: () => ({ eye: [0, 60, 0], far: [0, 60, -5000] }), hold: () => true } as never,
        pose: { letGo() {} } as never, client: () => client as never, loadout: () => loadout as never, pistol: () => false, viewState: () => 0,
        handSeq: seq => seq, suspendFirearm() {}, hand: () => null } });
    grenades.spawn();
    expect(grenades.kit.selectEquipment(1)).toBe(true);
    let f = 0;
    const left: number[] = [], seen = () => sent.filter(k => k === 'LAW HEAT' || k === 'RPG').length;
    const run = (n: number) => { for (let i = 0; i < n; i++) { const was = seen(); seq++; grenades.frame(1 / 60, 1 / 60); if (seen() > was) left.push(f); f++; } };
    const trigger = (on: boolean) => { const was = seen(); grenades.trigger(on); if (seen() > was) left.push(f); };
    const refused = () => grenades.event({ type: 'stale', request: 'throw', seq: thrownAt } as never);
    return { grenades, run, trigger, left, refused };
  }

  it('pressed 0.5 s before the take-up ends and held: one rocket on the first frame it is over (the 85th), no second', () => {
    const r = up(145);
    r.run(55); r.trigger(true); r.run(600);
    expect(r.left).toEqual([84]);
    r.grenades.dispose();
  });
  it('let go and pressed again in the wait after a rocket, and held: one when it ends (108 game frames); let go first, none', () => {
    const r = up(145);
    r.run(100); r.trigger(true); r.run(30); r.trigger(false); r.run(10); r.trigger(true); r.run(300);
    expect(r.left).toEqual([100, 316]);
    r.trigger(false); r.trigger(true); r.run(10); r.trigger(false); r.run(600);
    expect(r.left).toEqual([100, 316]);
    r.grenades.dispose();
  });
  it("the input's gate closing under a waiting pull (focus lost, a menu, a round screen: `cancelHold`) lets it go; the next press fires", () => {
    const r = up(145);
    r.run(20); r.trigger(true); r.run(10); r.grenades.cancelHold(); r.run(300);
    expect(r.left).toEqual([]);
    r.trigger(true); r.run(1);
    expect(r.left).toEqual([330]);
    r.grenades.dispose();
  });
  it("the RPG: let go and pressed again inside its 1 s lock, and held -- none; let go and pressed, one", () => {
    const r = up(146);
    r.run(100); r.trigger(true); r.run(12); r.trigger(false); r.run(18); r.trigger(true); r.run(600);
    expect(r.left).toEqual([100]);
    r.trigger(false); r.run(1); r.trigger(true); r.run(600);
    expect(r.left).toEqual([100, 731]);
    r.grenades.dispose();
  });
  it('the RPG refused by the room (LATER 503): its lock goes back with its round, so a let-go inside that second is seen and the next press fires', () => {
    const r = up(146);
    r.run(100); r.trigger(true); r.run(6); r.refused(); r.run(30);
    expect(r.left).toEqual([100]);
    r.trigger(false); r.trigger(true); r.run(60);
    expect(r.left).toEqual([100, 136]);
    r.grenades.dispose();
  });
});
