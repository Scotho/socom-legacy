// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Scene } from 'three';
import { GAME_FRAME_DT } from '@s2u/scene';
import {
  ACTION_PLANT_RAISE_READING, ease, EMPTY_GRENADE_RAISE_READING, Envelope, HELD_TRIGGER_ITEM_RAISE_READING, RAISE_CAPABILITY_GATE_READING, RAISE_TIMES, ZERO_RAISE_TIMES,
  RaiseFeed, REMOTE_HAND_RAISE_READING, THROW_LAST_GRENADE_RAISE_READING, THROW_RIFLE_RAISE_READING, throwReleaseOf, WeaponRaise,
} from '../src/weaponRaise';
import { Play } from '../src/play';
import { mountThrowables, type MatchThrowDeps } from '../src/matchThrow';
import { mountFirearm, type MatchFirearm } from '../src/matchFirearm';
import { FlyCamera } from '../src/camera';
import { Hud } from '../src/hud';
import { RemotePlayers } from '../src/remotePlayers';
import { WalkMode } from '../src/walk';
import { PlayerLoadout } from '../src/loadout';
import type { HoldClip, PlaySnapshot } from '../src/mover';

/**
 * NU-8a, research 326 §6 B1 (D1, D2, D3; reading, pending review): the rifle's raise (`./weaponRaise`, research 211's
 * `FUN_005dfe30` / `FUN_005dfc80` / `FUN_00594cf0`) hears a hand grenade, a throw's release and a placing's trigger as
 * the player controller does:
 *
 * - a hand grenade up (the hand's class 'y', `FUN_005c8040` D:L453568) with the trigger idle asks the rifle down at once,
 *   the 5 s countdown skipped (D:L453598-453600);
 * - a throw's release asks it up (`FUN_005dfe30(body, 1)` D:L453520, the envelope in 0.1 s, D:L494259-494265) and moves
 *   the trigger edge to 2 (D:L453532-453533); under the throw `FUN_0059d830` answers 0 (D:L457352-457362), so the plain
 *   trigger branch runs: the edge 2 -> 3 (the countdown reset, D:L453603-453610) -> 0, where the class 'y' asks it down
 *   (D:L453598-453600) -- the second update after the release, under the clip, so 0 at the pop;
 * - the pistol hand's two peek tosses are in neither gate's list (D:L457352-457355, D:L462579-462582): the wind-up
 *   block's bit-7 branch asks them down on the very next update (D:L453484-453489); *was* the standing throw too, as
 *   `Pistol throw grenade` -- since LATER 1442 it plays the rifle's `Throw grenade`, inside the gates;
 * - a placing's trigger press raises it as the firearm's does (D:L453633-453634: the class is not 'y') and the
 *   countdown holds it 5 s; C4's and the bomb's Action-button plant ask nothing (`ACTION_PLANT_RAISE_READING`).
 *
 * The weights are the envelope's (`Envelope`, `FUN_00286c90` / `FUN_00286b80`) at the game frame: one update a frame.
 * LATER 185, restated: was 60 frames a second, the raise then stepping by the page's frame. It steps once a game frame
 * (`RAISE_ENVELOPE_STEP_READING`), so these run at `GAME_FRAME_DT` -- each page frame one update, the original's -- and
 * the rise a frame is 5/128 s over 0.1 s in float32 (`RISE`; was 1/6); the 60 Hz page's mapping is `raiseRefusal.test.ts`'s.
 */

const DT = GAME_FRAME_DT;
/**
 * LATER 185: a cold rifle's linear weight one and two updates into the rise, in float32 toward zero (research 215 s8.4):
 * at the envelope's size (100000.59375 from the start) a tick takes 5/128 s, so 5/128 and 10/128 s over the 0.1 s float.
 * LATER 1806: a tick takes 4/128 s (the tick cut to the time left's grid, r0004's words), so 4/128 and 8/128 s.
 */
const RISE = [0.3125, 0.625] as const;
/** LATER 185: the linear weight one update after a lower asked from `RISE[k]`: `(RISE[k] x 0.5 - dt) / 0.5`, in float32. */
const FALL_FROM = [0.2457655370235443, 0.5582655668258667] as const;   // LATER 1806: from the 4-ulp RISE
const IDLE = { trigger: false, aiming: false };
const FIRING = { trigger: true, aiming: false };
/** A hand grenade up, one left, the trigger idle: the hand's class 'y'. */
const Y = { ...IDLE, grenade: true };

/** A rifle hot within its countdown: fired 0.2 s, let go one frame (the countdown reset to 5 s). */
function hot(): WeaponRaise {
  const r = new WeaponRaise();
  for (let i = 0; i < 12; i++) r.frame(DT, FIRING);
  r.frame(DT, IDLE);
  expect(r.weight()).toBe(1);
  return r;
}

/** `n` frames of `input`, the weights after each. */
function frames(r: WeaponRaise, n: number, input: Parameters<WeaponRaise['frame']>[1]): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(r.frame(DT, input));
  return out;
}

