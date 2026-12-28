import { describe, expect, it } from 'vitest';
import { buildGrid, type CollisionOwner, type Grid, type GridParams, type WorldPoly } from '@s2u/scene';
import { FALL_AIR_PUSH_POSE_STEP_PLACEHOLDER, FALL_PLACED_HOP_READING, Walker, wallHeadLine } from '../src/mover';
import { fallDamageFraction } from '../src/net/damage';
import { releaseMove } from '../src/net/blast';

/**
 * FALL-DAMAGE-LANDING-FRAME (LATER 2652; research 151 s10; reading, pending review): WHICH entries into a fall carry the
 * flag (`+0x1061` bit 1). Under it the frame that brings the feet to the floor does not land the body: `FUN_0059ad30`
 * lifts the feet to the floor and clears the bit (D:L456314-456323; r0004 D4:L497338-497345), and the NEXT game frame
 * adds g dt and lands (D:L456496, D:L456513-456516): the landing -- its clip's class and the damage, one word
 * (D:L466790, D:L466656, D:L466661) -- reads the contact frame's speed + one game frame's g dt.
 * Synthetic geometry (one flat floor at y 0); the port's mover; no measurement.
 */
const G = 235, F = 525 / 15734;
const STILL = { forward: 0, right: 0, boost: false };

function world(): Grid {
  // One level floor, wound to face up (Newell's normal y > 0).
  const floor: WorldPoly = {
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-600, 0, 600, 600, 0, 600, 600, 0, -600, -600, 0, -600]),
  };
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 300, cellsX: 4, cellsZ: 4, originX: -600, originZ: -600 };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 1, flags: 0x1001 }];
  return buildGrid(params, [], [], [floor], owners);
}

/** The first game frame K whose fall from rest at `h` reaches the floor: g F^2 K (K + 1) / 2 >= h. */
function contactFrame(h: number): number {
  let k = 1;
  while (G * F * F * k * (k + 1) / 2 < h - 1e-9) k++;
  return k;
}
/** Ticks `w` until it lands; whether some tick showed it on the floor still airborne (frame K, the lift). */
function fallToLanding(w: Walker): { lifted: boolean; ticks: number } {
  let lifted = false, n = 0;
  while (w.airborne && n < 600) {
    w.tick(STILL);
    n++;
    if (w.airborne && Math.abs(w.state.y) < 1e-9) lifted = true;
  }
  expect(w.airborne, 'landed').toBe(false);
  return { lifted, ticks: n };
}

describe('[c] a PLACED body falls under the flag (FALL_FLAG_PLACED_READING; D:L466956-466970, D4:L508175-508188)', () => {
  it('put in the air at rest 26 u up (setAirborne), it is lifted to the floor on frame K and lands on K + 1 at (K + 1) g dt', () => {
    const w = new Walker(world());
    expect(w.place(0, 1, 0)).toBe(true);
    w.setAirborne(true, 0);
    w.state.y = 26;
    const { lifted } = fallToLanding(w);
    const K = contactFrame(26);
    expect(lifted, 'frame K: on the floor, still airborne (the clamp)').toBe(true);
    expect(w.landing!.speed).toBeCloseTo((K + 1) * G * F, 6);
  });
});

