import { describe, expect, it } from 'vitest';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import { FsAssetSource } from '@s2u/archive/node';
import { parseZdb, Zar, zdbMember } from '@s2u/archive';
import { buildGrid, findLadders, GAME_FRAME_DT, GameFrameAccumulator, polygonNormal, PROBE_LIFT, readSkeleton, SEAL_TUNING, type CollisionOwner, type Grid, type GridParams, type MotionClip, type WorldPoly } from '@s2u/scene';
import { fixture, FIXTURES_ABSENT } from '../../archive/test/fixtures';
import { loadMap } from '../src/loadMap';
import { clipsFromPack, motionTableFromArchive, type MotionEntry, type MotionTable } from '../src/motionTable';
import { CLIMB_COLUMN_END_READING, contactFromHits, CORNER_HITS_READING, cornerDrop, planClimb, type ClimbContact } from '../src/climb';
import { ACTION_CLIPS, ACTION_SECONDS, EYE_HEIGHT, groundGrid, groundPolygons, moverSnapshot, TICK, Walker, type Stance, type WalkInput } from '../src/walk';
import { FALL_FLINCH_POP_POSE_STEP_PLACEHOLDER, rootY as stanceRootY, throttleFrameEnds, STANCE_WORD_ACTION_CROUCH_READING, STANCE_WORD_CROUCH_FALLBACK_READING, STANCE_WORD_DIVE_REQUEST_READING } from '../src/mover';
import { Animator, blendWeight, PLAY_CLIPS } from '../src/animator';
import { BLEND_TIME_DEFAULT } from '../src/locomotion';
import { blendShapes, rootAt } from '../src/clipPath';
import { simClipsFromBytes } from '../src/simMap';
import { MoverSim } from '../src/net/moverSim';
import { Button, type Command } from '../src/net/protocol';
import { OneShotSteer, oneShotPhase, seatTurn, steerWeight } from '../src/net/emplacement';
import {
  CLIMB_CROUCH_END_READING, CLIMB_STEER_READING, CLIMB_STEP_UP_STICK_READING, STEP_UP_CROUCH_REF_READING, CLIMB_TOP_FLOOR_READING, CLIMB_CUT_READING, CLIMB_NO_INTERRUPT, CLIMB_RESUME_STICK_READING, LADDER_STANDOFF, PISTOL_CLIMB_CLIPS_READING, rippleAnimation,
  DIVE_END_BLEND_READING, DIVE_ROOT_FALL_READING, DIVE_ROOT_SEED_READING, Traversal, TRAVERSAL_CLIPS, type TraversalEvent,
  CLIMB_BODY_CLIPS, CLIMB_HIT_CANCELS_READING, CLIMB_OFFER_GATE_READING, CLIMB_PENDING_STANCE_READING, CLIMB_USEVELY_READING, climbOffered,
  CLIMB_OVER_AXES_READING, CLIMB_OVER_FALL_READING, CLIMB_STEER_TILT_READING, HANG_DROP_ROOT_READING, HANG_ROOT_CAP_READING, LEAN_RELOAD_GATE_READING, PEEK_HOLD_CONTINUES_READING,
} from '../src/traversal';

/**
 * The traversal moves (web research 86): synthetic hulls pin the rules, Frostfire's ladders (MP2, the fixture) pin the
 * whole against the game's own hull and, with the owner's `MOTION_P.ZAR`, the clips' own roots.
 */

const FIXTURES = resolve(process.env.S2U_TEST_FIXTURES || resolve(dirname(fileURLToPath(import.meta.url)), '../../../test-fixtures'));
const MP2 = fixture('RUN/MP2.ZDB');
const PACK = fixture('RUN/MOTION_P.ZAR');

/** The pack's traversal clips, read once. */
let packClips: ReturnType<typeof clipsFromPack> | null = null;
const PACK_CLIPS = (): ReturnType<typeof clipsFromPack> => (packClips ??= clipsFromPack(PACK!, TRAVERSAL_CLIPS));

/**
 * LATER 1222: `seal_climb_over` as the disc holds it -- skel_root's x y z per key, 19 keys (`RUN/MOTION_P.ZAR` through
 * `clipsFromPack`, decoded, RS.R8; research 313 s8.17's read) -- with its `motion.rdr` row (playback 1, `NoInterrupt` 0.8,
 * `BlendTime` unset), so the tests without the disc run the clip's own keys.
 */
const OVER_ROOT = [
  2.9609375, 10.9609375, 13.484375, 2.87109375, 10.8125, 12.91796875, 2.80859375, 10.62109375, 12.2265625, 2.77734375, 10.44140625, 11.3671875,
  2.76171875, 10.3046875, 10.421875, 2.7265625, 10.2265625, 9.47265625, 2.67578125, 10.515625, 8.53515625, 2.671875, 11.46484375, 7.6171875,
  2.76171875, 12.6796875, 6.8046875, 2.828125, 14.3359375, 6.25, 2.83984375, 15.28515625, 5.58203125, 2.8359375, 15.58984375, 4.9453125,
  2.8671875, 15.41796875, 4.23046875, 2.9140625, 14.9375, 3.36328125, 2.953125, 14.15234375, 2.296875, 2.97265625, 13.13671875, 1.05859375,
  2.96484375, 11.98828125, -0.34375, 2.91796875, 10.8125, -1.765625, 2.875, 10.00390625, -2.79296875,
];
const overClip = (): MotionClip => ({
  name: 'seal_climb_over', version: 0, duration: 19 / 30, frameCount: 19, rate: 30, unknown10: -1, unknown14: 1,
  parts: [{ index: 0, name: 'skel_root', flags: 0, translations: Float32Array.from(OVER_ROOT) } as unknown as MotionClip['parts'][number]],
});
const OVER_ENTRY: MotionEntry = {
  looped: false, playback: 1, maxVelocity: -1, blendTime: null, transitionA: null, transitionB: null, noInterrupt: 0.8, noFire: 1, callbacks: [{ name: 'climb_up', time: 0.1 }], normalize: [1, 1], refPt: [0, -0.96, -10.28],
};
const OVER_TABLE: MotionTable = new Map([['seal_climb_over', OVER_ENTRY]]);

const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
const BACK: WalkInput = { forward: -1, right: 0, boost: false };
const STILL: WalkInput = { forward: 0, right: 0, boost: false };

const quad = (pts: number[], ditype: number, appflags = 0, path = 'worldmodel/q'): WorldPoly => ({
  modelName: 'worldmodel', path, region: 0, ditype, material: 25, ptcount: 4, cameratype: 0, appflags, points: Float32Array.from(pts),
});
const floor = (x0: number, z0: number, x1: number, z1: number, y: number): WorldPoly => quad([x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0], 3);

function world(polys: WorldPoly[]): Grid {
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 100, cellsX: 4, cellsZ: 4, originX: -200, originZ: -200 };
  const owners: CollisionOwner[] = polys.map((p, i) => ({ modelName: p.modelName, path: `${p.path}${i}`, first: i, count: 1 }));
  return buildGrid(params, [], [], polys, owners);
}

/**
 * A 40-high wall across x at z 0 with a deck behind it (z < 0) at 40, the ground in front at 0, and a ladder on the
 * wall's face: the span 0..40 and the cap 40..50 (appflags 2), 6 wide.
 */
function ladderWorld(): { grid: Grid; polys: WorldPoly[] } {
  const polys = [
    floor(-100, 0, 100, 100, 0),
    floor(-100, -100, 100, 0, 40),
    quad([-100, 0, 0, 100, 0, 0, 100, 40, 0, -100, 40, 0], 2),
    quad([-3, 0, 0.2, 3, 0, 0.2, 3, 40, 0.2, -3, 40, 0.2], 2, 2, 'worldmodel/lad/ladder'),
    quad([3, 40, 0.2, -3, 40, 0.2, -3, 50, 0.2, 3, 50, 0.2], 2, 2, 'worldmodel/lad/ladder'),
  ];
  return { grid: world(polys), polys };
}

/**
 * LC-1: walks with `input` until the ladder offers CLIMB (`Traversal.climbPrompt`, kind 'ladder'), then presses the
 * action button and runs the press's tick -- the mount the original runs only on the press (`FUN_00550ef0`
 * D:L418120-418155). Throws if no ladder is offered within `max` ticks.
 */
function pressLadder(w: Walker, t: Traversal, input: WalkInput, max = 400): void {
  for (let i = 0; i < max && t.climbPrompt()?.kind !== 'ladder'; i++) w.tick(input);
  if (t.climbPrompt()?.kind !== 'ladder') throw new Error('no ladder CLIMB offered');
  t.action();
  w.tick(input);
}

/** Ticks until `until` holds or `max` ticks pass; the ticks taken. */
function run(w: Walker, input: WalkInput, until: () => boolean, max = 2000): number {
  for (let i = 0; i < max; i++) { if (until()) return i; w.tick(input); }
  return max;
}

describe('ladders: the list off the hull (web research 86 section 2)', () => {
  it('finds a ladder by its appflags 2, its span and cap, and the side it is climbed from', () => {
    const { grid, polys } = ladderWorld();
    const [l, ...rest] = findLadders(polys, grid);
    expect(rest).toEqual([]);
    expect(l!.bottom).toBeCloseTo(0, 6);
    expect(l!.top).toBeCloseTo(40, 6);
    expect(l!.capTop).toBeCloseTo(50, 6);
    expect(l!.halfWidth).toBeCloseTo(3, 6);
    expect([l!.nx, l!.nz]).toEqual([0, 1]);                          // the deck is at z < 0: climbed from z > 0
    expect(l!.sided).toBe(true);
  });
});

describe('the ladder on a synthetic wall (research 86 section 2)', () => {
  it('walking into the ladder facing it mounts it, climbs at 13.5 a second, and climbs off onto the deck', () => {
    const { grid, polys } = ladderWorld();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    const events: TraversalEvent[] = [];
    t.on((e) => events.push(e));
    w.place(0, 10, 20);
    w.state.yaw = 0;                                                 // facing -z, at the ladder
    pressLadder(w, t, FORWARD);                                       // LC-1: CLIMB offered, mounted on the press
    run(w, FORWARD, () => t.state().kind === 'ladderMount', 400);
    expect(events[0]).toEqual({ type: 'ladderMount', from: 'bottom' });
    run(w, FORWARD, () => t.state().kind === 'ladder', 400);
    expect(w.state.z).toBeCloseTo(0.2 + LADDER_STANDOFF, 6);        // on the rungs' centre line, the stand-off out
    expect(w.state.x).toBeCloseTo(0, 6);
    const y0 = w.state.y;
    for (let i = 0; i < 60; i++) w.tick(FORWARD);
    expect(w.state.y - y0).toBeCloseTo(13.5, 1);                    // one second at a full stick (K 1.7778, research 206 s2.4)
    expect(events.filter((e) => e.type === 'ladderRung').length).toBeGreaterThanOrEqual(1);
    run(w, FORWARD, () => t.state().kind === 'ladderOffTop', 2000);
    run(w, FORWARD, () => t.state().kind === 'none', 400);
    expect(events.at(-1)).toEqual({ type: 'ladderDismount', at: 'top' });
    expect(w.state.y).toBeCloseTo(40, 6);
    expect(w.state.z).toBeLessThan(0);                               // over the wall, on the deck
    expect(w.airborne).toBe(false);
  });

  it('does not mount a ladder walked past, faced away from, or approached from behind', () => {
    const { grid, polys } = ladderWorld();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(30, 10, 20); w.state.yaw = 0;                            // into the wall beside it
    run(w, FORWARD, () => false, 120);
    expect(t.state().kind).toBe('none');
    w.place(0, 10, 20); w.state.yaw = 180;                           // backing into it
    run(w, BACK, () => false, 120);
    expect(t.state().kind).toBe('none');
  });

  it('LDR-1: mounts on a wall contact with the ladder quad only, not walking into the wall beside it (FUN_005b4b40)', () => {
    const { grid, polys } = ladderWorld();
    const beside = new Walker(grid);
    const t = new Traversal(grid, polys);
    beside.driver = t;
    beside.place(8, 10, 20); beside.state.yaw = 0;                   // 5 past the quad's edge (x 3), into the plain wall
    run(beside, FORWARD, () => t.state().kind !== 'none', 120);
    expect(t.state().kind).toBe('none');
    expect(t.climbPrompt(), 'LC-1 (review F4): no CLIMB on the plain wall beside it').toBeNull();
    t.action(); beside.tick(FORWARD);
    expect(t.state().kind, 'and a press there mounts nothing').toBe('none');
    const over = new Walker(grid);
    const u = new Traversal(grid, polys);
    over.driver = u;
    over.place(2, 10, 20); over.state.yaw = 0;                       // over the quad
    pressLadder(over, u, FORWARD);                                   // LC-1: the press mounts what the contact offers
    expect(u.state().kind).toBe('ladderMount');
  });

  // LC-1 (the owner's playtest of 2026-11-11 on the original, FROSTFIRE r0004: CLIMB offered at the foot ~70 s, no grab;
  // `FUN_00550ef0` calls the mount `FUN_005b4b40` only under the controller's one-frame bit +0x170 0x4, D:L418120-418155,
  // which `FUN_00592d50` sets on the Action release with CLIMB selected, D:L452181-452183; the offer is `FUN_00593500` ->
  // `FUN_0059da60` -> `FUN_005b3ce0(a, 2)`, D:L452294-452301): a ladder's contact OFFERS CLIMB; only the press mounts.
  describe('LC-1: the ladder offered as CLIMB, mounted only on the action press', () => {
    const rig = (): { w: Walker; t: Traversal; events: TraversalEvent[] } => {
      const { grid, polys } = ladderWorld();
      const w = new Walker(grid), t = new Traversal(grid, polys), events: TraversalEvent[] = [];
      w.driver = t; t.on((e) => events.push(e));
      return { w, t, events };
    };

    it('walking into the ladder facing it does not mount: CLIMB is offered, not automatic (RED before LC-1: it mounted)', () => {
      const { w, t, events } = rig();
      w.place(0, 10, 20); w.state.yaw = 0;
      run(w, FORWARD, () => false, 240);                              // 4 s pushing into the rungs
      expect(t.state().kind).toBe('none');
      expect(events).toEqual([]);
      expect(t.climbPrompt()).toEqual({ visible: true, kind: 'ladder', automatic: false });
    });

    it('the press at the foot mounts from the bottom on the next tick', () => {
      const { w, t, events } = rig();
      w.place(0, 10, 20); w.state.yaw = 0;
      run(w, FORWARD, () => t.climbPrompt() !== null, 240);
      t.action();
      w.tick(FORWARD);
      expect(t.state().kind).toBe('ladderMount');
      expect(events[0]).toEqual({ type: 'ladderMount', from: 'bottom' });
      expect(t.climbPrompt()).toBeNull();                             // no CLIMB once on the ladder
    });

    it('a still body facing the foot keeps the offer and mounts on the press with no stick (no stick test in FUN_005b4b40)', () => {
      const { w, t, events } = rig();
      w.place(0, 10, 20); w.state.yaw = 0;
      run(w, FORWARD, () => t.climbPrompt() !== null, 240);
      run(w, STILL, () => false, 60);                                 // let go of the stick, still at the rungs
      expect(t.climbPrompt()).toEqual({ visible: true, kind: 'ladder', automatic: false });
      expect(t.state().kind).toBe('none');
      t.action();
      w.tick(STILL);
      expect(events[0]).toEqual({ type: 'ladderMount', from: 'bottom' });
    });

    it('the head offers CLIMB too and mounts only on the press', () => {
      const { w, t, events } = rig();
      w.place(0, 60, -20); w.state.yaw = 180;                          // on the deck facing the ladder (+z)
      run(w, FORWARD, () => false, 240);
      expect(t.state().kind).toBe('none');
      expect(t.climbPrompt()).toEqual({ visible: true, kind: 'ladder', automatic: false });
      t.action();
      w.tick(FORWARD);
      expect(events[0]).toEqual({ type: 'ladderMount', from: 'top' });
    });

    // LATER 1787 (LADDER-TOP-MOUNT-PINS; R4B-13 item 8; ledger row 32 PARTIAL; atlas-waves' read,
    // reading, pending review): the head's mount is the press on an offered CLIMB, and the offer asks FUN_005a7980(actor, 1)
    // (D:L469412) -- the swap -- and the lock's sets, so r0004's added refusal in CanMountLadderFromTop (r4 0x584d50-0x584d68)
    // has no player-visible case the offer leaves open for the terms the port carries (the uncarried ones: LATER 1860). PINS of the port's answer, not new behaviour.
    const atHead = (): { w: Walker; t: Traversal; events: TraversalEvent[] } => {
      const r = rig();
      r.w.place(0, 60, -20); r.w.state.yaw = 180;
      run(r.w, FORWARD, () => r.t.climbPrompt()?.kind === 'ladder', 240);
      expect(r.t.climbPrompt()?.kind).toBe('ladder');
      return r;
    };

    it('LATER 1787: a press at the head mid-swap mounts nothing (the offer refuses a swap, D:L469412)', () => {
      const { w, t, events } = atHead();
      expect(w.swapWeapon('pistol', false)).not.toBeNull();
      w.tick(STILL);
      expect(w.swapping()).toBe(true);
      expect(t.climbPrompt()).toBeNull();
      t.action(); w.tick(STILL);
      expect(t.state().kind).toBe('none');
      expect(events).toEqual([]);
    });

    it('LATER 1787: once the swap ends the head offers CLIMB again and the press mounts from the top', () => {
      const { w, t, events } = atHead();
      w.swapWeapon('pistol', false);
      run(w, STILL, () => !w.swapping(), 600);
      expect(w.swapping()).toBe(false);
      w.tick(STILL);
      expect(t.climbPrompt()?.kind).toBe('ladder');
      t.action(); w.tick(STILL);
      expect(events[0]).toEqual({ type: 'ladderMount', from: 'top' });
    });

    it("LATER 1787: the lock's sets (Walker.climbLock) refuse the head's offer and its press", () => {
      const { w, t, events } = atHead();
      w.climbLock = () => true;
      w.tick(STILL);
      expect(t.climbPrompt()).toBeNull();
      t.action(); w.tick(STILL);
      expect(events).toEqual([]);
      w.climbLock = null;
      w.tick(STILL);
      expect(t.climbPrompt()?.kind).toBe('ladder');
    });

    // LATER 1787 (the Fable review's F4, reading, pending a second read): r0004's controller PreTick FUN_0059a6e0 takes the
    // Action (D4:L494127-494168) before the item select (D4:L494210-494234); the select sets +0x5e1 bit 0x10
    // (FUN_005cc730 D4:L521058-521077), which the kit's pre-tick turns into the swap start (FUN_005c84c0 D4:L518537),
    // so FUN_005ad660(actor, 1) answers from the select on and the mount's re-ask (FUN_00584cf0 D4:L482145) refuses: r0004
    // mounts nothing on that command. The port agrees (the swap refuses the offer before the press is taken).
    it('LATER 1787: a swap pressed on the command of the Action at the head -- the port mounts nothing (as r0004)', () => {
      const { w, t, events } = atHead();
      w.swapWeapon('pistol', false);
      t.action();
      w.tick(STILL);
      expect(t.state().kind).toBe('none');
      expect(events).toEqual([]);
    });

    it('LATER 1787 (cx-1787 F2): the same as ONE command through MoverSim -- Swap | Action on one command at the head mounts nothing, the swap taken', () => {
      const { w, t, events } = atHead();
      const sim = new MoverSim(w, t);
      const cmd: Command = { seq: 1, forward: 0, right: 0, yaw: w.state.yaw, pitch: w.state.pitch, turn: 0, buttons: Button.Swap | Button.Action, stance: 0, weapon: 1 };
      sim.apply(cmd);
      for (let k = 2; k < 6; k++) sim.apply({ ...cmd, seq: k, buttons: 0 });
      expect(sim.weapon, 'the swap taken').toBe(1);
      expect(t.state().kind).toBe('none');
      expect(events).toEqual([]);
    });

    it('asks the offer\'s common gates as the crate\'s does (the same FUN_005b3ce0): none prone, scoped or swapping', () => {
      const { w, t } = rig();
      w.place(0, 10, 20); w.state.yaw = 0;
      run(w, FORWARD, () => t.climbPrompt() !== null, 240);
      expect(t.climbPrompt()?.kind).toBe('ladder');
      w.scoped = true;                                                // D:L452259-452262
      w.tick(STILL);
      expect(t.climbPrompt()).toBeNull();
      t.action(); w.tick(STILL);
      expect(t.state().kind).toBe('none');                            // the press finds no offer: no mount
      w.scoped = false;
      w.tick(STILL);
      expect(t.climbPrompt()?.kind).toBe('ladder');
    });

    it('the offer asks only "in front" (> 0, FUN_005b3ce0 D:L469233-469240); the press mounts only at >= 0.3 (FUN_005b4b40) -- review F2', () => {
      // A ladder on a wall no wider than itself: off its edge nothing is hit, so the contact stays (to 24) as the SEAL moves.
      const polys = [
        floor(-100, 0, 100, 100, 0),
        floor(-100, -100, 100, 0, 40),
        quad([-3, 0, 0, 3, 0, 0, 3, 40, 0, -3, 40, 0], 2),
        quad([-3, 0, 0.2, 3, 0, 0.2, 3, 40, 0.2, -3, 40, 0.2], 2, 2, 'worldmodel/lad/ladder'),
        quad([3, 40, 0.2, -3, 40, 0.2, -3, 50, 0.2, 3, 50, 0.2], 2, 2, 'worldmodel/lad/ladder'),
      ];
      const grid = world(polys), w = new Walker(grid), t = new Traversal(grid, polys);
      w.driver = t;
      w.place(0, 10, 20); w.state.yaw = 0;
      run(w, FORWARD, () => t.climbPrompt()?.kind === 'ladder', 240);
      run(w, FORWARD, () => false, 120);                              // on to the rungs (the offer came from ~19 out)
      const z = w.state.z;
      expect(z).toBeLessThan(8);
      // 21 along the face, 6.3 out: the offset's dot ~0.29, 22 off (< 24). LATER 1194B (the walls trial, 2026-11-21): was
      // the walk-in's stop z (~6.5 at 60 Hz walls); met once a game frame the walk-in stops up to a frame's move further out
      // (~7.0, a dot of 0.318 over the 0.3 under test), so the spot is set, not taken from the walk.
      w.place(21, 0, 6.3); w.state.yaw = 0;
      w.tick(STILL);
      const front = w.state.z / Math.hypot(21, w.state.z);
      expect(front).toBeGreaterThan(0); expect(front).toBeLessThan(0.3);
      expect(t.climbPrompt()?.kind, 'offered: in front, > 0').toBe('ladder');
      t.action(); w.tick(STILL);
      expect(t.state().kind, 'the press mounts nothing under 0.3').toBe('none');
    });

    it('offers nothing walking into the wall beside it, or backing into it', () => {
      const { w, t } = rig();
      w.place(30, 10, 20); w.state.yaw = 0;
      run(w, FORWARD, () => false, 120);
      expect(t.climbPrompt()).toBeNull();
      w.place(0, 10, 20); w.state.yaw = 180;
      run(w, BACK, () => false, 120);
      expect(t.climbPrompt()).toBeNull();
      t.action(); w.tick(BACK);
      expect(t.state().kind).toBe('none');
    });
  });

  it('climbs back down and steps off at the foot, and the action button slides down at 0.8 g', () => {
    const { grid, polys } = ladderWorld();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    const events: TraversalEvent[] = [];
    t.on((e) => events.push(e));
    w.place(0, 10, 20); w.state.yaw = 0;
    pressLadder(w, t, FORWARD);
    run(w, FORWARD, () => t.state().kind === 'ladder', 400);
    run(w, FORWARD, () => w.state.y > 10, 400);
    run(w, BACK, () => t.state().kind === 'ladderOffBottom', 800);
    run(w, STILL, () => t.state().kind === 'none', 400);
    expect(w.state.y).toBe(0);
    expect(w.state.z).toBeGreaterThan(0.2 + LADDER_STANDOFF);        // stepped back off the rungs
    expect(events.at(-1)).toEqual({ type: 'ladderDismount', at: 'bottom' });
    // Up again, then the slide.
    pressLadder(w, t, FORWARD);
    run(w, FORWARD, () => t.state().kind === 'ladder', 400);
    run(w, FORWARD, () => w.state.y > 12, 800);
    t.action();
    w.tick(STILL);
    expect(t.state().kind).toBe('ladderSlide');
    const from = w.state.y;
    const ticks = run(w, STILL, () => t.state().kind === 'ladderSlideLand', 800);
    expect(w.state.y).toBe(0);
    // The fall at 0.8 g from rest after "Ladder -> slide"'s 0.5 s: sqrt(2 h / (0.8 x 235)).
    expect(ticks * TICK).toBeCloseTo(0.5 + Math.sqrt((2 * from) / (0.8 * 235)), 0);
    expect(events.map((e) => e.type)).toContain('ladderSlideLand');
    run(w, STILL, () => t.state().kind === 'none', 400);
    expect(w.airborne).toBe(false);
  });

  it('mounts from the deck by backing onto the head\'s short quad, and climbs down to the ground', () => {
    const { grid, polys } = ladderWorld();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    const events: TraversalEvent[] = [];
    t.on((e) => events.push(e));
    w.place(0, 60, -20); w.state.yaw = 180;                          // on the deck facing the ladder (+z)
    pressLadder(w, t, FORWARD);
    run(w, FORWARD, () => t.state().kind === 'ladderMountTop', 400);
    expect(events[0]).toEqual({ type: 'ladderMount', from: 'top' });
    run(w, STILL, () => t.state().kind === 'ladder', 400);
    expect(w.state.z).toBeCloseTo(0.2 + LADDER_STANDOFF, 6);
    expect(t.yaw()).toBeCloseTo(0, 6);                               // turned to face the rungs
    run(w, BACK, () => t.state().kind === 'none', 3000);
    expect(w.state.y).toBe(0);
  });
});

