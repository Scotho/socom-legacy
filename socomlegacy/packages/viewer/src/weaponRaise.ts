/**
 * The rifle raised to fire and lowered after (the WEAPON workstream; the owner's playtest: "shooting should engage a
 * second animation where the rifle goes up"). A port of three pieces of `socom2_game.elf`, each cited by address:
 *
 * 1. **The envelope** at `seal+0x1160` (four floats: `in`, `hold`, `out`, `remaining`):
 *    `FUN_00286d90` 0x286d90 starts it (`remaining = in + hold + out`), `FUN_00286d40` 0x286d40 runs it down by the
 *    tick, `FUN_00286d70` 0x286d70 clears it, `FUN_00286c90` 0x286c90 reads its linear weight -- rising over the first
 *    `in` seconds, 1 through `hold`, falling over the last `out` -- and `FUN_00286b80` 0x286b80 the same weight eased
 *    (`2s^2` to the half, its mirror after: the node blend's ease, `animator.ts` `blendWeight`).
 * 2. **The raise/lower state** at `seal+0xf74` (1 up, 2 down, bit 0x10 moving): `FUN_005dfe30` 0x5dfe30 asks for a
 *    state, `FUN_005dfc80` 0x5dfc80 runs it each tick, `FUN_005dffc0` 0x5dffc0 sets the rifle's times into
 *    `seal+0xee4..0xef0`: **in 0.1 s** (`0x3dcccccd`), **hold 100000 s** (`0x47c35000`, "until lowered"),
 *    **out 0.5 s** (`0x3f000000`), and their sum `0x47c3504d`.
 * 3. **The player's trigger** (`FUN_00594cf0` 0x594cf0, decomp lines 453577-453650, the player control): the fire
 *    button's edge state at `ctrl+0x118` (0 idle, 2 pressed, 1 held, 3 released); pressed or held asks for the rifle
 *    up; every edge resets the countdown at `ctrl+0x234` to `ctrl+0x22c` + `ctrl+0x230` x rand, which the controller's
 *    constructor (`FUN_00598280` 0x598280, lines 454808-454809) sets to **5.0 s** and **0**; idle, the countdown
 *    runs, and when it has run out the rifle is asked down. While the body's perception has an enemy marked
 *    (`ctrl+0xc0 > 0`, D:L453088-453092), or the inventory's `FUN_005be6c0` && !`FUN_005b90f0` (a scope), the rifle is
 *    kept up and the countdown reset (ENEMY-RAISE ER-1, below).
 *
 * The weight is what `CZSealBody_Tick_0` (0x57a330, decomp lines 438828-438860) blends the clips' **Fire** versions
 * in with (`FUN_0028bdd0(weight, ...)`, the version looked up by `FUN_0058c970` → `FUN_005e1a10` from the table
 * `FUN_005e0690` fills at lines 494790-494801): see `./weaponPose`.
 *
 * ENEMY-RAISE ER-1 (the owner's word, 2026-11-09; research 321 s4.1.1 point 7 and s7.7; reading, reviewed):
 * `ctrl+0xc0` is the count of enemies the body's own perception has marked -- `FUN_005c9b30` (the controller's slot +0x3c
 * `FUN_005970b0`, D:L454091-454095) zeroes it (D:L482090) and adds one for each record whose target shares no team bit with
 * the body (D:L482112), is active (D:L482115), of a counted kind (D:L482116-482129) and marked (`+0x2c` bit 0x200,
 * D:L482131-482132): the mark that turns the reticle red (`./reticle` `Perception`, `enemyCount`). The idle trigger asks
 * the rifle UP while it is over 0 and the 5.0 s countdown re-arms; once 0 the countdown runs (D:L453568-453601). The page
 * feeds it as `RaiseInput.enemies` (`./matchFirearm`). Was: `AIM_HOLDS_RAISE`, `ctrl+0xc0` read as the viewer's aim lane
 * ("not named"), so the rifle never rose by itself. While `DAT_003df1b0` is 0 the player control returns at once
 * (D:L453067-453070): no request, no countdown, no edge, and the raise tick does not run (D:L418526-418531, D:L418611)
 * -- `RaiseInput.gated` (`RAISE_GATE_READING`).
 *
 * What is the viewer's and not the game's, by name:
 * - The capability bit `seal+0x258` bit 0 and the item test `item+0x7c != 0xbe` that gate the raise
 *   (`FUN_005dfe30`) are taken as passed: the SEAL holds a rifle (`RAISE_CAPABILITY_GATE_READING`).
 * - The countdown's "never" sentinel `DAT_0065a858` is not on hand; the countdown here always runs.
 * - The player control's other exits before the raise tail -- the mode word, `FUN_005966a0`, r0004's online freeze --
 *   are not modelled: the port raises anyway (`RAISE_TAIL_EXITS_READING`).
 *
 * NU-8a, research 326 §6 B1 (D1, D2, D3; reading, pending review): the same controller hears the hand's item and the
 * throw (`THROW_RIFLE_RAISE_READING`). A hand grenade up -- the hand's class 'y' (`FUN_005c8040`, D:L453568) -- turns the
 * idle trigger's countdown into a lower at once (D:L453598-453600); the wind-up's press resets the countdown and asks
 * nothing (D:L453624-453660), nor does the wind-up while held (D:L453507-453517); the release asks the rifle up
 * (D:L453520) and moves the edge as a press (D:L453521-453535), after which the plain branch runs under the throw (the
 * gate `FUN_0059d830`, D:L457352-457362): the edge 2 -> 3 -> 0 and, with a grenade left, the lower two updates after the
 * release. A placing's trigger is the firearm's (D:L453633-453634). The feed -- the hold's start, the hand -- is
 * `RaiseFeed`.
 *
 * ENEMY-RAISE ER-2 (protocol 14; reading, reviewed): another console's copy runs no player control. The owner packs
 * its own body's state (`FUN_005e0010` D:L494306-494309: `body+0xf74 & 0xef`, 1 up or 2 down) into the player record's
 * byte +0x7e every frame (`FUN_002bd640` D:L161978, under the multiplayer flag D:L161921), and the receiver's
 * `FUN_002be150` replays it on the copy as a request, `FUN_005dfe30(copy, byte)` (D:L162310-162312), when that field
 * arrives; the copy's controller (table 0x669590, `FUN_00599690` D:L455432-455437) counts nothing, and its body
 * runner `FUN_005dfc80` runs the envelope. Here the wire's `BodyFlag.Raised` is `RaiseInput.raised`: each game frame
 * the copy requests it (a repeat is a no-op, D:L494244) and runs the raise tick -- no trigger edge, no countdown, no
 * hand inferred.
 */

import {
  eeAdd as fadd, eeSub as fsub, f32, fdiv, fmul, GAME_FRAME_DT, GameFrameAccumulator, itemClass,
} from '@s2u/scene';
import { holdFamily, type HoldClip, type PlaySnapshot } from './mover';

/*
 * LATER 185, LATER 1857 phase 1: the EE's float32 steps are `@s2u/scene`'s `eeFloat.ts` (`f32` toward zero,
 * `EE_FPU_ROUNDING_READING`; `fadd` / `fsub` its no-guard `eeAdd` / `eeSub`, `EE_ADD_SUB_NO_GUARD_READING`) -- the game
 * page's modules import no `@s2u/ui`. LATER 1806's `fsubOnGrid` (the envelope's tick: measured, 4 ulps a 1/30 s tick at
 * 100000.59375, 8 a double tick) is `eeSub` with its `b >= a -> 0` clamp kept at its call site, `run`; the lowering's
 * (under 0.5 s) runs through it unmeasured, an extrapolation. The alias makes every add / sub here no-guard, not only
 * `run`'s (LATER 1857 review F2): `easeF32`'s two `fsub`s, `Envelope.total` (two `fadd`s), `Envelope.linear`'s `fadd`
 * and `fsub`, and the raise tick's (`WeaponRaise.run`, `FUN_005dfc80`) `fsub` and two `fadd`s -- a reading carried past
 * 1806's one binade, unmeasured; `easeF32` now differs by one ulp from the former exact-then-chop result for most `s`
 * in (0.5, 1).
 */