describe('[c] PC 1\'s placed drops (r0004, MP8 land01, standing, idle, h = 54/56/58/60 u; 2026-12-15) -- a capture of the original', () => {
  /**
   * Relayed whole by seat-shadow-plopp (agent-mail TO-CONTROLLER-Q 19:38:32Z; the record FALL-PC1.zip, sha256
   * 5c0307d0..., not on this host; 10 valid drops, unscored by the rig): A PLACED BODY'S FALL IS FLAGGED -- `+0x1061` bit 1
   * from the first 0x9 frame to the frame before contact; contact keeps the fall speed (the lift); the next frame puts
   * 0xb on top and applies the loss. The loss read against the contact speed: 156.8 and 160.75 -> 0; 164.67 -> 0.0270;
   * 168.60 -> 0.0858; 172.51 -> 0.1444 -- the curve at the contact speed + one g dt (`FALL_FLAG_PLACED_READING`
   * 'flagged', the K + 1 landing). The capture's values are transcribed from the relay; the per-drop rows wait on the record.
   */
  for (const [contact, loss] of [[156.8, 0], [160.75, 0], [164.67, 0.0270], [168.60, 0.0858], [172.51, 0.1444]] as const) {
    it(`contact ${contact} u/s: the loss ${loss}, the curve one g dt past the contact`, () => {
      expect(fallDamageFraction(contact + G * F)).toBeCloseTo(loss, 3);
    });
  }
  /**
   * FALL-PC1's own rows (on the hub 2026-12-15, read as data): the start path follows the set-up WRITE's phase in the game
   * frame -- 0xa at f2 then 0x9 at f3 (y -0.118) in all four drops whose f0 lasted one vsync, 0x9 at f2 with a +0.625 u
   * hop in all six whose f0 lasted two -- and the half-g-dt contacts (160.754, 168.595) fall exactly where a game frame
   * mid-fall took one vsync (half its dt: a 3.92 step of the fall speed): the rig's pacing, not the height. The steady
   * drops (no one-vsync frame from the first air frame to contact): h54 t2/t3 156.826 -> 0; h56 t3 164.667 -> 0.0270; h58
   * t1/t3 164.667 -> 0.0270; h60 t1 172.508 -> 0.1444. Through the port's mover (a placed body from rest, flagged):
   */
  for (const [h, contact, loss] of [[54, 156.826, 0], [56, 164.667, 0.0270], [58, 164.667, 0.0270]] as const) {
    it(`PC 1's steady ${h} u drop: the contact ${contact}, the loss ${loss} -- the port's placed drop, flagged, from rest`, () => {
      const w = new Walker(world());
      expect(w.place(0, 1, 0)).toBe(true);
      w.setAirborne(true, 0);
      w.state.y = h;
      fallToLanding(w);
      expect(w.landing!.speed - G * F, 'the contact frame\'s speed').toBeCloseTo(contact, 1);
      expect(Math.abs(fallDamageFraction(w.landing!.speed) - loss)).toBeLessThanOrEqual(0.0005);
    });
  }
  // FALL_PLACED_HOP_READING (research 151 s10.9; s5): the steady placed drop's first air frame rises +0.625 u (0x9 at
  // f2), which takes 60 u past frame 21's reach (60.44) to frame 22; the port's step is the named 0, so it contacts at
  // 164.67 and loses 0.02702. Held until the hop's source is read.
  /**
   * C113's stricter reader (fix before landing): the placed arm's first-frame height adjustment was a literal zero, the
   * hop named in prose only. Pinned here to the name: the first air frame moves the height by its own speed step plus
   * `FALL_PLACED_HOP_READING`, every later frame by its speed step alone.
   */
  it('a placed body\'s first air frame adds exactly FALL_PLACED_HOP_READING to the frames\' fall; no later frame adds anything', () => {
    expect(FALL_PLACED_HOP_READING).toBe(0);
    const w = new Walker(world());
    expect(w.place(0, 1, 0)).toBe(true);
    w.setAirborne(true, 0);
    w.state.y = 200;
    let y = w.state.y, frame = 0;
    for (let n = 1; n <= 40; n++) {
      w.tick(STILL);
      if (!frameEnded(w)) continue;
      frame++;
      const extra = w.state.y - y - w.state.vy * F;
      expect(extra, `frame ${frame}`).toBeCloseTo(frame === 1 ? FALL_PLACED_HOP_READING : 0, 9);
      y = w.state.y;
    }
    expect(frame).toBeGreaterThan(15);
  });
  it.fails('PC 1\'s steady 60 u drop: the contact 172.508, the loss 0.1444 -- the port starts from rest (164.67, 0.02702); the capture\'s first air frame rises +0.625 u', () => {
    const w = new Walker(world());
    expect(w.place(0, 1, 0)).toBe(true);
    w.setAirborne(true, 0);
    w.state.y = 60;
    fallToLanding(w);
    expect(w.landing!.speed - G * F).toBeCloseTo(172.508, 1);
    expect(Math.abs(fallDamageFraction(w.landing!.speed) - 0.1444)).toBeLessThanOrEqual(0.0005);
  });
});

describe('C2 [c]\'s corpse: the death\'s release puts the body in the air dead, and a dead body takes no flag (D:L466816; D4:L508011)', () => {
  /**
   * `Room.kill` and the page's `setDead` release a held move (`releaseMove` -> `setAirborne(true)`) and mark the body
   * dead on the same tick. The original's airborne branch -- the push that carries the flag -- runs only for health > 0
   * (D:L466816; r0004 D4:L508011), and no flag writer is in the release path (the fresh review of 2026-12-15): the corpse
   * falls unflagged and lands on its contact frame. Synthetic heights; the room's lines with a stub move.
   */
  for (const [where, h] of [['a ladder\'s rungs, 40 u up', 40], ['a ledge\'s hang, 23 u up', 23]] as const) {
    it(`a SEAL killed on ${where}: released and dead on one tick, it lands on its contact frame K at K g dt, not a frame late`, () => {
      const w = new Walker(world());
      expect(w.place(0, 1, 0)).toBe(true);
      w.state.y = h;
      expect(releaseMove(w, { busy: () => true, reset: () => {} }), 'a move held the body').toBe(true);
      w.dead = true;                                              // Room.kill: dead on the release's tick
      const { lifted } = fallToLanding(w);
      expect(lifted, 'no frame K lift: the corpse is not flagged').toBe(false);
      expect(w.landing!.speed).toBeCloseTo(contactFrame(h) * G * F, 6);
    });
  }
});

