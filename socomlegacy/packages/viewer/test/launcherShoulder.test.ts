// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Group, Matrix4, PerspectiveCamera, Quaternion, Scene, Vector3, type Object3D } from 'three';
import { FsAssetSource } from '@s2u/archive/node';
import { GAME_FRAME_DT, SEAL_TUNING, type KitRound, type KitTable, type Loadout, type ThrowableRecord } from '@s2u/scene';
import { PLAY_CLIPS } from '../src/animator';
import { buildBody, type BodyView } from '../src/bodyView';
import { FlyCamera } from '../src/camera';
import { KitRounds } from '../src/firearms';
import { launcherCarryMatrix } from '../src/heldItem';
import { LAUNCHER_LOWER_END_READING } from '../src/launcherHang';
import { DEFAULT_LIGHTING } from '../src/lighting';
import { loadMap, type LoadedMap } from '../src/loadMap';
import { clipsFromPack, motionTableFromArchive } from '../src/motionTable';
import { ACTION_CODES, BodyFlag, type BodyState } from '../src/net/protocol';
import { Play, type PlayClips } from '../src/play';
import { firstLauncher, RemotePlayers, type HeldRef, type SideKit } from '../src/remotePlayers';
import { RocketLauncher, type RocketSource } from '../src/rocket';
import { packGround, WalkMode, type GroundData, type PlaySnapshot } from '../src/walk';

/**
 * LATER 2397 (lane SIM-LAUNCHERS, step A; SIMULATION track; a reading, pending review) on a REAL body and the disc's
 * clips (the repository's fixtures: `RUN/MP2.ZDB`'s SEAL, `RUN/MOTION_P.ZAR`'s clips, `RUN/READERC.ZAR`'s motion table;
 * skipped, and said so, without them). The owner on the live v0.4.41: "the rpg doesnt look like it renders on ones
 * shoulder". The original (LAUNCHERS-3P-r0004, a capture): on every raise of both launchers the body's `launcher` node is
 * under `rhand` (`FUN_005a6d30` D:L462120-462126) at the local t (1.184, 0.969, -0.121), q (0.452, 0.174, -0.359, 0.798),
 * 1.534 u from the hand, through the idle and the turn step -- the clip's own `launcher` track; ours at v0.4.41
 * (QUEUE-R1743-r0441, LAUNCHERS-RED, a rendered browser run) hung the model on the `rifle` node, 6.301 u from the hand.
 * The red is the DRAWN MODEL: its parent, its place, its turn and its launch point.
 *
 * The captured tick counts (LAUNCHERS-3P-r0004, game frames): the rifle off the hand 11-12 ticks into a 43-tick raise and
 * back +31 into the lower (`FUN_00588bc0` D:L446356-446364, the 0.27 callback); the page plays the disc's
 * `seal_rifle2launcher` (35 keys, playback 1.5: its phase 1 / 1.4571 a second), so 0.27 is crossed on the 12th frame
 * forward and on the 31st reversed -- those two agree. The launcher's own return to `spinehi` is the still lower's END
 * (`FUN_005a60d0` D:L461769-461820), which the page takes from its walk's launcher set (`WalkMode.launcherSetOn`): run
 * here on `WalkMode`'s own clock, game frame by game frame, it falls on the 42nd frame to the rifle and the 41st to the
 * pistol where the capture has +43 and +42 -- ONE FRAME EARLY, not capture-matched: `LAUNCHER_LOWER_END_READING`.
 */

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(here, '../../../test-fixtures'));
const NEEDS = ['RUN/MP2.ZDB', 'RUN/MOTION_P.ZAR', 'RUN/READERC.ZAR'];
const HAVE = NEEDS.every((p) => existsSync(join(FIXTURES, p)));
const read = (p: string): Uint8Array => new Uint8Array(readFileSync(join(FIXTURES, p)));
const DT = 1 / 30;