/** `FUN_005dffc0` 0x5dffc0: the rifle's raise envelope, seconds (in, hold -- "until lowered" -- and out). */
export const RAISE_TIMES = { in: 0.1, hold: 100000, out: 0.5 } as const;
/**
 * LATER 180 (research 215 s8.3, s8.4; reading, pending review): the mount leaves the raise's state and envelope as they
 * were and changes the times only (the take-up, D:L412218 -> `FUN_005c4b10`); whether the mount or the release also asks
 * a lower (`FUN_005dfe30`'s fifteen callers unread, among them `FUN_0055d120` D:L424606/424611, `FUN_0054a3d0` D:L414382)
 * and whether `FUN_005c8a20`'s callers (D:L474129, D:L475980, D:L476031) ever give a held turret the firearm's times are
 * unread. Settles: those callers read, or a capture of a mount from a raised rifle (its first pull's frame).
 */
export const MOUNT_RAISE_READING = 'the times only' as const;
/** LATER 180: the raise's times for the slot in the hand (`seal+0xee4..0xeec`). */
export interface RaiseTimes { readonly in: number; readonly hold: number; readonly out: number }
/**
 * LATER 180 (research 215 s8.3): every class but a firearm's -- a turret's slot while mounted among them -- takes zero
 * times at the kit's take-up (`FUN_005dfff0` D:L494293-494300, from `FUN_005c4b10` D:L478849-478857; the mount's take-up
 * D:L412218): a lower ends at once and a raise parks the envelope at 0.
 */
export const ZERO_RAISE_TIMES: RaiseTimes = { in: 0, hold: 0, out: 0 };
/**
 * `FUN_00598280` 0x598280 (lines 454808-454809): how long the rifle stays up after the trigger was last down,
 * seconds, and the random extra (none).
 */
export const LOWER_DELAY = { base: 5, random: 0 } as const;
/**
 * LATER 185 (research 215 s8.4; reading, pending review; was LATER 180's "the page's step, in doubles"): the raise steps
 * once a game frame, in float32 toward zero, as the original's. The controller's tick (`FUN_00594cf0`, slot +0xc of the
 * table 0x6694b0, D:L418526) and the raise tick (`FUN_005dfc80` D:L494182-494231, D:L418611, the frame's dt in `$f12`,
 * ELF 0x55241c-0x552420) run once a game frame in `FUN_00551ec0`, before the kit's fire check (`entity_post_tick`,
 * D:L417907; research 230 s5.2.3); the envelope's arithmetic is single precision (`FUN_00286d90` D:L130883,
 * `FUN_00286d40` D:L130853, `FUN_00286c90` D:L130826-130835, `FUN_00286b80` D:L130786-130809, `FUN_005dfe30`
 * D:L494247-494269, `FUN_005dfc80` D:L494213), each step rounded toward zero (`EE_FPU_ROUNDING_READING`). From a cleared
 * envelope the first round leaves `RAISE_REFUSAL_FRAMES` game frames after the press's (5/128 s a tick from 100000.59375;
 * 3 frames to nearest), from a partly lowered one on the press's (the tick's snap to the hold, D:L494213-494216). The
 * port's, named: the game frames are a `GameFrameAccumulator`'s (PF.R8) fed the page's clamped step, its phase the
 * raise's own from its construction or `reset`; a page frame's trigger, release and real seconds go to the next game
 * frame to end (a press between two game frames is the next one's, a tap shorter than a game frame kept -- so at a 30 Hz
 * page a press on the first page frame after the construction or `reset` (a new map, a respawn: `play.ts`) waits one
 * page frame, the first game frame not yet ended, the fresh spawn's first pull the capture below measures); the frame's
 * dt is `GAME_FRAME_DT` to single precision (its last bit, the timer's product's rounding, unread -- the counts here do
 * not turn on it). Settles: a capture of the press and the round's frame (a fresh spawn's first pull), which also
 * settles the rounding. LATER 1806 (MEASURED on PCSX2, r0004: RIFLE-RANGE-F-RAISE-POSE-r0004 v2, six trials; with
 * atlas-parity's read later1485-fire-blend-raise.md, D4:L479363-479393): the envelope's word from a raise's start goes
 * 0x47c3504c, 0x47c35048, 0x47c35044, 0x47c35040 -- exactly 4 ulps a 1/30 s tick, 8 a double tick: the tick is cut to
 * the time left's grid and then taken off (`eeSub`, 1806's `fsubOnGrid`), not taken off exactly and rounded (5 ulps). The weight is
 * 0.1953, 0.7188, 1 (the capture's bones 0.195, then 0.717-0.720), where the exact subtraction gave 0.3052, 0.9043.
 */
export const RAISE_ENVELOPE_STEP_READING = 'once a game frame, in float32; the tick cut to the time left\'s grid (measured)' as const;
/** LATER 180: the original's game frames from the press's to the first round from a cleared envelope (chop; 3 to nearest). */
export const RAISE_REFUSAL_FRAMES = 2;
/** LATER 185: the raise tick's dt, `GAME_FRAME_DT` in single precision (`RAISE_ENVELOPE_STEP_READING`). */
const RAISE_TICK_DT = f32(GAME_FRAME_DT);
/** LATER 185: `FUN_005dfe30`'s lower cap, the float `0.99` (D:L494251-494252; its word taken as the literal's nearest, unread). */
const F_099 = Math.fround(0.99);

/**
 * ENEMY-RAISE ER-1 (research 321 s7.7, SCOPE.md U16; reading, pending review): what stands for `DAT_003df1b0` == 0, the
 * gate under which `FUN_00594cf0` returns before the trigger and the raise (D:L453067-453070) and `FUN_005970b0` skips the
 * count (D:L454091-454095) -- `RaiseInput.gated`: no request, no countdown, no edge, and the envelope holds -- the raise
 * tick `FUN_005dfc80` runs only under `+0x417` bit 6 (D:L418531, D:L418611), the controller's tick's answer
 * (D:L418526-418527), 0 on the gated path (D:L453069, D:L453735; the second reader's finding, 2026-11-10; reading,
 * pending review; was: the envelope still ran). The byte's
 * one writer is `FUN_00598840` (D:L454841), from `FUN_00228ee0` / `FUN_00229520` (D:L78454, D:L78609; a scripted camera
 * taking the player's control, research 85) and the script op `FUN_005cf800` (D:L485157); which screens reach them is
 * unread. The page feeds it from its round screens (`./matchFirearm` `screens`, OBF-31: only MPExitState is ticked under
 * them, so the player control does not run). The page's count is computed fresh each frame, so no stale count crosses
 * the gate; the original's one stale read at the reopen (U3, one frame at most) is not modelled. Settles: those callers
 * read, or a capture of `0x40a378` (r0004) with the raise state through a menu and the round screens (SCOPE.md s2.1 run 10).
 * RAISE-1577 part 2 (LATER 1577; captures IQ-RAISEGATE-r0004 and IQ-R1RAISE-PC2, r0004): under the ROUND-START screen
 * ("STARTING ROUND n OF m") the original gates neither the raise nor the trigger -- R1 held from the body's first frame
 * raises the next frame and fires (observed in the capture at the round start; the port's match is a reading, pinned
 * by `test/raiseRoundStartScreen.test.ts`) -- and the page's round screens are the round-END ones
 * only (`NetPage.screenUp`: ROUND COMPLETE, FINAL ROUND, GAME COMPLETE, cleared by the room's `roundStart`), so the
 * round start was never gated here (`test/raiseRoundStartScreen.test.ts`). Still a reading: (1) the round-end screens'
 * gate, which the capture did not cover (nor R1 held across a round's end into the next start); (2) the address --
 * `0x40a378` stayed 1 in every phase captured on r0004 (mid-round, the pause menu, round ends, game end, lobby, READY,
 * briefing and load, three round starts), so it is the wrong byte or no screen captured clears it; the boot front end
 * not covered. The pause menu is its own case, not built here: there the original lowers the rifle with R1 held and a
 * held level re-raises it on resume with no new press; the port's START menu takes the pad (`./main` `startMenu.pad`)
 * and does not feed this gate -- whether the page lowers under it is not checked here.
 */
export const RAISE_GATE_READING = "the page's round screens; the original's screens unread" as const;

