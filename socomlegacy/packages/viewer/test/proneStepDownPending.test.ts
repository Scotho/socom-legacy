// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import type { WorldPoly } from '@s2u/scene';
import { groundGrid, packGround, Walker, type WalkInput } from '../src/mover';
import { closeAll, ledgePolys, netPage, ownersOf, PARAMS, quad, riseRun, STILL, Twin, underTheTop, type NetPage } from './helpers/netTwin';

/**
 * The third delta of 8abc30cf08, B1's root (a browser adaptation, OT.R27; the room is never told): the walk is told the
 * correction the net client has yet to lay (`NetWalk.correctionPending`), and its floor pick holds the feet while a
 * rise to a floor above is pending, instead of taking it back at every frame end. The conditions of the approval, one
 * by one: the field follows the client's pending correction at every change and every drop, and is never left behind;
 * the held tick is a grounded tick at the held height; x and z move at that height; a hold never outlasts N_HOLD.
 */

const N_HOLD = 8;
const FORWARD: WalkInput = { forward: 1, right: 0, boost: false };
const BACK: WalkInput = { forward: -1, right: 0, boost: false };
afterEach(() => closeAll());

/** The walk's pending correction (the walker's page-only field) and whether its last ground tick held the feet. */
const fieldOf = (w: Walker): [number, number, number] => (w as unknown as { pendingCorrection: () => [number, number, number] }).pendingCorrection();
const heldOf = (w: Walker): boolean => (w as unknown as { heldForCorrection?: boolean }).heldForCorrection === true;
/** The field equals the client's pending correction (zero when none). */
function follows(p: NetPage): void {
  const c = p.pending();
  const f = fieldOf(p.w());
  const want = c.ticks > 0 ? c.c : [0, 0, 0];
  for (let k = 0; k < 3; k++) expect(f[k], `field ${f.join(',')} against the client's ${want.join(',')}`).toBeCloseTo(want[k]!, 9);
}