describe('[b] the air tick\'s push of the fall carries the flag (the airborne branch, D:L466956-466970; D4:L508175-508188)', () => {
  it('a running jump whose flight outlasts the launch (2.21 s): the fall pushed in the air is lifted on frame K and lands on K + 1 at the contact speed + g dt', () => {
    const w = new Walker(world());
    expect(w.place(0, 1, 0)).toBe(true);
    w.state.yaw = 0;
    for (let i = 0; i < 40; i++) w.tick({ forward: 1, right: 0, boost: false });
    expect(w.jump(), 'a running jump').toBe(true);
    expect(w.action?.name).toBe('launch');
    for (let i = 0; i < 8; i++) w.tick(STILL);                    // past the wind-up (JUMP_DELAY)
    w.state.y += 700;                                             // a flight longer than the launch's 2.21 s
    let pushed = false, liftSpeed: number | null = null, n = 0;
    while (w.airborne && n < 600) {
      w.tick(STILL);
      n++;
      if (w.action?.name === 'fall') pushed = true;
      if (w.airborne && Math.abs(w.state.y) < 1e-9 && liftSpeed === null) liftSpeed = -w.state.vy;
    }
    expect(w.airborne).toBe(false);
    expect(pushed, 'the launch ran out in the air and the air tick pushed the fall').toBe(true);
    expect(liftSpeed, 'frame K: on the floor, still airborne (the clamp)').not.toBeNull();
    // Frame K + 1 adds one game frame's g dt to the contact frame's speed and lands on it (D:L456496, D:L456513-456516).
    expect(w.landing!.speed).toBeCloseTo(liftSpeed! + G * F, 6);
  });
});

describe('[b] B3: the air push adds no flag to a corpse (the airborne branch\'s living guard, D:L466816; r0004 D4:L508011)', () => {
  /**
   * What this holds is the PUSH's guard only. By research 151 s10.2 both builds flag the running jump's own push
   * (D:L440824-440825; D4:L481401), and a flag raised alive outlives the death (no death path clears it): the original's
   * SEAL killed in this flight would still carry the jump's flag and land a frame late -- [a], held. Here the jump is
   * unflagged, so the corpse lands on its contact frame.
   */
  it('a SEAL killed in a running jump whose flight outlasts the launch: the air tick\'s push adds no flag, and the fall lands on its contact frame', () => {
    const w = new Walker(world());
    expect(w.place(0, 1, 0)).toBe(true);
    w.state.yaw = 0;
    for (let i = 0; i < 40; i++) w.tick({ forward: 1, right: 0, boost: false });
    expect(w.jump(), 'a running jump').toBe(true);
    for (let i = 0; i < 8; i++) w.tick(STILL);                    // past the wind-up (JUMP_DELAY)
    w.dead = true;                                                // killed in the air (the room's kill)
    w.state.y += 700;                                             // a flight longer than the launch's 2.21 s
    let lifted = false, n = 0;
    while (w.airborne && n < 600) {
      w.tick(STILL);
      n++;
      if (w.airborne && Math.abs(w.state.y) < 1e-9) lifted = true;
    }
    expect(w.airborne).toBe(false);
    expect(lifted, 'no frame K lift: the dead body\'s fall is not flagged').toBe(false);
  });
});

/** A 20-high ledge (z 0..600), a pit at 0 (z -10..0) and a 40-high shelf beyond (z -600..-10); forward at yaw 0 is -z. */
function stepWorld(): Grid {
  const level = (y: number, z0: number, z1: number): WorldPoly => ({
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-600, y, z1, 600, y, z1, 600, y, z0, -600, y, z0]),
  });
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 300, cellsX: 4, cellsZ: 4, originX: -600, originZ: -600 };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 3, flags: 0x1001 }];
  return buildGrid(params, [], [], [level(20, 0, 600), level(0, -10, 0), level(40, -600, -10)], owners);
}

describe('the MP8 0/326 slide fall, the stepped fall it rides (research 151 s10.3; research 391 s13.5)', () => {
  /**
   * The capture (PC 1, r0004, 2026-12-14, transcribed in s10.3 from the rig's summary): the charge read 215.64 u/s, health
   * 1.0 -> 0.327, where the last logged fall speed was 207.8 -- one g dt more, the flagged late landing. The port's own
   * trajectory there (a different one: it falls inside the column) is a walk-off off the slide, 63.9 u, landing at 180.3
   * u/s. Unit tests over synthetic geometry, the port's mover; not the capture's trajectory.
   */
  it('a flagged walk-off from rest down 63.9 u reaches the floor on frame 22 and lands on frame 23 at 23 g dt = 180.35 u/s', () => {
    const w = new Walker(ledgeWorld(63.9));
    expect(w.place(0, 64.9, 40)).toBe(true);
    w.state.yaw = 0;
    let n = 0;
    while (!w.airborne && n < 120) { w.tick({ forward: 1, right: 0, boost: false }); n++; }
    expect(w.airborne, 'walked off the ledge').toBe(true);
    while (w.airborne && n < 600) { w.tick(STILL); n++; }
    expect(w.airborne).toBe(false);
    expect(w.landing!.speed).toBeCloseTo(23 * G * F, 6);
    expect(1 - fallDamageFraction(w.landing!.speed)).toBeCloseTo(0.8555, 3);   // the port's "about 0.856 left"
  });
  it('the capture\'s charge is its last logged fall speed + one g dt, and the damage curve there leaves 0.327', () => {
    expect(207.8 + G * F).toBeCloseTo(215.64, 2);
    expect(1 - fallDamageFraction(215.64)).toBeCloseTo(0.327, 3);
  });
});