/**
 * ENEMY-RAISE ER-1, the review's F1 (research 321 s7.7, SCOPE.md U6 and U13; reading, pending review): the player
 * control's other ways out before the idle raise tail (D:L453568-453601), which the port does not model -- so in each
 * case **the port raises anyway** where the original would not ask:
 * - `modeWord`: the mode word `DAT_0043668c + 4` at 1 or 2 (D:L453064) takes the branch that skips the control and the
 *   count's gate test; what the modes are is unread;
 * - `exit005966a0`: `FUN_005966a0` answering non-zero (D:L453172) returns before the tail; the function is unread;
 * - `r0004Freeze`: r0004 only, online only -- the call at 0x59aa28 to 0x32a220 with the network block 0x45d480 answers 0
 *   while net+0x10e is 0 or net+0x100 < net+0x108 (signed), and on 0 the control freezes before the tail (r0001's
 *   session-lost byte `DAT_0045a1ca`, D:L453125-453145); what net+0x100 and net+0x108 hold is unread (SCOPE.md U13,
 *   `R0004_ONLINE_FREEZE`).
 * Settles: `FUN_005966a0` and the mode word read; a writer scan of r0004's net+0x100 / +0x108 / +0x10e, or the scope's
 * capture run 11 (0x45d580, 0x45d588, 0x45d58e through a round start, a respawn and a round).
 */
export const RAISE_TAIL_EXITS_READING = {
  modeWord: 'DAT_0043668c+4 at 1 or 2 (D:L453064): not modelled, the port raises',
  exit005966a0: 'FUN_005966a0 answers non-zero (D:L453172): not modelled, the port raises',
  r0004Freeze: 'online, net+0x10e == 0 or net+0x100 < net+0x108 (0x32a220): not modelled, the port raises',
} as const;

/**
 * NU-8a, research 326 §6 B1 and §7 (reading, pending review): the rifle through a throw. A hand grenade up with the
 * trigger idle asks it down at once, the countdown skipped (`FUN_00594cf0` D:L453568, D:L453598-453600); the release asks
 * it up (`FUN_005dfe30(body, 1)` D:L453520, the `+0x258` bit-0 gate D:L494258 taken as passed, the envelope in 0.1 s
 * D:L494259-494265) and, with a grenade left, the second update after it asks it down again under the clip -- the gate
 * `FUN_0059d830` answering 0 under a throw (D:L457352-457362) skips the wind-up block (D:L453478-453541), the plain
 * branch's edge goes 2 -> 3 -> 0 (D:L453546-453556) and its state 0 lowers for the class 'y' (D:L453598-453600); the
 * after-pop call (D:L453488) is then a no-op (D:L494244) for a rifle already down -- POP-EDGE-REMAP (2026-11-13; the
 * review's F1): not for one up at the pop (the slot's last grenade, or the edge 1 held under the clip with one left),
 * which it lowers, the re-armed press then asking nothing (D:L453637). The pistol hand: its standing throw plays the
 * rifle's `Throw grenade` (LATER 1442), and its peek tosses (`Pistol peek right toss`, `Pistol peek left toss`), in
 * neither r0001 list (D:L457352-457355, D:L462579-462582), are in r0004's gate -- CanStartThrow 0x005a3350 asks
 * IsThrowing(actor, 0) (0x005ad9f0), which holds them (B2-19 = LATER 1484, `throwReleaseOf`): every throw rides the
 * chain above. *Was (r0001): the pistol peek tosses lowered by the bit-7 branch on the next update (D:L453484-453489).*
 * A placing's press raises it as the firearm's trigger does (D:L453633-453634). Settles: research 326's capture NU8-1.
 */
export const THROW_RIFLE_RAISE_READING = 'down at a take-up; up at a release, down two updates on with one left' as const;

/**
 * RAISE-HELD-FIRE (m02d; research 326 §7; reading, reviewed): the trigger with a hand grenade up. The controller's
 * trigger is the pad's level whatever is in the hand (`FUN_00594cf0` D:L453543-453567) and the slot change leaves it
 * (`FUN_005c4b10`; research 211 §10), so a trigger held from before the take-up stays at edge 1, whose call
 * `FUN_005dfe30(body)` (D:L453612-453613) asks the rifle UP every update, the countdown reset: the decompiler drops the
 * call's second argument, read off `socom2_game.elf` -- `addiu $a1, $zero, 1` at 0x596128 (the delay slot of the edge-3
 * test), the edge-1 test `beq $v1, $a1` at 0x59612c on that register, and the call at 0x596298 (its delay slot
 * `$a0 = $s2`) with `$a1` untouched between: 1, up. A fresh press with a hand grenade up (edge 2; the class 'y' with a round
 * left, `FUN_005bdb00` D:L474543) is the wind-up's: the countdown reset, no request, the edge moved 2 -> 3 -> 0
 * (D:L453624-453660) -- so a press under the throw's clip, where the port's wind-up does not start, asks nothing either.
 * Let go, the edge 3 resets the countdown (D:L453603-453610) and the edge 0 lowers at once (D:L453598-453600). The feed
 * hears the firearm's held trigger owed back under the item (`./matchFirearm` `triggerOwed`). Settles: a capture -- the
 * fire held, L2 to an M67, the raise state `actor+0xf74` per frame.
 */
export const HELD_TRIGGER_ITEM_RAISE_READING = 'up while held from before the take-up; a press with a grenade up asks nothing' as const;

/**
 * GRENADE-LOWERS part 1 (the owner's rule, his words in seat-movement's brief for v0.4.32: "this is one of our highest
 * priorities, yes, a grenade in hand puts the rifle down, preferably as it matches the original on r0004, but it needs
 * to make it in even if our readings are wrong"). The original's part, a capture: PC 2's GRENADE-LOWER-r0004 select legs
 * (r0004) -- on the frame a hand grenade is selected the weapon state +0xf74 goes 1 -> 2 and the envelope
 * +0x1160..+0x116c to 0 on that same frame, the held item still the rifle; no envelope follows while it is held (0 to
 * 4.5 s), no lower clip -- and PC 2's L1578-PROBE-WEAPONS (items 121 / 126 cannot be raised, +0x1160 0); L1526's reading
 * of SetWeaponState `FUN_005e7600` zeroing the raise at the selection. The owner's part: the same down state held
 * whatever the trigger does with the grenade up -- the edge 1 of a trigger held through the take-up asks it up by
 * `HELD_TRIGGER_ITEM_RAISE_READING`, which no capture has met with the grenade up. A throw's release and its bit-7 chain
 * to the pop (NU-8a, research 326 s7.2, measured) are left as they were. The page's own body only (`RaiseInput.lowered`,
 * fed by `RaiseFeed` from the kit's hand, a grenade held with a round in the slot -- not an empty slot, whose press asks up
 * as the firearm's, B-01 D1); a copy takes its owner's state off the wire (ER-2).
 */
export const GRENADE_LOWERS_OWNER = 'a hand grenade selected holds the rifle down, the trigger held or not' as const;

/**
 * RAISE-HELD-FIRE (m02d; research 326 §7; reading, reviewed): the raise request's capability gate. `FUN_005dfe30`
 * tests the body's `+0x258` bit 0 before it stores the UP state (D:L494258-494259; r0004's at 0x5e7690-0x5e7698): the
 * port's `WeaponRaise.request` takes it as passed -- every UP request, the held trigger's among them, goes through that
 * one door, so the gate goes there once built. Its three clears found are wall and weapon-line checks (`FUN_00549c30`
 * D:L414153, `FUN_00549f30` D:L414275, D:L465223; `SWAP_RUN_FIRE_READING`); who sets it (r0004's U8) is unread. Settles:
 * the bit's writers read, or a capture with `actor+0x258` per frame.
 */
export const RAISE_CAPABILITY_GATE_READING = 'taken as passed' as const;

