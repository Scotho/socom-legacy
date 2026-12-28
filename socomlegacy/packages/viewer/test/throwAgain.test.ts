// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import type { CollisionOwner, GridParams, WorldPoly } from '@s2u/scene';
import { FlyCamera } from '../src/camera';
import { GrenadeThrower, type GrenadeItem } from '../src/grenade';
import { mountThrowables, type MatchThrowDeps } from '../src/matchThrow';
import { mountFirearm, SWAP_HELD_EDGE_READING, type MatchFirearm } from '../src/matchFirearm';
import { Fire } from '../src/fire';
import { Hud } from '../src/hud';
import { Play, type WeaponInput } from '../src/play';
import { RemotePlayers } from '../src/remotePlayers';
import { PlayerLoadout } from '../src/loadout';
import { packGround, WalkMode, type GroundData, type PlaySnapshot } from '../src/walk';

/**
 * LATER 247 (the owner's report, 2026-10-21): "in matches ... the first grenade throws, but then the next few the arc
 * animation shows but the grenade is not thrown ... switching from one grenade type to the other allows the other nade
 * to throw." The second press, hold and release of the same throwable after the first throw's clip is waited out must
 * throw as the first did: the release request (`FUN_005be9a0`'s hand-grenade branch, D:L475490-475511) pushes the clip
 * and the hand opens at its timer (`FUN_005c1970`), one spent, the next of the same in the hand (`finishThrow`).
 *
 * Two rigs: the thrower alone over a still snapshot, online (`GrenadeSource.online`: NET-CAP asked) and offline; and the
 * part (`./matchThrow` `mountThrowables`) on the real `WalkMode` over a floor, the trigger through `hands.trigger`, with a
 * room (`net`) and without -- the throw's hold laid on the walk (`throwStart` -> `WalkMode.hold`) as both pages lay it.
 */

const DT = 1 / 60;
const KINDS: readonly GrenadeItem[] = ['M67', 'AN-M8', 'Mark141', 'HE'];

/** What one throw attempt came to. */
interface Attempt { arc: boolean; started: boolean; thrown: boolean; spent: number; phase: string }

// ---- rig 1: the thrower alone ---------------------------------------------------------------------------------------

const STILL = {
  feet: [100, 50, 200], yaw: 90, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand',
  landing: null, jumps: 0,
};

function bare(online: boolean, kit: (string | null)[]) {
  let hold: { clip: string; serial: number } | null = null;
  let serial = 0;
  const snapshot = (): PlaySnapshot => ({ ...STILL, ...(hold ? { hold: hold.clip, holdSerial: hold.serial } : {}) }) as unknown as PlaySnapshot;
  const g = new GrenadeThrower({ grid: () => null, snapshot, view: () => 'third' as never, online: () => online });
  g.setKit(kit);
  let started = 0, thrown = 0;
  g.on('throwStart', (s) => { started++; hold = { clip: s.hold, serial: ++serial }; });
  g.on('throw', () => { thrown++; });
  /** One update; the body's hold off once the throw's clip is done, as the mover's one-shot ends. */
  const frame = (): void => {
    g.update(DT);
    if (g.phase() !== 'throwing') hold = null;
  };
  const attempt = (holdSeconds = 0.5): Attempt => {
    const s0 = started, t0 = thrown, left0 = g.stats().left;
    g.pull();
    let arc = false;
    for (let i = 0; i < Math.round(holdSeconds / DT); i++) { frame(); arc ||= g.stats().arc?.visible === true || g.phase() === 'holding'; }
    g.release();
    for (let i = 0; i < 3 * 60 && g.phase() !== 'ready' && g.phase() !== 'holstered'; i++) frame();
    for (let i = 0; i < 30; i++) frame();                           // the clip waited out, and a beat more
    return { arc, started: started > s0, thrown: thrown > t0, spent: left0 - g.stats().left, phase: g.phase() };
  };
  return { g, attempt, frame };
}

describe('LATER 247: the same throwable thrown again, the thrower alone (a still SEAL, no hull)', () => {
  for (const online of [false, true]) {
    for (const kind of KINDS) {
      it(`${online ? 'online' : 'offline'}, ${kind}: the second and third press, hold and release each throw, one spent each`, () => {
        const r = bare(online, [kind, null, null]);
        expect(r.g.select(kind)).toBe(true);
        const first = r.attempt();
        const second = r.attempt();
        const third = r.attempt();
        expect([first, second, third]).toEqual([
          { arc: true, started: true, thrown: true, spent: 1, phase: 'ready' },
          { arc: true, started: true, thrown: true, spent: 1, phase: 'ready' },
          { arc: true, started: true, thrown: true, spent: 1, phase: 'ready' },
        ]);
        expect(r.g.held()).toBe(kind);
        expect(r.g.heldSlot()).toBe(2);
        if (kind !== 'Mark141') {
          // Research 361 §2: an exhausted manually selected slot stays in hand; its next trigger is refused.
          expect(r.g.stats().left).toBe(0);
          expect(r.attempt()).toEqual({ arc: false, started: false, thrown: false, spent: 0, phase: 'ready' });
          expect(r.g.held()).toBe(kind);
          expect(r.g.heldSlot()).toBe(2);
        }
      });
    }
  }
});

// ---- rig 2: the part on the real walk -------------------------------------------------------------------------------

const PARAMS: GridParams = { atomCount: 8192, posts: 16, cellDim: 200, cellsX: 4, cellsZ: 4, originX: -400, originZ: -400 };
const FLOOR: WorldPoly = {
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([-400, 0, 400, 400, 0, 400, 400, 0, -400, -400, 0, -400]),
};
const OWNERS: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1 }];
const GROUND: GroundData = packGround(PARAMS, [FLOOR], OWNERS);

/**
 * The part on the real walk. `assembled` (LATER 792): the page's assembly instead of the firearm's and the body's stand-ins
 * -- the one firearm (`mountFirearm`, its hands the part's) and a real `Play`, whose raise steps the controller's trigger
 * edge `+0x118` (`./weaponRaise`) -- in `./main`'s frame order; the trigger pressed through the firearm, as the page does.
 */