describe('(2) the field follows the client\'s pending correction and is never left behind', () => {
  it('heard whole, after every installment, and zero after the last', () => {
    const p = underTheTop(5, 'prone');
    p.snap(p.sent(), [0, 5, 2]);
    follows(p);
    expect(fieldOf(p.w())[1], 'set-up: a rise pending').toBeGreaterThan(4);
    for (let i = 0; i < 8; i++) { p.walk.frame(1 / 60); follows(p); }
    expect(fieldOf(p.w())).toEqual([0, 0, 0]);
  });

  it('a newer correction replaces it: smaller, zero, and DOWNWARD -- a negative remainder never holds the body up', () => {
    const p = underTheTop(5, 'prone');
    p.snap(p.sent(), [0, 5, 2]);
    p.walk.frame(1 / 60);
    const y1 = p.w().state.y;
    p.snap(p.sent(), [p.w().state.x, y1 + 1, p.w().state.z]);   // smaller
    follows(p);
    p.walk.frame(1 / 60); follows(p);
    p.snap(p.sent(), [p.w().state.x, p.w().state.y, p.w().state.z]);   // zero error: nothing new
    follows(p);
    p.snap(p.sent(), [p.w().state.x, 0, p.w().state.z]);         // downward: the room on the floor beneath
    follows(p);
    for (let i = 0; i < 10; i++) {
      p.walk.frame(1 / 60);
      follows(p);
      if (fieldOf(p.w())[1] <= 0) expect(heldOf(p.w()), 'no hold on a downward remainder').toBe(false);
    }
    expect(fieldOf(p.w())).toEqual([0, 0, 0]);
  });

  it('the client dropping its pending correction: a respawn, a placing (the placement tool), a replay of LATER 528, the walk given back -- the field goes with it', () => {
    const cases: Array<[string, (p: NetPage) => void]> = [
      ['respawn', (p) => { p.socket.server({ type: 'spawn', id: 3, at: [0, 5, 3], yaw: 0, after: p.sent() } as never); }],
      ['placing (the placement tool\'s placedAfter)', (p) => { p.client.placedAfter(); }],
      ['LATER 528', (p) => { p.client.replayed(p.sent() - 4); }],
      ['the walk given back (close)', (p) => { p.client.close(); }],
    ];
    for (const [name, drop] of cases) {
      const p = underTheTop(5, 'prone');
      p.snap(p.sent(), [0, 5, 2]);
      expect(fieldOf(p.w())[1], `${name}: set-up`).toBeGreaterThan(0);
      drop(p);
      expect(p.pending().ticks, `${name}: the client dropped it`).toBe(0);
      expect(fieldOf(p.w()), name).toEqual([0, 0, 0]);
      closeAll();
    }
  });

  it('a rewind (rerunFrom): the field is the page\'s, not the kept snapshot\'s -- the client\'s pending during the re-run\'s ticks and after', () => {
    const p = underTheTop(5, 'prone');
    const from = p.sent() - 2;
    p.snap(p.sent(), [0, 5, 2]);
    const before = fieldOf(p.w());
    expect(p.walk.knock({ velocity: [0, 0, 0], fall: 'proneCover' } as never, from), 'the knock re-ran the kept commands').toBe(true);
    expect(fieldOf(p.w())).toEqual(before);
    follows(p);
  });

  it('a death, a turret take, a traversal\'s start, leaving the walk mode: the field still follows the client (the walker never writes it), and no tick off the walked feet holds', () => {
    const exits: Array<[string, (p: NetPage) => void, (w: Walker) => boolean]> = [
      ['death', (p) => { p.w().dead = true; }, () => true],
      ['turret take', (p) => { p.w().mountTake(); p.w().turretSetOn = () => true; }, () => true],
      ['traversal start', (p) => { p.w().setAirborne(true); }, (w) => w.airborne],
    ];
    for (const [name, exit, off] of exits) {
      const p = underTheTop(5, 'prone');
      p.snap(p.sent(), [0, 5, 2]);
      expect(fieldOf(p.w())[1], `${name}: set-up`).toBeGreaterThan(0);
      exit(p);
      follows(p);
      for (let i = 0; i < 10; i++) {
        p.walk.frame(1 / 60);
        follows(p);
        if (off(p.w())) expect(heldOf(p.w()), `${name}: tick ${i}`).toBe(false);
      }
      closeAll();
    }
    const p = underTheTop(5, 'prone');                           // leaving the walk mode: no tick runs, the client lays nothing
    p.snap(p.sent(), [0, 5, 2]);
    expect(p.walk.setMode('fly')).toBe(true);
    const y = p.w().state.y;
    for (let i = 0; i < 10; i++) { p.walk.frame(1 / 60); follows(p); }
    expect(p.w().state.y, 'the body is not moved while the walk is left').toBe(y);
  });

  it('a property: 2,000 ticks of random walking and random corrections, the field equals the client\'s pending at every tick (zero when none), and the client\'s remaining rise + what it laid + what the walk took itself = the rise as heard (nothing laid twice, nothing lost)', () => {
    const p = underTheTop(5, 'stand');
    let seed = 7;
    const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    let laid = 0, taken = 0;
    const walk = p.walk as unknown as { nudge: (dx: number, dy: number, dz: number, ack?: number) => void; correctionRiseTaken?: () => number };
    const nudge = walk.nudge.bind(p.walk), take = walk.correctionRiseTaken?.bind(p.walk);
    walk.nudge = (dx, dy, dz, ack) => { laid += dy; nudge(dx, dy, dz, ack); };
    walk.correctionRiseTaken = () => { const t = take?.() ?? 0; taken += t; return t; };
    const off: string[] = [];
    for (let i = 0; i < 2000; i++) {
      p.setWish({ forward: rnd() * 2 - 1, right: rnd() * 2 - 1, boost: false });
      if (rnd() < 0.2) {
        const w = p.w();
        p.snap(Math.max(0, p.sent() - Math.floor(rnd() * 8)), [w.state.x + (rnd() - 0.5) * 6, w.state.y + (rnd() - 0.5) * 8, w.state.z + (rnd() - 0.5) * 6]);
      }
      const before = p.pending();
      laid = 0; taken = 0;
      p.walk.frame(1 / 60);
      follows(p);
      const after = p.pending();
      const was = before.ticks > 0 ? before.c[1] : 0, now = after.ticks > 0 ? after.c[1] : 0;
      // the height the client still owes went down by exactly what it laid and what the walk took itself (only off a rise)
      const owed = was - laid - taken;
      if ((Math.abs(now - owed) > 1e-9 || (taken > 0 && !(was > 0))) && off.length < 5) off.push(`tick ${i}: owed ${was.toFixed(6)} laid ${laid.toFixed(6)} taken ${taken.toFixed(6)} -> ${now.toFixed(6)}`);
    }
    expect(off).toEqual([]);
  });

  it('a rewind keeps a replay\'s own steps out of what the walk took: the rise taken before it is all the client is handed', () => {
    const p = underTheTop(5, 'stand');
    p.snap(p.sent(), [0, 5, 2]);                                 // a rise pending onto the top
    let from = -1;
    for (let i = 0; i < 12; i++) {
      p.walk.frame(1 / 60);
      if (from < 0 && p.w().heldForCorrection) from = p.sent();
    }
    expect(from, 'set-up: held on the way up').toBeGreaterThan(0);
    const walk = p.walk as unknown as { correctionRiseTaken: () => number; rerunFrom: (from: number, between: () => void, stopAfter: null, replayed: undefined, told: 'redone', opts: { relog: boolean }) => boolean };
    const before = walk.correctionRiseTaken();                   // handed over; nothing owed after it
    expect(walk.rerunFrom.call(p.walk, from, () => undefined, null, undefined, 'redone', { relog: true }), 'set-up: the replay ran').toBe(true);
    expect(walk.correctionRiseTaken(), `nothing new handed after the replay (before it: ${before})`).toBe(0);
  });
});