/** A `h`-high ledge (z 0..600) over a floor at 0 (z -600..0); forward at yaw 0 is -z. */
function ledgeWorld(h: number): Grid {
  const level = (y: number, z0: number, z1: number): WorldPoly => ({
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([-600, y, z1, 600, y, z1, 600, y, z0, -600, y, z0]),
  });
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 300, cellsX: 4, cellsZ: 4, originX: -600, originZ: -600 };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 2, flags: 0x1001 }];
  return buildGrid(params, [], [], [level(h, 0, 600), level(0, -600, 0)], owners);
}

describe('C3 a flagged body RISING into the ground: the clamp clears the flag and the strict landing waits for a fall speed >= 0', () => {
  /**
   * `FUN_0059ad30` lifts the feet to the floor under the flag rising or not, and clears the bit (D:L456314-456323; r0004
   * D4:L497338-497345); the next frame's `FUN_0059b440` then runs its strict test, which lands only on a fall speed of 0
   * or more (D:L456513-456514). So a flagged body lifted while rising rides the floor up and lands later, on contact.
   * The body: walked off the ledge (flagged, `FALL_FLAG_READING`), given 100 u/s up, carried over the shelf's edge with
   * its feet under the shelf while still rising.
   */
  it('walked off a ledge, sent up at 100 u/s and lifted onto a higher shelf while rising: it rises on and lands on contact as it comes down, at a speed > 0', () => {
    const w = new Walker(stepWorld());
    expect(w.place(0, 21, 40)).toBe(true);
    w.state.yaw = 0;
    let n = 0;
    while (!w.airborne && n < 120) { w.tick({ forward: 1, right: 0, boost: false }); n++; }
    expect(w.airborne, 'walked off the ledge').toBe(true);
    w.tick(STILL); w.tick(STILL);                                 // the first air frame ends: the walk-off's flag is up
    w.state.vy = 100;
    let maxY = -Infinity, liftedRising = false, liftedFalling = false, apexSeen = false;
    n = 0;
    while (w.airborne && n < 600) {
      w.tick(STILL);
      n++;
      if (!w.airborne) break;
      maxY = Math.max(maxY, w.state.y);
      if (w.state.vy < 0) apexSeen = true;
      if (Math.abs(w.state.y - 40) < 1e-9) { if (apexSeen) liftedFalling = true; else liftedRising = true; }
    }
    expect(w.airborne).toBe(false);
    expect(w.state.y).toBeCloseTo(40, 6);                         // on the shelf
    expect(liftedRising, 'lifted onto the shelf while rising (the clamp, no sign test)').toBe(true);
    expect(maxY, 'rode the shelf up past its floor').toBeGreaterThan(41);
    expect(liftedFalling, 'coming down, no second lift: the flag was cleared, it lands on contact').toBe(false);
    expect(w.landing!.speed, 'landed falling, not at speed 0 mid-rise').toBeGreaterThan(1);
  });
});

/** Whether the walker's last tick ended a game frame of its flight (its frame clock's own word; read-only). */
const frameEnded = (w: Walker): boolean => (w as unknown as { airFrameEnded_: boolean }).airFrameEnded_;

/** A running jump on `world()` (40 ticks of the full stick, the press, 8 ticks past the wind-up), then lifted `lift`. */
function runningJump(lift: number): Walker {
  const w = new Walker(world());
  expect(w.place(0, 1, 0)).toBe(true);
  w.state.yaw = 0;
  for (let i = 0; i < 40; i++) w.tick({ forward: 1, right: 0, boost: false });
  expect(w.jump(), 'a running jump').toBe(true);
  expect(w.action?.name).toBe('launch');
  for (let i = 0; i < 8; i++) w.tick(STILL);                      // past the wind-up (JUMP_DELAY)
  w.state.y += lift;
  return w;
}

