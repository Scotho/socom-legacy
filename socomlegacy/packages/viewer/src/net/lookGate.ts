import { SEAL_TUNING } from '@s2u/scene';
import { LOOK_GAIN, PITCH_RETURN, PRONE_AIM_LEAN_READING, proneAimLean, zoomScale } from '../look';
import { STICK_PRESETS, stickGainOfSensitivity } from '@s2u/ui';
import { TICK, type Stance, type Walker } from '../mover';
import { shortTurn, wrapYaw } from '../yaw';
import { Button, type Command } from './protocol';

/**
 * NET-LOOK (the owner's OT.R38 / H115, "Controller only"; web research 223 §3.1, MEDIUM-4): a command's look held to
 * the stick's law, and its `turn` derived from the look it was let move -- never the page's own report
 * (`TURN_BAND_TURN_SOURCE_READING`: the law's exact inverse on each tick's move, the turn word). The room
 * (`MoverSim.prepare`) and the page's prediction (`WalkMode`, the same gate on the same quantised commands) run this one
 * function, so the two movers face the same way and cut the same reloads.
 *
 * The law (`../look`, web research 83): the right stick at full push turns `MAX_YAW_RATE` = `turn_maxrate` x 1.118 =
 * 2.236 rad/s and pitches `MAX_PITCH_RATE` = 0.950 rad/s (`FUN_005966a0`, `FUN_00550ef0`, `FUN_00594600`), both divided
 * by the scope's magnification (`zoomScale`: the weapon's scope level, `ZoomMode[state - 4]`) and in the binoculars
 * (view state 4) by `ZoomMode0` (1.5 on all 86 records, research 84) x 0.2 more (`DAT_00650638`). What else moves the
 * look and is the game's own: the pitch pulled back into a stance's limits at `PITCH_RETURN` 0.5 rad/s on top of the
 * stick's step (`FUN_00594600`, `stepPitch`), the pitch put inside a stance's narrower limits at once (the kick's step
 * through the camera's clamp: an allowed snap, the stance the mover's own), the rifle's kick on the pitch (`../rifleKick`: `FireRifleKickRate` / `ReturnRate`, the caller's
 * `LookContext.kickRate`, on a command in the 9x view, a scope or the binoculars only: `kickingView`, P13), a move holding the yaw (a ladder and its "180", the climbs: `TraversalHooks.yaw`, laid by
 * the move itself), and a facing the room sets (a spawn, a respawn, a takeover: a new mover; a turret's mount:
 * `LookGate.allowSnap`).
 *
 * Server tolerances with no original (the game has no server, research 91 §15), each named:
 * - `LOOK_SLACK_TICKS_PLACEHOLDER`: a page samples its look once a drawn frame and runs whole ticks, so a frame of two
 *   ticks lays both ticks' turn on its first. The unspent allowance is banked up to this many ticks' worth, so an honest
 *   stick at any frame rate is not clamped. (Was also the derived turn's window, the look's mean over as many ticks:
 *   R4P-208 fix 2 takes the turn off it, `TURN_BAND_TURN_SOURCE_READING`.)
 * - `LOOK_SNAP_GRACE_PLACEHOLDER`: after a facing the room set on a new mover (a spawn, a respawn, a takeover), the
 *   commands the page sent before it heard of it carry the old look. LATER 14 (the original snaps the facing at spawn,
 *   research 91 §4.2 D:L395768-395800 -- an 8-way heading, yaw only; research 270's row): such a command holds the mover
 *   where it stands (turn 0); and, **the port's choice** (#441; the spawn snap sets no pitch), it holds the pitch the room's
 *   mover faces -- the new mover's 0 (`mover.ts` `Walker.state`), not the page camera's `init_aim_pitch` (-9.167,
 *   `walk.ts`): for about a round trip after a spawn the room's body pitch is 0 where the original's would be -9.167. The
 *   first whose yaw lies within the law's reach of the set facing -- the command's own allowance (the
 *   room's covered ticks in it) and the slack bank (`LOOK_SLACK_TICKS_PLACEHOLDER`): the frame in which an honest page's
 *   camera snapped and its stick moved -- and LATER 157 the law over the commands the room reports it never ran
 *   (`skipped`: a dropped stretch's unstepped commands within the ticks it observed, the numbers lost past its wait within
 *   its credit, each at most the room's ticks since the spawn -- an honest page cannot snap before it hears of it -- the
 *   page ran them, its snap perhaps among them) -- is the page's own snap: laid as given, and the gate
 *   armed; after this many commands the gate arms anyway, from the held facing. The reach counts nothing the room and the
 *   page could count apart (the room never runs the commands a page sent before its hello, `Room`'s `synced`; a number gap
 *   the room did not report buys nothing), so for an honest page -- its camera snapped to the spawn's yaw on hearing --
 *   both arm on the same command. The expiry can still fall on different commands at the two ends (the page counts the
 *   stale commands it replayed that the room never ran), which only a page that never faces its spawn reaches; a spawn, a
 *   turret's mount and its dismount inside one grace are not modelled (the mount's `allowSnap` ignores the count). Was: every command laid as
 *   given until one faced it (~0.5 s of free turn to a modified page; the body on the page's stale look for a round trip).
 */