/**
 * NU-8a (research 326 §1.6, §7; a reading): the slot's last grenade. The firearm comes back at the launch (`FUN_005c4b10`
 * D:L477135-477136), so the class is no longer 'y' and the plain branch runs the firearm's own countdown -- reset at the
 * release's edge-3 update (D:L453603-453610) and asking up while it runs (D:L453572-453584) -- against the pop's
 * one-frame lower (`FUN_005dfe30(body, 2)` D:L453488) and the raise tick's re-request (`FUN_005dfc80`
 * D:L494190-494201). LATER 792 item 1 (2026-11-13; reading, pending review): the lower is reached -- capture GR-1 read
 * the held edge 3 at the last grenade's pop (research 326 §7.2, 3/3), the remap of the same branch (D:L453490-453500),
 * so `FUN_0059d830` answers after the pop -- and the port runs that branch at a gated pop (`WeaponRaise`'s bit 7): down
 * for the pop's update, up again on the next under the countdown or a held trigger (D:L453572-453584,
 * D:L453633-453634). Was: `'the countdown'`, no dip at the pop (the branch's reach unread). Settles: the raise state
 * `actor+0xf74` per frame through a last grenade's pop (capture NU8-1's last-grenade throws). B-01 D1 (2026-11-24;
 * research 321 s7.10): the firearm comes back at the launch only by the Action shortcut's `+0x828` return (D:L477135; the
 * withdrawal of 2026-11-22, research 321 s3.4); a manually selected slot stays in the hand empty (research 361 s2,
 * `EMPTY_SLOT_KEEPS_ITEM_READING`), its class 0x79, so the idle branch keeps the countdown frozen and lowers until the
 * firearm is taken back, and the countdown named here runs from that return.
 * EMPTY-GRENADE-RAISE (3d40d9080d, 2026-11-24; re-read at the source by lane-l2188, 2026-12-14; reading, pending
 * review): the value re-filed on that premise -- the launch's return (`FUN_005c1970` D:L477135-477141) runs only under
 * the `+0x828` marker, set only by the Action button's use (`FUN_005c0020` D:L475979; its callers pass the plant item
 * types 0x9a, 0x97, 0x98, D:L451514, D:L452055, D:L452208), which manual selection (`FUN_005c4b10`, the index stored
 * D:L478842) does not write (research 361 s2; `+0x824` still the grenade's and `+0x828` -1 at count 0, measured,
 * research 326 s7.3), so the class stays 'y' and the last grenade's throw is the others' (`THROW_RIFLE_RAISE_READING`: down two
 * updates after the release), the rifle down after it (`EMPTY_GRENADE_RAISE_READING`); the held press's chain through
 * the pop (1, 3, 2, 1) is unchanged. The countdown above still runs where the hand does go back to the firearm: for a
 * hand grenade, a swap (the `+0x828` return is the plants'); in the port also a kit with no slot rings
 * (`./grenadeCore` `finishThrow`). Was: `"the countdown, the pop's one-update lower"`.
 */
export const THROW_LAST_GRENADE_RAISE_READING = "the slot stays 'y': as with one left; the countdown only where the firearm comes back" as const;

/**
 * EMPTY-GRENADE-RAISE (3d40d9080d, a player report, 2026-11-24: no rifle up with a hand grenade out, with grenades left
 * or none; reading, pending review -- written on a host with no decompilation, its cites re-read at the source by
 * lane-l2188, 2026-12-14, r0001 and r0004 agreeing): a hand grenade's slot with none left. It stays the selected slot
 * (research 361 s2: `FUN_005c4b10` stores the index, D:L478842, and writes no `+0x828`; `FUN_005bdc30` D:L474606-474659
 * has no ammunition test for hand grenades, the note's; research 326 s7.3 measured `+0x824` 4 at count 0, 3/3;
 * `EMPTY_SLOT_KEEPS_ITEM_READING`), and the controller's idle branch reads that slot's class alone -- `FUN_005c8040`
 * (`CZKit::GetCurItemIDType`, D:L480684-480696: the selected slot's item pointer and its type, no count; r0004
 * `FUN_005cf750` D4:L522772-522783), called by the controller `FUN_00594cf0` at D:L453568 (D4:L494511) -- and tests
 * nothing else at the edge 0: 'y' asks the
 * rifle down (D:L453597-453600; D4:L494540-494543) over the marked-enemy and scope want (D:L453087-453092), the countdown
 * skipped, frozen; not 'y' runs it (D:L453571-453595). So the lower holds with none left, an enemy marked or not. The
 * count is the press's alone: `FUN_005bdb00` (`CZKit::CurItemHasAmmo`, D:L474541-474549 -> `FUN_005bda70`
 * D:L474517-474538, any of the slot's magazines above 0; r0004 `FUN_005c46b0`) at D:L453633 (D4:L494576) finding none,
 * there is no wind-up and no remap -- the edge stays 2, then 1, each asking the rifle up (D:L453633-453634,
 * D:L453612-453613; D4:L494576-494577, D4:L494555-494556; the edge measured 2 then 1 after the last launch, research
 * 326 s7.2), and let go the edge 3 resets the countdown (D:L453602-453610) and the edge 0 lowers at once. What is read
 * and what is not: the edge 2's up is the export's own (D:L453634); the edge 1's is not -- its call (D:L453613; r0004
 * D4:L494556) shows no second argument in either export, and its 1 is `HELD_TRIGGER_ITEM_RAISE_READING`'s, read off
 * r0001's ELF (0x596128, 0x59612c, 0x596298), not off r0004's: "while held" is only as good as that reading. In code since
 * B-01 D1 (e9370f82a0, the same day, a parallel fix): `RaiseInput.grenadeSelected` (the class) for the edge 0,
 * `RaiseInput.grenade` (the class with a round) for the edge 2's wind-up, fed by `./matchThrow`; the pick's own
 * `grenadeEmpty` field is that pair's difference and was not kept. Was (before B-01 D1): `./matchThrow`'s feed dropped
 * the class with the count, so an empty grenade in the hand ran the firearm's rule -- up on a marked enemy, up 5 s after
 * a press. Settles: a capture -- an empty M67 slot selected by hand, an enemy marked, the raise state `actor+0xf74` per
 * frame, idle and with R1 held and let go.
 */
export const EMPTY_GRENADE_RAISE_READING = "down while idle, as with one left; a press asks up while held, no wind-up" as const;

/**
 * B-01 D1 (research 321 s7.10; reading, pending review; observed in IQ-169, unscored; the D1-specific leg IQ-185
 * (PC 4, B01-RECAP-PC4) owed): the slot emptied by its last throw keeps its item pointer (`kit+0xe4[slot]`) and stays
 * selected (`kit+0x824`), so the hand's class stays 0x79 and the idle branch keeps the countdown frozen (r0004
 * 0x59bbac-0x59bbc4, 0x59be00-0x59be0c) until the firearm is taken back; the
 * countdown `THROW_LAST_GRENADE_RAISE_READING` names then runs from the firearm's return (the Action shortcut's `+0x828`
 * return, D:L477135-477140, or the swap). An r0001 store-and-caller search (seat-shots' second read, not exhaustive)
 * found no remover of the item on the throw path (the add `FUN_005bc410`, the compactor `FUN_005b9a00` from the removers
 * `FUN_005b9bb0` / `FUN_005ba040`, the whole-kit clear `FUN_005c8190`; `FUN_00545ee0` not read whole); research 361 s2
 * agrees; none of it re-read at r0004. A capture observation, not a code reading (IQ-169, B01-SWAP-PC2: a capture
 * of the original and a page run on one script, unscored): slot 4's item 123 (the Mk141, class 0x79) at the same
 * pointer through 6 s of idle with 0 left, and `ctrl+0x234` held at 5.0 (leg A), where the page's ran down. The first
 * round after a grenade -> rifle return was not measured (IQ-169 swapped pistol -> rifle): owed to IQ-185 (PC 4).
 */
export const EMPTY_SLOT_KEEPS_ITEM_READING = 'the empty slot keeps its item' as const;

/**
 * LATER 655 (research 321 s3.4, "The first round after a grenade's return"; reading, pending review): the read accounts for
 * the first round after the rifle's return as the raise alone -- the grenade's take-up gave zero times (`FUN_005c4b10`
 * D:L478849-478853), its lower cleared the envelope (`FUN_005dfe30` D:L494249-494256), the return plays no swap
 * (`FUN_005c50b0` D:L479006-479010) -- so a press on a cleared rifle fires `RAISE_REFUSAL_FRAMES` game frames after its
 * own (`FUN_005c0ae0` D:L476423-476438). ac's first-shot capture (`w100-t1..3`, walking, the press 0.1 s after the
 * return) has the round at +0.333 s, about 0.23 s after the press, where the read gives about 0.07-0.1 s (plus the
 * capture's own input lag, about 0.05 s on its no-swap run): about three game frames the read does not explain. The
 * port takes the read. Settles: capture Part E (segment-body sb2), the press's frame against the round's with the raise
 * state `actor+0xf74` and envelope `actor+0x1160..0x116c` per frame.
 */
