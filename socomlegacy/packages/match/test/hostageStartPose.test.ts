import { describe, expect, it } from 'vitest';
import { GAME_FRAME_DT } from '@s2u/scene';
import { HOSTAGE_TIMERS_READING, HostageAi, STANCE_DELAY_READING, type HostageAiOptions, type HostageWorld } from '../src/hostageAi';
import {
  CAN_CROUCH_WATER_READING, canCrouch, ESCORTEE_ANIM_SET_READING, gateStance, hasAction, STANCE_GATE_ACTIONS_READING,
  STANCE_GATE_PRONE_READING, STANCE_GATE_SETS_READING,
} from '../src/hostageStanceGate';

/**
 * HOSTAGE-START-POSE (research 238 s9; simulation track, reading, pending review). The original's escortee stays
 * STANDING: CAiSHostage's sub-state 2 asks the crouch (`FUN_00568440(-1.0, ctrl, 1)`, r0004 D4:L554610; r0001 D:L511823)
 * and the request is consumed (`FUN_00567eb0` D4:L466243-466275), but the body's gate refuses it -- CanChangeStance
 * (`FUN_00558080` D4:L457618-457770) asks CanCrouch (`FUN_0058ae10` D4:L484996-485022), which needs both `Crouch` (0x12)
 * and `Pistol crouch` (0x54) in the body's set, and the escortee's `No_weapon anim set` (+ GLOBAL) has no `Pistol crouch`
 * (`RUN/READERC.ZAR` `animset.rdr`); r0004 online copies the request back (D4:L457722-457726). The capture
 * FISHHOOK-L2-E8-r0004 (`runs/SPAWN4-untouched.csv`: 4 spawns x 3 hostages) holds the posture `H+0x174` at 0.
 * Prone: allowed by the gate, but a set with no `Prone` keeps the held stance (SealAnim's re-stance from the top play,
 * D4:L485776-485777; `STANCE_GATE_PRONE_READING`, inferred).
 */

const W: HostageWorld = { feet: [0, 0, 0], bodies: [] };
const framesFor = (s: number): number => Math.ceil(s / GAME_FRAME_DT - 1e-9);
const steps = (ai: HostageAi, n: number): void => { for (let i = 0; i < n; i++) ai.step(GAME_FRAME_DT, W); };
const T = HOSTAGE_TIMERS_READING;
const S = STANCE_GATE_SETS_READING;

describe('HOSTAGE-START-POSE: the body stance gate (FUN_00558080 -> FUN_0058ae10), pure', () => {
  it('seven of the 18 animset.rdr sets (research 238 s9 table): Crouch / Pistol crouch / Prone and CanCrouch', () => {
    const A = STANCE_GATE_ACTIONS_READING;
    expect(A).toEqual({ crouch: 'Crouch', pistolCrouch: 'Pistol crouch', prone: 'Prone' });
    const row = (name: keyof typeof S): [boolean, boolean, boolean, boolean] =>
      [hasAction(S[name], A.crouch), hasAction(S[name], A.pistolCrouch), hasAction(S[name], A.prone), canCrouch(S[name])];
    expect(row('GLOBAL')).toEqual([false, false, false, false]);
    expect(row('SOLDIER')).toEqual([false, false, false, false]);
    expect(row('No_weapon anim set')).toEqual([true, false, false, false]);
    expect(row('Seal anim set')).toEqual([true, true, true, true]);
    expect(row('Guard anim set')).toEqual([true, true, true, true]);
    expect(row('Restrained anim set')).toEqual([true, false, true, false]);
    expect(row('launcher anim set')).toEqual([true, false, false, true]);      // the launcher-set rule (DAT_0044d408)
    const names = Object.keys(S) as (keyof typeof S)[];
    const includes = Object.fromEntries(names.map((name) => [name, S[name].include.map((i) => i.name)]));
    expect(includes).toEqual({
      GLOBAL: [], SOLDIER: [], 'No_weapon anim set': ['GLOBAL'], 'Seal anim set': ['GLOBAL', 'SOLDIER'],
      'Guard anim set': ['GLOBAL', 'SOLDIER'], 'Restrained anim set': ['GLOBAL'], 'launcher anim set': ['GLOBAL'],
    });
    expect(S['Seal anim set'].include).toEqual([S.GLOBAL, S.SOLDIER]);
    expect(S['No_weapon anim set'].include[0]).toBe(S.GLOBAL);
  });

  it('the escortee is on No_weapon (+ GLOBAL): its ten entries, no Pistol crouch, no Prone', () => {
    expect(ESCORTEE_ANIM_SET_READING).toBe(S['No_weapon anim set']);
    expect(ESCORTEE_ANIM_SET_READING.entries).toBe(10);
    expect(ESCORTEE_ANIM_SET_READING.types).toEqual(
      ['Stand', 'Stand -> Crouch', 'Crouch', 'Walk', 'Jog', 'Run', 'Walk backwards', 'Strafe right', 'Strafe left', 'Step']);
  });

  it('CanCrouch\'s water term: refused deeper than 8.5; the launcher set passes regardless', () => {
    expect(CAN_CROUCH_WATER_READING).toBe(8.5);
    expect(canCrouch(S['Seal anim set'], 8.5)).toBe(true);
    expect(canCrouch(S['Seal anim set'], 8.6)).toBe(false);
    expect(canCrouch(S['launcher anim set'], 20)).toBe(true);
  });

  it('the stance kept: a refused crouch copied back, a prone with no Prone kept, a stand taken', () => {
    expect(STANCE_GATE_PRONE_READING).toBe('kept without Prone');
    const N = S['No_weapon anim set'], R = S['Restrained anim set'], P = S['Seal anim set'];
    expect([gateStance(N, 0, 1), gateStance(N, 0, 2), gateStance(N, 0, 0)]).toEqual([0, 0, 0]);
    expect([gateStance(R, 0, 1), gateStance(R, 0, 2), gateStance(R, 2, 0)]).toEqual([0, 2, 0]);
    expect([gateStance(P, 0, 1), gateStance(P, 0, 2), gateStance(P, 1, 0), gateStance(P, 2, 1)]).toEqual([1, 2, 0, 1]);
  });
});