describe('NU-8a B1: the rifle through a throw and a placing (research 326 §6 B1; FUN_00594cf0)', () => {
  it('D2: a hand grenade taken up with the trigger idle lowers a hot rifle at once, over its 0.5 s out, the countdown skipped (D:L453598-453600)', () => {
    const r = hot();
    const countdown = r.stats().countdown;
    const first = r.frame(DT, Y);
    expect(first).toBeLessThan(1);                                       // today: held 5 s by the countdown
    expect(r.stats()).toMatchObject({ state: 'down', moving: true });
    expect(r.envelope.remaining).toBeCloseTo(0.99 * RAISE_TIMES.out - DT, 6);   // from its weight, under 0.99, x out (float32)
    let k = 1;
    while (r.weight() > 0 && k < 100) { r.frame(DT, Y); k++; }
    expect(k).toBe(15);                                                  // 0.495 s of game frames (was 30 of 1/60 s)
    expect(r.stats().countdown).toBeCloseTo(countdown, 9);               // the 'y' branch runs no countdown
  });

  it("D1: a hot rifle at a throw's release with a grenade left -- up asked (already up), falling from the third frame, 0 at the pop", () => {
    const r = hot();
    const w = [r.frame(DT, { ...Y, release: 'gated' }), ...frames(r, 90, Y)];   // R, then R+1 .. R+90
    expect(w.slice(0, 2)).toEqual([1, 1]);                               // the release and the edge-3 update
    expect(w[2]).toBeLessThan(1);                                        // R+2: the class 'y' asks it down
    expect(r.envelope.remaining).toBe(0);
    expect(w[32]).toBe(0);                                               // out in 0.495 s from R+2
    expect(w[47]).toBe(0);                                               // the stick's cut (the 48th command, PAR-70)
    expect(w[90]).toBe(0);                                               // the uncut end (the 91st)
  });

  // LATER 185, restated: the rise a game frame's in float32 (RISE, FALL_FROM; was 1/6 and 1/3 at 1/60 s, then 0.3).
  it("D1: a cold rifle at the release rises for two updates of its 0.1 s (linear RISE), then runs out over that weight x 0.5 s; 0 at the pop", () => {
    const r = new WeaponRaise();
    frames(r, 60, Y);
    expect(r.weight()).toBe(0);
    r.frame(DT, { ...Y, release: 'gated' });
    expect(r.envelope.linear()).toBeCloseTo(RISE[0], 5);                   // R: the envelope started, 0.1 s in
    r.frame(DT, Y);
    expect(r.envelope.linear()).toBeCloseTo(RISE[1], 5);               // R+1: the edge 2 -> 3, no request
    expect(r.weight()).toBeCloseTo(ease(RISE[1]), 5);                  // less, eased
    r.frame(DT, Y);
    expect(r.stats()).toMatchObject({ state: 'down', moving: true });  // R+2: down from RISE[1] x 0.5 s
    expect(r.envelope.remaining).toBeCloseTo(RISE[1] * RAISE_TIMES.out - DT, 5);
    expect(r.envelope.linear()).toBeCloseTo(FALL_FROM[1], 5);
    const w = frames(r, 88, Y);                                          // R+3 .. R+90
    expect(w[10]).toBe(0);                                               // R+13: out
    expect(w[44]).toBe(0);                                               // R+47: the cut's pop
    expect(w[87]).toBe(0);                                               // R+90: the uncut end's
  });

  // B2-19 = LATER 1484: no hold feeds 'ungated' in r0004's form (`throwReleaseOf`); the branch is r0001's, pinned here.
  it("an ungated release (r0001's pistol peek tosses; 326 §1.6, its review's F2): lowered on the next update by the bit-7 branch", () => {
    const cold = new WeaponRaise();
    cold.frame(DT, { ...Y, release: 'ungated' });
    expect(cold.envelope.linear()).toBeCloseTo(RISE[0], 5);                // LATER 185: a game frame's rise (was 1/6)
    cold.frame(DT, Y);
    expect(cold.stats()).toMatchObject({ state: 'down', moving: true });   // R+1, not R+2
    expect(cold.envelope.remaining).toBeCloseTo(RISE[0] * RAISE_TIMES.out - DT, 5);
    const warm = hot();
    const w = [warm.frame(DT, { ...Y, release: 'ungated' }), ...frames(warm, 40, Y)];
    expect(w[0]).toBe(1);
    expect(w[1]).toBeLessThan(1);                                        // falling from the second frame
    expect(w[40]).toBe(0);
  });

  // LATER 792 item 1 (reading, pending review; the chain measured, research 326 §7.2: "At the pop ... the edge 3, 2, 1").
  it("a gated release's bit-7 branch waits for the pop (D:L453484-453501): the slot's last grenade, R1 held -- 1, then 3 at the pop, 2, 1; down at the pop", () => {
    const r = hot();
    r.frame(DT, { ...FIRING, grenade: true, release: 'gated' });       // the release under a held R1
    frames(r, 20, FIRING);                                               // under the clip: the slot empty, the press held
    expect(r.stats()).toMatchObject({ state: 'up', edge: 1 });
    r.frame(DT, { ...FIRING, pop: true });                               // the pop: the branch runs
    expect(r.stats()).toMatchObject({ state: 'down', edge: 3 });         // FUN_005dfe30(actor, 2) D:L453488; 1 -> 3
    r.frame(DT, FIRING);
    expect(r.stats()).toMatchObject({ state: 'up', edge: 2 });           // held: a press again, up (D:L453633-453634)
    r.frame(DT, FIRING);
    expect(r.stats().edge).toBe(1);
    r.frame(DT, { ...FIRING, pop: true });                               // bit 7 cleared: a second pop runs nothing
    expect(r.stats()).toMatchObject({ state: 'up', edge: 1 });
  });

  it('a pop with no release before it runs nothing; an ungated release has run its branch before its pop', () => {
    const r = hot();
    frames(r, 4, FIRING);
    r.frame(DT, { ...FIRING, pop: true });
    expect(r.stats()).toMatchObject({ state: 'up', edge: 1 });
    r.frame(DT, { ...FIRING, grenade: true, release: 'ungated' });
    r.frame(DT, FIRING);
    expect(r.stats().edge).toBe(3);                                      // R+1: the branch (1 -> 3)
    frames(r, 4, FIRING);
    expect(r.stats().edge).toBe(1);
    r.frame(DT, { ...FIRING, pop: true });
    expect(r.stats()).toMatchObject({ state: 'up', edge: 1 });
  });

  it("a pop between two game frames is kept for the next (LATER 185's page frames)", () => {
    const r = hot();
    r.frame(DT, { ...FIRING, grenade: true, release: 'gated' });
    frames(r, 4, FIRING);
    r.frame(DT / 4, { ...FIRING, pop: true });                           // a page frame inside the game frame
    expect(r.stats().edge).toBe(1);                                      // no game frame ended
    r.frame(DT, FIRING);
    expect(r.stats().edge).toBe(3);
  });

  // POP-EDGE-REMAP's review F1: the after-pop call lowers a rifle that is up at a gated pop, a grenade left included.
  it("the held-R1 rethrow chain, a grenade left: up under the clip on the held edge 1; down at the pop (D:L453488) and kept down through the re-armed wind-up (D:L453637)", () => {
    const r = hot();
    frames(r, 4, FIRING);                                                // R1 held: the edge 1
    r.frame(DT, { ...FIRING, grenade: true, release: 'gated' });
    const under = frames(r, 20, { ...FIRING, grenade: true });           // the edge 1 held asks up (D:L453612-453613)
    expect(under.every((w) => w === 1)).toBe(true);
    expect(r.stats()).toMatchObject({ state: 'up', edge: 1 });
    const atPop = r.frame(DT, { ...FIRING, grenade: true, pop: true });
    expect(r.stats()).toMatchObject({ state: 'down', moving: true, edge: 3 });   // FUN_005dfe30(actor, 2), 1 -> 3
    expect(atPop).toBeLessThan(1);
    const wind = frames(r, 3, { ...FIRING, grenade: true, windUp: true });  // the re-armed press: bit 6, no request
    expect(r.stats()).toMatchObject({ state: 'down', edge: 0 });
    expect(wind[0]).toBeLessThan(atPop);
    expect(wind[1]).toBeLessThan(wind[0]!);
    expect(wind[2]).toBeLessThan(wind[1]!);
  });

  // POP-EDGE-REMAP's review F2: bit 7 stays set under the ER-1 gate, and the branch runs on the first ungated update.
  it('a pop on a gated game frame is kept: the remap and the lower on the first ungated frame (D:L453478-453480)', () => {
    const r = hot();
    r.frame(DT, { ...FIRING, grenade: true, release: 'gated' });
    frames(r, 4, FIRING);
    expect(r.stats()).toMatchObject({ state: 'up', edge: 1 });
    r.frame(DT, { ...FIRING, pop: true, gated: true });                  // the control off (DAT_003df1b0 0)
    expect(r.stats()).toMatchObject({ state: 'up', edge: 1 });           // nothing runs under the gate
    r.frame(DT, FIRING);                                                 // the control back
    expect(r.stats()).toMatchObject({ state: 'down', edge: 3 });
  });

  it('the wind-up: its press resets the countdown and leaves the edge idle (D:L453624-453660); it asks nothing while held, nor runs the countdown', () => {
    const r = hot();
    frames(r, 30, IDLE);                                                 // about a second of the countdown run
    expect(r.stats().countdown).toBeCloseTo(5 - 30 * DT, 6);            // LATER 185: 30 game frames (was 60 of 1/60 s, 4)
    const before = r.weight();
    const held = frames(r, 30, { ...IDLE, grenade: true, windUp: true });
    expect(r.stats().countdown).toBeCloseTo(5, 9);                      // the press's reset, then no run
    expect(r.stats().edge).toBe(0);
    expect(held.every((x) => x === before)).toBe(true);                 // no request: the rifle where it was
  });

  it("D3: a placing's trigger is the firearm's -- up in 0.1 s, held 5 s after the release, then out", () => {
    const r = new WeaponRaise();
    const up = frames(r, 12, FIRING);
    expect(up[11]).toBe(1);
    const after = frames(r, Math.round(5 / DT) + 40, IDLE);
    expect(after[Math.round(4.9 / DT)]).toBe(1);
    expect(after[after.length - 1]).toBe(0);
  });

  // EMPTY-GRENADE-RAISE: THROW_LAST_GRENADE_RAISE_READING re-filed (was "the countdown, the pop's one-update lower")
  it('names its readings: THROW_RIFLE_RAISE_READING, THROW_LAST_GRENADE_RAISE_READING (the slot stays \'y\'), ACTION_PLANT_RAISE_READING, REMOTE_HAND_RAISE_READING', () => {
    expect(THROW_RIFLE_RAISE_READING).toBe('down at a take-up; up at a release, down two updates on with one left');
    expect(THROW_LAST_GRENADE_RAISE_READING).toBe("the slot stays 'y': as with one left; the countdown only where the firearm comes back");
    expect(ACTION_PLANT_RAISE_READING).toBe('none');
    expect(REMOTE_HAND_RAISE_READING).toBe('a hand grenade from a throw to the next trigger');
  });
});

/**
 * EMPTY-GRENADE-RAISE (3d40d9080d, a player's report of 2026-11-24: with a hand grenade out no rifle comes up, grenades
 * left or none; simulation track; reading, pending review). Its cases, on today's fields: B-01 D1 (e9370f82a0, the same
 * day) had already split the hand into `grenadeSelected` (the class alone) and `grenade` (the class with a round left),
 * so the pick's `grenadeEmpty` is `grenadeSelected && !grenade` here. Re-read at the source (lane-l2188, 2026-12-14):
 *
 * - an empty hand grenade slot stays selected -- manual selection (`FUN_005c4b10`, the index stored D:L478842) sets no
 *   return marker; the launch's return to the firearm (`FUN_005c1970` D:L477135-477141) runs only under `kit+0x828`,
 *   which the quick use writes (`FUN_005c0020` D:L475979; research 361 s2; `EMPTY_SLOT_KEEPS_ITEM_READING`);
 * - the idle branch reads the selected slot's class alone (`FUN_005c8040` D:L453568, its body D:L480684-480696: the
 *   slot's item pointer and its type, no count; r0004 `FUN_005cf750` D4:L494511, D4:L522772-522783) and tests nothing
 *   else at the edge 0: 'y' asks the rifle down (D:L453597-453600; D4:L494540-494543) over the marked-enemy want
 *   (D:L453087-453092) and skips the countdown; not 'y' runs it (D:L453571-453595);
 * - the count is the press's alone (`FUN_005bdb00` D:L474541-474549 -> `FUN_005bda70` D:L474517-474538; r0004
 *   `FUN_005c46b0` D4:L494576): none left, the edge 2 asks up (D:L453633-453634; D4:L494576-494577), no wind-up and no
 *   remap, then the edge 1 asks up while held (D:L453612-453613); let go, 3 resets the countdown (D:L453602-453610) and
 *   0 lowers at once.
 *
 * The rule's code is B-01 D1's, already on the base: these cases pin it from the empty slot's side (the enemy marked,
 * the whole press, the last throw, the held chain); the two names are the pick's.
 */