export const LOOK_SLACK_TICKS_PLACEHOLDER = 4;
export const LOOK_SNAP_GRACE_PLACEHOLDER = 30;
/**
 * R4P-208 fix 2 (FINDING-R4P208-turnword s1, s5; the controller's ruling (B); research 251 §7; reading, pending review):
 * what the derived turn is. `'look-law-word'`: the TURN WORD the original's ground driver turns by and its turn band
 * squares raw -- `actor+0x23c` = -(the look stick's processed x) x 1.72 / the scope's magnification (x 0.2 in view state
 * 4), 1.118 at a full push, with no slew past the pad reader's ramp (r0004: the controller 0x59c140 stores it to
 * controller+0x10 at 0x59c798, the actor pass 0x557080 copies it to +0x23c at 0x5575e8 / 0x5575ec -- a CONDITIONAL copy
 * (a controller at +0xc0, a state other than 8, +0x105c bit 0x40 set by the controller's vtable+0xc tick; in state 10
 * with a partner at +0xeac, the partner's controller), then scales it by +0x136c (`TURN_WORD_LINK_SCALE_READING`), the ground driver
 * turns by `turn_maxrate` x it at 0x556bf0-0x556bfc, the band squares it at 0x58bf78-0x58bfac; r0001 `FUN_005966a0`
 * D:L453769-453858, `FUN_00551ec0` D:L418613, `FUN_00550ef0` D:L418341, `FUN_00586570` D:L444899-444900). The look law
 * moves the yaw `turn_maxrate` x that word a second (`../look` `LookLaw.frame`), so a tick's let move over the tick IS
 * the word x `turn_maxrate` -- the law's exact inverse, per tick (`Walker.turn / turnMaxRate` = `-LookLaw.axis()[0]`),
 * to within the wire's yaw step (360 / 65536 deg over a full push's 2.135 deg a tick: 0.0029 of the word). The page
 * samples each tick's look at the tick's own time (`../walk` `WalkMode.frame`), so the moves the gate reads are the
 * law's. Was: the mean of the last `LOOK_SLACK_TICKS_PLACEHOLDER` ticks' moves, which swung 0.85-1.40 about a held full
 * push on uneven frames (R4P208-RESCORE-PC2) and dropped the band under the forward. The room (`./moverSim`
 * `MoverSim.prepare`) and the page run this one class, so both read the same word. Settled by the finding's review and
 * a capture re-score (byte 66 / 67 / 74 on M51).
 */
export const TURN_BAND_TURN_SOURCE_READING = 'look-law-word' as const;
/**
 * R4P-208 (the +0x136c read, atlas-parity, a non-author read; research 251 §7; reading, pending review): the factor the
 * original multiplies the turn word by after the copy. r0004 `FUN_00557080` (CZSealBody::PreTick) multiplies `+0x23c`,
 * `+0x240` and `+0x244` by `actor+0x136c` when the body's own controller's vtable+0x2c (IsPlayer) answers nonzero
 * (D4:L457320-457328). `+0x136c` is 1.0 from the constructor (D4:L458607); its one setter `FUN_005590e0`
 * (D4:L458140-458152) is called only by CSealCtrl::PreTick `FUN_0059a6e0` (D4:L494022-494036), only online: 1.0 when the
 * link state's age is <= 1500 or the LAN lobby is active, else (5000 - (age - 1500)) x 0.001 saturated to [0, 1]. So it
 * is 1.0 for a player's SEAL offline, in LAN and online on a healthy link, and a remote SEAL's words are not multiplied
 * (its controller answers 0). It drops below 1 only for the LOCAL player, ONLINE, during a link stall -- the online stall
 * fade, not ported (LATER 1535). FEELMV-C7B-PC2's -1.118 (= 0.65 x 1.72) shows 1.0 there. Here it multiplies the
 * derived turn (`tickTurn`), so x 1.0 changes nothing; the port's move sticks take no such factor (1.0 wherever the
 * port plays).
 */
export const TURN_WORD_LINK_SCALE_READING = 1.0;
/**
 * NET-LOOK round 3 (finding 3): a weapon record changed under the gate (a pickup: the room takes the claim, the page
 * learns of it from the `kit` event a round trip later). For this many commands after the room's change its gate takes
 * the looser of the old record's context and the new (`looserLookContext`), so a page still turning on its old record
 * is not held -- a server tolerance with no original, the round trip it allows.
 */
export const LOOK_KIT_LEAD_PLACEHOLDER = 60;

/** `ZoomMode0`: 1.5 on all 86 records of `ZWEAPON.ZAR` (research 84), the binoculars' magnification. */
export const BINOCULARS_ZOOM_MODE0 = 1.5;
/** The binoculars' look scale: `zoomScale(ZoomMode0, view mode 4)` = 1 / 1.5 x 0.2 = 0.133. */
export const BINOCULARS_LOOK_SCALE = zoomScale(BINOCULARS_ZOOM_MODE0, true);

const DEG = 180 / Math.PI;

/**
 * What the gate needs of the weapon in hand (the room's records; `OPEN_LOOK_CONTEXT` where they are not known): the
 * look's scale in a scope (1 / its least magnification, `ZoomMode[1..]`) and the kick's fastest pitch rate, rad/s.
 */
export interface LookContext {
  scopeScale: number;
  kickRate: number;
  /**
   * The bound's full-push rates, rad/s, when not `LOOK_RATE_MAX_ADAPTATION` -- read by `lookAllowance` alone, and set only
   * by a test that must run the gate at the rates it recorded (PTT-8's byte-equal guard at RECRUIT's law); no live caller
   * sets it (a source pin, `lookTuners.test.ts`).
   */
  rateMax?: { yaw: number; pitch: number };
}
/** No weapon known: a scope narrows nothing and the pitch is not held (the page's own prediction). */
export const OPEN_LOOK_CONTEXT: LookContext = { scopeScale: 1, kickRate: Infinity };

/** The looser of two contexts: the wider scope's look and the faster kick (`LOOK_KIT_LEAD_PLACEHOLDER`). */
export function looserLookContext(a: LookContext, b: LookContext): LookContext {
  // An unset side means the default bound: the looser of the two is never stricter than either (the gameplay seat's fix).
  const ra = a.rateMax ?? LOOK_RATE_MAX_ADAPTATION, rb = b.rateMax ?? LOOK_RATE_MAX_ADAPTATION;
  const rateMax = a.rateMax || b.rateMax ? { yaw: Math.max(ra.yaw, rb.yaw), pitch: Math.max(ra.pitch, rb.pitch) } : undefined;
  return { scopeScale: Math.max(a.scopeScale, b.scopeScale), kickRate: Math.max(a.kickRate, b.kickRate), ...(rateMax ? { rateMax } : {}) };
}

/** The weapon's scope scale and kick rate (`WeaponRecord`'s `zoomModes` and `rifleKick`). */
export function lookContextOf(record: { zoomModes: readonly number[]; rifleKick: Record<string, { rate: number; returnRate: number } | null> } | null | undefined): LookContext {
  if (!record) return OPEN_LOOK_CONTEXT;
  const scopes = record.zoomModes.slice(1).filter((z) => z > 0);
  const least = scopes.length ? Math.min(...scopes) : 1;
  let kick = 0;
  for (const k of Object.values(record.rifleKick)) if (k) kick = Math.max(kick, Math.abs(k.rate), Math.abs(k.returnRate));
  return { scopeScale: least > 1 ? 1 / least : 1, kickRate: kick };
}