describe.skipIf(!MP2)(`Frostfire's ladders${MP2 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it('finds the five ladders research 86 section 2.2 lists, each climbed from the side away from its deck', async () => {
    const map = await loadMap(new FsAssetSource(FIXTURES), 'RUN/MP2.ZDB');
    const grid = groundGrid(map.ground!);
    const ladders = findLadders(groundPolygons(map.ground!), grid);
    expect(ladders.map((l) => [Math.round(l.x), Math.round(l.z), Math.round(l.bottom), Math.round(l.top)])).toEqual([
      [548, 854, 100, 160], [783, 364, 100, 155], [497, 596, 100, 155], [989, 617, 103, 153], [159, 913, 100, 157],
    ]);
    expect(ladders.every((l) => l.sided)).toBe(true);
  });

  it('climbs the sniper ladder at (547.5, 854.4) from the 100 floor to the 160 deck with the disc\'s clips', async () => {
    const map = await loadMap(new FsAssetSource(FIXTURES), 'RUN/MP2.ZDB');
    const grid = groundGrid(map.ground!);
    const w = new Walker(grid);
    const t = new Traversal(grid, groundPolygons(map.ground!));
    if (PACK) {
      const readers = resolve(FIXTURES, '../public/maps/RUN/READERC.ZAR');
      const table = existsSync(readers) ? motionTableFromArchive(readFileSync(readers)) : null;
      t.setClips(clipsFromPack(PACK, TRAVERSAL_CLIPS), table);
    }
    w.driver = t;
    const l = t.ladders[0]!;
    expect(w.place(l.x + l.nx * 15, 115, l.z + l.nz * 15)).toBe(true);
    w.state.yaw = Math.atan2(l.nx, l.nz) * 180 / Math.PI;
    pressLadder(w, t, FORWARD, 600);
    run(w, FORWARD, () => t.state().kind === 'ladder', 600);
    expect(t.state().kind).toBe('ladder');
    const ticks = run(w, FORWARD, () => t.state().kind === 'none', 3000);
    expect(ticks).toBeLessThan(3000);
    expect(w.state.y).toBeCloseTo(160, 3);
    expect((w.state.x - l.x) * l.nx + (w.state.z - l.z) * l.nz).toBeLessThan(0);   // on the deck's side
  });
});

// ---- the climb (research 86 section 3) ---------------------------------------------------------------------------

/** A box from (x0, z0) to (x1, z1), `h` tall on the 0 floor, its four sides of `appflags`, its top a floor. */
function box(x0: number, z0: number, x1: number, z1: number, h: number, appflags: number): WorldPoly[] {
  return [
    quad([x0, 0, z1, x1, 0, z1, x1, h, z1, x0, h, z1], 2, appflags),
    quad([x0, 0, z0, x1, 0, z0, x1, h, z0, x0, h, z0], 2, appflags),
    quad([x0, 0, z0, x0, 0, z1, x0, h, z1, x0, h, z0], 2, appflags),
    quad([x1, 0, z0, x1, 0, z1, x1, h, z1, x1, h, z0], 2, appflags),
    floor(x0, z0, x1, z1, h),
  ];
}

function climbWorld(h: number, appflags: number): { grid: Grid; polys: WorldPoly[] } {
  const polys = [floor(-100, -100, 100, 100, 0), ...box(-10, -30, 10, 0, h, appflags)];
  return { grid: world(polys), polys };
}

/** A walker and its traversal on a hull, stood at (0, 0, z) facing -z, the box's near side at z 0. */
function climber(polys: WorldPoly[], grid: Grid, z = 12): { w: Walker; t: Traversal; events: TraversalEvent[] } {
  const w = new Walker(grid);
  const t = new Traversal(grid, polys);
  w.driver = t;
  const events: TraversalEvent[] = [];
  t.on((e) => events.push(e));
  w.place(0, 10, z);
  w.state.yaw = 0;
  return { w, t, events };
}

describe('the climb on a synthetic box (research 86 section 3)', () => {
  it('shows the climb prompt once the climbable side is touched, and the action climbs the crate onto its top', () => {
    const { grid, polys } = climbWorld(12, 4);
    const { w, t, events } = climber(polys, grid);
    expect(t.climbPrompt()).toBeNull();
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    expect(t.climbPrompt()).toEqual({ visible: true, kind: 'low', automatic: false });
    // The contact is kept stepping back (within 24, in front, facing it).
    for (let i = 0; i < 10; i++) w.tick(BACK);
    expect(t.climbPrompt()?.kind).toBe('low');
    t.action();
    w.tick(STILL);
    expect(events[0]).toEqual({ type: 'climbStart', kind: 'low' });
    const ticks = run(w, STILL, () => t.state().kind === 'none', 400);
    expect(ticks * TICK).toBeGreaterThan(1.25 * (29 / 30) ** 2);   // the clip's run to its last key (FUN_0028c4f0), after the steering
    expect(events.map((e) => e.type)).toEqual(['climbStart', 'climbUp', 'climbEnd']);
    expect(w.state.y).toBeCloseTo(12, 6);
    expect(w.state.z).toBeLessThan(0);                                // on the top, past the edge
    expect(w.airborne).toBe(false);
  });

  it('picks the clip by the height (FUN_00580b70): step, crate, medium, hang; nothing over 32 or on a plain wall', () => {
    const kind = (h: number, app: number): string | null => {
      const { grid, polys } = climbWorld(h, app);
      const { w, t } = climber(polys, grid, 5);
      run(w, FORWARD, () => false, 30);
      return t.climbPrompt()?.kind ?? null;
    };
    expect(kind(8, 1)).toBe('step');
    expect(kind(11, 1)).toBe('low');
    expect(kind(18, 1)).toBe('low');                                  // crate weight 1 - 6 / 14.5 = 0.59
    expect(kind(20, 1)).toBe('med');                                  // 0.45
    expect(kind(27, 3)).toBe('med');
    expect(kind(30, 1)).toBe('high');
    expect(kind(34, 1)).toBeNull();
    expect(kind(12, 0)).toBeNull();                                   // an ordinary wall is never climbed
    expect(kind(4, 4)).toBeNull();                                    // a crate under 5
  });

  it('steps onto a low crate with no press (appflags 4, 5 < h <= 10)', () => {
    const { grid, polys } = climbWorld(8, 4);
    const { w, t, events } = climber(polys, grid);
    run(w, FORWARD, () => events.length > 0, 200);
    expect(events[0]).toEqual({ type: 'climbStart', kind: 'step' });
    run(w, STILL, () => t.state().kind === 'none', 400);
    expect(w.state.y).toBeCloseTo(8, 6);
  });

  // NU-1c B12 (research 313 sections 1.2 and 8.1, its D13; CLIMB_STEP_UP_STICK_READING): the automatic step-up runs from
  // the offer with the contact held and faced -- `FUN_005b3ce0` calls `FUN_005b2620` for class 4 at 5 < h <= 10 with no
  // stick test (D:L469266-469276). The walk's own hit makes the contact; the next tick, the stick at rest, steps up.
  it('NU-1c B12: the automatic step-up needs no stick into the face -- the contact made, the stick let go, it steps up (RED before B12: nothing)', () => {
    const { grid, polys } = climbWorld(8, 4);
    const { w, t, events } = climber(polys, grid);
    // LATER 1194B (the walls trial, 2026-11-21): the contact is stored once a game frame, at its end (FUN_005483d0; the
    // second read of LATER 1334), so the walk runs until the frame's hit has made the contact (was: the first tick with a
    // hit, which can now fall between two frame ends).
    run(w, FORWARD, () => w.storedContact() !== null, 200);              // the walk's hit on the face: the contact made
    expect(events).toEqual([]);
    w.tick(STILL);
    expect(events[0]).toEqual({ type: 'climbStart', kind: 'step' });
    run(w, STILL, () => t.state().kind === 'none', 400);
    expect(w.state.y).toBeCloseTo(8, 6);
    expect(CLIMB_STEP_UP_STICK_READING).toBe('none');
  });

  // NU-1c B12 (research 313 sections 1.2, 6 and 8.1, its D12; CLIMB_TOP_FLOOR_READING): no floor test on the top --
  // `FUN_005b3ce0` and `FUN_005b2620` offer and push a class-4 face by its height alone (D:L469246-469285,
  // D:L468420-468504), and the end handler settles the body on the floor pick (`FUN_00589aa0` D:L446582-446648, `+0x2e4`
  // from `+0x404` each climb tick, D:L466784), the cut's and the uncut end's alike.
  it('NU-1c B12: a box whose top has no floor is offered and climbed; the end settles on the floor pick (RED before B12: nothing offered)', () => {
    const polys = [floor(-100, -100, 100, 100, 0), floor(-10, -30, 10, -2, 12.8), ...box(-10, -30, 10, 0, 11, 4).slice(0, 4)];
    const grid = world(polys);
    const { w, t, events } = climber(polys, grid);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    expect(t.climbPrompt()?.kind).toBe('low');                          // 11: the crate; its top's floor 1.8 over it, 2 in
    t.action();
    run(w, STILL, () => events.at(-1)?.type === 'climbEnd', 400);
    expect(w.state.y).toBeCloseTo(12.8, 6);                             // the floor pick at the feet, not the polygon's top 11
    expect(CLIMB_TOP_FLOOR_READING).toBe('dropped');
  });

  it('climbs over appflags 5 whatever its height, landing on the far side', () => {
    const polys = [floor(-100, -100, 100, 100, 0), ...box(-10, -2, 10, 0, 10, 5).slice(0, 4)];
    const grid = world(polys);
    const { w, t, events } = climber(polys, grid);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    expect(t.climbPrompt()?.kind).toBe('over');
    t.action();
    run(w, STILL, () => events.at(-1)?.type === 'climbEnd', 400);
    expect(w.state.y).toBe(0);
    expect(w.state.z).toBeLessThan(-2);                               // over the wall
  });

  // LATER 278 (research 313 s8.13 G1; CLIMB_OVER_RISE_READING, note only): the original's `Climb over` hand-off writes no
  // position (`FUN_00589aa0` D:L446538-446542) -- the actor carries the clip's vertical and the steer's (D:L438910,
  // D:L456435, D:L468933-468941) and the floor pick is made from there. The port ended the climb over at
  // `floorUnder(x, start y, z, 6.5)`, so a class-5 face whose top lies more than 12.48 over the start left the body on the
  // floor inside the obstacle's footprint. A block 16 tall and 20 deep, its top a floor: the end 6.0 past the edge is on it.
  const insideBlock = (w: Walker): boolean => w.state.x > -10 && w.state.x < 10 && w.state.z > -20 && w.state.z < 0 && w.state.y < 16 - 1e-6;
  const overBlock = (h = 16): { grid: Grid; polys: WorldPoly[] } => {
    const polys = [floor(-100, -100, 100, 100, 0), ...box(-10, -20, 10, 0, h, 5)];
    return { grid: world(polys), polys };
  };

  // The review of the build (finding 1): the pick's reject (`REJECT_ABOVE` 20, `scene/src/probe.ts`) was measured from
  // the feet left on the start line, so a class-5 top more than 20 over the start was refused and the body stayed inside.
  // The original's reject is from the actor, which the clip has carried (the same inference as G1's): measured from the
  // carried height, a 22-tall block's top is taken.
  it('LATER 278 G1b: a climb over a block 22 tall (over REJECT_ABOVE from the start) also ends on its top (RED before: y 0 inside)', () => {
    const { grid, polys } = overBlock(22);
    const { w, t, events } = climber(polys, grid);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    expect(t.climbPrompt()?.kind).toBe('over');
    t.action();
    run(w, STILL, () => events.at(-1)?.type === 'climbEnd', 400);
    for (let i = 0; i < 30; i++) w.tick(STILL);
    expect(w.state.x > -10 && w.state.x < 10 && w.state.z > -20 && w.state.z < 0 && w.state.y < 22 - 1e-6, `feet at (${w.state.x}, ${w.state.y}, ${w.state.z})`).toBe(false);
    expect(w.state.y).toBeCloseTo(22, 6);
  });

  it('LATER 278 G1: a climb over a block 16 tall and 20 deep ends on its top, not inside it; the walk away never enters it (RED before: y 0 inside)', () => {
    const { grid, polys } = overBlock();
    const { w, t, events } = climber(polys, grid);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    expect(t.climbPrompt()?.kind).toBe('over');
    t.action();
    run(w, STILL, () => events.at(-1)?.type === 'climbEnd', 400);
    expect(events.at(-1)).toEqual({ type: 'climbEnd', kind: 'over' });
    for (let i = 0; i < 30; i++) w.tick(STILL);
    expect(insideBlock(w), `feet at (${w.state.x}, ${w.state.y}, ${w.state.z})`).toBe(false);
    expect(w.state.y).toBeCloseTo(16, 6);                              // on the top
    const [x0, z0] = [w.state.x, w.state.z];
    let entered = false;
    for (let i = 0; i < 120; i++) { w.tick(FORWARD); entered ||= insideBlock(w); }
    expect(entered).toBe(false);
    expect(Math.hypot(w.state.x - x0, w.state.z - z0)).toBeGreaterThanOrEqual(10);
  });

  // LATER 1223 (rewrites LATER 278's G2, which asserted the cut; research 313 s8.16, CLIMB_OVER_AXES_READING): the
  // original takes no stick cut of `Climb over`. `FUN_005af930` -- called by the driver before its cut test (D:L418169)
  // -- sets the airborne bit for any action outside its suspended list (D:L466805-466806), skips the floor routine that
  // clears it under `Climb over` (D:L466808-466810) and, the bit set, zeroes the move axes and the turn (D:L466811-466815)
  // the cut then reads (D:L418182-418185). PROVEN on r0004 (l278-climbover F1/F2): the stick held forward from the press,
  // action 189 runs its full clip, then the run (action 2): F1 from its first action-189 row to its first other row is
  // 0.901 s of game clock (48.3831 to 49.2840; T1 the same), against the port's (18/19)^2 = 0.8975 s at 1/60 s ticks --
  // the tolerance 0.02 s around 0.901. The stick held and the stick at rest end
  // on the same tick, past the clip's last key, on the block top; the walk then takes the held stick.
  it('LATER 1223 (was LATER 278 G2): the stick held forward from the press does not cut the climb over -- its full length, then the walk on the top', () => {
    const climbOver = (input: WalkInput): { ticks: number; w: Walker; events: TraversalEvent[] } => {
      const { grid, polys } = overBlock();
      const { w, t, events } = climber(polys, grid);
      run(w, FORWARD, () => t.climbPrompt() !== null, 120);
      t.action();
      w.tick(input);
      expect(events[0]).toEqual({ type: 'climbStart', kind: 'over' });
      // LATER 1222: the ticks from the press's to the end's -- the elapsed time; the climb over now ends on the 60 Hz tick its
      // 28th game frame (the end test's, after 27 frames of the clip from the push's own) falls on, so the press's own tick
      // is not counted twice (was: 1 + these, the clip ending on the 60 Hz clock).
      const ticks = run(w, input, () => events.at(-1)?.type === 'climbEnd', 400);
      return { ticks, w, events };
    };
    const still = climbOver(STILL);
    const held = climbOver(FORWARD);
    expect(CLIMB_NO_INTERRUPT.seal_climb_over).toBe(0.8);              // the clip's NoInterrupt stands; the axes it reads are zero
    expect(held.ticks).toBe(still.ticks);                             // RED before LATER 1223: the cut past 0.8, 47 ticks against 55
    expect(held.ticks * TICK).toBeGreaterThanOrEqual((18 / 19) ** 2 - 1e-9);   // no cut before the clip's last key
    expect(held.ticks * TICK).toBeGreaterThan(0.901 - 0.02);           // the capture's clip, first 189 row to first other row, 0.901 s
    expect(held.ticks * TICK).toBeLessThan(0.901 + 0.02);
    expect(held.events.at(-1)).toEqual({ type: 'climbEnd', kind: 'over' });
    expect(insideBlock(held.w), `feet at (${held.w.state.x}, ${held.w.state.y}, ${held.w.state.z})`).toBe(false);
    expect(held.w.state.y).toBeCloseTo(16, 6);                         // on the top
    const z0 = held.w.state.z;
    for (let i = 0; i < 10; i++) held.w.tick(FORWARD);
    expect(held.w.state.z).toBeLessThan(z0 - 1);                       // the walk, on the held stick
    expect(held.w.state.z).toBeGreaterThan(-20);                       // still over the top (20 deep), not off its far edge
    expect(held.w.state.y).toBeCloseTo(16, 6);
    expect(CLIMB_OVER_AXES_READING).toBe('zeroed');
  });

  // LATER 1223's guard (green before and after): the other climbs keep the driver's cut -- the crate is suspended
  // (`FUN_005af930` D:L466760-466787: its floor copy, no airborne bit, no zeroing), so the stick past its NoInterrupt cuts.
  it('LATER 1223 guard: the stick held through a crate climb still cuts it before its last key', () => {
    const { grid, polys } = climbWorld(12, 4);
    const { w, t, events } = climber(polys, grid);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    expect(t.climbPrompt()?.kind).toBe('low');
    t.action();
    w.tick(FORWARD);
    const ticks = 1 + run(w, FORWARD, () => events.at(-1)?.type === 'climbEnd', 400);
    expect(ticks * TICK).toBeLessThan(1.25 * (29 / 30) ** 2);          // seal_climbcrate's whole run: cut before it
  });

  // LATER 278, the review's F3 guard, rewritten by LATER 1222 (research 313 s8.18 (d), (g)): a low class-5 fence, 7 tall
  // and 2 deep with no top -- one the walk does not step over (a 4-tall one is under the step height, 6.5, and is walked
  // over with no offer). Its climb over ends on the floor beyond it. It first asserted "the feet never under the floor"
  // and "the drawn root back at standing": the original contradicts both (l278-climbover, proven): on the 7.26 low fence
  // the feet go 2.90 under the start at clip frame 6 and 3.56 at frame 25 (MP81's cap: L1 0.69 at row 5 and 0.90 at 25, L2 0.80), while the root's
  // world height (the feet + skel_root) stays at least 6.57 over the start and ends there (`+0xfac`). So the guard now
  // holds the measured dip -- under the floor, within 0.3 of the low fence's -3.56 (the 7 fence's lift is 0.26 under the
  // 7.26's: the law dips it 0.23 deeper) -- and the drawn root (the feet plus `Traversal.pose().rootY`, what the camera,
  // the remote draw and the room's hit pose stand on) never under 6 over the floor.
  it('LATER 278 F3 guard (rewritten by LATER 1222): a climb over a low fence (7 tall) dips the feet as the original does, keeps the root up and ends on the floor', () => {
    const polys = [floor(-100, -100, 100, 100, 0), ...box(-10, -2, 10, 0, 7, 5).slice(0, 4)];
    const grid = world(polys);
    const { w, t, events } = climber(polys, grid);
    t.setClips([overClip()], OVER_TABLE);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    expect(t.climbPrompt()?.kind).toBe('over');
    t.action();
    let lowFeet = Infinity, lowDrawn = Infinity;
    for (let i = 0; i < 400 && events.at(-1)?.type !== 'climbEnd'; i++) {
      w.tick(STILL);
      const p = t.pose();
      if (events.at(-1)?.type === 'climbEnd') break;
      lowFeet = Math.min(lowFeet, w.state.y);
      if (p?.rootY != null) lowDrawn = Math.min(lowDrawn, w.state.y + p.rootY);
    }
    expect(events.at(-1)).toEqual({ type: 'climbEnd', kind: 'over' });
    expect(w.state.y).toBe(0);
    expect(w.state.z).toBeLessThan(-2);
    expect(lowFeet).toBeLessThan(0);                                    // the original's dip: RED before LATER 1222 (0)
    expect(Math.abs(lowFeet - -3.56)).toBeLessThanOrEqual(0.3);
    expect(lowDrawn).toBeGreaterThan(6);
  });

  // LATER 1222 (research 313 s8.15-8.18; CLIMB_OVER_BLEND_READING, CLIMB_OVER_FRAME_ORDER_READING): the original's climb
  // over carries the body's vertical mid-clip -- PROVEN on r0004 (l278-climbover, shadow PC 3, `rows.csv`: the feet rise
  // with the clip while skel_root's local y stays 10.0-11.487). The law (s8.18 (a), read at its source: the phase
  // `FUN_0028c4f0`, the root's velocity from the key slopes `FUN_0028c250`/`FUN_00289bb0`, the steer `FUN_005b3340` on the
  // root node's last capped y, the node blended over 0.4 s `FUN_00576860` and capped `FUN_0059afd0`), run once a game
  // frame with the push's own frame advancing (pairing (B), the review's F1), is scored against every row. One synthetic
  // class-5 face a measured trial, its top the capture's top less the start (the fence 64.27 - 47.0594; MP81's cap 130.15 -
  // 120.0039; the low fence 56.49 - 49.2313, its floor beyond at the walk-away's 48.6609); `seal_climb_over`'s root is the
  // disc's, decoded below (`overClip`). The rows (decoded, RS.R8) are the feet less the start at each action-189 row
  // (T2's/F2's stale recorder row dropped), skel_root's y beside them; the law's values are the scratch scoring's
  // (`law.py`/`built.py`, research 313 s8.18 (c), not committed). Tolerances: each trial's scored maximum under (B) plus
  // 0.07 (s8.18 (g)): T1 0.40 (0.33), F1 0.46 (0.39 from the port's standing snapshot, the capture's running 11.3587 not
  // in the simulation), L1 0.47 at its rows' own clock (0.40; its clock steps half a frame at row 6), L1x 0.10 (0.03).
  // The row after the clip: on the fence `+0xfac` less the revealed (standing) root, held one game frame, 0.66 (scored
  // 0.58: the original's revealed node is action 9's first frame, 10.60, unread -- CLIMB_OVER_FALL_READING), then the
  // floor beyond; on the low faces the floor beyond at once.
  // LATER 1244 (research 313 s8.20 (f), s8.21): each face now leans by its disc polygon's first-triangle normal y `ny`
  // (the fence `alaska4d_fence01` 0.05614, the low fence 0.00521, MP81's cap -0.00301; `CLIMB_STEER_TILT_READING`), the law
  // with the tilt (the scratch `l278arr.py`, not committed), and the tolerances tightened to each trial's scored maximum
  // under it plus a margin: T1 0.06 (0.037), F1 0.06 (0.039), L1 0.46 at its rows' own clock (0.385: its short frames,
  // the ruled known departure), L1x 0.03 (0.006); the fence's row after the clip `+0xfac` less `Jump fall`'s root
  // (`CLIMB_OVER_FALL_READING`), 0.06 (0.034; was 0.66 on the standing root).
  interface OverTrial { h: number; ny: number; far: number; input: WalkInput; tol: number; obs: number[]; law?: number[]; skel?: number[]; clock?: number[]; rows?: number; hand: number | null; handTol: number; handNode?: number }
  const L1222: Record<'T1' | 'F1' | 'L1' | 'L1x', OverTrial> = {
    T1: {
      h: 17.2106, ny: 0.05614, far: 0, input: STILL, tol: 0.06, hand: 5.652, handTol: 0.06,
      obs: [0.266, 0.827, 1.636, 2.576, 3.565, 4.522, 5.359, 6.274, 7.398, 8.268, 8.875, 9.649, 10.565, 11.101, 11.254, 11.419, 11.285, 10.954, 10.619, 10.09, 9.409, 8.722, 7.95, 7.156, 6.361, 6.153, 6.246],
      skel: [11.4757, 11.4434, 11.3761, 11.2651, 11.105, 10.8927, 10.6782, 10.5845, 10.6549, 11.1896, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.13, 10.4898, 10.0039],
      law: [0.268, 0.833, 1.647, 2.593, 3.587, 4.549, 5.389, 6.307, 7.433, 8.304, 8.912, 9.686, 10.602, 11.138, 11.291, 11.455, 11.321, 10.990, 10.655, 10.126, 9.445, 8.757, 7.985, 7.191, 6.395, 6.187, 6.280],
    },
    F1: {
      h: 17.2106, ny: 0.05614, far: 0, input: FORWARD, tol: 0.06, hand: 5.651, handTol: 0.06,
      obs: [0.272, 0.845, 1.669, 2.624, 3.625, 4.588, 5.423, 6.329, 7.44, 8.296, 8.891, 9.654, 10.566, 11.1, 11.253, 11.418, 11.284, 10.953, 10.618, 10.089, 9.408, 8.72, 7.949, 7.155, 6.36, 6.152, 6.244],
      law: [0.268, 0.833, 1.647, 2.593, 3.587, 4.549, 5.389, 6.307, 7.433, 8.304, 8.912, 9.686, 10.602, 11.138, 11.291, 11.455, 11.321, 10.990, 10.655, 10.126, 9.445, 8.757, 7.985, 7.191, 6.395, 6.187, 6.280],
    },
    L1: {
      h: 10.1461, ny: -0.00301, far: 0, input: STILL, tol: 0.46, hand: null, handTol: 0,
      obs: [-0.115, -0.274, -0.434, -0.586, -0.683, -0.694, -0.62, -0.318, 0.035, 0.736, 1.406, 1.794, 2.667, 3.198, 3.775, 3.962, 3.853, 3.745, 3.442, 2.946, 2.45, 1.808, 1.082, 0.357, -0.386, -0.895, -0.682],
      clock: [0, 1, 2, 3, 4, 5, 5.5, 6.5, 7.5, 8.5, 9.5, 10.5, 11.5, 12.5, 13.5, 14.5, 15.5, 16.5, 17.5, 18.5, 19.5, 20.5, 21.5, 22.5, 23.5, 24.5, 25.5],
      law: [-0.114, -0.274, -0.433, -0.586, -0.683, -0.693, -0.636, -0.288, 0.469, 1.132, 1.643, 2.389, 3.307, 3.859, 4.038, 4.228, 4.119, 3.816, 3.513, 3.017, 2.375, 1.733, 1.008, 0.265, -0.478, -0.633, -0.503],
    },
    L1x: {
      h: 7.2587, ny: 0.00521, far: 48.6609 - 49.2313, input: STILL, tol: 0.03, hand: null, handTol: 0,
      obs: [-0.255, -0.68, -1.2, -1.761, -2.269, -2.651, -2.9, -2.78, -2.181, -1.617, -1.163, -0.448, 0.455, 1.0, 1.173, 1.359, 1.247, 0.939, 0.632, 0.131, -0.516, -1.164, -1.896, -2.646, -3.396, -3.559, -3.434],
      skel: [11.4757, 11.4434, 11.3761, 11.2651, 11.105, 10.8927, 10.6782, 10.5845, 10.6549, 11.1896, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.13, 10.4898, 10.0039],
      law: [-0.254, -0.679, -1.198, -1.759, -2.266, -2.647, -2.895, -2.775, -2.176, -1.612, -1.157, -0.442, 0.460, 1.005, 1.178, 1.364, 1.252, 0.945, 0.637, 0.136, -0.511, -1.159, -1.891, -2.641, -3.391, -3.554, -3.429],
    },
  };

  /**
   * LATER 1244: a class-5 fence `h` tall and 2 deep across x -10..10 (four sides, no top) whose near face leans back so its
   * first-triangle normal (`(p2 - p1) x (p0 - p1)`, the hull's hit normal, research 281 s4.3) has y `ny` -- the disc face's
   * measured slope -- its top edge `h ny / sqrt(1 - ny^2)` behind its foot.
   */
  function leanFence(h: number, ny: number): WorldPoly[] {
    const [x0, x1, z0] = [-10, 10, -2], lean = -(h * ny) / Math.sqrt(1 - ny * ny);
    return [
      quad([x0, 0, 0, x1, 0, 0, x1, h, lean, x0, h, lean], 2, 5),
      quad([x0, 0, z0, x1, 0, z0, x1, h, z0, x0, h, z0], 2, 5),
      quad([x0, 0, z0, x0, 0, 0, x0, h, lean, x0, h, z0], 2, 5),
      quad([x1, 0, z0, x1, 0, 0, x1, h, lean, x1, h, z0], 2, 5),
    ];
  }

  /**
   * One trial: the face `h` tall and 2 deep (four class-5 sides, no top; LATER 1244: its near face leaning by `ny`), the
   * floor at 0 and, where `far` is given, the floor beyond it at `far`; the walker at the start, Action pressed. Each game frame from the press's (frame 0, the push's
   * own advance, pairing (B)) is sampled on the 60 Hz tick it falls on (a `GameFrameAccumulator` fed each tick after the
   * press's): the feet less the start and the drawn root over the feet.
   */
  function overTrial(o: OverTrial): { feet: number[]; drawn: number[]; events: TraversalEvent[] } {
    const fence = leanFence(o.h, o.ny);
    const polys = o.far === 0 ? [floor(-100, -100, 100, 100, 0), ...fence] : [floor(-100, -2, 100, 100, 0), floor(-100, -100, 100, -2, o.far), ...fence];
    const grid = world(polys);
    const { w, t, events } = climber(polys, grid);
    t.setClips([overClip()], OVER_TABLE);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    expect(t.climbPrompt()?.kind).toBe('over');
    const y0 = w.state.y;
    const feet: number[] = [], drawn: number[] = [];
    const sample = (): void => { feet.push(w.state.y - y0); drawn.push(t.pose()?.rootY ?? Number.NaN); };
    t.action();
    w.tick(o.input);
    expect(events[0]).toEqual({ type: 'climbStart', kind: 'over' });
    sample();
    const clock = new GameFrameAccumulator();
    for (let i = 0; i < 200 && feet.length < 29; i++) {
      w.tick(o.input);
      if (clock.advance(TICK) > 0) sample();
    }
    return { feet, drawn, events };
  }

  // LATER 1222: a climb over popped mid-clip by a flinch (`flinchPop`, CLIMB_HIT_CANCELS_READING) runs the end handler from
  // the actor's own height -- the carried feet and node (`+0xfac`), the pick taken from there as the hand-off's is
  // (`FUN_00589aa0` D:L446538-446542; s8.18 (f) 5) -- not from the start line: on the 16-tall, 20-deep block, popped with
  // the body over the top (game frame 25, past the edge) it stands on the top; popped before the face (game frame 3) on
  // the floor in front.
  it('LATER 1222: a flinch mid-clip settles the climb over from its carried height -- on the top past the edge, on the floor before it', () => {
    const popAt = (frame: number): Walker => {
      const { grid, polys } = overBlock();
      const { w, t } = climber(polys, grid);
      t.setClips([overClip()], OVER_TABLE);
      run(w, FORWARD, () => t.climbPrompt() !== null, 120);
      t.action();
      w.tick(STILL);
      const clock = new GameFrameAccumulator();
      for (let n = 1; n <= frame;) { w.tick(STILL); if (clock.advance(TICK) > 0) n++; }
      expect(t.state().kind).toBe('climb');
      expect(t.flinchPop(w)).toBe(true);
      return w;
    };
    const past = popAt(25);
    expect(past.state.z).toBeLessThan(-2);
    expect(past.state.y).toBeCloseTo(16, 6);
    const before = popAt(3);
    expect(before.state.z).toBeGreaterThan(0);
    expect(before.state.y).toBeCloseTo(0, 6);
  });

  for (const [name, o] of Object.entries(L1222)) {
    it(`LATER 1222 ${name}: the climb over carries the feet as the original's do, each game frame within ${o.tol} of l278-climbover's rows (RED before: on ClipPath's line)`, () => {
      const { feet, drawn, events } = overTrial(o);
      expect(feet.length).toBe(29);
      const at = (x: number): number => { const j = Math.floor(x + 1e-9), f = x - j; return feet[j]! + (feet[j + 1]! - feet[j]!) * f; };
      const misses = o.obs.map((y, i) => Math.abs(at(o.clock?.[i] ?? i) - y));
      expect(Math.max(...misses), `per frame: ${misses.map((m) => m.toFixed(2)).join(' ')}`).toBeLessThanOrEqual(o.tol);
      // The port is the law: its frames the scratch scoring's within its rounding.
      const off = o.law!.map((y, i) => Math.abs(feet[i]! - y));
      expect(Math.max(...off), `against the law: ${off.map((m) => m.toFixed(3)).join(' ')}`).toBeLessThan(0.005);
      if (o.skel) {
        // The drawn root over the feet is the blended, capped node (CLIMB_OVER_BLEND_READING): skel_root's row within 0.01.
        const node = o.skel.map((y, i) => Math.abs(drawn[i]! - y));
        expect(Math.max(...node), `node: ${node.map((m) => m.toFixed(4)).join(' ')}`).toBeLessThan(0.01);
      }
      // The row after the clip (game frame 27, the end test's): on the fence +0xfac less the revealed node (LATER 1244:
      // `Jump fall`'s root; was the standing root), held one frame, then the floor beyond; on the low faces the floor
      // beyond at once.
      if (o.hand !== null) {
        expect(Math.abs(feet[27]! - o.hand)).toBeLessThanOrEqual(o.handTol);
        expect(feet[28]).toBeCloseTo(o.far, 6);
      } else {
        expect(feet[27]).toBeCloseTo(o.far, 6);
      }
      expect(events.at(-1)).toEqual({ type: 'climbEnd', kind: 'over' });
    });
  }

  // LATER 1244 (research 313 s8.20, s8.21; CLIMB_STEER_TILT_READING, CLIMB_OVER_FALL_READING): the climb over's steer turns
  // the stored `refPt` each frame by the shortest arc from `+0x9c` (0, 0, -1) onto the contact's reversed normal in the
  // body's frame, its vertical kept (`FUN_005b1a10` D:L467927-467932, `FUN_005b3340` D:L468840-468844, D:L468892-468893),
  // and the hand-off over the pick stands on `+0xfac` less the node the end reveals -- `Jump fall`'s root, 10.59765625
  // (`FUN_0059afd0` D:L456368-456371). PROVEN on r0004 (l1222-climbover2, shadow PC 3, per-frame PINE reads; research 313
  // s8.20): the gap-free trials S1b (MP1 `alaska4d_fence01`, 17.1652 over the start, ny 0.05614), S3b (MP1's low fence,
  // 7.2536, ny 0.00521; its floor at the hand-off row, 0.2531 over the start) and S2 (MP81 `cell3_drydockcap1`, 10.1452,
  // ny -0.00301). The rows (decoded, RS.R8) are the feet less the start at each action-189 row, scored on the rows before
  // the console's short frame (S3b's clip frame 23, S2's 9: the ruled known departure, research 313 s8.20 (b) 2): the
  // source law with the tilt matches them within 0.0022 / 0.0007 / 0.0000 at the port's fixed frame (the scratch
  // `rows.py`, not committed), so 0.01. The fence's hand-off row 63.2992 - 10.5977 less the start (5.6421; the law 5.6405)
  // within 0.01 (achieved 0.0016), its drawn node `Jump fall`'s root; the low faces' the floor beyond at once. RED before: the flat `refPt`
  // misses S1b by 0.358, and the standing root leaves its hand-off row 0.62 under.
  const L1244: Record<'S1b' | 'S3b' | 'S2', OverTrial> = {
    S1b: {
      h: 17.1652, ny: 0.05614, far: 0, input: STILL, tol: 0.01, hand: 5.6421, handTol: 0.01, handNode: 10.5977,   // far 0: a synthetic floor beyond (the capture's next row is +1.336), not compared
      obs: [0.2651, 0.8254, 1.6333, 2.5722, 3.5595, 4.5156, 5.351, 6.2651, 7.3885, 8.2583, 8.8652, 9.639, 10.5549, 11.091, 11.2446, 11.4092, 11.275, 10.9443, 10.6091, 10.0802, 9.3991, 8.712, 7.9404, 7.146, 6.351, 6.1433, 6.2359],
      skel: [11.4757, 11.4434, 11.3761, 11.2651, 11.105, 10.8927, 10.6782, 10.5845, 10.6549, 11.1896, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.487, 11.13, 10.4898, 10.0039],
    },
    S3b: {
      h: 7.2536, ny: 0.00521, far: 49.4844 - 49.2313, input: STILL, tol: 0.01, rows: 23, hand: null, handTol: 0,
      obs: [-0.2545, -0.6798, -1.1997, -1.7612, -2.269, -2.6511, -2.8996, -2.7803, -2.1811, -1.6175, -1.163, -0.448, 0.4549, 0.9995, 1.1726, 1.3588, 1.2465, 0.9393, 0.6319, 0.1312, -0.5161, -1.1641, -1.8962],
    },
    S2: {
      h: 10.1452, ny: -0.00301, far: 0, input: STILL, tol: 0.01, rows: 9, hand: null, handTol: 0,
      obs: [-0.1145, -0.2737, -0.4337, -0.5862, -0.6834, -0.694, -0.6371, -0.2884, 0.4682],
    },
  };

  for (const [name, o] of Object.entries(L1244)) {
    it(`LATER 1244 ${name}: the steer's tilt carries the feet within ${o.tol} of l1222-climbover2's rows, and the hand-off stands on the revealed node (RED before: the flat refPt, the standing root)`, () => {
      const { feet, drawn, events } = overTrial(o);
      expect(feet.length).toBe(29);
      const misses = o.obs.slice(0, o.rows ?? o.obs.length).map((y, i) => Math.abs(feet[i]! - y));
      expect(Math.max(...misses), `per frame: ${misses.map((m) => m.toFixed(4)).join(' ')}`).toBeLessThanOrEqual(o.tol);
      if (o.skel) {
        const node = o.skel.map((y, i) => Math.abs(drawn[i]! - y));
        expect(Math.max(...node), `node: ${node.map((m) => m.toFixed(4)).join(' ')}`).toBeLessThan(0.01);
      }
      if (o.hand !== null) {
        expect(Math.abs(feet[27]! - o.hand), `hand-off row ${feet[27]}`).toBeLessThanOrEqual(o.handTol);
        expect(Math.abs(drawn[27]! - o.handNode!), `hand-off node ${drawn[27]}`).toBeLessThan(0.001);   // skel_root on the action-9 row
        expect(feet[28]).toBeCloseTo(o.far, 6);
      } else {
        expect(feet[27]).toBeCloseTo(o.far, 6);
      }
      expect(events.at(-1)).toEqual({ type: 'climbEnd', kind: 'over' });
    });
  }

  // LATER 1244: the two readings' values. `+0x9c` is set at run time (zero in the ELF's file image); the capture measures it
  // as the body's forward (0, 0, -1) (research 313 s8.20 (b) 1). `Jump fall`'s Seal clip `seal_runningjump_in_air` holds one
  // skel_root key, its y the node the hand-off subtracts -- pinned against the disc's pack where the fixture is present.
  it("LATER 1244: the tilt turns from the body's forward, and the revealed node is seal_runningjump_in_air's one root key", () => {
    expect(CLIMB_STEER_TILT_READING).toEqual([0, 0, -1]);
    expect(CLIMB_OVER_FALL_READING).toBe(10.59765625);
  });
  it.skipIf(!PACK)("LATER 1244: CLIMB_OVER_FALL_READING is the disc pack's Jump fall root (RUN/MOTION_P.ZAR, seal_runningjump_in_air)", () => {
    const [fall] = clipsFromPack(PACK!, ['seal_runningjump_in_air']);
    const root = fall!.parts.find((q) => q.name === 'skel_root')!.translations;
    expect(root.length).toBe(3);                                       // one key
    expect(root[1]).toBe(CLIMB_OVER_FALL_READING);
  });

  it('hangs from a 30-high ledge, and the stick ahead pulls up onto it', () => {
    const { grid, polys } = climbWorld(30, 1);
    const { w, t, events } = climber(polys, grid);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    t.action();
    run(w, STILL, () => t.state().kind === 'hang', 400);
    expect(w.state.y).toBeGreaterThan(5);
    expect(w.airborne).toBe(false);                                   // held by the hang, not falling
    run(w, FORWARD, () => t.state().kind === 'none', 400);
    expect(events.map((e) => e.type)).toEqual(['climbStart', 'jumpWhoosh', 'pullUp', 'climbEnd']);
    expect(w.state.y).toBeCloseTo(30, 6);
  });

  it('the jump-grab: a 36 ledge is out of reach from the floor, and in reach at the top of a jump', () => {
    const { grid, polys } = climbWorld(36, 1);
    const { w, t, events } = climber(polys, grid);
    run(w, FORWARD, () => false, 60);
    expect(t.climbPrompt()).toBeNull();                               // h 36 > 32
    w.setAirborne(true, 60);                                         // a jump's rise
    run(w, STILL, () => t.climbPrompt() !== null, 60);
    expect(w.airborne).toBe(true);
    expect(t.climbPrompt()?.kind).toBe('high');
    t.action();
    w.tick(FORWARD);
    run(w, FORWARD, () => t.state().kind === 'none', 800);
    expect(events[0]).toEqual({ type: 'climbStart', kind: 'high' });
    expect(w.state.y).toBeCloseTo(36, 6);
  });

  // SEGMENT-BODY part 4 (the r0004 jump-near-wall capture, 2026-11-04; `JUMP_CONTACT_PROVEN` 'none'): the running jump
  // reads no stored contact, so pressed 16 out, the weapon line already holding the face, it launches. *Was* (part 2,
  // the r0001 reading, `FUN_0057e1b0` D:L440815-440819): pressed 25 out, beyond the line's reach, and 16 out the standing
  // jump.
  it('the jump-grab off the walk own running jump (79.9 up, research 80): a 36 ledge climbed from the air', () => {
    const { grid, polys } = climbWorld(36, 1);
    const { w, t, events } = climber(polys, grid, 40);
    run(w, FORWARD, () => Math.hypot(w.state.vx, w.state.vz) > 60, 60);
    run(w, FORWARD, () => w.state.z < 16, 60);
    expect(w.storedContact()?.poly.appflags, 'the weapon line holds the face 16 out').toBe(1);
    expect(w.jump()).toBe(true);
    expect(w.action?.name).toBe('launch');
    run(w, FORWARD, () => t.climbPrompt() !== null && w.airborne, 90);
    expect(w.airborne).toBe(true);
    expect(t.climbPrompt()?.kind).toBe('high');                      // 36 less the rise: within the table's 32
    t.action();
    w.tick(FORWARD);
    expect(events[0]).toEqual({ type: 'climbStart', kind: 'high' });
    expect(w.airborne).toBe(false);                                   // the climb holds it: the jump and its fall are over
    expect(w.action).toBeNull();
    run(w, FORWARD, () => t.state().kind === 'none', 800);
    expect(w.state.y).toBeCloseTo(36, 6);
    expect(w.action).toBeNull();
  });

  // PB-3b (research 281 s4.2; reading, pending review): the move solver's segment test is one-sided on the hull -- a
  // crossing from behind a polygon's own normal is no hit (FUN_002dd150's VU0 program, micro 288-333: the start in front,
  // the end behind; the hull's collider has `+0x80` bit 1 clear, FUN_00316e30 D:L215828, so FUN_002d2890
  // D:L174831-174837 asks one side), and the hit's normal is the polygon's own. So a climb face is offered from its front
  // only. `box`'s far side (z0) is wound with its normal +z, into the box: from -z it is met from behind.
  it('a climb face met from behind its own normal offers nothing; wound to face the walker, the same face offers the climb', () => {
    const from = (polys: WorldPoly[]): string | null => {
      const grid = world(polys);
      const { w, t } = climber(polys, grid, -42);
      w.state.yaw = 180;                                              // facing +z, toward the box's far side at z -30
      run(w, FORWARD, () => t.climbPrompt() !== null, 120);
      return t.climbPrompt()?.kind ?? null;
    };
    const behind = [floor(-100, -100, 100, 100, 0), ...box(-10, -30, 10, 0, 12, 4)];
    expect(from(behind)).toBeNull();                                  // was 'low': `contactOf` turned the normal
    const outward = behind.slice();
    outward[2] = quad([10, 0, -30, -10, 0, -30, -10, 12, -30, 10, 12, -30], 2, 4);   // the far side wound to face -z
    expect(from(outward)).toBe('low');
  });

  // PAR-21a C1 (research 281 s4.1; reading, pending review): the move solver stores the best hit of the move whether or
  // not its polygon climbs (`FUN_005483d0` D:L413866; the centre's and the head line's records, D:L413823-413848). From
  // the crate's face along a coplanar plain wall, the plain wall's hit is the contact, and nothing is offered on it.
  it('PAR-21a C1: a crate face met, then a coplanar plain wall met on a later move -- the plain wall is the contact, no climb offered (RED: the crate kept)', () => {
    const plain = quad([11, 0, 0, 40, 0, 0, 40, 30, 0, 11, 30, 0], 2, 0, 'worldmodel/plain');   // z 0, facing +z, as the crate's near side
    // MV-PARITY (b2): the crate's +x side wound to face out (+x), as a hull face the walker meets is (research 281
    // s4.3: hit only from in front of its own normal). `box` winds that side to face in (-x); the walk past the crate's
    // corner met its end from in front of that inward normal and stopped there (x 9.88) once a face's end is taken
    // along the face's own normal (`WALL_END_CONTACT_READING`), where the corner push used to let it by.
    const crate = box(-10, -30, 10, 0, 12, 4);
    crate[3] = quad([10, 0, 0, 10, 0, -30, 10, 12, -30, 10, 12, 0], 2, 4);
    expect(polygonNormal(crate[3]!.points)![0]).toBeCloseTo(1, 6);
    const polys = [floor(-100, -100, 100, 100, 0), ...crate, plain];
    const grid = world(polys);
    const { w, t } = climber(polys, grid);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    expect(t.climbPrompt()?.kind).toBe('low');                          // on the crate's face
    const along: WalkInput = { forward: 1, right: 1, boost: false };     // yaw 0: right is +x, along the face, pressed into it
    run(w, along, () => w.state.x >= 14.5, 200);
    expect(w.state.x).toBeGreaterThanOrEqual(14.5);
    // Against the plain wall, 4.5 past the crate's corner: SEGMENT-BODY (re-judged; was within 3.6, the disc's stand-off)
    // where the segments hold it -- the head line along the facing, 9.46, plus the move.
    expect(w.state.z).toBeLessThan(11);
    w.tick(along);
    // SEGMENT-BODY checkpoint 4 (re-judged): held 6.2 off the plain wall, only a side line meets it (the centre's 5.39 runs
    // diagonally, 3.8 toward it), and a side record's hit is never the stored contact (D:L413823-413848); the crate's
    // contact holds by `FUN_005b3890`'s rules (within 24, in front, faced) and the climb stays offered. Was null: the
    // head line's muzzle reach met the plain wall (checkpoints 1-3), the disc's before.
    expect(t.climbPrompt()?.kind).toBe('low');
  });

  // PAR-21a C2 (research 281 s4.1; reading, pending review): with the stored hit climbable (`FUN_0059d9f0`), any other
  // hit of the move on another polygon whose horizontal normal is off by more than acos 0.9 (about 25.8 degrees) drops
  // the contact (`FUN_005483d0` D:L413867-413901, the literal at D:L413894, the polygon word at D:L413884). Two crate
  // faces in an inside corner: the second turned 20 degrees from the first offers the climb (dot 0.94), 30 and 90 did not.
  // SEGMENT-BODY part 2 (the weapon line; research 86 s3.8; reading, pending review): the corner drop runs only on a
  // tick that stores a record hit of the centre or the head line (D:L413864-413901). Settled in this corner only the side
  // records meet the faces (the centre's 5.39 falls short of A, 6.7 off), so no record hit is stored, a moving tick asks
  // only `FUN_005b3890`'s drop (D:L413859-413862: within 24, in front, faced -- held), and the contact the weapon line
  // stored on the way in stands: offered at 30 and 90 too. The 0.9 itself is held where the centre meets a face in a
  // corner (`climbFacing.test.ts` (e2), `mp6DeckClimb.parity.test.ts` (3)). *Was:* 30 and 90 nothing.
  const insideCorner = (deg: number, startDz?: number, onTick?: (w: Walker, n: number) => void): string | null => {
    const a = (deg * Math.PI) / 180, dx = Math.cos(a), dz = Math.sin(a);
    // A: z 0 from x -10 to 4, facing +z. B: from (4, 0) along (cos, sin) for 20, facing (-sin, cos), toward the walker.
    const A = quad([-10, 0, 0, 4, 0, 0, 4, 12, 0, -10, 12, 0], 2, 4, 'worldmodel/a');
    const B = quad([4, 0, 0, 4 + 20 * dx, 0, 20 * dz, 4 + 20 * dx, 12, 20 * dz, 4, 12, 0], 2, 4, 'worldmodel/b');
    const nb = polygonNormal(B.points)!, na = polygonNormal(A.points)!;
    expect(na[2]).toBeCloseTo(1, 6);
    expect(nb[0]).toBeCloseTo(-Math.sin(a), 6);                       // B faces the walker inside the corner
    expect(nb[0] * na[0] + nb[2] * na[2]).toBeCloseTo(Math.cos(a), 6);
    const polys = [floor(-100, -100, 100, 100, 0), A, B];
    const grid = world(polys);
    const { w, t } = climber(polys, grid);
    // LATER 1164 (RAMP_LEAD; strafeRamp.test.ts): settled in the corner, the body alternates every tick between {a} and
    // {a,b}, and whether the offer survives depends on where the settle lands against the centre line's reach on A (a
    // stored centre hit on A is dropped by B's side hit). So the met set and the 30-degree offer are a phase of the
    // walk-in, and the ramp read half a tick ahead moves that phase. Start swept z +0..+0.6 in 0.05 steps:
    // - 30 degrees: the trunk offered at 1 of 13 starts (+0, the start pinned here before), the head at 10 of 13
    //   (+0.10..+0.55). Met {a,b} and offered at the head at +0.10, +0.25, +0.40 and +0.45: the start is +0.25,
    //   inside the head's offer range with margin.
    // - 90 degrees: the offer holds at every start in both settings. Met {a,b} only at +0, +0.05 at the trunk and at
    //   +0.30..+0.40 at the head: the start is +0.35, the middle of the head's range.
    // - 20 degrees: unchanged (met {a}, offered, at +0 in both).
    // LATER 1194B (the walls trial, 2026-11-21; the walls met once a game frame), the same sweep (+0..+0.6, 0.05 steps;
    // a hub scratch probe): 20 degrees offered at 13 of 13 (met {a,b}); 90 at 13 of 13 ({a,b} to +0.40, {b} beyond);
    // 30 at 4 of 13 (+0.35..+0.50, met {a}; {a,b} and nothing at +0.55, +0.60): a departure from the reading, held by the
    // GAP below (LATER 1334), not by moving the start. 20 and 90 unchanged.
    const START_DZ: Record<number, number> = { 20: 0, 30: 0.25, 90: 0.35 };
    w.place(deg === 90 ? 0.6 : 4, 10, 12 + (startDz ?? START_DZ[deg]!));
    const along: WalkInput = { forward: 1, right: 0.3, boost: false };  // into the corner
    for (let i = 0; i < 90; i++) { w.tick(along); onTick?.(w, i + 1); }
    // Settled in the corner: the last move met both faces (B alone, on the way in, is a climb face of its own).
    // SEGMENT-BODY (re-judged): at 30 and 90 the last move meets both; at 20 the segments hold the body 9.4 off A where
    // B is out of their reach, and the move meets A alone (B met on the way in) -- the offer is A's either way.
    // LATER 1194B (the walls trial, 2026-11-21): which faces the last move meets is the walk-in's phase (above), and with
    // the walls met once a game frame the frame's whole move reaches B at 20 degrees too ({a, b}; was {a} at 60 Hz). A,
    // the climb face, is met at every angle; the offer below is the reading's claim and is held unchanged.
    const met = new Set(w.wallHits().map((h) => h.poly.path));
    expect(met.has('worldmodel/a'), `${deg}: A met (${[...met].join(', ')})`).toBe(true);
    return t.climbPrompt()?.kind ?? null;
  };
  it('PAR-21a C2: an inside corner of two crate faces -- turned 20 or 90 degrees, only side records meet them, the weapon line\'s contact holds and the climb is offered', () => {
    expect(insideCorner(20)).toBe('low');
    expect(insideCorner(90)).toBe('low');                               // part 2: was null
  });

  // The walls trial's second read of LATER 1334 (Fable, 2026-11-21): FUN_005483d0 resolves its segments and stores or
  // drops the contact ONCE a game frame (D:L413823-413901, one pass over one hit table; r0004 0x54df00-0x54e204 the same).
  // With the walls met once a frame the port also resolves on the tick between two frame ends, on the frame's predicted
  // move, and stored or dropped the contact there too: a drop the original never evaluates. The contact changes only on
  // a frame's end (the frames end on odd ticks counted from the placing: `throttleFrameEnds`). The segment store only:
  // `Traversal.keepContact` still asks `holdContact` every tick (research 281 s4.1's named departure), another path.
  it("the stored contact changes only on a game frame's end (FUN_005483d0 stores once a frame): an inside corner at 30 degrees, every start", () => {
    const changes: string[] = [];
    for (let k = 0; k <= 12; k++) {
      let last: string | null | undefined;
      insideCorner(30, k * 0.05, (w, n) => {
        const c = w.storedContact()?.poly.path ?? null;
        if (last !== undefined && c !== last && !throttleFrameEnds(n)) changes.push(`+${(k * 0.05).toFixed(2)} tick ${n}: ${last} -> ${c}`);
        last = c;
      });
    }
    expect(changes, 'contact changes on a tick between two frame ends').toEqual([]);
  });

  // GAP (LATER 1334, a NAMED LIMIT -- the main controller's ruling, 2026-11-21, on a Fable second read): at 30 degrees the
  // offer holds at 4 of the sweep's 13 starts (+0.35..+0.50; 10 of 13 with the ramp lead before, 1 before that). Traced:
  // where it fails, the centre record reaches B during the slide along it and a record on A, 30 degrees off (0.866 < 0.9),
  // drops the contact: the ORIGINAL's own rule (FUN_005483d0 D:L413823-413901, one pass over one hit table; r0004
  // 0x54df00-0x54e204 the same). "Offered at 30 at every start" was the port's phase, never the original's; which starts
  // the original's phase gives is uncaptured (CAPTURE-BACKLOG, LANE-WALLS). Passes when the climb is offered at every start.
  // The floor beside the GAP (the main controller's ruling, 2026-11-21; the fold review's F4): the PORT'S OWN count of the
  // 30-degree offer over the sweep, 4 of 13 (+0.35..+0.50) at the walls head -- not the original's (uncaptured, the GAP
  // above), pinned so a fall to fewer fails loudly while the GAP holds the full claim.
  it("PAR-21a C2 at 30 degrees, the port's own count: the climb is offered from 4 of the sweep's 13 starts (a floor beside LATER 1334)", () => {
    const offered = Array.from({ length: 13 }, (_, k) => insideCorner(30, k * 0.05));
    expect(offered.filter((o) => o !== null).length, `30 degrees: ${offered.join(' ')}`).toBe(4);
  });

  it.fails('GAP (LATER 1334): PAR-21a C2 at 30 degrees: the climb is offered from every start of the walk-in sweep (+0 to +0.6)', () => {
    const offered = Array.from({ length: 13 }, (_, k) => insideCorner(30, k * 0.05));
    expect(offered.filter((o) => o === null).length, `30 degrees: ${offered.join(' ')}`).toBe(0);
  });

  // PAR-21a C2, `CORNER_HITS_READING` 'span' (research 281 s4.1, s6): at an outside corner the slide's disc meets both
  // faces at their shared end; walked in on the corner a still body's segment records meet only the centre's face, a
  // moving one's side record the other face too (two readings, unsettled: research 281 s4.1, PAR-21a F2; HUMAN_TASKS
  // H229). Under 'span' a face met only at its end is not another hit, and the outside corner offers the climb; under
  // 'any' the same hits clear the contact (`cornerDrop`'s mode, PAR-21a F3) -- the disc arm's stand-in.
  // SEGMENT-BODY part 2 (reading, pending review): the corner drop is the Walker's now, over its own segment records
  // (`Walker.storeContact`, D:L413864-413901), and a side record's hit is a crossing of the other face's polygon -- inside
  // its span by construction, so the stand-in's question does not arise. Walked in on this edge, the centre's hit on the
  // near face is stored and the moving side record crosses the end face (a normal 90 degrees off): cleared, nothing
  // offered while held there. *Was:* offered ('span'). H229's capture (Frostfire's prop02 corner) still settles it.
  it("PAR-21a C2: a crate's outside corner walked into on its edge: the disc arm's 'span' keeps it, 'any' clears it; the segment body clears it", () => {
    const { grid, polys } = climbWorld(12, 4);
    for (const yaw of [-40, -45, -50]) {
      const { w, t } = climber(polys, grid);
      const fx = -Math.sin((yaw * Math.PI) / 180), fz = -Math.cos((yaw * Math.PI) / 180);
      w.place(-10 - fx * 8, 10, -fz * 8);                               // 8 out from the corner (-10, 0) along the walk
      w.state.yaw = yaw;
      let both = 0;
      for (let i = 0; i < 40; i++) {
        w.tick(FORWARD);
        const hits = w.wallHits(), c = contactFromHits(hits, w.state.x, w.state.z);
        if (!c || new Set(hits.map((h) => h.poly)).size < 2) continue;   // a move that met both faces at the corner
        both++;
        expect(cornerDrop(hits, c, w.state.x, w.state.z, 'span'), `yaw ${yaw}, tick ${i}: 'span' keeps it`).toBe(false);
        expect(cornerDrop(hits, c, w.state.x, w.state.z, 'any'), `yaw ${yaw}, tick ${i}: 'any' clears it`).toBe(true);
        expect(cornerDrop(hits, c, w.state.x, w.state.z), `yaw ${yaw}, tick ${i}: the default is the reading's`).toBe(false);
      }
      expect(both, `yaw ${yaw}: moves that met both faces`).toBeGreaterThan(0);
      expect(t.climbPrompt()?.kind ?? null, `yaw ${yaw}: the segment body's corner drop`).toBeNull();   // part 2: was 'low'
    }
    expect(CORNER_HITS_READING).toBe('span');
  });

  it('does not climb prone, or facing away', () => {
    const { grid, polys } = climbWorld(12, 4);
    const { w, t } = climber(polys, grid);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    w.stance = 'prone';
    w.tick(STILL);
    expect(t.climbPrompt()).toBeNull();
    w.stance = 'stand';
    w.state.yaw = 180;
    w.tick(STILL);
    expect(t.climbPrompt()).toBeNull();
  });
});