describe("EMPTY-GRENADE-RAISE: a hand grenade slot with none left is still the class 'y' (FUN_00594cf0 D:L453568: the class from FUN_005c8040, D:L480684-480696)", () => {
  /** A hand grenade slot up with none left, the trigger idle: the class 'y', `FUN_005bdb00` answering 0. */
  const EMPTY = { ...IDLE, grenadeSelected: true, grenade: false };

  it('one left or none, an enemy marked: the rifle stays down; a hot rifle lowers at once, the countdown skipped', () => {
    for (const hand of [Y, EMPTY]) {
      const r = new WeaponRaise();
      frames(r, 30, { ...hand, enemies: 1 });
      expect(r.stats().state).toBe('down');
      expect(r.weight()).toBe(0);
      const h = hot();
      expect(h.frame(DT, { ...hand, enemies: 1 })).toBeLessThan(1);
      expect(h.stats()).toMatchObject({ state: 'down', moving: true });
    }
  });

  it('control: the firearm up, an enemy marked -- the rifle comes up (D:L453087-453092): the count does reach the raise', () => {
    const r = new WeaponRaise();
    expect(frames(r, 12, { ...IDLE, enemies: 1 }).at(-1)).toBe(1);
  });

  it("control: one left, the press is the wind-up's -- the edge back at 0, nothing asked (D:L453633, D:L453637-453661)", () => {
    const r = new WeaponRaise();
    r.frame(DT, { ...Y, trigger: true });
    expect(r.stats()).toMatchObject({ state: 'down', edge: 0 });
  });

  it('none left, the press is no wind-up -- the edge 2, then 1, the rifle asked up while held; let go, 3, then down at once', () => {
    const r = new WeaponRaise();
    r.frame(DT, { ...EMPTY, trigger: true });
    expect(r.stats()).toMatchObject({ state: 'up', edge: 2 });           // D:L453633-453634
    r.frame(DT, { ...EMPTY, trigger: true });
    expect(r.stats()).toMatchObject({ state: 'up', edge: 1 });           // D:L453612-453613
    frames(r, 10, { ...EMPTY, trigger: true });
    expect(r.weight()).toBe(1);                                          // held: up, as a firearm's trigger
    r.frame(DT, EMPTY);
    expect(r.stats()).toMatchObject({ state: 'up', edge: 3 });           // let go: the countdown reset (D:L453602-453610)
    r.frame(DT, EMPTY);
    expect(r.stats()).toMatchObject({ state: 'down', edge: 0, moving: true });   // the class 'y': down at once, no 5 s
    expect(r.stats().countdown).toBeCloseTo(LOWER_DELAY_S, 6);           // and frozen there, not run (D:L453597-453599)
  });

  it("the slot's last grenade thrown: up at the release, down two updates on as with one left, and down through the pop -- no countdown", () => {
    const r = hot();
    expect(r.frame(DT, { ...EMPTY, release: 'gated' })).toBe(1);         // R: the count spent at the launch, the class kept
    r.frame(DT, EMPTY);
    expect(r.stats()).toMatchObject({ state: 'up', edge: 3 });           // R+1
    r.frame(DT, EMPTY);
    expect(r.stats()).toMatchObject({ state: 'down', edge: 0 });         // R+2; the firearm's rule would hold it up 5 s
    frames(r, 40, EMPTY);
    r.frame(DT, { ...EMPTY, pop: true });
    expect(r.stats()).toMatchObject({ state: 'down', edge: 0 });
    expect(r.weight()).toBe(0);
  });

  // research 326 s7.2's measured chain (1, 3, 2, 1), now under the class: the press after the pop asks up, none left
  it('R1 held through the last grenade: 1 under the clip, 3 at the pop, then 2, 1 -- unchanged with the empty slot named', () => {
    const HELD = { ...EMPTY, trigger: true };
    const r = hot();
    r.frame(DT, { ...FIRING, grenadeSelected: true, grenade: true, release: 'gated' });
    frames(r, 20, HELD);
    expect(r.stats()).toMatchObject({ state: 'up', edge: 1 });
    r.frame(DT, { ...HELD, pop: true });
    expect(r.stats()).toMatchObject({ state: 'down', edge: 3 });
    r.frame(DT, HELD);
    expect(r.stats()).toMatchObject({ state: 'up', edge: 2 });
    r.frame(DT, HELD);
    expect(r.stats().edge).toBe(1);
  });

  it('RED: names its reading -- EMPTY_GRENADE_RAISE_READING', () => {
    expect(EMPTY_GRENADE_RAISE_READING).toBe('down while idle, as with one left; a press asks up while held, no wind-up');
  });

  it("the feed carries the hand's empty slot to the raise beside the enemy count (`ItemRaise.grenadeSelected`, `grenade`)", () => {
    const feed = new RaiseFeed();
    const input = feed.input(snapshot(), false, { ...IDLE, enemies: 1 }, { grenade: false, grenadeSelected: true, windUp: false, trigger: false });
    expect(input).toMatchObject({ grenade: false, grenadeSelected: true, enemies: 1, lowered: false });
  });
});

// ---- the page's body: Play's feed (the hold's start, the hand's item) ------------------------------------------------

/** A still SEAL on the floor, its hold set by the test. */
function snapshot(): PlaySnapshot {
  return {
    feet: [0, 0, 0], yaw: 0, pitch: 0, vx: 0, vz: 0, vy: 0, airborne: false, crouched: false, stance: 'stand', landing: null,
    jumps: 0, ground: { state: 'idle', forward: 0, right: 0, cls: 0 }, action: null, turnRate: 0,
  } as PlaySnapshot;
}

/** A Play with no body, walking on a stub whose snapshot the test moves; the firearm's trigger and, when given, the hand. */
function playRig(hand?: { grenade: boolean; windUp: boolean; trigger: boolean }) {
  const play = new Play();
  const camera = new PerspectiveCamera();
  const s = snapshot();
  let serial = 0;
  const walk = { snapshot: () => s, view: () => 'third' as const };
  const input = { trigger: false, aiming: false };
  play.setWeaponInput(() => ({ ...input }));
  if (hand) play.setItemRaise(() => ({ ...hand }));                     // `./matchThrow`'s feed; none for a copy
  const frame = (): number => { play.frame(DT, walk as never, camera); return play.weaponStats().raise.weight; };
  const run = (n: number): number[] => Array.from({ length: n }, frame);
  const hold = (clip: HoldClip | null): void => {
    if (clip) { s.hold = clip; s.holdSerial = ++serial; } else { delete s.hold; delete s.holdSerial; }
  };
  /** Hot: the firearm's trigger 0.2 s, let go one frame. */
  const heat = (): void => { input.trigger = true; run(12); input.trigger = false; run(1); expect(play.weaponStats().raise.weight).toBe(1); };
  return { play, input, run, hold, heat };
}