/** LAUNCHERS-3P-r0004: the raised `launcher` node's local under `rhand`, both launchers. */
const RAISED_T = [1.184, 0.969, -0.121] as const;
const RAISED_Q = [0.452, 0.174, -0.359, 0.798] as const;
/** A stand-in firepoint on the drawn model, in its own frame (the launch point's transform is the test, not the AT4's node). */
const FIRE: [number, number, number] = [10, 1, 0.5];

let map: LoadedMap | undefined;
let clips: PlayClips | undefined;
const loaded = async (): Promise<{ map: LoadedMap; clips: PlayClips }> => {
  map ??= await loadMap(new FsAssetSource(FIXTURES), 'RUN/MP2.ZDB');
  if (!clips) {
    const table = motionTableFromArchive(read('RUN/READERC.ZAR'));
    clips = { clips: clipsFromPack(read('RUN/MOTION_P.ZAR'), [...PLAY_CLIPS]), table: table ? [...table] : null };
  }
  return { map, clips };
};

const IDLE = { state: 'idle', forward: 0, right: 0, cls: -1 } as const;
const snap = (stance: 'stand' | 'crouch', action: PlaySnapshot['action'] = null, yaw = 0, turnRate = 0): PlaySnapshot => ({
  feet: [0, 0, 0], yaw, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: stance === 'crouch', stance,
  landing: null, jumps: 0, ground: IDLE, action, turnRate,
} as unknown as PlaySnapshot);
const raise = (name: 'rifleToLauncher' | 'pistolToLauncher', reversed: boolean, serial: number): PlaySnapshot['action'] =>
  ({ name, serial, t: 0, seconds: name === 'rifleToLauncher' ? 1.4571 : 1.4375, reversed });

/** The LAW (145) and its HEAT round (185), as `rocketCarry.test.ts` builds them; the model is named `AT4`. */
const HEAT = { name: 'LAW HEAT', id: 185, muzzleVelocity: 200, icon: 'firemode_AT4.tif' } as unknown as ThrowableRecord;
const round = (r: ThrowableRecord): KitRound => ({ record: r, piercing: 0, fireWait: 3, reloadAfterShot: true, reloadDelayAfterShot: 1, icon: r.icon });
const items = new Map([
  [145, { id: 145, name: 'LAW', cls: 'rocketLauncher', magazine: 1, mags: 1, icon: 'AT4_icon.tif', model: 'AT4' }],
  [185, { id: 185, name: 'LAW HEAT', cls: 'rocketRound', magazine: 1, mags: 1, icon: 'firemode_AT4.tif', model: 'AT4_Heat' }],
]);
const TABLE = { arsenal: { items }, records: new Map(), rounds: new Map([[185, round(HEAT)]]) } as unknown as KitTable;
const LOADOUT = [54, 15, 145, 185, 121] as unknown as Loadout;

/** Every object named `name` under `root`. */
function named(root: Object3D, name: string): Object3D[] {
  const out: Object3D[] = [];
  root.traverse((o) => { if (o.name === name) out.push(o); });
  return out;
}

/** The node's local against the capture: t within 0.01 u, q by component within 0.001, either sign. */
function expectRaisedLocal(node: Object3D, what: string): void {
  for (let k = 0; k < 3; k++) expect(Math.abs(node.position.getComponent(k) - RAISED_T[k]!), `${what}: t[${k}]`).toBeLessThan(0.01);
  const q = [node.quaternion.x, node.quaternion.y, node.quaternion.z, node.quaternion.w];
  const sign = q[3]! * RAISED_Q[3] + q[0]! * RAISED_Q[0] + q[1]! * RAISED_Q[1] + q[2]! * RAISED_Q[2] < 0 ? -1 : 1;
  for (let k = 0; k < 4; k++) expect(Math.abs(sign * q[k]! - RAISED_Q[k]!), `${what}: q[${k}]`).toBeLessThan(0.001);
}

