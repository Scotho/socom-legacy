// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { WorldPoly } from '@s2u/scene';
import { groundGrid, packGround, throttleFrameEnds, Walker, type WalkInput } from '../src/mover';
import { closeAll, ledgePolys, netPage, ownersOf, PARAMS, quad, SLOW, STILL, type NetPage } from './helpers/netTwin';

/**
 * The failing reader's list on agent/r4-prone 5f844df6da (mail 10559), the page's prediction at a prone lip (a browser
 * adaptation, OT.R27: the port's own netcode, no original; the room is never told). The acknowledgement's judgement of
 * the floor contact (`NetClient.reconcileFeet` -> `WalkMode.correctionRoomAt` -> `Walker.judgeFloorContactAt`), driven
 * through the REAL WalkMode and NetClient with snapshot bytes. Synthetic geometry, no game data.
 */
afterEach(() => closeAll());

/**
 * A page crawling prone off a 5 u lip (the face on z = 0, the lower floor at z < 0), its own feet after every command
 * sent until it stored the contact and was pushed 3 u out.
 */
function crossed(polys: WorldPoly[] = ledgePolys(5)): { p: NetPage; feet: Map<number, [number, number, number]> } {
  const p = netPage(polys, [0, 5, 6], 'prone');
  for (let i = 0; i < 12; i++) p.walk.frame(1 / 60);
  const feet = new Map<number, [number, number, number]>();
  const note = (): void => { const s = p.w().state; feet.set(p.sent(), [s.x, s.y, s.z]); };
  p.setWish({ forward: 0.4, right: 0, boost: false });
  for (let i = 0; i < 3000 && !p.w().floorContact(); i++) { p.walk.frame(1 / 60); note(); }
  expect(p.w().floorContact(), 'set-up: the page stored the contact').not.toBeNull();
  p.setWish(STILL);
  for (let i = 0; i < 120 && p.w().state.z > -3.1; i++) { p.walk.frame(1 / 60); note(); }
  expect(p.w().state.z, 'set-up: pushed 3 u out').toBeLessThanOrEqual(-3.1);
  return { p, feet };
}

describe('mail 10559 (1), the stale acknowledgement: an older snapshot heard after a newer one judges nothing', () => {
  it('the newer ack finds the room crossed with the page; an older one overtaken on the line (the room still on the top there) leaves the contact in force', () => {
    const { p, feet } = crossed();
    const j = [...feet.entries()].find(([, f]) => f[2] <= -0.1)![0];   // the first command the page had crossed by
    const k = p.sent();                                              // the newest: the page pushed out
    p.snap(k, feet.get(k)!);                                         // the room exactly where the page predicted
    expect(p.w().floorContact(), 'set-up: the newer ack keeps it').not.toBeNull();
    const fj = feet.get(j)!;
    p.snap(j, [fj[0], fj[1], 0.2]);                                  // the older ack: the room 0.2 u inside, on the top
    expect(p.w().floorContact(), 'the newer ack\'s judgement stands: an older one judges nothing').not.toBeNull();
  });
});

describe('mail 10559 (2), the delayed acknowledgement over a shifted history: the contact judged at the page\'s own feet there', () => {
  it('an earlier ack (both on the top, the room 1 u behind) shifts every later prediction 1 u back; the ack at the page\'s crossing, the room still on the top there, sets the contact aside', () => {
    const { p, feet } = crossed();
    const c0 = [...feet.entries()].find(([, f]) => f[2] < 0)![0];   // the command the page's own feet crossed the lip on
    const fc = feet.get(c0)!;
    expect(fc[2], 'set-up: the page crossed within a unit of the lip').toBeGreaterThan(-1);
    const fi = feet.get(c0 - 20)!;
    expect(fi[2], 'set-up: 20 commands before, on the top').toBeGreaterThan(1);
    p.snap(c0 - 20, [fi[0], fi[1], fi[2] + 1]);                      // the room 1 u behind the page, on the top
    expect(p.w().floorContact(), 'set-up: nothing judged on the top').not.toBeNull();
    p.snap(c0, [fc[0], 5, fc[2] + 1]);                               // the room at the crossing command: still on the top
    expect(p.w().floorContact(), 'the page\'s walker had crossed there and the room had not: set aside').toBeNull();
  });
});

/**
 * A FINITE ledge: the top 5 u over -100 <= x <= 4, 0 <= z <= 100, its face on z = 0 ENDING at x = 4 (and its side face
 * on x = 4); the floor at 0 everywhere. A room walking round that end stands beyond the face's plane without ever
 * meeting the face.
 */