describe('(1) the air push waits for the game frame after the launch\'s pop (FUN_00550ef0: D:L418169 before D:L418193)', () => {
  /**
   * The second reader's finding (1) on C105 6a606ee91f, unchanged by C113. The driver `FUN_00550ef0` calls
   * `FUN_005af930` -- whose airborne branch tests the floor (`FUN_0059b440`, D:L466809) and then pushes `Jump fall` with the
   * flag (D:L466956-466970 -> `FUN_0057e050` D:L440726-440728) when neither 8 nor 9 is on top (D:L466816-466828) -- at
   * D:L418169, BEFORE the action's end `FUN_00582540` (D:L418193) pops a one-shot whose clip ran out (r0004: the same
   * order). So on the frame the launch's clip runs out the launch is still on top at the push's test; the first push comes
   * on the next frame, whose own floor test runs before it, unflagged. A contact on the frame after the pop lands on that
   * frame at its contact speed. Synthetic geometry; the port's mover; the frame read from its frame clock.
   */
  it('a running jump whose contact comes on the game frame after the launch\'s pop lands on that frame at its contact speed, never lifted', () => {
    // The flight with the floor out of reach: the pop's tick, and each frame's end height and speed.
    const a = runningJump(2000);
    const frames: { tick: number; y: number; speed: number }[] = [];
    let pop = -1, pushed = -1;
    for (let n = 1; n <= 200; n++) {
      a.tick(STILL);
      if (pop < 0 && a.action?.name !== 'launch') pop = n;
      if (pushed < 0 && a.action?.name === 'fall') pushed = n;
      if (frameEnded(a)) frames.push({ tick: n, y: a.state.y, speed: -a.state.vy });
    }
    expect(a.airborne, 'out of reach for 200 ticks').toBe(true);
    expect(pop, 'the launch ran out in the air').toBeGreaterThan(0);
    const P = frames.findIndex((f) => f.tick >= pop);              // the game frame the launch popped in
    expect(P).toBeGreaterThan(0);
    const [fp, fq] = [frames[P]!, frames[P + 1]!];
    expect(fq.speed, 'falling').toBeGreaterThan(0);
    // The same flight lifted so that frame P ends over the floor and frame P + 1 under it: the contact AT the pop's next frame.
    const b = runningJump(2000 - (fp.y + fq.y) / 2);
    let lifted = false, landedAt = -1;
    const between: (string | null)[] = [];                          // the action each tick after frame P's end, airborne
    for (let n = 1; n <= 200 && b.airborne; n++) {
      b.tick(STILL);
      if (n === fp.tick) expect(b.state.y, 'frame P ends over the floor').toBeGreaterThan(0);
      if (b.airborne && Math.abs(b.state.y) < 1e-9) lifted = true;
      if (n > fp.tick && b.airborne) between.push(b.action?.name ?? null);
      if (!b.airborne) landedAt = n;
    }
    expect(lifted, 'no frame-K lift: the push of the frame after the pop raises its flag after that frame\'s floor test').toBe(false);
    expect(landedAt, 'landed on the tick that ends frame P + 1').toBe(fq.tick);
    expect(b.landing!.speed, 'at the contact frame\'s speed, no g dt more').toBeCloseTo(fq.speed, 6);
    // What a watcher (the page's pose, the room's snapshot) meets between frame P's end and the landing: the state frame P
    // left -- nothing on top, the launch popped -- and never `Jump fall`, which the original does not push on a frame
    // whose floor test lands it.
    expect(between.length, 'a tick between frame P\'s end and the landing').toBeGreaterThan(0);
    expect(between, 'no `Jump fall` before the frame P + 1 floor test lands it').toEqual(between.map(() => null));
    // The stricter reader's action-timing finding (2026-12-16, on 51e748f689): the push is decided AFTER the frame's floor
    // test (D:L466809 before D:L466816-466817 and D:L466956-466969), so `Jump fall` appears on the tick that ENDS frame
    // P + 1, never on a tick between frame P's end and it (*was* the first tick after frame P's end, before its floor test).
    expect(pushed, 'the air push: on the tick that ends frame P + 1, after its floor test').toBe(fq.tick);
  });
});

/** Records every head-line height the walker's wall passes read (`headLine`, private: shadowed on the instance). */
function headSamples(w: Walker): number[] {
  const samples: number[] = [];
  const own = (Object.getPrototypeOf(w) as { headLine: () => number }).headLine;
  (w as unknown as { headLine: () => number }).headLine = function (this: Walker): number {
    const h = own.call(this);
    samples.push(h);
    return h;
  };
  return samples;
}

