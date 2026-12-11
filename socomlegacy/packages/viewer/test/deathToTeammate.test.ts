import { describe, expect, it } from 'vitest';
import { noInput, type Input } from '../src/gamepad';
import { DEATH_KILLER_FOLLOW_S_ADAPTATION, deathEye, deathFar, newDeathCamera } from '../src/deathCamera';
import type { Rules, Team } from '../src/net/protocol';
import {
  DEATH_TO_TEAMMATE_ADAPTATION, DEATH_TO_TEAMMATE_CEILING_S, DEATH_TO_TEAMMATE_NO_CLIP_HOLD_S_OWNER, deathToTeammateDueS, followPose, SpectatorView, type SpectatorBody,
  type SpectatorPose, type SpectatorSeat,
} from '../src/spectatorView';
import { deathPose } from '../src/motionPose';
import { oneShotSeconds } from '../src/locomotion';
import type { PlayClips } from '../src/play';

/**
 * DEATH-TO-TEAMMATE (RULED: OT.R183, 2026-12-01, the owner's "both"; the original's paths the tested off cases): no killer cam, and the page's own death
 * goes straight to a living teammate's view -- players' request: the camera no longer turns to and tracks the killer for
 * the dead player (he can still cycle back to his own body and orbit it by hand, as in the original). Two intentional departures from the original, one constant each:
 *
 * - `DEATH_KILLER_FOLLOW_S_ADAPTATION` 0 (`./deathCamera`): the death camera never reads the killer's place. Was 5,
 *   OT.R104's; the original has no limit (online state 3 reads the killer +0x154 every frame while the player is dead,
 *   `FUN_00297a30` D:L141145-141215, `FUN_002980d0` D:L141369-141376; research 314 §5.4 item 4).
 * - `DEATH_TO_TEAMMATE_ADAPTATION` (`./spectatorView` `SpectatorView.deathToTeammate`): at the own death in a round whose
 *   dead cycle runs, the view goes to the next living teammate as one Right press would (once the death animation has played out: R316, at most the longest death clip + 0.5 s by R317 -- the page's timing, held in `netRules.test.ts`). The original waits for the
 *   press: the cycle's request bytes are written only by the pad latch and the set-up (research 314 §5.6 item 1,
 *   `FUN_00592560` D:L451683-451694, `FUN_00553ea0` D:L419474-419475) -- no death, timer or event cycles the view.
 */

const DT = 1 / 60;
const EYE = [0, 5, 30];
const FEET = [0, 0, 0];
const AIM: [number, number, number] = [0, 0, -1000];

describe('DEATH_KILLER_FOLLOW_S_ADAPTATION 0: the death camera never follows the killer (RULED: OT.R183)', () => {
  // Each switch is ruled by its constant alone (H511): the cases below pass the ruled values explicitly, and only
  // this wiring check reads the constant, so a ruling changes the constant and nothing here.
  it('newDeathCamera\'s default limit is DEATH_KILLER_FOLLOW_S_ADAPTATION (0 by OT.R183, superseding OT.R104\'s 5)', () => {
    expect(newDeathCamera().follow).toBe(DEATH_KILLER_FOLLOW_S_ADAPTATION);
  });

  it('a killer named at the death is never read: from the first tick the camera is the lone death\'s, the look the aim, still', () => {
    const clock = { t: 0 };
    let reads = 0;
    const killer = (): [number, number, number] => { reads++; return [200 + 400 * clock.t, 0, -200]; };
    const cam = newDeathCamera(killer, undefined, 0), lone = newDeathCamera(null, undefined, 0);
    for (let i = 1; i <= 6 * 60; i++) {
      clock.t = i / 60;
      expect(deathEye(cam, EYE, FEET, 90, DT)).toEqual(deathEye(lone, EYE, FEET, 90, DT));   // no turn, height or reach
      expect(deathFar(cam, AIM, DT)).toEqual(AIM);                                           // no blend toward the killer
      expect(cam.killer).toBeNull();
      expect(cam.lastKiller).toBeNull();
    }
    expect(reads).toBe(0);                                                                   // its place never asked
    expect([cam.yaw, cam.blend]).toEqual([0, 0]);
  });

  it('a tick with no clock (dt 0) drops the killer too', () => {
    const cam = newDeathCamera(() => [100, 0, 0], undefined, 0);
    deathEye(cam, EYE, FEET, 0, 0);
    expect(cam.killer).toBeNull();
  });

  it('OT.R104\'s 5 s and the original\'s no limit stay one argument away (`newDeathCamera`\'s `follow`)', () => {
    const run = (follow: number, seconds: number) => {
      const clock = { t: 0 };
      const cam = newDeathCamera(() => [200 + 50 * clock.t, 0, -200], true, follow);
      let far: number[] = AIM;
      for (let i = 1; i <= Math.round(seconds * 60); i++) { clock.t = i / 60; deathEye(cam, EYE, FEET, 0, DT); far = deathFar(cam, AIM, DT); }
      return { cam, far, t: clock.t };
    };
    const five = run(5, 4.9);
    expect(five.cam.killer).not.toBeNull();
    expect(five.far[0]).toBeCloseTo(200 + 50 * five.t, 9);                                  // OT.R104: followed at 4.9 s
    expect(run(5, 5).cam.killer).toBeNull();                                                 //   and dropped at 5.0 s
    const original = run(Infinity, 60);
    expect(original.cam.killer).not.toBeNull();
    expect(original.far[0]).toBeCloseTo(200 + 50 * original.t, 9);                          // the original: still at 60 s
  });
});

