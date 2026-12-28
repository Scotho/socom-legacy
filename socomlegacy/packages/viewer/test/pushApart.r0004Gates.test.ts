// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  contactSlide, PUSH_APART_CLIMB_GATE_READING, PUSH_APART_MOVE_FLOOR_READING, PUSH_APART_MUZZLE_CAP_READING,
  PUSH_APART_PRONE_ACTIONS_READING, PUSH_APART_PRONE_STEP_READING, type OtherBody,
} from '../src/pushApart';

/**
 * R0004-GATES row 3 (the r0004 parity ledger's section 6 item 10; research 426 s11; reading, pending review): r0004's
 * CollidePlayers `FUN_00554730` (D4:L455979-456357) against r0001's `FUN_0054f7e0` (D:L417351-417668).
 * - the climb gate (D4:L456055-456058): the function returns 0 while a climbing action other than `Step up` is on top
 *   (`FUN_005ad5b0` D4:L503515-503533), or `Hang -> Climb` (0x23);
 * - the flag (D4:L456059-456064): the prone stance, or `Crouch -> Prone` (0x13) / `Stand -> Prone` (0x19) on top; the
 *   upright test reads the stance alone (D4:L456107-456113), so a flagged upright body skips every body (D4:L456124-456132);
 * - the muzzle push of the local human (D4:L456187-456243): the predicted muzzle point kept rB from the other's centre,
 *   the depth capped at 6 unflagged (D4:L456226-456228), and flagged only against the move, the move zeroed and the depth
 *   capped at 1 (D4:L456212-456224); the carried velocity's inward part removed (D4:L456229-456237);
 * - the entry's floor: no site runs for a squared displacement of 0.0002 or under (D4:L456049-456052).
 * Unit tier: no grid, no game data; the muzzle offsets are synthetic (the caller's in the port).
 */

const at = (x: number, z: number, stance: OtherBody['stance']): OtherBody => ({ x, y: 0, z, stance });
/** G1: every `OwnBody` here spans one 60 Hz tick, the walker's own (`Walker.pushApart`'s span). */
const TICK60 = 1 / 60;