export const SWAP_FIRST_ROUND_WAIT_READING = 'the raise from a cleared envelope alone' as const;

/**
 * LATER 656 (research 321 s3.4; reading, pending review): ac's capture (`s100`, `s800`, `shold`, `sjog85`) shows no round
 * while running after a grenade's swap, the trigger held 2 s, where a run with no swap fires about 0.15 s after the
 * press. Nothing read on the swap's path holds the rifle after the return: no pending bit or clip (`FUN_005c50b0`
 * D:L479006-479010, `FUN_005a7980` D:L462473-462507), the raise from a cleared envelope as without a swap (`FUN_005dfe30`
 * D:L494258-494265). The fire gate's `FUN_005a7de0(actor, 1, 1)` (D:L476442) reads state the swap may leave behind, unread
 * after a return -- the candidates: a stale upper-body overlay at `actor+0x1e4` (D:L462681; the review's best guess), the
 * top action at `+0x1c0` and its `NoFire` window (D:L462620-462675, D:L462698-462706), `+0xeac` (D:L462682) and `+0x1060`
 * bit 4 (D:L462683). The raise's gate `actor+0x258` bit 0 (D:L494258) is unlikely: its three clears found (`FUN_00549c30`
 * D:L414153, `FUN_00549f30` D:L414275, D:L465223) are all wall and weapon-line checks. The port fires as it does with no
 * swap: no refusal is built on an unread mechanism. Settles: capture Part E's running trials with those words per frame.
 */
export const SWAP_RUN_FIRE_READING = 'fires as with no swap' as const;

/**
 * NU-8a (research 326 §3; *inference*): C4's plant (`FUN_00592d50` -> `FUN_005c0020(.., 0x97)`) and the bomb's plant and
 * drop (`FUN_005920c0`, `FUN_0059ddb0`) are the Action button's, not the trigger's: the trigger branch that raises the
 * rifle (D:L453633-453634) is not on their path, so they ask no raise. The Action handler (D:L452030-452055) was not
 * searched whole for `FUN_005dfe30`. Settles: that handler read whole, or capture NU8-3 (C4 placed).
 */
export const ACTION_PLANT_RAISE_READING = 'none' as const;

/**
 * ENEMY-RAISE ER-2 (protocol 14; reading, reviewed): **retired for a live copy**, which takes its owner's raise
 * state off the wire (`RaiseInput.raised`, `BodyFlag.Raised`; the take-up's lower D2, a placing's raise D3 and the cases
 * F3 (a)-(c) below each now follow the owner's own state). Kept only for a body with no raise field -- a replay recorded
 * before protocol 14 (`../remotePlayers` `setRaiseField`) -- as it was:
 * NU-8a (research 326 §4; the port's own): another console's copy raises its rifle from the owner's raise state (SealObject
 * byte 0x7e, `FUN_005e0010` -> `FUN_005dfe30` D:L162310-162311; research 193 §4.1), which the port's wire did not carry
 * before protocol 14, nor a grenade in the hand: the room's item is the launcher or the firearm (`room.ts` `bodyOf`, `p.held ?? p.loadout`).
 * So a copy's hand is taken as a hand grenade's from a throw's hold start (the release) until its replicated trigger --
 * the firearm's alone (`netPage.ts` `walk.setTrigger`) -- or its firearm changes. Its take-up, its wind-up and a placing's
 * press are not on the wire: a copy's rifle is not lowered at a take-up (D2) and not raised at a placing (D3), whose hold
 * code is the bomb's plant's too. And where the owner's rifle comes up with no trigger (the review's F3), the copy's stays
 * at 0: (a) the slot's last grenade -- *re-filed 2026-11-24 (`THROW_LAST_GRENADE_RAISE_READING`, research 326 s7's row):
 * no longer such a case for a slot selected by hand: its class stays 'y' after the last launch, so the own body is
 * down at the pop, as the copy (`weaponRaise.test.ts`, "the slot's last grenade thrown"); was: "the own body at 1 at
 * the pop under the countdown"*;
 * (b) the firearm taken back after a throw or a wind-up's press -- the countdown their updates reset (D:L453603-453610,
 * D:L453625-453632) is frozen while the class is 'y' (D:L453598) and nothing on the swap path writes `ctrl+0x234`, so the
 * owner's rifle is up for up to 5 s; (c) the firearm taken during the wind-up, the same. All three show on the owner's
 * screen (the shouldered Fire version, the aim's twist). Was: D2 and D3 alone named. Settles: the raise state (or the
 * hand's item) on the wire -- a protocol change, the body flags' bits 16-31 free -- or capture NU8-2.
 */
export const REMOTE_HAND_RAISE_READING = 'a hand grenade from a throw to the next trigger' as const;

/** The node blend's ease: `2s^2` to the half, its mirror after (`FUN_00286b80`'s tail, `blendWeight` in `./animator`). */
export function ease(s: number): number {
  if (s <= 0.5) return s * 2 * s;
  const d = (s - 1) * 2;
  return 1 - d * 0.5 * d;
}

/**
 * LATER 185: `ease` in single precision toward zero, as `FUN_00286b80`'s tail computes it (D:L130804-130810: `(s x 2) x
 * s`; `1 - ((d x 0.5) x d)` with `d = (s - 1) x 2`).
 */
export function easeF32(s: number): number {
  if (s <= 0.5) return fmul(fmul(s, 2), s);
  const d = fmul(fsub(s, 1), 2);
  return fsub(1, fmul(fmul(d, 0.5), d));
}

/**
 * The four-float envelope at `seal+0x1160` (`FUN_00286b80` .. `FUN_00286d90`). LATER 185: four floats, each step
 * rounded toward zero (`RAISE_ENVELOPE_STEP_READING`); the lengths stored as the slot's float words (`Math.fround`:
 * `FUN_005dffc0`'s 0x3dcccccd for 0.1).
 */
export class Envelope {
  in = 0;
  hold = 0;
  out = 0;
  /** Seconds left: the whole length at the start, 0 when spent. */
  remaining = 0;

  /** `(out + in) + hold` in float32 (D:L130786, D:L130826). */
  get total(): number {
    return fadd(fadd(this.out, this.in), this.hold);
  }

  /** `FUN_00286d90`: the three lengths, and the whole of it left (D:L130883: `(out + in) + hold`). */
  start(inS: number, hold: number, out: number): void {
    this.in = Math.fround(inS);
    this.hold = Math.fround(hold);
    this.out = Math.fround(out);
    this.remaining = this.total;
  }

  /** `FUN_00286d70`. */
  clear(): void {
    this.in = this.hold = this.out = this.remaining = 0;
  }

  /**
   * `FUN_00286d40`: `dt` seconds off what is left, not under 0 (D:L130853). LATER 1806: the tick cut to the time left's
   * grid first (`fsub`: `eeSub`, 1806's `fsubOnGrid`), as r0004's words go (0x47c3504c, 48, 44, 40 a 1/30 s tick).
   */
  run(dt: number): number {
    this.remaining = this.remaining > 0 && dt < this.remaining ? Math.max(0, fsub(this.remaining, dt)) : 0;
    return this.remaining;
  }

  /** `FUN_00286c90`: the linear weight (and `remaining` clamped to the whole, as the body stores it back). */
  linear(): number {
    const total = this.total;
    const t = Math.min(this.remaining, total);
    this.remaining = t;
    if (!(t > 0)) return 0;
    if (fadd(this.hold, this.out) < t) return fdiv(fsub(total, t), this.in);
    return t < this.out ? fdiv(t, this.out) : 1;
  }

  /** `FUN_00286b80`: the linear weight, eased (in float32). */
  weight(): number {
    return easeF32(this.linear());
  }
}

/** The state word at `seal+0xf74`: up or down, and whether it is on its way. */
const UP = 1, DOWN = 2, MOVING = 0x10;

/** The trigger's edge state at `ctrl+0x118` (`FUN_00594cf0`): 0 idle, 2 pressed, 1 held, 3 released. */
export type TriggerEdge = 0 | 1 | 2 | 3;

/** `FUN_00594cf0`'s edge table: the next state from the last and whether the button is down now. */
export function nextEdge(last: TriggerEdge, down: boolean): TriggerEdge {
  switch (last) {
    case 3: return down ? 2 : 0;
    case 2: return down ? 1 : 3;
    case 1: return down ? 1 : 3;
    default: return down ? 2 : 0;
  }
}