describe('(3) the held tick is a grounded tick at the held height', () => {
  it('a standing page under a 17 u top (inside the old band): held, never airborne, no landing, at the room\'s height at the end', () => {
    const p = underTheTop(17, 'stand');
    p.snap(p.sent(), [0, 17, 2]);
    let sawHold = false, air = 0;
    for (let i = 0; i < 30; i++) {
      p.walk.frame(1 / 60);
      if (heldOf(p.w())) sawHold = true;
      if (p.w().airborne) air++;
    }
    expect(sawHold, 'set-up: the walk held the feet').toBe(true);
    expect(air, 'grounded throughout: no fall started, so no landing').toBe(0);
    expect(p.w().state.y).toBeCloseTo(17, 3);
  });
  it('a jump pressed during the hold starts from the held height (the room\'s from its top)', () => {
    const p = underTheTop(17, 'stand');
    p.snap(p.sent(), [0, 17, 2]);
    let jumpedFrom = -1;
    for (let i = 0; i < 12 && jumpedFrom < 0; i++) {
      p.walk.frame(1 / 60);
      const w = p.w();
      if (heldOf(w) && w.state.y > 2) { const y = w.state.y; if (w.jump()) jumpedFrom = y; }
    }
    expect(jumpedFrom, 'a jump in the hold starts at the held height, not the floor beneath').toBeGreaterThan(2);
  });
  /** A top 8 u high (z >= 0), a 1 u lower step 1.1 u deep (y 7), the floor at 0.8 beyond. */
  const twoLevel = (): WorldPoly[] => [
    quad([-200, 0.8, -200, 200, 0.8, -200, 200, 0.8, 200, -200, 0.8, 200], 'worldmodel/floor'),
    quad([-100, 8, 0, 100, 8, 0, 100, 8, 100, -100, 8, 100], 'worldmodel/top'),
    quad([-100, 7, -1.1, 100, 7, -1.1, 100, 7, 0, -100, 7, 0], 'worldmodel/step'),
    quad([-100, 7, 0, -100, 8, 0, 100, 8, 0, 100, 7, 0], 'worldmodel/face1', 2),
    quad([-100, 0.8, -1.1, -100, 7, -1.1, 100, 7, -1.1, 100, 0.8, -1.1], 'worldmodel/face7', 2),
  ];
  it('the reviewer\'s L2-A under the new cut: a +1 y correction laid by hand on the step mid-frame, then the room\'s snapshots (acks 6 and 15 behind): the page never falls and agrees with the room within one spread', () => {
    for (const lag of [6, 15]) {
      let fired = false;
      for (let k = 0; k < 24 && !fired; k++) {
        const z0 = 14 + 0.05 * k;
        const p = netPage(twoLevel(), [0, 8, z0], 'stand');
        const twin = new Twin(p, [0, 8, z0], 'stand');
        for (let i = 0; i < 12; i++) p.walk.frame(1 / 60);
        let last = p.sent(), air = 0, far = 0;
        twin.follow(-1, last, STILL);
        for (let i = 0; i < 240; i++) {
          if (i % 2 === 0) { const a = Math.max(0, p.sent() - lag); p.snap(a, twin.pos(a)); }
          p.setWish(FORWARD);
          p.walk.frame(1 / 60);
          twin.follow(last, p.sent(), FORWARD); last = p.sent();
          const w = p.w();
          if (!fired && Math.abs(w.state.y - 7) < 1e-6 && !w.startsGameFrame()) { fired = true; p.walk.nudge(0, 1, 0); }
          if (!fired) continue;
          if (w.airborne) air++;
          if (Math.hypot(w.state.x - twin.r.state.x, w.state.y - twin.r.state.y, w.state.z - twin.r.state.z) > 0.25) far++;
        }
        if (fired) {
          expect(air, `lag ${lag}: the page never falls`).toBe(0);
          expect(far, `lag ${lag}: ticks apart from the room by more than 0.25 u`).toBeLessThanOrEqual(lag + 12);
        }
        closeAll();
      }
      expect(fired, `lag ${lag}: set-up`).toBe(true);
    }
  });
  it('the reviewer\'s L2-B under the new cut: the page\'s contact set aside by a correction behind its plane and laid back by its opposite (the room crossed too): the page pushes with the room', () => {
    for (const lag of [6, 15]) {
      const p = netPage(ledgePolys(5), [0, 5, 6], 'prone');
      const twin = new Twin(p, [0, 5, 6], 'prone');
      for (let i = 0; i < 12; i++) p.walk.frame(1 / 60);
      let last = p.sent(), fired = -1, far = 0, most = 0;
      twin.follow(-1, last, STILL);
      for (let i = 0; i < 600; i++) {
        if (i % 2 === 0) { const a = Math.max(0, p.sent() - lag); p.snap(a, twin.pos(a)); }
        p.setWish(FORWARD);
        p.walk.frame(1 / 60);
        twin.follow(last, p.sent(), FORWARD); last = p.sent();
        const w = p.w();
        if (fired < 0 && w.floorContact()) {
          fired = i;
          const was = [w.state.x, w.state.y, w.state.z] as const;
          p.walk.nudge(0 - was[0], 5 - was[1], 2 - was[2]);     // the room's body on the top, 2 short (a stale ack)
          p.walk.nudge(was[0] - 0, was[1] - 5, was[2] - 2);     // and its opposite
        }
        if (fired < 0) continue;
        const d = Math.hypot(w.state.x - twin.r.state.x, w.state.y - twin.r.state.y, w.state.z - twin.r.state.z);
        most = Math.max(most, d);
        if (d > 0.25) far++;
      }
      expect(fired, `lag ${lag}: set-up`).toBeGreaterThanOrEqual(0);
      expect(far, `lag ${lag}: ticks apart by more than 0.25 u (the reviewer's 17 of 27 before)`).toBeLessThanOrEqual(2);
      expect(most, `lag ${lag}: the most apart (6.1 u before)`).toBeLessThan(1);
      closeAll();
    }
  });
});