/** The page's own body: the real body view, `Play`, the real `RocketLauncher` wired as `./matchThrow` wires it. */
async function own() {
  const { map, clips } = await loaded();
  const body = map.body!;
  let view: BodyView = buildBody(body, map, DEFAULT_LIGHTING);
  const play = new Play();
  play.setBody(view, body);
  play.setClips(clips);
  const rifle = new Group(), pistol = new Group();
  rifle.name = 'rifleModel'; pistol.name = 'pistolModel';
  play.setWeapon(rifle, [{ name: 'firepoint', at: [20, 1, 0] }]);
  play.setSidearm(pistol, []);
  play.setItem('rifle');
  play.setMounts({ rifle: 'hand', pistol: 'holster' });
  const s = { snap: snap('stand'), setOn: false, dead: false };
  const walk = { snapshot: () => s.snap, view: () => 'third' as const, launcherSetOn: () => s.setOn, isDead: () => s.dead } as unknown as Parameters<Play['frame']>[1];
  const source: RocketSource = {
    snapshot: () => s.snap, grid: () => null, aim: () => ({ eye: [0, 15, 0], far: [0, 15, -5000] }),
    heldNode: () => play.heldNode(), carryNode: () => play.launcherNode(),
    model: (name) => { const g = new Group(); g.name = name; return g; },
    points: () => [{ name: 'firepoint', at: FIRE }],
    inHand: () => s.setOn,
  };
  const rocket = new RocketLauncher(source);
  rocket.setKit(TABLE, LOADOUT, new KitRounds(TABLE, LOADOUT));
  rocket.on('equip', () => play.setRifleStowed(rocket.up()));          // `./matchThrow`'s `stowRifle`
  const camera = new PerspectiveCamera();
  const frame = (n = 1): void => { for (let i = 0; i < n; i++) { play.frame(DT, walk, camera); rocket.update(DT); } };
  const rebuild = (): BodyView => { view = buildBody(body, map, DEFAULT_LIGHTING); play.setBody(view, body); return view; };
  return { map, body, view: () => view, play, rocket, s, frame, rifle, pistol, rebuild };
}

/** A flat floor at y 0 over x, z -200..200, as `play.test.ts` lays it. */
const GROUND: GroundData = packGround(
  { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
  [{
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-200, 0, 200, 200, 0, 200, 200, 0, -200, -200, 0, -200]),
  }],
  [{ modelName: 'worldmodel', path: 'worldmodel/floor', first: 0, count: 1 }],
);
const canvas = (): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined;
  c.releasePointerCapture = () => undefined;
  c.hasPointerCapture = () => false;
  return c;
};
const key = (code: string, type: 'keydown' | 'keyup' = 'keydown'): void => { globalThis.dispatchEvent(new KeyboardEvent(type, { code })); };

/**
 * The page's own body on `WalkMode`'s REAL clock (LATER 2397, the second reader's finding 1): the walk's mover, its
 * launcher set and clips laid as `./matchThrow`'s `equip` lays them (`launcherRaised` / `launcherLowered`; the stick's
 * lower gives the set back itself, `onLauncherStickLower`), each game frame the walk's commands run (`GAME_FRAME_DT`, two
 * or three 60 Hz commands), then the body (`Play.frame`), then the launcher (`RocketLauncher.update`), the pages' order.
 * Nothing is set by hand: where the launcher hangs is the walk's set's own answer (`inHand`, `WalkMode.launcherSetOn`).
 */