/**
 * NU-1c B10 (research 313 sections 3 and 8.1, its D2; research 215 s7.1, `SeatSteer`'s law): the climb's clip runs from
 * the press with `FUN_005b3340`'s steer folded into it -- the one-shot branch of `FUN_0057a330` (D:L439017-439020), no
 * align before the clip (the 30 a second, 4.712 rad/s, 46 ticks were `FUN_005b2d20`'s, the looped branch's). The body
 * goes with its clip's own root travel (the root's velocity, `FUN_0028c250`, to which `FUN_0054d9a0` adds the play's,
 * D:L416455) and each tick the steer closes `steerWeight(phase)` of the remaining offset between the body and where the
 * clip's `refPt` meets the ledge (D:L468928-468943; the target moving with the root's travel, D:L468947-468951); the turn
 * at most 2 pi rad/s times the sine (`seatTurn`, D:L468862-468886); the vertical kept (zeroed only for 0x2c and a reversed
 * 0x2e, D:L468933-468941). A twin pressed at the aligned start (the offset 0) draws the clip's own track: the pressed
 * body is that track less the offset, closed tick by tick.
 */
describe("NU-1c B10: the climb's steer concurrent with its clip (FUN_005b3340, research 313 section 3)", () => {
  interface Row { kind: string; key: number; x: number; y: number; z: number; yaw: number; body: number | null }
  /**
   * The crate climb at an `h` box (appflags 4) walked into from (x, 12) at `yaw`; `aligned`: moved to the aligned start
   * (the plan's target, `refPt.z` 8.92 back along the face's normal, faced), the contact kept, before the press.
   */
  function climbRows(h: number, x: number, yaw: number, aligned = false): { rows: Row[]; t: Traversal } {
    const { grid, polys } = climbWorld(h, 4);
    const { w, t } = climber(polys, grid);
    w.place(x, 10, 12);
    // SEGMENT-BODY (re-judged; was walked in at `yaw`): the move's stored contact is the centre's or the head line's hit
    // (D:L413823-413848); walked in at 60 degrees the side line (1.05 to 4.2 across) meets the face first and the body
    // slides along it, no contact and no offer. So it walks in square (yaw 0), then turns to `yaw` still -- a still body
    // keeps its contact (`FUN_005b3890` runs on a moving tick, D:L413861) -- and the offer is asked there.
    w.state.yaw = 0;
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    if (yaw !== 0) { w.state.yaw = yaw; w.tick(STILL); }
    expect(t.climbPrompt(), `h ${h} from x ${x} at ${yaw}`).not.toBeNull();
    if (aligned) {
      const plan = (t as unknown as { plan: { target: [number, number, number]; yaw: number } }).plan;
      w.state.x = plan.target[0]; w.state.z = plan.target[2] + 8.92; w.state.yaw = plan.yaw;   // the face's normal is +z
      w.tick(STILL);
      expect(t.climbPrompt()).not.toBeNull();
    }
    t.action();
    const rows: Row[] = [];
    const row = (): void => {
      const st = t.state(), root = t.rootY();
      rows.push({ kind: st.kind, key: st.key, x: w.state.x, y: w.state.y, z: w.state.z, yaw: w.state.yaw, body: root === null ? null : w.state.y + root });
    };
    row();                                                                // before the press's command
    for (let i = 0; i < 400 && (rows.length < 2 || rows.at(-1)!.kind !== 'none'); i++) { w.tick(STILL); row(); }
    return { rows, t };
  }
  /** The clip's weight on its tick i (`OneShotSteer`): `steerWeight(oneShotPhase(i dt))`. */
  const weight = (t: Traversal, i: number): number => {
    const s = t.shapes.get('seal_climbcrate');
    return steerWeight(oneShotPhase(i * TICK, s.seconds, s.keys));
  };

  it("the clip is pushed on the press's command and advances on the next: no align before it (RED before B10: 'climbAlign', key 0)", () => {
    const { rows, t } = climbRows(12, 8, 60);
    const s = t.shapes.get('seal_climbcrate');
    expect(rows[1]!.kind).toBe('climb');                                  // the press's command: the clip at key 0
    expect(rows[1]!.key).toBe(0);
    expect(rows[2]!.kind).toBe('climb');
    expect(rows[2]!.key).toBeCloseTo((TICK / s.seconds) * (s.keys - 1), 9);   // its first advance, the next command
    expect(rows[1]!.yaw).toBeCloseTo(rows[0]!.yaw, 9);                   // no turn before the clip
  });

  it("head on: the body is the clip's own track less the offset to the aligned start, closed by steerWeight each tick", () => {
    const { rows: pressed, t } = climbRows(12, 0, 0);
    const twin = climbRows(12, 0, 0, true).rows;
    expect(twin.length).toBe(pressed.length);
    const offset = pressed[0]!.z - twin[0]!.z;                            // the feet short of the aligned start
    // SEGMENT-BODY (re-judged; was under -4, the disc's 3.5 against the start's 8.92): the press is made where the
    // segments stop the walk, 9.46 or more off the face, so the feet stand short of the aligned start the other way.
    expect(Math.abs(offset)).toBeGreaterThan(0.3);
    let open = 1;
    for (let i = 2; i < pressed.length && pressed[i]!.kind === 'climb'; i++) {
      open *= 1 - weight(t, i - 1);
      expect(pressed[i]!.z - twin[i]!.z, `tick ${i - 1}`).toBeCloseTo(offset * open, 9);
      expect(pressed[i]!.x - twin[i]!.x, `tick ${i - 1}`).toBeCloseTo(0, 9);
      expect(pressed[i]!.body!, `tick ${i - 1}: the drawn body`).toBeCloseTo(twin[i]!.body!, 9);
    }
    expect(pressed.at(-1)!.z).toBeCloseTo(twin.at(-1)!.z, 6);             // the same end on the top
    expect(pressed.at(-1)!.y).toBeCloseTo(12, 6);
  });

  it("from 60 degrees off: the turn is seatTurn each tick of the clip, never closing on its own; the track's steps taken along the turned body", () => {
    const { rows, t } = climbRows(12, 8, 60);
    const yaws = rows.slice(1).filter((r) => r.kind === 'climb').map((r) => r.yaw);
    expect(yaws[0]).toBeCloseTo(60, 9);
    for (let i = 1; i < yaws.length; i++) expect(yaws[i]!, `tick ${i}`).toBeCloseTo(seatTurn(yaws[i - 1]!, 0, TICK), 9);
    expect(Math.abs(yaws.at(-1)!)).toBeGreaterThan(0.1);                  // `a sin a` a tick: still off at the end
    expect(Math.abs(yaws.at(-1)!)).toBeLessThan(2);
    // The residual with the turn: e' = (1 - k) e + (D - R(yaw') D), D the track's step (the faced twin's).
    const twin = climbRows(12, 8, 60, true).rows;
    let ex = twin[0]!.x - rows[0]!.x, ez = twin[0]!.z - rows[0]!.z;
    for (let i = 2; i < rows.length && rows[i]!.kind === 'climb'; i++) {
      const k = weight(t, i - 1), dx = twin[i]!.x - twin[i - 1]!.x, dz = twin[i]!.z - twin[i - 1]!.z;
      const a = (rows[i]!.yaw * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
      ex = (1 - k) * ex + dx - (dx * c + dz * s);
      ez = (1 - k) * ez + dz - (-dx * s + dz * c);
      expect(rows[i]!.x, `tick ${i - 1} x`).toBeCloseTo(twin[i]!.x - ex, 9);
      expect(rows[i]!.z, `tick ${i - 1} z`).toBeCloseTo(twin[i]!.z - ez, 9);
    }
  });

  it('the vertical kept: a ledge 1 higher draws the body 1 x (1 - prod(1 - k)) higher, the same eased closure (was: 30 a second)', () => {
    const { rows: low, t } = climbRows(10.5, 0, 0);
    const high = climbRows(11.5, 0, 0).rows;
    expect(high.length).toBe(low.length);
    let open = 1, ticks = 0;
    for (let i = 2; i < low.length && low[i]!.kind === 'climb'; i++, ticks++) {
      open *= 1 - weight(t, i - 1);
      expect(high[i]!.body! - low[i]!.body!, `tick ${i - 1}`).toBeCloseTo(1 - open, 9);
    }
    expect(ticks, 'the clip from the press on, every tick of it compared').toBeGreaterThan(60);
  });

  it("the shared law: OneShotSteer is the mount's clock, weight and turn -- the phase held at (n - 1) / n, the weight sqrt(ease)", () => {
    const steer = new OneShotSteer(1.25 * (29 / 30) ** 2, 30, 0);
    const a = steer.advance(30, TICK);
    expect(a.phase).toBeCloseTo(TICK / (1.25 * (29 / 30)), 12);
    expect(a.k).toBeCloseTo(Math.sqrt(2 * a.phase * a.phase), 12);
    expect(a.yaw).toBeCloseTo(seatTurn(30, 0, TICK), 12);
    for (let i = 0; i < 200; i++) steer.advance(0, TICK);
    expect(oneShotPhase(steer.run, steer.seconds, 30)).toBeCloseTo(29 / 30, 12);   // held at the one-shot's end
    expect(CLIMB_STEER_READING).toBe('concurrent');
  });
});

/**
 * LATER 1250 (research 313 s8.23; `CLIMB_STEER_TILT_READING`): `FUN_005b3340` turns a copy of the stored `refPt` by the
 * shortest arc from `+0x9c` onto the play's `+0x7c` taken into the body's frame (D:L468840-468844, D:L468892-468893) for
 * every one-shot play with a steer record -- and `FUN_005b2620` records it for every climb kind through `FUN_005b1a10`
 * (D:L468504, the stored contact's normal `pfVar13 + 4`), which keeps it negated, whole (D:L467927-467932), for `Stand ->
 * Hang` (0x21), `Climb medium`, `Climb over`, `Step up` and `Climb crate` (0x2a) (D:L467888-467899). LATER 1244 built the
 * turn for the climb over only; the step-up, crate, medium and hang kept the flat `refPt`. Each kind is climbed head on
 * at a box whose near face leans by the measured slope of MP1's `alaska4d_fence01` (first-triangle ny 0.05614, research
 * 313 s8.20 (b) 1), and at its twin -- an upright face (ny 0) standing at the leaning face's z where the offer's ray meets
 * it (the leaning run's target; s8.23 (e)), so both plans take one target and one press, and the upright face's arc is
 * the level turn the flat steer already lays: every other input (the walk, the contact, the plan, the track) the same. The
 * law the difference must follow is computed here, apart from the port: the rotation by Rodrigues' formula (axis a x b,
 * angle atan2(|a x b|, a . b)) rather than the port's half-vector quaternion; the phase, the weight sqrt(ease) and the
 * root's key-slope velocity written out; the stored `refPt` (`motion.rdr`, research 86 section 1: x 0) less the root's
 * velocity x dt each command (D:L468947-468951). The steer's step is k (the target less the turned `refPt` less the
 * root), so against the flat twin the root's offset D follows D' = (1 - k) D - k d, d the turned `refPt` less the one
 * turned onto the flattened normal (in y, the turned less the stored; through the body's yaw in x and z). The vertical
 * lands on the drawn root (the feet plus `Traversal.rootY`), as the flat steer's does; x and z on the feet. No capture
 * measures these climbs: the level is a reading, pending review (s8.23's capture spec). RED before: the twins agree.
 */
describe('LATER 1250: the other climbs steer on the tilted refPt (FUN_005b3340, research 313 s8.23)', () => {
  const NY = 0.05614;
  type V = [number, number, number];
  const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  /** `v` turned about the unit axis of `a x b` by the angle between the unit `a` and `b` (Rodrigues). */
  const rodrigues = (a: V, b: V, v: V): V => {
    const c = cross(a, b), s = Math.hypot(...c), co = dot(a, b);
    if (s < 1e-15) return [...v];
    const k: V = [c[0] / s, c[1] / s, c[2] / s], th = Math.atan2(s, co), cs = Math.cos(th), sn = Math.sin(th), kv = cross(k, v), kd = dot(k, v);
    return [0, 1, 2].map((i) => v[i]! * cs + kv[i]! * sn + k[i]! * kd * (1 - cs)) as V;
  };
  /** World to the body's frame at `yaw` (degrees; x right, z behind), and back. */
  const toBody = (v: V, yaw: number): V => { const a = yaw * DEG, c = Math.cos(a), s = Math.sin(a); return [v[0] * c - v[2] * s, v[1], v[0] * s + v[2] * c]; };
  const toWorld = (v: V, yaw: number): V => { const a = yaw * DEG, c = Math.cos(a), s = Math.sin(a); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; };
  const DEG = Math.PI / 180;

  /**
   * A box `h` tall (appflags `app`) from x -10 to 10, z -30 to `at`, its near face's top edge at z `at` and its foot
   * `h ny / sqrt(1 - ny^2)` out in front, so the face's first triangle has normal y `ny`. The twin (ny 0) is upright at the
   * leaning face's z where the offer's ray meets it (the leaning run's target), so both plans take one target.
   */
  function leanBox(h: number, app: number, ny: number, at = 0): { grid: Grid; polys: WorldPoly[] } {
    const [x0, x1, z0] = [-10, 10, -30], lean = at + (h * ny) / Math.sqrt(1 - ny * ny);
    const polys = [
      floor(-100, -100, 100, 100, 0),
      quad([x0, 0, lean, x1, 0, lean, x1, h, at, x0, h, at], 2, app),
      quad([x0, 0, z0, x1, 0, z0, x1, h, z0, x0, h, z0], 2, app),
      quad([x0, 0, z0, x0, 0, lean, x0, h, at, x0, h, z0], 2, app),
      quad([x1, 0, z0, x1, 0, lean, x1, h, at, x1, h, z0], 2, app),
      floor(x0, z0, x1, at, h),
    ];
    return { grid: world(polys), polys };
  }
  interface Row { kind: string; x: number; y: number; z: number; yaw: number; body: number | null }
  type Plan = { kind: string; h: number; yaw: number; target: number[]; blend?: { clip: string; weight: number } | null; contact: { top: number; nx: number; nz: number } };
  /**
   * The climb pressed at the leaning box (or, `flat` its z, its upright twin): walked into head on, then stood at (0, `z`) turned to
   * `yaw`, still (a still body keeps its contact), so both twins press from one place on one plan; each command's row.
   */
  function tiltRows(h: number, app: number, flat: number | null, yaw = 0, z = 12, blend = false): { rows: Row[]; t: Traversal; kind: string; plan: Plan } {
    const { grid, polys } = flat === null ? leanBox(h, app, NY) : leanBox(h, app, 0, flat);
    const { w, t } = climber(polys, grid);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    w.state.x = 0; w.state.z = z; w.state.yaw = yaw;
    w.tick(STILL);
    const prompt = t.climbPrompt();
    expect(prompt, `h ${h}`).not.toBeNull();
    const plan = (t as unknown as { plan: Plan }).plan;
    if (blend) expect(plan.blend ?? null).not.toBeNull();                  // the crate/medium blend's two nodes
    else expect(plan.blend ?? null).toBeNull();                            // one node: no crate/medium blend
    t.action();
    const rows: Row[] = [];
    const row = (): void => {
      const root = t.rootY();
      rows.push({ kind: t.state().kind, x: w.state.x, y: w.state.y, z: w.state.z, yaw: w.state.yaw, body: root === null ? null : w.state.y + root });
    };
    row();
    for (let i = 0; i < 400 && (rows.length < 2 || rows.at(-1)!.kind === 'climb'); i++) { w.tick(STILL); row(); }
    for (let i = 0; i < 3; i++) { w.tick(STILL); row(); }
    return { rows, t, kind: prompt!.kind, plan: { kind: plan.kind, h: plan.h, yaw: plan.yaw, target: [...plan.target], blend: plan.blend ?? null, contact: { top: plan.contact.top, nx: plan.contact.nx, nz: plan.contact.nz } } };
  }
  /** The twins share every input of the flat steer: the press's place, the plan's target, facing, top and normal. */
  function sameInputs(a: ReturnType<typeof tiltRows>, b: ReturnType<typeof tiltRows>): void {
    expect(a.rows[0]).toEqual(b.rows[0]);
    expect(a.plan.kind).toBe(b.plan.kind);
    expect(a.plan.yaw).toBeCloseTo(b.plan.yaw, 9);
    for (let i = 0; i < 3; i++) expect(a.plan.target[i]!, `target ${i}`).toBeCloseTo(b.plan.target[i]!, 7);   // the points are f32
    expect(a.plan.contact.top).toBeCloseTo(b.plan.contact.top, 9);
    expect(a.plan.contact.nx).toBeCloseTo(b.plan.contact.nx, 9);
    expect(a.plan.contact.nz).toBeCloseTo(b.plan.contact.nz, 9);
    expect(b.rows.length).toBe(a.rows.length);
  }
  /** `motion.rdr`'s `refPt` of each kind's clip (research 86 section 1; `Step up` + 1 in y, `FUN_005b1a10` D:L467905). */
  const KINDS = {
    step: { h: 8, app: 1, clip: 'seal_step_up', ref: [0, -3.48 + 1, -8] as V },
    low: { h: 11, app: 1, clip: 'seal_climbcrate', ref: [0, 1.48, -8.92] as V },
    med: { h: 27, app: 3, clip: 'seal_climb_medium', ref: [0, 9.98, -8.92] as V },
    high: { h: 30, app: 1, clip: 'seal_stand2hang', ref: [0, 18.51, -5.65] as V },
  } as const;

  /**
   * The law's offsets against the flat twin at each steered command i (1 from the command after the press's): the drawn
   * root's vertical `dy[i]` and the feet's `dx[i]`, `dz[i]`, from the yaws the run took (`yaws[i]` the body's yaw at the
   * command's start: the turn's input, D:L468840-468844) and the clip's shape (its keys and root: the data, not the law).
   */
  function law(shape: { keys: number; seconds: number; root: ArrayLike<number> }, ref0: V, yaws: number[], dt = TICK, from = 1): { dy: number[]; dx: number[]; dz: number[] } {
    // `dt`: the command's (60 Hz, or the over's game frame); `from`: the first command the twins part on (the offsets 0 before).
    const TICK = dt;
    const n = shape.keys, e = (n - 1) / n, playback = shape.seconds / (e * e);
    const ease = (p: number): number => (p <= 0.5 ? 2 * p * p : 1 - 2 * (p - 1) * (p - 1));
    const normal: V = [0, -NY, -Math.sqrt(1 - NY * NY)];                    // the face's normal (0, ny, +) reversed, world
    const fwd: V = [0, 0, -1];                                              // `+0x9c`, CLIMB_STEER_TILT_READING
    let ref: V = [...ref0], Dy = 0, Dx = 0, Dz = 0;
    const out = { dy: [0], dx: [0], dz: [0] };
    for (let i = 1; i < yaws.length; i++) {
      const phase = Math.min(e, (i * TICK) / (playback * e));
      const k = Math.sqrt(ease(phase));
      const nb = toBody(normal, yaws[i]!), hl = Math.hypot(nb[0], nb[2]);
      const turned = rodrigues(fwd, nb, ref), level = rodrigues(fwd, [nb[0] / hl, 0, nb[2] / hl], ref);
      const dw = toWorld(sub(turned, level), yaws[i]!);
      if (i >= from) {
        Dy = (1 - k) * Dy - k * (turned[1] - ref[1]);
        Dx = (1 - k) * Dx - k * dw[0];
        Dz = (1 - k) * Dz - k * dw[2];
      }
      out.dy.push(Dy); out.dx.push(Dx); out.dz.push(Dz);
      let a = Math.min(n - 1, Math.floor(phase * n + 1e-9)), b = a + 1;
      if (b >= n) { b = n - 1; a = n - 2; }
      const r = shape.root, v = [0, 1, 2].map((j) => ((r[b * 3 + j]! - r[a * 3 + j]!) * n) / playback);
      ref = [ref[0] - v[0]! * TICK, ref[1] - v[1]! * TICK, ref[2] - v[2]! * TICK];
    }
    return out;
  }

  for (const [kind, o] of Object.entries(KINDS)) {
    it(`LATER 1250 ${kind}: on a face leaning ny ${NY} the steer's aim turns onto the reversed normal each command -- the drawn root and the feet off the flat twin by the source law (RED before: the twins agree)`, () => {
      const tilted = tiltRows(o.h, o.app, null), flat = tiltRows(o.h, o.app, tilted.plan.target[2]!);
      expect(tilted.kind).toBe(kind);
      sameInputs(tilted, flat);                                            // the same press: the twin differs only in the steer
      const shape = tilted.t.shapes.get(o.clip);
      const steered = tilted.rows.slice(2).filter((r) => r.kind === 'climb').length;
      expect(steered).toBeGreaterThan(20);
      const yaws = [tilted.rows[0]!.yaw, ...tilted.rows.slice(1, 1 + steered).map((r) => r.yaw)];
      const want = law(shape, o.ref, yaws);
      let most = 0;
      for (let i = 1; i <= steered; i++) {
        const a = tilted.rows[i + 1]!, b = flat.rows[i + 1]!;
        expect(a.body! - b.body!, `command ${i}: the drawn root`).toBeCloseTo(want.dy[i]!, 6);
        expect(a.x - b.x, `command ${i}: x`).toBeCloseTo(want.dx[i]!, 6);
        expect(a.z - b.z, `command ${i}: z`).toBeCloseTo(want.dz[i]!, 6);
        expect(a.y - b.y, `command ${i}: the feet's y, the track's`).toBeCloseTo(0, 9);
        most = Math.max(most, Math.abs(want.dy[i]!), Math.abs(want.dz[i]!));
      }
      expect(most, 'the tilt is no rounding: its offset reaches over 0.1').toBeGreaterThan(0.1);
      if (kind === 'high') {
        // "Stand -> Hang"'s uncut end reveals the hang. LATER 1631 (`HANG_ROOT_CAP_READING`; reading, pending review):
        // every hang frame draws the root at 11.487 over the feet (`FUN_0059afd0`'s cap, D:L456455-456456), so the tilted
        // and the flat twin hang with the same drawn root -- the tilt's open vertical is not kept into the hang. *Was*
        // (LATER 1250, the port's own model): the hang's root kept that command's open vertical (`hangRoot -= v`).
        const end = tilted.rows.findIndex((r, i) => i > 1 && r.kind !== 'climb');
        expect(tilted.rows[end]!.kind).toBe('hang');
        expect(flat.rows[end]!.kind).toBe('hang');
        expect(tilted.rows[end + 2]!.body! - tilted.rows[end + 2]!.y).toBeCloseTo(HANG_ROOT_CAP_READING, 6);
        expect(flat.rows[end + 2]!.body! - flat.rows[end + 2]!.y).toBeCloseTo(HANG_ROOT_CAP_READING, 6);
        // The tilt's open vertical goes to the feet (`hangEnd`), so the tilted twin's drawn world root is continuous into
        // the hang as the flat one's is -- a wrong sign on it would step the body by twice the open vertical here.
        for (const twin of [tilted, flat]) {
          // the reveal's step no larger than the clip's own last tick's (0.004 against 0.010 here; a wrong sign: ~0.3)
          const last = Math.abs(twin.rows[end - 1]!.body! - twin.rows[end - 2]!.body!);
          expect(Math.abs(twin.rows[end]!.body! - twin.rows[end - 1]!.body!), 'the reveal: the world root continuous').toBeLessThanOrEqual(last + 1e-6);
          expect(twin.rows[end + 2]!.body!).toBeCloseTo(twin.rows[end]!.body!, 6);
        }
      }
    });
  }

  it('LATER 1250 low, turned 60 degrees off the face: the turn onto the flattened normal is the flat steer already, only the lean is added (x and z through the yaw)', () => {
    const tilted = tiltRows(11, 1, null, 60), flat = tiltRows(11, 1, tilted.plan.target[2]!, 60);
    sameInputs(tilted, flat);
    const steered = tilted.rows.slice(2).filter((r) => r.kind === 'climb').length;
    const yaws = [tilted.rows[0]!.yaw, ...tilted.rows.slice(1, 1 + steered).map((r) => r.yaw)];
    expect(Math.abs(yaws[1]!)).toBeGreaterThan(30);                         // the body is yawed off the face
    const want = law(tilted.t.shapes.get('seal_climbcrate'), KINDS.low.ref, yaws);
    for (let i = 1; i <= steered; i++) {
      const a = tilted.rows[i + 1]!, b = flat.rows[i + 1]!;
      expect(a.yaw, `command ${i}: the turn is the flat one`).toBeCloseTo(b.yaw, 9);
      expect(a.body! - b.body!, `command ${i}: the drawn root`).toBeCloseTo(want.dy[i]!, 6);
      expect(a.x - b.x, `command ${i}: x`).toBeCloseTo(want.dx[i]!, 6);
      expect(a.z - b.z, `command ${i}: z`).toBeCloseTo(want.dz[i]!, 6);
    }
  });

  // The review's F3: the crate/medium blend (12 < h <= 26.5, `climbClass`; research 86 section 3: `FUN_00581110` plays the
  // crate and the medium as one play's two nodes, the crate's weight 1 - (h - 12) / 14.5). `FUN_005b1a10` stores the first
  // node's (the crate's) `refPt` with its y weighed by the first node's weight against the medium's (D:L467914-467919) and
  // the same whole normal (D:L467927-467932), so the blend's tilt is the law above on that `refPt`: x 0, y w 1.48 +
  // (1 - w) 9.98, z the crate's -8.92. The root's velocity the stored `refPt` loses each command (`+0x2c`, D:L468947-468951)
  // is the play's root, here the port's model of the two-node play (`blendShapes`, research 86 section 3) -- taken as the
  // data the law runs on, as the one-node kinds take their clip's shape; no capture measures the blend's root.
  it('LATER 1250 blend (h 20, the crate and the medium as two nodes): the weighed refPt turned onto the reversed normal by the same law', () => {
    const tilted = tiltRows(20, 1, null, 0, 12, true), flat = tiltRows(20, 1, tilted.plan.target[2]!, 0, 12, true);
    sameInputs(tilted, flat);
    const b = tilted.plan.blend!;
    expect(b.clip).toBe('seal_climb_medium');
    const w = 1 - (tilted.plan.h - 12) / 14.5;
    expect(b.weight).toBeCloseTo(w, 9);
    expect(w).toBeGreaterThan(0.2);
    expect(w).toBeLessThan(0.8);
    const shape = blendShapes(tilted.t.shapes.get('seal_climbcrate'), tilted.t.shapes.get('seal_climb_medium'), b.weight);
    const ref: V = [0, w * KINDS.low.ref[1] + (1 - w) * KINDS.med.ref[1], KINDS.low.ref[2]];
    const steered = tilted.rows.slice(2).filter((r) => r.kind === 'climb').length;
    expect(steered).toBeGreaterThan(20);
    const yaws = [tilted.rows[0]!.yaw, ...tilted.rows.slice(1, 1 + steered).map((r) => r.yaw)];
    const want = law(shape, ref, yaws);
    let most = 0;
    for (let i = 1; i <= steered; i++) {
      const a = tilted.rows[i + 1]!, c = flat.rows[i + 1]!;
      expect(a.body! - c.body!, `command ${i}: the drawn root`).toBeCloseTo(want.dy[i]!, 6);
      expect(a.x - c.x, `command ${i}: x`).toBeCloseTo(want.dx[i]!, 6);
      expect(a.z - c.z, `command ${i}: z`).toBeCloseTo(want.dz[i]!, 6);
      most = Math.max(most, Math.abs(want.dy[i]!), Math.abs(want.dz[i]!));
    }
    expect(most, 'the tilt is no rounding').toBeGreaterThan(0.1);
  });

  /**
   * The review's F1: the climb over's x/z tilt (`overFrame`, LATER 1244). `FUN_005b3340` makes one turn of the stored
   * `refPt` (D:L468840-468844, D:L468892-468893); the flat steer already lays the level part of it (the turn onto the
   * normal made level: the record's facing), so the over's x/z aim moves by the turned `refPt` less the level-turned one,
   * as `climbTilt` takes it for the other climbs -- not less the stored one, which adds k M (R_level - I) refPt when the body
   * is yawed off the face (head on R_level is I, so l1222-climbover2's head-on trials cannot see it). A class-5 fence 17.1652
   * tall (S1b's) whose near face leans by ny 0.05614, the climb over pressed with the body 30 degrees off the face, against
   * its twin: the same run with the carry's stored normal cleared after the push's frame (`OverCarry.normal` null: the
   * port's flat `refPt`, as a degenerate first triangle leaves it) -- the plan, the yaws and the track the same. A
   * degenerate polygon cannot stand in: the hull's hit reads the same first triangle (research 281 s4.3), so the walk
   * meets the fence's far face instead. Each game frame's feet off the twin by the law above on the over's game-frame clock
   * (the push's own frame the first, `CLIMB_OVER_FRAME_ORDER_READING`; the twins one through it), its `refPt` `motion.rdr`'s
   * (0, -0.96, -10.28): x and z, and the carried feet's y (its step is k of the target less the turned `refPt`,
   * D:L468933-468941). Reading, pending review: no capture measures an over pressed off the face. RED before: the x/z
   * term subtracted the stored `refPt`.
   */
  it('LATER 1250 F1: the climb over pressed 30 degrees off a leaning face -- its x/z aim moves by the turned refPt less the level-turned one (RED before: less the stored refPt)', () => {
    const H = 17.1652;
    const [x0, x1, z0] = [-10, 10, -2], lean = -(H * NY) / Math.sqrt(1 - NY * NY);
    const polys = [
      floor(-100, -100, 100, 100, 0),
      quad([x0, 0, 0, x1, 0, 0, x1, H, lean, x0, H, lean], 2, 5),
      quad([x0, 0, z0, x1, 0, z0, x1, H, z0, x0, H, z0], 2, 5),
      quad([x0, 0, z0, x0, 0, 0, x0, H, lean, x0, H, z0], 2, 5),
      quad([x1, 0, z0, x1, 0, 0, x1, H, lean, x1, H, z0], 2, 5),
    ];
    const overRows = (cleared: boolean): { rows: Row[]; t: Traversal; plan: Plan } => {
      const { w, t } = climber(polys, world(polys));
      t.setClips([overClip()], OVER_TABLE);
      run(w, FORWARD, () => t.climbPrompt() !== null, 120);
      w.state.x = 0; w.state.yaw = 30;
      w.tick(STILL);
      expect(t.climbPrompt()?.kind).toBe('over');
      const plan = (t as unknown as { plan: Plan }).plan;
      const snap: Plan = { kind: plan.kind, h: plan.h, yaw: plan.yaw, target: [...plan.target], contact: { top: plan.contact.top, nx: plan.contact.nx, nz: plan.contact.nz } };
      const rows: Row[] = [];
      const row = (): void => { rows.push({ kind: t.state().kind, x: w.state.x, y: w.state.y, z: w.state.z, yaw: w.state.yaw, body: null }); };
      row();                                                              // the yaw the push's frame turns from
      t.action();
      w.tick(STILL);                                                      // the push's own game frame (frame 0)
      row();
      const carry = (t as unknown as { climbing: { over?: { normal: unknown } } | null }).climbing?.over;
      expect(carry?.normal).not.toBeNull();                               // the leaning face's normal, stored at the push
      if (cleared) carry!.normal = null;
      const clock = new GameFrameAccumulator();
      for (let i = 0; i < 200 && rows.length < 28; i++) {
        w.tick(STILL);
        if (clock.advance(TICK) > 0) row();
      }
      return { rows, t, plan: snap };
    };
    const tilted = overRows(false), flat = overRows(true);
    expect(tilted.rows[0]).toEqual(flat.rows[0]);
    expect(tilted.plan.yaw).toBeCloseTo(flat.plan.yaw, 9);
    for (let i = 0; i < 3; i++) expect(tilted.plan.target[i]!).toBeCloseTo(flat.plan.target[i]!, 7);
    expect(tilted.plan.contact.top).toBeCloseTo(flat.plan.contact.top, 9);
    const shape = tilted.t.shapes.get('seal_climb_over');
    // Frames 0..25 steer (frame 26 the clip's last, 27 the hand-off): row i is after frame i - 1, its yaw the next's input.
    const frames = 26;
    // Law command i is frame i - 1; its yaw the body's before that frame's turn, row i - 1's (`yaws[0]` unused).
    const yaws = [tilted.rows[0]!.yaw, ...tilted.rows.slice(0, frames).map((r) => r.yaw)];
    expect(Math.abs(yaws[2]!)).toBeGreaterThan(15);                        // the body is still yawed off the face
    const want = law(shape, [0, -0.96, -10.28], yaws, GAME_FRAME_DT, 2);   // the twins part from frame 1 (law command 2)
    let most = 0;
    for (let i = 1; i <= frames; i++) {
      const a = tilted.rows[i]!, b = flat.rows[i]!;
      expect(a.kind, `frame ${i - 1}`).toBe('climb');
      expect(a.yaw, `frame ${i - 1}: the turn is the flat one`).toBeCloseTo(b.yaw, 9);
      expect(a.x - b.x, `frame ${i - 1}: x`).toBeCloseTo(want.dx[i]!, 6);
      expect(a.z - b.z, `frame ${i - 1}: z`).toBeCloseTo(want.dz[i]!, 6);
      expect(a.y - b.y, `frame ${i - 1}: the carried feet`).toBeCloseTo(want.dy[i]!, 6);
      most = Math.max(most, Math.abs(want.dx[i]!), Math.abs(want.dz[i]!));
    }
    expect(most, 'the x/z tilt is no rounding').toBeGreaterThan(0.1);
  });
});

/**
 * NU-1a (research 313 section 4, section 8.1 B2): the stick or the turn past 0.1 cuts a climb past its clip's `NoInterrupt`
 * -- the driver's ordinary cut (`FUN_00550ef0` D:L418176-418203; `FUN_00587c20` D:L445549-445565), the phase on the clip's
 * clock `t / (playback x (n - 1) / n)` (`NOFIRE_PHASE_READING`) from its push, no lag (`CLIMB_CUT_READING`: the push's own
 * clock, as `Walker.holdCut` reads a hold pushed before the driver); the cut pops the climb and runs its end handler
 * (`FUN_00589aa0` D:L446582-446648): the body at its own x and z and the floor pick's y. `seal_climbcrate`: playback
 * 1.25, 30 keys, `NoInterrupt` 0.9 (`motion.rdr`, the golden `motion-rdr.json`).
 */
describe("NU-1a B2: the climb's cut by the stick past NoInterrupt (research 313 section 4)", () => {
  /** The crate climb pressed from a stand: ticks the align with the stick at rest, then holds `input` from the clip's push. */
  function crate(input: WalkInput): { w: Walker; t: Traversal; events: TraversalEvent[]; ticks: number } {
    const { grid, polys } = climbWorld(12, 4);
    const { w, t, events } = climber(polys, grid);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    expect(t.climbPrompt()?.kind).toBe('low');
    t.action();
    run(w, STILL, () => t.state().kind === 'climb', 120);             // the push: the align's last tick lays the clip at 0
    expect(t.state().kind).toBe('climb');
    let ticks = 0;
    while (t.state().kind !== 'none' && ticks < 400) { w.tick(input); ticks++; }
    return { w, t, events, ticks };
  }
  const PUSH_PHASE = (k: number): number => (k * TICK) / (1.25 * (29 / 30));
  const CUT_TICK = Array.from({ length: 200 }, (_, k) => k).find((k) => PUSH_PHASE(k) > 0.9)!;
  const END_TICK = Math.ceil(1.25 * (29 / 30) ** 2 / TICK - 1e-9);

  it("CLIMB_NO_INTERRUPT is motion.rdr's NoInterrupt of each climb clip, as the golden holds it (motionTableFromArchive)", () => {
    const golden = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'golden/motion-rdr.json'), 'utf8')) as { columns: string[]; entries: unknown[][] };
    const at = golden.columns.indexOf('NoInterrupt');
    const row = (name: string): number => golden.entries.find((e) => e[0] === name)![at] as number;
    for (const [name, value] of Object.entries(CLIMB_NO_INTERRUPT)) expect(value, name).toBe(row(name));
    expect(Object.keys(CLIMB_NO_INTERRUPT).sort()).toEqual(['seal_climb_medium', 'seal_climb_over', 'seal_climbcrate', 'seal_hang2climbup', 'seal_stand2hang', 'seal_step_up']);
    expect(row('seal_p_climbcrate')).toBe(1);                            // the pistol's: never cut (PISTOL_CLIMB_CLIPS_READING)
    expect([CLIMB_CUT_READING, PISTOL_CLIMB_CLIPS_READING]).toEqual(['before', 'sub-node']);   // NU-1c B11 (was: 'rifle')
  });

  it('the stick held forward: the climb ends on the first command past phase 0.9, short of the full travel, settled on the top', () => {
    expect([CUT_TICK, END_TICK]).toEqual([66, 71]);
    const held = crate(FORWARD);
    const rest = crate(STILL);
    expect(rest.ticks).toBe(END_TICK);                                   // at rest: the path's end, unchanged
    expect(held.ticks).toBe(CUT_TICK);                                   // RED before B2: 71
    expect(held.events.map((e) => e.type)).toEqual(['climbStart', 'climbUp', 'climbEnd']);
    expect(held.w.state.y).toBeCloseTo(12, 6);                          // the floor pick: the crate's top
    expect(held.w.airborne).toBe(false);
  });

  it("the cut's tick hands the stick to the ground state at once: the walk moves on the cut's own tick", () => {
    const { grid, polys } = climbWorld(12, 4);
    const { w, t } = climber(polys, grid);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    t.action();
    run(w, STILL, () => t.state().kind === 'climb', 120);
    for (let k = 1; k < CUT_TICK; k++) w.tick(FORWARD);
    expect(t.state().kind).toBe('climb');
    const before = { ...w.state };
    w.tick(FORWARD);
    expect(t.state().kind).toBe('none');
    expect(w.state.z).toBeLessThan(before.z);                            // walked on (-z) the same tick
    expect(w.state.y).toBeCloseTo(12, 6);
    expect(before.z).toBeGreaterThan(crate(STILL).w.state.z + 1e-3);     // cut short of the full travel
  });

  it('a MoverSim twin: the room (MoverSim.apply) and the page (Walker.advance under prepare) cut on the same command, the feet the same at every command', () => {
    const { grid, polys } = climbWorld(12, 4);
    const make = () => {
      const w = new Walker(grid), t = new Traversal(grid, polys), sim = new MoverSim(w, t);
      w.place(0, 10, 12);
      w.state.yaw = 0;
      return { w, t, sim };
    };
    let seq = 0;
    const cmd = (forward: number, buttons = 0): Command => ({ seq: ++seq, forward, right: 0, yaw: 0, pitch: 0, turn: 0, buttons, stance: 0, weapon: 0 });
    const cmds = [...Array.from({ length: 40 }, () => cmd(1)), cmd(0, Button.Action), ...Array.from({ length: 160 }, () => cmd(1))];
    const room = make(), page = make();
    const roomRows: string[] = [], pageRows: string[] = [];
    const row = (m: ReturnType<typeof make>, c: Command): string =>
      `${c.seq} ${m.t.state().kind} ${m.w.state.x.toFixed(6)} ${m.w.state.y.toFixed(6)} ${m.w.state.z.toFixed(6)} ${m.w.stance}`;
    for (const c of cmds) { room.sim.apply(c); roomRows.push(row(room, c)); }
    let i = 0;
    while (i < cmds.length) {
      let c: Command | null = null;
      page.w.advance(TICK, STILL, () => { pageRows.push(row(page, c!)); }, () => { c = cmds[i++]!; return page.sim.prepare(c); });
    }
    expect(pageRows).toEqual(roomRows);
    const kinds = roomRows.map((r) => r.split(' ')[1]);
    const push = kinds.indexOf('climb'), end = kinds.indexOf('none', push);
    expect(push).toBe(40);                                               // the press's own command (NU-1c B10; was: > 40, after the align)
    expect(end - push).toBe(CUT_TICK);                                   // the cut's command, both ends
  });

  it('the turn past 0.1 of turn_maxrate cuts as the stick does; at 0.1 or under it does not', () => {
    const turned = (turn: number): number => {
      const { grid, polys } = climbWorld(12, 4);
      const { w, t } = climber(polys, grid);
      run(w, FORWARD, () => t.climbPrompt() !== null, 120);
      t.action();
      run(w, STILL, () => t.state().kind === 'climb', 120);
      w.turn = turn;
      let k = 0;
      while (t.state().kind !== 'none' && k < 400) { w.tick(STILL); k++; }
      return k;
    };
    expect(turned(0.11 * SEAL_TUNING.turnMaxRate)).toBe(CUT_TICK);
    expect(turned(0.1 * SEAL_TUNING.turnMaxRate)).toBe(END_TICK);
  });

  it('"Stand -> Hang" cut past 0.85 reveals the hang (the cut into the hang); the stick ahead then pulls up', () => {
    const { grid, polys } = climbWorld(30, 1);
    const { w, t, events } = climber(polys, grid);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    expect(t.climbPrompt()?.kind).toBe('high');
    t.action();
    run(w, STILL, () => t.state().kind === 'climb', 120);
    // seal_stand2hang: playback 1.4, 25 keys, NoInterrupt 0.85 -> the first command past 0.85 x 1.4 x 24/25 s.
    const cut = Array.from({ length: 200 }, (_, k) => k).find((k) => (k * TICK) / (1.4 * (24 / 25)) > 0.85)!;
    let k = 0;
    while (t.state().kind === 'climb' && k < 400) { w.tick({ forward: 0, right: 0.5, boost: false }); k++; }
    expect(k).toBe(cut);
    expect(t.state().kind).toBe('hang');
    expect(w.airborne).toBe(false);
    run(w, FORWARD, () => t.state().kind === 'none', 400);
    expect(events.map((e) => e.type)).toEqual(['climbStart', 'jumpWhoosh', 'pullUp', 'climbEnd']);
    expect(w.state.y).toBeCloseTo(30, 6);
  });
});