function part(online: boolean, kit: (string | null)[], hand: 'rifle' | 'pistol' = 'rifle', assembled = false) {
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined;
  c.releasePointerCapture = () => undefined;
  c.hasPointerCapture = () => false;
  const fly = new FlyCamera(c);
  const walk = new WalkMode(fly);
  walk.setGround(GROUND, [0, 0, 0]);
  fly.setPose({ x: 0, y: 20, z: 0, yaw: 0, pitch: 0 });
  walk.setMode('walk');
  const wish = { forward: 0, right: 0, boost: false };
  fly.groundWish = () => wish;
  const sentKinds: string[] = [];
  const net = {
    throwEvent: (kind: string) => { sentKinds.push(kind); },
    throwStartEvent: () => sentKinds.length,
    client: { bodies: () => [] },
  };
  const firearm = {
    shotRumble: () => {},                              // CTL-2: the hands' fire step's motors
    fire: { release: () => {}, magazineOf: () => ({ rounds: 0, capacity: 0, spare: 0, reloading: false }) },
    zoom: { state: () => 0 }, kit: { swapping: () => false, item: () => 'rifle', state: () => ({ swap: null }) },
    setZoom: () => {}, showFireMode: () => {}, item: () => hand, record: () => ({ name: 'M4A1' }), records: () => [{}, {}],
    icon: () => 'm4.tif', selectFirearm: () => true, shoulderGate: () => true, kitFree: () => true,
    effects: { play: () => false, run: () => null },
  };
  const stand = {
    partPoint: () => null, heldNode: () => null, itemNode: () => null, launcherNode: () => null, motionSource: () => null,
    setRifleStowed: () => {}, addPoseLayer: () => {},
  };
  const scene = new Scene(), loadouts = new PlayerLoadout(), camera = new PerspectiveCamera();
  const play = assembled ? new Play() : null;
  let real: MatchFirearm | null = null;
  const deps: MatchThrowDeps = {
    scene, walk, fly: { shakeScreen: () => {} }, play: (play ?? stand) as never, loadouts,
    view: () => null, map: () => null, net: () => (online ? net as never : null), firearm: () => (real ?? firearm) as never,
    audio: { onAnimCallback: () => null, onFire: () => null, play: () => {} } as never,
  };
  const t = mountThrowables(deps);
  t.grenade.setKit(kit);
  const hands = t.hands();
  if (play) {
    real = mountFirearm({
      scene, fly, walk, play, loadouts, remote: new RemotePlayers(scene), hud: new Hud(), view: () => null, map: () => null,
      body: () => null, net: () => null, blocked: () => false, refreshFog: () => {}, hands,
    });
  }
  const firearmOf = real;
  let started = 0, thrown = 0;
  t.grenade.on('throwStart', () => { started++; });
  t.grenade.on('throw', () => { thrown++; });
  /**
   * One page frame in `main.ts`'s order: the walk's ticks, the pose's frame, the throws'. Assembled: the walk's, the pose's,
   * the body's (the raise: the controller's edge), the firearm's, the throws' (`./main` ~:2161-2189).
   */
  const frame = (): void => {
    walk.frame(DT); t.poseFrame(DT);
    if (play && firearmOf) { play.frame(DT, walk, camera); firearmOf.fireFrame(DT, true); }
    t.frame(DT);
  };
  /** The pad's R1: through the firearm, which asks its hands first (`MatchFirearm.trigger`); the part alone, its hands. */
  const press = (down: boolean): void => { if (firearmOf) firearmOf.trigger(down); else hands.trigger(down); };
  for (let i = 0; i < 10; i++) frame();
  const attempt = (holdSeconds = 0.5, settle = 30): Attempt => {
    const s0 = started, t0 = thrown, left0 = t.grenade.stats().left;
    press(true);
    let arc = false;
    for (let i = 0; i < Math.round(holdSeconds / DT); i++) { frame(); arc ||= t.grenade.stats().arc?.visible === true; }
    press(false);
    for (let i = 0; i < 3 * 60 && t.grenade.phase() !== 'ready' && t.grenade.phase() !== 'holstered'; i++) frame();
    for (let i = 0; i < settle; i++) frame();
    return { arc, started: started > s0, thrown: thrown > t0, spent: left0 - t.grenade.stats().left, phase: t.grenade.phase() };
  };
  return {
    t, walk, fly, wish, hands, attempt, frame, press, sentKinds, firearm: firearmOf, play,
    dispose: () => { firearmOf?.dispose(); t.dispose(); walk.unbindKey(); },
  };
}

describe('LATER 247: the same throwable thrown again through the part on the real walk (hands.trigger, the hold laid)', () => {
  for (const online of [false, true]) {
    for (const kind of KINDS) {
      it(`${online ? 'online' : 'offline'}, ${kind}: the second and third throws go as the first`, () => {
        const r = part(online, [kind, null, null]);
        expect(r.t.takeSlot(2)).toBe(true);
        expect(r.t.grenade.held()).toBe(kind);
        const first = r.attempt();
        const second = r.attempt();
        const third = r.attempt();
        expect([first, second, third]).toEqual([
          { arc: true, started: true, thrown: true, spent: 1, phase: 'ready' },
          { arc: true, started: true, thrown: true, spent: 1, phase: 'ready' },
          { arc: true, started: true, thrown: true, spent: 1, phase: 'ready' },
        ]);
        expect(r.t.grenade.held()).toBe(kind);
        expect(r.t.grenade.heldSlot()).toBe(2);
        if (kind !== 'Mark141') {
          expect(r.t.grenade.stats().left).toBe(0);
          expect(r.attempt()).toEqual({ arc: false, started: false, thrown: false, spent: 0, phase: 'ready' });
          expect(r.t.grenade.held()).toBe(kind);
          expect(r.t.grenade.heldSlot()).toBe(2);
        }
        if (online) expect(r.sentKinds).toEqual([kind, kind, kind]);
        r.dispose();
      });
    }
  }

  for (const online of [false, true]) {
    it(`${online ? 'online' : 'offline'}: M67 thrown, AN-M8 taken and thrown, M67 back and thrown again`, () => {
      const r = part(online, ['M67', 'AN-M8', null]);
      expect(r.t.takeSlot(2)).toBe(true);
      const a = r.attempt();
      expect(r.t.takeSlot(3)).toBe(true);
      expect(r.t.grenade.held()).toBe('AN-M8');
      const b = r.attempt();
      expect(r.t.takeSlot(2)).toBe(true);
      expect(r.t.grenade.held()).toBe('M67');
      const c = r.attempt();
      for (const x of [a, b, c]) expect(x).toEqual({ arc: true, started: true, thrown: true, spent: 1, phase: 'ready' });
      r.dispose();
    });
  }
});

/**
 * The match's ways of throwing again that the plain rigs leave out: the press taken the frame the hand is ready again
 * (the body's lagged hold of the first throw maybe still on), the trigger pressed during the first throw's clip and held
 * past it, a running SEAL, the aim down (a toss), crouched.
 */