async function walked(from: 0 | 1) {
  const { map, clips } = await loaded();
  const body = map.body!;
  let view: BodyView = buildBody(body, map, DEFAULT_LIGHTING);
  const play = new Play();
  play.setBody(view, body);
  play.setClips(clips);
  const rifle = new Group(), pistol = new Group();
  rifle.name = 'rifleModel'; pistol.name = 'pistolModel';
  play.setWeapon(rifle, [{ name: 'firepoint', at: [20, 1, 0] }]);
  play.setSidearm(pistol, []);
  play.setItem(from === 1 ? 'pistol' : 'rifle');
  play.setMounts(from === 1 ? { rifle: 'carry', pistol: 'hand' } : { rifle: 'hand', pistol: 'holster' });
  const fly = new FlyCamera(canvas());
  const walk = new WalkMode(fly);
  walk.setGround(GROUND, [0, 0, 0]);
  fly.setPose({ x: 0, y: 40, z: 0, yaw: 0, pitch: 0 });
  walk.setMode('walk');
  const source: RocketSource = {
    snapshot: () => walk.snapshot(), grid: () => null, aim: () => walk.fireAim(),
    heldNode: () => play.heldNode(), carryNode: () => play.launcherNode(),
    inHand: () => walk.launcherSetOn(),                                // as `./matchThrow` wires it
    model: (name) => { const g = new Group(); g.name = name; return g; },
    points: () => [{ name: 'firepoint', at: FIRE }],
  };
  const rocket = new RocketLauncher(source);
  rocket.setKit(TABLE, LOADOUT, new KitRounds(TABLE, LOADOUT));
  rocket.on('equip', (on, _id, by) => {
    play.setRifleStowed(rocket.up());                                // `stowRifle`
    if (by === 'stick') return;                                      // the walk gave its set back on the stick's command
    if (on) walk.launcherRaised(from); else walk.launcherLowered(from);
  });
  walk.onLauncherStickLower(() => { rocket.lower('stick'); });
  const frame = (n = 1): void => {
    for (let i = 0; i < n; i++) { walk.frame(GAME_FRAME_DT); play.frame(GAME_FRAME_DT, walk, fly.camera); rocket.update(GAME_FRAME_DT); }
  };
  const place = (): string[] => named(view.group, 'AT4').map((m) => `${m.parent?.name}/${m.parent?.parent?.name}`);
  const rebuild = (): BodyView => { view = buildBody(body, map, DEFAULT_LIGHTING); play.setBody(view, body); return view; };
  const dispose = (): void => { key('KeyW', 'keyup'); walk.unbindKey(); };
  return { body, view: () => view, play, rocket, walk, frame, place, rifle, pistol, rebuild, dispose };
}