const endPolys = (): WorldPoly[] => [
  quad([-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200], 'worldmodel/floor'),
  quad([-100, 5, 0, 4, 5, 0, 4, 5, 100, -100, 5, 100], 'worldmodel/top'),
  quad([-100, 0, 0, -100, 5, 0, 4, 5, 0, 4, 0, 0], 'worldmodel/face', 2),
  quad([4, 0, 0, 4, 5, 0, 4, 5, 100, 4, 0, 100], 'worldmodel/side', 2),
];

describe('mail 10559 (3), the restoration: a room beyond the face\'s plane lays the contact back only in front of the FACE', () => {
  /** The page crossed at x = 0; the ack at its crossing (the room still on the top) set the contact aside, marked. */
  function asideAtTheEnd(): { p: NetPage; feet: Map<number, [number, number, number]> } {
    const { p, feet } = crossed(endPolys());
    const c0 = [...feet.entries()].find(([, f]) => f[2] < 0)![0];
    const fc = feet.get(c0)!;
    p.snap(c0, [fc[0], 5, fc[2] + 1]);                               // the room 1 u behind, on the top
    expect(p.w().floorContact(), 'set-up: set aside at the crossing\'s ack').toBeNull();
    return { p, feet };
  }

  it('the room round the face\'s end (x 5.5, on the lower floor, 1 u past the plane) never met the face: the contact stays aside', () => {
    const { p } = asideAtTheEnd();
    p.snap(p.sent(), [5.5, 0, -1]);
    expect(p.w().floorContact(), 'no face behind the room: not laid back').toBeNull();
  });

  it('a control: the room straight off the face (x 0, 1 u past it) lays it back', () => {
    const { p } = asideAtTheEnd();
    p.snap(p.sent(), [0, 0, -1]);
    expect(p.w().floorContact(), 'the room crossed the face: laid back').not.toBeNull();
  });
});

describe('the fix read of 3e88794938 (A 1, B F1): the face test lifts an ack\'s mark only -- a contact in force is kept while the room stands in front of its plane', () => {
  it('page and room crawl prone off the finite face near its end (x 3), both pushed out, then aslant along the lower floor past its end (x > 4.5), the push holding them out: the newest ack, the room exactly where the page predicted, keeps the contact in force', () => {
    const p = netPage(endPolys(), [3, 5, 4], 'prone');
    for (let i = 0; i < 12; i++) p.walk.frame(1 / 60);
    p.setWish({ forward: 0.4, right: 0, boost: false });
    for (let i = 0; i < 3000 && !p.w().floorContact(); i++) p.walk.frame(1 / 60);
    expect(p.w().floorContact(), 'set-up: the page stored the contact off the face').not.toBeNull();
    p.setWish(STILL);
    for (let i = 0; i < 30; i++) p.walk.frame(1 / 60);            // pushed out
    const camera = (p.walk as unknown as { camera: { setPose: (q: { yaw: number }) => void } }).camera;
    camera.setPose({ yaw: -120 });                                   // turned aslant: toward +x and back toward the face
    for (let i = 0; i < 60; i++) p.walk.frame(1 / 60);
    p.setWish({ forward: 0.4, right: 0, boost: false });             // crawling along it, the push holding the body out
    for (let i = 0; i < 3000 && p.w().state.x < 4.5; i++) p.walk.frame(1 / 60);
    const s = p.w().state;
    expect(s.x, 'set-up: past the face\'s end').toBeGreaterThanOrEqual(4.5);
    expect(s.z, 'set-up: in front of the face\'s plane, within the push distance').toBeGreaterThan(-8.5);
    expect(s.z, 'set-up: in front of the face\'s plane').toBeLessThan(0);
    expect(p.w().floorContact(), 'set-up: still in force on the page').not.toBeNull();
    p.snap(p.sent(), [s.x, s.y, s.z]);                               // the newest ack, no error: the room has it too
    expect(p.w().floorContact(), 'the room in front of the plane holds the same contact: kept in force').not.toBeNull();
  });
});