describe('R0004-GATES row 3: CollidePlayers r0004:0x00554730 (reading, pending review)', () => {
  it('pins the readings', () => {
    expect([...PUSH_APART_CLIMB_GATE_READING].sort()).toEqual([
      'seal_climb_medium', 'seal_climb_over', 'seal_climbcrate', 'seal_hang2climbup', 'seal_p_climb_medium', 'seal_p_climbcrate',
      'seal_p_hang2climbup', 'seal_p_stand2hang', 'seal_p_stand2ladder', 'seal_stand2hang', 'seal_stand2ladder',
    ]);                                                     // the rifle clips and the four pistol ones (`traversal.ts` PISTOL_CLIMB_CLIPS)
    expect(PUSH_APART_CLIMB_GATE_READING.has('seal_step_up')).toBe(false);
    expect([...PUSH_APART_PRONE_ACTIONS_READING].sort()).toEqual(['crouchToProne', 'standToProne']);
    expect(PUSH_APART_MUZZLE_CAP_READING).toBe(6);
    expect(PUSH_APART_MOVE_FLOOR_READING).toBe(0.0002);
  });

  describe('the climb gate (D4:L456055-456058)', () => {
    // A standing mover head-on into a standing body 11 u off (inside 6 + 6): the slide would take the whole move.
    const into = (onTop: string | null): [number, number, number] =>
      contactSlide(0, 0, 0, 'stand', [0.5, 0, 0], [at(11, 0, 'stand')], false, undefined, { onTop, span: TICK60 });

    it('control: with nothing on top the inward move is removed', () => {
      expect(into(null)[0]).toBeCloseTo(0, 9);
    });

    it('a climbing action other than Step up on top: the function returns before any body (the move kept whole)', () => {
      for (const clip of ['seal_climbcrate', 'seal_climb_medium', 'seal_stand2hang', 'seal_climb_over', 'seal_stand2ladder', 'seal_p_climbcrate']) {
        expect(into(clip)[0], clip).toBeCloseTo(0.5, 9);
      }
    });

    it('Hang -> Climb (0x23) on top: the same', () => {
      expect(into('seal_hang2climbup')[0]).toBeCloseTo(0.5, 9);
    });

    it('Step up on top: the body is slid as any other (the predicate passes it, D4:L456056)', () => {
      expect(into('seal_step_up')[0]).toBeCloseTo(0, 9);
    });
  });

  describe('the flag by action (D4:L456059-456064) and the stance-only upright test (D4:L456107-456113)', () => {
    it('getting up (crouchToProne on top, the stance word already crouch): an upright body inside 7 + 6 is skipped, the move kept', () => {
      const r = contactSlide(0, 0, 0, 'crouch', [0.3, 0, 0], [at(12, 0, 'stand')], false, undefined, { onTop: 'crouchToProne', span: TICK60 });
      expect(r[0]).toBeCloseTo(0.3, 9);
    });

    it('getting up (standToProne on top, the stance word stand): a prone body inside 6 + 8 is skipped too (the upright test)', () => {
      const r = contactSlide(0, 0, 0, 'stand', [0.3, 0, 0], [at(13, 0, 'prone')], false, undefined, { onTop: 'standToProne', span: TICK60 });
      expect(r[0]).toBeCloseTo(0.3, 9);
    });

    it('control: the same crouched mover with no transition on top is slid against the upright body', () => {
      const r = contactSlide(0, 0, 0, 'crouch', [0.3, 0, 0], [at(12, 0, 'stand')], false, undefined, { onTop: null, span: TICK60 });
      expect(r[0]).toBeCloseTo(0, 9);
    });
  });

  describe('the muzzle push of the local human (D4:L456187-456243)', () => {
    it('a walker whose predicted muzzle comes inside a standing body\'s radius is pushed back by the shortfall along the line from it (outside the slide\'s 12)', () => {
      // Mover at the origin walking -z by 0.5; its muzzle 9 u ahead (-z); the other standing 13 u ahead. The predicted
      // point (0, -9.5) is 3.5 from the other's centre, under its 6: the depth 2.5 along +z (from the other to the body).
      const carried: [number, number] = [0, -10];
      const r = contactSlide(0, 0, 0, 'stand', [0, 0, -0.5], [at(0, -13, 'stand')], false, carried, { muzzle: [0, -9], span: TICK60 });
      expect(r[0]).toBeCloseTo(0, 9);
      expect(r[2]).toBeCloseTo(2, 9);
      // The carried velocity's inward part removed at this site (D4:L456229-456237), new in r0004.
      expect(carried[0]).toBeCloseTo(0, 9);
      expect(carried[1]).toBeCloseTo(0, 9);
    });

    it('unflagged, the depth is capped at 6 (D4:L456226-456228): a crouched body (rB 7) on the predicted point pushes 6, not 7', () => {
      const r = contactSlide(0, 0, 0, 'stand', [0, 0, -0.5], [at(0, -9.5, 'crouch')], false, undefined, { muzzle: [0, -9], span: TICK60 });
      expect(r[2]).toBeCloseTo(-0.5 + 6, 9);
    });

    it('flagged (prone), against the move: the move zeroed and the depth capped at 1 (D4:L456212-456221)', () => {
      // A prone mover crawling -z by 0.2, its muzzle 14 u ahead, a prone body 18 u ahead (outside 8 + 8): the predicted
      // point (0, -14.2) is 3.8 inside the other's 8 -- depth 4.2, capped at PUSH_APART_PRONE_STEP_READING.
      const r = contactSlide(0, 0, 0, 'prone', [0, 0, -0.2], [at(0, -18, 'prone')], false, undefined, { muzzle: [0, -14], span: TICK60 });
      expect(r[0]).toBeCloseTo(0, 9);
      expect(r[2]).toBeCloseTo(PUSH_APART_PRONE_STEP_READING, 9);
    });

    it('flagged, along the move (the dot not under 0): no push (the depth set to 0, D4:L456222-456224)', () => {
      const r = contactSlide(0, 0, 0, 'prone', [0, 0, 0.2], [at(0, -18, 'prone')], false, undefined, { muzzle: [0, -14], span: TICK60 });
      expect(r[2]).toBeCloseTo(0.2, 9);
    });

    it('control: with no muzzle (a remote or an AI body) nothing acts outside the slide', () => {
      const r = contactSlide(0, 0, 0, 'stand', [0, 0, -0.5], [at(0, -13, 'stand')], false, undefined, { span: TICK60 });
      expect(r[2]).toBeCloseTo(-0.5, 9);
    });
  });

  it("the review's F1: with no OwnBody (a caller that passes none; every walker passes one since step A) the body is taken as before -- no entry floor: 11 u from a standing body, a 0.01 u inward move has its inward part removed", () => {
    const r = contactSlide(0, 0, 0, 'stand', [0.01, 0, 0], [at(11, 0, 'stand')]);
    expect(r[0]).toBeCloseTo(0, 12);
    // The carried velocity is clipped on that tick too, as before.
    const carried: [number, number] = [-3, 0];
    contactSlide(0, 0, 0, 'stand', [0.01, 0, 0], [at(11, 0, 'stand')], false, carried);
    expect(carried[0]).toBeCloseTo(-3, 12);
    const inward: [number, number] = [3, 0];
    contactSlide(0, 0, 0, 'stand', [0.01, 0, 0], [at(11, 0, 'stand')], false, inward);
    expect(inward[0]).toBeCloseTo(0, 12);
  });

  it('the entry floor (D4:L456049-456052, scaled to the tick: PUSH_APART_FLOOR_TICK_BRIDGE_READING): a tick\'s move under it runs neither site, the muzzle inside or not', () => {
    const r = contactSlide(0, 0, 0, 'stand', [0, 0, -0.005], [at(0, -10, 'stand')], false, undefined, { muzzle: [0, -9], span: TICK60 });
    expect(r[2]).toBeCloseTo(-0.005, 12);
  });
});