describe('HOSTAGE-START-POSE: the AI\'s stance through the gate', () => {
  it('an escortee on No_weapon: sub 3 stands, sub 2 asks the crouch (one draw), the gate refuses it -- standing through the 5 s and after, the request cleared', () => {
    for (const r of [0, 0.5, 0.999]) {
      let draws = 0;
      const ai = new HostageAi({ id: 240, random: () => { draws++; return r; } });
      steps(ai, 1 + framesFor(T.restrained));
      expect(ai.sub).toBe(2);
      expect([ai.stance, ai.requestedStance]).toEqual([0, 1]);                // FUN_00568440: the request is made
      expect(draws).toBe(1);
      const delay = STANCE_DELAY_READING.base + r * STANCE_DELAY_READING.spread;
      const seen = new Set<number>([ai.stance]);
      let cleared = -1;
      for (let f = 1; f <= framesFor(T.hold) + framesFor(10); f++) {
        steps(ai, 1);
        seen.add(ai.stance);
        if (cleared < 0 && ai.requestedStance === 0) cleared = f;
      }
      expect([...seen], `U ${r}: never crouched`).toEqual([0]);
      expect(ai.sub).toBe(5);
      expect([ai.stance, ai.requestedStance, ai.stanceDelay]).toEqual([0, 0, 0]);   // FUN_00567eb0: +0x279 none, +0x280 0
      // Consumed on the frame the delay runs out (FUN_00574cf0 D4:L473451-473456), as the crouch was applied before.
      expect((cleared + 1) * GAME_FRAME_DT).toBeGreaterThan(delay);
      expect(cleared * GAME_FRAME_DT).toBeLessThanOrEqual(delay + 1e-9);
      expect(draws, 'asked once, not again').toBe(1);
    }
  });

  it('control: a body whose set has Crouch and Pistol crouch (the Seal set) does crouch at sub 2', () => {
    const ai = new HostageAi({ id: 240, random: () => 0.5, animSet: S['Seal anim set'] });
    steps(ai, 1 + framesFor(T.restrained) + framesFor(T.hold));
    expect([ai.state, ai.sub, ai.stance, ai.requestedStance]).toEqual([0x17, 5, 1, 1]);
  });

  it('a follower under a crouched leader (the follow copies the leader\'s posture): on No_weapon it stays standing', () => {
    const ai = new HostageAi({ id: 240, random: () => 0.5, follow: () => ({ sub: 0, goal: null, stance: 1 }) });
    steps(ai, 1);
    expect(ai.follow(3)).toBe(true);
    const seen = new Set<number>();
    for (let i = 0; i < framesFor(3); i++) { steps(ai, 1); seen.add(ai.stance); }
    expect([...seen]).toEqual([0]);
  });

  /** A hostage fleeing with no move inside R: 0x1b's sub 7 asks prone (D:L423504-423517). */
  function proneAsked(animSet?: HostageAiOptions['animSet']): HostageAi {
    const ai = new HostageAi({ id: 240, random: () => 0.5, flee: () => ({ gone: false, moving: false, inside: true }), ...(animSet ? { animSet } : {}) });
    steps(ai, 1 + framesFor(T.restrained) + framesFor(T.hold));
    expect(ai.flee(7)).toBe(true);
    steps(ai, 3);                                                     // 6, 7, then case 7's ask
    expect([ai.sub, ai.requestedStance]).toEqual([7, 2]);
    return ai;
  }

  it('a prone request on a set with no Prone (No_weapon) shows standing; the request consumed and asked again under 7', () => {
    const ai = proneAsked();
    const seen = new Set<number>();
    let cleared = false;
    for (let i = 0; i < framesFor(3); i++) { steps(ai, 1); seen.add(ai.stance); if (ai.requestedStance === 0) cleared = true; }
    expect([...seen]).toEqual([0]);
    expect(cleared, 'the +0x279 cycle (research 238 s9; the LATER 1224 M1 note)').toBe(true);
  });

  it('control: a set with Prone (the Restrained set, which fails CanCrouch) goes prone', () => {
    const ai = proneAsked(S['Restrained anim set']);
    steps(ai, framesFor(2));
    expect(ai.stance).toBe(2);
  });
});