/**
 * The aim pitch's limits for a posture, degrees (`dynamics.rdr`'s `aim_pitch` / `prone_aim_pitch`): the same numbers as
 * `../playerCamera` `pitchLimits`, read here so the shared sim imports no camera. `lean` (degrees) moves the prone pair,
 * both ends (`FUN_00594600` D:L452882-452883; `../look` `proneAimLean`); the standing and crouched pair never.
 */
export function aimPitchLimits(posture: string, lean = 0): [number, number] {
  if (posture !== 'prone') return [SEAL_TUNING.aimPitch[0], SEAL_TUNING.aimPitch[1]];
  const [min, max] = SEAL_TUNING.proneAimPitch;
  return lean === 0 ? [min, max] : [min + lean, max + lean];
}

/**
 * PRONE-TILT-2 (1) (research 217 s7.6; reading, pending review): a mover's aim limits, the prone pair leaned by the slope
 * along its facing (`FUN_00594600` D:L452839-452884, `../look` `proneAimLean` on `Walker.floorNormal`, the saved
 * `actor+0x1344`; `PRONE_AIM_LEAN_READING`) -- the one call the room's gate (`./moverSim`), the page's gate and camera
 * (`../walk`) and the bots (`match` `bots/matchBots.ts`) make, so the room and the page lean alike.
 */
export function aimPitchLimitsOf(w: Pick<Walker, 'posture' | 'floorNormal' | 'aimProne' | 'state'>): [number, number] {
  const lean = PRONE_AIM_LEAN_READING === 'saved-floor' && w.aimProne ? proneAimLean(w.floorNormal, w.state.yaw) : 0;
  return aimPitchLimits(aimPostureOf(w), lean);
}

/**
 * LATER 597 (research 86 s6.1; reading, pending review, read at r0004 by a seat-kill key job): the posture as the aim
 * pair (`FUN_00594600`, D:L452817) and the eye (`FUN_0029ae50`, D:L142591) test the word `+0x174` -- prone only when it is
 * 2, i.e. `Walker.aimProne` (prone and not in the dive: the dive writes 6, r0001 `FUN_0057e540` D:L440898); through the
 * dive the standing branch (`'stand'`: -70..60, no lean; the standing eye). The word is not on the original's wire (the
 * dive is, as an action event each client replays), so every seat derives it from its own dive. The page's eye
 * (`../walk`) and the room's body posture into `./shotCone` hand it to `scopeEye` (their owners' hunks); the pov camera's eye of a
 * WATCHING page (`../povCamera`) is left OPEN: whether the port's wire tells a remote body is diving is unread.
 */
export function aimPostureOf(w: Pick<Walker, 'posture' | 'aimProne'>): Stance {
  if (w.aimProne) return 'prone';
  return w.posture === 'prone' ? 'stand' : w.posture;
}

/** `LOOK_NARROW_SNAP_ADAPTATION`'s alternatives. */
export type LookNarrowSnap = 'stance' | 'any';
/**
 * LOOK_NARROW_SNAP_ADAPTATION (PRONE-TILT-2 review F1, F3; a room tolerance with no original counterpart, as
 * `LOOK_RATE_MAX_ADAPTATION`; research 223 §4, research 217 s7.6): when the gate lets a mover outside its limits be put
 * at their edge at once. The original has no such snap: `FUN_00594600` brings a pitch outside the limits back at
 * `param_1 * 0.5` (0.5 rad/s, D:L452908-452919) whatever moved the limits -- a stance change (its pair) or the prone lean
 * (`../look` `proneAimLean`, the limits shifting as the body turns on a slope) -- and that return is inside the gate's
 * allowance every tick (`lookAllowance`: `PITCH_RETURN` beside the stick's rate). `'stance'`: the free snap, the room's
 * tolerance for the page's own step into a stance's narrower pair (the kick's step through the camera's clamp,
 * NET-LOOK round 3), taken only when the pair's span narrows (a stance change); the lean shifts both edges by the same
 * angle, narrows no span, and gets the law's return alone. `'any'`: a snap whenever an edge moves inward (the gate as it
 * was before the lean).
 */
export const LOOK_NARROW_SNAP_ADAPTATION = 'stance' as LookNarrowSnap;

/** A command's view state as the law's scale: the binoculars (state 4), a scope (5 and up), or neither (1). */
export function lookScaleOf(buttons: number, ctx: LookContext): number {
  if (buttons & Button.Binoculars) return BINOCULARS_LOOK_SCALE;
  if (buttons & Button.Scope) return ctx.scopeScale;
  return 1;
}

/**
 * LOOK_RATE_MAX_ADAPTATION (OT.R72, the merge controller's CTL.R2; a room's adaptation, the original's host checks no
 * look): the fastest full-push turn and pitch, rad/s, an honest player can set on CONTROLLER OPTIONS -- the curve's
 * largest gain, the LOOK SPEED slider's top (`stickGainOfSensitivity(1)`, 1.0) or the fastest preset's (SEAL's 1.0),
 * through the same law (`turn_maxrate` / `pitch_rate` x gain x 1.72): 3.44 and 1.462, 1.538 times RECRUIT's 2.236 and
 * 0.950. Derived from the slider's range, never a player's own setting: a number the page sent would be what a forger
 * sends.
 */
const FASTEST_GAIN = Math.max(stickGainOfSensitivity(1), ...STICK_PRESETS.map((p) => p.gain));
export const LOOK_RATE_MAX_ADAPTATION = {
  yaw: SEAL_TUNING.turnMaxRate * FASTEST_GAIN * LOOK_GAIN,
  pitch: SEAL_TUNING.pitchRate * FASTEST_GAIN * LOOK_GAIN,
} as const;

/**
 * P13 (the online-parity sweep's AR-5; reading, pending review): whether a command's view is one the rifle's kick moves
 * the aim in -- `Button.Scope` (the 9x view or a scope, `../walk` `setScopedMove`) or `Button.Binoculars`. The page kicks
 * only there: the kick starts on a round only at view state > 4 and ticks only at state >= 4 (`FUN_005c5340`
 * D:L479398-479406, `FUN_00550ef0` D:L418390-418393; `../accuracy` `kickStarts` / `kickTicks`, `../fire` `Fire.frame`;
 * research 84 §8).
 */
export function kickingView(buttons: number): boolean {
  return (buttons & (Button.Scope | Button.Binoculars)) !== 0;
}