describe('LATER 247: throwing again as a match throws (the part on the real walk)', () => {
  const OK = { arc: true, started: true, thrown: true, spent: 1 };
  for (const online of [false, true]) {
    const tag = online ? 'online' : 'offline';
    it(`${tag}: the next press the frame the hand is ready again throws`, () => {
      const r = part(online, ['M67', 'AN-M8', null]);
      r.t.takeSlot(2);
      const a = r.attempt(0.5, 0);
      const b = r.attempt(0.5, 0);
      const c = r.attempt(0.5, 0);
      for (const x of [a, b, c]) expect(x).toMatchObject(OK);
      r.dispose();
    });
    // GRENADE-RETHROW (reading, pending review): the press held past the pop re-arms the wind-up there (D:L453484-453500,
    // D:L453543-453637), so its let-go throws, and the next press throws after it. Was: `mid` 'ready' (the press dropped).
    it(`${tag}: pressed during the first throw's clip and held past it: the wind-up re-armed at the pop; let go, pressed again: both throw`, () => {
      const r = part(online, ['M67', 'AN-M8', null]);
      r.t.takeSlot(2);
      r.hands.trigger(true);
      for (let i = 0; i < 30; i++) r.frame();
      r.hands.trigger(false);
      for (let i = 0; i < 10; i++) r.frame();
      expect(r.t.grenade.phase()).toBe('throwing');
      r.hands.trigger(true);                                     // pressed again mid-clip, held past its end
      for (let i = 0; i < 120; i++) r.frame();
      const mid = r.t.grenade.phase();
      const left = r.t.grenade.stats().left;
      r.hands.trigger(false);
      for (let i = 0; i < 3 * 60 && r.t.grenade.phase() !== 'ready'; i++) r.frame();
      const spentByHeld = left - r.t.grenade.stats().left;
      for (let i = 0; i < 30; i++) r.frame();
      const b = r.attempt();
      expect(mid).toBe('holding');
      expect(spentByHeld).toBe(1);
      expect(b).toMatchObject(OK);
      r.dispose();
    });
    it(`${tag}: running forward, three throws`, () => {
      const r = part(online, ['M67', 'AN-M8', null]);
      r.t.takeSlot(2);
      r.wish.forward = 1;
      const xs = [r.attempt(0.3, 5)];
      r.fly.setPose({ x: 0, y: 20, z: 0, yaw: 0, pitch: 0 });
      xs.push(r.attempt(0.3, 5));
      r.fly.setPose({ x: 0, y: 20, z: 0, yaw: 0, pitch: 0 });
      xs.push(r.attempt(0.3, 5));
      for (const x of xs) expect(x).toMatchObject(OK);
      r.dispose();
    });
    it(`${tag}: the aim down (a toss), three throws`, () => {
      const r = part(online, ['M67', 'AN-M8', null]);
      r.t.takeSlot(2);
      r.fly.setPose({ x: 0, y: 20, z: 0, yaw: 0, pitch: -40 });
      for (let i = 0; i < 10; i++) r.frame();
      const xs = [r.attempt(0.2), r.attempt(0.2), r.attempt(0.2)];
      for (const x of xs) expect(x).toMatchObject(OK);
      r.dispose();
    });
    it(`${tag}: the sidearm in the hand (the pistol's throw clips), three throws`, () => {
      const r = part(online, ['M67', 'AN-M8', null], 'pistol');
      r.t.takeSlot(2);
      const xs = [r.attempt(), r.attempt(), r.attempt()];
      for (const x of xs) expect(x).toMatchObject(OK);
      r.dispose();
    });
    it(`${tag}: crouched, three throws`, () => {
      const r = part(online, ['M67', 'AN-M8', null]);
      r.t.takeSlot(2);
      r.walk.crouch();
      for (let i = 0; i < 60; i++) r.frame();
      expect(r.walk.snapshot()?.stance).toBe('crouch');
      const xs = [r.attempt(), r.attempt(), r.attempt()];
      for (const x of xs) expect(x).toMatchObject(OK);
      r.dispose();
    });
  }
});

// ---- GRENADE-RETHROW: a trigger held through the follow-through re-arms at the pop --------------------------------------

/**
 * GRENADE-RETHROW (the tester's report, Discord 2026-11-09: "when u throw ur first nade and go into ur 2nd nade throw it
 * has a delay; its more instant on emu"; reading, pending review). No cooldown stands between two grenades of one slot
 * (`FUN_005c5340`'s after-shot lock wants `ReloadAfterShot`, D:L479318-479343, which no throwable has): the gate is the
 * throw clip's pop. Under the clip the plain trigger branch reads the button's level (D:L453543-453567) and a press with
 * a grenade left sets the wind-up bit (D:L453633-453637); at the pop the bit-0x80 branch clears it and remaps the edge
 * (D:L453484-453500), so a button still down reads as a fresh press on the next update and the wind-up chases from 0 on
 * the update after (`THROW_REARM_UPDATES_READING`, 2 game frames). LATER 1027 re-pin: the port counts those in game frames
 * of real time, the first update at which 2 x 525/15734 = 0.0667345 s have passed since the pop's -- at these 1/60 s
 * updates the 5th (4/60 = 0.0666667 s is 0.07 ms short), was the 2nd (page updates counted). A tap under the clip throws nothing; nothing re-arms with the
 * slot empty (`FUN_005bdb00` -> `FUN_005bda70`, D:L474519-474538).
 */
