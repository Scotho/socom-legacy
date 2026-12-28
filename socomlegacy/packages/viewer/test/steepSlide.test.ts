import { describe, expect, it } from 'vitest';
import type { Command } from '../src/net/protocol';
import {
  SLIDE_DISC_SURFACE_KIND, SLIDE_SPAN_MEASURE_READING, SLIDE_SPAN_MIN, slideEligible, slideSpanOf, slideStep, steepGroundFrame,
} from '../src/steepSlide';
import { JUMP_SPEED_SLIDE_READING, RUNNING_JUMP_SPEED } from '../src/mover';
import { SEAL_TUNING_DEFAULTS } from '../src/physics';
import { poly, scene, still } from './parity/world';

/** A floor rising along +x (physics.test.ts's `up`): downhill is −x. */
function up(degrees: number): [number, number, number] {
  const a = (degrees * Math.PI) / 180;
  return [-Math.sin(a), Math.cos(a), 0];
}

/**
 * One plane, y = 0 at x = 0 and y = height at x = run, so the vertical span is `height`. Every ground polygon of this file
 * is wound with its own normal up, as the disc's ground is: `scene` gives its owners a node's flag word and the down probe
 * is one-sided on a node (research 281 s8, `@s2u/scene` probe.ts `firstHit`). (The slopes and the prone case's flat were
 * wound face-down, met only while the probe took either side.)
 */
function ramp(height: number, degrees: number, ditype = 3) {
  const run = height / Math.tan(degrees * Math.PI / 180);
  const q = scene([poly('slope', [0, 0, -20, 0, 0, 20, run, height, 20, run, height, -20], ditype)]);
  const x = run * 0.5, y = height * 0.5;
  expect(q.walker.place(x, y + 1, 0)).toBe(true);
  return q;
}