describe.skipIf(!HAVE)(`LATER 2397: the raised launcher on the shoulder, the page's own body${HAVE ? '' : ' -- skipped: no fixtures (RUN/MP2.ZDB, MOTION_P.ZAR, READERC.ZAR)'}`, () => {
  it('raised, crouched idle and turn step: the model on the `launcher` node under `rhand`, the node at the capture\'s local, 1.534 u from the hand at four yaws, the rocket from the model\'s firepoint there', async () => {
    const o = await own();
    o.s.snap = snap('crouch');
    o.frame(5);
    expect(o.rocket.selectSlot(1)).toBe(true);
    o.s.setOn = true;
    o.frame(60);
    const models = named(o.view().group, 'AT4');
    expect(models, 'one AT4 drawn').toHaveLength(1);
    const node = models[0]!.parent!;
    expect(node.name, 'the model\'s node: the launcher\'s own (was the rifle\'s)').toBe('launcher');
    expect(node.parent?.name, 'the node under the right hand').toBe('rhand');
    expect(models[0]!.position.length(), 'the model at the node\'s identity in the hand').toBeLessThan(1e-6);
    for (let i = 0; i < 30; i++) { o.frame(); expectRaisedLocal(node, `idle frame ${i}`); }
    // The turn step (the crouch's `Crouch step`, `seal_launcher_step` under the launcher's set).
    for (let i = 0; i < 30; i++) { o.s.snap = snap('crouch', null, i, SEAL_TUNING.turnMaxRate * 0.5); o.frame(); expectRaisedLocal(node, `step frame ${i}`); }
    const rhand = node.parent!;
    for (const yaw of [0, 90, 180, 270]) {
      o.s.snap = snap('crouch', null, yaw);
      o.frame(3);
      o.view().group.updateMatrixWorld(true);
      const at = node.getWorldPosition(new Vector3()), hand = rhand.getWorldPosition(new Vector3());
      expect(Math.abs(at.distanceTo(hand) - 1.534), `yaw ${yaw}: 1.534 u from the hand`).toBeLessThan(0.01);
    }
    // The launch point: the model's firepoint through the node on the hand, at the capture's local.
    o.s.snap = snap('crouch');
    o.frame(3);
    const e = o.rocket.pull();
    expect(e, 'a rocket leaves').not.toBeNull();
    o.view().group.updateMatrixWorld(true);
    const local = new Matrix4().compose(new Vector3(...RAISED_T), new Quaternion(...RAISED_Q).normalize(), new Vector3(1, 1, 1));
    const want = new Vector3(...FIRE).applyMatrix4(local).applyMatrix4(rhand.matrixWorld);
    expect(new Vector3(...e!.from).distanceTo(want), 'the launch point').toBeLessThan(0.1);
  }, 60_000);

  it("raised from the rifle, on WalkMode's own clock: the rifle in the hand to the 11th frame, on its carry from the 12th, drawn throughout; lowered: back in the hand on the 31st; the launcher in the hand while the walk's set lasts, on spinehi from its 42nd frame (the capture's +43: LAUNCHER_LOWER_END_READING)", async () => {
    const o = await walked(0);
    expect(o.body.carries?.rifle, 'MP2\'s SEAL carries the rifle gear (character.rdr)').toBeTruthy();
    expect(LAUNCHER_LOWER_END_READING).toEqual({ ours: { rifle: 42, pistol: 41 }, captured: { rifle: 43, pistol: 42 } });
    o.frame(10);
    expect(o.play.weaponStats().mounts.rifle).toBe('hand');
    expect(o.rocket.selectSlot(1, 0)).toBe(true);
    expect(o.walk.launcherSetOn(), 'the raise lays the walk\'s set').toBe(true);
    for (let k = 1; k <= 43; k++) {
      o.frame();
      expect(o.play.weaponStats().mounts.rifle, `raise frame ${k}`).toBe(k <= 11 ? 'hand' : 'carry');
      expect(o.rifle.visible, `raise frame ${k}: the rifle drawn`).toBe(true);
      expect(o.place(), `raise frame ${k}: one model, in the hand`).toEqual(['launcher/rhand']);
    }
    o.frame(20);
    expect(o.play.weaponStats().mounts.rifle).toBe('carry');
    expect(o.rifle.visible).toBe(true);
    o.rocket.lower();
    const end = LAUNCHER_LOWER_END_READING.ours.rifle;
    for (let k = 1; k <= end + 2; k++) {
      o.frame();
      const held = k < end;                                            // the walk's set: on through frame end - 1
      expect(o.walk.launcherSetOn(), `lower frame ${k}: the walk's set`).toBe(held);
      expect(o.place(), `lower frame ${k}`).toEqual([held ? 'launcher/rhand' : 'launcher/spinehi']);
      expect(o.play.weaponStats().mounts.rifle, `lower frame ${k}`).toBe(k <= 30 ? 'carry' : 'hand');
      expect(o.rifle.visible, `lower frame ${k}: the rifle drawn`).toBe(true);
    }
    expect(LAUNCHER_LOWER_END_READING.captured.rifle - end, 'one frame early against LAUNCHERS-3P-r0004').toBe(1);
    const model = named(o.view().group, 'AT4')[0]!;
    const want = { p: new Vector3(), q: new Quaternion(), s: new Vector3() };
    new Matrix4().fromArray(launcherCarryMatrix()).decompose(want.p, want.q, want.s);
    expect(model.position.distanceTo(want.p), 'the gear\'s offset on the model').toBeLessThan(1e-5);
    expect(model.parent!.position.length(), 'and the node at its own identity: the offset applied once').toBeLessThan(1e-6);
    o.dispose();
  }, 60_000);

  it("raised from the pistol, on WalkMode's own clock: the rifle on its carry throughout; the pistol into its holster on the 6th frame and back on the 36th of the lower; the launcher on spinehi from the lower's 41st frame (the capture's +42: LAUNCHER_LOWER_END_READING)", async () => {
    const o = await walked(1);
    expect(o.body.carries?.pistol, 'MP2\'s SEAL carries the pistol gear (character.rdr)').toBeTruthy();
    o.frame(10);
    expect(o.rocket.selectSlot(1, 1)).toBe(true);
    for (let k = 1; k <= 42; k++) {
      o.frame();
      const m = o.play.weaponStats().mounts;
      expect(m.rifle, `raise frame ${k}`).toBe('carry');
      expect(m.pistol, `raise frame ${k}`).toBe(k <= 5 ? 'hand' : 'holster');
      expect(o.rifle.visible && o.pistol.visible, `raise frame ${k}: both drawn`).toBe(true);
    }
    o.frame(10);
    o.rocket.lower();
    const end = LAUNCHER_LOWER_END_READING.ours.pistol;
    for (let k = 1; k <= end + 2; k++) {
      o.frame();
      const held = k < end;
      expect(o.walk.launcherSetOn(), `lower frame ${k}: the walk's set`).toBe(held);
      expect(o.place(), `lower frame ${k}`).toEqual([held ? 'launcher/rhand' : 'launcher/spinehi']);
      const m = o.play.weaponStats().mounts;
      expect(m.rifle, `lower frame ${k}`).toBe('carry');
      expect(m.pistol, `lower frame ${k}`).toBe(k <= 35 ? 'holster' : 'hand');
      expect(o.rifle.visible && o.pistol.visible, `lower frame ${k}: both drawn`).toBe(true);
    }
    expect(LAUNCHER_LOWER_END_READING.captured.pistol - end, 'one frame early against LAUNCHERS-3P-r0004').toBe(1);
    o.dispose();
  }, 60_000);

  it("cut short on WalkMode's own clock -- a knock in the raise, a death, the stick's lower, a body rebuilt, a spawn's kit, a kit with none -- each ends with one model where it belongs", async () => {
    const o = await walked(0);
    o.frame(5);
    expect(o.rocket.selectSlot(1, 0)).toBe(true);
    o.frame(20);
    expect(o.walk.knock({ velocity: [0, 0, 0], fall: 'fallForward' }), 'a knock takes the raise off').toBe(true);
    o.frame(10);
    expect(o.place(), 'the launcher still up: in the hand').toEqual(['launcher/rhand']);
    expect(o.walk.launcherSetOn(), 'the knock leaves the set (R4P-247)').toBe(true);
    expect(o.play.weaponStats().mounts.rifle, 'no raise clip drawn: the rifle stowed').toBe('carry');
    o.walk.setDead(true);
    o.frame(10);
    expect(o.place(), 'dead: one model, where it was').toEqual(['launcher/rhand']);
    o.walk.setDead(false);
    o.frame(30);
    // PAR-83: the stick's lower, on the walk's own command (`launcherStickRan`): the set given back at once.
    key('KeyW');
    for (let i = 0; i < 90 && o.rocket.up(); i++) o.frame();
    key('KeyW', 'keyup');
    expect(o.rocket.up(), 'the stick lowered it').toBe(false);
    expect(o.walk.launcherSetOn()).toBe(false);
    expect(o.place(), 'the stick\'s lower: on the back at once (LAUNCHER_MOVING_LOWER_DRAW_PLACEHOLDER)').toEqual(['launcher/spinehi']);
    o.frame(90);
    expect(o.rocket.selectSlot(1, 0)).toBe(true);
    o.frame(5);
    expect(o.place()).toEqual(['launcher/rhand']);
    const old = o.view();
    o.rebuild();                                                       // a new body while the launcher is up (`Play.setBody`)
    o.frame();
    expect(named(old.group, 'AT4'), 'nothing left on the old body').toHaveLength(0);
    expect(o.place(), 'the new body\'s hand').toEqual(['launcher/rhand']);
    o.rocket.setKit(TABLE, LOADOUT, new KitRounds(TABLE, LOADOUT));    // a spawn's kit: the launcher down,
    o.walk.launcherCleared();                                          // and the walk's set with it (`./matchThrow`)
    o.frame();
    expect(o.place(), 'a spawn: carried').toEqual(['launcher/spinehi']);
    const none = [54, 15, 121, 255, 255] as unknown as Loadout;
    o.rocket.setKit(TABLE, none, new KitRounds(TABLE, none));
    o.frame();
    expect(o.place(), 'a kit with no launcher: none').toEqual([]);
    o.dispose();
  }, 60_000);
});