describe('GRENADE-RETHROW: a press held through the first throw starts the second wind-up at the pop (the thrower alone)', () => {
  function rig(kind: GrenadeItem, opts: { dead?: () => boolean } = {}) {
    let hold: { clip: string; serial: number } | null = null;
    let serial = 0;
    const snapshot = (): PlaySnapshot => ({ ...STILL, ...(hold ? { hold: hold.clip, holdSerial: hold.serial } : {}) }) as unknown as PlaySnapshot;
    const g = new GrenadeThrower({ grid: () => null, snapshot, view: () => 'third' as never, online: () => false, ...(opts.dead ? { dead: opts.dead } : {}) });
    g.setKit([kind, null, null]);
    expect(g.select(kind)).toBe(true);
    const log = { started: 0, thrown: 0 };
    g.on('throwStart', (s) => { log.started++; hold = { clip: s.hold, serial: ++serial }; });
    g.on('throw', () => { log.thrown++; });
    const frame = (): void => { g.update(DT); if (g.phase() !== 'throwing') hold = null; };
    /** A throw: held 0.5 s and let go; runs until its 'throwStart' (the clip pushed). */
    const throwOne = (): void => {
      const s0 = log.started;
      g.pull();
      for (let i = 0; i < 120 && log.started === s0; i++) { if (i === 30) g.release(); frame(); }
      expect(log.started).toBe(s0 + 1);
    };
    /** Frames until `pred` holds (at most `max`): the count it took, -1 if never. */
    const until = (pred: () => boolean, max = 240): number => {
      for (let i = 1; i <= max; i++) { frame(); if (pred()) return i; }
      return -1;
    };
    return { g, log, frame, throwOne, until };
  }

  for (const kind of KINDS) {
    it(`${kind}: pressed after the hand opens and held: the wind-up starts 2 game frames after the pop (the 5th 60 Hz update), from power 0; let go, it throws`, () => {
      const r = rig(kind);
      const left0 = r.g.stats().left;
      r.throwOne();
      expect(r.until(() => r.log.thrown === 1)).toBeGreaterThan(0);   // the hand open
      expect(r.g.phase()).toBe('throwing');
      r.g.pull();                                                      // pressed in the follow-through, held
      expect(r.until(() => r.g.phase() !== 'throwing')).toBeGreaterThan(0);
      const toHold = r.until(() => r.g.phase() === 'holding', 10);
      expect(toHold).toBe(5);                                          // LATER 1027 re-pin: was <= 2 (page updates)
      expect(r.g.stats().power).toBeGreaterThan(0);                   // chased this update, from 0 (1/60 s of the chase: 0.0513, LATER 1027)
      expect(r.g.stats().power).toBeLessThan(0.1);
      for (let i = 0; i < 30; i++) r.frame();
      r.g.release();
      expect(r.until(() => r.log.thrown === 2)).toBeGreaterThan(0);
      expect(r.log.started).toBe(2);
      expect(left0 - r.g.stats().left).toBe(2);
    });
  }

  it('M67: pressed before the hand opens (the throw still pending) and held: the same re-arm at the pop', () => {
    const r = rig('M67');
    r.throwOne();
    r.frame();
    expect(r.log.thrown).toBe(0);                                      // the hand not open yet
    r.g.pull();
    expect(r.until(() => r.log.thrown === 1)).toBeGreaterThan(0);
    expect(r.until(() => r.g.phase() !== 'throwing')).toBeGreaterThan(0);
    const toHold = r.until(() => r.g.phase() === 'holding', 10);
    expect(toHold).toBe(5);                                            // LATER 1027 re-pin: was <= 2 (page updates)
    for (let i = 0; i < 30; i++) r.frame();
    r.g.release();
    expect(r.until(() => r.log.thrown === 2)).toBeGreaterThan(0);
  });

  it('M67: a tap in the follow-through (pressed and let go before the pop) throws nothing', () => {
    const r = rig('M67');
    r.throwOne();
    expect(r.until(() => r.log.thrown === 1)).toBeGreaterThan(0);
    r.g.pull();
    for (let i = 0; i < 5; i++) r.frame();
    r.g.release();
    expect(r.g.phase()).toBe('throwing');
    expect(r.until(() => r.g.phase() !== 'throwing')).toBeGreaterThan(0);
    for (let i = 0; i < 60; i++) { r.frame(); expect(r.g.phase()).toBe('ready'); }
    expect(r.log).toEqual({ started: 1, thrown: 1 });
    expect(r.g.stats().power).toBe(0);
  });

  it("M67: held through the slot's last throw: nothing re-arms (the slot empty at the pop)", () => {
    const r = rig('M67');
    while (r.g.stats().left > 1) {
      r.throwOne();
      expect(r.until(() => r.g.phase() === 'ready')).toBeGreaterThan(0);
    }
    r.throwOne();
    expect(r.until(() => r.g.stats().left === 0)).toBeGreaterThan(0);
    r.g.pull();
    expect(r.until(() => r.g.phase() !== 'throwing')).toBeGreaterThan(0);
    for (let i = 0; i < 60; i++) { r.frame(); expect(r.g.phase()).not.toBe('holding'); }
    expect(r.g.phase()).toBe('ready');
    expect(r.g.held()).toBe('M67');
  });

  it('M67: a held press dropped by the menus (cancelMenuHold), a death, the turret take and the throwNow hook re-arms nothing', () => {
    // The menus and round screens take the held trigger (OBF-31: no let-go is told the hand).
    const a = rig('M67');
    a.throwOne();
    a.g.pull();
    a.g.cancelMenuHold();
    expect(a.until(() => a.g.phase() !== 'throwing')).toBeGreaterThan(0);
    for (let i = 0; i < 30; i++) { a.frame(); expect(a.g.phase()).toBe('ready'); }
    // The turret's take (A1) in the follow-through: the held press dropped with it.
    const m = rig('M67');
    m.throwOne();
    expect(m.until(() => m.log.thrown === 1)).toBeGreaterThan(0);
    m.g.pull();
    m.g.mountTake();
    expect(m.until(() => m.g.phase() !== 'throwing')).toBeGreaterThan(0);
    for (let i = 0; i < 30; i++) { m.frame(); expect(m.g.phase()).toBe('ready'); }
    // A death in the follow-through: no wind-up for the dead (D:L457349).
    let dead = false;
    const d = rig('M67', { dead: () => dead });
    d.throwOne();
    expect(d.until(() => d.log.thrown === 1)).toBeGreaterThan(0);
    d.g.pull();
    dead = true;
    for (let i = 0; i < 120; i++) { d.frame(); expect(d.g.phase()).not.toBe('holding'); }
    // The hook's throw skips the last clip's tail: no re-arm from it, its own throw only.
    const h = rig('M67');
    h.throwOne();
    expect(h.until(() => h.log.thrown === 1)).toBeGreaterThan(0);
    h.g.pull();
    expect(h.g.throwNow(0.5)).not.toBeNull();
    expect(h.log.thrown).toBe(2);
    for (let i = 0; i < 240; i++) { h.frame(); expect(h.g.phase()).not.toBe('holding'); }
  });
});

describe('GRENADE-RETHROW: through hands.trigger on the real walk, the second throw needs no second press', () => {
  for (const online of [false, true]) {
    const tag = online ? 'online' : 'offline';
    for (const cut of [false, true]) {
      it(`${tag}${cut ? ', the stick cutting the clip at NoInterrupt' : ''}: trigger(true) in the follow-through, held: the second throwStart; let go, thrown`, () => {
        const r = part(online, ['M67', 'AN-M8', null]);
        r.t.takeSlot(2);
        let started = 0, thrown = 0, thrownFrame = -1, n = 0;
        r.t.grenade.on('throwStart', () => { started++; });
        r.t.grenade.on('throw', () => { thrown++; thrownFrame = n; });
        const frame = (): void => { n++; r.frame(); };
        r.hands.trigger(true);
        for (let i = 0; i < 30; i++) frame();
        r.hands.trigger(false);
        for (let i = 0; i < 120 && thrown === 0; i++) frame();
        expect(thrown).toBe(1);
        const opened = thrownFrame;
        if (cut) r.wish.forward = 1;                                   // the stick past 0.1: the cut at NoInterrupt
        r.hands.trigger(true);                                         // pressed once, in the follow-through, and held
        let popFrame = -1, holdFrame = -1;
        for (let i = 0; i < 240 && holdFrame < 0; i++) {
          frame();
          if (popFrame < 0 && r.t.grenade.phase() !== 'throwing') popFrame = n;
          if (r.t.grenade.phase() === 'holding') holdFrame = n;
        }
        expect(popFrame).toBeGreaterThan(0);
        expect(holdFrame - popFrame).toBeGreaterThan(0);              // the second wind-up, no second trigger(true)
        expect(holdFrame - popFrame).toBe(5);                          // LATER 1027 re-pin: 2 game frames at 1/60 s updates, was <= 2
        // the uncut clip pops about 0.78 s after the hand opens standing; the stick's cut well before it
        if (cut) expect(popFrame - opened).toBeLessThan(30);
        else expect(popFrame - opened).toBeGreaterThan(30);
        r.wish.forward = 0;
        for (let i = 0; i < 20; i++) frame();
        r.hands.trigger(false);
        for (let i = 0; i < 120 && thrown < 2; i++) frame();
        expect(started).toBe(2);
        expect(thrown).toBe(2);
        r.dispose();
      });
    }
  }
});

// ---- GRENADE-RETHROW fold (reviews F1, F3): the firearm taken under a trigger held through a throw ------------------

/**
 * The kit pull count `kit+0x818` handed to the firearm (`hands.heldPulls`) after a press held through a throw's clip. The
 * launch raises it (`FUN_005c1970` D:L477023-477025) and `FUN_005c0ae0`, run on every kit frame `FUN_005c1970` passes --
 * the launch's own among them (D:L476564-476569; it returns 1 with an item in the slot, D:L476877-476902,
 * D:L477144-477150) -- zeroes it at edge 0 or 3 (D:L476380-476382, D:L476399-476400). The edge (`+0x118`): 2 a press, 1
 * held, 3 a let-go, 0 idle (D:L453543-453567).
 * - A press after the hand opened: the button was up at the launch, so the launch's 1 is zeroed in that same kit frame;
 *   0, last grenade or not.
 * - A press while the throw was pending: 0 as well, last grenade or not -- capture GR-1 (research 326 §7.2; the class-0x79
 *   path, 3/3, ±0) reads `+0x818` 0 from the launch through the pop and after: with a grenade in the slot the re-arm's
 *   remap holds the edge at 0 through the pending window (D:L453633-453660), so the launch's own kit frame zeroes the
 *   count at the edge 0 (D:L476380-476382, D:L476566-476569). Was: the edge 1 through the launch, and on the slot's last
 *   `LAST_GRENADE_PENDING_PRESS_PULLS_READING` 1 (retired by GR-1).
 */