const ALIVE = 64;
const body = (id: number, x: number, alive = true): SpectatorBody => ({ id, feet: [x, 0, 0], yaw: 0, flags: alive ? ALIVE : 0 });

/** A dead player's page: seat `self` of the SEALs, the room's bodies, and what the view asks of its page. */
function rig(o: { teammate?: boolean; hostless?: boolean; self?: number; rules?: Rules; role?: 'player' | 'spectator'; teams?: [number, Team][]; bodies?: SpectatorBody[]; escortees?: number[] } = {}) {
  const poses: (SpectatorPose | null)[] = [];
  let left = 0, returned = 0;
  const seat = (): SpectatorSeat => ({
    role: o.role ?? 'player', self: o.self ?? 5, team: 'seal', teams: new Map(o.teams ?? []), rules: o.rules ?? 'classic', ghost: false,
  });
  const view = new SpectatorView({
    bodies: () => o.bodies ?? [], seat, spectate: (p) => poses.push(p), leaveSelf: () => { left++; }, returnSelf: () => { returned++; },
    escortee: (id) => (o.escortees ?? []).includes(id),
    // The switch as the page hands it (`NetPageDeps.deathToTeammate`): on here unless a case turns it off, so these cases
    // hold the adaptation whichever way DEATH_TO_TEAMMATE_ADAPTATION is ruled.
    ...(o.hostless ? {} : { toTeammate: () => o.teammate ?? true }),
  });
  const pad = (held: Partial<Input> = {}): void => view.pad({ ...noInput(), ...held });
  const tap = (flag: keyof Input): void => { pad({ [flag]: true }); pad(); };
  return { view, poses, tap, left: () => left, returned: () => returned };
}

/** Seat 5 of the SEALs, dead; 2 and 9 living SEALs, 6 a dead SEAL, 7 a living Terrorist, 8 a SEAL-side escortee. */
const SQUAD = {
  teams: [[2, 'seal'], [5, 'seal'], [6, 'seal'], [7, 'terrorist'], [8, 'seal'], [9, 'seal']] as [number, Team][],
  bodies: [body(2, 20), body(5, 50, false), body(6, 60, false), body(7, 70), body(8, 80), body(9, 90)],
  escortees: [8],
};