describe('(1b) the push frame\'s walls meet the fall clip\'s head, as the driver pushes before the actor pass\'s walls (D:L50925, D:L50929)', () => {
  /**
   * The cure's reader of 60a7739c28 (2026-12-16): the frame's driver pass (`FUN_0029f430`, priority 4.6, registered at
   * D:L50925; every body's slot +0x18, D:L145103-145105) runs `FUN_00550ef0`, whose airborne branch pushes `Jump fall` at
   * D:L418169; the actor pass (`FUN_0029f1a0`, priority 6.0, D:L50929; slot +0x20 then +0x24, D:L145064-145071) runs
   * `FUN_005506a0`, whose walls (`FUN_005483d0`, D:L417825) come before its floor probe (D:L417826). So the walls of the
   * push's frame meet the fall clip's posed head (`AIR_POSED_HEAD_READING.fall` at key 0, 15.830, + 2: 17.83), not the
   * standing idle's (19.394). The port decides the push after the frame's floor test (s10.11 (1)), after the walls: its
   * walls read the push the frame will make. Synthetic geometry; the port's mover; the head the walls read, sampled.
   */
  const FALL_HEAD = wallHeadLine('stand', { state: 'idle', forward: 0, right: 0, cls: -1 }, true, { name: 'fall', t: 0 });
  const IDLE = wallHeadLine('stand', { state: 'idle', forward: 0, right: 0, cls: -1 }, true, null);

  it('the frame after the launch\'s pop: every tick\'s walls read the fall clip\'s head, 17.83, not the idle\'s 19.394', () => {
    expect(FALL_HEAD).toBeCloseTo(17.83, 3);
    expect(IDLE).toBeCloseTo(19.394, 3);
    const w = runningJump(2000);
    const samples = headSamples(w);
    const perTick: { tick: number; ended: boolean; action: string | null; heads: number[] }[] = [];
    let pop = -1;
    for (let n = 1; n <= 200; n++) {
      samples.length = 0;
      w.tick(STILL);
      if (pop < 0 && w.action?.name !== 'launch') pop = n;
      perTick.push({ tick: n, ended: frameEnded(w), action: w.action?.name ?? null, heads: [...samples] });
    }
    expect(pop, 'the launch ran out in the air').toBeGreaterThan(0);
    const ends = perTick.filter((t) => t.ended).map((t) => t.tick);
    const P = ends.find((t) => t >= pop)!, Q = ends.find((t) => t > P)!;   // the pop's frame P ends at P, the next at Q
    const pushFrame = perTick.filter((t) => t.tick > P && t.tick <= Q);
    expect(pushFrame.length, 'the push\'s frame: two or three ticks').toBeGreaterThan(1);
    expect(pushFrame.at(-1)!.action, 'pushed on its last tick').toBe('fall');
    for (const t of pushFrame) {
      expect(t.heads.length, `tick ${t.tick}: the walls read the head`).toBeGreaterThan(0);
      for (const h of t.heads) expect(h, `tick ${t.tick}: the walls' head on the push's frame`).toBeCloseTo(FALL_HEAD, 6);
    }
  });

  it('a walk-off\'s first air frame: its walls read the fall clip\'s head too (the walk-off pushes the fall on its leaving tick)', () => {
    const w = new Walker(stepWorld());
    expect(w.place(0, 21, 40)).toBe(true);
    w.state.yaw = 0;
    let n = 0;
    while (!w.airborne && n < 120) { w.tick({ forward: 1, right: 0, boost: false }); n++; }
    expect(w.airborne, 'walked off the ledge').toBe(true);
    expect(w.action?.name, 'the walk-off\'s own push').toBe('fall');
    const samples = headSamples(w);
    let ended = false, ticks = 0;
    while (!ended && ticks < 4) {
      samples.length = 0;
      w.tick(STILL);
      ticks++;
      ended = frameEnded(w);
      expect(samples.length, `air tick ${ticks}: the walls read the head`).toBeGreaterThan(0);
      for (const h of samples) expect(h, `air tick ${ticks}`).toBeCloseTo(FALL_HEAD, 6);
    }
    expect(ended, 'the first air frame ended').toBe(true);
  });
});

describe('(3) the air push\'s pose step is a NAMED placeholder (FALL_AIR_PUSH_POSE_STEP_PLACEHOLDER; FUN_0059b870 D:L456611-456612)', () => {
  /**
   * The second reader's finding (3) on C105 6a606ee91f, unchanged by C113. Under the flag `FUN_0059b870` adds the last
   * frame's posed root height less this frame's to the altitude (D:L456611-456612), on the push's own frame too (the driver
   * advances the play, `FUN_0057a330` D:L418454, after the push at D:L418169). The frame before the push is the launch's
   * pop frame ((1)), and what is posed on it is unread: the step is a named stand-in, zero (research 151 s5). This pins that
   * the push's frame adds exactly the stand-in to the frames' own fall, and no other frame adds anything.
   */
  it('a flight outlasting the launch: each frame moves the height by its own speed, the push\'s frame by that plus the stand-in', () => {
    expect(FALL_AIR_PUSH_POSE_STEP_PLACEHOLDER).toBe(0);
    const w = runningJump(2000);
    const flagged = (): boolean => (w as unknown as { fleFlag_: boolean }).fleFlag_;
    let y = w.state.y, raised = 0, was = flagged();
    for (let n = 1; n <= 200; n++) {
      w.tick(STILL);
      if (!frameEnded(w)) continue;
      const extra = w.state.y - y - w.state.vy * F;
      const now = flagged();
      if (now && !was) { raised++; expect(extra, 'the push\'s frame: the stand-in').toBeCloseTo(FALL_AIR_PUSH_POSE_STEP_PLACEHOLDER, 9); }
      else expect(extra, `frame ending at tick ${n}: the frames' fall alone`).toBeCloseTo(0, 9);
      y = w.state.y; was = now;
    }
    expect(raised, 'the air push raised the flag once').toBe(1);
  });
});