/** What the rifle is doing, for the hook. */
export interface RaiseStats { weight: number; state: 'up' | 'down'; moving: boolean; countdown: number; edge: TriggerEdge }

/**
 * NU-8a B1: a throw's release, inside the throw gates (`FUN_0059d830` D:L457352-457355 lists its type: the plain branch
 * runs under it, 'gated') or outside them (the bit-7 branch on the next update, 'ungated'). Since B2-19 = LATER 1484
 * (r0004's CanStartThrow asks IsThrowing(actor, 0), which holds the pistol peek tosses; `throwReleaseOf`) no throw hold
 * is outside: 'ungated' is r0001's form for the pistol hand's peek tosses, kept for `WeaponRaise.frame`'s branch and
 * its unit tests, and fed by no hold.
 */
export type ThrowRelease = 'gated' | 'ungated';

/**
 * One frame's input to the raise: the firearm's trigger and the scope (`aiming`), the marked-enemy count and the gate
 * (ER-1), and (NU-8a B1) the hand's item and a throw's release.
 */
export interface RaiseInput {
  trigger: boolean;
  /** A scope up (`FUN_005be6c0` && !`FUN_005b90f0`, D:L453088-453092): the page's `walk.view() === 'scope'`. */
  aiming: boolean;
  /** ER-1: the enemies the body's perception has marked (`ctrl+0xc0`, `FUN_005c9b30` D:L482090-482132); none, 0. */
  enemies?: number;
  /** ER-1: the player control's gate shut (`DAT_003df1b0` 0, D:L453067-453070; `RAISE_GATE_READING`). */
  gated?: boolean;
  /**
   * A hand grenade up with a round left: the hand's class 'y' and the slot's count (`FUN_005bdb00` D:L474541-474549; r0004
   * `CZKit::CurItemHasAmmo` 0x5c46b0 at 0x59bc40-0x59bc50) -- the edge-2 wind-up's test.
   */
  grenade?: boolean;
  /**
   * B-01 D1 (reading, reviewed by two readers; the state observed in IQ-169, unscored; the D1-specific leg IQ-185
   * (PC 4, B01-RECAP-PC4) owed): a hand grenade selected, whatever its count -- the
   * class alone (`FUN_005c8040` D:L480684-480696; r0004 `CZKit::GetCurItemIDType` 0x5cf750, no count read), the idle
   * branch's test (0x59bbac-0x59bbc4, 0x59be00-0x59be0c). Absent, `grenade`'s (a copy's inferred hand).
   * EMPTY-GRENADE-RAISE (`EMPTY_GRENADE_RAISE_READING`): set with `grenade` unset, the slot is empty -- down while idle,
   * and its press no wind-up's.
   */
  grenadeSelected?: boolean;
  /** The throw's wind-up held (`ctrl+0x170` bit 0x40, set by the press D:L453637). */
  windUp?: boolean;
  /** A throw's release this frame (D:L453520), or none. */
  release?: ThrowRelease | null;
  /**
   * LATER 792 item 1: the own throw's clip off the top this frame -- its pop, the update `FUN_0059d830` passes again
   * and `FUN_005a7d10(actor, 0)` finds no throw (D:L453478-453480, D:L453484): a gated release's bit-7 branch runs.
   */
  pop?: boolean;
  /**
   * ER-2: a copy's owner's raise state off the wire (`BodyFlag.Raised`: byte +0x7e, `FUN_002be150` D:L162310-162312) --
   * set, the raise asks it each game frame and runs its envelope, nothing else; absent, the page's own controller (or a
   * pre-14 copy's inference, `REMOTE_HAND_RAISE_READING`) runs.
   */
  raised?: boolean;
  /**
   * GRENADE-LOWERS (`GRENADE_LOWERS_OWNER`; GRENADE-LOWER-r0004): the page's own hand grenade held -- the class 'y' with a
   * round in the slot (`grenade`'s test) -- the state held down and the envelope at 0 each update, outside a throw's
   * release-to-pop chain. Not an empty slot's (the review's F2): its press asks up as the firearm's (B-01 D1, r0004
   * 0x59bc40-0x59bc50), and a trigger held after the last grenade's pop stays the firearm's.
   */
  lowered?: boolean;
}

/** NU-8a B1: what the page's own kit tells the raise each frame (`./matchThrow`), beside the firearm's trigger and aim. */
export interface ItemRaise {
  /** A hand grenade up with one left (class 'y'): the edge-2 wind-up's test. */
  grenade: boolean;
  /**
   * B-01 D1: a hand grenade selected, whatever its count (the class alone): the idle branch's. Absent, `grenade`'s.
   * Set without `grenade`: the empty slot (`EMPTY_GRENADE_RAISE_READING`).
   */
  grenadeSelected?: boolean;
  /** The throw's wind-up held. */
  windUp: boolean;
  /**
   * A placing's or a raised launcher's trigger held (a claymore's or a PMN's; LATER 192: a LAW's or an RPG-7's): the
   * firearm's rule, D:L453633-453634.
   */
  trigger: boolean;
  /**
   * LATER 792 item 1: the throw's clip came off the top since the last read (the kit's pop, `./grenade` `finishThrow`):
   * the update a gated release's bit-7 branch runs on (D:L453484-453501). Absent, none.
   */
  pop?: boolean;
}

/** NU-8a B1: whether an item id is a hand grenade -- class 'y', the ids 121-140 (`itemClass` 'grenade'; research 85 §9.2). */
export function handGrenade(id: number | null | undefined): boolean {
  return id !== null && id !== undefined && itemClass(id) === 'grenade';
}

/**
 * NU-8a B1: a throw's hold code as the release it is (`THROW_RIFLE_RAISE_READING`). B2-19 = LATER 1484 (R4P-211's
 * IsThrowing task; reading, pending review): every throw hold is inside the gates, either hand. The pistol hand's peek
 * tosses push `Pistol peek right toss` (`DAT_003deb28`) and `Pistol peek left toss` (`DAT_003deb38`; paired with the
 * rifle's at D:L494720-494721, pushed for the pistol hand under the rifle's lean codes, `@s2u/scene` `PISTOL_HAND_ANIMS`).
 * r0001 lists them in neither gate -- `FUN_0059d830`'s inline list (D:L457352-457355) and `FUN_005a7d10`'s
 * (D:L462579-462582) hold the same words, the rifle's peek tosses under argument 0 -- but r0004's CanStartThrow
 * (0x005a3350, D4:L498360-498393) asks `IsThrowing(actor, 0)` (0x005ad9f0) in place of its list, and r0004's IsThrowing
 * adds the two pistol peek tosses under argument 0 (D4:L503634-503657; the atlas r0004 labels and the W1 triage B2-19,
 * not re-read here): the gate answers 0 under them, so the bit-7 branch waits for the pop as under every other throw. The
 * pistol's standing, crouched and prone throws and its toss push the rifle's types (`handAnim`: only the peek tosses swap,
 * LATER 1442; research 85 §8.1 item 3), in both lists already. A hold of another family (a placing, a reload) is no release
 * (null). `pistol`, the hand, decides nothing in r0004's form and is kept for the feed's call. *Was (r0001): the pistol's
 * peek tosses 'ungated', lowered on the next update; before that, the pistol's standing throw filed as outside too
 * (LATER 1442's review F3).*
 */
export function throwReleaseOf(clip: HoldClip, pistol: boolean): ThrowRelease | null {
  void pistol;
  return holdFamily(clip) === 'throw' ? 'gated' : null;
}

/**
 * NU-8a B1: the raise's feed from the body each frame -- a throw's release from its hold's start (`PlaySnapshot.hold`, a
 * new code or a new serial), the hand from the page's own kit (`ItemRaise`) or, for a body whose kit the page does not
 * run (another console's copy, a replay's), inferred from its throws (`REMOTE_HAND_RAISE_READING`). One per body.
 */
export class RaiseFeed {
  /** The hold seen last frame; undefined before the first, so a hold already on is not a start. */
  private seen: { clip: HoldClip; serial: number | undefined } | null | undefined = undefined;
  /** A copy's hand taken as a hand grenade's (`REMOTE_HAND_RAISE_READING`). */
  private copyGrenade = false;