describe('GRENADE-RETHROW fold (reviews F1, F3): the firearm taken under a trigger held through a throw', () => {
  /** The first throw let go; the trigger pressed again and held -- while the throw is pending, or once the hand opened. */
  const holdThrough = (r: ReturnType<typeof part>, when: 'pending' | 'opened'): void => {
    let thrown = 0;
    r.t.grenade.on('throw', () => { thrown++; });
    r.press(true);
    for (let i = 0; i < 30; i++) r.frame();
    r.press(false);
    if (when === 'pending') {
      for (let i = 0; i < 120 && r.t.grenade.phase() !== 'throwing'; i++) r.frame();
      expect(r.t.grenade.phase()).toBe('throwing');
      expect(thrown).toBe(0);                                       // the hand not yet open
    } else {
      for (let i = 0; i < 120 && thrown === 0; i++) r.frame();
      expect(thrown).toBe(1);
    }
    r.press(true);                                                  // pressed, and held
    for (let i = 0; i < 120 && thrown === 0; i++) r.frame();
    expect(thrown).toBe(1);
  };
  const lastOne = (r: ReturnType<typeof part>): void => {
    for (let n = 0; n < 8 && r.t.grenade.stats().left > 1; n++) r.attempt();
    expect(r.t.grenade.stats().left).toBe(1);
  };
  /** Past the pop, with no re-arm: the slot's empty grenade still in the hand (research 361 §2; `+0x824` 4, research 326 §7.3). */
  const popNoRearm = (r: ReturnType<typeof part>): void => {
    for (let i = 0; i < 240 && r.t.grenade.phase() === 'throwing'; i++) r.frame();
    for (let i = 0; i < 10; i++) { r.frame(); expect(r.t.grenade.phase()).not.toBe('holding'); }
    expect(r.t.grenade.stats().left).toBe(0);
    expect(r.t.grenade.equipped()).toBe(true);
  };
  /**
   * LATER 792 (research 326 §7.3, `agent/last-grenade` 58cbcf94d; measured, upload pending): L1 under the R1 held since
   * before the last launch is not taken -- the edge reads 1, and the swap gate `FUN_005a8cb0` refuses it
   * (D:L463174-463181) -- and no round leaves; let go, L1 is taken (4 -> 0) with nothing owed to the firearm.
   */
  const l1UnderHeld = (r: ReturnType<typeof part>): void => {
    const pull = vi.spyOn(Fire.prototype, 'pull');
    let thrownAfter = 0;
    r.t.grenade.on('throw', () => { thrownAfter++; });              // the throw already launched (holdThrough, popNoRearm)
    for (let i = 0; i < 4; i++) r.frame();
    expect(r.play!.weaponStats().raise.edge).toBe(1);              // the slot empty: the press no longer remapped
    r.firearm!.selectFirearm('rifle');                              // L1, R1 still held
    // EMPTY_THROWABLE_SWAP_OWNER: taken; the original refuses (research 326 s7.3 GR-1; QUIZTIME-EMPTY-r0004, record 2a95703e).
    expect(r.t.grenade.equipped()).toBe(false);
    for (let i = 0; i < 30; i++) r.frame();
    // EMPTY_THROWABLE_SWAP_OWNER: the rifle up; the original refuses (research 326 s7.3 GR-1; QUIZTIME-EMPTY-r0004, record 2a95703e).
    expect(r.t.grenade.equipped()).toBe(false);
    // EMPTY_THROWABLE_SWAP_OWNER: the held trigger the firearm's; the original refuses (research 326 s7.3 GR-1; QUIZTIME-EMPTY-r0004, record 2a95703e).
    expect(r.hands.heldPulls?.()).toBe(0);
    // EMPTY_THROWABLE_SWAP_OWNER: the rifle fires on the held R1 (count 0); the original refuses (research 326 s7.3 GR-1; QUIZTIME-EMPTY-r0004, record 2a95703e).
    expect(pull).toHaveBeenCalledTimes(1);
    expect(pull).toHaveBeenLastCalledWith(0);
    expect(thrownAfter, 'the swap neither eats nor repeats the launched throw').toBe(0);
    pull.mockClear();                                               // the let-go below: nothing more owed
    r.press(false);                                                 // R1 let go
    for (let i = 0; i < 4; i++) r.frame();
    expect(r.play!.weaponStats().raise.edge).not.toBe(1);
    r.firearm!.selectFirearm('rifle');                              // L1 again
    expect(r.t.grenade.equipped()).toBe(false);                     // taken
    expect(r.hands.heldPulls?.()).toBe(0);
    for (let i = 0; i < 30; i++) r.frame();
    expect(pull).not.toHaveBeenCalled();                            // nothing owed: the trigger was let go
    pull.mockRestore();
  };
  for (const online of [false, true]) {
    const tag = online ? 'online' : 'offline';
    for (const when of ['opened', 'pending'] as const) {
      it(`${tag}: an M67 with grenades left, pressed ${when === 'opened' ? 'after the hand opened' : 'while pending'}, re-armed, the firearm taken -- heldPulls 0`, () => {
        const r = part(online, ['M67', 'AN-M8', null]);
        r.t.takeSlot(2);
        expect(r.t.grenade.stats().left).toBeGreaterThan(1);
        holdThrough(r, when);
        for (let i = 0; i < 240 && r.t.grenade.phase() !== 'holding'; i++) r.frame();
        expect(r.t.grenade.phase()).toBe('holding');                // the re-armed wind-up, no second press
        r.hands.putAway();                                           // the firearm's swap
        expect(r.t.grenade.equipped()).toBe(false);
        expect(r.hands.heldPulls?.()).toBe(0);                       // review F1, was: 1 -- the firearm refused its round
        r.frame();
        expect(r.hands.heldPulls?.()).toBe(0);
        r.hands.trigger(false);
        expect(r.hands.heldPulls?.()).toBe(0);
        r.dispose();
      });
    }
    // LATER 792: was "no re-arm, the firearm taken with heldPulls 0" -- the part's stand-in firearm took any L1; on the
    // page's assembly the held R1 refuses it (research 326 §7.3), and the let-go takes it with nothing owed.
    it(`${tag}: the slot's last grenade, pressed after the hand opened and held -- no re-arm; L1 refused under the held R1, taken at the let-go`, () => {
      const r = part(online, ['M67', 'AN-M8', null], 'rifle', true);
      r.t.takeSlot(2);
      lastOne(r);
      holdThrough(r, 'opened');
      popNoRearm(r);
      l1UnderHeld(r);
      r.dispose();
    });
    it(`${tag}: the slot's last grenade, pressed while pending and held -- no re-arm; L1 refused under the held R1, taken at the let-go (GR-1, LATER 792)`, () => {
      const r = part(online, ['M67', 'AN-M8', null], 'rifle', true);
      r.t.takeSlot(2);
      lastOne(r);
      holdThrough(r, 'pending');
      popNoRearm(r);
      l1UnderHeld(r);
      r.dispose();
    });
  }
});

// ---- LATER 792: the swap refused under a held trigger ----------------------------------------------------------------