describe("NU-8a B1 on the page's body: Play hears the hold's start and the hand (research 326 §6 B1)", () => {
  it("a throw's hold start is the release: a hot rifle with a grenade left falls from the third frame and is 0 at the pop", () => {
    const hand = { grenade: false, windUp: false, trigger: false };
    const r = playRig(hand);
    r.heat();
    hand.grenade = true;                                                 // the grenade up on the release's own frame
    r.hold('seal_throwgrenade');
    const w = r.run(91);
    expect(w.slice(0, 2)).toEqual([1, 1]);
    expect(w[2]).toBeLessThan(1);
    expect(w[90]).toBe(0);
    r.hold(null);                                                        // the pop
    expect(r.run(60).every((x) => x === 0)).toBe(true);                // a grenade left: down and stays down
  });

  // LATER 1442's review F3: the sidearm's standing throw plays the rifle's `Throw grenade` (`handAnim`: only the peek
  // tosses swap, research 85 §8.1 item 3), which `FUN_0059d830`'s list holds (D:L457352-457355): inside the gates, as the
  // rifle's. *Was: `Pistol throw grenade`, outside both gates, lowered one update sooner.*
  it("a cold rifle: the two-update rise under the clip, then out; the pistol hand's throw (the rifle's hold code with the pistol in hand) and the pistol toss as the rifle's", () => {
    const rifle = playRig({ grenade: true, windUp: false, trigger: false });
    rifle.run(30);
    rifle.hold('seal_throwgrenade');
    // LATER 185, restated: a game frame's rise (RISE, FALL_FROM; was 1/6, 1/3, 0.3 and 2/15 at 1/60 s), the weights in float32
    const w = rifle.run(14);
    expect(w[0]).toBeCloseTo(ease(RISE[0]), 5);
    expect(w[1]).toBeCloseTo(ease(RISE[1]), 5);
    expect(w[2]).toBeCloseTo(ease(FALL_FROM[1]), 5);
    expect(w[13]).toBe(0);
    const pistol = playRig({ grenade: true, windUp: false, trigger: false });
    pistol.play.setItem('pistol');
    pistol.run(30);
    expect(throwReleaseOf('seal_throwgrenade', true)).toBe('gated');
    pistol.hold('seal_throwgrenade');                                    // the rifle's `Throw grenade`: inside the gates
    const p = pistol.run(3);
    [ease(RISE[0]), ease(RISE[1]), ease(FALL_FROM[1])].forEach((x, i) => expect(p[i]).toBeCloseTo(x, 5));
    const toss = playRig({ grenade: true, windUp: false, trigger: false });
    toss.play.setItem('pistol');
    toss.run(30);
    toss.hold('seal_p_tossgrenade');                                     // the pistol toss: in both lists
    const t = toss.run(3);
    [ease(RISE[0]), ease(RISE[1]), ease(FALL_FROM[1])].forEach((x, i) => expect(t[i]).toBeCloseTo(x, 5));
  });

  // B2-19 = LATER 1484 (R4P-211's IsThrowing task; reading, pending review): `Pistol peek right toss` (DAT_003deb28) and
  // `Pistol peek left toss` (DAT_003deb38) are in neither r0001 list -- `FUN_0059d830`'s inline one (D:L457352-457355)
  // nor `FUN_005a7d10`'s (D:L462579-462582), the same words -- but r0004's CanStartThrow (0x005a3350, D4:L498360-498393)
  // asks IsThrowing(actor, 0) (0x005ad9f0) in place of its list, and that one holds them (D4:L503634-503657; the triage's
  // r0004 side, not re-read here): inside the gates, as every other throw. The bit-7 branch waits for the pop; a hand
  // grenade left lowers it two updates on, as the rifle's `Throw grenade`. Was (r0001): outside, lowered on the next update.
  it("the pistol hand's peek tosses (the rifle's lean codes with the pistol in hand) ride inside the gates in r0004 (IsThrowing(actor, 0)): not lowered on the next update", () => {
    expect(throwReleaseOf('seal_toss_rlean', true)).toBe('gated');
    expect(throwReleaseOf('seal_toss_llean', true)).toBe('gated');
    expect(throwReleaseOf('seal_toss_rlean', false)).toBe('gated');
    expect(throwReleaseOf('seal_toss_llean', false)).toBe('gated');
    expect(throwReleaseOf('seal_p_tossgrenade', true)).toBe('gated');
    for (const clip of ['seal_toss_rlean', 'seal_toss_llean'] as const) {
      const lean = playRig({ grenade: true, windUp: false, trigger: false });
      lean.play.setItem('pistol');
      lean.run(30);
      lean.hold(clip);
      const p = lean.run(3);
      // the rifle's standing throw's three (above): up at the release, still rising at R+1, down from R+2
      [ease(RISE[0]), ease(RISE[1]), ease(FALL_FROM[1])].forEach((x, i) => expect(p[i], `${clip} R+${i}`).toBeCloseTo(x, 5));
    }
  });

  it("a hand grenade taken up lowers a hot rifle at once; a placing's trigger raises it and the countdown holds it 5 s; the placings' and C4's holds ask nothing themselves", () => {
    const hand = { grenade: false, windUp: false, trigger: false };
    const r = playRig(hand);
    r.heat();
    hand.grenade = true;
    const down = r.run(31);
    expect(down[0]).toBeLessThan(1);
    expect(down[30]).toBe(0);
    hand.grenade = false;                                                // a claymore up: the class is not 'y'
    r.run(400);                                                          // the countdown the take-up kept runs out (the firearm's rule)
    expect(r.play.weaponStats().raise.weight).toBe(0);
    r.hold('seal_place_claymore');                                       // the hold alone raises nothing (the press does)
    expect(r.run(10).every((x) => x === 0)).toBe(true);
    hand.trigger = true;                                                 // the placing's press
    const up = r.run(8);
    expect(up[7]).toBe(1);
    hand.trigger = false;
    const held = r.run(Math.round(5 / DT) + 40);
    expect(held[Math.round(4.9 / DT)]).toBe(1);
    expect(held[held.length - 1]).toBe(0);
    r.hold('seal_put_onwall');                                           // C4's plant (the Action button's)
    expect(r.run(30).every((x) => x === 0)).toBe(true);
  });
});

describe("NU-8a B1 on the others' bodies: the replicated hold's start, no hand on the wire (REMOTE_HAND_RAISE_READING)", () => {
  it("a hot copy at another's throw falls from the third frame, is 0 at the pop and stays down until its trigger; a placing's hold asks nothing", () => {
    const r = playRig();                                                 // `./remotePlayers`' feed: the wire's trigger and aim alone
    r.heat();
    r.hold('seal_throwgrenade');
    const w = r.run(91);
    expect(w.slice(0, 2)).toEqual([1, 1]);
    expect(w[2]).toBeLessThan(1);
    expect(w[90]).toBe(0);
    r.hold(null);
    expect(r.run(Math.round(5 / DT) + 30).every((x) => x === 0)).toBe(true);   // not the countdown: a grenade still in hand
    r.input.trigger = true;                                              // the firearm's trigger on the wire: the hand is the firearm's
    expect(r.run(8)[7]).toBe(1);
    r.input.trigger = false;
    r.run(Math.round(5.6 / DT));
    expect(r.play.weaponStats().raise.weight).toBe(0);
    r.hold('seal_place_claymore');                                       // a claymore's, or the bomb's plant: the wire cannot tell
    expect(r.run(30).every((x) => x === 0)).toBe(true);
  });
});

// ---- the page's own kit: ./matchThrow's feed to the raise -------------------------------------------------------------

/** `./matchThrow` mounted on a real Play (no body), a walk stub whose hold the throw lays, a firearm stub with its trigger. */
function pageRig() {
  const play = new Play();
  const camera = new PerspectiveCamera();
  const s = snapshot();
  let serial = 0;
  let fireDown = false;
  const walk = {
    grid: () => null, gridOfGround: () => null, snapshot: () => s, view: () => 'third', fireAim: () => null, feet: () => s.feet,
    drawnFeet: () => s.feet, hold: (clip: HoldClip) => { s.hold = clip; s.holdSerial = ++serial; return true; },
    mode: () => 'walk', isDead: () => false, fireAllowed: () => true, placeRefused: () => null, swapGate: () => true, onActionEnd: () => () => {},
    launcherRaised: () => {}, launcherLowered: () => {}, launcherCleared: () => {}, onLauncherStickLower: () => () => {},
  };
  const firearm = {
    shotRumble: () => {},                              // CTL-2: the hands' fire step's motors
    fire: { release: () => { fireDown = false; }, magazineOf: () => ({ rounds: 0, capacity: 0, spare: 0, reloading: false }) },
    zoom: { state: () => 1 }, kit: { swapping: () => false, item: () => 'rifle', state: () => ({ swap: null }) },
    setZoom: () => {}, showFireMode: () => {}, item: () => 'rifle', record: () => ({ name: 'M4A1' }), records: () => [{}, {}],
    icon: () => 'm4.tif', selectFirearm: () => true, shoulderGate: () => true, kitFree: () => true,
    effects: { run: () => false, play: () => false },                   // the grenade's blast, seconds on
  };
  const deps: MatchThrowDeps = {
    scene: new Scene(), walk: walk as never, fly: { shakeScreen: () => {} }, play, loadouts: new PlayerLoadout(),
    view: () => null, map: () => null, net: () => null, firearm: () => firearm as never,
    audio: { onAnimCallback: () => null, play: () => {} } as never,
  };
  const t = mountThrowables(deps);
  const hands = t.hands();
  play.setWeaponInput(() => ({ trigger: fireDown, aiming: false }));  // `./matchFirearm`'s feed
  /** The page's order: the throwables' frame, then the body's. */
  const frame = (): number => { t.frame(DT); t.poseFrame(DT); play.frame(DT, walk as never, camera); return play.weaponStats().raise.weight; };
  const run = (n: number): number[] => Array.from({ length: n }, frame);
  const fire = (down: boolean): void => { if (!hands.trigger(down)) fireDown = down; };
  return { t, s, play, hands, run, fire };
}