/**
 * The most one tick may turn and pitch (degrees) at a scale, the bank aside: at `LOOK_RATE_MAX_ADAPTATION`. `kicking`
 * (`kickingView`): the command's view is one the kick moves the aim in, and its rate rides on the pitch. Was (to P13,
 * AR-5): the kick's rate on every command, so a forged unscoped page had 0.5 rad/s of pitch over the fastest stick and
 * the return. `OPEN_LOOK_CONTEXT`'s infinite kick holds no pitch in any view (the page without the records).
 */
export function lookAllowance(scale: number, ctx: LookContext, kicking = false): { yaw: number; pitch: number } {
  const max = ctx.rateMax ?? LOOK_RATE_MAX_ADAPTATION;
  const kick = kicking || !Number.isFinite(ctx.kickRate) ? ctx.kickRate : 0;
  return {
    yaw: max.yaw * scale * TICK * DEG,
    // `stepPitch` adds the stick's step and the return's (a stance's narrower limits) in one frame, and the kick's on top.
    pitch: (max.pitch * scale + PITCH_RETURN + kick) * TICK * DEG,
  };
}

/** What one command was let do: its look (degrees), its derived turn (rad/s, left positive) and whether it was held. */
/**
 * `repitchRefusal` (LATER 1632): a switch's re-pitch laid at the room's computed value ('size') or kept to the law inside
 * the tick floor ('rate'); `repitchFallback`: laid with no expectation (the flat clamp; never in a real match's room --
 * LATER 1755: a new life's cone is empty only on its first command, which the spawn grace lays as given, unjudged).
 */
export interface Looked { yaw: number; pitch: number; turn: number; clampedYaw: boolean; clampedPitch: boolean; repitchRefusal?: 'size' | 'rate'; repitchFallback?: true }

/**
 * LATER 1632: what the gate checks a switch's re-pitch against -- the room's own computation of the original's re-pitch
 * and its tolerance (degrees; `ShotCone.expectRepitch`), or `'trust'` (the page's own mover: its camera's value).
 */
export type RepitchExpect = { at(pitch: number): { pitch: number; tol: number } } | 'trust';

/** A floor under the comparisons: the wire's own yaw step (360 / 65536) and pitch step (0.01). */
const YAW_EPS = 360 / 65536, PITCH_EPS = 0.01;

const clampTo = (v: number, lim: number): number => (v > lim ? lim : v < -lim ? -lim : v);

/**
 * The derived turn, rad/s, left positive (`TURN_BAND_TURN_SOURCE_READING`): the yaw move `dYaw` (degrees) the command was
 * let make over the `ticks` it covers (its own and `cover`'s), inverted through the law per tick -- the turn word x
 * `turn_maxrate`, times the link scale the original applies after its copy (`TURN_WORD_LINK_SCALE_READING`, 1.0). `+ 0`
 * keeps a -0 off the mover.
 */
const tickTurn = (dYaw: number, ticks: number): number => dYaw / ticks / DEG / TICK * TURN_WORD_LINK_SCALE_READING + 0;

/**
 * RB-2 (the replay batch; OT.R114, RB.R4, RB.R6 -- a BROWSER ADAPTATION, no original: the original's host checks no look,
 * and the law below is itself the room's adaptation, CTL.R2): which gate a mover runs. `'law'` (the default, and every
 * server room's): the look held to `LOOK_RATE_MAX_ADAPTATION` as above. `'free'`: the page's own offline room alone
 * (`LoopbackMatch`, `RoomOptions.lookRate`, match `room.ts` `roomLookGateMode`), where keyboard and mouse are allowed --
 * every command's look laid as given, no clamp and no slack bank (the bank is counted in ticks of an allowance an open
 * gate has none of), the turn derived from the look as the law's is; a new mover's first command and a held move's yaw
 * as the law takes them. Only a mode, never a rate: no number a page sends widens the law.
 */
export type LookGateMode = 'law' | 'free';

/**
 * D23 / LATER 1582, the controller's ruling on review F3 (2026-11-27; ADAPTATION, the port's own bound, not the
 * original's): a switch's re-pitch (`Command.repitch`) is laid as given at most once in this many ticks; a repeat inside
 * it keeps the law (nothing refused). The original computes that pitch itself; here the client names it, so a crafted
 * client toggling the view every command would aim by it. 6 ticks, 100 ms (the controller's ruling (i)): the original reads
 * a press once a 30 Hz game frame (`CGame::Tick` `FUN_001E7040`, `GAME_FRAME_DT`; `../mover` header), so an honest switch
 * can come every two ticks; one inside the bound is not refused -- its re-pitch reaches the body through the law over
 * ~1-5 ticks, no command dropped. A size check against the switch's camera change is LATER 1632 (after v0.4.33).
 */
export const REPITCH_MIN_TICKS_ADAPTATION = 6;

/**
 * LATER 1632 D23-REPITCH-SIZE-BOUND (the owner approved D23 "with the bound", 2026-11-28, via the main controller; the
 * controller's design ruling the same day; an ADAPTATION, an anti-cheat bound, not the original's): a switch's re-pitch is
 * laid at once only up to this many degrees from the mover's pitch; past it the rest goes by the law (a clamp, not a
 * refusal, so an honest switch with its aim point near loses only a few ticks). It rests on three r0004 captures: the
 * largest honest switch measured is 16.27 deg (C7-OFFCLAMP-PC2, -9.17 -> +7.10 at d 21; REPITCH-BACK-PC2 13.45 and 12.98),
 * so it is revisited if a capture shows an honest switch over 17 at range. No lower bound (the open-field switch moved
 * 3.29). A crafted client's gain is at most 17 deg of free pitch per `REPITCH_MIN_TICKS_ADAPTATION` ticks. Counted:
 * `LookGate.repitchRefusal`, the room's 'look: repitch size' / 'look: repitch rate'.
 */
export const REPITCH_MAX_DEG_ADAPTATION = 17;