/**
 * LATER 792 (research 326 §7.3 on `agent/last-grenade` 58cbcf94d: r0004, PINE reads, 3 trials a leg; measured, upload
 * pending). Every L1, L2 and inventory take passes `FUN_005a8cb0` (D:L453290, D:L453302, D:L72691, D:L72830), whose last
 * clause takes the body's controller (`body+0xc0`, `FUN_002a26f0` D:L146774-146781) and refuses while its trigger edge
 * `+0x118` reads exactly 1 -- held (D:L463174-463181; `SWAP_HELD_EDGE_READING`). The edge is the one the rifle's raise
 * steps (`./weaponRaise`, `FUN_00594cf0` D:L453543-453567): a press is 2 on its own update and 1 after; a hand grenade
 * with one left in its slot remaps a press 2 -> 3 -> 0 (D:L453633-453661) and the wind-up leaves it there
 * (D:L453507-453518), so a held R1 over a grenade that can still be thrown reads 0.
 *
 * The capture's rows: the empty MARK141 with R1 held since before its last launch, L1 not taken (`+0x824` 4); R1 let go
 * first, L1 taken (4 -> 0); the pistol with R1 up, L1 taken (1 -> 0), held (one round), not taken; the rifle up, L1 changes
 * no slot; a grenade left, R1 held since 2.00 under the re-armed wind-up, L1 at 3.30 taken and the rifle fires (the edge 0,
 * research 326 §7.2). The M67 here: the same class 'y' path (research 326 §7.2's substitution, the other way about).
 */
describe('LATER 792: the swap gate refuses a held trigger (FUN_005a8cb0 D:L463174-463181)', () => {
  const lastOne = (r: ReturnType<typeof part>): void => {
    for (let n = 0; n < 8 && r.t.grenade.stats().left > 1; n++) r.attempt();
    expect(r.t.grenade.stats().left).toBe(1);
  };
  /** Frames until the controller's edge reads `edge` (at most 30): true once it does. */
  const untilEdge = (r: ReturnType<typeof part>, edge: number): boolean => {
    for (let i = 0; i < 30; i++) { if (r.play!.weaponStats().raise.edge === edge) return true; r.frame(); }
    return r.play!.weaponStats().raise.edge === edge;
  };
  /** The pistol in the hand (`Kit.place`), the swap's clip the walk's stand-in (no motion table here). */
  const onPistol = (r: ReturnType<typeof part>): void => {
    r.firearm!.kit.place('pistol');
    vi.spyOn(r.walk, 'swapWeapon').mockReturnValue({ action: 'swapStand', overlay: false, reversed: false, seconds: 1 } as never);
  };

  it('names its reading: the edge the gate refuses at', () => {
    expect(SWAP_HELD_EDGE_READING).toBe(1);
  });

  it('the empty grenade, R1 let go before the last launch: L1 is taken (lastrelease, 4 -> 0)', () => {
    const r = part(false, ['M67', 'AN-M8', null], 'rifle', true);
    r.t.takeSlot(2);
    lastOne(r);
    r.attempt();                                                    // the last one thrown, R1 let go at its release
    expect(r.t.grenade.stats().left).toBe(0);
    expect(r.t.grenade.equipped()).toBe(true);                      // the empty slot stays in the hand
    expect(r.play!.weaponStats().raise.edge).toBe(0);
    r.firearm!.selectFirearm('rifle');
    expect(r.t.grenade.equipped()).toBe(false);
    r.dispose();
  });

  it("the empty grenade, R1 pressed afresh and held: L1 refused once the edge reads 1; the press's own update (2) does not refuse", () => {
    const r = part(false, ['M67', 'AN-M8', null], 'rifle', true);
    r.t.takeSlot(2);
    lastOne(r);
    r.attempt();
    expect(r.t.grenade.stats().left).toBe(0);
    r.press(true);                                                  // no grenade: `FUN_005bdb00` finds none, no remap
    expect(untilEdge(r, 2)).toBe(true);
    expect(r.firearm!.shoulderGate(0)).toBe(true);                  // the edge 2: `!= 1` passes (D:L463175-463176)
    expect(untilEdge(r, 1)).toBe(true);
    r.firearm!.selectFirearm('rifle');
    // EMPTY_THROWABLE_SWAP_OWNER: taken; the original refuses (research 326 s7.3 GR-1; QUIZTIME-EMPTY-r0004, record 2a95703e).
    expect(r.t.grenade.equipped()).toBe(false);
    r.press(false);
    r.dispose();
  });

  it('a grenade left, R1 held through the re-armed wind-up: L1 is taken and the rifle fires on the held R1 (the edge 0)', () => {
    const r = part(false, ['M67', 'AN-M8', null], 'rifle', true);
    r.t.takeSlot(2);
    expect(r.t.grenade.stats().left).toBeGreaterThan(1);
    let thrown = 0;
    r.t.grenade.on('throw', () => { thrown++; });
    r.press(true);
    for (let i = 0; i < 30; i++) r.frame();
    r.press(false);
    for (let i = 0; i < 120 && thrown === 0; i++) r.frame();
    expect(thrown).toBe(1);
    r.press(true);                                                  // pressed after the hand opened, held past the pop
    for (let i = 0; i < 240 && r.t.grenade.phase() !== 'holding'; i++) r.frame();
    expect(r.t.grenade.phase()).toBe('holding');                    // the re-armed wind-up
    for (let i = 0; i < 20; i++) r.frame();
    expect(r.play!.weaponStats().raise.edge).toBe(0);               // the remap's 0 (research 326 §7.2: the edge 0 at L1)
    const pull = vi.spyOn(Fire.prototype, 'pull');
    r.firearm!.selectFirearm('rifle');                              // L1 under the held R1
    expect(r.t.grenade.equipped()).toBe(false);                     // taken
    for (let i = 0; i < 4; i++) r.frame();
    expect(pull).toHaveBeenCalledTimes(1);                          // the held R1 the rifle's, its count 0
    expect(pull).toHaveBeenLastCalledWith(0);
    pull.mockRestore();
    r.press(false);
    r.dispose();
  });

  it('the pistol up, R1 held (edge 1): L1 is not taken; R1 up: L1 is taken (t5p, t5pctl)', () => {
    const r = part(false, ['M67', 'AN-M8', null], 'rifle', true);
    onPistol(r);
    r.press(true);                                                  // the pistol's own trigger
    expect(untilEdge(r, 1)).toBe(true);
    expect(r.firearm!.selectFirearm('rifle')).toBe(false);          // refused: the pistol stays (`+0x824` 1)
    expect(r.firearm!.kit.swapping()).toBe(false);
    expect(r.firearm!.kit.item()).toBe('pistol');
    r.press(false);
    expect(untilEdge(r, 0)).toBe(true);
    expect(r.firearm!.selectFirearm('rifle')).toBe(true);           // taken (1 -> 0)
    expect(r.firearm!.kit.state().swap?.to).toBe('rifle');
    r.dispose();
  });

  it('the rifle up: L1 takes nothing, R1 up or held (t5ctl, t5)', () => {
    const r = part(false, ['M67', 'AN-M8', null], 'rifle', true);
    expect(r.firearm!.selectFirearm('rifle')).toBe(false);          // the slot in the hand: `FUN_005c4b10` changes nothing
    expect(r.firearm!.kit.swapping()).toBe(false);
    r.press(true);
    expect(untilEdge(r, 1)).toBe(true);
    expect(r.firearm!.selectFirearm('rifle')).toBe(false);
    expect(r.firearm!.kit.item()).toBe('rifle');
    r.press(false);
    r.dispose();
  });

  it("every swap source is refused under the held edge: L2, an equipment slot, the inventory's take; let go, each passes", () => {
    const r = part(false, ['M67', 'AN-M8', null], 'rifle', true);
    vi.spyOn(r.walk, 'swapWeapon').mockReturnValue({ action: 'swapStand', overlay: false, reversed: false, seconds: 1 } as never);
    r.press(true);                                                  // the rifle's trigger
    expect(untilEdge(r, 1)).toBe(true);
    for (const slot of [0, 1, 2, 3]) expect(r.firearm!.shoulderGate(slot)).toBe(false);
    expect(r.firearm!.kitFree()).toBe(false);                       // the inventory's own gate (`kitChangeGate`)
    expect(r.firearm!.selectFirearm('pistol')).toBe(false);         // L2
    expect(r.t.takeSlot(2)).toBe(false);                            // the M67's slot
    expect(r.t.grenade.equipped()).toBe(false);
    r.press(false);
    expect(untilEdge(r, 0)).toBe(true);
    expect(r.firearm!.shoulderGate(2)).toBe(true);
    expect(r.t.takeSlot(2)).toBe(true);
    expect(r.t.grenade.equipped()).toBe(true);
    r.dispose();
  });
});