/**
 * HS-059 part 2 (research 313 section 8.4; reading, pending review; was NU-1a B4): a SEAL crouched at the press ends EVERY
 * climb standing for a frame and crouches the next by the kept request. The end's pop writes the state from the climb
 * clip's own posture, 0 (r0004 `FUN_0058c710` D4:L485780-485811), so the body stands; the request `+0x374` still reads
 * crouch -- written by the push of the step-up, the crate and the medium (D4:L486894-486924), left by the hang's and the
 * climb over's -- and the next frame's applier (`FUN_00557f20` D4:L457579-457605) takes it through the gate and the
 * Stand -> Crouch clip (`FUN_00586d80` D4:L483156-483176). Was: the step-up, the crate and the medium crouched on the end's
 * own tick with no clip, the hang and the climb over standing.
 */
describe('HS-059: a crouched climber stands a frame at the end, then the kept request crouches him (research 313 section 8.4)', () => {
  /** A climb pressed from `stance` at a box `h` high of `app`, run to its end with `input` held (the hang pulled up). */
  function climbed(h: number, app: number, stance: Stance, input: WalkInput = STILL, extra: WorldPoly[] = []): { w: Walker; t: Traversal; kind: string } {
    const polys = [...(app === 5 ? [floor(-100, -100, 100, 100, 0), ...box(-10, -2, 10, 0, h, 5).slice(0, 4)] : climbWorld(h, app).polys), ...extra];
    const grid = world(polys);
    const { w, t } = climber(polys, grid);
    w.stance = stance;
    run(w, FORWARD, () => t.climbPrompt() !== null, 240);
    const kind = t.climbPrompt()?.kind ?? 'none';
    t.action();
    w.tick(STILL);
    expect(w.stance).toBe('stand');                                      // the clip plays in state 0 (D:L442225-442277)
    run(w, input, () => t.state().kind === 'none' || t.state().kind === 'hang', 600);
    if (t.state().kind === 'hang') run(w, FORWARD, () => t.state().kind === 'none', 600);
    expect(t.state().kind).toBe('none');
    return { w, t, kind };
  }
  /** The five classes the player presses at, and the crate / medium blend: `[height, appflags, kind]`. */
  const CLIMBS = [[8, 1, 'step'], [12, 4, 'low'], [18, 1, 'low'], [27, 3, 'med'], [30, 1, 'high'], [10, 5, 'over']] as const;

  it('names the reading', () => {
    expect(CLIMB_CROUCH_END_READING).toBe('stands a frame, then the request');
  });

  for (const [h, app, kind] of CLIMBS) {
    it(`${kind} at ${h}: standing on the end's tick with the crouch asked, crouched on the next`, () => {
      const c = climbed(h, app, 'crouch');
      expect(c.kind).toBe(kind);
      expect([c.w.stance, c.w.pendingStance], "the end's tick").toEqual(['stand', 'crouch']);
      c.w.tick(STILL);
      expect([c.w.stance, c.w.pendingStance], 'the next tick').toEqual(['crouch', null]);
      if (kind !== 'high') expect(c.w.action?.name, 'at rest: the Stand -> Crouch clip').toBe('standToCrouch');   // the hang is pulled up on the stick
    });

    it(`${kind} at ${h}: a standing climber ends standing, nothing asked`, () => {
      const c = climbed(h, app, 'stand');
      expect([c.w.stance, c.w.pendingStance]).toEqual(['stand', null]);
      for (let i = 0; i < 5; i++) c.w.tick(STILL);
      expect(c.w.stance).toBe('stand');
    });
  }

  it("cut by the stick (B2), the crouched crate climber stands on the cut's tick and crouches on the next, running on", () => {
    const { w } = climbed(12, 4, 'crouch', FORWARD);
    expect([w.stance, w.pendingStance]).toEqual(['stand', 'crouch']);
    w.tick(FORWARD);
    expect([w.stance, w.pendingStance]).toEqual(['crouch', null]);
  });

  it('no room: a wall inside the crouch gate at the top refuses him -- he stands, and the request is cleared (D4:L457701-457713)', () => {
    const free = climbed(12, 4, 'crouch').w.state;
    // The gate's level ray runs at the feet + 7.8 (`CROUCH_GATE_READING`): a wall that crosses it behind him, 6 off (7.0 behind).
    const z = free.z + 6;
    const w = climbed(12, 4, 'crouch').w;
    expect(w.crouchRefused()).toBe(false);
    // Hung over the ground from 17 up, so the walk to the crate passes under nothing it meets and the climb's end finds it.
    const back = quad([10, 17, z, -10, 17, z, -10, 40, z, 10, 40, z], 2);
    const c = climbed(12, 4, 'crouch', STILL, [back]);
    expect(c.kind).toBe('low');
    expect([c.w.stance, c.w.pendingStance], "the end's tick").toEqual(['stand', 'crouch']);
    expect(c.w.crouchRefused()).toBe(true);
    for (let i = 0; i < 10; i++) {
      c.w.tick(STILL);
      expect([c.w.stance, c.w.pendingStance], `tick ${i}`).toEqual(['stand', null]);
    }
  });

  it('a low ceiling over the top does not refuse him: the crouch asked from a stand tests no headroom (`FUN_00552410` D4:L454860-454950)', () => {
    const c = climbed(12, 4, 'crouch', STILL, [quad([-10, 28, -30, 10, 28, -30, 10, 28, -1, -10, 28, -1], 3)]);
    expect(c.kind).toBe('low');
    expect(c.w.headroom('stand'), 'under it he cannot stand').toBe(false);
    expect([c.w.stance, c.w.pendingStance]).toEqual(['stand', 'crouch']);
    c.w.tick(STILL);
    expect([c.w.stance, c.w.pendingStance]).toEqual(['crouch', null]);
  });

  it("hit mid-climb, the pop reveals the base: crouched at once from the crate's (`FUN_0028ed90` D4:L142865-142874), asked from the climb over's", () => {
    for (const [h, app, end] of [[12, 4, ['crouch', null]], [10, 5, ['stand', 'crouch']]] as const) {
      const polys = app === 5 ? [floor(-100, -100, 100, 100, 0), ...box(-10, -2, 10, 0, h, 5).slice(0, 4)] : climbWorld(h, app).polys;
      const { w, t } = climber(polys, world(polys));
      w.stance = 'crouch';
      run(w, FORWARD, () => t.climbPrompt() !== null, 240);
      t.action();
      for (let i = 0; i < 20; i++) w.tick(STILL);
      expect(t.state().kind).toBe('climb');
      expect(t.flinchPop(w)).toBe(true);
      expect([w.stance, w.pendingStance]).toEqual(end);
    }
  });

  it("the crouched start's request stays the walker's at a 30 face, up to the ledge and in the hang; hit on the way up, he falls with nothing asked", () => {
    const start = (): { w: Walker; t: Traversal } => {
      const { grid, polys } = climbWorld(30, 1);
      const c = climber(polys, grid);
      c.w.stance = 'crouch';
      run(c.w, FORWARD, () => c.t.climbPrompt() !== null, 240);
      c.t.action();
      for (let i = 0; i < 5; i++) c.w.tick(STILL);
      expect(c.t.state().kind).toBe('climb');
      return c;
    };
    // HS-093: the request has one holder, the walker's (`actor+0x374`), and the hang's push leaves it as it stands (r0004
    // D4:L486895-486924), so the crouch he started in is pending from the first tick and in the hang. Was: none on the walker, the
    // climb's own record holding it, which a let-go lost.
    const up = start();
    expect([up.w.stance, up.w.pendingStance]).toEqual(['stand', 'crouch']);
    run(up.w, STILL, () => up.t.state().kind === 'hang', 600);
    expect([up.w.stance, up.w.pendingStance]).toEqual(['stand', 'crouch']);
    const hit = start();
    expect(hit.w.pendingStance, 'before the hit').toBe('crouch');
    // The pop writes no request (`FUN_0058f040`); the hit does, with the stance word, which up here is stand (`FUN_005a5d20`
    // D4:L499802-499804, `Walker.layHitStance`: HS-064 part 4). Was: the pop cleared it by itself (LATER 3536).
    expect(hit.t.flinchPop(hit.w)).toBe(true);
    expect([hit.w.stance, hit.w.pendingStance], 'the pop alone').toEqual(['stand', 'crouch']);
    hit.w.layHitStance('stand', true);
    expect([hit.w.stance, hit.w.pendingStance], 'the hit').toEqual(['stand', null]);
    expect(hit.w.airborne).toBe(true);
  });

  it('the stand asked while hanging is the last word: the crouched climber pulls up and stays standing', () => {
    const { grid, polys } = climbWorld(30, 1);
    const { w, t } = climber(polys, grid);
    w.stance = 'crouch';
    run(w, FORWARD, () => t.climbPrompt() !== null, 240);
    t.action();
    w.tick(STILL);
    run(w, STILL, () => t.state().kind === 'hang', 600);
    expect(t.stanceButton(w, 'stand')).toBe(true);
    // HS-093: the press is the request alone (r0004 D4:L494250-494367); the stick ahead climbs (`FUN_00589990` D4:L484444-484497).
    // Was: the press itself pulled up.
    expect([t.state().kind, w.pendingStance]).toEqual(['hang', null]);
    w.tick(FORWARD);
    expect(t.state().kind).toBe('hangUp');
    run(w, STILL, () => t.state().kind === 'none', 600);
    expect(w.state.y).toBeCloseTo(30, 6);
    for (let i = 0; i < 3; i++) { expect([w.stance, w.pendingStance]).toEqual(['stand', null]); w.tick(STILL); }
  });
});