describe('DEATH_TO_TEAMMATE_ADAPTATION: the own death goes straight to a living teammate (RULED: OT.R183)', () => {
  // Only this wiring check reads the constant (H511: a ruling changes the constant alone); the cases below set the
  // host's `toTeammate` explicitly.
  it('with no host value the view reads DEATH_TO_TEAMMATE_ADAPTATION (on, RULED: OT.R183)', () => {
    const r = rig({ ...SQUAD, hostless: true });
    r.view.bench();
    expect(r.view.deathToTeammate()).toBe(DEATH_TO_TEAMMATE_ADAPTATION);
  });

  it('off (the host\'s `toTeammate` false: the original): nothing moves at the death; Right then reaches the teammate', () => {
    const r = rig({ ...SQUAD, teammate: false });
    r.view.bench();
    expect(r.view.deathToTeammate()).toBe(false);
    expect([r.view.watching, r.left(), r.poses.length]).toEqual([null, 0, 0]);
    r.tap('leanRight');
    expect(r.view.watching).toBe(9);
    r.tap('leanLeft');
    expect(r.view.watching).toBeNull();
  });

  it('classic: the next living teammate after the own seat in id order, as Right -- the dead, the foe and the escortee passed by', () => {
    const r = rig(SQUAD);
    r.view.bench();
    expect(r.view.deathToTeammate()).toBe(true);
    expect(r.view.watching).toBe(9);                             // 6 dead, 7 a Terrorist, 8 an escortee
    expect(r.left()).toBe(1);                                    // the camera off the own body, once
    expect(r.poses.at(-1)).toEqual(followPose(SQUAD.bodies[5]!)); // at 9's follow pose at once, no frame needed
  });

  it('the own seat last in id order wraps to the first living teammate, as Right does', () => {
    const r = rig({ self: 9, teams: [[2, 'seal'], [5, 'seal'], [9, 'seal']], bodies: [body(2, 20), body(5, 50), body(9, 90, false)] });
    r.view.bench();
    expect(r.view.deathToTeammate()).toBe(true);
    expect(r.view.watching).toBe(2);
  });

  it('no living teammate: nothing moves -- the view stays on the own body (watching none, the walk not left, no pose)', () => {
    const r = rig({ teams: [[5, 'seal'], [6, 'seal'], [7, 'terrorist']], bodies: [body(5, 50, false), body(6, 60, false), body(7, 70)] });
    r.view.bench();
    expect(r.view.deathToTeammate()).toBe(false);
    expect(r.view.watching).toBeNull();
    expect([r.left(), r.poses.length]).toEqual([0, 0]);
  });

  it('only where the dead cycle runs: not benched, respawn rules (the dead watch their own body there) or a spectator\'s seat, nothing', () => {
    const unbenched = rig(SQUAD);
    expect(unbenched.view.deathToTeammate()).toBe(false);
    const respawn = rig({ ...SQUAD, rules: 'respawn' });
    respawn.view.bench();
    expect(respawn.view.deathToTeammate()).toBe(false);
    const spectator = rig({ ...SQUAD, role: 'spectator' });
    spectator.view.bench();
    expect(spectator.view.deathToTeammate()).toBe(false);
    for (const r of [unbenched, respawn, spectator]) expect([r.view.watching, r.left(), r.poses.length]).toEqual([null, 0, 0]);
  });

  it('only from the own body: once a teammate is watched, a second call changes nothing', () => {
    const r = rig(SQUAD);
    r.view.bench();
    r.view.deathToTeammate();
    expect(r.view.deathToTeammate()).toBe(false);
    expect([r.view.watching, r.left()]).toEqual([9, 1]);
  });

  it('then Right / Left are the original\'s cycle from the teammate watched: Right wraps to 2, then the own body (returnSelf), then 9', () => {
    const r = rig(SQUAD);
    r.view.bench();
    r.view.deathToTeammate();
    r.tap('leanRight');
    expect(r.view.watching).toBe(2);
    r.tap('leanRight');
    expect([r.view.watching, r.returned()]).toEqual([null, 1]);  // the own body: the death camera at 7 (`WalkMode.resumeBody`)
    r.tap('leanRight');
    expect(r.view.watching).toBe(9);
    r.tap('leanLeft');
    expect(r.view.watching).toBeNull();
  });

  it('the next round gives the view back as before (`reset`)', () => {
    const r = rig(SQUAD);
    r.view.bench();
    r.view.deathToTeammate();
    r.view.reset();
    expect([r.view.benched, r.view.watching]).toEqual([false, null]);
  });
});