/**
 * LATER 1808 THIN-OCCLUDER-REPITCH-SAMPLES (an ADAPTATION, the room's own check; the 1753 review's F1): the most degrees
 * between two of the pitches the gate samples the room's expectation at across the stick's reach either side of a
 * switch (`RepitchExpect.at`). Three points alone (the reach's ends and the middle) missed an occluder lying wholly
 * between two of them -- a 0.4 u bar 30 u ahead, met over 0.8 deg of pitch, refused an honest switch. At 0.25 deg an
 * occluder is seen once it spans a quarter of a degree from the eye of the view being left (0.4 u at about 90 u, 0.1 u
 * at about 23 u); a thinner or farther one can still fall between two samples -- the named residual. The count is
 * capped at `REPITCH_SAMPLES_MAX_ADAPTATION` (always odd, so at most 63; one tick takes 17), past which the step widens:
 * the 0.25 holds while the reach is at most 7.75 deg, about 4 ticks of the law's 1.874; a command covering 5 or more
 * ticks (a lagging seat) samples wider -- 0.30 deg at 5, 0.79 at 13 -- the second named residual (the review B F1).
 */
export const REPITCH_SAMPLE_STEP_DEG_ADAPTATION = 0.25;

/** LATER 1808: the most expectation samples one switch takes (one cast each; a switch is laid at most once in 6 ticks). */
export const REPITCH_SAMPLES_MAX_ADAPTATION = 64;

/**
 * LATER 1808: the pitches the gate samples the room's expectation at for a switch made `reach` degrees either side of
 * `pitch`: both ends, the middle, and evenly between at no more than `REPITCH_SAMPLE_STEP_DEG_ADAPTATION` apart (at most
 * `REPITCH_SAMPLES_MAX_ADAPTATION`). With no reach, the one pitch.
 */
export function repitchSamplePitches(pitch: number, reach: number): number[] {
  if (!(reach > 0)) return [pitch];
  const half = Math.min(Math.ceil(reach / REPITCH_SAMPLE_STEP_DEG_ADAPTATION), Math.floor((REPITCH_SAMPLES_MAX_ADAPTATION - 1) / 2));
  const out: number[] = [];
  for (let i = -half; i <= half; i++) out.push(pitch + (reach * i) / half);
  return out;
}

/**
 * The view states a re-pitch's switch crosses to or from third person (0): every view from the head, 1-12 (the
 * controller's ruling on D23 review 2 (1): the original re-pitches on any entry to third, r0001 `FUN_00299ed0`, the dispatcher's case 2, D:L141991-141998; r0004 twin `FUN_0029b460` D4:L150013-150084, the dispatcher's case 2 D4:L149879-149880 -- the atlas's label row, an unchanged twin, not re-read on PC 5, so a wrap from
 * a scope or the binoculars straight to third -- the mouse cycle, `../zoom` `cycle` -- is a switch too).
 */
const HEAD_VIEWS = (v: number): boolean => v >= 1 && v <= 12;

/** What the gate reads of a command: its look and buttons, and (D23 / LATER 1582) its view state and the switch's word. */
export type LookCommand = Pick<Command, 'yaw' | 'pitch' | 'buttons'> & Partial<Pick<Command, 'view' | 'repitch'>>;

export class LookGate {
  /** Commands whose yaw or pitch was held (the room's `look: turn` / `look: pitch` drops count them). */
  clamps = 0;
  /** LATER 1632: the last step's re-pitch refusal ('size' / 'rate'), or null -- per step, the room counts it. */
  repitchRefusal: 'size' | 'rate' | null = null;
  /** LATER 1632: the last step laid a re-pitch with no expectation (the flat fallback; never in a real match's room: LATER 1755). */
  repitchFallback = false;
  /** While positive, a facing the room set stands: commands laid as given (at most this many more). */
  private grace = LOOK_SNAP_GRACE_PLACEHOLDER;
  /** The facing that was set (degrees), or null: taken from the mover at the next command. */
  private snapYaw: number | null = null;
  /** LATER 157: the commands the room reports it never ran since the last step (`skipped`), the grace's reach over them. */
  private skippedN = 0;
  /** The unspent allowance, in ticks of the view's own (at most `LOOK_SLACK_TICKS_PLACEHOLDER`). */
  private bankYaw = 0;
  private bankPitch = 0;
  private prevScale = 1;
  /** The stance's limits at the last command (an edge snap only on the tick they narrow). */
  private prevLimits: readonly [number, number] | null = null;
  /** Ticks the room ran no command for, which the next command's look turned through (`cover`). */
  private covered = 0;
  /** D23 / LATER 1582: the last command's view state (`Command.view`; absent 0), for a re-pitch's switch test. */
  private prevView = 0;
  /** D23 F3: ticks since the last re-pitch laid as given (`REPITCH_MIN_TICKS_ADAPTATION`). */
  private sinceRepitch = Infinity;

  /** RB-2 (`LookGateMode`): the law (the default), or the page's own room's open gate. */
  /**
   * `trustRepitch` (LATER 1632, the review F2): a page-side gate -- it trusts a flagged command it is given no expectation
   * for (`step`); the room's gate (`MoverSim`'s) does not.
   */
  constructor(readonly mode: LookGateMode = 'law', public trustRepitch = false) {}

  /**
   * NET-LOOK's review (finding 3): `n` ticks the page ran whose commands the room never runs (a dropped backlog, commands
   * lost past the gap wait). The next command may turn as far as those ticks and its own allow -- still the law over
   * the time -- and its turn is spread over them, as the page's own window saw it.
   */
  cover(n: number): void {
    if (n > 0) this.covered += n;
  }

  /** A copy of the gate's whole state (NET-WIRE: the facing's replay starts from the gate as it stood after a command). */
  clone(): LookGate {
    const g = new LookGate(this.mode, this.trustRepitch);
    g.clamps = this.clamps; g.grace = this.grace; g.snapYaw = this.snapYaw; g.skippedN = this.skippedN; g.bankYaw = this.bankYaw; g.bankPitch = this.bankPitch;
    g.prevScale = this.prevScale; g.prevLimits = this.prevLimits; g.covered = this.covered; g.prevView = this.prevView; g.sinceRepitch = this.sinceRepitch;
    return g;
  }

  /**
   * LATER 157: `n` commands the page ran that the room never runs (a dropped stretch's unstepped commands within the ticks
   * the room observed; the numbers lost past its wait within its credit) -- the room's own count, bounded by real time, so
   * the next command's grace reaches as far as the law over them; outside a new mover's grace, nothing. `cap`: the room's
   * ticks since the spawn, on the running total of reports before one step (its re-check's F1: several may land).
   */
  skipped(n: number, cap = Infinity): void {
    if (n > 0) this.skippedN = Math.min(this.skippedN + n, Math.max(0, cap));
  }