/**
 * NU-1a (research 313 section 6, section 8.1 B9): each advance of the top play copies the stick into the ramp's last value
 * (`FUN_0057a330` D:L438704-438706: `+0x248` <- `+0x244`, `+0x24c` <- `+0x240`), which the ramp `FUN_00586c10`
 * (D:L444985-445010) starts from -- so the walk after a climb starts at the held stick, unramped
 * (`CLIMB_RESUME_STICK_READING`); the port's end zeroed it.
 */
describe("NU-1a B9: the climb's end keeps the stick's ramp at the held stick (research 313 section 6, R313.8)", () => {
  /** A walker's speed on the flat once steady at `forward` (the ramp run out): the held stick's own. */
  function steady(forward: number): number {
    const { grid, polys } = climbWorld(12, 4);
    const { w } = climber(polys, grid);
    w.place(50, 10, 60);
    for (let i = 0; i < 90; i++) w.tick({ forward, right: 0, boost: false });
    return Math.hypot(w.state.vx, w.state.vz);
  }
  function pressed(): { w: Walker; t: Traversal } {
    const { grid, polys } = climbWorld(12, 4);
    const { w, t } = climber(polys, grid);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    t.action();
    run(w, STILL, () => t.state().kind === 'climb', 120);
    return { w, t };
  }

  it("the stick held forward: the walk on the cut's tick runs at the held stick's speed, the ramp at 1", () => {
    const { w, t } = pressed();
    while (t.state().kind === 'climb') w.tick(FORWARD);
    expect(w.state.stickForward).toBe(1);                                 // RED before B9: the ramp from 0
    expect(Math.hypot(w.state.vx, w.state.vz)).toBeCloseTo(steady(1), 6);
  });

  it('held at 0.1 (no cut): the uncut end keeps 0.1, and the first walking command after it runs at 0.1 unramped', () => {
    const { w, t } = pressed();
    const held: WalkInput = { forward: 0.1, right: 0, boost: false };
    while (t.state().kind === 'climb') w.tick(held);
    expect(w.state.stickForward).toBeCloseTo(0.1, 9);                     // the end's tick: the last advance's copy
    w.tick(held);
    expect(w.state.stickForward).toBeCloseTo(0.1, 9);
    expect(Math.hypot(w.state.vx, w.state.vz)).toBeCloseTo(steady(0.1), 6);
    expect(CLIMB_RESUME_STICK_READING).toBe('held');
  });
});

/**
 * NU-1b B1 (research 313 sections 1.2-1.3, 8.1; `CLIMB_OFFER_GATE_READING`): the offer asks the original's gates through
 * one predicate on the mover (`climbOffered`), room and page alike -- `FUN_005b4340(actor, 2)` in the air and on the
 * ground (D:L469305-469475), the common gate `FUN_005a7de0(actor, 1, 0)` on the ground only (D:L452277-452290), and the
 * HUD's view-state gates (the binoculars and the scope, D:L452259-452262).
 */
describe("NU-1b B1: the climb's offer asks the original's gates (research 313 section 1.3)", () => {
  /** A walker stopped at the 12 crate's near side, the offer shown, its stick at rest. */
  function atCrate(stance: Stance = 'stand'): { w: Walker; t: Traversal; events: TraversalEvent[] } {
    const { grid, polys } = climbWorld(12, 4);
    const c = climber(polys, grid);
    c.w.stance = stance;
    run(c.w, FORWARD, () => c.t.climbPrompt() !== null, 240);
    for (let i = 0; i < 10; i++) c.w.tick(STILL);                         // at rest at the face: a still clip's speed
    expect(c.t.climbPrompt()?.kind).toBe('low');
    return c;
  }

  it("a crouched still reload's hold refuses the offer: no prompt, the press climbs nothing and the hold runs on", () => {
    const { w, t, events } = atCrate('crouch');
    expect(w.hold('seal_crouch_reload')).toBe(true);
    w.tick(STILL);
    expect(t.climbPrompt()).toBeNull();                                   // FUN_005a7ab0 (D:L469416, D:L462636)
    t.action();
    w.tick(STILL);
    expect(events).toEqual([]);                                           // RED before B1: climbStart, the hold ended
    expect(t.state().kind).toBe('none');
    expect(w.holding?.clip).toBe('seal_crouch_reload');
    run(w, STILL, () => w.holding === null, 400);
    w.tick(STILL);
    expect(t.climbPrompt()?.kind).toBe('low');                            // the hold over: offered again
  });

  it('the scope and the binoculars (Walker.scoped), a throw on top, the swap, the knock and the lock the mover does not carry each refuse it', () => {
    const refusedBy = (set: (w: Walker) => void): boolean => {
      const { w, t } = atCrate();
      set(w);
      w.tick(STILL);
      return t.climbPrompt() === null;
    };
    expect(refusedBy(() => undefined)).toBe(false);                       // the control
    expect(refusedBy((w) => { w.scoped = true; })).toBe(true);           // view state 4 and over (D:L452259-452262)
    expect(refusedBy((w) => { w.hold('seal_throwgrenade'); })).toBe(true);   // a throw on top, the ground (D:L462622-462631)
    expect(refusedBy((w) => { w.swapWeapon('pistol', false); })).toBe(true);  // a swap (D:L469412)
    expect(refusedBy((w) => { w.climbLock = () => true; })).toBe(true);  // the kit's timer, the launcher's set ... (the hook)
    expect(CLIMB_OFFER_GATE_READING).toBe('gated');
  });

  // LATER 220's last head (research 369 §1 term 9, §2): on the ground the common gate refuses a get-up (`FUN_00587f90`
  // D:L462679: `Get up forward` / `Get up backwards`), so `FUN_00593500` builds no climb (D:L452278-452307).
  it("LATER 220: a get-up on the ground refuses the offer (the common gate's term 9); its end offers it again", () => {
    const { w } = atCrate();
    w.knock([-5, 40, 0], 'fallBackwards');
    run(w, STILL, () => w.action?.name === 'getUpBackwards', 6 * 60);
    expect(w.action?.name).toBe('getUpBackwards');
    expect(w.airborne).toBe(false);
    expect(climbOffered(w), 'getting up').toBe(false);
    run(w, STILL, () => w.action === null, 240);
    expect(climbOffered(w), 'up').toBe(true);
  });

  // LATER 1671 JUMP-CLIMB-OFFER (B2-5 (2); reading, pending review): r0004's CanStartAction (0x005ba680) kind 2
  // (CanTraverse) refuses while the standing `Jump` plays (D4:L510912-510914). The capture JUMP-CLIMB-OFFER-r0004 (measured,
  // one console; zip sha256 6bba6f40...; RECORD.md R1): at the ledge and the ladder foot `Jump` stays on top 30 frames and
  // never leaves the ground; the offer bit reads 0 through it and again from the frame after it; the action key pressed
  // mid-jump starts no climb and no ladder, and the body stands where it stood. The ladder's offer asks the same function.
  it('LATER 1671: the standing jump refuses the climb offer while it plays; the press mid-jump climbs nothing; its end offers it again', () => {
    const { w, t, events } = atCrate();
    expect(w.jump()).toBe(true);
    expect(w.action?.name, 'the standing jump (no running speed at rest)').toBe('jump');
    w.tick(STILL);
    expect(w.airborne).toBe(false);
    expect(climbOffered(w), 'mid-jump').toBe(false);
    expect(t.climbPrompt(), 'no prompt mid-jump').toBeNull();
    const [x, z] = [w.state.x, w.state.z];
    t.action();
    w.tick(STILL);
    expect(events, 'the press mid-jump starts nothing').toEqual([]);
    expect(t.state().kind).toBe('none');
    expect(Math.hypot(w.state.x - x, w.state.z - z), 'stands where it stood').toBeLessThan(1e-6);
    run(w, STILL, () => w.action === null, 240);
    w.tick(STILL);
    expect(t.climbPrompt()?.kind, 'the jump over: offered again').toBe('low');
  });

  // LATER 509 (research 369 §1 term 4): the common gate's throw term holds the rifle's throws and the four tosses -- the
  // pistol's throws and peek tosses are not among its words (D:L462622-462626 on D:L495211-495237), the port playing the
  // rifle's clips for them: with the pistol in hand (`Walker.pistolHand`) a throw on the ground leaves the climb offered.
  // LATER 1442's review F2 (the sidearm's standing throw plays the rifle's `Throw grenade`) and R4P-211 (L368: r0004's
  // IsThrowing(actor, 0) holds the pistol peek tosses, D4:L503648-503650, D4:L503688): every pistol-hand throw refuses.
  it("LATER 509, LATER 1442, R4P-211: on the ground every throw refuses the climb, either hand -- the pistol's standing throw, its lean tosses and its toss", () => {
    const offered = (clip: string, pistol: boolean): boolean => {
      const { w } = atCrate();
      w.pistolHand = () => pistol;
      expect(w.hold(clip), clip).toBe(true);
      return climbOffered(w);
    };
    expect(offered('seal_throwgrenade', true), "the pistol's throw (LATER 1442: the rifle's type)").toBe(false);
    expect(offered('seal_toss_rlean', true), "the pistol's peek toss (R4P-211: refused)").toBe(false);
    expect(offered('seal_toss_llean', true), "the pistol's left peek toss (R4P-211: refused)").toBe(false);
    expect(offered('seal_throwgrenade', false), 'the rifle\'s throw').toBe(false);
    expect(offered('seal_toss_rlean', false), 'the rifle\'s peek toss').toBe(false);
    expect(offered('seal_p_tossgrenade', true), 'the pistol\'s toss').toBe(false);
  });

  // The review's F1: the pistol's crouched throw plays the rifle's type (research 85 §8.1 item 3: no pistol record in the
  // set, `FUN_0058c820` D:L448176-448189), "Crouch throw grenade", term 4: the climb refused.
  it("LATER 509's review F1: a pistol-hand crouched throw refuses the climb (the rifle's type on top)", () => {
    const { w } = atCrate('crouch');
    w.pistolHand = () => true;
    expect(w.hold('seal_crouch_throwgrenade')).toBe(true);
    expect(climbOffered(w)).toBe(false);
  });

  it('the ground and the air apart: under the landing clip a throw on top refuses nothing (the common gate is the ground\'s), the still clip refuses both', () => {
    const { w } = atCrate();
    w.state.y = 30;
    // NU-1c B12: faced away for the drop -- the step-up runs from the offer in the air with no stick (CLIMB_STEP_UP_STICK_READING,
    // D:L452279-452290, D:L469266-469276), so a drop past the crate's top faced to it would step up; `climbOffered` reads no facing.
    w.state.yaw = 180;
    w.setAirborne(true, 0);
    run(w, STILL, () => !w.airborne, 120);
    expect(w.action?.name).toMatch(/^land/);                              // `Jump land` / `Jump land hard` (FUN_00587f10)
    expect(w.hold('seal_throwgrenade')).toBe(true);
    expect(climbOffered(w)).toBe(true);                                   // D:L452279-452290: no common gate there
    expect(w.hold('seal_crouch_reload')).toBe(false);                    // over a throw: refused (holdOverHold)
    w.climbLock = () => true;
    expect(climbOffered(w)).toBe(false);                                  // FUN_005b4340(actor, 2): both
  });
});

/**
 * NU-1b B3 (research 313 section 5, section 8.1; `CLIMB_PENDING_STANCE_READING`): a stance press during a climb's one-shot
 * is the mover's request (`changeStance`), kept by the body's owner while the climb plays (`FUN_00552ec0`
 * D:L418927-418930) and taken from the tick after its end; a press during `Stand -> Hang` and the hang the same (HS-093).
 */
describe('NU-1b B3: a stance press mid-climb waits for the end (research 313 section 5)', () => {
  function pushed(stance: Stance = 'stand', h = 12, app = 4): { w: Walker; t: Traversal } {
    const { grid, polys } = climbWorld(h, app);
    const { w, t } = climber(polys, grid);
    w.stance = stance;
    run(w, FORWARD, () => t.climbPrompt() !== null, 240);
    t.action();
    run(w, STILL, () => t.state().kind === 'climb', 120);
    return { w, t };
  }

  it('crouch pressed mid-climb: kept pending, the crouch transition from the tick after the end', () => {
    const { w, t } = pushed();
    for (let i = 0; i < 20; i++) w.tick(STILL);
    expect(t.stanceButton(w, 'crouch')).toBe(true);                      // RED before B3: false, the press dropped
    expect(w.pendingStance).toBe('crouch');
    expect(w.stance).toBe('stand');
    expect(w.effectiveAction().body?.family).toBe('move');               // the climb's one-shot owns the body
    run(w, STILL, () => t.state().kind === 'none', 400);
    expect(w.stance).toBe('stand');                                       // the end's own tick: not yet
    w.tick(STILL);
    expect(w.stance).toBe('crouch');
    expect(w.action?.name).toBe('standToCrouch');
    expect(CLIMB_PENDING_STANCE_READING).toBe('kept');
  });

  it("a crouched climber's request is crouch through the climb (D:L446244-446274): stand pressed mid-climb is the last word, it ends standing and stays (HS-059)", () => {
    const { w, t } = pushed('crouch');
    expect(w.pendingStance).toBe('crouch');
    expect(t.stanceButton(w, 'stand')).toBe(true);
    run(w, STILL, () => t.state().kind === 'none', 400);
    // The end's pop writes the clip's posture, 0 (`FUN_0058c710` D4:L485780-485811), and the request is the stand now: nothing to
    // take. Was (NU-1a B4): the crouch base revealed, then the get-up.
    for (let i = 0; i < 3; i++) { expect([w.stance, w.pendingStance, w.action]).toEqual(['stand', null, null]); w.tick(STILL); }
  });

  // HS-093 (D16's cure): the press writes the request with no test for the hang (r0004 D4:L494250-494367), and the gate
  // answers none under `Stand -> Hang` (D4:L457634-457635) or in state 4 (`FUN_00558080` D4:L457700, D4:L457729-457732). Was:
  // dropped under `Stand -> Hang`, and the hang's let-go.
  it('"Stand -> Hang" and the hang keep the press too, and he hangs on (HS-093)', () => {
    const { w, t } = pushed('stand', 30, 1);
    expect(t.stanceButton(w, 'crouch')).toBe(true);
    run(w, STILL, () => t.state().kind === 'hang', 400);
    expect([w.stance, w.pendingStance]).toEqual(['stand', 'crouch']);
    expect(t.stanceButton(w, 'crouch')).toBe(true);
    w.tick(STILL);
    expect(t.state().kind).toBe('hang');
    expect([w.stance, w.pendingStance]).toEqual(['stand', 'crouch']);
  });
});

/**
 * NU-1b B7 (research 313 sections 4 and 8.1; `CLIMB_HIT_CANCELS_READING`): a non-lethal flinch over a running climb pops
 * it (`FUN_005a2690` D:L460011-460019: under a one-shot top, `FUN_0058a4d0` to the base, each pop the type's end handler
 * `FUN_00589aa0` D:L446582-446648) and plays alone; over `Stand -> Hang`, no settle (no case), the body handed to the fall.
 */
describe('NU-1b B7: a flinch over a running climb ends it (research 313 section 4)', () => {
  it("a hit at phase 0.5 of a crate climb: popped, settled at the floor pick, the walk's again", () => {
    const { grid, polys } = climbWorld(12, 4);
    const { w, t, events } = climber(polys, grid);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    t.action();
    run(w, STILL, () => t.state().kind === 'climb', 120);
    for (let k = 0; k < 36; k++) w.tick(STILL);                            // 36 / (1.25 x 29/30 x 60) = phase 0.497
    expect(w.state.y).toBeGreaterThan(1);
    const popped = t.flinchPop?.(w);
    expect(popped).toBe(true);                                            // RED before B7: no pop, the climb goes on
    expect(t.state().kind).toBe('none');
    expect(w.state.y).toBeCloseTo(0, 6);                                  // the floor pick: the ground in front of the crate
    expect(w.airborne).toBe(false);
    expect(events.at(-1)?.type).toBe('climbEnd');
    expect(CLIMB_HIT_CANCELS_READING).toBe('popped');
  });

  it('over "Stand -> Hang": popped with no settle, the body falls from where it was; over the hang itself nothing is popped', () => {
    const { grid, polys } = climbWorld(30, 1);
    const { w, t } = climber(polys, grid);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    t.action();
    run(w, STILL, () => t.state().kind === 'climb', 120);
    for (let k = 0; k < 40; k++) w.tick(STILL);
    const y = w.state.y;
    expect(y).toBeGreaterThan(1);
    expect(t.flinchPop?.(w)).toBe(true);
    expect(t.state().kind).toBe('none');
    expect(w.state.y).toBe(y);
    expect(w.airborne).toBe(true);
    run(w, STILL, () => !w.airborne, 200);
    expect(w.state.y).toBeCloseTo(0, 6);
    const hung = climber(polys, grid);
    run(hung.w, FORWARD, () => hung.t.climbPrompt() !== null, 120);
    hung.t.action();
    run(hung.w, STILL, () => hung.t.state().kind === 'hang', 400);
    expect(hung.t.flinchPop?.(hung.w) ?? false).toBe(false);   // research 313 s8.3
    expect(hung.t.state().kind).toBe('hang');
  });
});

/**
 * NU-1b review F3: the climb's clips as `motion.rdr` holds them, through the repository's reader (`motionTableFromArchive`
 * on the disc's `READERC.ZAR`): every clip of `CLIMB_BODY_CLIPS` carries a bare `NoFire` (the throw's and the fire's
 * refusal, `FUN_005a7de0` D:L462695-462705), the hang's loop is the only looped one -- so `FUN_005a2690` pops the hang's
 * jump down as the other one-shots (D:L460011) -- and `UseVelY` has no reader (`CLIMB_USEVELY_READING`).
 */
const READERC = fixture('RUN/READERC.ZAR');
describe.skipIf(!READERC)(`NU-1b review F3: the climb clips' motion.rdr rows${READERC ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it('every climb clip a bare NoFire; only seal_hang looped; seal_hang_jumpdown a one-shot (NoInterrupt 0.8)', () => {
    const t = motionTableFromArchive(READERC!)!;
    for (const clip of CLIMB_BODY_CLIPS) {
      expect(t.get(clip)?.noFire, clip).toBe(1);
      expect(t.get(clip)?.looped, clip).toBe(clip === 'seal_hang');
    }
    expect(t.get('seal_hang_jumpdown')?.noInterrupt).toBe(0.8);
    expect(CLIMB_USEVELY_READING).toBe('every climb clip');
  });

  it("a flinch over the jump down's push pops it -- no settle (no case in FUN_00589aa0), the fall from where it is; over its fall the clip is dropped, the fall goes on", () => {
    const { grid, polys } = climbWorld(30, 1);
    const { w, t } = climber(polys, grid);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    t.action();
    run(w, STILL, () => t.state().kind === 'hang', 400);
    expect(t.jump(w)).toBe(true);
    expect(t.state().kind).toBe('hangDown');
    w.tick(STILL);
    const y = w.state.y;
    expect(t.flinchPop(w)).toBe(true);                                    // RED before F3: false, the push plays on
    expect(t.state().kind).toBe('none');
    expect(w.state.y).toBe(y);
    expect(w.airborne).toBe(true);
    const again = climber(polys, grid);
    run(again.w, FORWARD, () => again.t.climbPrompt() !== null, 120);
    again.t.action();
    run(again.w, STILL, () => again.t.state().kind === 'hang', 400);
    again.t.jump(again.w);
    run(again.w, STILL, () => again.t.state().kind === 'hangDropFall', 60);
    expect(again.t.flinchPop(again.w)).toBe(true);
    expect(again.t.state().kind).toBe('none');
    expect(again.w.airborne).toBe(true);
  });
});

// SEGMENT-BODY (re-judged; research 217 s2.9): from x 938 the walk -z runs 3.55 off the east side face of the crate
// beside the lane (`crates1/prop01=prop01`, x 934.45, z 778.11-795.21); the body's -x side line (1.05 to 4.2 across)
// crosses it from its front, and with that hit the contact branch's look-ahead (`FUN_005483d0` D:L413686-413756: the feet
// + 6.5 along the move for the muzzle's 8.6 plus the move) meets the 11.9 crate's face first and zeroes the move 9.7 off
// it -- out of the centre's reach, so no contact and no offer. From x 939.3, 4.85 off the side face, the side line
// misses it and the centre meets the crate's face: the offer, as before. Owed: a capture of the walk up that lane.
describe.skipIf(!MP2)(`Frostfire climbables${MP2 ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
  it("NU-1b B1: a crouched still reload's hold at the 11.9 crate refuses the offer; the hold over, the crate is offered", async () => {
    const map = await loadMap(new FsAssetSource(FIXTURES), 'RUN/MP2.ZDB');
    const grid = groundGrid(map.ground!);
    const w = new Walker(grid);
    const t = new Traversal(grid, groundPolygons(map.ground!));
    w.driver = t;
    expect(w.place(939.3, 115, 790)).toBe(true);                     // SEGMENT-BODY: 4.85 off prop01's side face (was 938)
    w.state.yaw = 0;
    w.stance = 'crouch';
    run(w, FORWARD, () => t.climbPrompt() !== null, 240);
    for (let i = 0; i < 10; i++) w.tick(STILL);
    expect(t.climbPrompt()?.kind).toBe('low');
    expect(w.hold('seal_crouch_reload')).toBe(true);
    t.action();
    w.tick(STILL);
    expect(t.state().kind).toBe('none');                                  // RED before B1: 'climbAlign'
    expect(w.holding?.clip).toBe('seal_crouch_reload');
    run(w, STILL, () => w.holding === null, 400);
    w.tick(STILL);
    expect(t.climbPrompt()?.kind).toBe('low');
  });

  it('climbs the 11.9 crate at x 922.8-940.6, z 761-778.1 (appflags 4) from x 938 and hangs onto the 30 container at x 680-720, z 640-680', async () => {
    const map = await loadMap(new FsAssetSource(FIXTURES), 'RUN/MP2.ZDB');
    const grid = groundGrid(map.ground!);
    const polys = groundPolygons(map.ground!);
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    expect(w.place(939.3, 115, 790)).toBe(true);                     // SEGMENT-BODY: 4.85 off prop01's side face (was 938)
    expect(w.state.y).toBe(100);
    w.state.yaw = 0;                                                 // facing -z, the crate side at z 778.1
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    expect(t.climbPrompt()?.kind).toBe('low');
    t.action();
    w.tick(STILL);
    run(w, STILL, () => t.state().kind === 'none', 400);
    expect(w.state.y).toBeCloseTo(111.85, 2);
    expect(w.state.z).toBeLessThan(778.1);

    expect(w.place(700, 115, 700)).toBe(true);
    w.state.yaw = 0;
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    expect(t.climbPrompt()?.kind).toBe('high');
    t.action();
    w.tick(FORWARD);
    run(w, FORWARD, () => t.state().kind === 'none', 800);
    expect(w.state.y).toBeCloseTo(130, 3);
  });
});

// LATER 526's review F7 (`Traversal.keep`): a peek's popped object is not let go by the take's pop (`mountPop` resets the
// traversal only when a move holds it, `./net/blast`), and the next tick writes it in place (`popped.wait = false`), so a
// kept plain-object field must be a copy: `restore` gives the value `keep` was given.
describe('LATER 526 review F7: keep copies the plain-object fields one level deep', () => {
  it("a peek's popped object written after keep() is as it was at keep time after restore()", () => {
    const polys = [floor(-100, -100, 100, 100, 0)];
    const t = new Traversal(world(polys), polys);
    const popped = { side: 1 as const, stance: 'stand' as Stance, time: 3, wait: true };
    (t as unknown as { popped: typeof popped }).popped = popped;
    const kept = t.keep();
    popped.wait = false;                                             // the next tick's write (`leanTick`: `popped.wait = false`)
    popped.time = 99;
    t.restore(kept);
    const back = (t as unknown as { popped: typeof popped }).popped;
    expect({ wait: back.wait, time: back.time }).toEqual({ wait: true, time: 3 });
  });
});

// ---- the peek (research 86 section 4) and the water (section 5) --------------------------------------------------