/** NU-6 F2's stub callback (`remoteLauncher.test.ts`): each firearm's model named for its id, the launcher's `model<id>`. */
const ref = (id: number): HeldRef => { const g = new Group(); g.name = `model${id}`; return { object: g, points: [] }; };
const kitOf: SideKit = (_team, kit) => {
  const k = kit ?? [54, 15, 145, 185, 255];
  const l = firstLauncher(k);
  return { rifle: ref(k[0]!), pistol: ref(k[1]!), loadout: k, ids: [k[0]!, k[1]!], launcher: l === null ? null : ref(l) };
};
const code = (name: 'rifleToLauncher'): number => ACTION_CODES.indexOf(name) + 1;
/** Another player's body over the wire: living, `stance` 0 stand or 1 crouch, its item `weapon`, its action `action`. */
const wire = (stance: 0 | 1, weapon: number, action = 0, reversed = false, serial = 4): BodyState => ({
  id: 2, feet: [0, 0, 0], yaw: 0, pitch: 0, vx: 0, vy: 0, vz: 0,
  flags: BodyFlag.Alive | (stance === 1 ? BodyFlag.Crouched : 0) | (reversed ? BodyFlag.ActionReversed : 0), stance, landing: 0, jumps: 0,
  ground: 0, groundForward: 0, groundRight: 0, groundCls: -1, stickSnaps: 0,
  action, actionSerial: serial, actionT: 0, actionSeconds: 1.4571,
  overlay: 0, overlayT: 0, overlaySeconds: 0, turnRate: 0,
  trav: 0, travFrame: 0, travRootY: Number.NaN, travBlend: 0, travBlendWeight: 0, peek: 0, weapon, slot: 0,
});