  /** A facing the room set (a turret's mount): the next command's look is laid as given, then the gate holds again. */
  allowSnap(): void {
    this.grace = 1;
    this.snapYaw = Number.NaN;                                   // no facing to wait for: the one command, as given
  }

  /**
   * One command on a mover facing `ref` (its yaw and pitch at the end of the last tick, degrees). `held`: a move holds
   * the yaw this tick (`TraversalHooks.yaw`) and lays its own -- the command's yaw goes through, the mover does not turn.
   */
  step(ref: { yaw: number; pitch: number }, cmd: LookCommand, ctx: LookContext = OPEN_LOOK_CONTEXT, held = false,
    limits: readonly [number, number] | null = null, expect?: RepitchExpect): Looked {
    const skipped = this.skippedN;                               // LATER 157: the room's report since the last step
    this.skippedN = 0;
    this.repitchRefusal = null;                                  // LATER 1632: per step; set on the law's path below
    this.repitchFallback = false;
    // D23 / LATER 1582 (`Command.repitch`): the view switch's re-pitch, laid as given only on a switch -- the command's view
    // crossing between third person (0) and a view from the head (1-12) against the last command's -- the page's own
    // re-pitch crossing (`../walk` `setScoped`; the controller's ruling on review 2 (1)) -- at most once in
    // `REPITCH_MIN_TICKS_ADAPTATION` ticks; the bit on any other command is no free look.
    // As the wire reads it (`./codec` `viewState`: an integer 1-12 itself, anything else 0), so a kept command's raw view
    // re-run on the page (`../walk` `rerunFrom`) reads as the room's decoded byte (D23 review F4).
    const v = cmd.view, view = typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 12 ? v : 0;
    // The controller's rulings on F3 and review 2: a real change only, third person (0) to or from a view from the head.
    const crossing = cmd.repitch === true && ((this.prevView === 0 && HEAD_VIEWS(view)) || (HEAD_VIEWS(this.prevView) && view === 0));
    this.prevView = view;
    const scale = lookScaleOf(cmd.buttons, ctx);
    const wide = Math.max(scale, this.prevScale);                // a zoom step: the looser of the two views
    this.prevScale = scale;
    // P13 (AR-5): the kick's rate on this command's own view alone -- not the looser of two, as the scale: an unscoping
    // page's kick stopped in the frame its zoom left the view (`../fire` `Fire.frame` resets it), and a kick laid in the
    // frame before rides in the bank (`LOOK_SLACK_TICKS_PLACEHOLDER`), which the slow scoped stick leaves near full.
    const a1 = lookAllowance(wide, ctx, kickingView(cmd.buttons));
    const ticks = 1 + this.covered;
    this.covered = 0;
    this.sinceRepitch += ticks;
    // D23 F3: at most one re-pitch laid as given in `REPITCH_MIN_TICKS_ADAPTATION` ticks; inside it, the law.
    const repitch = crossing && this.sinceRepitch >= REPITCH_MIN_TICKS_ADAPTATION;
    if (repitch) this.sinceRepitch = 0;
    if (this.mode === 'free') return this.stepFree(ref, cmd, held, limits, ticks);
    const a = { yaw: a1.yaw * ticks, pitch: a1.pitch * ticks };
    if (this.grace > 0) {
      if (this.snapYaw === null) this.snapYaw = ref.yaw;
      this.bankYaw = this.bankPitch = 0;
      this.prevLimits = limits;
      // A turret's mount (`allowSnap`): the one command as given.
      if (Number.isNaN(this.snapYaw)) {
        this.grace--;
        return { yaw: cmd.yaw, pitch: cmd.pitch, turn: 0, clampedYaw: false, clampedPitch: false };
      }
      // LATER 14: the command within the law's reach of the set facing is the page's own snap to it -- laid as given, the
      // gate armed (its pitch included: an honest page's camera carries `init_aim_pitch`). Any other holds the mover
      // where it stands, yaw and pitch (the page's stale look moves neither).
      const reach = a.yaw + a1.yaw * (skipped + LOOK_SLACK_TICKS_PLACEHOLDER);
      if (Math.abs(shortTurn(this.snapYaw, cmd.yaw)) <= reach + YAW_EPS) {
        this.grace = 0;
        return { yaw: cmd.yaw, pitch: cmd.pitch, turn: 0, clampedYaw: false, clampedPitch: false };
      }
      this.grace -= Math.min(1 + skipped, this.grace);
      return { yaw: ref.yaw, pitch: ref.pitch, turn: 0, clampedYaw: false, clampedPitch: false };
    }
    let dYaw = held ? 0 : shortTurn(ref.yaw, cmd.yaw);
    // A stance's narrower limits (`pitchLimits(posture)`): a mover outside them may be put at their edge at once.
    // Only on the tick the limits narrow (a stance change): outside them on a later tick the pitch comes back by the law.
    // PRONE-TILT-2 F1 (`LOOK_NARROW_SNAP_ADAPTATION`): the pair's span narrowing, not the prone lean's shift of both edges.
    const inward = !!limits && !!this.prevLimits && (limits[0] > this.prevLimits[0] || limits[1] < this.prevLimits[1]);
    const narrowed = inward && (LOOK_NARROW_SNAP_ADAPTATION === 'any'
      || limits![1] - limits![0] < this.prevLimits![1] - this.prevLimits![0] - 1e-9);
    this.prevLimits = limits;
    const base = narrowed && limits && (ref.pitch > limits[1] || ref.pitch < limits[0]) ? Math.min(limits[1], Math.max(limits[0], ref.pitch)) : ref.pitch;
    let dPitch = cmd.pitch - ref.pitch;
    // The bank is counted in ticks of the view's own allowance, so a view's narrowing narrows what was banked with it.
    const availYaw = a.yaw + a1.yaw * this.bankYaw;
    const openPitch = !Number.isFinite(a.pitch);
    const availPitch = openPitch ? Infinity : a.pitch + a1.pitch * this.bankPitch;
    // LATER 1632, the COMPUTED bound (the controller's ruling, 2026-11-28): a switch's re-pitch is laid as the client names
    // it only within `expect.tol` of the room's own computation of the original's re-pitch (`ShotCone.expectRepitch`); else
    // the ROOM'S value is laid and counted 'size'. `'trust'`: the page's own mover (its camera's value). No expectation (a
    // gate with no map: unit tests only; `repitchFallback`): the flat `REPITCH_MAX_DEG_ADAPTATION` clamp. LATER 1755: a
    // match's room passes null only on a new life's first command (its cone holds no frame yet), and that command is the
    // spawn grace's above -- laid as given, pitch included, whatever its bit -- so the room never reaches the fallback;
    // match `roomRepitchBound.test.ts` pins it. A switch inside
    // the tick floor keeps the law, counted 'rate'. The review's F2: when the law alone reaches the pitch, nothing is
    // judged (a flagged command never gets less than the same command without the word). F3: judged within the limits.
    let repitchTo = cmd.pitch, sized = false;
    // The review F2: a page-side gate (`trustRepitch`: the walk's, its re-runs', its replays', the client's shadow) trusts a
    // flagged command it is given no expectation for -- the room lays an honest one as named -- never the flat fallback.
    const judge = expect ?? (this.trustRepitch ? 'trust' : undefined);
    if (repitch && judge === undefined) this.repitchFallback = true;
    if (repitch && judge !== 'trust' && !(openPitch || Math.abs(cmd.pitch - base) <= availPitch + PITCH_EPS)) {
      const inLimits = (x: number): number => (limits ? Math.min(limits[1], Math.max(limits[0], x)) : x);
      if (judge) {
        // The review F1: the page re-pitches from its camera's pitch AT the switch -- the last command's plus up to the
        // stick's reach in this command's ticks -- and sends the camera's pitch at the frame's end, the stick's reach
        // again. So the room's value is a RANGE: the original's re-pitch for the view being left at the last command's
        // pitch and at the stick's reach either side of it, widened by the reach and the tolerance. A claim inside is laid
        // as named; outside, laid at the range's nearer edge (the room's value), counted 'size'.
        const reach = a1.pitch * ticks;
        // LATER 1808: sampled across the reach at most REPITCH_SAMPLE_STEP_DEG_ADAPTATION apart, not at its ends alone.
        const samples = repitchSamplePitches(ref.pitch, reach).map((p) => judge.at(p));
        const lo = Math.min(...samples.map((s) => s.pitch)) - reach, hi = Math.max(...samples.map((s) => s.pitch)) + reach;
        const tol = Math.max(...samples.map((s) => s.tol)), c = inLimits(cmd.pitch);
        if (c < inLimits(lo) - tol - PITCH_EPS || c > inLimits(hi) + tol + PITCH_EPS) {
          repitchTo = Math.min(hi, Math.max(lo, cmd.pitch));
          sized = true;
        }
      } else if (Math.abs(inLimits(cmd.pitch) - ref.pitch) > REPITCH_MAX_DEG_ADAPTATION + PITCH_EPS) {
        repitchTo = ref.pitch + Math.sign(cmd.pitch - ref.pitch) * REPITCH_MAX_DEG_ADAPTATION;
        sized = true;
      }
    }
    this.repitchRefusal = crossing && !repitch ? 'rate' : sized ? 'size' : null;
    const clampedYaw = Math.abs(dYaw) > availYaw + YAW_EPS;
    const clampedPitch = !repitch && !openPitch && Math.abs(dPitch) > availPitch + PITCH_EPS && Math.abs(cmd.pitch - base) > availPitch + PITCH_EPS;
    if (clampedYaw) dYaw = clampTo(dYaw, availYaw);
    if (clampedPitch) dPitch = base - ref.pitch + clampTo(cmd.pitch - base, availPitch);
    const spentPitch = repitch ? 0 : Math.min(Math.abs(dPitch), Math.abs(cmd.pitch - base), availPitch);   // the stance's snap is free; D23's re-pitch too
    this.bankYaw = Math.max(0, Math.min(LOOK_SLACK_TICKS_PLACEHOLDER, (availYaw - Math.abs(dYaw)) / a1.yaw));
    this.bankPitch = openPitch ? LOOK_SLACK_TICKS_PLACEHOLDER : Math.max(0, Math.min(LOOK_SLACK_TICKS_PLACEHOLDER, (availPitch - spentPitch) / a1.pitch));
    if (clampedYaw || clampedPitch) this.clamps++;
    // R4P-208 fold 3 (`TURN_BAND_TURN_SOURCE_READING`): the word is one tick's post-gain look axis and never passes the
    // view's full push, so a tick that spends the bank reads at most the law's fastest tick in its view (`a1`: the
    // looser of a zoom step's two, as the allowance) -- the derived turn alone; the yaw and the bank are as above.
    const turn = clampTo(tickTurn(dYaw, ticks), a1.yaw / DEG / TICK);
    return {
      yaw: held || !clampedYaw ? cmd.yaw : wrapYaw(ref.yaw + dYaw),
      // D23: the switch's re-pitch as given, within the stance's limits (the original's head pitch is the controller's).
      pitch: repitch ? (limits ? Math.min(limits[1], Math.max(limits[0], repitchTo)) : repitchTo) : clampedPitch ? ref.pitch + dPitch : cmd.pitch,
      turn: turn + 0, clampedYaw, clampedPitch,
      ...(this.repitchRefusal ? { repitchRefusal: this.repitchRefusal } : {}),
      ...(this.repitchFallback ? { repitchFallback: true as const } : {}),
    };
  }