describe("NU-8a B1 on the page's own kit: ./matchThrow feeds the raise (the take-up, the wind-up, the placing's trigger)", () => {
  it("the M67 taken up lowers a hot rifle at once; thrown with one left, the rifle is 0 at the pop", () => {
    const p = pageRig();
    p.fire(true); p.run(12); p.fire(false); p.run(1);
    expect(p.play.weaponStats().raise.weight).toBe(1);
    expect(p.t.grenade.select('M67')).toBe(true);
    expect(p.t.grenade.stats().left).toBeGreaterThan(1);
    const down = p.run(31);
    expect(down[0]).toBeLessThan(1);                                     // today: held by the countdown
    expect(down[30]).toBe(0);
    p.fire(true);                                                        // the wind-up
    expect(p.t.grenade.phase()).toBe('holding');
    expect(p.run(30).every((x) => x === 0)).toBe(true);
    p.fire(false);                                                       // the release
    const w = p.run(91);
    expect(p.s.hold).toBe('seal_throwgrenade');
    const r = w.findIndex((x) => x > 0);                                 // the release seen by the body
    expect(w[r]).toBeCloseTo(ease(RISE[0]), 5);                            // LATER 185: a game frame's rise (was 1/6, 1/3, 0.3)
    expect(w[r + 1]).toBeCloseTo(ease(RISE[1]), 5);
    expect(w[r + 2]).toBeCloseTo(ease(FALL_FROM[1]), 5);
    expect(w[r + 14]).toBe(0);
    expect(w[90]).toBe(0);
    delete p.s.hold; delete p.s.holdSerial;                              // the pop
    expect(p.run(60).every((x) => x === 0)).toBe(true);
  });

  it("the claymore's trigger raises the rifle as the firearm's does and the countdown holds it 5 s (D:L453633-453634)", () => {
    const p = pageRig();
    expect(p.t.grenade.select('Claymore')).toBe(true);
    p.run(10);
    expect(p.play.weaponStats().raise.weight).toBe(0);
    p.fire(true);
    const up = p.run(8);
    expect(up[7]).toBe(1);                                               // today: no raise at a placing's press
    p.fire(false);
    const held = p.run(Math.round(5 / DT) + 40);
    expect(held[Math.round(4.9 / DT)]).toBe(1);
    expect(held[held.length - 1]).toBe(0);
  });

  // The review's F3 (b), (c): the countdown the release's edge-3 update (D:L453603-453610) or the wind-up's press
  // (D:L453625-453632) reset is frozen while the class is 'y' (the 'y' branch runs none, D:L453598) and nothing on the
  // swap path writes `ctrl+0x234`, so the firearm taken back up runs it whole: the rifle up for 5 s, no trigger pressed.
  // The own body only -- a copy stays down (`REMOTE_HAND_RAISE_READING`).
  it("the firearm taken back after a throw with one left, or during the wind-up, runs the frozen countdown: the rifle up 5 s", () => {
    for (const when of ['after the throw', 'during the wind-up'] as const) {
      const p = pageRig();
      expect(p.t.grenade.select('M67')).toBe(true);
      p.run(40);
      p.fire(true);
      p.run(30);
      if (when === 'after the throw') {
        p.fire(false);
        p.run(91);
        delete p.s.hold; delete p.s.holdSerial;                          // the pop
        expect(p.run(120).every((x) => x === 0), when).toBe(true);       // the class 'y': down, the countdown frozen
      }
      expect(p.t.grenade.select('rifle'), when).toBe(true);             // the swap back (PAR-19 D07 during the wind-up)
      if (when === 'during the wind-up') p.fire(false);
      const w = p.run(Math.round(5.6 / DT));
      expect(w[11], when).toBe(1);                                       // up in its 0.1 s
      expect(w[Math.round(4.9 / DT)], when).toBe(1);                    // held by the countdown, nothing pressed
      expect(w[w.length - 1], when).toBe(0);                             // then out
    }
  });
});

// ---- RAISE-HELD-FIRE (m02d): the trigger held with a hand grenade up -----------------------------------------------------

/**
 * RAISE-HELD-FIRE (m02d; `HELD_TRIGGER_ITEM_RAISE_READING`, reading, pending review): the controller's trigger is the pad's
 * level whatever is in the hand (`FUN_00594cf0` D:L453543-453567), and the slot change leaves it (`FUN_005c4b10`; research
 * 211 §10). A trigger held from before the take-up stays at edge 1, whose call `FUN_005dfe30(body)` (D:L453612-453613)
 * the decompiler prints with no second argument: the ELF passes `$a1 = 1` (0x596128 `addiu $a1, $zero, 1`, kept through
 * the edge-1 compare at 0x59612c to the call at 0x596298) -- so a held fire asks the rifle UP every update, the countdown
 * reset. A fresh press with a hand grenade up (edge 2, the class 'y' with one left, `FUN_005bdb00`) is the wind-up's: the
 * countdown reset, no request, the edge back to 0 (D:L453624-453660). Let go, the class 'y' lowers it at once (D2).
 */
describe('RAISE-HELD-FIRE (m02d): a hand grenade up with the trigger held (FUN_00594cf0 D:L453612-453613, D:L453624-453660)', () => {
  const HELD_Y = { ...FIRING, grenade: true };

  it('a hot rifle, the trigger held through the take-up: asked up every update, at 1 while held; let go, down at once', () => {
    const r = new WeaponRaise();
    frames(r, 12, FIRING);
    expect(r.weight()).toBe(1);
    const held = frames(r, Math.round(6 / DT), HELD_Y);                  // past the 5 s countdown: it is reset every update
    expect(held.every((x) => x === 1)).toBe(true);
    expect(r.stats()).toMatchObject({ state: 'up', edge: 1, countdown: 5 });
    expect(r.frame(DT, Y)).toBe(1);                                      // the let-go's edge 3: the countdown reset, no request
    expect(r.stats().edge).toBe(3);
    expect(r.frame(DT, Y)).toBeLessThan(1);                              // edge 0 with the class 'y': down at once (D2)
    expect(r.stats()).toMatchObject({ state: 'down', moving: true });
  });

  it('a lowered rifle, the trigger held from before the take-up (edge 1): comes up in its 0.1 s, as the firearm\'s hold', () => {
    const r = new WeaponRaise();
    r.frame(DT, FIRING);                                                 // the firearm's press, the edge 2
    r.frame(DT, HELD_Y);                                                 // the grenade up under the hold: the edge 1
    expect(r.stats().edge).toBe(1);
    const up = frames(r, 4, HELD_Y);
    expect(up[0]).toBe(1);                                               // in 0.1 s: three game frames from a cleared envelope
    expect(r.stats().state).toBe('up');
  });

  it("RED: a fresh press with a hand grenade up asks nothing (the wind-up's edge 2, D:L453624-453660): the edge back to 0, the countdown reset", () => {
    const r = new WeaponRaise();
    frames(r, 30, Y);
    expect(r.weight()).toBe(0);
    const w = frames(r, 20, HELD_Y);                                     // each update an edge-2 press: never edge 1
    expect(w.every((x) => x === 0)).toBe(true);
    expect(r.stats()).toMatchObject({ state: 'down', edge: 0, countdown: 5 });
  });

  it('names its readings: HELD_TRIGGER_ITEM_RAISE_READING, RAISE_CAPABILITY_GATE_READING', () => {
    expect(HELD_TRIGGER_ITEM_RAISE_READING).toBe('up while held from before the take-up; a press with a grenade up asks nothing');
    expect(RAISE_CAPABILITY_GATE_READING).toBe('taken as passed');
  });
});

/**
 * RAISE-HELD-FIRE (m02d): the page's assembly -- the throwables' part and the one firearm with its hands, as `./main` and
 * `./matchMount` wire them (`./bombBlastShakeChain.test.ts`'s `page`): a real `grenade.select('M67')` under a held
 * firearm trigger, the raise's feed the firearm's (`play.setWeaponInput`) and the throwables' (`play.setItemRaise`).
 */
function assembledRig() {
  const c = document.createElement('canvas');
  c.setPointerCapture = () => undefined;
  c.releasePointerCapture = () => undefined;
  c.hasPointerCapture = () => false;
  const scene = new Scene();
  const fly = new FlyCamera(c);
  const walk = new WalkMode(fly);
  const play = new Play();
  const loadouts = new PlayerLoadout();
  const camera = new PerspectiveCamera();
  const s = snapshot();
  vi.spyOn(walk, 'snapshot').mockImplementation(() => s);
  vi.spyOn(walk, 'mode').mockReturnValue('walk');
  vi.spyOn(walk, 'swapGate').mockReturnValue(true);
  let firearm: MatchFirearm | null = null;
  const throws = mountThrowables({
    scene, walk, fly, play, loadouts, view: () => null, map: () => null, net: () => null, firearm: () => firearm!,
    audio: { onAnimCallback: () => null, onFire: () => null, play: () => {} } as unknown as MatchThrowDeps['audio'],
  });
  firearm = mountFirearm({
    scene, fly, walk, play, loadouts, remote: new RemotePlayers(scene), hud: new Hud(), view: () => null, map: () => null,
    body: () => null, net: () => null, blocked: () => false, refreshFog: () => {}, hands: throws.hands(),
  });
  const fa = firearm;
  const bodyWalk = { snapshot: () => s, view: () => 'third' as const };
  /** The page's order: the firearm's frame, the throwables', then the body's. */
  const frame = (): number => {
    fa.fireFrame(DT, true);
    throws.frame(DT); throws.poseFrame(DT);
    play.frame(DT, bodyWalk, camera);
    return play.weaponStats().raise.weight;
  };
  const run = (n: number): number[] => Array.from({ length: n }, frame);
  return { throws, firearm: fa, play, run, dispose: () => { throws.dispose(); } };
}