describe('(4) x and z during the hold move at the held height', () => {
  /** The walker on `polys`, placed at (x, 0, z), its feet lifted by `lift` as a correction lays it, `ahead` still pending. */
  function heldAt(polys: WorldPoly[], x: number, z: number, lift: number, ahead: [number, number, number]): Walker {
    const grid = groundGrid(packGround(PARAMS, polys, ownersOf(polys)));
    const w = new Walker(grid);
    expect(w.place(x, 2, z)).toBe(true);
    w.state.yaw = 0;
    for (let i = 0; i < 12; i++) w.tick(STILL);
    w.state.y += lift; w.shiftAirHit(0, 0); w.shiftGroundHit(0, lift, 0); w.reconcileFloorContact();
    w.setPendingCorrection(...ahead);
    return w;
  }
  it('walking into a 5 u face while its rise pends: a standing body\'s probe (6.5 u over the feet) meets no face at the held height either, so it steps onto the top -- never inside it -- and reports the rise it took itself', () => {
    const w = heldAt(ledgePolys(5), 0, -4, 2.5, [0, 2.5, 4]);
    let inside = 0, onTop = -1;
    for (let i = 0; i < 40; i++) {
      w.tick(BACK);                                              // facing -z: backwards is +z, toward the face at z = 0
      if (w.state.z > 1e-6 && w.state.y < 5 - 1e-6) inside++;
      if (onTop < 0 && w.state.y >= 5 - 1e-6) onTop = i;
    }
    expect(inside, 'never under the top\'s surface over its column').toBe(0);
    expect(onTop, 'set-up: on the top').toBeGreaterThanOrEqual(0);
    expect(w.takeCorrectionRise(), 'the walk took the pending rise itself, and says so (the client lays only the rest)').toBeCloseTo(2.5, 6);
    expect(w.takeCorrectionRise(), 'once').toBe(0);
  });
  it('an overhang face (7-12 u) stops the body at the held height (its probe at 9 u meets it) where a body told nothing walks under it (its probe at 6.5 u does not)', () => {
    const overhang: WorldPoly[] = [
      quad([-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200], 'worldmodel/floor'),
      quad([-100, 12, 0, 100, 12, 0, 100, 12, 100, -100, 12, 100], 'worldmodel/top'),
      quad([-100, 7, 0, -100, 12, 0, 100, 12, 0, 100, 7, 0], 'worldmodel/face', 2),
    ];
    const held = heldAt(overhang, 0, -6, 2.5, [0, 9.5, 12]);     // the destination well onto the top (pushed back by the face, it stays there)
    const told = heldAt(overhang, 0, -6, 0, [0, 0, 0]);
    let heldTicks = 0;
    for (let i = 0; i < 60; i++) {
      held.tick(BACK); told.tick(BACK);
      if (held.heldForCorrection) heldTicks++;
      expect(held.state.z, `tick ${i}: the held body stopped at the face`).toBeLessThan(0);
    }
    expect(heldTicks, 'set-up: held while it pends').toBeGreaterThan(40);
    expect(held.state.y, 'at the held height').toBeCloseTo(2.5, 6);
    expect(told.state.z, 'set-up: the body told nothing walks under the overhang').toBeGreaterThan(1);
  });
  it('walking off the far edge of the floor above while its rise pends ends the hold: the body steps down to the floor beneath', () => {
    const polys = ledgePolys(20, 10);                            // a 20 u top over z 0..10, out of a standing body's reach from 5 u
    const w = heldAt(polys, 0, 15, 0, [0, 0, 0]);                // stood beyond the top's far edge, on the floor
    w.state.z = 5;                                               // under the top
    for (let i = 0; i < 12; i++) w.tick(STILL);
    expect(w.state.y, 'set-up: on the floor under the top').toBeLessThan(0.01);
    w.state.y += 5; w.shiftAirHit(0, 0); w.shiftGroundHit(0, 5, 0); w.reconcileFloorContact();
    w.setPendingCorrection(0, 15, 0);                            // its rise to the top still pending
    let heldBefore = 0, heldPast = 0;
    for (let i = 0; i < 120; i++) {
      w.tick(BACK);
      if (w.heldForCorrection) { if (w.state.z > 10.5) heldPast++; else heldBefore++; }
    }
    expect(w.state.z, 'set-up: past the edge').toBeGreaterThan(12);
    expect(heldBefore, 'set-up: held under the floor above').toBeGreaterThan(0);
    expect(heldPast, 'no hold where no floor lies above').toBe(0);
    expect(w.state.y, 'on the floor beneath').toBeLessThan(0.01);
  });
});