  /**
   * RB-2 (`LookGateMode` 'free'): the command's look as given -- nothing clamped, nothing banked -- and its turn derived
   * over the ticks it covers, as the law's. A new mover's grace and a turret's mount end on their first command, laid
   * as given with no turn (the law's armed snap); a held move's yaw goes through and the mover does not turn.
   */
  private stepFree(ref: { yaw: number; pitch: number }, cmd: LookCommand, held: boolean,
    limits: readonly [number, number] | null, ticks: number): Looked {
    this.prevLimits = limits;
    if (this.grace > 0) {
      this.grace = 0;
      this.snapYaw = null;
      return { yaw: cmd.yaw, pitch: cmd.pitch, turn: 0, clampedYaw: false, clampedPitch: false };
    }
    const dYaw = held ? 0 : shortTurn(ref.yaw, cmd.yaw);
    return { yaw: cmd.yaw, pitch: cmd.pitch, turn: tickTurn(dYaw, ticks), clampedYaw: false, clampedPitch: false };
  }
}

/** One gate step as it was taken: its command's look, the context, the held move and the stance's limits. */
interface LookStep {
  seq: number;
  /** The gate as it stood before this step (a copy). */
  before: LookGate;
  cmd: LookCommand;
  ctx: LookContext;
  held: boolean;
  limits: readonly [number, number] | null;
  /**
   * PTT-8 (LATER 16; research 224 §4): where the mover stood when the step was taken -- its facing after the tick before,
   * the gate's start (`WalkMode`'s `tickRef`) -- or null when the recorder kept none (the replay then chains each step from
   * the last one's output, as before).
   */
  ref: { yaw: number; pitch: number } | null;
}