// ---- LATER 792 item 1: the pop's edge remap, for every gated throw --------------------------------------------------

/**
 * LATER 792 item 1 (reading, pending review; the chain measured, research 326 §7.2). A throw's release sets the
 * controller's bit 0x80 (`+0x170`, D:L453520-453537); the branch it guards runs on the first update `FUN_0059d830`
 * passes and `FUN_005a7d10(actor, 0)` finds no throw on top (D:L453478-453480, D:L453484; the two read the same list of
 * throw types, D:L457352-457355 and D:L462579-462582), and there it lowers the rifle and moves the edge `+0x118` as a
 * let-go: 3 -> 0, 2 or 1 -> 3, 0 -> 0 (D:L453485-453501). A throw in that list -- every rifle-hand throw and, since
 * LATER 1442 (the sidearm swaps only its two peek tosses: `FUN_0058c960`'s hand pass), the pistol hand's standing,
 * crouched and prone ones too, all the rifle's types -- holds the branch until its pop; so with R1 held through the slot's last grenade the
 * edge reads 1, then 3 at the pop, 2, 1 (GR-1's last leg: "At the pop ... the edge 3, 2, 1", 3/3), and the swap gate,
 * refusing at 1 alone (`FUN_005a8cb0` D:L463174-463181), takes an L1 on the two updates after the pop. *Was* (before
 * LATER 1442): the pistol hand's standing throw read as `Pistol throw grenade`, in neither list, its branch run under
 * the clip and the L1 refused at its pop; and before that (the port) the branch run only for that throw (`lowerNext`).
 */
describe("LATER 792 item 1: the pop's edge remap under a held R1 (D:L453484-453501)", () => {
  const lastOne = (r: ReturnType<typeof part>): void => {
    for (let n = 0; n < 8 && r.t.grenade.stats().left > 1; n++) r.attempt();
    expect(r.t.grenade.stats().left).toBe(1);
  };
  /** The slot's last grenade thrown, R1 pressed while it is pending and held (GR-1's last leg); frames to its pop. */
  const toPop = (r: ReturnType<typeof part>): void => {
    let thrown = 0;
    r.t.grenade.on('throw', () => { thrown++; });
    r.press(true);
    for (let i = 0; i < 30; i++) r.frame();
    r.press(false);
    for (let i = 0; i < 120 && r.t.grenade.phase() !== 'throwing'; i++) r.frame();
    expect(r.t.grenade.phase()).toBe('throwing');
    r.press(true);                                                  // pressed while pending, and held
    for (let i = 0; i < 240 && r.t.grenade.phase() === 'throwing'; i++) r.frame();
    expect(thrown).toBe(1);
    expect(r.t.grenade.phase()).not.toBe('throwing');               // the pop: the clip off the top
    expect(r.t.grenade.stats().left).toBe(0);
    expect(r.t.grenade.equipped()).toBe(true);                      // the empty slot in the hand (research 361 §2)
    expect(r.play!.weaponStats().raise.edge).toBe(1);               // held, the slot empty
  };
  /** The edge from the pop on, each change once (the page's frames run two to a game frame here). */
  const edgesAfterPop = (r: ReturnType<typeof part>, frames: number): number[] => {
    const out: number[] = [r.play!.weaponStats().raise.edge];
    for (let i = 0; i < frames; i++) {
      r.frame();
      const e = r.play!.weaponStats().raise.edge;
      if (out[out.length - 1] !== e) out.push(e);
    }
    return out;
  };
  /** Frames after the pop until the edge reads `edge` (at most 8): true once it does. */
  const untilEdge = (r: ReturnType<typeof part>, edge: number): boolean => {
    for (let i = 0; i < 8; i++) { r.frame(); if (r.play!.weaponStats().raise.edge === edge) return true; }
    return false;
  };
  type Rig = { name: string; pistol: boolean; crouched: boolean };
  const setUp = (rig: Rig): ReturnType<typeof part> => {
    const r = part(false, ['M67', 'AN-M8', null], 'rifle', true);
    if (rig.pistol) {
      r.firearm!.kit.place('pistol');
      vi.spyOn(r.walk, 'swapWeapon').mockReturnValue({ action: 'swapStand', overlay: false, reversed: false, seconds: 1 } as never);
    }
    expect(r.t.takeSlot(2)).toBe(true);
    if (rig.crouched) {
      r.walk.crouch();
      for (let i = 0; i < 60; i++) r.frame();
      expect(r.walk.snapshot()?.stance).toBe('crouch');
    }
    expect(r.play!.weaponStats().item).toBe(rig.pistol ? 'pistol' : 'rifle');
    lastOne(r);
    return r;
  };
  const GATED: Rig[] = [
    { name: 'the rifle hand, standing', pistol: false, crouched: false },
    { name: 'the rifle hand, crouched', pistol: false, crouched: true },
    { name: "the pistol hand, crouched (the rifle's throw type)", pistol: true, crouched: true },
    { name: "the pistol hand, standing (the rifle's `Throw grenade`, LATER 1442)", pistol: true, crouched: false },
  ];
  for (const rig of GATED) {
    it(`${rig.name}: at the pop the held edge goes 1 -> 3 -> 2 -> 1`, () => {
      const r = setUp(rig);
      toPop(r);
      expect(edgesAfterPop(r, 10)).toEqual([1, 3, 2, 1]);
      r.press(false);
      r.dispose();
    });
    for (const at of [3, 2] as const) {
      it(`${rig.name}: L1 under the held R1 on the ${at === 3 ? 'first' : 'second'} update after the pop (the edge ${at}) is taken`, () => {
        const r = setUp(rig);
        toPop(r);
        expect(untilEdge(r, at)).toBe(true);
        r.firearm!.selectFirearm('rifle');                          // L1, R1 still held
        expect(r.t.grenade.equipped()).toBe(false);                 // taken (was: refused, the edge 1)
        r.press(false);
        r.dispose();
      });
    }
    it(`${rig.name}: from the third update after the pop (the edge 1 again) L1 is refused`, () => {
      const r = setUp(rig);
      toPop(r);
      expect(untilEdge(r, 2)).toBe(true);
      expect(untilEdge(r, 1)).toBe(true);
      r.firearm!.selectFirearm('rifle');
      // EMPTY_THROWABLE_SWAP_OWNER: taken; the original refuses (research 326 s7.3 GR-1; QUIZTIME-EMPTY-r0004, record 2a95703e).
      expect(r.t.grenade.equipped()).toBe(false);
      r.press(false);
      r.dispose();
    });
  }
});