describe('(5) the hold\'s bound and (1) the room unchanged', () => {
  it('in a rise run the walk never holds the feet longer than N_HOLD ticks', () => {
    for (const lag of [0, 6, 12]) {
      const r = riseRun(underTheTop(4.5, 'prone'), 4.5, 'prone', lag, 300);
      expect(r.reached, `lag ${lag}`).toBeGreaterThanOrEqual(0);
      expect(r.longestHold, `lag ${lag}`).toBeLessThanOrEqual(N_HOLD);
      closeAll();
    }
  });
  it('the room\'s mover is never told: its field stays zero through a whole rise run', () => {
    const r = riseRun(underTheTop(5, 'prone'), 5, 'prone', 6, 120);
    expect(fieldOf(r.twin.r)).toEqual([0, 0, 0]);
    expect(heldOf(r.twin.r)).toBe(false);
  });
  it('the room unchanged, shown tick for tick: with the field at 0, a walker steps exactly as one whose hold is cut out (positions, contact, drop, airborne) over the sweep bodies -- 3 stances, 9 tops, off the lip and 300 ticks', () => {
    const SLOW: WalkInput = { forward: 0.4, right: 0, boost: false };
    const diffs: string[] = [];
    for (const stance of ['prone', 'crouch', 'stand'] as const) for (const H of [3, 4.5, 5, 9, 9.5, 12, 17, 17.5, 20]) {
      const polys = ledgePolys(H);
      const grid = groundGrid(packGround(PARAMS, polys, ownersOf(polys)));
      const pair = [new Walker(grid), new Walker(grid)];
      (pair[1] as unknown as { correctionHold: () => null }).correctionHold = () => null;   // today's walker: no hold branch
      for (const w of pair) { expect(w.place(0, H + 2, 3)).toBe(true); w.state.yaw = 0; if (stance !== 'stand') w.stance = stance; }
      for (let i = 0; i < 420 && diffs.length < 5; i++) {
        const input = i < 12 ? STILL : i < 120 ? SLOW : STILL;
        for (const w of pair) w.tick(input);
        const [a, b] = pair as [Walker, Walker];
        const da = (a as unknown as { groundFrameDrop_: number }).groundFrameDrop_, db = (b as unknown as { groundFrameDrop_: number }).groundFrameDrop_;
        if (a.state.x !== b.state.x || a.state.y !== b.state.y || a.state.z !== b.state.z || a.airborne !== b.airborne || da !== db
          || JSON.stringify(a.floorContact()) !== JSON.stringify(b.floorContact())) diffs.push(`${stance} ${H} tick ${i}`);
      }
    }
    expect(diffs).toEqual([]);
  });
  it('a ledge too: the page is told, the twin room is not', () => {
    const p = netPage(ledgePolys(5), [0, 5, 3], 'stand');
    expect(fieldOf(p.w())).toEqual([0, 0, 0]);
  });
});

