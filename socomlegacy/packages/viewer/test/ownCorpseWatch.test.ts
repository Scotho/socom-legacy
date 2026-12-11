// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { Group, PerspectiveCamera } from 'three';
import type { WorldPoly } from '@s2u/scene';
import type { TraversalPose } from '../src/animator';
import type { BodyView } from '../src/bodyView';
import { FlyCamera } from '../src/camera';
import { packGround, type GroundData, type PlaySnapshot, type Walker } from '../src/mover';
import { corpseShownS } from '../src/net/deaths';
import { Play } from '../src/play';
import { WalkMode } from '../src/walk';

/**
 * OWN-CORPSE-WATCH (a player's report, 2026-12-01: "when spectating other people, I can't see my body where I died",
 * in a real room): a classic dead player's teammate view leaves the own body (`./spectatorView` `leaveSelf` -> the
 * walk's fly mode, `./netPage`), and the page's own corpse went with it -- `Play` posed and showed the body only from the
 * walk's snapshot, which fly mode has none of, and its fly rule is the test room's body switch
 * (`bodyVisible('fly', false)`, W2.1). The original draws a classic body whole on every console from the death until the
 * round's reload (research 317 §1.4, R317.1: the local controller's death handler `FUN_005979a0` takes the spectate
 * branch, D:L454485-454488, and starts no fade) -- the dying console's own included. So the walk hands its corpse off the
 * view (`WalkMode.corpseSnapshot`) and `Play` draws it where it lies, in its death clip, under the corpse rules it has on
 * the death camera (PAR-91's `ownCorpseS`, NU-11b's ghost); the frame stays the fly camera's (`viewStats().kind`).
 */

const floor = (minX: number, minZ: number, maxX: number, maxZ: number, y: number): WorldPoly => ({
  modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
  points: Float32Array.from([minX, y, minZ, maxX, y, minZ, maxX, y, maxZ, minX, y, maxZ]),
});
const GROUND: GroundData = packGround(
  { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 },
  [floor(-200, -200, 200, 200, 0)],
  [{ modelName: 'worldmodel', path: 'worldmodel/ground', first: 0, count: 1 }],
);
const canvas = (): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined;
  c.releasePointerCapture = () => undefined;
  c.hasPointerCapture = () => false;
  return c;
};

/** A walk on a floor, spawned at (150, 0, 150) facing 20 (`deathCameraStick.test.ts`'s rig). */
function walkRig(): WalkMode {
  const mode = new WalkMode(new FlyCamera(canvas()), () => undefined);
  mode.setGround(GROUND, null);
  expect(mode.respawn([150, 0, 150], 20)).toBe(true);
  return mode;
}

/**
 * The body 30 units over the floor and in the air -- where `setDead` leaves a SEAL shot on the rungs or a ledge (it drops
 * the move and sets the body airborne, `FUN_005a5da0` from `FUN_005af590` state 8, `walk.ts` `setDead`).
 */
function lift(mode: WalkMode): void {
  const w = mode['walker'] as Walker;
  w.state.y = 30;
  w.setAirborne(true);
  w.settle();
}

/** A play over a stand-in body (PAR-91's in `play.test.ts`) that keeps where it was placed. */
function standIn() {
  const placed: number[][] = [];
  const view = {
    group: new Group(), setVisible(on: boolean) { this.group.visible = on; }, place: (feet: readonly number[]) => { placed.push([...feet]); },
    setPose: () => undefined, setGearVisible: () => false, addProp: () => new Group(),
  };
  const play = new Play();
  play.setBody(view as unknown as BodyView, null);
  return { play, view, placed };
}

/** The death clip's pose at `frame` (the page's `setDeathPose`, timed from the death). */
const DEATH = (frame: number): TraversalPose => ({ clip: 'death_stand_head01', frame, loop: false, rootY: null });

/** A corpse as a walk hands it off the view: lying at (40, 0, -30), in its death clip. */
const CORPSE = {
  feet: [40, 0, -30], drawnFeet: [40, 0, -30], yaw: 90, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand',
  landing: null, jumps: 0, ground: { state: 'idle' }, action: null, turnRate: 0, dead: true, traversal: DEATH(30),
} as unknown as PlaySnapshot;