/**
 * DEATH-TO-TEAMMATE's due (R316, R317; Codex cx-983-d3 blocker 1): the clip's end is a signal only from that clip's own
 * `motion.rdr` entry. A clip loaded with no table, or a table lacking its entry, gives none -- never the drawn pose's
 * keys / 30 stand-in (which `deathPose` keeps for what it draws). A death with no clip signal waits the owner's short
 * fixed hold, DEATH_TO_TEAMMATE_NO_CLIP_HOLD_S_OWNER (2.0 s; the owner, 2026-12-01T18:17:58Z, "Short fixed hold
 * (Recommended)"; OT.R183), not the ceiling; a clip with its entry keeps its own end, at most the ceiling.
 */
describe('deathToTeammateDueS: no motion-table entry, no signal -- the owner\'s no-clip hold (OT.R183, R317)', () => {
  const NAME = 'death_stand_rarm01';
  const loaded = (table: PlayClips['table']): PlayClips => ({ clips: [{ name: NAME, frameCount: 40 }] as unknown as PlayClips['clips'], table });

  it('the clip loaded, its entry in the table: its own one-shot end', () => {
    expect(deathToTeammateDueS(NAME, loaded([[NAME, { playback: 2.4 } as never]]))).toBe(oneShotSeconds(2.4, 40));
  });

  it('the no-clip hold is the owner\'s 2.0 s, under the ceiling', () => {
    expect(DEATH_TO_TEAMMATE_NO_CLIP_HOLD_S_OWNER).toBe(2.0);
    expect(DEATH_TO_TEAMMATE_NO_CLIP_HOLD_S_OWNER).toBeLessThan(DEATH_TO_TEAMMATE_CEILING_S);
  });

  it('no clip sent (null): the hold, not the ceiling', () => {
    expect(deathToTeammateDueS(null, loaded([[NAME, { playback: 2.4 } as never]]))).toBe(DEATH_TO_TEAMMATE_NO_CLIP_HOLD_S_OWNER);
    expect(deathToTeammateDueS(null, null)).toBe(DEATH_TO_TEAMMATE_NO_CLIP_HOLD_S_OWNER);
  });

  it('a clip not loaded, or no clips loaded: the hold', () => {
    expect(deathToTeammateDueS('death_stand_head01', loaded([[NAME, { playback: 2.4 } as never]]))).toBe(DEATH_TO_TEAMMATE_NO_CLIP_HOLD_S_OWNER);
    expect(deathToTeammateDueS(NAME, null)).toBe(DEATH_TO_TEAMMATE_NO_CLIP_HOLD_S_OWNER);
  });

  it('the clip loaded, no table (clips.table null): the hold, not 40 keys / 30', () => {
    expect(deathToTeammateDueS(NAME, loaded(null))).toBe(DEATH_TO_TEAMMATE_NO_CLIP_HOLD_S_OWNER);
  });

  it('the clip loaded, a table lacking its entry: the hold', () => {
    expect(deathToTeammateDueS(NAME, loaded([['death_stand_head01', { playback: 2.4 } as never]]))).toBe(DEATH_TO_TEAMMATE_NO_CLIP_HOLD_S_OWNER);
  });

  it('a clip with its entry is not held to the hold: longer than 2.0 s, its own end; longer than the ceiling, the ceiling', () => {
    expect(oneShotSeconds(2.4, 40)).toBeGreaterThan(DEATH_TO_TEAMMATE_NO_CLIP_HOLD_S_OWNER);
    expect(deathToTeammateDueS(NAME, loaded([[NAME, { playback: 2.4 } as never]]))).toBe(oneShotSeconds(2.4, 40));
    expect(deathToTeammateDueS(NAME, loaded([[NAME, { playback: 20 } as never]]))).toBe(DEATH_TO_TEAMMATE_CEILING_S);
  });

  it('the drawn pose keeps its own stand-in (keys / 30) with no entry: unchanged', () => {
    const end = oneShotSeconds(40 / 30, 40);
    expect(deathPose(NAME, end, loaded(null))!.frame).toBe(39);
    expect(deathPose(NAME, end / 2, loaded(null))!.frame).toBeCloseTo(19.5, 9);
  });
});