describe('the second reader of d2af430fb1, (4): a rewind through the production callback runs no tick under the correction it discards', () => {
  it('a rise pending under a 12 u top, a rewind from before its ack (rerunFrom with NetClient.replayed, as the blast, the door push and the refused take pass it): no replayed tick holds for it', () => {
    const p = underTheTop(12, 'stand');
    p.snap(p.sent(), [0, 12, 6]);
    for (let i = 0; i < 3; i++) p.walk.frame(1 / 60);
    expect(p.w().heldForCorrection, 'set-up: held under the pending rise').toBe(true);
    const from = p.sent() - 6;
    const walk = p.walk as unknown as { rerunFrom: (from: number, between: () => void, stopAfter: null, replayed: (after: number) => void, told: 'redone', opts: { relog: boolean }) => boolean };
    expect(walk.rerunFrom.call(p.walk, from, () => undefined, null, (after) => p.client.replayed(after), 'redone', { relog: true }), 'set-up: the rewind ran').toBe(true);
    expect(p.pending().ticks, 'set-up: the client discarded the correction (found past the rewind\'s start)').toBe(0);
    expect(p.w().heldForCorrection, 'no replayed tick held for the discarded correction').toBe(false);
  });
});

describe('the second reader of d2af430fb1, (1): a delayed acknowledgement -- the contact judged where the ROOM\'s feet were', () => {
  it('the ack\'s feet 0.1 u past the lip, the room 1 u inside on the top, the page pushed 3 u out since: the correction sets the contact aside at once (the room never crossed)', () => {
    const p = netPage(ledgePolys(5), [0, 5, 6], 'prone');
    for (let i = 0; i < 12; i++) p.walk.frame(1 / 60);
    const z = new Map<number, number>();
    p.setWish({ forward: 0.4, right: 0, boost: false });
    for (let i = 0; i < 3000 && !p.w().floorContact(); i++) { p.walk.frame(1 / 60); z.set(p.sent(), p.w().state.z); }
    expect(p.w().floorContact(), 'set-up: the page stored the contact').not.toBeNull();
    p.setWish(STILL);
    for (let i = 0; i < 120 && p.w().state.z > -3.1; i++) { p.walk.frame(1 / 60); z.set(p.sent(), p.w().state.z); }
    expect(p.w().state.z, 'set-up: pushed 3 u out').toBeLessThanOrEqual(-3.1);
    const ack = [...z.entries()].find(([, v]) => v <= -0.1)![0];
    p.snap(ack, [0, 5, 1]);                                          // the room's body 1 u inside, on the top
    expect(p.w().floorContact(), `set aside at the hearing (the page at z ${p.w().state.z.toFixed(2)})`).toBeNull();
    const zHeard = p.w().state.z;
    for (let i = 0; i < 4; i++) p.walk.frame(1 / 60);
    expect(p.w().state.z, 'not pushed further out by a contact the room never had').toBeGreaterThanOrEqual(zHeard - 1e-6);
  });

  it('a control, the ordinary lag: the page crossed AFTER the acknowledged command (its prediction there still on the top, as the room\'s), a small sideways correction keeps the contact', () => {
    const p = netPage(ledgePolys(5), [0, 5, 6], 'prone');
    for (let i = 0; i < 12; i++) p.walk.frame(1 / 60);
    const z = new Map<number, number>();
    p.setWish({ forward: 0.4, right: 0, boost: false });
    for (let i = 0; i < 3000 && !p.w().floorContact(); i++) { p.walk.frame(1 / 60); z.set(p.sent(), p.w().state.z); }
    expect(p.w().floorContact(), 'set-up: the page stored the contact').not.toBeNull();
    const ack = [...z.entries()].filter(([, v]) => v >= 0.3).pop()![0];
    p.snap(ack, [0.3, 5, z.get(ack)!]);                              // the room on the top too, 0.3 u aside
    expect(p.w().floorContact(), 'kept: the room had not crossed at that command, nor had the page').not.toBeNull();
  });
});