describe("OWN-CORPSE-WATCH: a classic dead player watching a teammate still sees their own body where it fell (research 317 §1.4)", () => {
  it('the walk hands its corpse off the view: none alive or on the body; dead in fly mode, the body where it lies in its death clip, the clip running on', () => {
    const mode = walkRig();
    expect(mode.corpseSnapshot()).toBeNull();                  // alive, walking
    mode.setMode('fly');
    expect(mode.corpseSnapshot()).toBeNull();                  // alive in fly mode (the test room's fly camera)
    expect(mode.resumeBody()).toBe(true);
    let frame = 2;
    mode.setDead(true);
    mode.setDeathPose(() => DEATH(frame));
    expect(mode.corpseSnapshot()).toBeNull();                  // dead on the own body: the walk's snapshot is the body's
    expect(mode.snapshot()?.traversal).toEqual(DEATH(2));
    mode.setMode('fly');                                       // the page's `leaveSelf`: a teammate's view
    expect(mode.snapshot()).toBeNull();                        // the walk's other readers (throws, drops, the rocket) still see no body walked
    const lying = mode.corpseSnapshot();
    expect(lying?.dead).toBe(true);
    expect(lying?.traversal).toEqual(DEATH(2));
    const at = lying!.drawnFeet ?? lying!.feet;
    expect(at[0]).toBeCloseTo(150, 3);
    expect(at[2]).toBeCloseTo(150, 3);
    frame = 40;
    expect(mode.corpseSnapshot()?.traversal).toEqual(DEATH(40)); // the death clip runs on off the view
    expect(mode.resumeBody()).toBe(true);                      // the page's `returnSelf`: the cycle back to the own body
    expect(mode.corpseSnapshot()).toBeNull();
    expect(mode.snapshot()?.traversal).toEqual(DEATH(40));
  });

  it("Play draws the corpse the walk hands it where it lies, for the whole of a classic round; the frame stays the fly camera's", () => {
    const { play, view, placed } = standIn();
    const camera = new PerspectiveCamera();
    const walk = { snapshot: () => null, view: () => 'third' as const, isDead: () => true, corpseSnapshot: () => CORPSE };
    play.frame(0.1, walk, camera, 0.1, corpseShownS('classic', 'own'));
    expect(view.group.visible).toBe(true);
    expect(placed.at(-1)).toEqual([40, 0, -30]);
    expect(play.viewStats().kind).toBe('fly');
    play.frame(0.1, walk, camera, 59.9, corpseShownS('classic', 'own'));   // 60 s dead: classic keeps it (OWN_BODY_FADE_READING)
    expect(view.group.visible).toBe(true);
  });

  it("off the view the corpse rules stand: a respawn game's own corpse hidden at 10 s, a ghost's never drawn; the living in fly mode by the body switch alone", () => {
    const camera = new PerspectiveCamera();
    const dead = { snapshot: () => null, view: () => 'third' as const, isDead: () => true, corpseSnapshot: () => CORPSE };
    {
      const { play, view } = standIn();                       // a respawn game (the test room's fly key while dead)
      play.frame(0.1, dead, camera, 9.9, corpseShownS('respawn', 'own'));
      expect(view.group.visible).toBe(true);
      play.frame(0.1, dead, camera, 0.2, corpseShownS('respawn', 'own'));   // 10.1 s: BODY_FADE_S, as on the body
      expect(view.group.visible).toBe(false);
    }
    {
      const { play, view } = standIn();                       // NU-11b H2: a ghost's own body is not drawn
      play.frame(0.1, dead, camera, 0.1, corpseShownS('classic', 'own'), true);
      expect(view.group.visible).toBe(false);
    }
    {
      const { play, view } = standIn();                       // alive in fly mode: hidden, unless the panel's switch asks
      const alive = { snapshot: () => null, view: () => 'third' as const, isDead: () => false, corpseSnapshot: () => null };
      play.frame(0.1, alive, camera, 0.1);
      expect(view.group.visible).toBe(false);
      play.setFlyToggle(true);
      play.frame(0.1, alive, camera, 0.1);
      expect(view.group.visible).toBe(true);
    }
  });

  it("through the page's cycle with the real walk: drawn on the body, drawn where it fell while a teammate is watched, drawn on the way back", () => {
    const mode = walkRig();
    const { play, view, placed } = standIn();
    const camera = new PerspectiveCamera();
    const shown = (): boolean => {
      mode.frame(1 / 60);
      play.frame(1 / 60, mode, camera, 1 / 60, corpseShownS('classic', 'own'));
      return view.group.visible;
    };
    expect(shown()).toBe(true);                                // alive, walking
    mode.setDead(true);
    mode.setDeathPose(() => DEATH(5));
    expect(shown()).toBe(true);                                // dead: the death camera on the own body
    mode.setMode('fly');                                       // `leaveSelf`: the first cycle, a teammate's view
    for (let i = 0; i < 30; i++) expect(shown()).toBe(true);
    const at = placed.at(-1)!;
    expect(at[0]).toBeCloseTo(150, 3);
    expect(at[2]).toBeCloseTo(150, 3);
    expect(mode.resumeBody()).toBe(true);                      // `returnSelf`: the cycle back to the own body
    expect(shown()).toBe(true);
  });
  it("OWN-CORPSE-WATCH fold (the fresh review's F1): a death in the air with the view on a teammate before the landing -- the corpse goes on falling and lies on the floor, not hung where it died", () => {
    const mode = walkRig();
    const feetY = (): number => { const s = mode.corpseSnapshot()!; return (s.drawnFeet ?? s.feet)[1]!; };
    lift(mode);                                                // off the floor (y 0): the death comes in the air
    expect(mode.mover()!.airborne).toBe(true);
    mode.setDead(true);
    mode.setDeathPose(() => DEATH(5));
    mode.setMode('fly');                                       // #983 / `leaveSelf`: the teammate's view, before the landing
    const died = feetY();
    expect(died).toBeGreaterThan(1);                           // in the air at the switch
    for (let i = 0; i < 240; i++) mode.frame(1 / 60);          // 4 s off the view, on the walk's own 60 Hz ticks
    expect(feetY()).toBeCloseTo(0, 3);                         // on the floor -- not hung at the death's height
    expect(mode.corpseSnapshot()!.airborne).toBe(false);
    for (let i = 0; i < 60; i++) mode.frame(1 / 60);
    expect(feetY()).toBeCloseTo(0, 3);                         // a corpse on the floor stays put
    // Where it lies is where the same death lies on the death camera (the twin walk never leaves its body): the one
    // body's ticks, its landing included, whichever view is on.
    const twin = walkRig();
    lift(twin);
    twin.setDead(true);
    twin.setDeathPose(() => DEATH(5));
    for (let i = 0; i < 300; i++) twin.frame(1 / 60);
    const at = mode.corpseSnapshot()!.feet, there = twin.snapshot()!.feet;
    for (let k = 0; k < 3; k++) expect(at[k]).toBeCloseTo(there[k]!, 6);
    expect(mode.snapshot()).toBeNull();                        // still off the view: the walk's other readers see no body
    expect(mode.resumeBody()).toBe(true);                      // `returnSelf`: back on the own body, where it lies
    mode.frame(1 / 60);
    expect(mode.snapshot()!.feet[1]).toBeCloseTo(0, 3);
    expect(mode.corpseSnapshot()).toBeNull();
    mode.setMode('fly');
    mode.setDead(false);                                       // a respawn (or the round's reset): nothing left off the view
    expect(mode.respawn([150, 0, 150], 20)).toBe(true);
    expect(mode.corpseSnapshot()).toBeNull();
  });

  it("the fold's corpse fall holds under the round screens: off the view, no actor is ticked there (LATER 580)", () => {
    const mode = walkRig();
    lift(mode);
    mode.setDead(true);
    mode.setMode('fly');
    const died = mode.corpseSnapshot()!.feet[1]!;
    let screens = true;
    mode.setRoundHold(() => screens);
    for (let i = 0; i < 120; i++) mode.frame(1 / 60);
    expect(mode.corpseSnapshot()!.feet[1]).toBeCloseTo(died, 6); // held where it is under the screens
    screens = false;
    for (let i = 0; i < 240; i++) mode.frame(1 / 60);
    expect(mode.corpseSnapshot()!.feet[1]).toBeCloseTo(0, 3);
  });
});