  /**
   * One frame's `WeaponRaise.frame` input. `pistol`: the sidearm in the hand; `hand`: the page's own kit, null for a copy.
   * ER-1: the firearm's feed carries the marked-enemy count and the gate through (a copy's has neither). ER-2: a copy's
   * feed with its owner's raise state (`raised`) is that state alone -- no hand inferred.
   */
  input(snap: Pick<PlaySnapshot, 'hold' | 'holdSerial'>, pistol: boolean, firearm: Pick<RaiseInput, 'trigger' | 'aiming' | 'enemies' | 'gated' | 'raised'>, hand: ItemRaise | null): RaiseInput {
    const clip = snap.hold ?? null, serial = snap.holdSerial;
    const seen = this.seen;
    const started = seen !== undefined && (seen === null || seen.clip !== clip || seen.serial !== serial);
    this.seen = clip === null ? null : { clip, serial };
    const release = clip !== null && started ? throwReleaseOf(clip, pistol) : null;
    const lanes = { enemies: firearm.enemies ?? 0, gated: firearm.gated ?? false };   // ER-1
    if (hand) {
      return {
        trigger: firearm.trigger || hand.trigger, aiming: firearm.aiming, ...lanes, grenade: hand.grenade, windUp: hand.windUp,
        grenadeSelected: hand.grenadeSelected ?? hand.grenade, release, pop: hand.pop ?? false,
        lowered: hand.grenade,                                     // GRENADE-LOWERS: a grenade HELD, a round in the slot (F2)
      };
    }
    if (firearm.raised !== undefined) {
      // ER-2: the owner's state off the wire (`FUN_002be150` D:L162310-162312), its hand and throws the owner's own
      this.copyGrenade = false;
      return { trigger: firearm.trigger, aiming: firearm.aiming, ...lanes, raised: firearm.raised };
    }
    if (release) this.copyGrenade = true;
    if (firearm.trigger) this.copyGrenade = false;                     // the wire's trigger is the firearm's alone
    return { trigger: firearm.trigger, aiming: firearm.aiming, ...lanes, grenade: this.copyGrenade, release };
  }

  /** A copy's firearm changed: its hand is the firearm's. */
  firearmChanged(): void {
    this.copyGrenade = false;
  }

  /** A new body, or out of the walk: nothing seen. */
  reset(): void {
    this.seen = undefined;
    this.copyGrenade = false;
  }
}

/** LATER 185: the slot's four float words (`seal+0xee4..0xef0`): in, hold, out and their sum. */
interface RaiseWords { readonly in: number; readonly hold: number; readonly out: number; readonly sum: number }
/**
 * LATER 185: a slot's times as the body's float words -- `FUN_005dffc0` D:L494280-494288 (0x3dcccccd, 0x47c35000,
 * 0x3f000000 and the sum 0x47c3504d, each the decimal's nearest float), `FUN_005dfff0` D:L494293-494300 (all 0).
 */
function raiseWords(t: RaiseTimes): RaiseWords {
  return { in: Math.fround(t.in), hold: Math.fround(t.hold), out: Math.fround(t.out), sum: Math.fround(t.in + t.hold + t.out) };
}

/**
 * The rifle's raise: fed the trigger and the aim once a page frame, stepped once a game frame (LATER 185), it answers
 * the weight the Fire clips blend in with. Down at the start, as the controller's countdown starts spent
 * (`FUN_00598280` sets it before the 5 s is stored).
 */
export class WeaponRaise {
  readonly envelope = new Envelope();
  private state = DOWN;
  /** LATER 180: the slot's times (`seal+0xee4..0xeec`), the requests' and the tick's -- the envelope keeps its own. */
  private times: RaiseWords = raiseWords(RAISE_TIMES);
  private edge: TriggerEdge = 0;
  private countdown = 0;
  /**
   * NU-8a B1, LATER 792 item 1: the controller's bit 0x80 (`ctrl+0x170`), set at a throw's release (D:L453520-453537)
   * and cleared by the branch it guards (D:L453485-453501). `lowerNext`: the release was outside `FUN_0059d830`'s list
   * (`'ungated'`, r0001's pistol peek tosses; no hold since B2-19, `throwReleaseOf`), so the branch is due on the next
   * update; else it waits for the throw's pop (`RaiseInput.pop`).
   */
  private bit7 = false;
  private lowerNext = false;
  /** NU-8a B1: the wind-up held last frame (its press already taken). */
  private windingUp = false;
  /** LATER 185: the game frames (PF.R8), fed the page's clamped step (`RAISE_ENVELOPE_STEP_READING`). */
  private readonly clock = new GameFrameAccumulator();
  /**
   * LATER 185: what the page frames since the last game frame gave the next -- the trigger down on any of them, a throw's
   * release, their real seconds (`RAISE_ENVELOPE_STEP_READING`).
   */
  private pending: { trigger: boolean; release: ThrowRelease | null; pop: boolean; real: number } = {
    trigger: false, release: null, pop: false, real: 0,
  };

  /**
   * LATER 180: the slot in the hand's times (`FUN_005c4b10` D:L478849-478857: `FUN_005dffc0` a firearm's, `FUN_005dfff0`
   * every other class's) -- the times only, not the state or the envelope.
   */
  setTimes(times: RaiseTimes): void {
    this.times = raiseWords(times);
  }

  /**
   * `FUN_005dfe30`: asks for the rifle up (1) or down (2). LATER 185: in float32 toward zero (D:L494245-494269). The UP
   * store's `+0x258` bit-0 gate (D:L494258-494259) is taken as passed (`RAISE_CAPABILITY_GATE_READING`).
   */
  request(target: typeof UP | typeof DOWN): void {
    if (target === (this.state & ~MOVING)) return;
    const env = this.envelope, t = this.times;
    let since = env.remaining;
    if (since > 0) since = fsub(t.sum, since);                // `seal+0xef0` - remaining (D:L494247)
    if (target === DOWN) {
      // Falls from where it is: the linear weight, under 0.99, times the slot's out time (`seal+0xeec`, D:L494250-494255).
      const linear = env.linear();
      env.remaining = fmul(linear <= F_099 ? linear : F_099, t.out);
      this.state = DOWN | MOVING;
    } else {
      this.state = UP | MOVING;
      if (since === 0) env.start(t.in, t.hold, t.out);
      else if (t.in <= since && since < fadd(t.in, t.hold)) this.state &= ~MOVING;
    }
  }

  /** `FUN_005dfc80`: one tick of the raise or the fall -- once a game frame (LATER 185), by its dt. */
  private run(dt: number): void {
    const env = this.envelope;
    const s = this.state & ~MOVING;
    if ((this.state & MOVING) === 0) {
      if (s === DOWN && env.weight() !== 0) { this.state = UP; this.request(DOWN); }
      else if (s === UP && env.weight() !== 1) { this.state = DOWN; this.request(UP); }
      return;
    }
    if (s === DOWN) {
      env.run(dt);
      if (env.remaining <= 0) { this.state &= ~MOVING; env.clear(); }
    } else if (s === UP) {
      const full = fadd(this.times.out, this.times.hold);       // `seal+0xeec` + `seal+0xee8` (D:L494213)
      if (env.remaining <= full) { env.remaining = full; this.state &= ~MOVING; }
      else env.run(dt);
    }
  }

  /**
   * One page frame. LATER 185 (`RAISE_ENVELOPE_STEP_READING`): the game frames it ends (`GameFrameAccumulator`, fed `dt`)
   * each run the controller's tick -- the trigger's edge (`FUN_00594cf0`) and the request it makes -- then the raise tick
   * (`FUN_005dfc80`, by the game frame's dt); the first of them takes what the page frames since the last gave (the
   * trigger down on any, a release, their real seconds), a later one in the same page frame this frame's input. Returns
   * the eased weight the Fire clips take, which changes only on a page frame a game frame ends on.
   *
   * PAR-34 (research 252 s3; ACT.R8): `real` is the frame's real seconds (`./frameTime`, the page's `frameTime.real()`),
   * which the lowering countdown counts -- a timed rule, run down by the controller's frame time -- so the rifle is asked
   * down `LOWER_DELAY` of real time after the last edge at any frame rate. The game frames count the clamped step `dt`.
   * `real` defaults to `dt` (a caller without a frame clock).
   */
  frame(dt: number, input: RaiseInput, real = dt): number {
    const p = this.pending;
    p.trigger ||= input.trigger;
    if (input.release) p.release = input.release;
    p.pop ||= input.pop ?? false;                                // LATER 792 item 1: a pop between game frames kept
    p.real += real;
    const ticks = this.clock.advance(dt);
    for (let k = 0; k < ticks; k++) {
      if (k === 0) this.update({ ...input, trigger: p.trigger, release: p.release, pop: p.pop }, p.real);
      else this.update({ ...input, release: null, pop: false }, 0);
    }
    // POP-EDGE-REMAP's review F2: a pop met only by gated game frames stays pending -- bit 7 outlives the gate and its
    // branch runs on the first update `FUN_0059d830` passes (D:L453478-453480), the control back (D:L453067-453070)
    if (ticks > 0) { p.trigger = false; p.release = null; if (!input.gated) p.pop = false; p.real = 0; }
    return this.envelope.weight();
  }