describe('the peek (research 86 section 4)', () => {
  const plain = (): { grid: Grid; polys: WorldPoly[] } => { const polys = [floor(-100, -100, 100, 100, 0)]; return { grid: world(polys), polys }; };

  it('eases the camera peek to the side at cam_peek_decay_rate 6, holds the lean clip, and holds the mover still', () => {
    const { grid, polys } = plain();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 10, 0);
    t.lean(1);
    for (let i = 0; i < 30; i++) w.tick(STILL);                      // half a second
    expect(t.peek()).toBeCloseTo(1 - Math.exp(-6 * 30 * TICK), 6);   // 0.95
    expect(t.pose()?.clip).toBe('seal_stand2rlean');
    const at = [w.state.x, w.state.z];
    for (let i = 0; i < 30; i++) w.tick(FORWARD);                    // no locomotion while peeking (FUN_005870e0 case 3)
    expect([w.state.x, w.state.z]).toEqual(at);
    t.lean(0);
    for (let i = 0; i < 60; i++) w.tick(STILL);
    expect(t.peek()).toBeLessThan(0.01);
    expect(t.pose()).toBeNull();
    t.lean(-1);
    w.stance = 'crouch';
    w.tick(STILL);
    expect(t.pose()?.clip).toBe('seal_crouch2llean');
    w.stance = 'prone';
    for (let i = 0; i < 30; i++) w.tick(STILL);
    expect(t.pose()?.clip).toBe('seal_prone2llean');
    expect(t.peek()).toBeLessThan(-0.9);                             // prone peeks shift the camera too (state 3)
  });

  it('a lean held through a heavy landing waits for the hit\'s NoInterrupt: its clock runs, then the peek cuts it (review 2, M-1)', () => {
    const { grid, polys } = plain();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 10, 0);
    w.random = () => 0.9;                                            // `Hit` (FUN_005af590's coin over 0.5)
    w.state.y = 100;
    w.setAirborne(true);
    t.lean(1);
    run(w, STILL, () => !w.airborne, 400);
    expect(w.action?.name).toBe('hit');
    const c = ACTION_CLIPS.hit, cut = c.noInterrupt * c.playback * ((c.frames - 1) / c.frames);
    let last = -1;
    while (w.action?.name === 'hit' && w.action.t <= cut) {
      expect(w.action.t).toBeGreaterThan(last);                     // the hit's clock advances each tick
      expect(t.pose()).toBeNull();                                   // and no lean shows over it
      last = w.action.t;
      w.tick(STILL);
    }
    expect(last).toBeGreaterThan(cut - 2 * TICK);
    run(w, STILL, () => t.pose() !== null, 30);
    expect(t.pose()?.clip).toBe('seal_stand2rlean');
    expect(w.action).toBeNull();                                     // PEEK_CUTS_ACTION_READING: the peek takes the stack's top
  });

  it('a kit hold refuses the peek until it ends (review 2, M-1)', () => {
    const { grid, polys } = plain();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 10, 0);
    expect(w.hold('seal_throwgrenade')).toBe(true);
    t.lean(1);
    for (let i = 0; i < 10; i++) { w.tick(STILL); expect(t.pose()).toBeNull(); }
    run(w, STILL, () => w.holding === null, 400);
    run(w, STILL, () => t.pose() !== null, 30);
    expect(t.pose()?.clip).toBe('seal_stand2rlean');
  });

  it("a peek already held goes on through the lean's toss: FUN_005b4340 skips FUN_00587c20 in state 3 (469345; review 3, A1)", () => {
    const { grid, polys } = plain();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 10, 0);
    t.lean(1);
    for (let i = 0; i < 60; i++) w.tick(STILL);
    expect(t.peeking()).toBe(1);
    const last = t.pose()!.frame;
    w.tick(STILL);
    expect(t.pose()?.frame).toBe(last);                             // held on its last key
    expect(w.hold('seal_toss_rlean')).toBe(true);                   // research 86 s4.4: the toss is thrown from the peek
    let ticks = 0;
    while (w.holding !== null) {
      w.tick(STILL);
      expect(t.peeking()).toBe(1);
      expect(t.peek()).toBeGreaterThan(0.99);
      expect(t.pose()?.clip).toBe('seal_stand2rlean');
      expect(t.pose()?.frame).toBe(last);
      ticks++;
    }
    expect(ticks).toBeGreaterThan(60);                              // the whole 1.2 s toss ran under the held peek
  });

  it.each([
    ['land', 10],
    ['landHard', 50],
  ] as const)('a lean held into `%s` waits for the landing clip to end: FUN_00587f10 refuses ids 10/11 (445626-445640; review 3, A1)', (clip, height) => {
    const { grid, polys } = plain();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 10, 0);
    w.state.y = height;
    w.setAirborne(true);
    t.lean(1);
    run(w, STILL, () => !w.airborne, 400);
    expect(w.action?.name).toBe(clip);
    let past = false, last = 0;
    while (w.action?.name === clip) {
      expect(t.pose()).toBeNull();                                  // no lean over the landing, even past NoInterrupt
      if (w.actionInterruptible()) past = true;
      last = w.action.t;
      w.tick(STILL);
    }
    expect(past).toBe(true);                                        // the clip's NoInterrupt (0 / 0.35) was passed
    expect(last).toBeGreaterThan(ACTION_SECONDS[clip] - 2 * TICK);  // and the clip played to its end, uncut
    expect(w.action).toBeNull();
    run(w, STILL, () => t.pose() !== null, 5);
    expect(t.pose()?.clip).toBe('seal_stand2rlean');
    expect(t.peeking()).toBe(1);
  });

  it("a jump pressed during a held peek is refused, not frozen: the lean clip is a one-shot on top (FUN_0057e1b0; review 4)", () => {
    const { grid, polys } = plain();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 10, 0);
    t.lean(1);
    for (let i = 0; i < 60; i++) w.tick(STILL);
    expect(t.peeking()).toBe(1);
    const y = w.state.y;
    expect(w.jump()).toBe(false);                                   // refused: WalkMode / MoverSim count no jump
    expect(w.action).toBeNull();
    for (let i = 0; i < 120; i++) {
      w.tick(STILL);
      expect(t.peeking()).toBe(1);                                  // the peek holds on, nothing stale under it
      expect(w.state.y).toBe(y);
    }
    t.lean(0);                                                      // released, the same press jumps
    for (let i = 0; i < 2; i++) w.tick(STILL);
    expect(w.jump()).toBe(true);
    expect(w.action?.name).toBe('jump');
    const t0 = w.action!.t;
    w.tick(STILL);
    expect(w.action!.t).toBeGreaterThan(t0);
  });

  it('a jump already on the mover refuses the peek in state 3 too: the jump / landing tests follow 469345 (review 4)', () => {
    const { grid, polys } = plain();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 10, 0);
    t.lean(1);
    for (let i = 0; i < 60; i++) w.tick(STILL);
    expect(t.peeking()).toBe(1);
    // A jump on the mover with the peek held (not a path the press takes now -- `topOneShot` refuses it -- but the
    // gate's own order): `leanRefused` runs in state 3, so the peek drops and the jump's clock runs.
    w.driver = null;
    expect(w.jump()).toBe(true);
    w.driver = t;
    let last = -1;
    for (let i = 0; i < 20 && w.action?.name === 'jump'; i++) {
      w.tick(STILL);
      expect(t.peeking()).toBe(0);
      expect(w.action === null || w.action.t > last).toBe(true);
      last = w.action?.t ?? last;
    }
    expect(last).toBeGreaterThan(0);
  });

  it("a stance press during a held peek ends the peek and plays no transition, the stance unchanged (FUN_00581660 D:L442436-442477, FUN_005817d0, FUN_00581c10: no case for state 3); with the d-pad still held the next tick peeks again from the held key (PEEK_REPUSH_KEY_READING)", () => {
    const { grid, polys } = plain();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 10, 0);
    t.lean(1);
    for (let i = 0; i < 60; i++) w.tick(STILL);
    expect(t.peeking()).toBe(1);
    const key = t.pose()!.frame;
    expect(key).toBeGreaterThan(0);                                 // the lean clip held on its last key
    for (const to of ['crouch', 'prone'] as const) {
      const cam = t.peek();
      // The press as the walk and the room route it (`WalkMode.setStance`, `MoverSim.stance`): to the peek, then the
      // d-pad read after the stance (D:L453431-453458) -- still held.
      expect(t.stanceButton(w, to)).toBe(true);
      t.lean(1);
      expect(t.peeking()).toBe(0);                                  // the stack popped: state 3 left
      expect(w.action).toBeNull();                                  // no transition: none of the three has a case for 3
      expect(w.stance).toBe('stand');                               // the stance under the peek, unchanged
      w.tick(STILL);                                                // the press's tick: the lean waits for the next
      expect(t.peeking()).toBe(0);
      expect(w.action).toBeNull();
      expect(w.stance).toBe('stand');
      expect(t.pose()?.clip).toBe('seal_stand2rlean');              // drawn from the held key: no flicker (PF.R39)
      expect(t.pose()?.frame).toBe(key);
      expect(t.peek()).toBeGreaterThanOrEqual(cam);                 // the camera's eased peek is not reset
      w.tick(STILL);                                                // the next tick: the held d-pad peeks again
      expect(t.peeking()).toBe(1);
      expect(t.pose()?.clip).toBe('seal_stand2rlean');
      expect(t.pose()?.frame).toBe(key);                            // from the held key, the rise not replayed
      expect(w.stance).toBe('stand');
      expect(w.action).toBeNull();
    }
    t.lean(0);                                                      // released: the same press changes the stance
    for (let i = 0; i < 2; i++) w.tick(STILL);
    expect(t.stanceButton(w, 'crouch')).toBe(false);
    w.changeStance('crouch');
    expect(w.action?.name).toBe('standToCrouch');
  });

  it("a still reload taken mid-peek plays over the lean: the peek continues, state 3 kept (D:L462925-462928: cVar7 is never 3)", () => {
    const { grid, polys } = plain();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 10, 0);
    w.stance = 'crouch';
    t.lean(1);
    for (let i = 0; i < 60; i++) w.tick(STILL);
    expect(t.peeking()).toBe(1);
    expect(t.pose()?.clip).toBe('seal_crouch2rlean');
    const key = t.pose()!.frame;
    // FUN_005a82e0: cVar1 = actor+0x174 (3, peeking), cVar7 = FUN_0057dc20 (the first posture down the stack that is
    // not 3): never equal mid-peek, so FUN_0058a4d0 does not pop, and FUN_00588bc0(actor, clip, cVar1, 0, 0) pushes the
    // reload over the lean in posture 3.
    expect(w.hold('seal_crouch_reload')).toBe(true);
    let ticks = 0;
    while (w.holding !== null) {
      expect(w.holding.clip).toBe('seal_crouch_reload');
      w.tick(STILL);
      expect(t.peeking()).toBe(1);                                  // state 3 kept through the reload
      expect(t.pose()?.clip).toBe('seal_crouch2rlean');
      expect(t.pose()?.frame).toBe(key);
      ticks++;
    }
    expect(ticks).toBeGreaterThan(60);                              // the whole reload ran over the held peek
    expect(t.peeking()).toBe(1);
    expect(w.hold('seal_toss_rlean')).toBe(true);                   // the lean's toss, the same way
    while (w.holding !== null) {
      w.tick(STILL);
      expect(t.peeking()).toBe(1);
    }
  });

  it("a stick held through a stance press under a peek does not move the SEAL on the press's tick, and the held lean peeks again the next (PEEK_REPUSH_KEY_READING)", () => {
    const { grid, polys } = plain();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 10, 0);
    t.lean(1);
    for (let i = 0; i < 60; i++) w.tick(STILL);
    expect(t.peeking()).toBe(1);
    const at = [w.state.x, w.state.z];
    expect(t.stanceButton(w, 'crouch')).toBe(true);
    t.lean(1);
    w.tick(FORWARD);                                                // the press's tick, the stick held forward
    expect([w.state.x, w.state.z]).toEqual(at);
    w.tick(FORWARD);
    expect(t.peeking()).toBe(1);                                    // the popped peek's re-push asks no still test
    expect([w.state.x, w.state.z]).toEqual(at);
  });

  it('starts a peek on the move (LEAN-MOVE-r0004), never into a wall within the side ray (9.5 right, 7.8375 left)', () => {
    const polys = [floor(-100, -100, 100, 100, 0), quad([8, 0, -50, 8, 0, 50, 8, 30, 50, 8, 30, -50], 2)];
    const grid = world(polys);
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 10, 0);
    w.state.yaw = 0;                                                 // right is +x: the wall 8 away
    t.lean(1);
    w.tick(STILL);
    expect(t.pose()).toBeNull();
    t.lean(-1);                                                      // left is clear
    w.tick(FORWARD);
    // LEAN-WHILE-MOVING (LATER 1617): the press peeks with the stick held (measured on the original, capture
    // LEAN-MOVE-r0004 5cabfa5a, not yet capture-scored; no stick test on the start, r0001 FUN_005b4340
    // D:L469321-469400, a reading). Was: "moving: no peek".
    expect(t.pose()?.clip).toBe('seal_stand2llean');
    expect(Math.hypot(w.state.vx, w.state.vz)).toBe(0);
  });

  it("L50: no peek starts while reloading, still or moving; the held lean peeks the tick the reload lets go (LEAN_RELOAD_GATE_READING)", () => {
    // r0004 CSealCtrl::PreTick FUN_0059a6e0 writes the lean request +0x375 only while IsReloading (r0004 0x5ad790, r0001
    // FUN_005a7ab0) answers 0 (D4:L494382-494385, D4:L494396-494399; r0001 D:L453445 / D:L453456 has no gate). Reading +
    // measured on one console (a PC run, LEAN-RELOAD-r0004: no lean in 19 of 19 reload rounds, still and moving; the
    // lean one clock step after the reload's end, the key held), pending review; not capture-scored.
    expect(LEAN_RELOAD_GATE_READING).toBe('start refused');
    for (const input of [STILL, FORWARD]) {
      const { grid, polys } = plain();
      const w = new Walker(grid);
      const t = new Traversal(grid, polys);
      w.driver = t;
      w.place(0, 10, 0);
      let reloading = true;
      w.reloading = () => reloading;                                // the kit's IsReloading, the page's or the room's
      for (let i = 0; i < 10; i++) w.tick(input);                   // the walk under way (FORWARD) or still
      t.lean(1);
      for (let i = 0; i < 30; i++) {
        w.tick(input);
        expect(t.peeking()).toBe(0);                                // the request stays 2: no peek
        expect(t.pose()).toBeNull();
        if (input === FORWARD) expect(Math.hypot(w.state.vx, w.state.vz)).toBeGreaterThan(0);   // the walk goes on
      }
      reloading = false;                                            // the reload's end
      w.tick(input);                                                // the next read of the held key peeks
      expect(t.peeking()).toBe(1);
      expect(t.pose()?.clip).toBe('seal_stand2rlean');
      expect(Math.hypot(w.state.vx, w.state.vz)).toBe(0);           // and the walk stops, as LEAN-MOVE's
    }
  });

  it('L50: a peek already held is KEPT when a reload starts over it, still and crouched (LEAN_RELOAD_GATE_READING gates the start only; PEEK_HOLD_CONTINUES_READING)', () => {
    // The M4A1's R, turned by HS-059 part 1 only in its reason: r0004's 0.01 s ReloadDelay is spent in R's own frame (R at
    // D4:L494403-494407, the countdown at D4:L518305-518325), so the reload's clip covers the lean before the next PreTick
    // and FUN_005829f0 (D4:L480974-480991), which pops a lean-topped stack only, pops nothing: `Walker.kitTimer` never
    // answers. The timer's drop: `leanKitTimerDrop.test.ts`. Reading, pending review; research 86 s7.2.
    expect(LEAN_RELOAD_GATE_READING).toBe('start refused');
    expect(PEEK_HOLD_CONTINUES_READING).toBe('until the kit timer');
    for (const crouched of [false, true]) {
      const { grid, polys } = plain();
      const w = new Walker(grid);
      const t = new Traversal(grid, polys);
      w.driver = t;
      w.place(0, 10, 0);
      if (crouched) { w.stance = 'crouch'; for (let i = 0; i < 60; i++) w.tick(STILL); expect(w.posture).toBe('crouch'); }
      let reloading = false;
      w.reloading = () => reloading;
      t.lean(1);
      w.tick(STILL);
      expect(t.peeking()).toBe(1);
      reloading = true;                                             // R pressed mid-peek
      for (let i = 0; i < 30; i++) { w.tick(STILL); expect(t.peeking(), `tick ${i}`).toBe(1); }   // RED on the fold's head: dropped
      reloading = false;
      w.tick(STILL);
      expect(t.peeking()).toBe(1);
    }
  });

  it('a peek already held ends when a turn puts the side ray into a wall', () => {
    const polys = [floor(-100, -100, 100, 100, 0), quad([8, 0, -50, 8, 0, 50, 8, 30, 50, 8, 30, -50], 2)];
    const grid = world(polys);
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 10, 0);
    w.state.yaw = 180;                                               // right is -x, away from the wall at x = 8
    t.lean(1);
    w.tick(STILL);
    expect(t.peeking()).toBe(1);
    w.state.yaw = 0;                                                 // right is +x, the ray meets the wall
    w.tick(STILL);
    expect(t.peeking()).toBe(0);
  });
});

describe('the water (research 86 section 5)', () => {
  /** The bed at 0, a water surface (material 11) over it at `depth`, x in -50..50. */
  const pool = (depth: number): { grid: Grid; polys: WorldPoly[] } => {
    const water = { ...floor(-50, -50, 50, 50, depth), material: 11 };
    const polys = [floor(-100, -100, 100, 100, 0), water];
    return { grid: world(polys), polys };
  };

  it('wades on the bed, the stick at clamp(1 - 0.05 depth, 0.75, 1), and stands the SEAL up in deep water', () => {
    const { grid, polys } = pool(6);
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    const events: TraversalEvent[] = [];
    t.on((e) => events.push(e));
    expect(w.place(0, 20, 0)).toBe(true);
    expect(w.state.y).toBe(0);                                       // the water is no floor
    w.state.yaw = 90;
    for (let i = 0; i < 60; i++) w.tick(FORWARD);
    expect(t.depth()).toBeCloseTo(6, 6);
    expect(events[0]).toEqual({ type: 'waterEnter', depth: 6 });
    expect(t.stickFactor(w)).toBeCloseTo(0.75, 6);                   // 1 - 0.3 = 0.7, floored at 0.75
    expect(Math.hypot(w.state.vx, w.state.vz)).toBeCloseTo(65 * 0.75, 1);
    w.stance = 'prone';
    w.tick(STILL);
    expect(w.stance).toBe('crouch');                                 // prone only to 2 deep
    const shallow = pool(1);
    const v = new Walker(shallow.grid);
    const u = new Traversal(shallow.grid, shallow.polys);
    v.driver = u;
    v.place(0, 20, 0);
    v.tick(STILL);
    expect(u.stickFactor(v)).toBeCloseTo(0.95, 6);
  });
});

describe('the stance press in water, as FUN_00581660 / FUN_00581990 take it (issue #22)', () => {
  const pool = (depth: number): { w: Walker; t: Traversal } => {
    const water = { ...floor(-50, -50, 50, 50, depth), material: 11 };
    const polys = [floor(-100, -100, 100, 100, 0), water];
    const grid = world(polys);
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    expect(w.place(0, 20, 0)).toBe(true);
    for (let i = 0; i < 60; i++) w.tick(STILL);
    return { w, t };
  };

  it('over 2 deep, a prone press crouches -- no prone clip, no root motion -- from crouch it changes nothing', () => {
    const { w } = pool(5);
    w.changeStance('prone');
    expect(w.stance).toBe('crouch');                                  // FUN_00581660 -> FUN_00581990 from stand
    expect(w.action?.name).toBe('standToCrouch');
    for (let i = 0; i < 120; i++) w.tick(STILL);
    const at = [w.state.x, w.state.z];
    w.changeStance('prone');                                          // crouched: FUN_00581990 finds stance 1, nothing
    expect(w.stance).toBe('crouch');
    expect(w.action).toBeNull();
    for (let i = 0; i < 360; i++) w.tick(STILL);
    expect([w.state.x, w.state.z]).toEqual(at);
  });

  it('over 8.5 deep, a prone or a crouch press stands (FUN_00581990 -> FUN_00581c10); 2 deep or less, prone as ever', () => {
    const deep = pool(9).w;
    deep.changeStance('crouch');
    expect(deep.stance).toBe('stand');
    expect(deep.action).toBeNull();
    deep.changeStance('prone');
    expect(deep.stance).toBe('stand');
    expect(deep.action).toBeNull();
    const shallow = pool(2).w;
    shallow.changeStance('prone');
    expect(shallow.stance).toBe('prone');
    expect(shallow.action?.name).toBe('standToProne');
  });
});

// LATER 434 (LATER 414's review, F4; research 87 1.13): deep water raises the stance word's bit where the original's
// per-frame states do -- prone over 2 deep (`FUN_005845c0` D:L443869: `+0x374` = 1, `+0x105f` bit 0, then
// `FUN_00581990`) and crouched over 8.5 deep (`FUN_00584c60` D:L444087). The press's water (`FUN_00581660` D:L442472,
// `FUN_00581990` D:L442580) is reached only after `FUN_00552ec0` accepts, which it refuses for a local SEAL: LATER 492.
describe('LATER 434: deep water raises the stance word one-time bit', () => {
  const pool = (depth: number): Walker => {
    const water = { ...floor(-50, -50, 50, 50, depth), material: 11 };
    const polys = [floor(-100, -100, 100, 100, 0), water];
    const grid = world(polys);
    const w = new Walker(grid);
    w.driver = new Traversal(grid, polys);
    expect(w.place(0, 20, 0)).toBe(true);
    for (let i = 0; i < 60; i++) w.tick(STILL);
    w.takeStanceTaken();
    return w;
  };

  it('prone over 2 deep: the tick that crouches the SEAL raises it (FUN_005845c0 D:L443869)', () => {
    const w = pool(5);
    w.stance = 'prone';
    expect(w.takeStanceTaken()).toBe(false);                          // the setter alone raises nothing
    w.tick(STILL);
    expect(w.stance).toBe('crouch');
    expect(w.takeStanceTaken()).toBe(true);
  });

  it('crouched over 8.5 deep: the tick that stands the SEAL raises it (FUN_00584c60 D:L444087)', () => {
    const w = pool(9);
    w.stance = 'crouch';
    expect(w.takeStanceTaken()).toBe(false);
    w.tick(STILL);
    expect(w.stance).toBe('stand');
    expect(w.takeStanceTaken()).toBe(true);
  });
});

// LATER 434, part 2 (research 87 1.13, §16): the four remaining setters, each read at the source with no port path it can
// be laid on yet -- named, never silent.
describe('LATER 434: the stance word bit at the setters the port has no path for (named)', () => {
  it('PICKUP BODY (FUN_00579a30 D:L438417, LATER 494), the crouch-move fallback (FUN_00584c60 D:L444287), the dive request (D:L418879: never the player)', () => {
    expect(STANCE_WORD_ACTION_CROUCH_READING).toBe('not raised: PICKUP BODY unported (LATER 494)');
    expect(STANCE_WORD_CROUCH_FALLBACK_READING).toBe('not raised: the clip is always held');
    expect(STANCE_WORD_DIVE_REQUEST_READING).toBe("never the player's: CSealCtrl's +0x30 answers 0");
  });
});

// LATER 434's review (434b, F1(b)): the prone crawl handler `FUN_00583500` over 1.5 deep crouches the SEAL with its word
// (D:L443490) on the frames `FUN_00586f00` answers 0 -- whenever the lateral move axis (`actor+0x244`, `cutStick.right`)
// is past 0.03 (D:L445057-445059; `FUN_0052eb60`'s 0.03, 0x3f3428).
describe('LATER 434: the prone crawl over 1.5 deep crouches the SEAL with its word (FUN_00583500 D:L443490)', () => {
  const pool = (depth: number): Walker => {
    const water = { ...floor(-50, -50, 50, 50, depth), material: 11 };
    const polys = [floor(-100, -100, 100, 100, 0), water];
    const grid = world(polys);
    const w = new Walker(grid);
    w.driver = new Traversal(grid, polys);
    expect(w.place(0, 20, 0)).toBe(true);
    for (let i = 0; i < 60; i++) w.tick(STILL);
    w.stance = 'prone';
    w.takeStanceTaken();
    return w;
  };

  it('1.75 deep, the lateral axis pushed: the tick crouches the SEAL and raises the bit', () => {
    const w = pool(1.75);
    w.tick({ forward: 0, right: 1, boost: false });
    expect(w.stance).toBe('crouch');
    expect(w.takeStanceTaken()).toBe(true);
  });

  it("1.75 deep, the stick idle: still prone, no bit (FUN_00586f00's magnitude within 0.03 answers 1)", () => {
    const w = pool(1.75);
    w.tick(STILL);
    expect(w.stance).toBe('prone');
    expect(w.takeStanceTaken()).toBe(false);
  });

  // 434b's re-look (F1): every branch of FUN_00586f00 answers 0 for a forward or back push past its band
  // (D:L445057-445085): forward >= 0.03 + turn^2 x 0.27, or <= -(0.045 + turn^2 x 0.455); the turn axis is +0x23c.
  it('1.75 deep, pushed straight forward: crouched with the bit; pushed back: crouched', () => {
    const a = pool(1.75);
    a.tick({ forward: 1, right: 0, boost: false });
    expect(a.stance).toBe('crouch');
    expect(a.takeStanceTaken()).toBe(true);
    const b = pool(1.75);
    b.tick({ forward: -1, right: 0, boost: false });
    expect(b.stance).toBe('crouch');
  });

  it('1.75 deep, turning only: still prone, no bit (the band answers 1 with no forward push)', () => {
    const w = pool(1.75);
    w.turn = SEAL_TUNING.turnMaxRate;
    w.tick(STILL);
    expect(w.stance).toBe('prone');
    expect(w.takeStanceTaken()).toBe(false);
  });

  // 434b's second re-look: the ground states keep `+0x105e` 0x08 (the last ground frame crawled or moved: the prone crawl
  // D:L443902-443903, the crouch and stand moves D:L444167-444168, D:L444190-444191, D:L444887-444888) and 0x10 (it
  // turned, D:L443930-443931), both cleared idle (D:L443967-443968); under 0x08 `FUN_00586f00` answers 0 for any
  // |forward| past 0.03, not the band.
  it('crawled forward 1.2 deep (0x08), then 1.75 deep with forward 0.2 at a full turn: crouched with the bit', () => {
    const shallow = { ...floor(-50, -50, 0, 50, 1.2), material: 11 };
    const deep = { ...floor(0, -50, 50, 50, 1.75), material: 11 };
    const polys = [floor(-100, -100, 100, 100, 0), shallow, deep];
    const grid = world(polys);
    const w = new Walker(grid);
    w.driver = new Traversal(grid, polys);
    expect(w.place(-25, 20, 0)).toBe(true);
    for (let i = 0; i < 30; i++) w.tick(STILL);
    w.stance = 'prone';
    w.takeStanceTaken();
    for (let i = 0; i < 30; i++) w.tick({ forward: 1, right: 0, boost: false });
    expect(w.stance).toBe('prone');                                    // 1.2 deep: the crawl, no demotion
    w.state.x = 25;                                                    // into the 1.75-deep pool, the memory kept
    w.turn = SEAL_TUNING.turnMaxRate;
    w.tick({ forward: 0.2, right: 0, boost: false });
    expect(w.stance).toBe('crouch');
    expect(w.takeStanceTaken()).toBe(true);
  });

  // 434b's third re-look: the crouch (`FUN_00584c60`) and stand (`FUN_00586570`) states write the memory as the prone
  // state does -- 0x08 on a moving frame (D:L444142-444143; D:L444887-444888, 444914-444915, 444939-444940), 0x10 on a
  // turn past 0.025 (D:L444231-444232; `FUN_00586050` D:L444696-444697), cleared idle (D:L444322-444323; `FUN_00586240`
  // D:L444783-444788).
  const standing = (depth: number): Walker => {
    const water = { ...floor(-50, -50, 50, 50, depth), material: 11 };
    const polys = [floor(-100, -100, 100, 100, 0), water];
    const grid = world(polys);
    const w = new Walker(grid);
    w.driver = new Traversal(grid, polys);
    expect(w.place(0, 20, 0)).toBe(true);
    for (let i = 0; i < 60; i++) w.tick(STILL);
    return w;
  };

  it('stood 1.75 deep, walked, released one frame (idle clears), then prone with forward 0.2 at a full turn: prone', () => {
    const w = standing(1.75);
    for (let i = 0; i < 5; i++) w.tick({ forward: 1, right: 0, boost: false });
    w.tick(STILL);                                                     // the stand state's idle: 0x08 and 0x10 cleared
    w.stance = 'prone';
    w.takeStanceTaken();
    w.turn = SEAL_TUNING.turnMaxRate;
    w.tick({ forward: 0.2, right: 0, boost: false });
    expect(w.stance).toBe('prone');                                    // the band: 0.2 short of 0.3 at a full turn
  });

  it('crouched 1.75 deep, walked, turned in place one frame (0x10), then prone with forward 0.2 at a full turn: prone', () => {
    const w = standing(1.75);
    w.stance = 'crouch';
    w.takeStanceTaken();
    for (let i = 0; i < 5; i++) w.tick({ forward: 1, right: 0, boost: false });
    w.turn = SEAL_TUNING.turnMaxRate;
    w.tick(STILL);                                                     // the crouch state's turn: 0x10 set, 0x08 cleared
    w.stance = 'prone';
    w.takeStanceTaken();
    w.turn = SEAL_TUNING.turnMaxRate;
    w.tick({ forward: 0.2, right: 0, boost: false });
    expect(w.stance).toBe('prone');
  });

  it('a fresh prone SEAL 1.75 deep at a full turn: forward 0.2 stays prone (the band, no memory), 0.4 crouches', () => {
    const a = pool(1.75);
    a.turn = SEAL_TUNING.turnMaxRate;
    a.tick({ forward: 0.2, right: 0, boost: false });
    expect(a.stance).toBe('prone');
    const b = pool(1.75);
    b.turn = SEAL_TUNING.turnMaxRate;
    b.tick({ forward: 0.4, right: 0, boost: false });
    expect(b.stance).toBe('crouch');
  });

  it("434b's re-look (F2): the prone state never asks the water's stick clamp (FUN_005b56c0): factor 1 at 1.0 deep", () => {
    const water = { ...floor(-50, -50, 50, 50, 1), material: 11 };
    const polys = [floor(-100, -100, 100, 100, 0), water];
    const grid = world(polys);
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    expect(w.place(0, 20, 0)).toBe(true);
    for (let i = 0; i < 30; i++) w.tick(STILL);
    w.stance = 'prone';
    w.tick(STILL);
    expect(t.stickFactor(w)).toBe(1);
  });
});

/**
 * Issue #22's three spawns: each is under water (5.3, 3.8 and 4.3 deep) on ground under 20 degrees, not a steep slope.
 * The maps are read from the served tree `npm run extract-maps` fills (`public/maps/RUN`), not the fixtures' three.
 */