describe('RAISE-HELD-FIRE (m02d) on the page\'s assembly: the M67 taken up under a held firearm trigger', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("the OWNER'S rule (GRENADE_LOWERS_OWNER, MISSION OT.R159): the M67 taken up under a held trigger puts the rifle down and keeps it down", () => {
    // RAISE-HELD-FIRE (m02d) read the held edge 1 as asking the rifle up through the take-up (`HELD_TRIGGER_ITEM_RAISE_READING`);
    // the owner's ruling sets that aside for a hand grenade held ("a grenade in hand puts the rifle down ... even if our
    // readings are wrong", OT.R159): down within the take-up's frames, held down while R1 stays held and after the let-go.
    const p = assembledRig();
    p.firearm.trigger(true);                                             // the firearm's own press
    const up = p.run(12);
    expect(up[11]).toBe(1);
    expect(p.throws.grenade.select('M67')).toBe(true);                  // the take-up, R1 still down
    expect(p.throws.grenade.stats().left).toBeGreaterThan(0);
    const held = p.run(Math.round(6 / DT));
    expect(held.slice(3).every((x) => x === 0)).toBe(true);             // was (m02d): held at 1 while R1 stayed down
    p.firearm.trigger(false);                                            // the let-go
    const after = p.run(20);
    expect(after.every((x) => x === 0)).toBe(true);
    p.dispose();
  });

  it('the trigger let go before the take-up: the M67 lowers the hot rifle at once (D2 from a real equip)', () => {
    const p = assembledRig();
    p.firearm.trigger(true); p.run(12); p.firearm.trigger(false); p.run(1);
    expect(p.play.weaponStats().raise.weight).toBe(1);
    expect(p.throws.grenade.select('M67')).toBe(true);
    const down = p.run(20);
    expect(down[0]).toBeLessThan(1);
    expect(down[19]).toBe(0);
    p.dispose();
  });
});

/**
 * LATER 180 (research 215 s8.3): the turret's slot's zero times (`FUN_005dfff0`, the mount's take-up D:L412218) -- a lower
 * ends at once (`seal+0x116c` = 0.99 x `seal+0xeec` = 0, D:L494255) and a raise from it parks the envelope at 0
 * (D:L494213-494216), so once lowered the weight reads 0 for the rest of the mount; the firearm's times bring it back up.
 */
describe('LATER 180: the raise under the slot\'s times (FUN_005c4b10 D:L478849-478857)', () => {
  it('RED: mounted (zero times), a raised rifle lowers at once and no press raises it again', () => {
    const r = hot();
    r.setTimes(ZERO_RAISE_TIMES);
    expect(r.weight()).toBe(1);                                         // the times only: the envelope keeps its own
    for (let i = 0; i < 310; i++) r.frame(DT, IDLE, DT);                // the 5 s countdown, then the lower
    expect(r.weight()).toBe(0);
    expect(frames(r, 30, FIRING).every((w) => w === 0)).toBe(true);     // the press asks; the envelope parks at 0
  });
  it('dismounted (the firearm\'s times again), the rifle comes up in 0.1 s', () => {
    const r = new WeaponRaise();
    r.setTimes(ZERO_RAISE_TIMES);
    frames(r, 10, FIRING);
    expect(r.weight()).toBe(0);
    r.setTimes(RAISE_TIMES);
    expect(frames(r, 10, FIRING).at(-1)).toBe(1);
  });
});

/**
 * B-01 D1 (the nade swap's accuracy; reading, reviewed by two readers; the countdown's state observed in IQ-169,
 * unscored; the D1-specific leg IQ-185 (PC 4, B01-RECAP-PC4) owed): the controller's idle branch
 * tests the hand's CLASS alone. r0004's `CSealCtrl::PreTick` asks `CZKit::GetCurItemIDType` (0x5cf750, which reads no
 * count) and compares it with 0x79 (0x59bbac-0x59bbc4); with it set and the trigger idle (0x59be00-0x59be0c) it asks the
 * rifle down and jumps over both the countdown's decrement (0x59be20-0x59be84) and its re-seed (0x59be88-0x59bed8): the
 * countdown `ctrl+0x234` is FROZEN whatever the slot's count (r0001's twin `FUN_00594cf0` D:L453568, D:L453598-453600).
 * The edge-2 wind-up needs the class AND a round left (`CurItemHasAmmo` 0x5c46b0 at 0x59bc40-0x59bc50; r0001
 * `FUN_005bdb00` D:L474541-474549). An empty hand grenade stays selected (research 361 s2). The port fed `grenade` as
 * "the class with one left", so with the slot empty the idle branch ran the countdown down and a return to the rifle 5 s
 * on found it spent: the rifle stayed down. IQ-169 (B01-SWAP-PC2, unscored) saw the original's `ctrl+0x234` hold 5.0
 * there while the page's ran down; the S+2 below is a reading, not measured (research 321 s7.10).
 */
describe('B-01 D1: an empty hand grenade selected freezes the countdown as a full one (0x59bbac-0x59bbc4, 0x59be00-0x59be0c)', () => {
  /** A hand grenade selected, its slot empty, the trigger idle: the class 0x79, no round left. */
  const EMPTY = { ...IDLE, grenadeSelected: true, grenade: false };
  /** The same with one left. */
  const ONE = { ...IDLE, grenadeSelected: true, grenade: true };
  /**
   * Zero times, the hand fed `hand`, a release, its pop, then `idle` game frames (6 s by default); the countdown at the
   * return. The 5.0 s it holds is the re-arm of the release's gated let-go edge (the edge 3 while the throw gate refuses;
   * the wind-up's press re-arms it always, 0x59bbf0-0x59bc44) from `ctrl+0x22c` 5.0 + `ctrl+0x230` 0 (r0004's constructor
   * stores, 0x59e1dc and 0x59e210-0x59e214; r0001 D:L454808-454809).
   */
  const script = (hand: typeof EMPTY, idle = Math.round(6 / DT)): WeaponRaise => {
    const r = new WeaponRaise();
    r.setTimes(ZERO_RAISE_TIMES);
    frames(r, 10, hand);
    r.frame(DT, { ...hand, release: 'gated' });
    frames(r, 20, hand);
    r.frame(DT, { ...hand, pop: true });
    frames(r, idle, hand);
    return r;
  };
  /** Back on the rifle (its times, no grenade, no trigger): the weights of the first game frames. */
  const back = (r: WeaponRaise): number[] => { r.setTimes(RAISE_TIMES); return frames(r, 4, IDLE); };

  it('RED: none left -- the countdown still 5 s at the return, and the rifle up (weight 1) two game frames after it', () => {
    const r = script(EMPTY);
    expect(r.stats().countdown).toBeCloseTo(LOWER_DELAY_S, 6);           // today: 0, run down under the empty slot
    expect(r.stats().state).toBe('down');
    const w = back(r);
    expect(w[1]).toBeLessThan(1);
    expect(w[2]).toBe(1);                                    // S+2 (a literal); today: 0, the state stays down
  });

  // The second reader's addition 2 (seat-shots, a hand trace of the port's source, not a run): inside the first 5 s the
  // port's idle branch asked UP under the empty grenade's zero times, the envelope parked at 0 and re-requested every
  // other tick, so the rifle's times at the return gave 1.0 on S (one parity) or S+3 (the other); r0004 was DOWN and
  // cleared, so S+2 at either.
  for (const idle of [30, 31]) {
    it(`RED: none left, the return ${idle} game frames after the pop (inside the 5 s): weight 1 on S+2, not S or S+3`, () => {
      const r = script(EMPTY, idle);
      expect(r.stats().state).toBe('down');
      const w = back(r);
      expect(w[0]).toBeLessThan(1);
      expect(w[1]).toBeLessThan(1);
      expect(w[2]).toBe(1);                                               // S+2
    });
  }

  it('pin: one left -- the same script, the same countdown and the same rise', () => {
    const r = script(ONE);
    expect(r.stats().countdown).toBeCloseTo(LOWER_DELAY_S, 6);
    const w = back(r);
    expect(w[1]).toBeLessThan(1);
    expect(w[2]).toBe(1);                                                 // S+2
  });

  it('the edge-2 wind-up needs a round left (0x59bc40-0x59bc50): none left, a press asks the rifle up; one left, nothing', () => {
    const none = new WeaponRaise();
    none.setTimes(ZERO_RAISE_TIMES);
    frames(none, 5, EMPTY);
    none.frame(DT, { ...EMPTY, trigger: true });
    expect(none.stats()).toMatchObject({ state: 'up', edge: 2 });         // the press's own request (D:L453633-453634)
    const one = new WeaponRaise();
    one.setTimes(ZERO_RAISE_TIMES);
    frames(one, 5, ONE);
    one.frame(DT, { ...ONE, trigger: true });
    expect(one.stats()).toMatchObject({ state: 'down', edge: 0 });        // the wind-up's: no request, the edge 2 -> 0
  });

  it("RED: the feed carries the class through from the page's kit (RaiseFeed.input)", () => {
    const feed = new RaiseFeed();
    const input = feed.input(snapshot(), false, IDLE, { grenade: false, grenadeSelected: true, windUp: false, trigger: false });
    expect(input).toMatchObject({ grenade: false, grenadeSelected: true });
  });
});