describe('mail 10559 (4), a rewind keeps the acknowledgement\'s contact decision', () => {
  /** `WalkMode.rerunFrom` as the door push runs it (`pushHeard`: from the command before the window, the client told). */
  const rewind = (p: NetPage, from: number): boolean => {
    const walk = p.walk as unknown as { rerunFrom: (from: number, between: () => void, stopAfter: null, replayed: (after: number) => void, told: 'redone', opts: { relog: boolean }) => boolean };
    return walk.rerunFrom.call(p.walk, from, () => undefined, null, (after) => p.client.replayed(after), 'redone', { relog: true });
  };

  it('the ack at the crossing (the room still on the top) set the contact aside; a door-push rewind from a later command, its state kept before that ack was heard, does not lay it back', () => {
    const { p, feet } = crossed();
    for (let i = 0; i < 10; i++) p.walk.frame(1 / 60);
    const c0 = [...feet.entries()].find(([, f]) => f[2] < 0)![0];
    const fc = feet.get(c0)!;
    p.snap(c0, [fc[0], 5, fc[2] + 1]);                               // the room 1 u behind, on the top: set aside
    expect(p.w().floorContact(), 'set-up: set aside at the ack').toBeNull();
    expect(rewind(p, c0 + 4), 'set-up: the rewind ran').toBe(true);
    expect(p.w().floorContact(), 'the room rejected that contact at the ack: the rewind does not resume its push').toBeNull();
  });

  it('the mirror: a later ack (the room crossed by then) lays it back; a rewind from a command kept while it was aside keeps it in force', () => {
    const { p, feet } = crossed();
    const c0 = [...feet.entries()].find(([, f]) => f[2] < 0)![0];
    const fc = feet.get(c0)!;
    p.snap(c0, [fc[0], 5, fc[2] + 1]);                               // set aside, marked
    expect(p.w().floorContact(), 'set-up: set aside at the ack').toBeNull();
    for (let i = 0; i < 10; i++) p.walk.frame(1 / 60);               // commands kept with it aside
    const from = p.sent() - 4;
    const k = p.sent();
    const s = p.w().state;
    p.snap(k, [s.x, s.y, s.z]);                                      // the room crossed by k, where the page stands
    expect(p.w().floorContact(), 'set-up: laid back at the later ack').not.toBeNull();
    expect(rewind(p, from), 'set-up: the rewind ran').toBe(true);
    expect(p.w().floorContact(), 'the later ack\'s decision stands through the rewind').not.toBeNull();
  });
});

describe('mail 10559 (5), the take-off measured from the frame\'s start in the ORDER its lift and its snap came', () => {
  /**
   * A top B at 14 over z >= 0 and a floor C at 6.5 beyond its face (z < 0). A walked frame on B: a correction lifts the
   * feet 1 u (to 15, the room's height), then the frame's own tick snaps them back onto B (14, the body's own step), then a
   * correction's installment carries them 1 u past the face before the frame ends over C. The frame began at 15 (the
   * lift came first: the snap after it is the body's own descent), so C is 8.5 u under it: the take-off (8 u, `<=`,
   * D4:L497305). Totals that forget the order count the snap as undone by the lift and measure from 14: 7.5 u, no take-off.
   * The correction laid as `WalkMode.nudge` lays it (the feet, the air hit, the ground hit, the floor contact).
   */
  it('a lift to 15, a walked snap to 14, a frame end over a floor 8.5 u under 15: the body takes off', () => {
    const polys = [
      quad([-200, 6.5, -200, 200, 6.5, -200, 200, 6.5, 200, -200, 6.5, 200], 'worldmodel/floor'),
      quad([-100, 14, 0, 100, 14, 0, 100, 14, 100, -100, 14, 100], 'worldmodel/top'),
      quad([-100, 6.5, 0, -100, 14, 0, 100, 14, 0, 100, 6.5, 0], 'worldmodel/face', 2),
    ];
    const w = new Walker(groundGrid(packGround(PARAMS, polys, ownersOf(polys))));
    expect(w.place(0, 16, 20)).toBe(true);
    w.state.yaw = 0;
    let seq = 0;
    const step = (input: WalkInput): void => { w.commandSeq = ++seq; w.tick(input); };
    const lay = (dx: number, dy: number, dz: number): void => {
      w.state.x += dx; w.state.y += dy; w.state.z += dz;
      w.shiftAirHit(dx, dz); w.shiftGroundHit(dx, dy, dz); w.reconcileFloorContact();
    };
    for (let i = 0; i < 30; i++) step(STILL);
    for (let i = 0; i < 40; i++) step(SLOW);                       // walking on B toward its face
    while (!throttleFrameEnds(seq)) step(SLOW);                      // to a frame's end
    const yB = w.state.y;
    expect(yB, 'set-up: on B').toBeGreaterThan(13.9);
    expect(w.state.z, 'set-up: still on B').toBeGreaterThan(2);
    lay(0, 1, 0);                                                    // the frame's first tick: a correction lifts the feet 1 u
    expect(throttleFrameEnds(seq + 1), 'set-up: a tick between the frame\'s ends').toBe(false);
    step(SLOW);
    expect(w.state.y, 'set-up: the walk\'s own tick snapped the feet back onto B').toBeCloseTo(yB, 6);
    while (!throttleFrameEnds(seq + 1)) step(SLOW);
    lay(0, 0, -(w.state.z + 1));                                     // an installment carries the feet 1 u past the face
    step(SLOW);                                                      // the frame's end, over C
    expect(throttleFrameEnds(seq), 'set-up: that was the frame\'s end').toBe(true);
    expect(w.airborne, `the frame began at ${(yB + 1).toFixed(2)}: C is 8.5 u under it (the body at ${w.state.y.toFixed(2)})`).toBe(true);
  });
});