/** The steps a page keeps for its facing's replay: 10 s at the game's 60 Hz, the client's own history (`./client`). */
const LOOK_LOG_STEPS = 600;

/**
 * NET-WIRE's independent review (2026-10-08, finding 1; research 224 §4): the page's record of its look gate's steps, so
 * a facing the room corrects at command `ack` is REPLAYED -- every later step run again through the same gate, on the
 * same command's look, context, held move and limits, from the room's facing and the gate as it stood after `ack` --
 * rather than one offset laid on every later prediction. The gate slews the mover toward the command's ABSOLUTE look, so
 * an offset is not what the commands give once the player stops or reverses a turn (the page then corrected for ever
 * over a delayed link). The same law on both ends: the room's mover steps the same gate on the same commands.
 */
export class LookLog {
  private readonly steps: LookStep[] = [];

  /**
   * The step about to be taken for command `seq` on `gate` (recorded before `gate.step`), and `ref`, the mover's facing it
   * steps from (PTT-8: the facing after the tick before, where a move holding the yaw has laid its own).
   */
  record(seq: number, gate: LookGate, cmd: LookCommand, ctx: LookContext, held: boolean, limits: readonly [number, number] | null,
    ref: { yaw: number; pitch: number } | null = null): void {
    const last = this.steps[this.steps.length - 1];
    if (last && seq <= last.seq) this.clear();                     // a new numbering (a new tap): the old steps are another's
    this.steps.push({ seq, before: gate.clone(), cmd: { yaw: cmd.yaw, pitch: cmd.pitch, buttons: cmd.buttons, ...(cmd.view !== undefined ? { view: cmd.view } : {}), ...(cmd.repitch ? { repitch: true as const } : {}) }, ctx, held, limits,
      ref: ref && { yaw: ref.yaw, pitch: ref.pitch } });
    if (this.steps.length > LOOK_LOG_STEPS) this.steps.shift();
  }

  clear(): void {
    this.steps.length = 0;
  }

  /**
   * PAR-37 (research 251 section 9): the gate as it stood after command `seq` and where the mover faced then -- the next
   * step's `before` and `ref`, as a facing's replay (`replay`) left them -- or null when that step is not recorded or kept
   * no facing. The page's run of its commands again under a victory dance starts from it (`./walk` `WalkMode`).
   */
  after(seq: number): { gate: LookGate; ref: { yaw: number; pitch: number } } | null {
    const s = this.steps.find((x) => x.seq === seq + 1);
    return s && s.ref ? { gate: s.before.clone(), ref: { yaw: s.ref.yaw, pitch: s.ref.pitch } } : null;
  }

  /** PAR-37: the steps after command `seq` dropped (they are recorded again, run under the dance). */
  truncate(seq: number): void {
    while (this.steps.length && this.steps[this.steps.length - 1]!.seq > seq) this.steps.pop();
  }

  /**
   * The steps after `ack` replayed from `facing` (the room's, after `ack`): the gate and the facing they end on, and the
   * facing after each replayed command (by seq). Null when `ack`'s own step is not in the record (too old, or a command
   * the gate never stepped: a dead body's). `current` is the live gate, kept when no step follows `ack`. The record's
   * later steps take the replayed gates, so a later correction replays from the corrected trajectory.
   *
   * PTT-8 (LATER 16, NET-WIRE's landing review F3; research 224 §4): each step starts where the mover stood after the
   * tick before, as the walk's own tick does (`WalkMode.frame`'s `tickRef`) -- not on the last step's output. Where the
   * record holds the mover's facing (`record`'s `ref`, and `now`, the mover's facing after the newest tick), a tick that
   * laid its own yaw or pitch over the gate's (a move holding the yaw: a ladder, the 180, `TraversalHooks.yaw`; and its
   * first tick, where the gate stepped unheld and the move then laid its yaw) shows as a mover's facing after it that
   * differs from the gate's output as recorded: that facing -- the move's, where the walk's mover stood -- is the next
   * step's start and the command's replayed facing. Every other tick left the mover on the gate's output, so the
   * replayed output is both.
   * A record with no facing (a `MoverSim` page's, the client's shadow) chains from the output, as before.
   */
  replay(ack: number, facing: { yaw: number; pitch: number }, current: LookGate, now: { yaw: number; pitch: number } | null = null): { gate: LookGate; ref: { yaw: number; pitch: number }; facings: Map<number, [number, number]> } | null {
    const at = this.steps.findIndex((s) => s.seq === ack);
    if (at < 0) return null;
    const facings = new Map<number, [number, number]>();
    let ref = { yaw: facing.yaw, pitch: facing.pitch };
    if (at === this.steps.length - 1) return { gate: current, ref, facings };
    const gate = this.steps[at + 1]!.before.clone();
    for (let k = at + 1; k < this.steps.length; k++) {
      const s = this.steps[k]!;
      // The step as it was taken (before this replay rewrites it): its output, to tell a tick that laid its own facing.
      const was = s.ref ? s.before.clone().step(s.ref, s.cmd, s.ctx, s.held, s.limits) : null;
      const after = k + 1 < this.steps.length ? this.steps[k + 1]!.ref : now;
      s.before = gate.clone();
      if (s.ref) s.ref = { yaw: ref.yaw, pitch: ref.pitch };
      const looked = gate.step(ref, s.cmd, s.ctx, s.held, s.limits);
      ref = was && after
        ? { yaw: after.yaw === was.yaw ? looked.yaw : after.yaw, pitch: after.pitch === was.pitch ? looked.pitch : after.pitch }
        : { yaw: looked.yaw, pitch: looked.pitch };
      facings.set(s.seq, [ref.yaw, ref.pitch]);
    }
    return { gate, ref, facings };
  }
}
