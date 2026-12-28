import { describe, expect, it } from 'vitest';
import {
  climbOf, FOLLOW_NEAR, FOLLOW_START_ALLOWANCE, followerKept, followRestReach, leaderTrail, HOSTAGE_FOLLOW_STATE, HOSTAGE_RESCUED_STATE, markCounts, ORDER_FOLLOW, ORDER_HOLD, ORDER_KEY, ORDER_PITCH_SWEEP,
  orderTap, reachedAlongLeg, rescuedCount, standOn, waypoints, walkStallClock, WALKTO_PASSED_REACH, yawToward, type V3,
} from '../e2e/hostageRoundOps';

/**
 * DF-12 (product track: a test instrument of the two-client Extraction round specs, `../e2e/desertGloryRound.spec.ts` and
 * `../e2e/fishHookRound.spec.ts`; nothing the game does changes): the pure parts of the hostage ops the specs drive a page
 * with -- the order's tap, the aim, the walk's waypoints off the room's route, and the readers of a page's HUD marks and
 * hostage list. The page-driving parts (`../e2e/sceneRoundRig.ts` `orderFollow`, `walkTo`, `waitRescued`, `zoneOf`) run
 * only in a browser.
 */
describe('DF-12: the hostage round ops, pure (e2e/hostageRoundOps.ts)', () => {
  it("walkTo's arrival: within the point, or past its square line and within 12 of it -- not a window the reads can step over", () => {
    // The real-GPU red (desertGloryRound.spec.ts:160, shadow's A4500, 9 of 9 on 2026-11-10): the deck's last point on its
    // east edge, (1690, 30, 1440), within 3; the body crossed the edge and dropped between two reads, to (1690, 0, 1447),
    // never read within 3, and the point 30 above was left unreachable. Past its square line, 7 from it: reached --
    // whatever the leg's start within the previous point's window (the review's (1678, 1432): 6.35 off the leg's line).
    expect(WALKTO_PASSED_REACH).toBe(12);
    expect(reachedAlongLeg([1680, 30, 1430], [1690, 30, 1440], [1690, 0, 1447], 3)).toBe(true);
    expect(reachedAlongLeg([1678, 30, 1432], [1690, 30, 1440], [1690, 0, 1447], 3)).toBe(true);
    expect(reachedAlongLeg([1680, 30, 1433], [1690, 30, 1440], [1690, 0, 1447], 3)).toBe(true);
    expect(reachedAlongLeg([0, 0, 0], [0, 0, -10], [0.5, 0, -14], 3)).toBe(true);     // straight past, 4.0 from it
    expect(reachedAlongLeg([0, 0, 0], [0, 0, -10], [1, 0, -8], 3)).toBe(true);        // within 3, short of it
    expect(reachedAlongLeg([0, 0, 0], [0, 0, -10], [0, 0, -6], 3)).toBe(false);       // short and outside 3
    expect(reachedAlongLeg([0, 0, 0], [0, 0, -10], [20, 0, -12], 3)).toBe(false);     // past it, but 20.1 from it
    expect(reachedAlongLeg([0, 0, 0], [0, 0, -10], [0, 0, -30], 3)).toBe(false);      // past it, but slid 20 beyond
    expect(reachedAlongLeg([0, 0, 0], [0, 0, -10], [0, 0, 5], 3)).toBe(false);        // behind the start
    expect(reachedAlongLeg([5, 0, 5], [5, 0, 5], [5, 0, 9], 3)).toBe(false);          // no leg (standing on it): within only
    expect(reachedAlongLeg([5, 0, 5], [5, 0, 5], [5, 0, 7], 3)).toBe(true);
  });

  it("the order is the development keyboard's X tapped (down, 32 ms, up) as `hostageOrder.spec.ts` taps it; FOLLOW 4, HOLD 5; state 9 follows, 0x11 rescued", () => {
    expect(ORDER_KEY).toBe('KeyX');
    expect(orderTap()).toEqual([{ down: 'KeyX' }, { wait: 32 }, { up: 'KeyX' }]);
    expect([ORDER_FOLLOW, ORDER_HOLD]).toEqual([4, 5]);
    expect([HOSTAGE_FOLLOW_STATE, HOSTAGE_RESCUED_STATE]).toEqual([9, 0x11]);
  });

  it('the aim: the yaw toward a point in the walk\'s convention (0 faces -z, 90 faces -x), and the pitch sweep 0 down to -69 by 3', () => {
    const o: V3 = [10, 0, 10];
    expect(yawToward(o, [10, 5, 0])).toBeCloseTo(0, 6);
    expect(yawToward(o, [0, 0, 10])).toBeCloseTo(90, 6);
    expect(yawToward(o, [20, 0, 10])).toBeCloseTo(-90, 6);
    expect(Math.abs(yawToward(o, [10, 0, 20]))).toBeCloseTo(180, 6);
    expect(ORDER_PITCH_SWEEP[0]).toBe(0);
    expect(ORDER_PITCH_SWEEP.at(-1)).toBe(-69);
    expect(ORDER_PITCH_SWEEP).toHaveLength(24);
    for (let i = 1; i < ORDER_PITCH_SWEEP.length; i++) expect(ORDER_PITCH_SWEEP[i - 1]! - ORDER_PITCH_SWEEP[i]!).toBe(3);
  });

  it("the walk's waypoints: the route's points thinned to one per `step` u of the last kept, the last always kept; none for an empty route", () => {
    const route: V3[] = [[0, 0, 0], [3, 0, 0], [6, 0, 0], [12, 0, 0], [13, 0, 0], [13, 0, 2]];
    expect(waypoints(route, 5)).toEqual([[6, 0, 0], [12, 0, 0], [13, 0, 2]]);
    expect(waypoints(route, 0)).toEqual(route.slice(1));
    expect(waypoints([[1, 2, 3]], 5)).toEqual([[1, 2, 3]]);
    expect(waypoints([], 5)).toEqual([]);
  });

  it("the order's stand: the point `d` u along a route from its first point (the hostage's feet), the height between its ends; the route's end when it is shorter", () => {
    const route: V3[] = [[0, 0, 0], [0, 0, 10], [10, 4, 10]];
    expect(standOn(route, 5)).toEqual([0, 0, 5]);
    expect(standOn(route, 15)).toEqual([5, 2, 10]);
    expect(standOn(route, 100)).toEqual([10, 4, 10]);
    expect(standOn([[1, 2, 3]], 15)).toEqual([1, 2, 3]);
  });

  it("a route's climb: the steepest rise over run between consecutive points (a link a walk cannot take reads high); 0 for one point", () => {
    expect(climbOf([[0, 0, 0], [10, 5, 0], [20, 5, 0]])).toBeCloseTo(0.5, 6);
    expect(climbOf([[0, 0, 0], [0, 30, 0]])).toBe(30);           // no run: the rise over 1 u
    expect(climbOf([[0, 0, 0]])).toBe(0);
  });

  it("the HUD's marks read: `ret_hostage.tif` (type 4, one per living hostage not rescued) and `ret_extraction.tif` (type 6, one per kind-1 zone) counted apart", () => {
    const marks = [
      { bitmap: 'ret_hostage.tif' }, { bitmap: 'ret_hostage.tif' }, { bitmap: 'ret_extraction.tif' },
      { bitmap: 'ret_extraction.tif' }, { bitmap: 'ret_bomb.tif' },
    ];
    expect(markCounts(marks)).toEqual({ hostage: 2, extraction: 2 });
    expect(markCounts(undefined)).toEqual({ hostage: 0, extraction: 0 });
  });

  it("the page's rescue count: hostages whose AI top state is 0x11, dead ones not counted", () => {
    expect(rescuedCount([{ ai: 0x11, alive: true }, { ai: 9, alive: true }, { ai: 0x17, alive: true }])).toBe(1);
    expect(rescuedCount([{ ai: 0x11, alive: true }, { ai: 0x11, alive: false }])).toBe(1);
    expect(rescuedCount([])).toBe(0);
  });

  it("DF-13 box 2: the follower kept -- rescued, or following within its rest reach, or following and not yet off the order's spot (the trail's 8-cell start)", () => {
    const from: V3 = [2124.58, 179.78, 791.81], seal: V3 = [2185.2, 179, 791.81];
    const x = (at: V3, ai = HOSTAGE_FOLLOW_STATE, rescued = false) => ({ at, ai, rescued });
    // The reach: the room's follower (match hostageFollow.ts, slot 0 -- extraction.ts steps every follower in it) rests at
    // most (2 + 2) diagonal cells off the leader's cell (formation [2, 2], FOLLOW_SLOTS_READING), plus half a cell for the
    // leader's place in his own, plus its arrival radius 1.25 x 15, plus the idle wait's one cell (idleMove): 92.39. It was
    // 60, under that: Desert Glory's Hostage rested 60.1 u from a still SEAL for 25 s, following (shadow's A4500,
    // 2026-11-10, agent/walkto-pass 01600d7cc).
    expect(followRestReach(0)).toBeCloseTo(4 * 10 * Math.SQRT2 + 5 * Math.SQRT2 + 18.75 + 10, 9);
    expect(FOLLOW_NEAR).toBeCloseTo(92.39, 2);
    expect(FOLLOW_START_ALLOWANCE).toBe(10);                                      // trailStart 8 + 2 sampled cells
    expect(followerKept(x([1288.7, 0, 1680.3]), [1228.6, 0, 1681.4], [1750.26, 50.99, 1179.72], 40)).toBe(true); // that 60.1
    expect(followerKept(x(from), seal, from, 5)).toBe(true);                      // ordered, the trail under 8 cells
    expect(followerKept(x(from), seal, from, 10)).toBe(true);                     // unmoved but 60.6 u off: within the reach
    expect(followerKept(x([from[0] - 40, from[1], from[2]]), seal, from, 10)).toBe(false); // off its spot and 100.6 u back
    // The "not yet started" branch on its own: the SEAL past the reach, 110 u off.
    const far: V3 = [from[0] + 110, from[1], from[2]];
    expect(followerKept(x(from), far, from, 5)).toBe(true);                       // unmoved, the trail under 8 cells
    expect(followerKept(x(from), far, from, 10)).toBe(false);                     // unmoved, the trail long: must have moved
    expect(followerKept(x([from[0] - 2, from[1], from[2]]), far, from, 5)).toBe(false); // off its spot, 112 u off
    expect(followerKept(x([from[0] + 10, from[1], from[2]]), seal, from, 30)).toBe(true); // following, 50.6 u back
    expect(followerKept(x(from, 0x17), seal, from, 0)).toBe(false);              // not following
    expect(followerKept(x([0, 0, 0], 0x11, true), seal, from, 30)).toBe(true);   // rescued
    // The leader's trail: the 10 u cells his feet are read in, each once (FOLLOW_RULES_READING.cell 10).
    const trail = leaderTrail();
    for (const f of [[1, 0, 1], [5, 0, 5], [12, 0, 5], [12, 0, 15], [1, 0, 1]] as V3[]) trail.add(f);
    expect(trail.cells()).toBe(3);
  });

  it("the walk's stall clock: a standing turn and the first W after it restart it (box run 20261109T0252Z: a 4.2 s turnTo left 1.4 s of W), the window otherwise 6 s, W's hold counted", () => {
    const c = walkStallClock(6_000, 0);
    c.progress(100, 0);
    c.walking(0);                                                  // W down at 0
    c.progress(90, 1_000);                                         // gained: the clock at 1000
    expect(c.stalled(7_000)).toBe(false);
    expect(c.stalled(7_001)).toBe(true);                           // no gain for over 6 s of W: stalled, as before
    // The 0252Z case: no gain since 1000, then a standing turn of 4.2 s (W up at 1500, turn ends 5700).
    const d = walkStallClock(6_000, 0);
    d.progress(100, 0); d.walking(0); d.progress(90, 1_000);
    d.standing(1_500);                                             // W up for the turn
    d.restart(5_700);                                              // the turn done: the clock restarts
    expect(d.stalled(7_001)).toBe(false);                          // the old clock would have fired here
    d.walking(5_800);                                              // W first held after the turn: restarts again
    expect(d.stalled(11_800)).toBe(false);
    expect(d.stalled(11_801)).toBe(true);                          // a full 6 s of W with no gain
    expect(d.heldMs(11_801)).toBe(1_500 + (11_801 - 5_800));       // W held: 0..1500 and 5800..now
    expect(d.heldSinceRestartMs(11_801)).toBe(11_801 - 5_800);
    expect(d.best()).toBe(90);
    // A restart takes the last read as its baseline (the feet stand through a turn), the overall best kept for the message:
    // the walk drifted off from 50 to 60, turned, and a gain of over 1 u on 60 restarts the clock.
    const e = walkStallClock(6_000, 0);
    e.progress(50, 0); e.walking(0); e.progress(60, 100); e.standing(150); e.restart(200);
    e.progress(58.5, 400);
    expect(e.stalled(6_400)).toBe(false);
    expect(e.stalled(6_401)).toBe(true);
    expect(e.best()).toBe(50);
  });

  it("the walk's stall clock on the page's own time (shadow's A4500: a frozen page's 6 s of wall clock read as a stall): no page time, no stall; frozen past the outer timeout", () => {
    // The clock's `t` is the page's own time (its walk ticks in ms), its wall clock the third argument. The page walks
    // 1 s of its time with a gain, then freezes: its tick stands while 20 s of wall clock pass. Not stalled.
    const c = walkStallClock(6_000, 0, { wall: 0, timeoutMs: 120_000 });
    c.progress(100, 0, 0); c.walking(0);
    c.progress(90, 1_000, 1_000);
    c.progress(90, 1_000, 7_001);                                  // 6 s of wall clock, none of the page's
    expect(c.stalled(1_000)).toBe(false);
    expect(c.ended(1_000, 7_001)).toBe(null);                      // the old wall clock fired here: "no gain for 6000 ms"
    c.progress(90, 1_000, 20_000);
    expect(c.ended(1_000, 20_000)).toBe(null);
    expect(c.heldMs(1_000)).toBe(1_000);                           // W held for 1 s of the page's time
    expect(c.elapsed(1_000)).toBe(1_000);
    expect(c.frozenMs(20_000)).toBe(19_000);                       // the page's clock last moved at wall 1000
    // Past the outer timeout with the page's clock still standing: frozen, not a stall.
    c.progress(90, 1_000, 120_001);
    expect(c.ended(1_000, 120_001)).toBe('frozen');
    // The page's own clock runs 6 s with no gain: stalled, whatever the wall clock read (here a slow page: 9 s of it).
    const d = walkStallClock(6_000, 0, { wall: 0, timeoutMs: 120_000 });
    d.progress(100, 0, 0); d.walking(0);
    d.progress(90, 1_000, 1_500);
    d.progress(90, 7_000, 9_000);
    expect(d.ended(7_000, 9_000)).toBe(null);
    d.progress(90, 7_001, 9_010);
    expect(d.stalled(7_001)).toBe(true);
    expect(d.ended(7_001, 9_010)).toBe('stalled');
    expect(d.heldMs(7_001)).toBe(7_001);
    // A page whose clock runs and gains, slowly, past the outer timeout: timed out, neither stalled nor frozen.
    const e = walkStallClock(6_000, 0, { wall: 0, timeoutMs: 120_000 });
    e.progress(1_000, 0, 0); e.walking(0);
    for (let w = 1_000, d0 = 998; w <= 121_000; w += 1_000, d0 -= 2) e.progress(d0, w, w);
    expect(e.ended(121_000, 121_000)).toBe('timeout');
    // Without the wall argument the clock is the wall clock, as before: no outer timeout, never frozen.
    const f = walkStallClock(6_000, 0);
    f.progress(100, 0); f.walking(0); f.progress(90, 1_000);
    expect(f.ended(7_000)).toBe(null);
    expect(f.ended(7_001)).toBe('stalled');
    expect(f.ended(1_000_000)).toBe('stalled');
  });
});