const SERVED = resolve(FIXTURES, '../public/maps');
const WATER_SPAWNS = [['MP62', 'ENOWAPI'], ['MP64', 'SHADOW FALLS'], ['MP71', 'FISH HOOK']] as const;
for (const [m, name] of WATER_SPAWNS) {
  const there = existsSync(resolve(SERVED, `RUN/${m}.ZDB`));
  describe.skipIf(!there)(`${name}'s spawn A in the water (issue #22)${there ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
    it('a prone press crouches there and the SEAL stays put with no input', async () => {
      const map = await loadMap(new FsAssetSource(SERVED), `RUN/${m}.ZDB`);
      const grid = groundGrid(map.ground!);
      const w = new Walker(grid);
      const t = new Traversal(grid, groundPolygons(map.ground!));
      w.driver = t;
      if (PACK) { const sim = simClipsFromBytes(PACK, fixture('RUN/READERC.ZAR')); t.setClips(sim.clips, sim.table); w.actionRoots = sim.roots; }
      const stand = map.stand!;
      expect(w.place(stand.position[0], stand.floor! + 15.4, stand.position[2])).toBe(true);
      for (let i = 0; i < 60; i++) w.tick(STILL);
      expect(t.depth()).toBeGreaterThan(2);
      expect(t.depth()).toBeLessThan(8.5);
      const at = [w.state.x, w.state.z];
      w.changeStance('crouch');
      for (let i = 0; i < 90; i++) w.tick(STILL);
      const crouched = [w.state.x, w.state.z];
      w.changeStance('prone');                                        // the hold of C, or setStance('prone')
      expect(w.stance).toBe('crouch');
      expect(w.action).toBeNull();
      for (let i = 0; i < 360; i++) w.tick(STILL);                    // 6 s, no input
      expect([w.state.x, w.state.z]).toEqual(crouched);
      expect(Math.hypot(w.state.x - at[0]!, w.state.z - at[1]!)).toBeLessThan(3);   // the crouch clip's own root only
    });
  });
}

// ---- round 3: the head's "180" and slide, the hang's let-go (research 86 sections 2.4, 3.7) --------------------------

describe('the ladder head, as the game plays it (research 86 section 2.4)', () => {
  it('turns with "180" (0.883 s, by code) before the reversed climb-off when the SEAL faces the ladder from the deck', () => {
    const { grid, polys } = ladderWorld();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 60, -20); w.state.yaw = 180;                          // on the deck, walking toward the ladder (+z)
    pressLadder(w, t, FORWARD);                                       // LC-1: the head's CLIMB, on the press
    expect(t.state().kind).toBe('turn180');
    expect(t.pose()?.holdRootTurn).toBe(true);
    const ticks = run(w, STILL, () => t.state().kind !== 'turn180', 200);
    expect(ticks * TICK).toBeCloseTo(0.95 * (27 / 28) ** 2, 1);      // FUN_0028c4f0 on seal_180's 28 keys
    expect(((w.state.yaw % 360) + 360) % 360).toBeCloseTo(0, 6);     // facing the climb-off's way
    expect(t.state().kind).toBe('ladderMountTop');
    // Backing onto it needs no turn.
    const v = new Walker(grid), u = new Traversal(grid, polys);
    v.driver = u;
    v.place(0, 60, -20); v.state.yaw = 0;
    pressLadder(v, u, BACK);
    expect(u.state().kind).toBe('ladderMountTop');
  });

  it('slides from the head with the action held in the reversed climb-off\'s last 0.2 (FUN_00582540)', () => {
    const { grid, polys } = ladderWorld();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 60, -20); w.state.yaw = 0;
    pressLadder(w, t, BACK);
    run(w, BACK, () => t.state().kind === 'ladderMountTop', 400);
    t.holdAction(true);
    run(w, STILL, () => t.state().kind !== 'ladderMountTop', 400);
    expect(t.state().kind).toBe('ladderSlide');                     // straight into "Ladderslide", no "Ladder -> slide"
    expect(w.state.z).toBeCloseTo(0.2 + LADDER_STANDOFF, 6);
    run(w, STILL, () => t.state().kind === 'none', 800);
    expect(w.state.y).toBe(0);
  });
});

describe('the hang, as the game plays it (research 86 section 3.7)', () => {
  const hanging = (): { w: Walker; t: Traversal; events: TraversalEvent[] } => {
    const { grid, polys } = climbWorld(30, 1);
    const k = climber(polys, grid);
    if (PACK) k.t.setClips(PACK_CLIPS(), null);                    // the disc's own clips: the push's real rise
    run(k.w, FORWARD, () => k.t.climbPrompt() !== null, 120);
    k.t.action();
    run(k.w, STILL, () => k.t.state().kind === 'hang', 400);
    return k;
  };

  it('holds with the stick at rest, and lets go on the stick back: the push off the wall, then the walk\'s fall', () => {
    const { w, t, events } = hanging();
    for (let i = 0; i < 120; i++) w.tick(STILL);
    expect(t.state().kind).toBe('hang');                            // no timer
    const z0 = w.state.z, y0 = w.state.y;
    w.tick(BACK);
    expect(t.state().kind).toBe('hangDown');
    run(w, STILL, () => t.state().kind !== 'hangDown', 200);
    expect(t.state().kind).toBe('hangDropFall');
    expect(w.state.z).toBeGreaterThan(z0);                          // pushed back from the wall
    if (PACK) expect(w.state.y).toBeGreaterThan(y0);                // the push rises (the root 18.82 up to 21.3)
    expect(w.airborne).toBe(true);
    expect(t.pose()?.clip).toBe('seal_hang_jumpdown');
    run(w, STILL, () => !w.airborne, 400);
    expect(w.state.y).toBe(0);
    expect(events.map((e) => e.type)).toContain('climbEnd');
  });

  // C4 (LATER 2652 [c]; research 151 s10.8): the hang's jump-down is NOT flagged -- HANGDROP-PC1 (a capture of the
  // original, one machine, x3) read the +0x1061 byte 0x04 on every frame of the drop. The drop lands on its contact
  // frame, as on the base (69.42 u/s here with the disc's clips; the capture-scored case at MP8 is hangDropPc1.devdisc).
  it('the hang\'s jump-down off a 30 u wall falls UNFLAGGED: no frame-K lift, landing on its contact frame (69.42 with the disc\'s clips)', () => {
    const { w, t } = hanging();
    for (let i = 0; i < 60; i++) w.tick(STILL);
    w.tick(BACK);
    expect(t.state().kind).toBe('hangDown');
    let lifted = false, dropped = false;
    for (let i = 0; i < 400 && (w.airborne || !dropped); i++) {
      w.tick(STILL);
      if (t.state().kind === 'hangDropFall') dropped = true;
      if (dropped && w.airborne && Math.abs(w.state.y) < 1e-9) lifted = true;
    }
    expect(w.airborne).toBe(false);
    expect(lifted, 'no frame-K lift: the jump-down pushes no flagged fall').toBe(false);
    if (PACK) expect(w.landing!.speed).toBeCloseTo(69.42, 1);
  });

  // The flinch pops (`flinchPop`: a hit popping the jump-down in its push, or Stand -> Hang) ARE flagged: the pop rewrites
  // the state word from a play (`+0x174` written from a play only at a pop, `FUN_0028da00` D:L135104; research 230), so
  // the state leaves the hang's 4 and the airborne step runs; the flinch in the air is then pushed its `Jump fall` with
  // the flag (`FUN_0057e050` D:L440726-440727).
  it('a flinch popping the hang\'s jump-down in its push falls FLAGGED: lifted on frame K, landing a frame later at the contact speed + g dt', () => {
    const { w, t } = hanging();
    for (let i = 0; i < 60; i++) w.tick(STILL);
    w.tick(BACK);
    expect(t.state().kind).toBe('hangDown');
    expect(t.flinchPop(w), 'the push popped').toBe(true);
    let liftSpeed: number | null = null;
    for (let i = 0; i < 400 && w.airborne; i++) {
      w.tick(STILL);
      if (w.airborne && Math.abs(w.state.y) < 1e-9 && liftSpeed === null) liftSpeed = -w.state.vy;
    }
    expect(w.airborne).toBe(false);
    expect(liftSpeed, 'frame K: on the floor, still airborne').not.toBeNull();
    expect(w.landing!.speed).toBeCloseTo(liftSpeed! + SEAL_TUNING.gravity * GAME_FRAME_DT, 6);
  });

  // The second reader of C113 (a later item): a flinch popping the jump-down in its FALL is the same pop -- the one-shot
  // 0x24 stays on top through the drop (HANGDROP-PC1: f1-f35), the hit pops it, and with nothing listed left on top the
  // airborne branch pushes `Jump fall` with the flag for the living body (D:L466816-466828, D:L466956-466970 -> D:L440726-
  // 440728), as it does for the push's pop above. *Was*: the falling phase's pop flagged nothing.
  it('a flinch popping the hang\'s jump-down in its FALL falls FLAGGED too: lifted on frame K, landing a frame later at the contact speed + g dt', () => {
    const { w, t } = hanging();
    for (let i = 0; i < 60; i++) w.tick(STILL);
    w.tick(BACK);
    run(w, STILL, () => t.state().kind === 'hangDropFall', 200);
    expect(t.state().kind).toBe('hangDropFall');
    expect(w.airborne).toBe(true);
    expect(t.flinchPop(w), 'the fall\'s jump-down popped').toBe(true);
    let liftSpeed: number | null = null;
    for (let i = 0; i < 400 && w.airborne; i++) {
      w.tick(STILL);
      if (w.airborne && Math.abs(w.state.y) < 1e-9 && liftSpeed === null) liftSpeed = -w.state.vy;
    }
    expect(w.airborne).toBe(false);
    expect(liftSpeed, 'frame K: on the floor, still airborne').not.toBeNull();
    expect(w.landing!.speed).toBeCloseTo(liftSpeed! + SEAL_TUNING.gravity * GAME_FRAME_DT, 6);
  });

  // The blind reader of 970419aec1 (F1, fix before landing): the fall-phase pop's flagged push takes `FUN_0059b870`'s step
  // on its own frame (D:L456611-456612): the jump-down's posed root at the pop less the fall clip's -- unread, and on the
  // disc's clip possibly several units (research 151 s5). Named `FALL_FLINCH_POP_POSE_STEP_PLACEHOLDER`; pinned here as
  // fallFlagEntries pins (3): the frame that raises the flag adds exactly the name to the frames' fall, no other frame.
  it('the fall-phase pop\'s flagged push adds exactly FALL_FLINCH_POP_POSE_STEP_PLACEHOLDER to the frames\' fall, on the frame it raises the flag', () => {
    expect(FALL_FLINCH_POP_POSE_STEP_PLACEHOLDER).toBe(0);
    const { w, t } = hanging();
    for (let i = 0; i < 60; i++) w.tick(STILL);
    w.tick(BACK);
    run(w, STILL, () => t.state().kind === 'hangDropFall', 200);
    expect(t.flinchPop(w)).toBe(true);
    const peek = w as unknown as { airFrameEnded_: boolean; fleFlag_: boolean; landPending_: boolean };
    let y = w.state.y, was = peek.fleFlag_, raised = 0;
    for (let i = 0; i < 400 && w.airborne; i++) {
      w.tick(STILL);
      if (!w.airborne || !peek.airFrameEnded_ || peek.landPending_) { y = w.state.y; was = peek.fleFlag_; continue; }
      const extra = w.state.y - y - w.state.vy * GAME_FRAME_DT;
      if (peek.fleFlag_ && !was) { raised++; expect(extra, 'the raising frame: the named step').toBeCloseTo(FALL_FLINCH_POP_POSE_STEP_PLACEHOLDER, 9); }
      else expect(extra, `tick ${i}: the frames' fall alone`).toBeCloseTo(0, 9);
      y = w.state.y; was = peek.fleFlag_;
    }
    expect(raised, 'the pop raised the flag once').toBe(1);
  });

  // HANG-DROP-RISE (a player report, 2026-11-24: letting go of a hang lifts the body over the ledge before it drops;
  // `HANG_DROP_ROOT_READING`): the drawn root -- the feet plus the move's root over them -- rises by the feet's rise alone,
  // the clip root's own (18.82 up to 21.3), and never stands higher over the feet than the hang held it.
  it('RED: letting go, the drawn root rises no more than the feet do -- not to the clip\'s own height over the raised feet', () => {
    const { w, t } = hanging();
    for (let i = 0; i < 60; i++) w.tick(STILL);
    const y0 = w.state.y, root0 = t.pose()!.rootY!;
    expect(Number.isFinite(root0)).toBe(true);
    w.tick(BACK);
    let peak = 0, feet = 0, falls = 0;
    for (let i = 0; i < 400 && t.state().kind !== 'none'; i++) {
      const kind = t.state().kind, r = t.pose()?.rootY ?? null;
      expect(r, `${kind}: the move draws its own root`).not.toBeNull();   // today: null through the fall (the clip's own)
      peak = Math.max(peak, w.state.y + r! - (y0 + root0));
      feet = Math.max(feet, w.state.y - y0);
      if (kind === 'hangDropFall') { falls++; expect(r!).toBeLessThanOrEqual(root0 + 1e-6); }
      w.tick(STILL);
    }
    expect(falls).toBeGreaterThan(0);
    expect(peak).toBeLessThanOrEqual(feet + 1e-6);                  // was: 12.32 over the feet's 2.43 (the disc's clips)
    if (PACK) { expect(feet).toBeGreaterThan(2); expect(feet).toBeLessThan(3); }   // the clip root's rise, 2.43
    expect(HANG_DROP_ROOT_READING).toBe("the push's rise to the feet; the root no higher over them than the hang held it");
  });

  // HANG-ROOT-11487 (LATER 1631; reading, pending review; the r0004 half an Opus read, Fable re-read owed): every frame
  // of a hang draws the root 11.487 over the feet. `FUN_0059afd0` (r0004 `FUN_005a0af0`) caps the root of a forward
  // play whose motion carries UseVelY at 11.487 (0x4137cac0; D:L456455-456456, D4:L497462-497485); "Hang" (0x22) meets
  // no exit and `seal_hang`'s own root is 18.285 (the disc's clips), so the hang sits at 11.487 throughout (D:L456356,
  // D:L456390-456400).
  it('RED: hanging, every frame draws the root 11.487 over the feet (the original\'s cap on the hang clip\'s own root)', () => {
    const { w, t } = hanging();
    for (let i = 0; i < 60; i++) {
      expect(t.state().kind).toBe('hang');
      expect(t.pose()!.rootY!, `hang frame ${i}`).toBeCloseTo(11.487, 3);   // was: 11.35 at 30 u (the port's own measure)
      w.tick(STILL);
    }
    expect(HANG_ROOT_CAP_READING).toBe(11.48699951171875);
  });

  // LATER 1631's review (F1, F3): the cap moves the FEET, not the drawn body -- "Stand -> Hang" ends its root where the
  // clip and the steer put the hands on the lip, and the hang draws 11.487 over feet that far under it, at every ledge
  // height in the hang's band, uncut and cut. The world's root in the hang is the pre-1631 one (`h - 11.708` with these
  // clips: the port's own lift, unchanged); was: the feet at the port's split, the cap stepping the body by -1.4 to +0.9.
  for (const h of [29, 30, 31, 32]) {
    for (const cut of [false, true]) {
      it.skipIf(!PACK)(`LATER 1631: a ${h} u ledge${cut ? ', the climb cut by the stick' : ''} -- the world's root continuous into the hang, 11.487 over the feet there`, () => {
        const { grid, polys } = climbWorld(h, 1);
        const k = climber(polys, grid);
        k.t.setClips(PACK_CLIPS(), null);
        run(k.w, FORWARD, () => k.t.climbPrompt() !== null, 120);
        expect(k.t.climbPrompt()?.kind).toBe('high');
        k.t.action();
        run(k.w, STILL, () => k.t.state().kind === 'climb', 120);
        const input: WalkInput = cut ? { forward: 0, right: 1, boost: false } : STILL;
        let prev: number | null = null, step = 0, revealed = false;
        for (let i = 0; i < 400 && k.t.state().kind !== 'hang'; i++) {
          const r = k.t.pose()?.rootY;
          if (r !== undefined && r !== null) {
            const world = k.w.state.y + r;
            if (prev !== null) step = Math.max(step, Math.abs(world - prev));
            prev = world;
          }
          k.w.tick(input);
        }
        expect(k.t.state().kind).toBe('hang');
        revealed = true;
        const atReveal = k.w.state.y + k.t.pose()!.rootY!;
        expect(Math.abs(atReveal - prev!), `${h} u: the reveal's step against the climb's own largest (${step.toFixed(3)})`).toBeLessThanOrEqual(step + 1e-6);
        expect(Math.abs(atReveal - prev!), `${h} u: the reveal's step, absolute (was 0.148 at a 30 u cut, 1.40 at 32 u)`).toBeLessThan(1e-3);
        expect(k.t.pose()!.rootY!).toBeCloseTo(HANG_ROOT_CAP_READING, 6);
        if (!cut) expect(atReveal, `${h} u: the hang's world root, the hands on the lip`).toBeCloseTo(h - 11.708, 2);
        for (let i = 0; i < 30; i++) {
          k.w.tick(STILL);
          expect(k.w.state.y + k.t.pose()!.rootY!).toBeCloseTo(atReveal, 6);   // held
        }
        expect(revealed).toBe(true);
      });
    }
  }

  // The jump latch lets go (r0004 D4:L456828-456831); the hang's tick reads no stance (`FUN_00589990` D4:L484444-484497,
  // HS-093). Was: let go on a crouch, climbed on a stand.
  it('lets go on the jump; hangs on under a crouch and a stand', () => {
    const a = hanging();
    expect(a.t.jump(a.w)).toBe(true);
    a.w.tick(STILL);
    expect(['hangDown', 'hangDropFall']).toContain(a.t.state().kind);
    const b = hanging();
    expect(b.t.stanceButton(b.w, 'crouch')).toBe(true);
    for (let i = 0; i < 30; i++) b.w.tick(STILL);
    expect(b.t.state().kind).toBe('hang');
    const c = hanging();
    expect(c.t.stanceButton(c.w, 'stand')).toBe(true);
    for (let i = 0; i < 30; i++) c.w.tick(STILL);
    expect(c.t.state().kind).toBe('hang');
  });
});

describe('the climb, as the game weighs it (research 86 section 3.3)', () => {
  it('plays the crate and the medium as one play between 12 and 26.5, the crate at 1 - (h - 12) / 14.5', () => {
    const { grid, polys } = climbWorld(18, 1);
    const { w, t } = climber(polys, grid);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    t.action();
    run(w, STILL, () => t.state().kind === 'climb', 120);
    const pose = t.pose()!;
    expect(pose.clip).toBe('seal_climbcrate');
    expect(pose.blend?.clip).toBe('seal_climb_medium');
    expect(pose.blend?.weight).toBeCloseTo(1 - 6 / 14.5, 6);
    run(w, STILL, () => t.state().kind === 'none', 400);
    expect(w.state.y).toBeCloseTo(18, 6);
  });

  it('adds the contact material\'s FOOT_STEP_OFFSET to the height: 12.5 of grass is an 11.7 crate climb, not a blend', () => {
    const polys = [floor(-100, -100, 100, 100, 0), ...box(-10, -30, 10, 0, 12.5, 1).map((p) => ({ ...p, material: 4 }))];
    const grid = world(polys);
    const { w, t } = climber(polys, grid);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    t.action();
    run(w, STILL, () => t.state().kind === 'climb', 120);
    expect(t.pose()?.blend).toBeUndefined();
    expect(t.pose()?.clip).toBe('seal_climbcrate');
  });

  // The obstacle ray (`FUN_0054e430`, research 86 s3.3): at the crate's top + 0.5 it meets the plain wall standing 0.2
  // behind the ledge, and the offer weighs that wall (top 40, over the table's 32): no plan. PAR-21a F5: was titled "a
  // wall standing at the ledge's top replaces the contact, and a plain wall is not climbed" -- it never asserted the
  // stored contact, which the port does not replace (the drift below).
  it('the obstacle ray (FUN_0054e430): a plain wall standing at the ledge\'s top serves that tick\'s offer, and no climb plan is made', () => {
    const wall = quad([-10, 12, -0.2, 10, 12, -0.2, 10, 40, -0.2, -10, 40, -0.2], 2, 0, 'worldmodel/wall');
    const polys = [floor(-100, -100, 100, 100, 0), ...box(-10, -30, 10, 0, 12, 4), wall];
    const grid = world(polys);
    const { w, t } = climber(polys, grid);
    run(w, FORWARD, () => false, 60);
    expect(t.climbPrompt()).toBeNull();
    expect((t as unknown as { plan: unknown }).plan).toBeNull();
  });

  // PAR-21a F6: the ray's filter is the move solver's (D:L416775-416791, `moveHit`): a hit is refused when its material
  // is VOLUMETRIC or LIQUID (the material table's +0x3c bits 0 and 1) or its own normal's y is over max_slope (0.6428,
  // signed). A bush (BUSH_VOL, byte 42) standing at the ledge's top is refused, so the crate's own climb is offered.
  it('the obstacle ray refuses a VOLUMETRIC face at the ledge\'s top (a BUSH_VOL wall): the crate\'s climb is offered (RED on |n_y| and water only: no plan)', () => {
    const bush = { ...quad([-10, 12, -0.2, 10, 12, -0.2, 10, 40, -0.2, -10, 40, -0.2], 2, 0, 'worldmodel/bush'), material: 42 };
    const polys = [floor(-100, -100, 100, 100, 0), ...box(-10, -30, 10, 0, 12, 4), bush];
    const grid = world(polys);
    const { w, t } = climber(polys, grid);
    run(w, FORWARD, () => false, 60);
    expect(t.climbPrompt()?.kind).toBe('low');
  });

  // PAR-21a F6: a downward face behind the ledge, tilted toward the walker (normal y -0.68: under max_slope, signed, so
  // admitted -- its horizontal part 0.733 is a wall to `contactOf`), its top at 41.6: the offer weighs it, over the
  // table's 32, so no plan. Crouch-walked (the head line 12.138 under the face's foot at 12.3), so the face never stops
  // the walk. On the old filter (|n_y| 0.68 > 0.6428) it was refused and the crate offered.
  it('the obstacle ray admits a downward face behind the ledge at normal y -0.68 (signed against max_slope): no climb plan (RED on |n_y|: the crate offered)', () => {
    const ny = -0.68, nz = Math.sqrt(1 - ny * ny), len = 40;
    const z0 = -0.3 - 0.2 * (-ny / nz);                                     // at 12.5, the ray's height, z -0.3
    const [y1, z1] = [12.3 + nz * len, z0 + -ny * len];
    const lean = quad([-10, 12.3, z0, 10, 12.3, z0, 10, y1, z1, -10, y1, z1], 2, 0, 'worldmodel/overhang');
    const n = polygonNormal(lean.points)!;
    expect(n[1]).toBeCloseTo(ny, 6);
    expect(n[2]).toBeCloseTo(nz, 6);                                       // toward the walker, down
    const polys = [floor(-100, -100, 100, 100, 0), ...box(-10, -30, 10, 0, 12, 4), lean];
    const grid = world(polys);
    const { w, t } = climber(polys, grid);
    w.stance = 'crouch';
    const creep: WalkInput = { forward: 0.6, right: 0, boost: false };
    run(w, creep, () => false, 420);
    // Against the crate's face: SEGMENT-BODY (re-judged; was within 3.6, the disc's stand-off) the crouched centre's 9.43
    // (x 1.75, the body-frame z under 0 crouched) plus the move.
    expect(w.state.z).toBeLessThan(1.1 * 1.4 * 3.5 * 1.75 + 0.5);
    expect(t.climbPrompt()).toBeNull();
    expect((t as unknown as { plan: unknown }).plan).toBeNull();
  });

  // DRIFT (TA.R6), research 281 line 188 (the departure item "The obstacle ray's hit is stored in the original", lines
  // 188-210) and research 86 line 294 (s3.3, "The obstacle ray"): when the
  // ray's nearest hit is steep, not VOLUMETRIC or LIQUID and on another collider (D:L416775-416792), `FUN_0054e430`
  // STORES it as the contact (`FUN_005b0d30` at D:L416793). The port uses it for that tick's offer only and keeps the
  // crate's face stored. The assertion is the original's, so the test fails today. The stored contact is read through the
  // private field, as climbFacing reads `plan`. (SEGMENT-BODY checkpoints 1-3 met the wall with the head line's muzzle
  // reach and passed it; checkpoint 4's standing head line runs along the travel, `HEAD_LINE_MUZZLE_READING`.)
  it.fails('the obstacle ray stores its wall as the contact: after a tick at the ledge the stored contact is the wall behind it, as FUN_0054e430 stores it (D:L416793) [drift: the port keeps the crate\'s face]', () => {
    const wall = quad([-10, 12, -0.2, 10, 12, -0.2, 10, 40, -0.2, -10, 40, -0.2], 2, 0, 'worldmodel/wall');
    const polys = [floor(-100, -100, 100, 100, 0), ...box(-10, -30, 10, 0, 12, 4), wall];
    const grid = world(polys);
    const { w, t } = climber(polys, grid);
    run(w, FORWARD, () => w.wallHits().length > 0, 60);                   // the crate's face met: the contact next tick
    w.tick(STILL);
    const stored = (t as unknown as { contact: ClimbContact | null }).contact;
    expect(stored?.poly.path).toBe('worldmodel/wall');
  });
});

// ---- LATER 111: the top at the hit's column (research 313 section 8.8) --------------------------------------------

/**
 * A wedge from (x0, z0) to (x1, z1) on the 0 floor, its top sloping from `lo` at x0 to `hi` at x1: its four sides of
 * `appflags` (the near side at z1), its top a polygon (too steep to stand on at 45 degrees; nothing here walks it).
 */
function wedge(x0: number, z0: number, x1: number, z1: number, lo: number, hi: number, appflags: number): WorldPoly[] {
  return [
    quad([x0, 0, z1, x1, 0, z1, x1, hi, z1, x0, lo, z1], 2, appflags),
    quad([x0, 0, z0, x1, 0, z0, x1, hi, z0, x0, lo, z0], 2, appflags),
    quad([x0, 0, z0, x0, 0, z1, x0, lo, z1, x0, lo, z0], 2, appflags),
    quad([x1, 0, z0, x1, 0, z1, x1, hi, z1, x1, hi, z0], 2, appflags),
    quad([x0, lo, z0, x1, hi, z0, x1, hi, z1, x0, lo, z1], 3),
  ];
}

/** A walker on a wedge's hull at (x, 0, 12) facing -z, its near side at z 0. */
function wedgeClimber(lo: number, hi: number, x: number): { w: Walker; t: Traversal } {
  const polys = [floor(-100, -100, 100, 100, 0), ...wedge(-10, -30, 10, 0, lo, hi, 4)];
  const grid = world(polys);
  const w = new Walker(grid);
  const t = new Traversal(grid, polys);
  w.driver = t;
  w.place(x, 10, 12);
  w.state.yaw = 0;
  return { w, t };
}

describe("LATER 111: a climb face's top at the hit's column (FUN_002dbfb0, research 313 section 8.8)", () => {
  // `FUN_002dbfb0` (D:L180183-180212) -> `FUN_002dd4d0` / `FUN_002dd690` (D:L180890-181050): the top is the highest of
  // the edges' points at the hit's projection on each (strictly inside it); on a top sloping 20 to 40 across x -10..10,
  // the column at x -5 stands 25 -- h 25, the crate/medium blend at crate weight 0.10: 'med'. The port took the
  // polygon's highest point, 40: over the table's 32, nothing.
  it("R1: walked into a top sloping 20 to 40 at the column where it stands 25, the offer is 'med' (RED: nothing, the polygon's 40)", () => {
    const { w, t } = wedgeClimber(20, 40, -5);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    expect(t.climbPrompt()?.kind ?? null).toBe('med');
  });

  // The target (`FUN_005b2620` D:L468422 -> `FUN_002dc090` -> `FUN_002dd2b0`, D:L180803-180885): the polygon's cut at the
  // hit's height, its ends -10 and 10 both 3 or more from the hit at x -5, so `FUN_005b3a60` (D:L469016-469080) leaves
  // the hit's own point; its y the column top (`FUN_005b1a10` D:L467887). The port's top edge on a sloped top is the
  // highest vertex alone: it aimed at the high corner (10, 30, 0).
  it('R2: on a top sloping 10 to 30, met at x -5, the target is the hit at the column top, about (-5, 15, 0) (RED: the high corner, (10, 30, 0))', () => {
    const { w, t } = wedgeClimber(10, 30, -5);
    run(w, FORWARD, () => t.climbPrompt() !== null, 120);
    const plan = (t as unknown as { plan: { target: number[]; kind: string } | null }).plan;
    expect(plan?.target[0]).toBeCloseTo(-5, 1);
    expect(plan?.target[1]).toBeCloseTo(15, 1);
    expect(plan?.target[2]).toBeCloseTo(0, 1);
    expect(plan?.kind).toBe('low');                                    // h 15: crate weight 0.79
  });

  // R4 (`CLIMB_COLUMN_END_READING` 'inside', the controller's call between readings): at an outside corner the walk's hit
  // is the nearest point of the face's cut, its end vertex exactly -- a column no edge spans strictly, where
  // `FUN_002dbfb0` returns 0. The original's hits are segment crossings on the polygon (`FUN_002d4cc0` D:L175906-175960,
  // research 281 s4.1), which reach that branch at almost no point; the port takes the column just inside the face.
  it('R4: a hit at a level face\'s end vertex (an outside corner) keeps the offer -- the pin of reading \'inside\'', () => {
    const polys = [floor(-100, -100, 100, 100, 0), ...box(-10, -30, 10, 0, 12, 4)];
    const grid = world(polys);
    const c = contactFromHits([{ poly: polys[1]!, line: 0, x: 10, y: 6.5, z: 0 }], 12, 3)!;
    expect(c.top).toBeCloseTo(12, 6);
    expect(planClimb(grid, c, 12, 0, 3, 0, -1)?.kind).toBe('low');
    expect(CLIMB_COLUMN_END_READING).toBe('inside');                     // 'none' would leave no top here: no plan
  });

  it("R4: a hit at a sloped face's low end vertex takes the top just inside it: 20, 'med' (RED: nothing, the polygon's 40)", () => {
    const polys = [floor(-100, -100, 100, 100, 0), ...wedge(-10, -30, 10, 0, 20, 40, 4)];
    const grid = world(polys);
    const c = contactFromHits([{ poly: polys[1]!, line: 0, x: -10, y: 6.5, z: 0 }], -12, 3)!;
    // LATER 142 (`CLIMB_EDGE_INSET_PLACEHOLDER`, research 313 section 8.10): the hit at the cut's end is taken 0.01 inside
    // the cut, so the top is the slope's there -- 20 + 0.01 x (20 / 20), not the end vertex's 20. *Was:* 20.
    expect(c.top).toBeCloseTo(20.01, 4);
    expect(planClimb(grid, c, -12, 0, 3, 0, -1)?.kind).toBe('med');
  });
});