describe('the blind reader of 00d4c01446, the mirror of (1): an ack that set the page\'s contact aside does not keep it from the room\'s crossing after', () => {
  /**
   * The reader's later crawl back toward the face is not driven here: a prone body at rest does not crawl under BACK
   * input in this harness (nor turned and crawling forward), and from a forward crawl it backs off too slowly to come
   * within 8 u of the face in the test's span. The contact's state is what that crawl's prediction rests on.
   */
  it('the page 0.3 u ahead of the room at a prone lip: the first ack heard finds the page crossed and the room not; the room crosses a frame later and pushes -- page and room hold the same contact from lag + 4 commands after the room\'s crossing on', () => {
    const bad: string[] = [];
    for (const lag of [6, 15]) {
      const p = netPage(ledgePolys(5), [0, 5, 6], 'prone');
      const twin = new Twin(p, [0, 5, 6.3], 'prone');                // the room's body 0.3 u further from the lip
      for (let i = 0; i < 12; i++) p.walk.frame(1 / 60);
      let last = p.sent();
      twin.follow(-1, last, STILL);
      const z = new Map<number, number>();
      let ack = -1, roomCrossed = -1, disagree = 0, judged = 0;
      const notes: string[] = [];
      for (let i = 0; i < 600; i++) {
        const input = roomCrossed >= 0 && last >= roomCrossed + 12 ? STILL : FORWARD;   // off the lip, pushed out, then still
        p.setWish(input);
        if (ack >= 0 && i % 2 === 0) { const a = Math.max(ack, p.sent() - lag); p.snap(a, twin.pos(a)); }
        p.walk.frame(1 / 60);
        twin.follow(last, p.sent(), input); last = p.sent();
        z.set(last, p.w().state.z);
        if (roomCrossed < 0 && twin.r.floorContact() !== null) roomCrossed = last;
        if (ack < 0) {
          const crossed = [...z.entries()].find(([, v]) => v < 0);
          if (crossed && last - lag >= crossed[0]) {
            ack = crossed[0];
            if (!(twin.pos(ack)[2] > 0)) notes.push(`lag ${lag}: set-up, the room had crossed at the ack too`);
            const had = p.w().floorContact() !== null;
            p.snap(ack, twin.pos(ack));
            if (had && p.w().floorContact() === null) judged++;
          }
          continue;
        }
        if (roomCrossed >= 0 && last >= roomCrossed + lag + 4 && (p.w().floorContact() !== null) !== (twin.r.floorContact() !== null)) disagree++;
      }
      expect(notes).toEqual([]);
      expect(ack, `lag ${lag}: set-up, an ack heard with the page crossed`).toBeGreaterThanOrEqual(0);
      expect(judged, `lag ${lag}: set-up, that ack took the page's contact out of force (the room had not crossed)`).toBe(1);
      expect(roomCrossed, `lag ${lag}: set-up, the room crossed and stored its contact`).toBeGreaterThan(ack);
      const apart = Math.hypot(p.w().state.x - twin.r.state.x, p.w().state.y - twin.r.state.y, p.w().state.z - twin.r.state.z);
      if (disagree > 0) bad.push(`lag ${lag}: the page's contact differs from the room's on ${disagree} ticks past lag + 4 commands (at the end ${apart.toFixed(2)} u apart)`);
      closeAll();
    }
    expect(bad).toEqual([]);
  });
});