/**
 * B-01 D1 on the page's assembly (reading, reviewed by two readers; the countdown's state observed in IQ-169, unscored;
 * the D1-specific leg IQ-185 (PC 4, B01-RECAP-PC4) owed): the slot's last grenade thrown
 * under manual selection leaves the empty slot in the hand (research 361 s2; `grenadeCore.ts` `finishThrow`), and r0004's
 * idle branch tests the hand's class alone (0x59bbac-0x59bbc4, 0x5cf750 reads no count; 0x59be00-0x59be0c skips the
 * countdown's decrement and re-seed): the countdown stays frozen while the empty grenade is up, so the firearm taken back
 * 6 s on comes up by itself, no press. What it pins: the countdown held while the empty slot is up and the rifle back
 * at weight 1 within 8 page frames of the return -- not the S+2 frame (this rig runs no `kitFrame`, so no raise times;
 * `weaponRaise.test.ts` "B-01 D1" holds S+2). `./matchThrow` fed `grenade` with the
 * count folded in, so the port ran the countdown down under the empty slot and the rifle stayed down.
 */
describe('B-01 D1: the empty grenade in the hand freezes the countdown (0x59bbac-0x59bbc4, 0x59be00-0x59be0c)', () => {
  it('RED: the last grenade thrown, 6 s idle with the empty slot up -- the countdown still 5 s; the firearm back, up with no press', () => {
    const r = part(false, ['M67', 'AN-M8', null], 'rifle', true);
    expect(r.t.takeSlot(2)).toBe(true);
    for (let n = 0; n < 8 && r.t.grenade.stats().left > 1; n++) r.attempt();
    expect(r.t.grenade.stats().left).toBe(1);
    r.attempt();                                                    // the last one thrown, R1 let go
    expect(r.t.grenade.stats().left).toBe(0);
    expect(r.t.grenade.equipped()).toBe(true);                      // the empty slot stays in the hand (research 361 s2)
    for (let i = 0; i < Math.round(6 / DT); i++) r.frame();
    const raise = (): ReturnType<Play['weaponStats']>['raise'] => r.play!.weaponStats().raise;
    expect(raise().countdown).toBeGreaterThan(4.9);                 // today: 0, run down under the empty slot
    expect(raise().state).toBe('down');
    r.firearm!.selectFirearm('rifle');
    expect(r.t.grenade.equipped()).toBe(false);
    const w: number[] = [];
    for (let i = 0; i < 8; i++) { r.frame(); w.push(raise().weight); }
    expect(w.at(-1)).toBe(1);                                       // within 8 page frames; today: 0, stays down
    r.dispose();
  });
});

/**
 * EMPTY-GRENADE-RAISE on the page's assembly (3d40d9080d, a player's report of 2026-11-24: an empty grenade out, an enemy
 * in sight, the rifle came up; simulation track; reading, pending review). The real walk, `Play`, `mountFirearm` and
 * this part in `./main`'s frame order, R1 pressed through the firearm; the one input set by the test is the perception's
 * count of marked enemies (ER-1's `enemiesIdentified`, which needs a room): `Play.setWeaponInput`'s read wrapped to carry
 * it -- an input of the thing under test, not the thing. The idle branch reads the hand's class alone (`FUN_005c8040`
 * D:L453568, its body D:L480684-480696; r0004 D4:L494511) and with 'y' asks the rifle down (D:L453597-453600) over the
 * marked-enemy want (D:L453087-453092); the press reads the count (`FUN_005bdb00` D:L453633; r0004 `FUN_005c46b0`
 * D4:L494576): none left, the edge 2 then 1 ask it up (D:L453633-453634, D:L453612-453613), let go 3, then 0: down at
 * once. The rule's code is B-01 D1's (e9370f82a0, `grenadeSelected`); this pins the report's case on the page.
 */
describe('EMPTY-GRENADE-RAISE: the empty grenade in the hand with an enemy marked keeps the rifle down (FUN_00594cf0 D:L453568: the class from FUN_005c8040, D:L480684-480696)', () => {
  /** The part assembled, `Play`'s firearm read carrying `marked.n` marked enemies. */
  function marking() {
    const marked = { n: 0 };
    const original = Play.prototype.setWeaponInput;
    const spy = vi.spyOn(Play.prototype, 'setWeaponInput').mockImplementation(function (this: Play, read: () => WeaponInput) {
      original.call(this, () => ({ ...read(), enemies: marked.n }));
    });
    const r = part(false, ['M67', 'AN-M8', null], 'rifle', true);
    spy.mockRestore();
    const raise = (): ReturnType<Play['weaponStats']>['raise'] => r.play!.weaponStats().raise;
    /** `n` page frames, the raise's weight and state after each. */
    const run = (n: number): { weight: number; state: string }[] => {
      const out: { weight: number; state: string }[] = [];
      for (let i = 0; i < n; i++) { r.frame(); out.push({ weight: raise().weight, state: raise().state }); }
      return out;
    };
    return { r, marked, raise, run };
  }

  it('the last M67 thrown, an enemy marked: down 3 s idle; R1 held, up; let go, down at once; the firearm back, up', () => {
    const { r, marked, raise, run } = marking();
    marked.n = 1;
    expect(run(16).at(-1)!.weight).toBe(1);                         // control: the rifle up on the marked enemy (D:L453087-453092)
    expect(r.t.takeSlot(2)).toBe(true);
    for (let n = 0; n < 8 && r.t.grenade.stats().left > 0; n++) r.attempt();
    expect(r.t.grenade.stats().left).toBe(0);
    expect(r.t.grenade.equipped()).toBe(true);                      // the empty slot stays in the hand (research 361 s2)
    expect(r.t.grenade.held()).toBe('M67');
    const idle = run(Math.round(3 / DT));
    expect(idle.every((f) => f.state === 'down' && f.weight === 0)).toBe(true);   // the firearm's rule: up on the enemy
    r.press(true);
    const held = run(16);
    expect(held.at(-1)).toEqual({ weight: 1, state: 'up' });        // a press with none left: no wind-up, up while held
    expect(r.t.grenade.stats().left).toBe(0);
    r.press(false);
    const after = run(Math.round(1 / DT));
    expect(after.slice(4).every((f) => f.state === 'down')).toBe(true);   // let go: 3, then 0 -- down, no 5 s countdown
    expect(after.at(-1)!.weight).toBe(0);
    r.firearm!.selectFirearm('rifle');
    expect(r.t.grenade.equipped()).toBe(false);
    expect(run(16).at(-1)!.weight).toBe(1);                         // control: the firearm back, up on the marked enemy
    expect(raise().state).toBe('up');
    r.dispose();
  });
});