/** A floor at y 0 with a 1 u seam across x 2.5..3.5 (no polygon there): a probe whose column falls in it misses. */
function seamWorld(): Grid {
  const level = (x0: number, x1: number): WorldPoly => ({
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([x0, 0, 600, x1, 0, 600, x1, 0, -600, x0, 0, -600]),
  });
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 300, cellsX: 4, cellsZ: 4, originX: -600, originZ: -600 };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 2, flags: 0x1001 }];
  return buildGrid(params, [], [], [level(-600, 2.5), level(3.5, 600)], owners);
}

describe('(4) the K + 1 frame lands on its own when one tick ends two game frames (the cure\'s reader of 970419aec1, an edge)', () => {
  /**
   * Frame K + 1 is an unflagged frame whose floor test lands it (D:L456496-456516). A tick that ends two game frames ran
   * K + 1's step and then the next frame's before any floor test, landing at K + 2's speed. No live caller ticks that long
   * (the page and the room tick at 1/60); held here so a longer tick cannot charge a frame more.
   */
  it('lifted on frame K, then one tick of two game frames: it lands at K + 1\'s speed, (K + 1) g dt, not (K + 2) g dt', () => {
    const w = new Walker(world());
    expect(w.place(0, 1, 0)).toBe(true);
    w.setAirborne(true, 0);
    w.state.y = 26;
    const pending = (): boolean => (w as unknown as { landPending_: boolean }).landPending_;
    for (let i = 0; i < 200 && !(w.airborne && pending()); i++) w.tick(STILL);
    expect(w.airborne && pending() && Math.abs(w.state.y) < 1e-9, 'frame K: lifted, the landing pending').toBe(true);
    const K = Math.round(-w.state.vy / (G * F));
    w.tick(STILL, 2 * F);                                         // one tick, two game frames
    expect(w.airborne, 'landed in that tick').toBe(false);
    expect(w.landing!.speed).toBeCloseTo((K + 1) * G * F, 6);
  });

  /**
   * The stricter reader's multi-frame finding (2026-12-16, on 51e748f689): the edge above tested K + 1's floor at the
   * column the tick STARTED on, before the tick's horizontal move, and stopped the frames there. A body carried off a lip
   * on that tick broke out on the old floor, then met no floor at its resolved column: the clock had consumed both frames,
   * gravity ran once. The original runs one tick a game frame, each moving the body and testing its floor at the frame's
   * own resolved column (`FUN_0059b440` D:L456496-456516 on the frame's move; the probe `FUN_005b0420` D:L467091-467103).
   * The body: placed 26 u up at rest with 60 u/s carried along +x (2 u a game frame), lifted on frame K over the upper
   * floor 1 u short of its lip; one tick of two game frames: K + 1 moves it past the lip, over a floor 500 u under, and
   * does not land; K + 2 falls on. No live caller ticks that long (the page and the room tick at 1/60). Synthetic geometry.
   */
  it('lifted on frame K 1 u short of a lip, carried at 60 u/s, then one tick of two game frames: both frames step, past the lip, unlanded', () => {
    const toK = (w: Walker): void => {
      expect(w.place(0, 1, 0)).toBe(true);
      w.state.vx = 60; w.state.vz = 0;                            // carried into the air by `takeOff`
      w.setAirborne(true, 0);
      w.state.y = 26;
      const pending = (): boolean => (w as unknown as { landPending_: boolean }).landPending_;
      for (let i = 0; i < 200 && !(w.airborne && pending()); i++) w.tick(STILL);
      expect(w.airborne && pending() && Math.abs(w.state.y) < 1e-9, 'frame K: lifted, the landing pending').toBe(true);
    };
    const flat = new Walker(world());
    toK(flat);
    const xK = flat.state.x;
    const w = new Walker(lipWorld(xK + 1));
    toK(w);
    expect(w.state.x, 'the same flight up to frame K').toBeCloseTo(xK, 9);
    const vyK = w.state.vy, yK = w.state.y;
    w.tick(STILL, 2 * F);                                         // one tick, two game frames
    expect(w.state.x, 'carried past the lip').toBeGreaterThan(xK + 1);
    expect(w.airborne, 'K + 1 met no floor at its resolved column: still in the air').toBe(true);
    const v1 = vyK - G * F, v2 = v1 - G * F;
    expect(w.state.vy, 'two game frames, two gravity steps').toBeCloseTo(v2, 6);
    expect(w.state.y, 'each frame moved the height by its own speed').toBeCloseTo(yK + (v1 + v2) * F, 6);
  });
});