  /** LATER 185: one game frame -- the controller's tick (`FUN_00594cf0`), then the raise tick (`FUN_005dfc80`). */
  private update(input: RaiseInput, real: number): void {
    const reset = (): void => { this.countdown = LOWER_DELAY.base + LOWER_DELAY.random * Math.random(); };
    if (input.raised !== undefined) {
      // ER-2: a copy -- `FUN_002be150` asks the owner's state (`FUN_005dfe30(copy, byte)`, D:L162310-162312; a repeat a
      // no-op, D:L494244) and the body runner `FUN_005dfc80` runs the envelope; the copy's controller counts nothing
      this.request(input.raised ? UP : DOWN);
      this.run(RAISE_TICK_DT);
      return;
    }
    if (input.gated) {
      // ER-1 (`RAISE_GATE_READING`): `DAT_003df1b0` 0 -- the player control returns before the trigger and the raise
      // (D:L453067-453070): no request, no countdown, the edge as it was. Nor does the raise tick run: `FUN_00594cf0`
      // returns 0 on that path (D:L453069, D:L453735), the body runner stores it in `+0x417` bit 6 (the controller's
      // vtable +0xc, table 0x6694b0's `FUN_00594cf0`; D:L418526-418527) and calls `FUN_005dfc80` only under that bit
      // (D:L418531, D:L418611) -- the envelope holds where it stands (the second reader's finding, 2026-11-10; reading,
      // pending review; was: the raise tick still ran)
      return;
    }
    if (input.release) {
      // NU-8a B1: the wind-up block's release (D:L453520-453537): up, the edge moved as a press (3 -> 2, 2 -> 1, 1 -> 1,
      // 0 -> 2); outside the gates the bit-7 branch is due next update.
      this.request(UP);
      this.edge = this.edge === 0 || this.edge === 3 ? 2 : 1;
      this.bit7 = true;
      this.lowerNext = input.release === 'ungated';
      this.windingUp = false;
    } else if (this.bit7 && (this.lowerNext || input.pop)) {
      // NU-8a B1: the bit-7 branch with no throw on top (D:L453484-453501): down, the edge moved as a let-go (3 -> 0,
      // 2 -> 3, 1 -> 3, 0 -> 0); no countdown. LATER 792 item 1 (reading, pending review; the chain measured,
      // research 326 §7.2): an ungated release's on the next update; a gated one's -- every throw of either hand since
      // B2-19 (r0004's CanStartThrow 0x005a3350 asks IsThrowing(actor, 0), which holds the pistol peek tosses) -- at its
      // pop, when `FUN_0059d830` passes and `FUN_005a7d10(actor, 0)` finds no throw (the same list, D:L457352-457355,
      // D:L462579-462582). Was: the ungated alone, so a held edge stayed 1 through a gated pop.
      this.bit7 = false;
      this.lowerNext = false;
      this.request(DOWN);
      this.edge = this.edge === 0 || this.edge === 3 ? 0 : 3;
    } else if (input.windUp) {
      // NU-8a B1: the wind-up block's chase (D:L453507-453517) asks nothing; its press (the edge-2 branch, D:L453624-453660)
      // reset the countdown and left the edge at 0.
      if (!this.windingUp) { reset(); this.edge = 0; this.windingUp = true; }
    } else {
      this.windingUp = false;
      this.edge = nextEdge(this.edge, input.trigger);
      if (this.edge === 0) {
        // ER-1: UP while the perception has an enemy marked or a scope is up (`FUN_00594cf0` D:L453088-453092, the count
        // `FUN_005c9b30` D:L482090-482132); was `AIM_HOLDS_RAISE && input.aiming`, `ctrl+0xc0` read as the aim lane
        let want: typeof UP | typeof DOWN = (input.enemies ?? 0) > 0 || input.aiming ? UP : DOWN;
        // NU-8a B1: the class 'y', no countdown (D:L453598). B-01 D1: the class alone, whatever the count -- r0004's idle
        // branch asks `CZKit::GetCurItemIDType` (0x5cf750, no count) at 0x59bbac-0x59bbc4 and with it set jumps over the
        // countdown's decrement (0x59be20-0x59be84) and re-seed (0x59be88-0x59bed8) at 0x59be00-0x59be0c: frozen under an
        // empty slot as under a full one (`EMPTY_SLOT_KEEPS_ITEM_READING`). Was: `grenade`, the count folded in.
        // EMPTY-GRENADE-RAISE (`EMPTY_GRENADE_RAISE_READING`): over an enemy marked too -- the class is the edge 0's one
        // test (D:L453570-453600; D4:L494513-494543)
        if (input.grenadeSelected ?? input.grenade) want = DOWN;
        else if (want === DOWN) {
          this.countdown -= real;
          if (this.countdown > 0) want = UP;
        } else reset();
        this.request(want);
      } else if (this.edge === 2 && input.grenade) {
        // RAISE-HELD-FIRE (`HELD_TRIGGER_ITEM_RAISE_READING`): a press with a hand grenade up is the wind-up's -- the
        // countdown reset, no request, the edge 2 -> 3 -> 0 (D:L453624-453660). B-01 D1: the class AND a round left
        // (r0004 0x59bc40-0x59bc50, `CurItemHasAmmo` 0x5c46b0): an empty slot's press asks up below, as the firearm's
        // (`EMPTY_GRENADE_RAISE_READING`: `FUN_005bdb00` D:L453633, D4:L494576)
        reset();
        this.edge = 0;
      } else {
        // edge 1 (held; `FUN_005dfe30(body, 1)` D:L453612-453613, its argument the ELF's: `HELD_TRIGGER_ITEM_RAISE_READING`)
        // or 2 (pressed, D:L453633-453634) asks up whatever is in the hand; 3 resets the countdown
        reset();
        this.request(UP);
      }
    }
    if (input.lowered && !this.bit7 && (this.state & ~MOVING) === UP) {
      // GRENADE-LOWERS (`GRENADE_LOWERS_OWNER`): a hand grenade held (a round in the slot) -- the state down (+0xf74 2) and the envelope at 0
      // on the select frame and every update after (GRENADE-LOWER-r0004; `FUN_005e7600`), whatever the edge asked above;
      // a throw's release and its chain to the pop (bit 7) keep their own (NU-8a), and so does a fall already under way:
      // only a rifle left or asked UP is cut down (the controller's ruling on glowv2's red: the pistol hand's peek toss's
      // fall, `seal_toss_rlean`, eases down rather than snapping to 0 -- then after its ungated release; since B2-19 its
      // release is gated, bit 7 held to the pop, and the fall is the plain branch's two updates on, as the rifle's)
      this.envelope.clear();
      this.state = DOWN;
    }
    this.run(RAISE_TICK_DT);
  }

  /** The eased weight now, without a tick. */
  weight(): number {
    return this.envelope.weight();
  }

  /** Straight down, for a new map or leaving the walk. */
  reset(): void {
    this.envelope.clear();
    this.state = DOWN;
    this.edge = 0;
    this.countdown = 0;
    this.bit7 = false;
    this.lowerNext = false;
    this.windingUp = false;
    this.clock.reset();                                          // LATER 185: the game frames counted from here
    this.pending = { trigger: false, release: null, pop: false, real: 0 };
  }

  stats(): RaiseStats {
    return {
      weight: this.envelope.weight(), state: (this.state & ~MOVING) === UP ? 'up' : 'down',
      moving: (this.state & MOVING) !== 0, countdown: Math.max(0, this.countdown), edge: this.edge,
    };
  }
}