describe.skipIf(!HAVE)(`LATER 2397: the same on another player's body (RemotePlayers, the real Play)${HAVE ? '' : ' -- skipped: no fixtures'}`, () => {
  it('raised: the kit\'s launcher on that body\'s own `launcher` node under its `rhand`, at the capture\'s local; lowered: back on its `spinehi` at the gear, once', async () => {
    const { map, clips } = await loaded();
    const scene = new Scene();
    const remote = new RemotePlayers(scene);
    remote.setMap(map, DEFAULT_LIGHTING, kitOf);
    remote.setClips(clips);
    remote.setKit(2, [54, 15, 145, 185, 255]);
    const camera = new PerspectiveCamera();
    const frame = (b: BodyState, n = 1): void => { for (let i = 0; i < n; i++) remote.frame(DT, [b], camera); };
    frame(wire(0, 54), 5);
    let models = named(scene, 'model145');
    expect(models, 'carried before the raise').toHaveLength(1);
    expect(models[0]!.parent?.parent?.name).toBe('spinehi');
    frame(wire(1, 145), 60);                                           // raised: the item the launcher's, crouched in its set
    models = named(scene, 'model145');
    expect(models, 'one model').toHaveLength(1);
    const node = models[0]!.parent!;
    expect(node.name).toBe('launcher');
    expect(node.parent?.name, 'under that body\'s right hand').toBe('rhand');
    expectRaisedLocal(node, 'another body, raised');
    frame(wire(1, 54, code('rifleToLauncher'), true, 5), 30);          // the still lower: in the hand through its clip
    expect(named(scene, 'model145')[0]!.parent?.parent?.name).toBe('rhand');
    frame(wire(0, 54), 2);                                             // its end: back on the carry
    models = named(scene, 'model145');
    expect(models).toHaveLength(1);
    expect(models[0]!.parent?.parent?.name).toBe('spinehi');
    expect(models[0]!.parent!.position.length(), 'the carry node at its identity: the gear applied once').toBeLessThan(1e-6);
  }, 60_000);
});