/**
 * ENEMY-RAISE ER-1 (SCOPE.md s3.4 tests 1-3 and 6; reading, pending review): the controller's `ctrl+0xc0` is the count of
 * enemies the body's own perception has marked -- `FUN_005c9b30` zeroes it (D:L482090) and adds one for each record that
 * passes the team-word, active, kind and mark tests (D:L482101-482132) -- and the player control asks the rifle UP while it
 * is over 0, or in a scope (`FUN_00594cf0` D:L453088-453092); idle, a 1 re-arms the 5.0 s countdown and a 2 runs it down
 * (D:L453568-453601). The port read `ctrl+0xc0` as the aim lane (`AIM_HOLDS_RAISE`, retired). While `DAT_003df1b0` is 0
 * the player control returns at once (D:L453067-453070) and the count is not refreshed (D:L454091-454095): `gated`.
 */
describe('ENEMY-RAISE ER-1: the marked-enemy count holds the rifle up (FUN_00594cf0 D:L453088-453092, D:L453568-453601)', () => {
  const ENEMY = { ...IDLE, enemies: 1 };
  /** Frames until the state is first 'down' (its index), or -1 within `n`. */
  const firstDown = (r: WeaponRaise, n: number, input: Parameters<WeaponRaise['frame']>[1]): number => {
    for (let i = 0; i < n; i++) { r.frame(DT, input); if (r.stats().state === 'down') return i; }
    return -1;
  };

  it('RED 1: a marked enemy with the trigger idle and no scope asks the rifle UP and re-arms the countdown to 5.0', () => {
    const r = new WeaponRaise();
    const up = frames(r, 4, ENEMY);
    expect(up[2]).toBe(1);                                                // in 0.1 s: three game frames from a cleared envelope
    expect(r.stats()).toMatchObject({ state: 'up', edge: 0, countdown: 5 });
    const held = frames(r, Math.round(10 / DT), ENEMY);                   // past the 5 s countdown: re-armed every update
    expect(held.every((w) => w === 1)).toBe(true);
    expect(r.stats()).toMatchObject({ state: 'up', countdown: 5 });
  });

  it('RED 2: the hold -- the count back to 0, the rifle stays up 5.0 s (within one game frame), then DOWN over its 0.5 s out', () => {
    const r = new WeaponRaise();
    frames(r, 10, ENEMY);
    const at = firstDown(r, 400, IDLE);
    expect(at).toBe(Math.ceil(LOWER_DELAY_S / DT) - 1);                   // the 150th update: 5.005 s (the pilot trace: idle -0.005)
    expect(Math.abs((at + 1) * DT - LOWER_DELAY_S)).toBeLessThan(DT);
    const out = frames(r, Math.ceil(0.5 / DT) + 1, IDLE);
    expect(out[Math.floor(0.5 / DT) - 2]).toBeGreaterThan(0);            // still falling just short of 0.5 s
    expect(out.at(-1)).toBe(0);                                           // out by 0.5 s (0.99 x 0.5 from full, D:L494250-494255)
  });

  it('RED 3: the hand grenade (class y) up forces DOWN even with an enemy marked (D:L453598)', () => {
    const r = new WeaponRaise();
    frames(r, 10, ENEMY);
    expect(r.weight()).toBe(1);
    expect(r.frame(DT, { ...ENEMY, grenade: true })).toBeLessThan(1);     // down at once, the countdown skipped
    expect(r.stats()).toMatchObject({ state: 'down', moving: true });
    const w = frames(r, 30, { ...ENEMY, grenade: true });
    expect(w.at(-1)).toBe(0);
  });

  it('RED 6: the gate (DAT_003df1b0 0) -- no request, no countdown and no edge while gated; the lower 5.0 s of ungated time after it reopens', () => {
    const r = new WeaponRaise();
    frames(r, 10, ENEMY);
    expect(r.stats()).toMatchObject({ state: 'up', countdown: 5 });
    const gated = frames(r, Math.round(10 / DT), { ...ENEMY, gated: true });
    expect(gated.every((w) => w === 1)).toBe(true);
    expect(r.stats()).toMatchObject({ state: 'up', countdown: 5, edge: 0 });
    frames(r, Math.round(10 / DT), { ...IDLE, gated: true });              // the stale count gone under the gate: still frozen
    expect(r.stats()).toMatchObject({ state: 'up', countdown: 5 });
    const at = firstDown(r, 400, IDLE);                                   // reopened with no enemy: not at once, not held
    expect(at).toBe(Math.ceil(LOWER_DELAY_S / DT) - 1);
    frames(r, 30, IDLE);
    expect(r.weight()).toBe(0);
    // a lowered rifle: a gated frame with an enemy counted does not raise it (D:L453067-453070, D:L454091-454093)
    const still = frames(r, 30, { ...ENEMY, gated: true });
    expect(still.every((w) => w === 0)).toBe(true);
    expect(r.stats().state).toBe('down');
    // nor does a trigger under the gate move the edge
    frames(r, 5, { ...FIRING, gated: true });
    expect(r.stats()).toMatchObject({ state: 'down', edge: 0 });
    expect(frames(r, 4, ENEMY)[2]).toBe(1);                               // ungated, the count raises it again
  });

  // ER-1 gated raise (the second reader's finding, the level-3 round on the shadow PC, 2026-11-10; reading, pending
  // review): the raise tick `FUN_005dfc80` runs only under `+0x417` bit 6 (D:L418531, D:L418611), which the body runner
  // stores from the controller's tick (vtable +0xc, `FUN_00594cf0`; D:L418526-418527) -- and that returns 0 while
  // `DAT_003df1b0` is 0 (D:L453067-453070, D:L453735). So a gated frame holds the envelope where it stands.
  it('RED 8: a gated frame holds the envelope mid-motion -- the raise tick does not run (D:L418526-418531, D:L418611)', () => {
    const r = new WeaponRaise();
    const w0 = r.frame(DT, ENEMY);                                        // one game frame of the raise from cleared
    expect(w0).toBeGreaterThan(0);
    expect(w0).toBeLessThan(1);
    expect(r.stats()).toMatchObject({ state: 'up', moving: true });
    const held = frames(r, 10, { ...ENEMY, gated: true });
    expect(held.every((w) => w === w0)).toBe(true);                       // was: advanced to 1 under the gate
    expect(r.stats()).toMatchObject({ state: 'up', moving: true });
    expect(frames(r, 4, ENEMY).at(-1)).toBe(1);                           // ungated, it resumes from where it stood
    // the lower too: a falling envelope stands under the gate
    frames(r, Math.ceil(LOWER_DELAY_S / DT) + 1, IDLE);
    expect(r.stats()).toMatchObject({ state: 'down', moving: true });
    const d0 = r.weight();
    expect(d0).toBeGreaterThan(0);
    expect(d0).toBeLessThan(1);
    expect(frames(r, 10, { ...IDLE, gated: true }).every((w) => w === d0)).toBe(true);
  });

  it('the scope alone still holds it (the other half of D:L453088-453092), and the held trigger with a grenade up (m02d) is unchanged by the count', () => {
    const r = new WeaponRaise();
    expect(frames(r, Math.round(6 / DT), { ...IDLE, aiming: true }).at(-1)).toBe(1);
    expect(r.stats().countdown).toBe(5);
    const g = new WeaponRaise();
    g.frame(DT, FIRING);
    const held = frames(g, Math.round(6 / DT), { ...FIRING, grenade: true, enemies: 0 });
    expect(held.at(-1)).toBe(1);
    expect(g.stats().edge).toBe(1);
  });

  it('names its readings: RAISE_GATE_READING; AIM_HOLDS_RAISE retired', async () => {
    const m = await import('../src/weaponRaise') as Record<string, unknown>;
    expect(m.RAISE_GATE_READING).toBe('the page\'s round screens; the original\'s screens unread');
    expect('AIM_HOLDS_RAISE' in m).toBe(false);
  });

  it("RED (the review F1): names the raise tail's other exits -- the mode word, FUN_005966a0, r0004's online freeze -- through which the port raises anyway", async () => {
    const m = await import('../src/weaponRaise') as Record<string, unknown>;
    expect(m.RAISE_TAIL_EXITS_READING).toEqual({
      modeWord: 'DAT_0043668c+4 at 1 or 2 (D:L453064): not modelled, the port raises',
      exit005966a0: 'FUN_005966a0 answers non-zero (D:L453172): not modelled, the port raises',
      r0004Freeze: 'online, net+0x10e == 0 or net+0x100 < net+0x108 (0x32a220): not modelled, the port raises',
    });
  });
});