/** An upper floor at y 0 for x under `lip`, a lower one 500 u under it past `lip`: a body carried over the lip drops. */
function lipWorld(lip: number): Grid {
  const level = (x0: number, x1: number, y: number): WorldPoly => ({
    modelName: 'worldmodel', path: 'worldmodel/floor', region: 0, ditype: 3, material: 25, ptcount: 4, cameratype: 0,
    points: Float32Array.from([x0, y, 600, x1, y, 600, x1, y, -600, x0, y, -600]),
  });
  const params: GridParams = { atomCount: 8192, posts: 16, cellDim: 300, cellsX: 4, cellsZ: 4, originX: -600, originZ: -600 };
  const owners: CollisionOwner[] = [{ modelName: 'worldmodel', path: 'worldmodel/floor0', first: 0, count: 2, flags: 0x1001 }];
  return buildGrid(params, [], [], [level(-600, lip, 0), level(lip, 600, -500)], owners);
}

describe('(2) a probe miss ON the push\'s frame clears the flag that frame\'s push set (FUN_005b0420 D:L467096-467097; D4:L508317-508318)', () => {
  /**
   * The second reader's finding (2) on C105 6a606ee91f; C113's placed arm ([c]) takes the same path. The frame's tasks run the
   * driver pass (`FUN_0029f430`, priority 4.6, every body's slot +0x18: `FUN_00550ef0`, D:L145103-145105) before the
   * actor pass (`FUN_0029f1a0`, priority 6.0: slot +0x20 `FUN_005506a0`, then +0x24 `FUN_00550570`, D:L145064-145071),
   * whose `FUN_005b0420` (D:L417771) reads the frame's probe; its miss branch clears bit 1 (D:L467096-467097; r0004
   * D4:L508317-508318). So a miss on the push's own frame clears the flag the driver set earlier in that frame, and the
   * fall lands on its contact. The body: placed 26 u up at rest with 60 u/s carried along +x; the port's first air frame
   * spans three ticks (its frame clock from 0), so that frame's probe falls at x 3, in the seam, and every later frame's at
   * x 2, 4, 6 ... on the floor. Synthetic geometry; the port's mover.
   */
  it('a placed body whose first air frame\'s probe misses falls unflagged: it lands on its contact frame K at K g dt, never lifted', () => {
    const w = new Walker(seamWorld());
    expect(w.place(0, 1, 0)).toBe(true);
    w.state.vx = 60; w.state.vz = 0;                              // carried into the air by `takeOff`
    w.setAirborne(true, 0);
    w.state.y = 26;
    let missed = false, n = 0;
    while (n < 3) { w.tick(STILL); n++; }
    missed = Math.abs(w.state.x) < 1e-9;                          // the miss put x back at the last hit (D:L467091-467103)
    expect(missed, 'frame 1\'s probe at x 3 missed and put the body back at x 0').toBe(true);
    const { lifted } = fallToLanding(w);
    expect(w.state.x, 'later frames\' probes hit: the body moved on').toBeGreaterThan(3.5);
    expect(lifted, 'no frame-K lift: the miss cleared the push\'s flag on its own frame').toBe(false);
    expect(w.landing!.speed).toBeCloseTo(contactFrame(26) * G * F, 6);
  });
});

describe('[a] the running jump, the dive and the blast knock flag their own push, in BOTH builds (research 151 s10.2) -- HELD', () => {
  /**
   * Both builds set the flag at these pushes: the running jump (r0001 `FUN_0057e1b0` D:L440824-440825, its speed >= 15
   * branch; r0004 `FUN_00583490` D4:L481401), the dive (`FUN_0057e540` D:L440909-440910; D4:L481470) and the blast knock
   * (`FUN_0057e770` D:L441065-441066; D4:L481694). Built and reverted on agent/fall-landing-frame (4e4c4a113a, reverted
   * a879c17901): two capture-scored specs of the original's running jump (r0004, ac, 2026-11-04), BOTH FLIGHTS INTO A
   * FACE, fail with it -- the M51 ditch jump's landing z (the capture 830.15; unflagged 830.057, flagged 829.51) and the
   * M51 guardwall 17.43 case (flagged, the port landed mid-rise at tick 19 at speed 0, the guards of the C3 case below
   * then missing). They say nothing of a FLAT running jump. Unread: r0004's two clearers with no r0001 counterpart found,
   * `FUN_005acbb0` (D4:L503253) and `FUN_005b7cc0` (D4:L509296). Settled by the ditch record (ditch-capture-2's
   * per-frame rows) or PC 1's flat running jump with the flag logged.
   */
  it.todo('a flat running jump (D:L440824-440825; D4:L481401): flagged at its push in both builds, lifted on its contact frame, landing a game frame later -- held: the two measured running jumps, both into a face, land on contact');
  it.todo('a dive (D:L440909-440910; D4:L481470): flagged at its push in both builds -- held with the jump');
  it.todo('a blast knock up off flat ground (D:L441065-441066; D4:L481694): flagged at its push in both builds -- held with the jump');
});