describe('the dive (research 86 section 6.1)', () => {
  const plain = (): { grid: Grid; polys: WorldPoly[] } => { const polys = [floor(-200, -200, 200, 200, 0)]; return { grid: world(polys), polys }; };

  // DIVE-ROOT (B201; research 86 section 6.1; reading, pending review). The hidden timer (`+0xfac`, seeded from the
  // stance's root by `FUN_0057e540` D:L440911) holds 0.2 s; at the hold's end `FUN_005af930` resets its speed `+0x133c`
  // to `+0x1364` (0, D:L466797-466802) and `FUN_0059b440` adds one airborne tick of gravity (D:L456496,
  // `DIVE_ROOT_SEED_READING`); landed by `FUN_0059ad30` (D:L456314-456322), the speed then grows by dt x 98.100006 a
  // tick on the ground (D:L456552-456557, `DIVE_ROOT_FALL_READING`), and `FUN_0059b870` lowers the timer by it to 2.2
  // (D:L456590-456603). Down, the carried speed bleeds at 150 (`FUN_0054d9a0` D:L416524-416547). *Was:* the timer fell
  // from rest at the table's 235 (research 86 section 6.1's old line), down at about 0.48 s, so the dive came to rest
  // 30-100 ms early and 1-4 u short against r0004 (DIVE-CHECK, seat ac, 2026-11-03).
  const diveRig = (input: WalkInput, crouch = false, place: [number, number] = [0, 150]): { w: Walker; t: Traversal } => {
    const { grid, polys } = plain();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(place[0], 10, place[1]); w.state.yaw = 0;
    if (crouch) w.stance = 'crouch';
    run(w, input, () => false, 90);
    return { w, t };
  };
  /** The dive from where the rig stands: its speed at the press, its ticks to rest, its travel, the timer's touchdown. */
  const diveOut = (w: Walker, t: Traversal, dt = TICK, input: WalkInput = STILL): { v0: number; rest: number; travel: number; down: number; roots: number[] } => {
    const v0 = Math.hypot(w.state.vx, w.state.vz), x0 = w.state.x, z0 = w.state.z;
    expect(t.dive(w)).toBe(true);
    const timer = (): number => (t as unknown as { diving: { root: number } | null }).diving?.root ?? 0;
    let n = 0, down = -1;
    const roots: number[] = [];
    while (t.state().kind === 'dive' && n < 2000) {
      w.tick(input, dt); n++;
      roots.push(t.rootY() ?? NaN);
      if (down < 0 && timer() <= 2.2 + 1e-9) down = n * dt;
    }
    return { v0, rest: n * dt, travel: Math.hypot(w.state.x - x0, w.state.z - z0), down, roots };
  };
  /** The timer's touchdown after the hold: 9.284 (11.484 - 2.2) at the seed, gaining 98.1 a second. */
  const touchdown = (from: number): number => {
    const seed = SEAL_TUNING.gravity * GAME_FRAME_DT, g = 98.100006, h = from - 2.2;
    return 0.2 + (-seed + Math.sqrt(seed * seed + 2 * g * h)) / g;
  };

  it('DIVE-ROOT: the new constants are the reads -- 98.100006 on the ground, one airborne tick of 235 at the hold\'s end', () => {
    expect(DIVE_ROOT_FALL_READING).toBeCloseTo(98.100006, 5);
    expect(DIVE_ROOT_SEED_READING).toBeCloseTo(235 * (525 / 15734), 6);       // 7.841, one game frame of the table's 235
    expect(DIVE_END_BLEND_READING).toBe('the animator\'s own end');
  });

  it('dives from a run into prone: the timer down at the hold + its fall at the seed and 98.1 (about 0.56 s), the speed bled at 150 after (RED: 235 from rest, 0.48 s)', () => {
    const { w, t } = diveRig(FORWARD);
    const out = diveOut(w, t);
    expect(w.stance).toBe('prone');
    const that = touchdown(11.484);
    expect(that).toBeCloseTo(0.5624, 3);
    expect(out.down).toBeCloseTo(that, 1);
    expect(Math.abs(out.down - that)).toBeLessThanOrEqual(TICK + 1e-9);
    expect(Math.abs(out.rest - (that + out.v0 / 150))).toBeLessThanOrEqual(TICK + 1e-9);
    expect(out.travel).toBeCloseTo(out.v0 * that + (out.v0 * out.v0) / 300, 0);
  });

  // The press speeds are the original's on those runs, its carried `+0x1350` (`diveVel` in DIVE-CHECK's `pcsx2.csv`):
  // about 40 forward (38.7-41.8; the crouched runs 39.8) and about 34 backward (33.6-34.5). The forward runs did reach
  // the full run's 65; the speed fell to about 40 a frame or two before the dive because the run had reached the strip's
  // rise at x 992-997 (floor normal y 0.75-0.80), where the ground driver scales the stick to 0.59-0.64
  // (`FUN_00586570` -> `FUN_005b56c0`, D:L444865; review F1) -- the slope's, not the dive's: `FUN_0057e540` copies the
  // velocity as it is (`+0x38` to `+0x1350`, D:L440899-440901). The one run that dived before the rise carried 65.1.
  it('DIVE-CHECK bands (r0004, 24 runs): forward 24.7-28.8 u and backward 20.0-24.4 u, at rest 754-840 ms (RED: short and early)', () => {
    const fwd = diveRig(FORWARD);
    fwd.w.state.vx = 0; fwd.w.state.vz = -40;
    const f = diveOut(fwd.w, fwd.t);
    const bwd = diveRig(BACK, false, [0, -150]);
    bwd.w.state.vx = 0; bwd.w.state.vz = 34;
    const b = diveOut(bwd.w, bwd.t);
    expect(f.travel).toBeGreaterThanOrEqual(24.7); expect(f.travel).toBeLessThanOrEqual(28.8);
    expect(b.travel).toBeGreaterThanOrEqual(20.0); expect(b.travel).toBeLessThanOrEqual(24.4);
    for (const r of [f.rest, b.rest]) { expect(r * 1000).toBeGreaterThanOrEqual(754 - 17); expect(r * 1000).toBeLessThanOrEqual(840 + 17); }
  });

  it('from a full-stick crouch the dive is the standing dive: the crouch runs on the standing body (posture stand), the same timer, the same slide', () => {
    const stand = diveRig(FORWARD), crouch = diveRig(FORWARD, true);
    expect(crouch.w.stance).toBe('crouch');
    expect(crouch.w.posture).toBe('stand');
    // The same speed laid on both, so only the stance differs at the press.
    crouch.w.state.vx = stand.w.state.vx; crouch.w.state.vz = stand.w.state.vz;
    const a = diveOut(stand.w, stand.t), b = diveOut(crouch.w, crouch.t);
    expect(b.down).toBeCloseTo(a.down, 9);
    expect(b.rest).toBeCloseTo(a.rest, 9);
    expect(b.travel).toBeCloseTo(a.travel, 6);
    expect(b.roots).toEqual(a.roots);
  });

  it('R8 (the page\'s rate): the same dive at 30, 60 and 144 Hz page steps travels the same within 0.5 u and comes down together', () => {
    const outs = [1 / 30, 1 / 60, 1 / 144].map((dt) => {
      const { w, t } = diveRig(FORWARD);
      w.state.vx = 0; w.state.vz = -40;                                  // the same press speed on each
      return diveOut(w, t, dt);
    });
    for (const o of outs.slice(1)) {
      expect(Math.abs(o.travel - outs[0]!.travel)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(o.down - outs[0]!.down)).toBeLessThanOrEqual(1 / 30 + 1e-9);
      expect(Math.abs(o.rest - outs[0]!.rest)).toBeLessThanOrEqual(1 / 30 + 1e-9);
    }
    expect(outs[2]!.travel).toBeCloseTo(40 * touchdown(11.484) + (40 * 40) / 300, 0);
  });

  it('the camera\'s and the shot\'s root (Traversal.rootY) follows the drawn dive clip\'s root, and the pose hands the root to the clip (rootY null)', () => {
    const { w, t } = diveRig(FORWARD);
    const from = stanceRootY(w.posture);                                // the seam before the press
    expect(t.dive(w)).toBe(true);
    expect(t.rootY()).toBeCloseTo(from, 9);
    const fade = t.shapes.blendTime('seal_dive2prone');
    expect(fade).toBe(BLEND_TIME_DEFAULT);                              // no table: the animator's default too
    for (let i = 1; i <= 40; i++) {
      w.tick(STILL);
      const pose = t.pose()!;
      expect(pose.clip).toBe('seal_dive2prone');
      expect(pose.rootY).toBeNull();                                     // the animator draws the clip's own root
      const clip = rootAt(t.shapes.get('seal_dive2prone'), pose.frame)[1];
      // F2: the animator's cross-fade, first frame at weight 0 (`Animator.start`), then its clock by the frame.
      expect(t.rootY()).toBeCloseTo(from + (clip - from) * blendWeight(((i - 1) * TICK) / fade), 6);
    }
  });

  const DIVE_READERC = fixture('RUN/READERC.ZAR');
  const diveData = PACK !== null && DIVE_READERC !== null && MP2 !== null;
  describe.skipIf(!diveData)(`the drawn root against r0004 (DIVE-CHECK)${diveData ? '' : ` (${FIXTURES_ABSENT})`}`, () => {
    // The original's root over the feet at 200 / 400 / 600 / 800 / 1000 / 1200 ms after the press, the ranges over
    // twelve runs (agent-mail evidence eph-hunt-2026-11-01/dive-check RESULTS.md, finding 1); 0.3 u of margin. 1000 ms
    // is held loosely: the dive has come to rest by then and its play's hand-off to the prone base is
    // `DIVE_END_BLEND_READING` (unread, the animator's own end).
    const BANDS: [ms: number, lo: number, hi: number][] = [
      [200, 8.41, 9.38], [400, 6.87, 7.37], [600, 6.12, 6.25], [800, 4.92, 5.35], [1000, 2.6, 4.6], [1200, 2.17, 2.18],
    ];
    const MARGIN = 0.3;

    // The second review's finding: at rest the body's next play is the ground word's -- a crawl with the stick held
    // (`loco:prone:<cls>`, the crawl's BlendTime, none: 0.4) or a turn (`turn:prone`, `seal_prone_turn`'s 0.9) -- and
    // the seam's end blend runs on the animator's clock for that play. What is left between them is the play's own root
    // against the stance's prone 2.168 (the crawl's 2.289, the turn's 2.266), as for any prone body crawling or turning.
    /** The look at rest, `k` frames past the dive's end: the yaw's step and the walker's turn rate (`Walker.turn`). */
    type Look = (k: number) => { dyaw: number; turn: number };
    const NO_LOOK: Look = () => ({ dyaw: 0, turn: 0 });
    const endCase = (after: WalkInput, look: Look = NO_LOOK): { drawn: number[]; seam: number[]; blend: number[]; plays: (string | undefined)[]; end: number } => {
      const table = motionTableFromArchive(DIVE_READERC!)!;
      const toc = parseZdb(MP2!);
      const sk = readSkeleton(Zar.parse(zdbMember(MP2!, toc, 'CLIB_GEO.ZED')), 'seal_A_scuba');
      const anim = new Animator(sk, clipsFromPack(PACK!, [...PLAY_CLIPS, ...TRAVERSAL_CLIPS]), table);
      const { w, t } = diveRig(FORWARD);
      t.setClips(PACK_CLIPS(), table);
      for (let i = 0; i < 30; i++) anim.step(TICK, moverSnapshot(w, t, 0, 0));
      w.state.vx = 0; w.state.vz = -40;
      expect(t.dive(w)).toBe(true);
      const drawn: number[] = [], seam: number[] = [], blend: number[] = [], plays: (string | undefined)[] = [];
      let end = -1;
      for (let i = 0; i < 110; i++) {
        // The page and the room set the look's yaw and the walker's turn before the tick (`walk.ts`, `net/moverSim.ts`).
        const l = end >= 0 ? look(i - end) : { dyaw: 0, turn: 0 };
        w.state.yaw += l.dyaw;
        w.turn = l.turn;
        w.tick(after);
        if (end < 0 && t.state().kind === 'none') end = i;
        anim.step(TICK, moverSnapshot(w, t, 0, w.turn));
        drawn.push(anim.rootY()!);
        seam.push(t.rootY() ?? stanceRootY(w.posture));
        blend.push(anim.stats().blend);
        plays.push(anim.stats().play ?? undefined);
      }
      return { drawn, seam, blend, plays, end };
    };
    /**
     * The seam on the animator's own clock from the dive's end: each play the animator starts restarts the fade from the
     * seam's last value, at the animator's weight, to the stance's prone root -- whichever play it chose.
     */
    const followsAnimator = (r: ReturnType<typeof endCase>, plays: string[]): void => {
      expect(r.end).toBeGreaterThan(0);
      for (const p of plays) expect(r.plays.slice(r.end), `the animator plays ${p}`).toContain(p);
      let from = r.seam[r.end - 1]!;
      expect(Math.abs(from - r.drawn[r.end - 1]!)).toBeLessThanOrEqual(0.02);
      for (let i = r.end; i < r.end + 60; i++) {
        if (r.plays[i] !== r.plays[i - 1]) from = r.seam[i - 1]!;
        expect(r.seam[i]!, `seam ${i - r.end} frames into the rest (${r.plays[i]})`).toBeCloseTo(from + (stanceRootY('prone') - from) * r.blend[i]!, 4);
      }
    };

    it('second review: the stick held through the rest -- the crawl\'s play next, its BlendTime 0.4 as the idle\'s -- the seam on its clock', () => {
      followsAnimator(endCase(FORWARD), ['loco:prone:1']);
    });

    it('a turn at rest (the walker\'s turn rate) -- `turn:prone`, seal_prone_turn\'s 0.9 -- the seam on its clock', () => {
      followsAnimator(endCase(STILL, () => ({ dyaw: 1.5 * TICK, turn: 1.5 })), ['turn:prone']);
    });

    it('third review F1: the room\'s turn rate trails the yaw by its 4-tick average -- the body stays in the turn after the yaw stops, and so does the seam (RED: the yaw\'s change)', () => {
      const r = endCase(STILL, (k) => ({ dyaw: k <= 10 ? 1.5 * TICK : 0, turn: k <= 14 ? 1.5 : 0 }));
      followsAnimator(r, ['turn:prone', 'idle:prone']);
    });

    it('third review F1: a yaw turned with no turn rate (the raw mouse look) leaves the body idle, and the seam (RED: the yaw\'s change)', () => {
      const r = endCase(STILL, () => ({ dyaw: 1.5 * TICK, turn: 0 }));
      expect(r.plays.slice(r.end)).not.toContain('turn:prone');
      followsAnimator(r, ['idle:prone']);
      for (let i = r.end; i < r.end + 60; i++) expect(Math.abs(r.drawn[i]! - r.seam[i]!)).toBeLessThanOrEqual(0.02);
    });

    it('TURN-CLIP-GATE (review F1): a turn within 0.025 on the turn word keeps the body idle, and the seam with it', () => {
      // 0.0048 x turn_maxrate (2): the EPH capture's slow turn, under the 0.025 gate (FUN_0052eb60, D:L444863; r0004 FUN_00531c80 D4:L435981-435991, FUN_0058bba0 D4:L485525)
      const r = endCase(STILL, () => ({ dyaw: 0.0096 * TICK, turn: 0.0096 }));
      expect(r.plays.slice(r.end)).not.toContain('turn:prone');
      followsAnimator(r, ['idle:prone']);
    });

    it('the idle at rest: the seam is the drawn body through the end blend (the first fold\'s F2)', () => {
      const r = endCase(STILL);
      followsAnimator(r, ['idle:prone']);
      for (let i = r.end; i < r.end + 60; i++) expect(Math.abs(r.drawn[i]! - r.seam[i]!)).toBeLessThanOrEqual(0.02);
    });

    it("seal_dive2prone's own root (MOTION_P.ZAR, motion.rdr 1.6 -> 1.406 s): 9.76 at key 0, 2.13 at key 15", () => {
      const table = motionTableFromArchive(DIVE_READERC!)!;
      const t = new Traversal(world([floor(-10, -10, 10, 10, 0)]), []);
      t.setClips(PACK_CLIPS(), table);
      const shape = t.shapes.get('seal_dive2prone');
      expect(shape.keys).toBe(16);
      expect(shape.seconds).toBeCloseTo(1.6 * (15 / 16) ** 2, 6);
      expect(rootAt(shape, 0)[1]).toBeCloseTo(9.76, 2);
      expect(rootAt(shape, 15)[1]).toBeCloseTo(2.13, 2);
    });

    it('the drawn root (the animator, which the camera stands on) and the seams\' root are within the capture\'s bands (RED: 2.2 by 600 ms)', () => {
      const table = motionTableFromArchive(DIVE_READERC!)!;
      const toc = parseZdb(MP2!);
      const sk = readSkeleton(Zar.parse(zdbMember(MP2!, toc, 'CLIB_GEO.ZED')), 'seal_A_scuba');
      const anim = new Animator(sk, clipsFromPack(PACK!, [...PLAY_CLIPS, ...TRAVERSAL_CLIPS]), table);
      const { w, t } = diveRig(FORWARD);
      t.setClips(PACK_CLIPS(), table);
      for (let i = 0; i < 30; i++) anim.step(TICK, moverSnapshot(w, t, 0, 0));   // the run's play settled
      w.state.vx = 0; w.state.vz = -40;                                   // the capture's press speed (above)
      const before = anim.rootY()!, from = stanceRootY(w.posture);        // the drawn run's root; the seam's
      expect(t.dive(w)).toBe(true);
      const fade = t.shapes.blendTime('seal_dive2prone');
      expect(fade).toBeCloseTo(0.2, 6);                                    // motion.rdr's BlendTime
      const drawn: number[] = [], seam: number[] = [];
      for (let i = 1; i <= 78; i++) {                                     // 1300 ms at 60 Hz
        w.tick(STILL);
        anim.step(TICK, moverSnapshot(w, t, 0, 0));
        drawn.push(anim.rootY()!);
        seam.push(t.rootY() ?? stanceRootY(w.posture));
      }
      // Review F2: the seam (the hit volume, the shot's eye, the bots' aim) is the drawn body through the blend-in and
      // the end blend into prone. In the blend-in the one difference left is where each starts: the drawn body from the
      // run's posed root, the seam from the stance's (the server has no posed root: the seam a runner has always had),
      // faded out by the same weight.
      for (let i = 1; i <= 78; i++) {
        const left = 1 - blendWeight(((i - 1) * TICK) / fade);
        expect(Math.abs(seam[i - 1]! - drawn[i - 1]! - left * (from - before)), `seam at ${Math.round(i * TICK * 1000)} ms`).toBeLessThanOrEqual(0.02);
      }
      for (const [ms, lo, hi] of BANDS) {
        const k = Math.round(ms / 1000 / TICK) - 1;
        expect(drawn[k], `drawn at ${ms} ms`).toBeGreaterThanOrEqual(lo - MARGIN);
        expect(drawn[k], `drawn at ${ms} ms`).toBeLessThanOrEqual(hi + MARGIN);
        expect(seam[k], `seam at ${ms} ms`).toBeGreaterThanOrEqual(lo - MARGIN);
        expect(seam[k], `seam at ${ms} ms`).toBeLessThanOrEqual(hi + MARGIN);
      }
    });
  });

  // The capture's one run that dived at 65.1 (move stand-fwd t3) pressed before the rise but crossed the 0.754 slope during
  // the dive (y -148.3 to -135.5, peaking at 97.7 u/s): its 49.95 u agrees with the flat model's 50.6 by coincidence,
  // not as a flat-ground match. F1 stands on `FUN_0057e540`'s copy (D:L440899-440901) and the slope's stick scale.
  it('review F1: the dive carries the speed at the press -- from a full run on the flat (about 65) it slides v0 x 0.562 + v0^2 / 300, about 50.6 u', () => {
    const { w, t } = diveRig(FORWARD);
    const out = diveOut(w, t);
    expect(out.v0).toBeGreaterThan(60);
    expect(out.travel).toBeCloseTo(out.v0 * touchdown(11.484) + (out.v0 * out.v0) / 300, 0);
    expect(out.travel).toBeCloseTo(50.6, 0);
  });

  it('third review F2: the seam does not hang on when it is read -- every tick against now and then, a stance change between ticks (RED: a lazy first read)', () => {
    const play = (every: number): Map<string, number | null> => {
      const { w, t } = diveRig(FORWARD);
      w.state.vx = 0; w.state.vz = -40;
      expect(t.dive(w)).toBe(true);
      const reads = new Map<string, number | null>();
      let end = -1;
      for (let i = 0; i < 120; i++) {
        w.state.yaw += i % 3 === 0 ? 0.02 : 0;
        w.turn = i % 5 === 0 ? 1 : 0;
        w.tick(STILL);
        if (end < 0 && t.state().kind === 'none') end = i;
        if (i % every === 0) reads.set(`tick ${i}`, t.rootY());
        if (end >= 0 && i === end + 5) {
          w.changeStance('crouch');                                       // between ticks: the body leaves prone
          reads.set('after the change', t.rootY());
        }
      }
      return reads;
    };
    const often = play(1), seldom = play(7);
    expect(seldom.size).toBeGreaterThan(10);
    for (const [at, v] of seldom) expect(often.get(at), at).toBe(v);
  });

  it('is refused walking (under 30 a second), prone, or in water over 2 deep', () => {
    const { grid, polys } = plain();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 10, 100); w.state.yaw = 0;
    run(w, { forward: 0.3, right: 0, boost: false }, () => false, 60);
    expect(t.dive(w)).toBe(false);
    w.stance = 'prone';
    expect(t.dive(w)).toBe(false);
  });
});

describe('the ground and the water on the stick, and the ripples (research 86 section 5.3)', () => {
  it('slows each axis going uphill by 1 - d^2 (FUN_005b56c0), not downhill or across', () => {
    // A 30-degree ramp rising toward -z: its normal (0, cos 30, sin 30) tilts toward +z, back at a mover going up it.
    const k = Math.tan(Math.PI / 6);
    const ramp = quad([-100, 0, 0, 100, 0, 0, 100, 100 * k, -100, -100, 100 * k, -100], 3);
    const polys = [ramp, floor(-100, 0, 100, 100, 0)];
    const grid = world(polys);
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 60, -40); w.state.yaw = 0;
    const d = Math.sin(Math.PI / 6);
    const [up] = t.stickScale(w, 1, 0);
    expect(up).toBeCloseTo(1 - d * d, 3);                            // 0.75 up a 30-degree ramp
    expect(t.stickScale(w, -1, 0)[0]).toBeCloseTo(-1, 6);           // down it: no factor
    expect(t.stickScale(w, 0, 1)[1]).toBeCloseTo(1, 6);             // across it: no factor
  });

  it('asks for the big ripple with the water between the feet and the body\'s top, the small within 10 over it', () => {
    const at = (depth: number, pace = 0): ReturnType<Traversal['ripple']> => {
      const water = { ...floor(-50, -50, 50, 50, depth), material: 11 };
      const polys = [floor(-100, -100, 100, 100, 0), water];
      const grid = world(polys);
      const w = new Walker(grid);
      const t = new Traversal(grid, polys);
      w.driver = t;
      w.place(0, 40, 0); w.state.yaw = 0;
      for (let i = 0; i < 30; i++) w.tick({ forward: pace, right: 0, boost: false });
      return t.ripple();
    };
    expect(at(6)).toEqual({ size: 'big', pace: 'anim', at: [0, 6, 0] });
    expect(at(6, 1)?.pace).toBe('run');
    expect(at(25)?.size).toBe('small');                            // over the 19.6 top, within 10
    expect(at(35)).toBeNull();                                      // 10 or more over it: nothing
    expect(rippleAnimation({ size: 'big', pace: 'walk' })).toBe('big_ripple_anim_walk');
    expect(rippleAnimation({ size: 'small', pace: 'anim' })).toBe('small_ripple_anim');
  });
});

describe('place() from the feet + PROBE_LIFT is the tick\'s own pick (PL-2; FUN_005b5d40 470230-470240, research 86 s6.3)', () => {
  it('over two floors 12 apart, a record lifted a unit (FUN_002b8100 158793) stands on the lower; from the eye it stood on the object', () => {
    const grid = world([floor(-200, -200, 200, 200, 0), floor(-20, -20, 20, 20, 12)]);
    const w = new Walker(grid);
    expect(w.place(0, 1 + PROBE_LIFT, 0)).toBe(true);
    expect(w.state.y).toBe(0);                                             // the tick's window ends at feet + 6
    expect(w.place(0, 1 + EYE_HEIGHT, 0)).toBe(true);
    expect(w.state.y).toBe(12);                                            // the old origin (feet + 16.4) took the crate
  });
});

describe("the peek's gate cites the game's own refusals (M-1 of review 2, the citation nit)", () => {
  it('leanTick names the carry and the jump / landing tests of FUN_005b4340, with their lines (review 3, A1)', () => {
    const src = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/traversal.ts'), 'utf8');
    const doc = src.slice(src.lastIndexOf('/**', src.indexOf('private leanTick(')), src.indexOf('private leanTick('));
    const flat = doc.replace(/\s*\n\s*\*\s*/g, ' ');
    expect(flat).toMatch(/not in a jump or a landing clip \(ids 8\/9 `FUN_00587f50`, 10\/11 `FUN_00587f10`, 469348-469349/);
    expect(flat).toMatch(/`\+0xeac`, 469340/);
    expect(flat).toMatch(/`state == 3 \|\|`, 469345/);
    expect(flat).toMatch(/PEEK_HOLD_CONTINUES_READING/);
    expect(flat).toMatch(/Only that test is skipped: the ground, the jump and the landing tests \(469347-469353\) follow it and run in state 3 as well/);   // review 4
    expect(flat).toMatch(/PEEK_STANCE_ENDS_PEEK_READING/);
    expect(flat).not.toMatch(/reloading/);                        // f10 tests the landing clips, not a reload
    expect(flat).not.toMatch(/carries the reload's refusal/);
    expect(flat).not.toMatch(/not in the kit's one-shot \(the hold\)/);
  });
});

// LATER 414 (research 87 1.13's cases): the stance word's one-time bit (`actor+0x105f` bit 0), raised where the original
// raises it -- a spawn (`FUN_00553ea0`), a stance taken (`FUN_00552d60` once `FUN_00552ec0` accepts: a toggle, the dive's
// prone once the body is free) -- and not by the motion code's own writes (a climb's state 0 and its pop, a ladder's
// push), read once by the HUD (`Walker.takeStanceTaken`).
describe('LATER 414: the stance word one-time bit', () => {
  const plain = (): { grid: Grid; polys: WorldPoly[] } => { const polys = [floor(-200, -200, 200, 200, 0)]; return { grid: world(polys), polys }; };

  it('a spawn raises it once; a toggle taken raises it again; a read clears it', () => {
    const { grid } = plain();
    const w = new Walker(grid);
    w.place(0, 10, 0);
    expect(w.takeStanceTaken()).toBe(true);                              // the spawn's word (FUN_00553ea0 D:L419779)
    expect(w.takeStanceTaken()).toBe(false);
    w.changeStance('crouch');
    expect(w.takeStanceTaken()).toBe(true);
    expect(w.takeStanceTaken()).toBe(false);
  });

  it('a dive: no word at its start; PRONE taken once the dive is down and at rest', () => {
    const { grid, polys } = plain();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 10, 100); w.state.yaw = 0;
    run(w, FORWARD, () => Math.hypot(w.state.vx, w.state.vz) > 60, 60);
    w.takeStanceTaken();
    expect(t.dive(w)).toBe(true);
    expect(w.takeStanceTaken()).toBe(false);                             // the request only (FUN_0057e540 D:L440912)
    let early = false;
    run(w, FORWARD, () => { early ||= t.state().kind !== 'none' && w.takeStanceTaken(); return t.state().kind === 'none'; }, 200);
    expect(early).toBe(false);
    expect(w.takeStanceTaken()).toBe(true);                              // the take, the dive over
  });

  it('a crouched climb: no word at its start, its end or between (the pop restores the crouch, nothing taken)', () => {
    const polys = climbWorld(12, 4).polys;
    const grid = world(polys);
    const { w, t } = climber(polys, grid);
    w.stance = 'crouch';
    run(w, FORWARD, () => t.climbPrompt() !== null, 240);
    w.takeStanceTaken();
    t.action();
    let seen = false;
    run(w, STILL, () => { seen ||= w.takeStanceTaken(); return t.state().kind === 'none'; }, 600);
    expect(w.stance).toBe('crouch');
    expect(seen).toBe(false);
  });

  it('a crouch run at full stick: the body stands, the stance stays crouch, no word (the request untouched)', () => {
    const { grid } = plain();
    const w = new Walker(grid);
    w.place(0, 10, 100); w.state.yaw = 0;
    w.changeStance('crouch');
    run(w, STILL, () => w.stance === 'crouch', 60);
    expect(w.stance).toBe('crouch');
    w.takeStanceTaken();
    let seen = false;
    run(w, FORWARD, () => { seen ||= w.takeStanceTaken(); return w.posture === 'stand'; }, 120);
    expect(w.posture).toBe('stand');                                     // the crouch run's body (FUN_00584c60)
    expect(w.stance).toBe('crouch');
    expect(seen).toBe(false);
  });

  it('a press kept while the crouched reload owns the body: no word while pending; the word when the retry takes it', () => {
    const { grid } = plain();
    const w = new Walker(grid);
    expect(w.place(0, 2, 0)).toBe(true);
    w.stance = 'crouch';
    expect(w.hold('seal_crouch_reload', 1.9)).toBe(true);
    w.takeStanceTaken();
    w.changeStance('stand');
    expect(w.pendingStance).toBe('stand');
    expect(w.takeStanceTaken()).toBe(false);                             // kept (FUN_00552ec0 D:L418927-418930): no bit
    let early = false;
    run(w, STILL, () => { if (w.stance === 'stand') return true; early ||= w.takeStanceTaken(); return false; }, 200);
    expect(early).toBe(false);
    expect(w.stance).toBe('stand');
    expect(w.takeStanceTaken()).toBe(true);                              // the retry's take (FUN_00552d60) raises it
  });

  it('a crouched ladder mount: no word (FUN_0057f880 pushes the ladder clips, no request, no bit)', () => {
    const { grid, polys } = ladderWorld();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 10, 20);
    w.state.yaw = 0;
    w.changeStance('crouch');
    run(w, STILL, () => w.stance === 'crouch', 60);
    expect(w.stance).toBe('crouch');
    w.takeStanceTaken();
    let seen = false;
    pressLadder(w, t, FORWARD);
    run(w, FORWARD, () => { seen ||= w.takeStanceTaken(); return t.state().kind === 'ladder'; }, 400);
    expect(t.state().kind).toBe('ladder');
    expect(seen).toBe(false);
  });

  it('a ladder mount: no word', () => {
    const { grid, polys } = ladderWorld();
    const w = new Walker(grid);
    const t = new Traversal(grid, polys);
    w.driver = t;
    w.place(0, 10, 20);
    w.state.yaw = 0;
    w.takeStanceTaken();
    let seen = false;
    pressLadder(w, t, FORWARD);
    run(w, FORWARD, () => { seen ||= w.takeStanceTaken(); return t.state().kind === 'ladder'; }, 400);
    expect(t.state().kind).toBe('ladder');
    expect(seen).toBe(false);
  });
});

/**
 * R0004-MOVER row 3a (research 391 section 12; simulation track, reading, pending review): r0004's AlignForClimb
 * (`r0004:0x005b7cc0`, D4:L509204-509300; r0001 `FUN_005b1a10`, D:L467857-467943) adds 1.0 to the stored `refPt`'s z of a
 * "Step up" when the stance request reads crouch (D4:L509257-509260), so the aligned start sits 7 back from the edge's
 * target where a standing SEAL's sits 8 back, and the whole track -- its end with it -- lies 1.0 further on. The first
 * case is a transcription check; the second holds the mover on a synthetic face of the capture R4P-101's height (r0004 on
 * PCSX2, MP73's `climb2`, 62 floor -> 70.47 top: the crouched body 1.000 u further onto the top than the standing one, 3
 * trials a stance; LATER 1720's two earlier captures read the same) -- a capture reading, unscored; no capture file is read.
 */
describe('R0004-MOVER row 3a: r0004 aligns a crouched step-up one unit further on (AlignForClimb r0004 0x005b7cc0)', () => {
  /** A climb from `stance` at a box `h` high of `app`, pressed at its prompt and run to its end: the walker and the kind. */
  function climbedFrom(h: number, app: number, stance: Stance): { w: Walker; kind: string } {
    const { grid, polys } = climbWorld(h, app);
    const { w, t } = climber(polys, grid);
    w.stance = stance;
    run(w, FORWARD, () => t.climbPrompt() !== null, 240);
    const kind = t.climbPrompt()?.kind ?? 'none';
    t.action();
    w.tick(STILL);
    run(w, STILL, () => t.state().kind === 'none', 600);
    expect(t.state().kind).toBe('none');
    return { w, kind };
  }

  it('names the reading: the Step up\'s stored refPt z + 1.0 when the request is crouch (D4:L509257-509260)', () => {
    expect(STEP_UP_CROUCH_REF_READING).toBe(1);
  });

  it('R4P-101: at an 8.47 u face the crouched body ends 1.000 u further onto the top than the standing one', () => {
    const stood = climbedFrom(8.47, 1, 'stand'), crouched = climbedFrom(8.47, 1, 'crouch');
    expect([stood.kind, crouched.kind]).toEqual(['step', 'step']);
    // HS-059: the crouched body stands on the end's frame and is asked down from the next (R4P-101: posture 0 for one frame, 3 of 3).
    expect([stood.w.stance, crouched.w.stance, crouched.w.pendingStance]).toEqual(['stand', 'stand', 'crouch']);
    expect(stood.w.state.y).toBeCloseTo(8.47, 6);
    expect(crouched.w.state.y).toBeCloseTo(8.47, 6);
    expect(crouched.w.state.x).toBeCloseTo(stood.w.state.x, 6);
    // the box's near side is z = 0 and its top runs to z = -30: further on is a lower z
    expect(stood.w.state.z - crouched.w.state.z, `stood at z ${stood.w.state.z}, crouched at z ${crouched.w.state.z}`).toBeCloseTo(1, 3);
  });

  it('only the Step up takes it: at a 12 crate and a 27 medium the crouched and the standing body end at the same place (D4:L509243-509262)', () => {
    for (const [h, app, kind] of [[12, 4, 'low'], [27, 3, 'med']] as const) {
      const stood = climbedFrom(h, app, 'stand'), crouched = climbedFrom(h, app, 'crouch');
      expect([stood.kind, crouched.kind]).toEqual([kind, kind]);
      expect(crouched.w.state.z, `${kind}`).toBeCloseTo(stood.w.state.z, 6);
    }
  });

  // Codex C59 (2): AlignForClimb reads the REQUEST byte `+0x374` (D4:L509258), not the stance. A STANDING body can hold a
  // crouch request into the step: pressed with the rifle up, the step's own face refuses it (the gate's ahead segment, 7.8
  // over the feet, meets a face 8.47 tall) and the request is kept (row 4, D4:L457714). The climb's start pops the stack
  // for posture 0 and pushes the Step up with no write of the request (`r0004:0x00586110` D4:L482843-482856,
  // D4:L482881-482889; `r0004:0x0058e160` D4:L486894-486909 -- only a body not standing has it written 1,
  // D4:L486910-486924), so the align reads crouch and lines it up 1.0 further. The climb's end reveals the stand base (the
  // pop's state write, `r0004:0x0058fcb0` D4:L487477-487481, is `+0x174` alone), the request still crouch; the applier's
  // next ask takes it through the gate (D4:L457579, D4:L457729-457731).
  /** A STANDING body walked into the face of a box `h` high with the rifle up until `near`, then a crouch pressed: kept. */
  function keptCrouchAt(polys: WorldPoly[], grid: Grid, near: (w: Walker, t: Traversal) => boolean): { w: Walker; t: Traversal; events: TraversalEvent[] } {
    const c = climber(polys, grid);
    c.w.raised = true;
    run(c.w, FORWARD, () => near(c.w, c.t), 300);
    expect(near(c.w, c.t)).toBe(true);
    expect(c.w.footPlant.raiseWeight(), 'the rifle is up').toBeGreaterThan(0);
    c.w.changeStance('crouch');
    expect([c.w.stance, c.w.pendingStance], 'refused by the step\'s face with the rifle up: kept').toEqual(['stand', 'crouch']);
    return c;
  }

  it('a STANDING body keeping a crouch request lines up 1.0 further, ends on the stand base with the request, and the gate then takes the crouch (Codex C59 (2))', () => {
    const { grid, polys } = climbWorld(8.47, 1);
    const { w, t } = keptCrouchAt(polys, grid, (_, tr) => tr.climbPrompt() !== null);
    expect(t.climbPrompt()?.kind).toBe('step');
    t.action();
    w.tick(STILL);
    run(w, STILL, () => t.state().kind === 'none', 600);
    expect(t.state().kind).toBe('none');
    const stood = climbedFrom(8.47, 1, 'stand'), crouched = climbedFrom(8.47, 1, 'crouch');
    expect(w.state.y).toBeCloseTo(8.47, 6);
    expect(w.state.x).toBeCloseTo(stood.w.state.x, 6);
    expect(stood.w.state.z - w.state.z, `stood at z ${stood.w.state.z}, the kept request at z ${w.state.z}`).toBeCloseTo(1, 3);
    expect(w.state.z).toBeCloseTo(crouched.w.state.z, 6);
    expect([w.stance, w.pendingStance], 'the stand base revealed, the request kept').toEqual(['stand', 'crouch']);
    w.tick(STILL);
    expect([w.stance, w.pendingStance], 'the applier\'s next ask: crouch from stand, the top clear').toEqual(['crouch', null]);
  });

  it('the owner\'s floor guard asks the end with the request: a top ending between the standing end and 1.0 further refuses the standing body keeping a crouch, not one with none', () => {
    const past = -climbedFrom(8.47, 1, 'stand').w.state.z;      // the standing end's distance past the edge (the edge at z 0)
    const depth = past + 0.5;
    const narrow = (): { grid: Grid; polys: WorldPoly[] } => {
      const polys = [floor(-100, -100, 100, 100, 0), ...box(-10, -depth, 10, 0, 8.47, 4)];
      return { grid: world(polys), polys };
    };
    const none = narrow(), plain = climber(none.polys, none.grid);
    for (let i = 0; i < 300 && plain.events.length === 0; i++) plain.w.tick(FORWARD);
    expect(plain.events[0], 'no request: the automatic step-up starts').toEqual({ type: 'climbStart', kind: 'step' });
    const kept = narrow(), k = keptCrouchAt(kept.polys, kept.grid, (w) => w.state.z < 10);
    for (let i = 0; i < 300; i++) {
      k.w.tick(FORWARD);
      expect(k.t.state().kind, `tick ${i}`).toBe('none');
      expect(k.w.state.z, `tick ${i}: in front of the face`).toBeGreaterThan(0);
    }
    expect(k.events, 'the end 1.0 further finds no floor within 1.5 of the top (STEP_UP_FLOOR_GUARD_OWNER)').toEqual([]);
    expect(k.w.pendingStance).toBe('crouch');
  });
});