/** `FUN_00598280` D:L454808-454809: the idle countdown's 5.0 s (`LOWER_DELAY.base`, no spread). */
const LOWER_DELAY_S = 5;

/**
 * ENEMY-RAISE ER-2 (SCOPE.md s3.4 tests 10-12; reading, pending review): another console's copy takes its owner's raise
 * state off the wire -- the owner packs `FUN_005e0010` (`body+0xf74 & 0xef`, 1 up or 2 down; D:L494306-494309) into the
 * player record's byte +0x7e every frame (`FUN_002bd640` D:L161978, under the multiplayer flag D:L161921) and the copy's
 * `FUN_002be150` replays it as a request, `FUN_005dfe30(copy, byte)` (D:L162310-162312); the copy runs its own envelope
 * (`FUN_005dfc80`, 0.1 s in, 0.5 s out). The port's wire: protocol 14's `BodyFlag.Raised`, `RaiseInput.raised` here.
 */
describe("ER-2: a copy replays its owner's raise state (BodyFlag.Raised -> RaiseInput.raised)", () => {
  /** A copy's Play (`./remotePlayers`' feed): the wire's trigger and aim, and the owner's raise state. */
  function copyRig() {
    const play = new Play();
    const camera = new PerspectiveCamera();
    const s = snapshot();
    const walk = { snapshot: () => s, view: () => 'third' as const };
    const input: { trigger: boolean; aiming: boolean; raised?: boolean } = { trigger: false, aiming: false, raised: false };
    play.setWeaponInput(() => ({ ...input }));
    const frame = (): number => { play.frame(DT, walk as never, camera); return play.weaponStats().raise.weight; };
    const run = (n: number): number[] => Array.from({ length: n }, frame);
    return { play, input, run };
  }

  it('RED 10 (grenade-equip report 1): a hot copy whose owner takes up a hand grenade (Raised falls) starts its lower on that snapshot, 0 in 0.5 s', () => {
    const r = copyRig();
    r.input.raised = true; r.input.trigger = true; r.run(12);            // hot: the owner firing, its state up
    r.input.trigger = false; r.run(1);
    expect(r.play.weaponStats().raise.weight).toBe(1);
    r.input.raised = false;                                              // the owner's class 'y' lower at the take-up (D:L453598)
    const w = r.run(Math.ceil(0.5 / DT) + 1);
    expect(w[0]).toBeLessThan(1);                                        // falling on the snapshot that carries it
    expect(w.at(-1)).toBe(0);                                            // out in 0.5 s (`FUN_005dffc0`), not the 5 s countdown
    expect(r.run(Math.round(5 / DT)).every((x) => x === 0)).toBe(true);
  });

  it('RED 11: a copy whose owner is up with no trigger and no aim (its enemy count) raises in 0.1 s and stays up while the owner does', () => {
    const r = copyRig();
    r.run(5);
    r.input.raised = true;
    const w = r.run(Math.ceil(0.1 / DT) + 1);
    expect(w[0]).toBeGreaterThan(0);
    expect(w.at(-1)).toBe(1);
    expect(r.run(Math.round(10 / DT)).every((x) => x === 1)).toBe(true);   // the owner's state, not the copy's countdown
    r.input.trigger = true; r.input.raised = false;                       // the state decides, not the replicated trigger
    expect(r.run(Math.ceil(0.5 / DT) + 1).at(-1)).toBe(0);
  });

  it("RED 12 (LATER 584): an owner's one-tick trigger tap shows as Raised on the copy for at least the owner's 5.0 s countdown", () => {
    // The owner's page: commands at 60 Hz (each carrying its raise state, `stats().state`), the tap on one odd tick; the
    // room's snapshots at 30 Hz carry the last command's bit and trigger -- the even ticks', which never hold the tap.
    const owner = new WeaponRaise(), copy = new WeaponRaise(), feed = new RaiseFeed();
    const seen: { raised: boolean; weight: number }[] = [];
    for (let tick = 0; tick < 7 * 60; tick++) {
      const trigger = tick === 61;
      owner.frame(1 / 60, { trigger, aiming: false });
      const raised = owner.stats().state === 'up';
      if (tick % 2 !== 0) continue;                                       // a snapshot on the even ticks (SNAPSHOT_HZ 30)
      const weight = copy.frame(1 / 30, feed.input(snapshot(), false, { trigger, aiming: false, raised }, null));
      seen.push({ raised, weight });
    }
    const up = seen.filter((s) => s.raised).length;
    expect(up / 30).toBeGreaterThanOrEqual(LOWER_DELAY_S - 0.1);         // the owner's countdown, every snapshot in it
    expect(Math.max(...seen.map((s) => s.weight))).toBe(1);               // the copy raised: was never, the tap unsampled
    const full = seen.filter((s) => s.weight === 1).length / 30;
    expect(full).toBeGreaterThanOrEqual(LOWER_DELAY_S - 0.2);
  });

  it('a body with no raise field (a replay before protocol 14) keeps the inference: the trigger and aim alone, REMOTE_HAND_RAISE_READING', () => {
    const r = copyRig();
    delete r.input.raised;
    r.input.trigger = true; r.run(12); r.input.trigger = false; r.run(1);
    expect(r.play.weaponStats().raise.weight).toBe(1);
    expect(r.run(Math.round(4 / DT)).every((x) => x === 1)).toBe(true);  // the copy's own countdown holds it
  });
});

/**
 * LATER 1806 RAISE-ENVELOPE-TICK (atlas-parity's read later1485-fire-blend-raise.md, sha256 49e6d909...; reading,
 * D4:L479363-479393; the capture RIFLE-RANGE-F-RAISE-POSE-r0004 v2, measured memory, six trials): r0004's envelope word
 * from a raise's start (in 0.1, hold 100000, out 0.5: 100000.59375, 0x47c3504c) goes 0x47c35048 / 0x47c35044 /
 * 0x47c35040 over three 1/30 s ticks -- exactly 4 ulps a tick (dt cut to the remaining time's 1/128 grid, then taken
 * off), a double tick 8 -- so the eased weight is 0.1953, 0.7188, then 1 (the capture's bones 0.195, then 0.717-0.720).
 */
describe("LATER 1806: the raise envelope steps 4 ulps a 1/30 s tick (r0004's words)", () => {
  const word = (x: number): number => new Uint32Array(Float32Array.of(x).buffer)[0]!;
  it("RED: three ticks from a raise's start leave 0x47c35048, 0x47c35044, 0x47c35040; the weight 0.1953, 0.7188, 1", () => {
    const e = new Envelope();
    e.start(0.1, 100000, 0.5);
    expect(word(e.remaining).toString(16)).toBe('47c3504c');
    const words: string[] = [], weights: number[] = [];
    for (let i = 0; i < 3; i++) { e.run(GAME_FRAME_DT); words.push(word(e.remaining).toString(16)); weights.push(e.weight()); }
    expect(words).toEqual(['47c35048', '47c35044', '47c35040']);
    expect(weights[0]).toBeCloseTo(0.1953125, 7);
    expect(weights[1]).toBeCloseTo(0.71875, 6);              // the ease toward zero leaves it an ulp under
    expect(weights[2]).toBe(1);
  });

  it('RED: a double tick (2/30 s) takes 8 ulps: 0x47c3504c to 0x47c35044', () => {
    const e = new Envelope();
    e.start(0.1, 100000, 0.5);
    e.run(2 * GAME_FRAME_DT);
    expect(word(e.remaining).toString(16)).toBe('47c35044');
  });

  it('the run never goes under 0, and a dt over what is left spends it', () => {
    const e = new Envelope();
    e.start(0.1, 0, 0.5);
    expect(e.run(10)).toBe(0);
    expect(e.run(GAME_FRAME_DT)).toBe(0);
  });
});