describe('steep-ground slide (research 201 §3, §27.3)', () => {
  const g = SEAL_TUNING_DEFAULTS.gravity, dt = 1 / 60, a60 = (60 * Math.PI) / 180;
  const n60 = up(60);

  it('from rest on 60°, thirty ticks reach g/4 and the clip', () => {
    let speed = 0, clip = false;
    for (let i = 0; i < 29; i++) ({ speed, clip } = slideStep(speed, n60, dt, 0, 0, g));
    expect(clip).toBe(false);
    ({ speed, clip } = slideStep(speed, n60, dt, 0, 0, g));
    expect(speed).toBeCloseTo(g / 4, 6);
    expect(clip).toBe(true);
  });

  it('projects the entry velocity once, then only accelerates, and displaces downhill', () => {
    const first = slideStep(0, n60, dt, -10, 0, g);
    const gain = (1 - Math.cos(a60)) * g * dt;
    // The fall line's horizontal part has length n_y, so the entry is n_y · (v_h · ĥ): 5 on 60°, not 10.
    expect(first.speed).toBeCloseTo(10 * Math.cos(a60) + gain, 6);
    expect(first.dx).toBeLessThan(0);
    expect(first.dz).toBeCloseTo(0, 8);
    const later = slideStep(first.speed, n60, dt, 80, 0, g);
    expect(later.speed).toBeCloseTo(first.speed + gain, 6);
  });

  it('kind 1 never slides; kind 0 slides on flat ground; a 3-tall face is prone-only; no extent slides', () => {
    const steep = Math.cos((51 * Math.PI) / 180);
    expect(slideEligible(steep, 40, false, 1)).toBe(false);
    expect(slideEligible(1, 0, false, 0)).toBe(true);
    expect(slideEligible(1, 40, false, SLIDE_DISC_SURFACE_KIND)).toBe(false);
    expect(slideEligible(steep, 3, false)).toBe(false);
    expect(slideEligible(steep, 3, true)).toBe(true);
    expect(slideEligible(steep, SLIDE_SPAN_MIN, false)).toBe(true);
    expect(slideEligible(steep, null, false)).toBe(true);
    expect(slideEligible(Math.cos((49 * Math.PI) / 180), 40, false)).toBe(false);
    expect(steepGroundFrame({
      normalY: steep, normal: up(51), span: 3, prone: false, speed: 0, dt, vx: 0, vz: 0,
    }).sliding).toBe(false);
  });

  it(`measures span by ${SLIDE_SPAN_MEASURE_READING}`, () => {
    const points = [0, 0, -1, 2, 3, -1, 2, 3, 1, 0, 0, 1];
    expect(slideSpanOf(points, 1, 0, 'vertices')).toBe(3);
    // A planar quad: the feet's column meets the high and low edges, so the span is the full height.
    expect(slideSpanOf(points, 1, 0, 'column')).toBe(3);
    expect(slideSpanOf(points, 10, 10, 'column')).toBeNull();
    expect(SLIDE_SPAN_MEASURE_READING).toBe('column');
  });

  it('a standing body on a 60° face at least 4 tall reaches the clip speed; the stick does not climb it', () => {
    const s = ramp(40, 60, 1);
    const start = s.walker.state.x;
    for (let i = 0; i < 30; i++) s.walker.tick(still);
    expect(s.walker.state.x).toBeLessThan(start);
    // The quad's unit normal is a hair off cos 60°, so tick 30 lands on g/4 within 1e-4 and the clip is the next compare.
    expect(s.walker.slideSpeed).toBeCloseTo(g / 4, 4);
    expect(s.walker.slideClip).toBe(s.walker.slideSpeed > g / 4);   // strictly over (D4:L455797; Codex C117 (2))
    if (!s.walker.slideClip) s.walker.tick(still);
    expect(s.walker.slideClip).toBe(true);
    expect(s.walker.action).toBeNull();
    const pushed = ramp(40, 60, 1);
    pushed.walker.state.yaw = -90;
    const at = pushed.walker.state.x;
    for (let i = 0; i < 15; i++) pushed.walker.tick({ forward: 1, right: 0, boost: false });
    expect(pushed.walker.state.x).toBeLessThan(at);
  });

  it('a 3-tall steep face holds a standing body and pushes a prone one off it (R4P-107); 4 tall slides standing', () => {
    const stand = ramp(3, 60, 1);
    const at = stand.walker.state.x;
    for (let i = 0; i < 30; i++) stand.walker.tick(still);
    expect(stand.walker.state.x).toBeCloseTo(at, 6);
    expect(stand.walker.slideSpeed).toBe(0);
    // R4P-107 (`STEEP_FLOOR_CONTACT_PRONE_READING`; r4 0x5542e0-0x554328): r0004 pushes a prone body whose slide has not
    // started off the face, max(7, |8 x back . n|) x 0.7 along the normal, in one tick -- off this 3-tall face onto the
    // flat at its foot, no slide left. The lone ramp has no floor for the push to land on, so this case stands it on a
    // flat floor (a map's face has ground at its foot). *Was* (the prone exemption): the body started the slide here.
    const run3 = 3 / Math.tan(a60);
    const prone = scene([
      poly('flat', [-40, 0, -40, -40, 0, 40, 0, 0, 40, 0, 0, -40], 1),
      poly('slope', [0, 0, -20, 0, 0, 20, run3, 3, 20, run3, 3, -20], 1),
    ]);
    expect(prone.walker.place(run3 * 0.5, 1.5 + 1, 0)).toBe(true);
    prone.walker.stance = 'prone';
    const from = prone.walker.state.x;
    prone.walker.tick(still);
    expect(prone.walker.state.x).toBeLessThan(from - 3);
    expect(prone.walker.state.y).toBeCloseTo(0, 3);                // on the flat at the face's foot
    prone.walker.tick(still);
    expect(prone.walker.slideSpeed).toBe(0);                         // the flat stops the slide the next tick
    expect(prone.walker.stance).toBe('prone');
    const tall = ramp(4, 60, 1);
    const foot = tall.walker.state.x;
    tall.walker.tick(still);
    expect(tall.walker.state.x).toBeLessThan(foot);
  });

  /**
   * R0004-MOVER HandleSliding (research 391 s16), the re-pin of the two exit-landing cases below.
   * - *Pinned before*: a 60-degree slope meeting a level floor at its foot (`lip` 0, faces wound down) slid onto the
   *   floor and its exit landed -- r0001's exit, which lands whenever the speed is over `land_fall_rate`
   *   (`FUN_0054edf0` D:L417102-417103).
   * - *Why r0004 no longer lands there*: its floor search zeroes the speed when the floor under the frame's destination
   *   is walkable and above the probe point (the feet less the frame's distance; `r0004:0x00553be0` D4:L455792-455795),
   *   so the next frame's exit (D4:L455699-455703) finds the speed 0. Each case now pins that at `lip` 0.
   * - *The control that still lands*: the same slope over a 2-tall lip. The floor is then under the probe point, so the
   *   search does not stop the slide, the walk steps down onto the floor (`ground_touch_distance` 8) and the exit lands --
   *   the exit landing r0004 keeps, whose properties each case goes on pinning.
   */
  const lipped = (lip = 2) => {
    const degrees = 60, run = 6, height = run * Math.tan(degrees * Math.PI / 180);
    const s = scene([
      poly('flat', [-40, 0, 40, 0, 0, 40, 0, 0, -40, -40, 0, -40], 1),
      poly('slope', [0, lip, 20, run, lip + height, 20, run, lip + height, -20, 0, lip, -20], 1),
    ]);
    const x = run * 0.85, y = lip + x * Math.tan(degrees * Math.PI / 180);
    expect(s.walker.place(x, y + 1, 0)).toBe(true);
    return { s, x };
  };

  it('leaving over a lip onto gentler ground faster than land_fall_rate is a landing, and the swap is refused while sliding', () => {
    // r0004 (D4:L455792-455795): met at its foot (no lip), the level floor stops the slide and nothing lands.
    const foot = lipped(0);
    let peak = 0;
    for (let i = 0; i < 80; i++) { foot.s.walker.tick(still); peak = Math.max(peak, foot.s.walker.slideSpeed); }
    expect(peak).toBeGreaterThan(SEAL_TUNING_DEFAULTS.land_fall_rate);
    expect(foot.s.walker.landing, 'no exit landing at the foot (r0004)').toBeNull();
    expect(foot.s.walker.slideSpeed).toBe(0);
    // The control: over the lip the exit lands.
    const { s, x } = lipped();
    s.walker.tick(still);
    expect(s.walker.swapWeapon('pistol')).toBeNull();
    let landing = s.walker.landing;
    for (let i = 0; i < 80 && !landing; i++) {
      s.walker.tick(still);
      landing = s.walker.landing;
    }
    expect(landing).not.toBeNull();
    expect(landing!.speed).toBeGreaterThan(SEAL_TUNING_DEFAULTS.land_fall_rate);
    expect(landing!.speed).toBeLessThan(SEAL_TUNING_DEFAULTS.land_hard_fall_rate);
    expect(landing!.kind).toBe('hard');
    expect(landing!.clip).toBe('land');
    expect(s.walker.slideSpeed).toBe(0);
    expect(s.walker.state.x).toBeLessThan(x);
  });

  it('a wall across a 60° ramp stops the body and clears the slide speed', () => {
    const degrees = 60, height = 40;
    const run = height / Math.tan(degrees * Math.PI / 180);
    const wallX = 8;
    const s = scene([
      poly('slope', [0, 0, -20, 0, 0, 20, run, height, 20, run, height, -20], 1),
      // Wound to face +x, toward the body sliding -x: a hull face is met only from its front (research 281 s4.3; SEGMENT-BODY).
      poly('wall', [wallX, -10, -30, wallX, 80, -30, wallX, 80, 30, wallX, -10, 30], 2),
    ]);
    // SEGMENT-BODY: laid 0.95 up the ramp, not 0.75. Sliding down backwards (facing uphill, yaw -90) the body's centre line
    // takes the backing reach, 1.1 x 1.75 x 1.4 r = 9.43 (`SEGMENT_BODY_READING`, D:L415354-415371): laid 9.32 off the
    // wall at 0.75, it was held on its first tick and never slid. From 0.95 it slides, then the wall stops it.
    const x = run * 0.95, y = x * Math.tan(degrees * Math.PI / 180);
    expect(s.walker.place(x, y + 1, 0)).toBe(true);
    s.walker.state.yaw = -90;
    for (let i = 0; i < 180; i++) s.walker.tick(still);
    const stopped = s.walker.state.x;
    expect(stopped).toBeGreaterThan(wallX);
    expect(stopped).toBeLessThan(x);
    expect(stopped - wallX, 'held at the backing reach, off the wall').toBeGreaterThan(9.43);
    // FUN_005483d0 zeroes the speed when the resolved y is in [0, 0.01), so it does not keep climbing.
    expect(s.walker.slideSpeed).toBe(0);
    const yStopped = s.walker.state.y;
    // LATER 590 (closed 2026-11-05): the swap is asked at the stop, the slide speed 0 (`FUN_005b4340` code 4 refuses it
    // over 0.001). Was asked after the uphill press below, when the steep-rise refusal (W2.2b, no source) held the body.
    expect(s.walker.swapWeapon('pistol')).not.toBeNull();
    for (let i = 0; i < 120 && (s.walker as unknown as { action_: unknown }).action_ !== null; i++) s.walker.tick(still);
    expect((s.walker as unknown as { action_: unknown }).action_, 'the swap played out').toBeNull();
    let maxX = s.walker.state.x, maxY = s.walker.state.y;
    for (let i = 0; i < 60; i++) {
      s.walker.tick({ forward: 1, right: 0, boost: false });
      maxX = Math.max(maxX, s.walker.state.x); maxY = Math.max(maxY, s.walker.state.y);
    }
    // It does not climb. LATER 590: the walk compares no rise (`FUN_005b5d40` D:L470163-470290) and this slope is ditype 1,
    // which the segments do not test, so each uphill step is taken and the slide starts from its velocity's part along the
    // fall line and brings it back (`FUN_0054edf0`, research 201 s3): the body treads in place, measured at most 0.132 up
    // the slope in x and 0.228 in y over the stop, never nearer the wall. (Was: neither x nor y rose, to 1e-4, under the
    // refusal; SEGMENT-BODY's first uphill tick let the slide take one more step down, -0.0099 in x and -0.017 in y.)
    // LATER 1194 (the walls once a game frame, H404 (b)): measured at most 0.157 up the slope in x and 0.272 in y; the
    // port's output.
    expect(maxX).toBeLessThanOrEqual(stopped + 0.2);
    expect(maxY).toBeLessThanOrEqual(yStopped + 0.3);
    expect(s.walker.state.x - wallX).toBeGreaterThan(9.43);
  });

  it('LATER 676 (JUMP_SPEED_SLIDE_READING): a body sliding over 15 with the stick idle is refused the jump by the slope first', () => {
    // The speed test reads the clip velocity before the slide (`'clip'`); which arm is the original's is unread. A disc
    // surface (kind 4) slides only steeper than `max_slope`, where `FUN_0057e1b0`'s slope test (`+0x1348`) refuses the
    // jump before the speed is read, so neither arm decides a press here.
    expect(JUMP_SPEED_SLIDE_READING).toBe('clip');
    for (const degrees of [52, 60]) {
      const s = ramp(40, degrees, 1);
      for (let i = 0; i < 25; i++) s.walker.tick(still);
      expect(s.walker.slideSpeed).toBeGreaterThan(RUNNING_JUMP_SPEED);
      expect(s.walker.jump()).toBe(false);
      expect(s.walker.airborne).toBe(false);
    }
  });

  it('a grenade throw started mid-slide keeps moving downhill', () => {
    const s = ramp(40, 60, 1);
    for (let i = 0; i < 10; i++) s.walker.tick(still);
    const speed = s.walker.slideSpeed, x = s.walker.state.x;
    expect(speed).toBeGreaterThan(10);
    expect(s.walker.hold('seal_throwgrenade')).toBe(true);
    for (let i = 0; i < 20; i++) s.walker.tick(still);
    expect(s.walker.holding?.clip).toBe('seal_throwgrenade');
    expect(s.walker.state.x).toBeLessThan(x);
    expect(s.walker.slideSpeed).toBeGreaterThan(speed);
  });

  it('the slide exit lands without the 0.4 s jump lock, and a slow push still soft-lands', () => {
    const off = (stick: number, lip = 2) => {
      const { s } = lipped(lip);                                 // over the lip: the exit landing r0004 keeps
      const input = { forward: stick, right: 0, boost: false };
      let landing = s.walker.landing;
      for (let i = 0; i < 80 && !landing; i++) {
        s.walker.tick(input);
        landing = s.walker.landing;
      }
      return { s, landing };
    };
    // r0004 (D4:L455792-455795): met at its foot, neither push lands.
    expect(off(0.25, 0).landing).toBeNull();
    expect(off(1, 0).landing).toBeNull();
    // The control, over the lip. Not idle (past 0.03) but under 20 u/s, so FUN_005af590's slow-velocity branch still plays Jump land.
    const slow = off(0.25);
    expect(slow.landing).not.toBeNull();
    expect(slow.landing!.clip).toBe('land');
    // A full stick plays no clip, and this exit does not write the airborne landing's jump lock.
    const pushed = off(1);
    expect(pushed.landing).not.toBeNull();
    expect(pushed.landing!.clip).toBeNull();
    pushed.s.walker.tick({ forward: 1, right: 0, boost: false });
    expect(pushed.s.walker.jump()).toBe(true);
  });

  it('the room sim and a direct tick stop the slide on the same tick (R0004-MOVER HandleSliding, D4:L455792-455795)', () => {
    // The one `Walker` on both sides: page (a direct tick) and room (`MoverSim.apply`) meet the walkable floor at the
    // slope's foot, zero the speed on the same tick and land neither. Not covered (LATER): the same across a rewind.
    const page = lipped(0), room = lipped(0);
    const cmd = (seq: number): Command => ({ seq, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 });
    let pageStop = -1, roomStop = -1, pagePrev = 0, roomPrev = 0;
    for (let i = 0; i < 80; i++) {
      page.s.walker.tick(still);
      room.s.sim.apply(cmd(i + 1));
      const p = page.s.walker, r = room.s.walker;
      expect(r.state.x).toBeCloseTo(p.state.x, 6);
      expect(r.state.y).toBeCloseTo(p.state.y, 6);
      expect(r.slideSpeed).toBeCloseTo(p.slideSpeed, 6);
      if (pageStop < 0 && pagePrev > SEAL_TUNING_DEFAULTS.land_fall_rate && p.slideSpeed === 0) pageStop = i;
      if (roomStop < 0 && roomPrev > SEAL_TUNING_DEFAULTS.land_fall_rate && r.slideSpeed === 0) roomStop = i;
      pagePrev = p.slideSpeed; roomPrev = r.slideSpeed;
    }
    expect(pageStop, 'the page stops').toBeGreaterThan(0);
    expect(roomStop).toBe(pageStop);
    expect(page.s.walker.landing).toBeNull();
    expect(room.s.walker.landing).toBeNull();
  });

  it('the room sim and a direct tick take the same slide', () => {
    const page = ramp(40, 60, 1), room = ramp(40, 60, 1);
    const cmd = (seq: number): Command => ({ seq, forward: 0, right: 0, yaw: 0, pitch: 0, turn: 0, buttons: 0, stance: 0, weapon: 0 });
    for (let i = 0; i < 20; i++) {
      page.walker.tick(still);
      room.sim.apply(cmd(i + 1));
    }
    expect(room.walker.state.x).toBeCloseTo(page.walker.state.x, 6);
    expect(room.walker.state.y).toBeCloseTo(page.walker.state.y, 6);
    expect(room.walker.state.z).toBeCloseTo(page.walker.state.z, 6);
    expect(room.walker.slideSpeed).toBeCloseTo(page.walker.slideSpeed, 6);
  });
});
