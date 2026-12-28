import type { Object3D } from 'three';
import {
  BULLET_MARK, DEFAULT_RIFLE, GAME_FRAME_DT, UNITS_PER_METRE, itemClass, loftAim, materialTable, segmentHit, segmentHits, tracerKindFor, type DecalEntry, type Grid, type KitRound,
  type SurfaceMaterial, type TracerKind, type WeaponRecord, type WorldPoly,
} from '@s2u/scene';
import { aimHitKept, aimQueryAdmits, type AimQuery } from './net/aimQuery';
import { depthRatio } from './accuracy';
import { padHeld, padStep, type PadState } from './padButton';
import { roundStartAdmits, startLines, startWalled, type StartBody } from './net/startLine';
import { roundAdmits, roundPath, type ExtraSurface } from './round';
import { MagazineRing, ringFor } from './magazines';
import { afterShotLock, LOCK_EXEMPT, pelletsOf, reloadDelayOf, RELOAD_DELAY_DEFAULT } from './firearms';
import { reloadFamily, RELOAD_SECONDS_PLACEHOLDER, type ReloadItem } from './reloadClip';
import { TICK } from './mover';
import { RELOAD_CUT_MARGIN_S, type ReloadCutNote } from './reloadLock';
import { RifleKick, type KickStance, type KickStats } from './rifleKick';
import { keyboardSite } from './keyboardTesting';
import type { ActionEnd, ActionEndReason } from './mover';
import { CLIMB_LOCK_RELOAD_DELAY_READING, CLIMB_RELOAD_REFUSED_READING } from './traversal';
import { netMagsHidden, netRefills, type NetRefillRule } from './net/netRefill';
import { FIRE_GATE_NONE, gapOpen, scheduleAfter, scheduleOpen } from './net/fireGate';

/**
 * Simple shooting (web sprint 2, W2.5; the spec's §4 W2.5): a hitscan round along the aim, at the rifle's own rate,
 * a mark where it meets the hull, a magazine that counts down. No damage, no targets, no recoil beyond the reticle's
 * bloom, no sound (the spec's list).
 *
 * - **The rifle.** `@s2u/scene`'s `DEFAULT_RIFLE`: `RUN/ZWEAPON.ZAR/zweapon.rdr`'s M4A1, the first weapon of
 *   `READERC.ZAR/character.rdr`'s `mp_seal1` kit -- `FireWait 0.12` s between rounds (500 a minute),
 *   `Ammo_Capacity 30`, `NumMags 3`, `Maximum_Range 1000` (`scene/src/weapons.ts` cites the records).
 * - **The ray.** The game fires from the weapon model's `firepoint` node toward the aim point (`FUN_00297410`'s,
 *   1000 ahead along the pitched look: `playerCamera.ts`). WEAPON: with the rifle in the SEAL's hands the source
 *   gives that point (`FireSource.muzzle`: the posed `firepoint`, `./heldItem` -- `+0x14b0` plus the position, the
 *   path `GetPutativeFirePointW` 0x57fa70 takes with a1 false), and the round runs in two legs: the eye's ray along
 *   the view's centre line finds the point under the reticle (the aim point), then the segment from the muzzle to
 *   it finds what the round meets -- the same point unless something stands between the rifle and it (the
 *   convergence is research 79 §4's reading). **A body under the reticle is the aim point too** (INT-NET-2, research
 *   84 §19): `FUN_005aa6e0` (D:L464022-464374, from the camera `FUN_00299ed0` D:L142028) takes the nearest hit of the
 *   eye's ray that is not VOLUMETRIC, LIQUID or a `PENETRATION` >= 0.98 non-PICKUP (D:L464149-464151; `eyeStops`) -- a body's
 *   `PERSON` 0.97 is none of them -- as the aim point (`FUN_005df4e0` D:L464273, body `+0x1458`), which the round leaves
 *   the muzzle toward (`FUN_005be9a0` D:L475550). So `FireSource.targetDistance` (the others' capsules the room judges
 *   by, `RemotePlayers.aimDistance`) ends the eye's ray on a body nearer than the hull; the page's round strikes the
 *   body unmarked -- the room decides the hit and sends the blood (`impact`, `netPage.ts`) -- and goes on past it at
 *   PERSON's `PENETRATION` to what is behind (P12, `BODY_PENETRATION`). Without a muzzle (no body,
 *   no clips) **the eye stands in for the firepoint**: the segment runs from the camera's eye through the aim point,
 *   `Maximum_Range` long, which lands under the reticle (the spec's §7, W2.1). `segmentHit` (`scene/src/segment.ts`)
 *   walks the grid the probe walks.
 * - **Which surfaces.** The round's own flight: every polygon, walls and floors. The engine's segment test skips
 *   bit-18 or bit-19 surfaces by `DAT_0044d758` (`segment.ts`); of the callers that set it to 1 (`FUN_0029bf70` the
 *   camera, `FUN_0057efe0` the headroom ray, `FUN_00596d60` the peek, `FUN_005aa6e0`) none is the round's flight, whose
 *   own path was not found in the sitting, so no class is applied to it (the brief's fallback). **The eye's aim ray is
 *   `FUN_005aa6e0`'s** (research 84 §19), and the accuracy pip's muzzle ray `FUN_005b6240`'s; both take the original's
 *   admission (AD-2, `aimQueryAdmits`, `aimHitKept`): the eye's query with the flag at 1, the muzzle's at 0.
 * - **The mark.** EFFECTS (`setMarks`, socomlegacy/docs/research/89 §5): the hit polygon's material's row of the rifle's
 *   `DecalSet`, projected along the round, none where the material has none. Without the tables,
 *   `READERC.ZAR/decals.rdr`'s `BULLET_MARK_SMALL` (the M4A1's `DecalSet`), its `STONE` row:
 *   `bullet_mark_stone.tif` (16x16, off every map archive's `RUN\COMMON\EFFE_TXR.ZED`: `hudBitmaps.ts`), a side
 *   between `MIN_SIZE` 1 and `MAX_SIZE` 1.8 units. The quad lies on the polygon's plane, `DECAL_OFFSET` off it toward
 *   the shooter, facing out. A plain dark disc stands in when the bitmap is absent. At most `MAX_DECALS` are kept,
 *   the oldest recycled (the game's `TEMP_DECAL_POOL` is 150 + 50 overflow: `decals.rdr`).
 * - **The magazines** (`./magazines`, research 84 §18): `NumMags` of `Ammo_Capacity` each -- the rifle 3 x 30, the
 *   Mark 23 3 x 12 -- kept as the game's ring (`m_reloads[slot][10]`), each magazine with its own rounds. A round
 *   leaves the one in the weapon; a reload puts in the next magazine round the ring with rounds (whole or part-spent,
 *   in order) and the one taken out keeps its rounds; the ammo box's MAGS is the magazines with rounds less one. `R`
 *   reloads over the reload clip's length when the source knows it (`FireSource.reloadSeconds`: `motion.rdr`'s
 *   `playback` of `seal_reload` 1.6, `seal_crouch_reload` 1.9, `seal_prone_reload` 1.7, `seal_mv_reload` 1.2 -- the
 *   M4A1's record has no `ReloadTime`, so the game's reload is its animation's), else over
 *   `RELOAD_SECONDS_PLACEHOLDER` (`./reloadClip`, the one the room's lock falls to). The multiplayer server counts with
 *   the same ring (`packages/match/src/room.ts`). NET-REFILL (research 312): in a match (`setNetRefill`, every port
 *   match a network game) the last magazine of a pistol -- in a respawn game of any primary but the MGL and the M79 --
 *   is refilled by its reload instead of running dry (`./net/netRefill`), as the room refills it.
 * - **The range** is `Maximum_Range` x `UNITS_PER_METRE` (10): the file's ranges are metres (research 84 §2). It is the
 *   round's own flight; **the eye's aim ray is shorter** (AD-1, research 84 §19, research 232 §2): `FUN_005aa6e0`
 *   D:L464097-464114 casts it `min(max(range, 600), camera +0xec)` long -- the map record's MID with the view state's
 *   extension (`aimReach`, `cameraAimCap`, `FireSource.aimCap`). Was: "the eye's ray `Maximum_Range` x 10 long too".
 * - **The gun** (`setGun`, `./accuracy` through `main.ts`; research 84): the eye's ray leaves off the view's centre
 *   line by the reticle's cone and knock (`FUN_005bd100` / `FUN_00592260`), so the point it finds -- the one the
 *   muzzle's leg then fires at -- lies inside the reticle; the fire mode's rounds a pull (single 1, burst 3,
 *   automatic unlimited) and its wait (`FireWait`, x 0.8 in burst and automatic). Without one: straight down the
 *   aim, one round a `FireWait`, held for automatic.
 * - **The trigger** (LATER 1147, research 443; reading, pending review): read once a kit step through the pad layer
 *   (`./padButton`), so a press's first round leaves on the second step that reads it down, never at the press; held,
 *   it fires at the rate while the pull has rounds left. The tracer is the travelling model when the effects take it (`setTracerModel`);
 *   otherwise a line for one frame, from the muzzle (or, without one, a stand-in beside the eye: a line along the
 *   view's own centre line would be a point on the screen) to the hit.
 * - **The kick** (WEAPON, `./rifleKick`): the aim's pitch kicked by the stance's `FireRifleKick*` and let back, as the
 *   game's `FUN_005b91c0` / `FUN_005b9280` do, through the source's `look` and `kickPitch` -- **only scoped**: the
 *   game starts it only on a pull's first round in a scope and ticks it only in the 9x view or a scope (research 84
 *   §8), which the gun says (`kickStarts`, `kickTicks`). Unscoped the recoil is the reticle's knock alone.
 * - **The events** (`subscribe`, for the audio and the body): `round` each time a round leaves, with the weapon's
 *   name and id, the fire point in the world, the aim's end and whether it met the hull; `reloadStart` with the
 *   reload's length; `reloadEnd` when the fresh magazine is in (`completed`), or when a reset cut it short.
 * - **Each class** (web sprint 4 M4, research 94 part 3; the rules are `./firearms`'): the reload waits the record's
 *   `ReloadDelay` and plays its class's clip, over `ReloadTime` still (`FUN_005a82e0`); a bolt or a pump
 *   (`ReloadAfterShot`) locks the fire after each round with another left, then plays its after-shot clip and sound
 *   (`afterShot`, for the body and the audio) and holds the fire while it plays; a shotgun's pull fires its pellets,
 *   each its own ray and cone draw, one shell; and a launcher carrier's round mode (`setRound`) launches the round
 *   instead of a bullet (`launch`, for the flight: `./grenade`, the server's `throw`).
 */

type Vec3 = [number, number, number];

/**
 * WEAPON: the reload's delay's default, seconds (`ReloadDelay`, the weapon spec's `+0x5c`, default 0.01): a reload asked
 * by the button (`FUN_00594cf0` D:L453459-453463), or by a shotgun's pellets after the first at its last shell
 * (`FUN_005c5340` D:L479296-479320: unmounted, 0 before the spend; LATER 179), starts through `FUN_005c2a90` this long
 * after. Web sprint 4 M4: the record's own `ReloadDelay` where it has one (the Spas 12's and JACKHAMMER's 0.5, the
 * 870's 1: `./firearms` `reloadDelayOf`). Not the dry branch's: `FUN_005c0fd0` calls `FUN_005c2a90` directly
 * (D:L476621-476622; PAR-93, LATER 48: `dryFrame`).
 */
export const RELOAD_DELAY = RELOAD_DELAY_DEFAULT;

/**
 * FIREPOINT_203_READING (research 94 §C4.2): a round mode fires from the model's `firepoint_203` node (0x65f8b8,
 * `FUN_005bd6d0` L475528-475531); the held models the page decodes (`m4Acarbine_203`, `m16_M203`, `mglmk1`, `m79` on
 * Frostfire's `WEAP_GEO`, 2026-09-30) name no such point among theirs -- `firepoint`, `firepoint_shell`, `aimpoint`,
 * `Gun_box` -- so where the source has none the round leaves the model's `firepoint` (the bullet's muzzle).
 */
export const FIREPOINT_203_READING = 'firepoint';

/**
 * NET_REFILL_DRY_PULL_READING (research 312 §4.1, §7): online, a dry pull of a weapon the network refill takes
 * (`./net/netRefill` `netRefills`) runs `FUN_005c2a90` at once -- `FUN_005c0fd0` D:L476596-476621 calls it directly,
 * whatever the dry count or the ring, so no `ReloadDelay` (reading, pending review) -- and fires no round in the same
 * frame: whether `FUN_005c0ae0` answers right after the clip's push (D:L476623-476627; its lock test `FUN_005a7de0`
 * D:L476442 -> `FUN_005a7ab0` D:L462510-) is not followed (placeholder). Asked each frame its magazine is empty, with
 * no press (LATER 48: `Fire.dryFrame`, the `bVar6` path).
 */
export const NET_REFILL_DRY_PULL_READING = 'at once, no round in the same frame';

/**
 * DRY_CLICK_FRAME_READING (LATER 48; research 305 §2.3, research 312 §4.1): the dry branch (`Fire.dryFrame`) runs once a
 * kit step of `Fire.update` (LATER 1147, research 443 §2: the steps the trigger is read at), as the original's
 * `FUN_005c0fd0` runs once a kit frame (the actor's, `FUN_005506a0` D:L417907). While a reload is refused (in the air,
 * mid-swap, the flinch, the binoculars) and the count is under 2 (D:L476618, not raised on the reload's path,
 * D:L476621-476631), each step plays `.GUN_EMPTY` again -- a new one-shot play of the kit's `+0x88c` handle each call
 * (vtable `+0xc`, `FUN_00343550`; research 122 R122.4). What 989snd makes of a one-shot played every frame (its voices, a
 * steal) is not followed. Settled by a capture of a dry trigger held through a jump (offline), and of a pistol fired dry
 * in the air online. Was (LATER 48 to LATER 1147): 'each page frame', once a `Fire.update`.
 */
export const DRY_CLICK_FRAME_READING = 'each kit step';

/**
 * KIT_DRY_BRANCH_LIVING_PLAYER_READING (A02, lead L51, LATER 1723; research 312 §11; reading, pending review): r0004's
 * kit tick `FUN_005c7ce0` runs the dry branch -- the click, the reload, the count (`Fire.dryFrame`) -- only for a living
 * body whose controller is a player's: past the two paths' test (D4:L518375) it asks the body's (kit `+0x830`) alive bit,
 * `+0xe1` bit 0x10 (D4:L518376), then the controller's (body `+0xc0`) vtable `+0x2c`, IsPlayer (D4:L518377-518382);
 * refused, the branch does nothing and the count is not raised. r0001, superseded by r0004 (OT.R97): `FUN_005c0fd0`
 * D:L476616-476633 ran it for any body. The page's alive bit is `FireSource.alive` (`./matchFirearm`: `WalkMode.isDead`);
 * IsPlayer holds by structure -- the page's fire core is its own SEAL's alone, no page steps another body's kit, and the
 * room's bots (an adaptation, `match/src/bots`) reload by their own planner. 'any body' is r0001's. Settled by a capture
 * of r0004 online: a body killed with an empty weapon and the trigger held -- no click, no reload while dead.
 */
export const KIT_DRY_BRANCH_LIVING_PLAYER_READING = 'living player' as 'living player' | 'any body';

/**
 * RELOAD_PRESS_FRAME_READING (LATER 330, LATER 1743; research 84 s11; a reading, not proven -- no capture): which kit step
 * a reload's press first runs the kit's timer `+0x820` down in. The original (r0004): `CSealCtrl::PreTick` arms `+0x820`
 * on the frame that first reads R (`FUN_005ca780` D4:L494403-494406, pass 1.0 at D4:L55738), with no run-down there;
 * `CZKit::Tick` (pass 6.0 at D4:L55745, via PrePostTick D4:L456598) then runs it down in that same frame, begins the
 * reload strictly below 0 and skips the fire tick (D4:L518305-518325). So the frame that first reads R is the delay's
 * FIRST run-down, with no fire tick, and the frame before it keeps its fire tick.
 *
 * The page takes R between kit steps (`matchMount.ts` -> `matchLanes.ts` `fire.reload()`, before `fire.update`), so the
 * first kit step that can read it is the NEXT one, as a trigger pull's first read is (`dryBranch.test.ts`). `'next'`
 * runs the first run-down at that step and skips its fire tick: the original's order frame for frame (run-downs at a
 * 0.01 / 0.5 / 1.0 s delay: r0004 1 / 15 / 30, `'next'` 1 / 15 / 30). `'next'` names the port's step after the press;
 * it is NOT a frame later than the original. `'same'` would run a frame down at the press itself, before any read could
 * see R, and drop that step's own run-down: every reload a frame SHORT (0 / 14 / 29) -- tried and backed out for LATER
 * 1743 (22 pins went red). LATER 1743's review (a fresh Fable, 2026-11-28) settled it at reading; pinned by
 * `reloadPressFrame.test.ts`. Not read: the pad poll against pass 1.0 (it shifts every button alike, not the count).
 */
export const RELOAD_PRESS_FRAME_READING = 'next' as 'next' | 'same';

/**
 * RELOAD_ITEM_UP_READING (GRENADE-RELOAD, research 361 §5-§6; reading, pending review): R with a throwable, a charge or
 * the Detonator up moves nothing. The press (`FUN_00594cf0` D:L453459-453463) arms the kit timer `kit+0x820` with the
 * hand's record's ReloadDelay (`FUN_005c32b0` D:L477656-477679 -> `FUN_005c3780` D:L477826-477833 -> `FUN_003d2c40`
 * D:L325487-325490); at its end `FUN_005c0fd0` (D:L476550-476561) calls `FUN_005c2a90`, which walks the hand's slot's
 * ten magazines from the current one + 1 (D:L477462-477476) and plays the clip only on a find (`FUN_005a82e0`
 * D:L477479); each of these records carries one magazine (`NumMags` 1, research 361 §1), so no clip, no magazine change
 * and no sound, and the online refill (D:L477490-477500) passes only class 4 or a primary (`FUN_003d1d10`). The port
 * refuses the press (`Fire.reload`, `FireSource.itemUp`). Not built (`ITEM_RELOAD_TIMER_READING`, research 361 §6): that
 * timer -- every throwable's, charge's and the Detonator's record has no `ReloadDelay` key, so the parser's 0.01 s
 * (`RELOAD_DELAY_DEFAULT`, `FUN_003cda30`) -- during which the throw's tick `FUN_005c1970` is skipped (D:L476550-476566):
 * one kit frame.
 */
export const RELOAD_ITEM_UP_READING = 'nothing moves';

/**
 * RELOAD_LAUNCHER_UP_READING (GRENADE-RELOAD fold, research 361 §5-§6; reading, pending review): R with the LAW or the
 * RPG-7 up moves nothing. The press is the same (`FUN_00594cf0` D:L453459-453463 -> `FUN_005c32b0`); at the timer's end
 * `FUN_005c2a90` takes the hand's slot (D:L477411) and, in a round mode -- `FUN_005bd7e0` D:L474371-474397: the carrier
 * found back from the slot's round (`FUN_005c67d0` D:L479665-479709) a launcher (`FUN_003c5d80` D:L317277-317298, class
 * 0x91) and the mode, the round's id, over 3 -- redirects to the first slot holding that round with rounds
 * (D:L477414-477444). The LAW HEAT's and the RPG round's records carry one magazine (`NumMags` 1, through `readKitTable`),
 * so the walk (D:L477462-477476) finds nothing: no clip (D:L477479), no magazine change; the online refill passes only
 * class 4 or a primary (D:L477490-477500, D:L477517-477524), not a rocket round (class 0xb9). The RPG-7's own `NumMags` 2
 * is its launcher slot's, never reached by R. The port refuses the press (`Fire.reload`, `FireSource.launcherUp`). Not
 * built (`LAUNCHER_RELOAD_TIMER_READING`, LATER 786): the timer the press arms is the round's ReloadDelay (1 s), and
 * while it runs no fire tick runs -- the rocket's trigger held off 1 s.
 */
export const RELOAD_LAUNCHER_UP_READING = 'nothing moves';

/**
 * A carrier's round mode (`setRound`; research 94 §C4.2): the round's item id (the mode), its record and fire keys
 * (`@s2u/scene` `KitRound`), and the ring of the kit slot the fire is redirected to (`./firearms` `KitRounds.ring`).
 */
export interface FireRound { id: number; round: KitRound; ring: MagazineRing }

/** What the reticle asks of a round mode (R94.16: the grey inside the arming distance): `Fire.roundMode`. */
export interface RoundModeInfo { id: number; name: string; armingDistance: number; icon: string | null }

/**
 * `FUN_005aa6e0`'s tolerance on the muzzle's hit against the eye's, units a coordinate, each axis on its own
 * (D:L464356-464370: x, then y, then z, each `<= 0.008`): 0.008. Applied only when the eye's ray kept a hit; with none,
 * any hit the muzzle's ray keeps is a block (D:L464339-464341).
 */
export const PIP_TOLERANCE = 0.008;

/**
 * AD-2: the aim queries' admission (`./net/aimQuery`, shared with the reticle's and the hostage order's pick since AD-2's
 * review F1), re-exported here where it was first written.
 */
export { aimHitKept, aimQueryAdmits, type AimQuery };

/** A muzzle round's segment runs this far past the aim point, so float rounding cannot make it miss what it aims at. */
const AIM_MARGIN = 0.01;

/**
 * AD-1 (reconciliation C13; research 84 §19): the eye's aim ray's floor, world units (60 m). `FUN_005aa6e0`
 * D:L464097-464105 takes the held item's range -- `FUN_003d27f0` of `FUN_005c3780`: the record's `+0x3c`, which the
 * weapon parser writes as `Maximum_Range` x 10 (D:L322426-322430); 0 with no item -- and raises one at or under 600 to
 * 600. Reading.
 */
export const AIM_REACH_FLOOR = 600;

/**
 * AD-1: the eye's aim ray's length (`FUN_005aa6e0` D:L464097-464114): `range` (world units) floored at
 * `AIM_REACH_FLOOR`, then capped at the active camera's `+0xec` (`cap`; `DAT_0045c380 + 0x128`) -- the floor first, so
 * a MID under 600 (MP5 and MP82: 550) caps below it. `cap` null: no camera known (a page without a map: an adaptation,
 * the original always has its camera), the floored range alone. Reading.
 */
export function aimReach(range: number, cap: number | null): number {
  const floored = range <= AIM_REACH_FLOOR ? AIM_REACH_FLOOR : range;
  return cap !== null && cap < floored ? cap : floored;
}

/**
 * AD-1 (research 232 §2): the active camera's `+0xec` -- the map record's MID (`CameraParams.mid`, `m_mid_plane` 0x2C;
 * the loader `FUN_00318da0` D:L217190-217197 copies the record to cam+0xC0) plus the view state's extension
 * (`viewRangeExtra`, `Zoom.renderView().farExtra`). `FUN_001f1470(x, 1)` saves the mid and writes it plus x through
 * `FUN_00291180` (D:L53251-53252); `FUN_001f0750` calls `FUN_001f1470(0, 0)` first on every state change (D:L52939),
 * which writes the saved mid back (D:L53221-53227), and the saves are zeroed on the way to states 0 and 1
 * (D:L52942-52944, D:L52969-52971) -- so at every state the cap is the MID plus that state's extension. Null without a
 * record. Reading.
 */
export function cameraAimCap(mid: number | null | undefined, farExtra: number): number | null {
  return mid === null || mid === undefined ? null : mid + farExtra;
}

/**
 * The tag of a body on a page's round (`Fire.ray`, `drawRound`): the room judges it and sends its blood; the page marks
 * and plays nothing there, and no through-surface is made of it. P12 (SW-2): the tag no longer stops the round.
 */
const BODY_STOP = Symbol('body');

/**
 * P12 (the online-parity sweep's SW-2; PF-24, ruling PF.R42; research 219 s3): the `PENETRATION` a body meets the page's
 * round with -- PERSON's (`DAT_003e14f8`, D:L319391; its record's `+0x24` read at D:L319473-319518), 0.97 in
 * `materials.rdr`'s SOILS (research 84 s13), taken from the scene's materials table by name, as the room's
 * `BODY_PENETRATION` is (match `room.ts`): the page's round goes on past a body by the same cut the room's does, so the
 * wall behind an enemy is marked and its impact played on the shooter's page. Was (INT-NET-2 to P12): 0, the page's
 * round ending at the body while the room's went on.
 */
export const BODY_PENETRATION = materialTable().find((m) => m.name === 'PERSON')!.penetration;

/** Where the shot comes from and goes toward: the camera's eye and the aim point (`WalkMode.fireAim`). */
export interface FireAim { eye: Vec3; far: Vec3 }

/**
 * The gunplay a round is shot through (`./accuracy`, research 84): `trigger` on each press and release (the pull's
 * count restarts), `roundsPerPull` for the fire mode, `interval` for its wait, `round` for the eye ray's direction
 * off the aim -- called once per round that leaves, which counts it -- and the scoped kick's gate: `kickStarts`
 * (asked after `round`) and `kickTicks`.
 */
export interface FireGun {
  trigger(down: boolean): void;
  roundsPerPull(): number;
  interval(fireWait: number): number;
  /**
   * LATER 1141: `dir` the firepoint-to-aim line (the eye's look without a muzzle) and `depth` the depth ratio
   * (`./accuracy` `depthRatio`: null where P1 = P2; absent where no depth is known -- the eye's own round, a launcher round).
   */
  round(dir: Vec3, depth?: number | null): Vec3;
  kickStarts?(): boolean;
  kickTicks?(): boolean;
}

/**
 * What the shot reads from the page: the walk's hull and its aim, each null when there is none (not walking); and,
 * WEAPON, the posed rifle's muzzle in the world (`Play.muzzle`) and the reload clip's length (`Play.reloadSeconds`),
 * each null when there is none.
 */
export interface FireSource {
  grid(): Grid | null;
  aim(): FireAim | null;
  /**
   * LATER 338: the command of the walk's tick at or before `at` seconds into this page frame (the previous frame's last
   * at `at` <= 0) and that tick's camera (its eye and aim point) -- where a held round a game-frame step fires is named
   * and claimed (`update`), as the console fires once a game frame on that frame's camera. Null or absent: the frame's
   * aim (`aim`), named at the frame's last command.
   */
  tickAim?(at: number): (FireAim & { seq: number }) | null;
  /**
   * LATER 587's second fold (`ROOM_GATE_MIRROR_ADAPTATION`): the command a round fired now is named at -- `own`, its game
   * frame's (`tickAim`), or none -- as `./netPage` names it (`roundSeq`); null or absent: no room to name it to.
   */
  roundSeq?(own?: number): number | null;
  muzzle?(): Vec3 | null;
  /**
   * LATER 366 (OT.R80): the body the room measures a round's start from (`./net/startLine`, `room.ts` `startRefused`):
   * the simulated feet and yaw, the stance, the move's root and peek. Null or absent: the muzzle is not tested.
   */
  startBody?(): StartBody | null;
  /**
   * INT-NET-2: the distance along the eye's unit `ray` to the nearest living body the page draws, within `reach`, or null
   * (research 84 §19: `FUN_005aa6e0`'s aim point stops at a body as at a wall). Ported from Chris's browser-beta-v5
   * (d578f347, `fire.ts` `targetDistance`); ours answers on the room's capsules (`./remotePlayers` `aimDistance`).
   * Asked from other starts too: the round's muzzle leg, a turret's round (`drawRound`) and the accuracy pip's muzzle
   * ray (`blockedMuzzle`, AD-2: `FUN_005b6240`'s query holds the others' bodies).
   */
  targetDistance?(eye: Vec3, ray: Vec3, reach: number): number | null;
  /**
   * P12 (SW-2): the distance along the unit `ray` from `from` to every living body the page draws that the ray meets
   * within `reach` (`./remotePlayers` `aimBodies`, the room's capsules) -- each one surface of the round's walk at
   * `BODY_PENETRATION`, as the room's are (`room.ts` `fire`). Absent: the nearest alone (`targetDistance`).
   */
  bodyDistances?(from: Vec3, ray: Vec3, reach: number): number[];
  /**
   * AD-1: the active camera's `+0xec`, the eye's aim ray's cap (`FUN_005aa6e0` D:L464106-464109): the map record's MID
   * with the view state's extension, read at each cast (`cameraAimCap`). Null or absent: no camera known -- the floored
   * range alone (`aimReach`).
   */
  aimCap?(): number | null;
  /**
   * The reload's (or the after-shot's) clip seconds (`Play.reloadSeconds`): the clip `family` for the stance and the
   * speed (`./reloadClip`), or the record's `ReloadTime` when still; null without the clips.
   */
  reloadSeconds?(family?: ReloadItem, reloadTime?: number): number | null;
  /**
   * L50 fold (the fable review's F1; `./reloadClip` `isReloadingClip`): whether IsReloading (r0004 0x5ad790, r0001
   * `FUN_005a7ab0` D:L462512-462565) counts the clip `family` pushes now for the stance and the speed (`Play.reloadCounted`:
   * the shotgun's moving reload and pump read no) -- asked as the clip is pushed (`beginReload`, `beginAfterShot`), for
   * `Fire.isReloading`. Absent: counted.
   */
  reloadCounted?(family: ReloadItem): boolean;
  /** HS-059 part 1: the walk's last command run, which dates the kit's timer for `Fire.kitTimer`. Absent: by its time. */
  command?(): number;
  /**
   * B-18 F1 (research 150 s5, "B-18"): true while a `dive_to_prone` is the body's top, under which `FUN_005b4340(actor, 3)`
   * refuses (D:L469334-469335) and the after-shot pushes no clip (`beginAfterShot`). Absent: never.
   */
  diving?(): boolean;
  /** The held model's `firepoint_203` in the world (a round mode's launch point), null without one (`FIREPOINT_203_READING`). */
  launchPoint?(): Vec3 | null;
  /**
   * WEAPON: the aim's pitch (radians, up positive) and the stance, for the kick (`./rifleKick`); null when not walking.
   * `pitchPush`: the pad's pitch push (`ctrl+0x138 x DAT_003df198`, up positive; 0 or absent from the mouse), the
   * falling kick's stick follow (PF-06).
   */
  look?(): { pitch: number; stance: KickStance; pitchPush?: number } | null;
  /** WEAPON: turns the aim's pitch by `radians` (the kick). */
  kickPitch?(radians: number): void;
  /**
   * WEAPON: false while no round may leave and no reload may be asked for (a weapon swap playing: `./kit`) -- the
   * game's action lock `FUN_005a7ab0`, which the reload button also asks (`FUN_00594cf0`, decomp 453460-453463).
   */
  ready?(): boolean;
  /**
   * Whether the view refuses the round (`FUN_005be9a0` 475303-475305: nothing leaves with the binoculars up, view state
   * 4; `./zoom` `fireRefused`): the trigger may be held, no round goes until the view changes.
   */
  fireRefused?(): boolean;
  /**
   * LATER 180 (research 215 s8.3; reading, pending review): whether the rifle's raise refuses a bullet-class round --
   * `FUN_005c0ae0` refuses while the raise envelope `actor+0x1160` reads below 1 eased (`FUN_00286b80`; D:L476423-476438)
   * with the trigger pressed or held (D:L476420): the page's `WeaponRaise.weight() < 1`. Asked of the trigger's rounds
   * only (`pull`, a held trigger's `update`); never in a round mode (a launcher round, class 0xab, is no bullet class:
   * `FUN_003d1e20` D:L324476-324483), nor by the hook's `shoot` (an instrument with no trigger). Absent: none.
   */
  raiseRefused?(): boolean;
  /**
   * LATER 179's review (F1): whether the firearm is the item in the hand -- `FUN_005c0fd0` reads the hand's slot
   * (`kit+0xe4[kit+0x824]`, D:L476574-476590), and a grenade's or an explosive's class shuts the dry branch
   * (`FUN_003d1e20` D:L324476-324479). With the launcher up the hand's item is the launcher: its own dry state is not
   * this branch (out of scope). Absent: always.
   */
  inHand?(): boolean;
  /**
   * A02 (`KIT_DRY_BRANCH_LIVING_PLAYER_READING`): whether the page's own body is alive -- r0004's kit tick asks the
   * body's alive bit before the dry branch (`FUN_005c7ce0` D4:L518375-518376). Absent: alive (an instrument with no body).
   */
  alive?(): boolean;
  /**
   * GRENADE-RELOAD (research 361 §5; `RELOAD_ITEM_UP_READING`): whether a throwable, a charge or the Detonator is the
   * item in the hand. R works on the hand's slot -- `FUN_00594cf0` D:L453459-453463 -> `FUN_005c32b0` takes the hand's
   * record (`FUN_005c3780` D:L477826-477833, `kit+0xe4[kit+0x824]`) -> `FUN_005c2a90` walks that slot's magazines
   * (D:L477462-477476) -- and each of those records carries one magazine (research 361 §1), so the walk finds nothing
   * and the firearm is not reloaded: `reload` refuses. Not the launcher (`launcherUp`). Absent: never.
   */
  itemUp?(): boolean;
  /**
   * GRENADE-RELOAD fold (research 361 §5; `RELOAD_LAUNCHER_UP_READING`): whether the LAW or the RPG-7 is up. R works on
   * the hand's slot, redirected to its round's (`FUN_005c2a90` D:L477413-477444), whose one magazine gives the walk
   * nothing: `reload` refuses. Absent: never.
   */
  launcherUp?(): boolean;
  /** Whether the view refuses a reload's start (`FUN_005c2a90` 477410: not in the binoculars; `./zoom` `reloadRefused`). */
  reloadRefused?(): boolean;
  /**
   * TURRET-AMMO (issue #284, research 215 s8; `./net/emplacement` `TURRET_RELOAD_READING`): R taken by the hand's other
   * owner -- mounted, the slot in the hand is the turret's (`FUN_005463c0` D:L412218), so R arms the turret's reload
   * (`FUN_00594cf0` D:L453460-453463; `./turretPage` `TurretPage.reload`) and the rifle asks nothing. Asked first at every
   * press (`reload`); absent or false, the rifle's.
   */
  reloadTaken?(): boolean;
  /**
   * PF-18 (ruling PF.R37; research 194 A03, 218 §2): whether the page's own flinch plays (`./walk` `WalkMode.flinching`):
   * the reload refuses to begin then -- `FUN_005b4340(actor, 3)` (D:L469494-469504) on the flinch's motion flag 0x4
   * (`FUN_005a2690` D:L460018-460025), asked by `FUN_005c2a90` (D:L477394-477407). A round is not refused (no `NoFire`).
   */
  flinching?(): boolean;
  /**
   * HS-064 part 2 (`./net/blast` KNOCK_COVER_RELOAD_READING): the knock's `Prone cover` plays on the page's own body. Asked
   * only with no match: offline the knock's mark `+0x1060` 0x10 refuses the reload (`FUN_00583ad0` D4:L481621-481623,
   * `FUN_005ba680` D4:L510832); a network game never writes it.
   */
  knockCovered?(): boolean;
  /**
   * NU-1b B5 (research 313 sections 5 and 8.1; `./traversal` `CLIMB_RELOAD_REFUSED_READING`): whether a climb's clip or the
   * hang holds the body (`./walk` `WalkMode.climbHolds`, `./traversal` `climbHoldsBody`): the reload refuses to begin then
   * -- `FUN_005c2a90` asks `FUN_005b4340(actor, 3)` (D:L477404), refused under a `UseVelY` top (D:L469517) and in state 4
   * (D:L469460-469461).
   */
  climbHolds?(): boolean;
  /**
   * PF-18: the reload clip's cut since the last call (`./play` `Play.takeReloadCut`), or null: the lock then ends at the
   * carried overlay's last key, or at the cut (`./reloadLock`; `FUN_005a7ab0` D:L462526-462555), plus
   * `RELOAD_CUT_MARGIN_S`. Absent, the lock runs the start's length.
   */
  reloadCut?(): ReloadCutNote | null;
  /**
   * WEAPON: whether the mover is in the air: the reload refuses to begin then (`FUN_005c2a90`, decomp 477394: body
   * `+0x105e` bit 5, the airborne bit -- research 80 and 86).
   */
  airborne?(): boolean;
  /**
   * EFFECTS (research 92 §6): hangs a mark on a moving scene node -- `path` a prop placement's node path, the mark's
   * world-space triangles made where the node stands now -- so it follows the node (a door's leaf); returns the
   * remover, or null when no node of that path moves. The game's decal entries are the hit visual's own, node-local
   * list (`FUN_003b3800` 306396-306416; its heads made by the loader `FUN_003b2ea0` 306133-306135), drawn with the node
   * by inference (no draw site cited).
   */
  attachToNode?(path: string, mark: Object3D): (() => void) | null;
  /** LATER 277 (`WorldView.holdOnNode`): `gone` once the mark's node is switched off; the release ends the hold. */
  holdOnNode?(path: string, gone: () => void): (() => void) | null;
}

/**
 * The weapon an event is about: the record's `InternalName` and `ID` (`zweapon.rdr`: the M4A1 is 54), its muzzle
 * animation (`FireAnimName`) and its sound names (`FireSoundClose`/`Med`/`Far`, `ReloadSound`), null where the record
 * has none.
 */
export interface FireWeapon {
  name: string;
  id: number;
  /** #425: the weapon's range, world units (`Maximum_Range` x `UNITS_PER_METRE`): a tracer retires once its speed passes it (`FUN_003d27f0`). */
  range?: number;
  fireAnim: string | null;
  sounds: { close: string | null; med: string | null; far: string | null; reload: string | null };
}

/**
 * PAR-19 (research 251 section 4.2): why a reload ended -- one reason on `reloadEnd` for its lock and its pose alike:
 * `complete` the lock ran out, the fresh magazine in; `cancelled` an accepted reload stopped by the page (a cancel the
 * game takes: the magazine selected at the clip's start stays, `FUN_005c2a90` D:L477479-477483); `rejected` the room
 * refused it (`undoReload`, `restoreReload`: the journal undone, the magazine as it was); `replaced` the hand or the map
 * changed under it (`setWeapon`, `takeWeapon`, `refill`, `reset`) -- never a body's end (`reloadEndOfBody`); `knock`,
 * `flinch`, `death` a reaction replaced the body's reload clip (`FUN_0057e770` D:L440992-440998 pops the stack; the lock
 * is the clip's life, `FUN_005a7ab0` D:L462512-462560) -- the magazine kept, as for `cancelled`.
 */
export type ReloadEndReason = Extract<ActionEndReason, 'complete' | 'cancelled' | 'rejected' | 'replaced' | 'knock' | 'flinch' | 'death'>;

/**
 * PAR-19 (research 251 section 4.2): the reload's end a mover's end means (`Walker.onActionEnd`), or null -- a still
 * reload's clip (the kit's hold, family `reload`) taken off the body by a reaction (`knock`, `death`, `flinch`). Its own
 * clock's end (`complete`) and the stick's cut (`cut`: the clip goes on as the moving overlay, or ends at the cut,
 * `reloadCut`) are the reload's own paths, not this one. A replacement of the hold (`replaced`: off the floor,
 * `setAirborne`/`takeOff`; a hold over it is refused, PAR-29) ends no reload: the fall covers the clip and the lock holds
 * in the air, to the landing that pops it (PAR-28, research 251 section 12.3: `WalkMode.onStackPop`'s `landing`, as the
 * room's `endStillReload` at the same command).
 */
export function reloadEndOfBody(end: ActionEnd): 'knock' | 'death' | 'flinch' | null {
  if (end.body?.family !== 'reload') return null;
  const r = end.reason;
  return r === 'knock' || r === 'death' || r === 'flinch' ? r : null;
}

/**
 * What `Fire` tells its subscribers (the audio workstream's hook, and the body's reload):
 * - `round`: a round left `from` -- the fire point in the world (the muzzle, or the eye without one) -- toward
 *   `to`, where it met the hull when `hit`; `rounds` left in the magazine after it.
 * - `reloadStart`: a reload began, `seconds` long.
 * - `reloadEnd`: the reload finished with the next magazine in (`completed`), or it was cut short (a new map); PAR-19
 *   (research 251 section 4.2): `reason`, the one end reason (`ReloadEndReason`).
 */
export type FireEvent =
  | {
    type: 'round'; weapon: FireWeapon; from: Vec3; to: Vec3; hit: boolean; rounds: number;
    /** EFFECTS: the hit polygon's normal, facing the shooter, and its `material` byte (the SOILS index); null on a miss. */
    normal?: Vec3 | null; material?: number | null;
    /** ACCURACY: the surfaces the round went through before `to`, each struck (research 84 section 13). */
    through?: { point: Vec3; normal: Vec3; material: number | null }[];
    /**
     * The eye's ray the round was aimed down: the camera's eye and its look (protocol 19, LATER 1141: the BARE look when
     * the round leaves a muzzle -- the cone rolls at the firepoint, about the line to `at`; the eye's own round and before
     * 19, the look after the cone). Online the server checks them against its own run of the cone (`./net/shotCone`).
     */
    eye?: Vec3; aim?: Vec3;
    /**
     * LATER 1141 (protocol 19): the aim point P1 the round's cone was rolled toward -- the original's `+0x1458`
     * (`FUN_005aa6e0`): where the bare look meets the hull or a body under the reticle, or the eye ray's end. The room
     * works out the same depth ratio from it (`./accuracy` `depthRatio`).
     */
    at?: Vec3;
    /** LATER 338: the command of the round's own game frame (`FireSource.tickAim`); absent, the page names its frame's last. */
    seq?: number;
    /** LOW-2 (research 223 s6): the round's id in the ring's journal (`Fire.refundRound`): a pull's rays share it. */
    shot?: number;
    /** M4: a shotgun's pull -- this ray's index and the pull's rays (`NumProjectilesFired`); one shell, one sound. */
    pellet?: number; pellets?: number;
    /**
     * EFFECTS (research 89 §19): this round draws a tracer. `tracerKind` is ally for the page's own, a mounted gun's
     * too (`tracerKindFor`). Set on the pull's first ray only.
     */
    tracer?: boolean;
    tracerKind?: TracerKind;
    /**
     * LATER 366 (OT.R80): set only when the room's start lines met a wall on the posed muzzle (`./net/startLine`) and the
     * round left from the head (`from`): the muzzle, where the shooter's own tracer is still drawn from (`./effects`
     * `onRound`; research 89 §4 and §19, `FUN_003d5030`: the tracer leaves the round's origin, the muzzle). Page-local:
     * `./netPage` `sendRound` names the wire's fields, so it never reaches the room.
     */
    tracerFrom?: Vec3;
    /**
     * P12b (research 219 s3.2, 91 s23): another player's round whose `to` is the first body it struck -- the room's
     * `shot.end`, the round's end past it, where its tracer runs (`./effects` `onRound`), as the shooter's own tracer runs
     * to its round's end; the impact stays at `to`. Set by `./netPage` on another's shot only; never sent. Since LATER 644
     * on every such round, tracer or not: its path past the body is what `./matchFirearm` tests the passing sound on
     * (research 81, `FUN_00598000`); `./effects` reads it only for a round that draws a tracer.
     */
    tracerTo?: Vec3;
  }
  /** `family`: the clip family the reload plays (`./reloadClip`). */
  | {
    type: 'reloadStart'; weapon: FireWeapon; seconds: number; family?: ReloadItem;
    /** LOW-2 (research 223 s6): the reload's id in the ring's journal (`Fire.restoreReload`). */
    reload?: number;
  }
  /** WEAPON: the trigger pulled on an empty magazine (the game's empty click; a reload follows when there is a magazine). */
  | { type: 'dry'; weapon: FireWeapon }
  /**
   * LATER 72: a reload's press -- its delay timer starts (`ReloadDelay`, `kit+0x820`), `seconds` long; online the page's
   * net tells the room (`reloadPress`) and hands back the window's end in commands (`setPressWindow`).
   */
  | { type: 'reloadPress'; weapon: FireWeapon; seconds: number }
  /**
   * LATER 530: `kept`, the turret's take sent at send time cut the clip (`Fire.mountTake`) and keeps it for the room's
   * refusal of the take: the clip's layers keep their run (`./weaponPose` `keepReload`, `./stillReloadLife` `keep`)
   * rather than end it, for `reloadResume` to hand it back.
   */
  | { type: 'reloadEnd'; weapon: FireWeapon; completed: boolean; reason: ReloadEndReason; kept?: true }
  /**
   * LATER 530 (R2 of LATER 526's second re-look): the room refused the take, so the original's clip was never popped and
   * played on through the wait (`FUN_005463c0` refuses before its take's steps, D:L412131-412166): the clip the take kept
   * (`kind`: a reload's, or a bolt's or a pump's after-shot) is handed back, its lock back with `seconds` left, run on by
   * `wait` -- the seconds the take stood, the one clock the kit's timer is run down by (`mountWait`). The clip's layers lay
   * their kept run back at that phase. Not a new reload: no magazine moves, nothing goes to the room, no sound.
   */
  | { type: 'reloadResume'; weapon: FireWeapon; kind: 'reload' | 'afterShot'; seconds: number; wait: number }
  /**
   * M4 (`FUN_005c3000` L477551-477650): the bolt's or the pump's lock ran out -- the after-shot clip plays (`family`,
   * `seconds`; the fire held meanwhile) and the held weapon's `ReloadAfterShotSound` (`sound`: `.SHOTGUN_COCK` on the
   * 870, null for none) at the body -- the audio's cue. Not a reload: no magazine moves, no `reload` goes to the server.
   */
  | { type: 'afterShot'; weapon: FireWeapon; sound: string | null; family: ReloadItem; seconds: number }
  /**
   * M4 (research 94 §C4.2-§C4.3): a round mode's round leaves `from` (`firepoint_203`, `FIREPOINT_203_READING`) along
   * `dir` -- lofted onto the aimed point (`loftAim`) -- at `velocity` (the round's `Muzzle_Velocity` x `dir`); `rounds`
   * left in its slot. The page flies it (`./grenade` `launchRound`) and tells the server (`throw`). P4: `shot`, the
   * round's id in the ring's journal (`Fire.refundRound`, page-local), so a `stale` the room tells gives it back.
   */
  | { type: 'launch'; weapon: FireWeapon; round: { id: number; name: string }; from: Vec3; dir: Vec3; velocity: Vec3; to: Vec3; rounds: number; shot: number };

export type FireListener = (event: FireEvent) => void;

export interface ShotHit {
  point: Vec3; normal: Vec3; distance: number;
  /** EFFECTS: the polygon's `material` byte, an index into the SOILS table (socomlegacy/docs/research/81 §4, 89 §5). */
  material?: number;
}

/** One round: the segment tested and what it met. */
/**
 * One round: the segment tested and what it met -- `hit` where it stopped (null: it stopped in the air), `through` the
 * surfaces it went through on the way (marked and struck, research 84 section 13).
 */
export interface Shot {
  from: Vec3; to: Vec3; hit: ShotHit | null; through?: ShotHit[];
  /** M4: a shotgun's pull, every ray of it (this shot is the first). */
  volley?: Shot[];
}

export interface MagazineState {
  rounds: number; capacity: number; spare: number; reloading: boolean;
  /**
   * NET-REFILL N4 (research 312 §4.2; `NET_REFILL_MAGS_HIDDEN_READING`): the ammo box draws no MAGS line -- online, the
   * record in the hand passing `./net/netRefill` `netMagsHidden`. Present only when true (`spare` still counts).
   */
  magsHidden?: true;
}

export interface FireState {
  shots: number; magazine: MagazineState; lastHit: ShotHit | null; decals: number; kick: KickStats;
  /** M4: the bolt's or the pump's lock, or its after-shot clip, holds the fire (`FUN_005c5340`, `FUN_005a7ab0`). */
  afterShot: boolean;
  /** EFFECTS: the colour the last mark was modulated by (the world's under it, research 89 §5); null: unity. */
  lastShade: [number, number, number, number] | null;
  /**
   * A test instrument (no original; changes nothing drawn): the drawn triangles the last mark's clip kept (`./markClip`),
   * 0 when it kept none (no mark once the world is whole, research 431; while the dev viewer is still revealing, a held
   * mark may be drawn later by `clipLate`, which does not update it), null when no clip was asked (no clipper, or no
   * mark row). It is the LAST clip of the pull -- a shotgun's last pellet, a turret's `drawRound` -- while `lastHit` is
   * the first pellet's: read the two together only for a one-bullet kit. The rendered marks specs read it, as
   * `lastShade` null does not say "nothing kept" (a clip kept off the centre).
   */
  lastKept: number | null;
}

const sub = (a: readonly number[], b: readonly number[]): Vec3 => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];

const unit = (v: Vec3): Vec3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

/**
 * The ammo box's line, as the console frame's bottom-left box reads at spawn ("30/30 · 2 MAGS"): the rounds in the
 * rifle over its capacity, then the spare magazines; `· RELOADING` while a reload runs.
 */
export function ammoText(m: MagazineState): string {
  const mags = `${m.spare} MAG${m.spare === 1 ? '' : 'S'}`;
  return `${m.rounds}/${m.capacity} · ${mags}${m.reloading ? ' · RELOADING' : ''}`;
}

/**
 * LATER 587's second fold (an adaptation: the room's command gate, which the console has no counterpart of): online, the
 * page's kit fires no round the room's 'rate' gate would refuse at the command the page names it at
 * (`FireSource.roundSeq`, `./netPage` `roundSeq`) -- the gate's own two bounds (`./net/fireGate`: the gap after the last
 * round, the console's period over the chain, LATER 588 (a)) on the same commands, so the page and the room cannot
 * disagree. The console's rounds are whole game frames apart (`FUN_005c0fd0` D:L476643-476647); the page's go on its
 * frames' kit steps (LATER 1147: every trigger round at a step, none at the press), each named at the tick at or before its
 * step (LATER 338). Was (LATER 587): a press's round at the first command after it (LATER 347) beside a step's a tick
 * early could come inside the room's gap (the second review's F1: a tapped 9mm Sub 2 commands against a cycle of 2.6).
 * Held with the trigger still read held, the round goes on a later step; let go first, it is not fired at all. Never faster than
 * the original; slower by those. Offline (no room, `roundSeq` null) it never binds. Was (the first fold): a floor on the page's own
 * time from each round's moment, which did not see the naming (`PRESS_TICK_FLOOR_ADAPTATION`).
 */
export const ROOM_GATE_MIRROR_ADAPTATION = 'online, no round the room rate gate refuses at the command the page names it at' as const;
/**
 * AIM_BEHIND_SHOOTER_OWNER (the owner's departure from the original, 2026-12-07, in the main controller's seat: MISSION
 * OT.R212 (15), R1120; research 84 §19a). His choice, verbatim: "Take #1035 as my divergence". NOT a reading of the
 * original: in third person a body between the camera and the shooter -- a teammate standing where the camera sits -- is
 * not the aim point (`Fire.behindShooter`), so the round is not sent from the muzzle back toward him. The original is not
 * shown to pass such a body: its eye keeps the nearest body from the camera (r0001 `FUN_005aa6e0`, §19), and whether its
 * round then leaves toward one at the camera is unread and uncaptured (§19a). A body in front of the shooter, which the
 * original aims at and hits (captured, OT.R212 (15)), is aimed at as before.
 */
export const AIM_BEHIND_SHOOTER_OWNER = 'OT.R212 (15): third person, a body between the camera and the shooter is not the aim point' as const;

/** LOW-2 round 3 (research 223 s6): the ring operations `Fire` keeps for a `stale` answer (about 4 s of a held trigger). */
const MAGAZINE_JOURNAL = 256;

/** Numeric mark configuration only; a graphics adapter supplies textures and clipping. */
export interface FireMarkRows { row(material: number): DecalEntry | null }
export interface FireMarkPlan {
  row: DecalEntry;
  /** Synchronous and memoized: consume at the original presentation callback point.
   * Even an undrawn mark consumes the same random draws as the configured style. */
  sample(): { side: number; rotation: number | null };
}

/** Shared firearm engine. Owns no scene, meshes, materials, textures or GPU resources.
 * Fire in ./fire is the existing presentation adapter; numeric simulation stays here. */
export class FireCore {
  constructor(protected readonly source: FireSource, private rifle: WeaponRecord = DEFAULT_RIFLE,
    private readonly mark: DecalEntry = BULLET_MARK, private readonly random: () => number = Math.random) {
    this.fillMags();
    this.kick = new RifleKick(rifle, random);
  }

  /**
   * WEAPON: the magazines (`./magazines`: the kit's ten-slot ring, `NumMags` of them, each keeping its own rounds -- a
   * reload takes the next one with rounds and the old keeps what it had) and the one in the weapon.
   */
  private mags!: MagazineRing;

  /** A reload asked for and not yet begun (the record's `ReloadDelay`), seconds left; -1 none. */
  private reloadPending = -1;

  /**
   * LATER 72: online, the command number the reload's delay window ends before (the press's `seq` + the delay's commands,
   * as the room's `pressLock`), or null: offline, or none. A hand change, a cancel and a reset end it, as the room's.
   */
  private pressUntil: number | null = null;

  /**
   * A1 (the fresh review's fold 3): the weapon and its own ring (`mags`, never a round mode's) the pending delay was pressed
   * on (`pressReload`) -- the room's `pressLock.weapon` and `.ring` -- which `mountTake` carries the delay under, and the
   * delay pressed (`reloadDelay()` then), whose countdown the carry's end is: a round mode switched to afterwards does not
   * change the timer already running (the room counts it from the record, `reloadDelayOf(p.records[w])`).
   */
  private pressOf: { weapon: string; ring: MagazineRing; delay: number } | null = null;

  private reloadLeft = 0;

  /** M4: the kit's lock after a bolt's or a pump's round (`kit+0x820` with the after-shot flag), seconds left; -1 none. */
  private afterShotPending = -1;

  /**
   * HS-059 part 1 (`kitTimer`): the walk's commands the kit's timer stood over -- after `from`, to `until` (null: still
   * running), never fewer than `least`: a shot arms it after the frame's countdown (r0004 `FUN_005ca780` D4:L521393-521414,
   * the countdown D4:L518305-518325), so the next frame's PreTick reads even the 870's 0.01 s.
   */
  private kitWindow: { from: number; until: number | null; least: 0 | 1 } | null = null;

  /** M4: the after-shot clip playing (a reload action: `FUN_005a7ab0` holds the fire), seconds left. */
  private afterShotLeft = 0;

  /** L50 fold (F1): whether IsReloading counts the reload or after-shot clip under way (`FireSource.reloadCounted`). */
  private clipCounted = true;

  /** M4: the carrier's round mode (`setRound`), or null for its own rounds. */
  private roundMode_: FireRound | null = null;

  /** NET-REFILL (research 312): the match's network rule (`setNetRefill`), or null -- no match, offline. */
  private netRule: NetRefillRule | null = null;

  /**
   * Seconds until the next round may go; at most 0 is ready. LATER 326 (reading, pending review): the kit's timer
   * `+0x81c` -- set to the rate when a round leaves (`FUN_005be9a0` D:L475488, D:L475517; the rate `FUN_005c09f0`,
   * D:L476571), run down a game frame at a time and clamped at 0 (`FUN_005c0fd0` D:L476644-476646): no leftover carried.
   * The console runs it down inside the fire tick, which a frame of the kit's other timer (`+0x820`: a reload's delay, a
   * bolt's or a pump's lock) skips (D:L476549-476563), so the lock holds it (`frameTimed`; LATER 330, the review's F2;
   * reading, pending review). A held round the timer allows goes on the page
   * frame any page-time gate lifts (the raise, a reload's or a bolt's clip, the swap's `ready`, the binoculars, the aim),
   * not only at a step -- the rate holds (`update`, the 326 re-read's N1).
   */
  private wait = 0;

  /** LATER 326: browser time not yet run down as whole game frames (`GAME_FRAME_DT`), the kit's frame clock. */
  private gameTime = 0;

  /**
   * LATER 1599 (PTW.R3 with `room.ts` `lockTicks` / `cutAt`; the port's own timing): the seconds into this page frame at
   * which a reload's or an after-shot's lock ended in it, 0 when none did. A frame under 60 a second ends more than one
   * kit step, and each step's round is named at its own command (LATER 338): a step before the lock's end takes none, as
   * the console's kit asks `FUN_005a7ab0` in each of its frames. Was: the lock spent for every step of the frame it
   * ended in, so a held round was named up to a frame before the room's `reloadUntil`, refused and spent.
   */
  private lockOpen = 0;

  /**
   * LATER 330 (reading, pending review): the kit's frame since the last step began with `+0x820` running (a reload's delay
   * `reloadPending`, a bolt's or a pump's lock `afterShotPending`), so it runs no fire tick (`FUN_005c0fd0`
   * D:L476549-476563) -- no gate and no run-down of the fire timer (D:L476643-476647) -- the frame the timer ends in
   * included (D:L476552-476561).
   */
  private frameTimed = false;

  /**
   * LATER 1147 (research 443 §1; reading, pending review): the fire button's pad-layer state, stepped once a kit step
   * (`update`) from `held` by `FUN_002d9ff0` (D:L179137-179168; `./padButton` `padStep`) and read through the "held" query,
   * state 2 only (`FUN_002c60c0` D:L166671-166686, into ctrl+0x118 by `FUN_00594cf0` D:L453542-453567). Was (LATER 587):
   * `gateOpened`, the kit's clock kept for a press's round fired at `pull` -- deleted with the press's round.
   */
  private pad: PadState = 0;

  /**
   * LATER 587's second fold (`ROOM_GATE_MIRROR_ADAPTATION`): the room's gate as the page's rounds have moved it, per
   * firearm slot as the room keeps it (`room.ts` `lastFire`, `fireSchedule`; the rifle's 0, the sidearm's 1) -- the last
   * round's command and the chain's schedule (`./net/fireGate`).
   */
  private readonly gateLast: [number, number] = [FIRE_GATE_NONE, FIRE_GATE_NONE];

  private readonly gateSchedule: [number, number] = [FIRE_GATE_NONE, FIRE_GATE_NONE];

  private held = false;

  private shots = 0;

  private lastHit: ShotHit | null = null;

  private bound: EventTarget | null = null;

  private gun: FireGun | null = null;

  /**
   * Rounds fired since the trigger was pressed (the fire mode's limit) -- the kit's pull count `kit+0x818`, which the dry
   * branch raises too when it asks no reload (D:L476630-476631) and a pad read not held (ctrl+0x118 at 0 or 3,
   * `FUN_00594cf0` D:L453543-453565: every pad state but 2) at an untimed kit step clears
   * (D:L476380-476382, D:L476399-476400; LATER 1147: at the step, not at `release`, so a release and a re-press inside one
   * game frame are one read, as on the console). Was (LATER 48): `dryRan`, the press's own dry branch -- the dry branch is
   * the steps' alone now.
   */
  private pulled = 0;

  /** LATER 179: `shots` at the last kit step's end -- a round since shuts the next step's dry branch (D:L476569-476573). */
  private shotsSeen = 0;

  private readonly listeners = new Set<FireListener>();

  private kick: RifleKick;

  /** WEAPON: each weapon's magazine while another is in the hand (`setWeapon`), by `InternalName`. */
  private readonly stowedMags = new Map<string, MagazineRing>();

  private penetrationOf: ((material: number | undefined) => number) | null = null;

  /** The eye's aim ray's table (`setMaterials`): a polygon's material byte to its whole material, or null. */
  private materialOf: ((material: number | undefined) => SurfaceMaterial) | null = null;

  private tracerRule: ((weaponId: number, round: number) => boolean) | null = null;

  /** When it answers true, the effects draw the travelling tracer and this line stays off (research 89 §19). */
  private tracerModel: ((kind: TracerKind) => boolean) | null = null;

  /** The gunplay the rounds go through (`FireGun`), or null for a straight shot at `FireWait`. */
  setGun(gun: FireGun | null): void {
    this.gun = gun;
  }

  /**
   * EFFECTS: which rounds draw the tracer -- `(weapon id, the round's count from 1) => boolean`, the game's
   * `tracerRound` (`@s2u/scene`) -- or null for every round.
   */
  setTracerRule(rule: ((weaponId: number, round: number) => boolean) | null): void {
    this.tracerRule = rule;
  }

  /**
   * EFFECTS (research 89 §19): `(kind) => true` when the map's effect data can draw that travelling tracer, so the
   * one-frame line stays off. Null: the line, as before the model was drawn.
   */
  setTracerModel(draw: ((kind: TracerKind) => boolean) | null): void {
    this.tracerModel = draw;
  }

  /**
   * MAP-10b (research 215 s7): a round that is not this firearm's -- the mounted turret's, which the room fires from the
   * page's claim -- drawn on this page as its own rounds are: its path from `from` along the unit `dir` over `reach`
   * through the world (`roundPath`, its `piercing`, the page's penetration), a mark on every surface it struck, and the
   * tracer from `from` when the rule (`setTracerRule`) passes the round -- `weaponId`, its `count` from 1. Every body on
   * the gun's own line (`FireSource.bodyDistances`, else the nearest, `targetDistance`) is a surface of the walk at
   * `BODY_PENETRATION` that takes no mark, as the firearm's own round's (P12; the room's `impact` brings the blood);
   * without the penetration table the nearest stops it unmarked. Nothing of the firearm's own changes (no magazine,
   * wait, kick or event). Null with no hull.
   */
  drawRound(from: Vec3, dir: Vec3, reach: number, piercing: number, weaponId: number, count: number): { to: Vec3; hit: ShotHit | null; through: ShotHit[]; tracer: boolean } | null {
    const grid = this.source.grid();
    if (!grid) return null;
    const t = this.source.targetDistance?.(from, dir, reach) ?? null;
    const stop = t !== null && Number.isFinite(t) && t > 0 && t < reach ? t : null;
    const at = (d: number): Vec3 => [from[0] + dir[0] * d, from[1] + dir[1] * d, from[2] + dir[2] * d];
    let to: Vec3, hit: ShotHit | null = null;
    const through: ShotHit[] = [];
    if (this.penetrationOf) {
      const path = roundPath(grid, from, dir, reach, this.penetrationOf, piercing, this.bodySurfaces(from, dir, reach, stop));
      for (const s of path.struck) if (s.tag !== BODY_STOP) this.place(s, dir);
      hit = path.hit?.tag === BODY_STOP ? null : path.hit;
      through.push(...path.through.filter((s) => s.tag !== BODY_STOP));
      to = [...path.end];                                 // the body's point when the round was spent there
    } else {
      const far = at(stop ?? reach);
      const h = segmentHits(grid, from, far, roundAdmits, undefined, true)[0] ?? null;   // LATER 413: the round's query class; one-sided (LATER 1636)
      if (h) {
        const d = h.normal[0]! * dir[0] + h.normal[1]! * dir[1] + h.normal[2]! * dir[2];
        const normal: Vec3 = d > 0 ? [-h.normal[0]!, -h.normal[1]!, -h.normal[2]!] : [h.normal[0]!, h.normal[1]!, h.normal[2]!];
        hit = { point: [h.point[0]!, h.point[1]!, h.point[2]!], normal, distance: h.t * (stop ?? reach), material: h.poly.material };
        this.place(hit, dir);
      }
      to = hit ? [...hit.point] : far;
    }
    const tracer = !this.tracerRule || this.tracerRule(weaponId, count);
    if (tracer && !this.tracerModel?.(tracerKindFor(weaponId, true))) {
      this.drawTracer(from, dir, to, true);
      // PAR-54: lit after the frame's step (both pages run the turret's rounds after `fireFrame`): drawn in this frame,
      // gone in the next -- the firearm's own round's one frame (`update`'s `fired`). The travelling model, when the
      // effects take it, replaces this line (research 89 §19).
      this.tracerDrawnInFrame();
    }
    return { to, hit, through, tracer };
  }

  /** EFFECTS: the per-material marks (`MarkTable`), or null for the constructor's one mark on every surface. */
  /**
   * ACCURACY (research 84 section 13): a polygon's material byte to its `PENETRATION` (`materials.rdr` SOILS), so the
   * round passes over the 1.0 materials and goes through the others by the game's rule; null: every surface stops it.
   */
  setPenetration(penetrationOf: ((material: number | undefined) => number) | null): void {
    this.penetrationOf = penetrationOf;
    this.materialOf = null;
  }

  /**
   * The page's material table (`@s2u/scene` `materialTable`: the built-ins, then `materials.rdr`'s SOILS; byte 0 the
   * map's `DefaultMaterial`): a polygon's material byte to its whole material. The round takes its `PENETRATION`
   * (`setPenetration`'s rule); the eye's aim ray takes its flags too -- it looks through a VOLUMETRIC, LIQUID or
   * `PENETRATION` >= 0.98 non-PICKUP hit (`aimPickBlocks`, `FUN_005aa6e0` D:L464148-464153). Null: no table, every
   * surface stops both.
   */
  setMaterials(materialOf: ((material: number | undefined) => SurfaceMaterial) | null): void {
    this.penetrationOf = materialOf ? (byte) => materialOf(byte).penetration : null;
    this.materialOf = materialOf;
  }

  /**
   * The eye's aim ray's filter (`FUN_005aa6e0`, research 84 §19): the surfaces its query reaches (`aimQueryAdmits`,
   * 'eye') and the hits it keeps (`aimHitKept`, D:L464145-464159) by the material table (`setMaterials`); without the
   * table (none, or only `setPenetration`'s, which carries no flags) every material is kept -- as the round without a
   * table -- and only the surface's class judged. The shot's eye ray, the loft's and the accuracy pip's are this one (AD-2);
   * so is the HUD's range (`./hud` `RangeFinder`, AIM-TRACE-FILTER: `FUN_00216770` reads this query's record, D:L70446).
   */
  eyeStops(): (p: WorldPoly) => boolean {
    return this.aimKeeps('eye');
  }

  /** AD-2: an aim query's filter -- `eyeStops`'s, or the accuracy pip's muzzle ray's (`FUN_005b6240` D:L470381-470397). */
  private aimKeeps(query: AimQuery): (p: WorldPoly) => boolean {
    const of = this.materialOf;
    return (p) => aimQueryAdmits(p, query) && aimHitKept(p, of);
  }

  /**
   * The world's surfaces down the line from `from` along `dir` (made unit), the weapon's whole range
   * (`Maximum_Range` x `UNITS_PER_METRE`), nearest first, each with its `PENETRATION` by the table `setPenetration`
   * gave (without one, 0: every surface stops a round, as `tryFire` without a table): what a round down that line meets
   * before `penetrate` walks it -- a surface at exactly 1 is passed over (`HandleIntersections` 0x3c9b70, decomp
   * 320028-320030). The release sweep (`tools/release-sweep.ts`, `tools/sweepHeading.ts`) picks its mark heading by it.
   * Null with no hull.
   */
  surfacesAlong(from: readonly number[], dir: readonly number[]): { distance: number; penetration: number; material: number }[] | null {
    const grid = this.source.grid();
    if (!grid) return null;
    const d = unit([dir[0]!, dir[1]!, dir[2]!]), reach = this.rifle.maximumRange * UNITS_PER_METRE;
    const a: Vec3 = [from[0]!, from[1]!, from[2]!];
    const pen = this.penetrationOf;
    return segmentHits(grid, a, [a[0] + d[0] * reach, a[1] + d[1] * reach, a[2] + d[2] * reach], roundAdmits, undefined, true)   // LATER 413; one-sided (LATER 1636)
      .map((h) => ({ distance: h.t * reach, penetration: pen ? pen(h.poly.material) : 0, material: h.poly.material }));
  }

  /**
   * The ring the fire, the reload and the box go through: the weapon's own, or in a round mode the round slot's
   * (`FUN_005c6600`'s redirect, research 94 §C4.2; HUD_ROUND_MODE_COUNT_READING: the box's `%d/%d` and MAGS read through
   * the same redirect, `FUN_00237760` via `FUN_005c3890` -- the round slot's count, as the fire takes it).
   */
  private get ring(): MagazineRing { return this.roundMode_?.ring ?? this.mags; }

  /** The rounds in the weapon's magazine (the ring's current slot). */
  private get rounds(): number { return this.ring.rounds(); }

  /** The ammo box's MAGS (`FUN_00237760`): the magazines with rounds, the one in the weapon among them, less one. */
  private get spare(): number { return this.ring.shownMags(); }

  /** `NumMags` full magazines, the first in the weapon. */
  private fillMags(): void {
    this.mags = ringFor(this.rifle);
  }

  /**
   * Any firearm's magazine as the R2 menu writes it (`FUN_002193d0`, research 212 §4.1): the rounds in its magazine
   * (`FUN_005c38a0`), Ammo_Capacity, and the magazines with rounds less one (`FUN_005c4970`) -- the weapon in the hand's
   * as the weapon box reads it, a stowed one's as it was left, one never drawn full (`ringFor`, as `setWeapon` fills it).
   */
  magazineOf(record: WeaponRecord): { rounds: number; capacity: number; spare: number } {
    const ring = record.name === this.rifle.name ? this.ring : this.stowedMags.get(record.name) ?? ringFor(record);
    return { rounds: ring.rounds(), capacity: ring.capacity, spare: ring.shownMags() };
  }

  /** WEAPON: every round of the weapon in the hand -- in it and in its other magazines (research 84 §18). */
  magazineTotal(): number {
    return this.mags.total();
  }

  /**
   * The trigger pressed: the button down for the kit's next steps (`update`). LATER 1147 (research 443; reading, pending
   * review): no round and no dry branch here -- the console reads the button once a game frame through the pad layer
   * (`FUN_002d9ff0` D:L179137-179168) and its "held" query answers only at state 2 (`FUN_002c60c0` D:L166671-166686), so the
   * press's first round leaves on the second step that reads it down (measured online: no round on any of 31 pad-1 rows),
   * and the kit's clock runs on, never restarted at a press. Always null (the type kept for the callers). Was: a round at
   * once if the wait had passed (LATER 326's F1, LATER 587's `gateOpened`), the kit's clock restarted at the press.
   *
   * TRIGGER-SWAP (2026-11-09; reading, pending review): `carried`, given only by a hand-over (`./matchFirearm`,
   * `FirearmHands.heldPulls`), is the kit's pull count `kit+0x818` already raised in this hold by another item the trigger
   * was held through -- the count is the kit's, which the slot change leaves (`FUN_005c4b10` D:L478779-478936) and only a
   * let-go read zeroes (`FUN_005c0ae0` D:L476380-476382, D:L476399-476400); the round and the dry branch are refused at
   * its limit (D:L476439-476441; `FUN_005c0fd0` D:L476591, D:L476616). LATER 1147: the button held through the hand-over
   * is the pad's one button, at state 2 (`FUN_002d9ff0`: down, 2 stays), so a hand-over starts the pad there. A press of
   * the firearm's own gives none: its count is the pad's reads' (`update`).
   */
  pull(carried?: number): Shot | null {
    if (!this.held) {
      this.gun?.trigger(true);
      if (carried !== undefined) { this.pulled = carried; this.pad = 2; }
    }
    this.held = true;
    return null;
  }

  /**
   * LATER 179 / LATER 48 (research 94 §C1.1, research 305 §2.3, research 312 §4.1): one kit frame's dry branch,
   * `FUN_005c0fd0` D:L476573-476633 -- run by `update` at every kit step no round left (LATER 1147: the steps' alone; was
   * also at the press, `pull`, and once a page frame). Open while
   * the kit's timer is still (`kit+0x820`: `reloadPending`, `afterShotPending`; D:L476549-476563), an item is in the hand
   * (`FUN_005c1970`: the walk's aim, D:L476565-476568), the magazine in the weapon is empty (`FUN_005bd530` 0, D:L476575)
   * and the item is a firearm (not the ids of D:L476579-476589, `./firearms` `LOCK_EXEMPT`'s ten). Two paths
   * (D:L476616): *pressed* -- the trigger down (ctrl+0x118 states 1-2, D:L476591-476592: the `sltiu` at 0x5c1290; that
   * table is in 1-2 exactly when the pad's "held" query answered, LATER 1147: `padHeld` of the step's read) with the pull's
   * count under its limit (`FUN_005c0940` D:L476283-476310: 1 when no magazine of the slot holds rounds, else the mode's
   * 1, 3 or 10000), offline and online; and *unpressed* (`bVar6`, D:L476596-476615) -- online, a refill weapon
   * (`./net/netRefill` `netRefills` of the item in the hand's slot, the carrier in a round mode), whatever the trigger or
   * the count. Either asks the click while the count is under 2 (D:L476617-476620), then `FUN_005c2a90` at once
   * (`beginReload`: no `FUN_005c32b0`, so no `ReloadDelay`) when a magazine of the slot holds rounds or on the unpressed
   * path (D:L476621-476622); refused at its gates it is asked again next frame (the count not raised, D:L476630) and lands
   * on the first frame they pass (`DRY_CLICK_FRAME_READING`). With nothing to take the count rises (D:L476630-476631): one
   * click a press. No round on the unpressed path's frame (`NET_REFILL_DRY_PULL_READING`). Was: the press only, once
   * (`DRY_PULL_RETRY_READING`, PAR-93).
   *
   * A02 (`KIT_DRY_BRANCH_LIVING_PLAYER_READING`; r0004, OT.R97): past the two paths' test r0004 asks the body's alive bit
   * and the controller's IsPlayer (`FUN_005c7ce0` D4:L518375-518382); refused, nothing -- no click, no reload, no count
   * raised -- and asked again next frame. r0001, superseded by r0004 (OT.R97): any body (D:L476616).
   */
  private dryFrame(): void {
    if (this.rounds > 0 || this.reloadLeft > 0 || this.reloadPending >= 0 || this.afterShotPending >= 0) return;
    if (!this.source.aim() || LOCK_EXEMPT.has(this.rifle.id) || this.source.inHand?.() === false) return;
    const unpressed = this.netRule !== null && netRefills(this.rifle.id, this.netRule);
    const limit = this.ring.canReload() ? (this.gun?.roundsPerPull() ?? Infinity) : 1;
    const pressed = padHeld(this.pad) && this.pulled < limit;
    if (!pressed && !unpressed) return;
    if (KIT_DRY_BRANCH_LIVING_PLAYER_READING === 'living player' && this.source.alive?.() === false) return;
    if (this.pulled < 2) this.emit({ type: 'dry', weapon: this.weapon() });
    if ((pressed && this.ring.canReload()) || unpressed) { this.beginReload(); return; }
    this.pulled++;
  }

  /**
   * The lock before a reload lands (`FUN_005c32b0(-1.0, kit, 0)`: the fired record's `ReloadDelay`, `FUN_005c3780`'s
   * -- the round's in a round mode, which none sets): `./firearms` `reloadDelayOf`.
   */
  private reloadDelay(): number {
    return this.roundMode_ ? RELOAD_DELAY : reloadDelayOf(this.rifle);
  }

  /** `FUN_005a82e0`'s clip family for the record in the hand (`./reloadClip` `reloadFamily`). */
  private family(afterShot: boolean): ReloadItem {
    return reloadFamily({ item: itemClass(this.rifle.id) === 'pistol' ? 'pistol' : 'rifle', id: this.rifle.id, afterShot, roundMode: this.roundMode_ !== null });
  }

  /**
   * M4: a carrier's round mode (`FUN_005c6600`'s redirect, research 94 §C4.2): the fire, the reload and the box go to
   * the round's slot and a pull launches the round (`launch`); null back to the carrier's own rounds. The rate's wait
   * carries over (a mode change does not reset `kit+0x8b8`).
   */
  setRound(round: FireRound | null): void {
    this.roundMode_ = round;
  }

  /**
   * NET-REFILL (research 312 §5): the match's network rule -- every port match is a network game
   * (`SOLO_IS_NETWORK_READING`), `respawn` its room's respawn rules (`./net/netRefill`); null with no match (offline: no
   * refill, MAGS always shown). `../netPage` hands it at its rules (`NetPageDeps.netRefill`).
   */
  setNetRefill(rule: NetRefillRule | null): void {
    this.netRule = rule ? { respawn: rule.respawn } : null;
  }

  /**
   * NET-REFILL: whether a reload landing now with no other magazine holding rounds refills the one in the weapon
   * (`FUN_005c2a90` D:L477490-477541, `NET_REFILL_READING`): online, the record in the hand passing `netRefills` -- never
   * in a round mode, whose slot's item is a launcher round (class 0xab; research 312 §5, `FUN_005c2a90` D:L477413-477445).
   */
  private refills(): boolean {
    return this.netRule !== null && this.roundMode_ === null && netRefills(this.rifle.id, this.netRule);
  }

  /** A reload would land on something: another magazine with rounds (the walk), or the network refill (`refills`). */
  private reloadable(): boolean {
    return this.ring.canReload() || this.refills();
  }

  /**
   * M4: the round mode's round, for the reticle's grey (R94.16 -- an M203, F2000 or GL round, which ARMING-GREY's
   * `./firearms` `armingGreyOf` refuses) and the HUD's cell; null for none.
   */
  roundMode(): RoundModeInfo | null {
    const r = this.roundMode_;
    return r ? { id: r.id, name: r.round.record.name, armingDistance: r.round.record.armingDistance ?? 0, icon: r.round.icon } : null;
  }

  /**
   * The trigger let go. LATER 1147: the pull's count is cleared by the next untimed kit step's read not held (`update`;
   * `FUN_00594cf0` D:L453543-453565, `FUN_005c0ae0` D:L476380-476382, D:L476399-476400), not here -- a re-press before
   * that step is the same pull.
   */
  release(): void {
    if (this.held) this.gun?.trigger(false);
    this.held = false;
  }

  /** A round of the pull, if the fire mode has one left. */
  private pullRound(at?: number): Shot | null {
    if (this.gun && this.pulled >= this.gun.roundsPerPull()) return null;
    if (at !== undefined && at < this.lockOpen - 1e-9) return null;   // LATER 1599: this step came before the lock's end
    // LATER 587's second fold (`ROOM_GATE_MIRROR_ADAPTATION`): online, the command the page will name this round at, and
    // the room's gate on it -- a firearm's round only (a launched round is the room's other path, `roundWaitUntil`).
    const named = this.roundMode_ === null ? this.namedAt(at) : null;
    const slot = itemClass(this.rifle.id) === 'pistol' ? 1 : 0;
    if (named !== null && !(gapOpen(this.gateLast[slot], this.rifle, named) && scheduleOpen(this.gateSchedule[slot], this.rifle, named))) return null;
    // LATER 180: no bullet-class round before the rifle is fully up (`FireSource.raiseRefused`); a held trigger's `update`
    // asks again each kit step, so the round leaves on the first step the raise reads 1 (D:L476433-476438).
    if (this.roundMode_ === null && this.source.raiseRefused?.()) return null;
    const shot = this.tryFire(at);
    if (shot) this.pulled++;
    if (shot && named !== null) {
      this.gateLast[slot] = named;
      this.gateSchedule[slot] = scheduleAfter(this.gateSchedule[slot], this.rifle, named);
    }
    return shot;
  }

  /**
   * LATER 587's second fold: the command a round fired now (a step's at `at`, LATER 338) is named at (`FireSource.roundSeq`),
   * or null offline. A command before the gate's last -- a new connection's count -- starts the gate afresh.
   */
  private namedAt(at?: number): number | null {
    if (!this.source.roundSeq) return null;
    const own = at !== undefined ? this.source.tickAim?.(at)?.seq : undefined;
    const named = this.source.roundSeq(own);
    if (named === null) return null;
    const slot = itemClass(this.rifle.id) === 'pistol' ? 1 : 0;
    if (named < this.gateLast[slot]) { this.gateLast[slot] = FIRE_GATE_NONE; this.gateSchedule[slot] = FIRE_GATE_NONE; }
    return named;
  }

  /** Whether the trigger is down (the physical button; the page's commands carry it). */
  triggerHeld(): boolean {
    return this.held;
  }

  /**
   * LATER 1147 (research 443; reading, pending review): the held answer the kit's next game-frame step reads -- the pad
   * stepped from the button (`update`'s `padStep`, `FUN_002d9ff0` D:L179137-179168) and asked "held", state 2 only
   * (`FUN_002c60c0` D:L166671-166686). The rifle's raise reads this (`./matchFirearm`'s weapon input), not the physical
   * button: the raise is asked up only at ctrl+0x118 2 or 1 (`FUN_005dfe30(.., 1)`, D:L453633-453634, D:L453612-453613),
   * which the held answer alone steps (`FUN_00594cf0` D:L453543-453565), and in a game frame the controller (D:L418526)
   * and the raise tick (`FUN_005dfc80` D:L418611) run before the kit (D:L417907). The page runs the raise (`Play.frame`)
   * before the kit's step (`fireFrame` -> `update`) in a page frame, so it is handed the read that step will take.
   * Was: `triggerHeld`, the physical button -- the raise a read early, the first round from a lowered rifle a game frame
   * early.
   *
   * `dt`: the page frame's step, which `update` will take next -- the read is the one this frame's kit steps take. A frame
   * that ends no step (the 60 Hz frame between two) gives the next step's read; a frame that ends two or more (a slow page:
   * the 0.1 s clamp is two or three: 0.1 / GAME_FRAME_DT = 2.997) gives its second step's, the one every later step repeats while the button stays. Its
   * limits, the raise's one input a page frame (`WeaponRaise.frame` reads one trigger for all the game frames a page frame
   * ends, and holds one seen on any page frame until its next game frame): on a frame of two or more steps a press from
   * up is heard at its first step, a game frame early (the original's first is a state-1 read: not held); and a press
   * read once and let go before the second read, on a frame that ends no step, still asks the rifle up, where the
   * original's pad reads 3 and asks nothing. Neither changes a round at 30 or 60 Hz with the press held two reads.
   * [reading] Both limits are named `RAISE_ONE_READ_A_FRAME_READING` (research 443 §3.1).
   */
  padHeldRead(dt?: number): boolean {
    const steps = dt === undefined ? 1 : Math.floor((this.gameTime + dt + 1e-9) / GAME_FRAME_DT);
    const once = padStep(this.pad, this.held);
    return padHeld(steps >= 2 ? padStep(once, this.held) : once);
  }

  /** Calls `listener` with every round and reload (`FireEvent`); returns the unsubscribe. */
  subscribe(listener: FireListener): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private emit(event: FireEvent): void {
    for (const l of [...this.listeners]) l(event);
  }

  private weapon(): FireWeapon {
    const s = this.rifle.sounds;
    return { name: this.rifle.name, id: this.rifle.id, range: this.rifle.maximumRange * UNITS_PER_METRE, fireAnim: this.rifle.fireAnim ?? null, sounds: s ? { ...s } : { close: null, med: null, far: null, reload: null } };
  }

  /** One round now if the rate, the magazine and the aim allow: the hook's `shoot()`. */
  shoot(): Shot | null {
    return this.tryFire();
  }

  /**
   * WEAPON: the weapon in the hand changes (the kit's L1/L2: `./kit`). The one put away keeps its magazine and spares;
   * the one taken up has its own (full the first time); a reload in progress stops without its magazine
   * (`reloadEnd`, not completed), and the kick starts again. The same weapon changes nothing but its record (a new spawn's
   * kit: 2X's magazines, `./loadout`), which the next `refill` fills by.
   *
   * TRIGGER-SWAP fold (research 211 §10; reading, pending review): the trigger, the pull count (`pulled`, kit +0x818) and
   * the rate's timer (`wait`, kit +0x81c) are the kit's and stay -- the slot change (`FUN_005c4b10` D:L478779-478936)
   * zeroes +0x810 (D:L478836-478839, D:L478926-478929) and the throw's power +0x11c (`FUN_00592d40`, D:L478915), neither
   * of these; `FUN_005c0ae0` refuses at the count's limit (D:L476439-476441) and while +0x81c runs (D:L476446-476448).
   * A spawn's kit is `refill`'s (the trigger let go, the timer 0). Was: the wait and the pull zeroed here.
   */
  setWeapon(record: WeaponRecord): void {
    if (record.name === this.rifle.name) { this.rifle = record; return; }
    this.cancelReload('replaced');
    this.stowedMags.set(this.rifle.name, this.mags);
    this.rifle = record;
    this.reloadPending = -1;
    this.pressUntil = null;                        // LATER 72: the room's press lock is the record's
    this.roundMode_ = null;                        // the other weapon's mode (`main.ts` sets its own after)
    const kept = this.stowedMags.get(record.name);
    if (kept) this.mags = kept; else this.fillMags();
    this.kick = new RifleKick(record, this.random);
  }

  /** TRIGGER-SWAP fold: the kit's pull count in this hold (`kit+0x818`), for a hand-over (`./matchFirearm` `suspendTrigger`). */
  pulls(): number {
    return this.pulled;
  }

  /**
   * TRIGGER-SWAP fold (research 211 §10; reading, pending review): the kit's one rate timer `kit+0x81c`, set by another
   * item's use -- a rocket's launch writes its FireWait there (`FUN_005be9a0` D:L475514-475517) -- carried into the
   * firearm: the longer of the two stands, and the firearm's round waits it out (`FUN_005c0ae0` D:L476446-476448).
   */
  holdWait(seconds: number): void {
    if (seconds > this.wait) this.wait = seconds;
  }

  /**
   * PF-34 (ruling PF.R54; research 234 s4): a weapon taken from the ground into the hand's slot -- its record (the reload
   * stopped and the kick started again, as a swap's) and exactly the ring the room gave
   * (`MagazineRing.from`: the room's `kit` event, the ten slots; empty from a drop, `WEAPON_DROP_AMMO_READING`). Nothing
   * is filled: `setWeapon`'s first-draw fill and `refill` are a spawn's, never a pickup's (research 194 s2). The replaced
   * weapon left the kit, and its stowed ring is forgotten.
   *
   * TRIGGER-SWAP fold's review F2 (research 211 §10.4; reading, pending review): the trigger, the pull count (`pulled`,
   * kit +0x818) and the rate's timer (`wait`, kit +0x81c) stay, the same weapon or another -- the original's pickup into
   * the slot (`FUN_0059f0c0`'s same-family branch D:L458278-458282: `FUN_005b8fc0`, `FUN_005b8f20`, then `FUN_005bc410`,
   * no slot change) writes the slot's record (D:L473829) and, the hand's slot, zeroes +0x810 (D:L473865-473868) and the
   * throw's power (`FUN_00592d40`, D:L473854); no function on that path writes +0x818 or +0x81c. Was (a same-name
   * pickup): the wait and the pull zeroed.
   */
  takeWeapon(record: WeaponRecord, rounds: readonly number[]): void {
    const old = this.rifle.name;
    if (record.name === old) { this.cancelReload('replaced'); this.rifle = record; this.kick = new RifleKick(record, this.random); }
    else this.setWeapon(record);
    this.mags = MagazineRing.from(record, rounds);
    this.stowedMags.delete(old);
    this.stowedMags.delete(record.name);
  }

  /**
   * PF-34 (research 234 s4): a firearm's ring set from the room's ten slots -- the weapon in the hand's or a stowed one's
   * -- after an ammunition transfer, or a claim into the slot not in the hand (`replaced`: the weapon that left the kit,
   * its stowed ring forgotten). `only`: the slots the room's transfer wrote (the `kit` event's `filled`), the rest left as
   * the page holds them. With `added` (the pour, `PICKUP_POUR_READING`) each of those slots takes the amount the room
   * poured on top of the page's own count -- the magazine in the hand's weapon among them (a one-magazine weapon's): the
   * page's falls as it fires, before the room runs those commands (shots in flight), so the amount, not the room's count,
   * is exact. Without it the magazine in the hand's weapon is never set. Nothing is filled.
   *
   * The same slots go into every saved copy the ring's journal holds (LOW-2, research 223 s6; research 234 s6), each
   * copy's own magazine in the weapon skipped for the hand's ring as the live one is: a round or a reload logged before
   * this kit and refused `stale` after it replays the ring from its copy (`unlog`), which would otherwise erase the room's
   * transfer (the integration review's probe: 104 -> 88 where the room had 105). Exact for a walk-over's `filled` with
   * `added` (the pour): each amount commutes with the page's operations in flight, whatever the slot held. Without
   * `added` (a kit from before the pour), a filled slot was empty and not the room's magazine in the weapon when the kit
   * was sent, so no operation in flight from the page touched it. A claim's kit (no `filled`: every slot) is the
   * room's ring as of the commands it had run: its other slots lag the page's operations still in flight, in the live
   * ring and the copies alike (`KIT_INFLIGHT_READING`, research 234 s6).
   */
  setRing(record: WeaponRecord, slots: readonly number[], replaced?: string, only?: readonly number[], added?: readonly number[]): void {
    if (replaced !== undefined && replaced !== record.name) this.stowedMags.delete(replaced);
    const inHand = record.name === this.rifle.name;
    const ring = inHand ? this.mags : this.stowedMags.get(record.name);
    if (!ring) { this.stowedMags.set(record.name, MagazineRing.from(record, slots)); return; }
    // The pour (`kit`'s `added`, PICKUP_POUR_READING): each changed magazine takes the amount the room poured, on top of the
    // page's own count -- the magazine in the weapon among them (a one-magazine weapon's): the page's count is the room's
    // less what is in flight, so adding the room's amount keeps them apart by exactly that. The journal's copies too.
    if (only && added) {
      const cap = (n: number): number => Math.max(0, Math.min(ring.capacity, n));
      const live = ring.state();
      only.forEach((i, k) => { if (i >= 0 && i < live.slots.length) live.slots[i] = cap(live.slots[i]! + (added[k] ?? 0)); });
      ring.restore(live);
      for (const e of this.journal) {
        if (e.ring !== ring) continue;
        only.forEach((i, k) => { if (i >= 0 && i < e.before.slots.length) e.before.slots[i] = cap(e.before.slots[i]! + (added[k] ?? 0)); });
      }
      return;
    }
    const state = ring.state();
    const write = (only ?? state.slots.map((_, i) => i)).filter((i) => i >= 0 && i < state.slots.length && !(inHand && i === state.current));
    for (const i of write) state.slots[i] = slots[i] ?? 0;
    ring.restore(state);
    for (const e of this.journal) {
      if (e.ring !== ring) continue;
      for (const i of write) if (!(inHand && i === e.before.current)) e.before.slots[i] = slots[i] ?? 0;
    }
  }

  /**
   * HS-205 (OT.R59 / NET-RES.R11 (b), a labelled adaptation: the original has no reconnect): a resumed seat's two rings
   * as the room holds them -- every slot and the magazine in the weapon (`loaded`, `m_currentmag`), the named hand's
   * firearm taken up. The room answers for all it ran and forgot the rest, so nothing the page logged on these rings may
   * replay over them (`refundRound`, `restoreReload`, `undoReload`), a reload pressed and not yet begun is dropped with
   * its swap, and the ring of a weapon no longer in the kit is forgotten. A reload's or an after-shot's clip under way
   * keeps its lock (it swaps nothing more, and the room's lock runs too), as a round mode's own ring keeps its log.
   */
  layRings(
    records: readonly [WeaponRecord, WeaponRecord], rounds: readonly [readonly number[], readonly number[]],
    loaded: readonly [number, number], hand: 0 | 1,
  ): void {
    const old = new Set([this.mags, ...this.stowedMags.values()]);
    this.journal = this.journal.filter((e) => !old.has(e.ring));
    if (this.lastReload && old.has(this.lastReload.ring)) this.lastReload = null;
    if (this.reloadPending >= 0) { this.reloadPending = -1; this.pressUntil = null; this.pressOf = null; }
    if (this.takeKept?.carried?.kind === 'reload') this.takeKept = { ...this.takeKept, carried: null, pressOf: null };
    const away = hand === 0 ? 1 : 0, held = records[hand], stowed = records[away];
    this.setWeapon(held);
    const ring = this.stowedMags.get(stowed.name) ?? MagazineRing.from(stowed, rounds[away]);
    this.mags.restore({ slots: rounds[hand], current: loaded[hand] });
    ring.restore({ slots: rounds[away], current: loaded[away] });
    this.stowedMags.clear();
    if (stowed.name !== held.name) this.stowedMags.set(stowed.name, ring);
  }

  /** WEAPON: the record in the hand. */
  weaponRecord(): WeaponRecord {
    return this.rifle;
  }

  /**
   * PF-18 (ruling PF.R37; research 218 §2.1): the reload begun last is taken back -- its magazine swap undone (the ring
   * as it was before `beginReload`) and its lock gone (`reloadEnd`, not completed: the pose stops its clip) -- because
   * the room refused it: the page sent it inside the room's flinch window before its own `flinch` event arrived
   * (`./net/flinchReload` `reloadInFlinch`; `netPage.ts`'s own-flinch branch, wiring owed). Only while that reload's
   * lock still runs (a later round would have been fired from the undone magazine); false, and nothing changes, else.
   */
  undoReload(): boolean {
    const last = this.lastReload;
    if (!last || this.reloadLeft <= 0 || last.ring !== this.ring) { this.lastReload = null; return false; }
    return this.restoreReload(last.id);
  }

  /**
   * LOW-2 (web research 223 s6), rounds 2-3: the reload `id` (its `reloadStart`'s `reload`) taken back when the room
   * refused it stale (`stale`), which may reach the page long after its lock ran out, and after later rounds and
   * reloads: it leaves the ring's journal (`unlog`), the ring is put back as it stood before it and every later
   * operation on that ring replayed, as the room ran them without it. Still running, it ends as `undoReload` ends it.
   * Once; false, and nothing changes, when the journal holds no such reload or its ring is gone (a refill).
   */
  restoreReload(id: number): boolean {
    const running = this.lastReload?.id === id && this.reloadLeft > 0 && this.lastReload.ring === this.ring;
    if (!this.unlog(id, 'reload')) return false;
    if (this.lastReload?.id === id) this.lastReload = null;
    if (running) {
      this.reloadLeft = 0;
      this.emit({ type: 'reloadEnd', weapon: this.weapon(), completed: false, reason: 'rejected' });
    }
    return true;
  }

  /**
   * LOW-2 (web research 223 s6), rounds 2-3: the round `shot` (its `round` events' `shot`) given back when the room
   * refused it stale: it leaves the ring's journal and the ring is replayed without it, so the round goes back to the
   * magazine that fired it, wherever that is in the ring now. Once; false when the journal holds no such round or its
   * ring is gone (a refill: that kit's magazines are no more, so nothing is given).
   */
  refundRound(shot: number): boolean {
    return this.unlog(shot, 'fire');
  }

  /**
   * LOW-2 round 3: the ring operations the room may yet refuse stale, oldest first -- each with the ring as it stood
   * before it and whose ring it was (round 4: `weapon`, the weapon's own, in the hand or stowed since; `round`, a round
   * mode's, the kit's: `setRound`) -- the last `MAGAZINE_JOURNAL` of them (a page's bookkeeping, no game value).
   */
  private journal: {
    kind: 'fire' | 'reload'; id: number; ring: MagazineRing; of: 'weapon' | 'round'; before: { slots: number[]; current: number };
    /** NET-REFILL: a reload whose rule held when it began -- replayed as the room runs it, the walk else the refill. */
    refills?: boolean;
  }[] = [];

  private journalSerial = 0;

  /** The reload begun last and its ring (`undoReload`), or null. */
  private lastReload: { id: number; ring: MagazineRing } | null = null;

  private log(kind: 'fire' | 'reload', ring: MagazineRing, refills = false): number {
    const id = ++this.journalSerial;
    this.journal.push({ kind, id, ring, of: ring === this.roundMode_?.ring ? 'round' : 'weapon', before: ring.state(), ...(refills ? { refills } : {}) });
    if (this.journal.length > MAGAZINE_JOURNAL) this.journal.shift();
    return id;
  }

  /**
   * Takes `id` out of the journal and replays its ring without it; false when not held, or its ring is gone. A weapon's
   * ring is the kit's while it is in the hand or stowed; a round mode's is the kit's own (`setRound` hands it over, the
   * mode on or off), until the kit is refilled (`refill` clears the journal).
   */
  private unlog(id: number, kind: 'fire' | 'reload'): boolean {
    const at = this.journal.findIndex((e) => e.id === id && e.kind === kind);
    if (at < 0) return false;
    const { ring, before, of } = this.journal[at]!;
    this.journal.splice(at, 1);
    if (of === 'weapon' && ring !== this.mags && ![...this.stowedMags.values()].includes(ring)) return false;
    ring.restore(before);
    for (const e of this.journal.slice(at)) {
      if (e.ring !== ring) continue;
      e.before = ring.state();
      if (e.kind === 'fire') ring.fire();
      else if (!ring.reload() && e.refills) ring.refill();      // NET-REFILL: the room's `reload` decides alike
    }
    return true;
  }

  /**
   * WEAPON: a reload in progress stops, the magazine unchanged (`reloadEnd`, not completed); false when none ran. PAR-19
   * (research 251 section 4.2): `reason` is why (`ReloadEndReason`; an accepted end -- never `rejected`, which is
   * `undoReload`'s): the page's own cancel, the hand or the map changed, or a reaction that took the body's reload clip
   * (`reloadEndOfBody`). The magazine selected at the start stays whichever. A knock is `popClip('knock')` (PAR-28): the
   * reload's or the after-shot's clip under way ends, the kit's timer left. A flinch or a death ends only a reload under
   * way and touches nothing else (which reload a flinch replaces, and the death's cleanup, are owed: research 251
   * section 6), as a reload still waiting its delay is. A hand's change
   * (`replaced`: `setWeapon`, `takeWeapon`, `refill`) is no body's end: it clears the kit's one timer and an after-shot
   * clip whatever runs, as before PAR-19 (PARITY-1's close review: the guard on it carried a bolt's after-shot onto the
   * weapon taken up).
   */
  cancelReload(reason: Exclude<ReloadEndReason, 'complete' | 'rejected'> = 'cancelled'): boolean {
    return this.endReload(reason, false);
  }

  /** `cancelReload`'s body; LATER 530: `kept`, the take's cut, told kept (`reloadEnd`'s `kept`) for its refusal. */
  private endReload(reason: Exclude<ReloadEndReason, 'complete' | 'rejected'>, kept: boolean): boolean {
    if (reason === 'replaced') this.takeKept = null;   // LATER 526's R3: the kit moved on (a hand's change); what a take kept is no longer the timer
    if (reason === 'knock') return this.popClip('knock');
    if ((reason === 'flinch' || reason === 'death') && this.reloadLeft <= 0) return false;   // PAR-19's review: a body end never cancels a reload not under way (the room keeps its lock)
    this.reloadPending = -1;
    this.pressUntil = null;                        // LATER 72: the press's window with the pending reload
    this.afterShotPending = -1;                    // the kit's one timer (`kit+0x820`), either flag
    this.closeKitWindow();
    this.afterShotLeft = 0;
    if (this.reloadLeft <= 0) return false;
    this.reloadLeft = 0;
    this.emit({ type: 'reloadEnd', weapon: this.weapon(), completed: false, reason, ...(kept ? { kept: true as const } : {}) });
    return true;
  }

  /**
   * PAR-28 (research 251 section 12): the reload's or the after-shot's clip taken off the body -- its lock ends now, the
   * magazine selected at its start kept (`FUN_005c2a90` D:L477479-477483), one `reloadEnd` with `reason` (the pose stops
   * its clip, the still clip's life ends with it). `FUN_005a7ab0` (D:L462512-462560) answers no once no reload type is on
   * the stack and the second channel plays no moving reload, unless the kit's timer still runs (`FUN_005c2400`,
   * `kit+0x820 > 0`, D:L477159): a reload's delay (`reloadPending`) or an after-shot's lock before its clip
   * (`afterShotPending`) is left, and nothing ends. `knock`: `FUN_0057e770` clears the second channel (`FUN_005a5da0`
   * D:L440993; D:L461713-461714) and pops the stack (`FUN_0058a4d0` D:L440997), so a still, a moving or a carried
   * reload's clip and an after-shot's all end; `cancelled`: a pop of the stack alone (a climb's or a ladder's start, a
   * landing's clip), asked only while the still clip lives (`./stillReloadLife` `reloadPopped`). False when nothing ran.
   * LATER 530's review F1: a knock heard in a turret take's wait ends the clip the take kept (`takeKept.clip`), so the
   * room's refusal lays none back -- the room's knock ended the clip under way and its lock (`room.ts` `layKnock` ->
   * `endStillReload(q, true)`); the kit's timer the take kept is left, as the room's `endStillReload` leaves it while it
   * runs (`ran < lockTimer`).
   */
  popClip(reason: 'knock' | 'cancelled'): boolean {
    if (reason === 'knock' && this.takeKept) this.takeKept.clip = null;
    if (this.reloadPending >= 0 || this.afterShotPending >= 0) return false;
    if (!(this.reloadLeft > 0) && !(this.afterShotLeft > 0)) return false;
    this.reloadLeft = 0;
    this.afterShotLeft = 0;
    this.emit({ type: 'reloadEnd', weapon: this.weapon(), completed: false, reason });
    return true;
  }

  /**
   * A1 (LATER 218; the push read; research 215 s8.6 "A1"): the turret's take on the hand's kit. The trigger is let go, and
   * the reload's or the after-shot's clip is cut (the take's pop, `FUN_0058c350` D:L447983; a magazine already in stays).
   * The kit's one timer `+0x820` is handed over: the take-up zeroes `+0x810`, never it (`FUN_005c4b10` D:L478836,
   * D:L478926), so it ends on the turret's slot (`FUN_005c0fd0` D:L476549-476563 -> `FUN_005c2a90`) and the rifle's reload
   * is lost, not resumed at the release. Returned: what ran -- a reload's delay (its seconds left, the press's window's
   * end in commands, `pressUntil`, the room's `pressLock.until`, and the record's `ReloadDelay`, from which the page counts
   * the timer's end as the room's `mountKit` does, `turretReloadCountdown`) or a bolt's or a pump's after-shot -- or null.
   * The fresh review's fold 3: a reload's delay is carried under the room's own condition (`room.ts` `mountKit`: the
   * press's weapon the one in the hand and its ring unchanged since the press, LATER 72's press window -- the kit's timer
   * ending on the slot in the hand, `FUN_005c0fd0` D:L476549-476563, which the take-up leaves, `FUN_005c4b10` D:L478836,
   * D:L478926): the weapon in the hand the press's (`pressOf`) and its own ring the press's. A hand change or a ring replaced
   * already ends the delay here (`setWeapon`, `takeWeapon`, `refill`), so the test holds the two sides to one rule rather
   * than changing a reachable case; a round mode (`setRound`) leaves the ring, as the room's `KitRounds` leave `p.mags[w]`.
   * LATER 530: the clip the cut ends is kept with what the timer keeps, for the room's refusal (`mountUntake`); a reload's
   * `reloadEnd` says so (`kept`), so its layers keep their run.
   */
  mountTake(): { kind: 'reload' | 'afterShot'; seconds: number; until: number | null; delay: number } | null {
    const p = this.pressOf, pressed = p !== null && p.weapon === this.rifle.name && p.ring === this.mags;
    const carried = this.reloadPending >= 0 && pressed ? { kind: 'reload' as const, seconds: this.reloadPending, until: this.pressUntil, delay: p.delay }
      : this.afterShotPending >= 0 ? { kind: 'afterShot' as const, seconds: this.afterShotPending, until: null, delay: this.reloadDelay() } : null;
    // LATER 530 (R2 of LATER 526's second re-look): the clip under way the cut below ends -- a reload's or an after-shot's
    // lock (`reloadLeft`, `afterShotLeft`: the clip's life, `FUN_005a7ab0` D:L462512-462560) -- kept with the weapon and
    // the ring it plays for, for the room's refusal of the take (`mountUntake`).
    const clip = this.reloadLeft > 0 ? { kind: 'reload' as const, left: this.reloadLeft, weapon: this.rifle.name, ring: this.mags }
      : this.afterShotLeft > 0 ? { kind: 'afterShot' as const, left: this.afterShotLeft, weapon: this.rifle.name, ring: this.mags } : null;
    this.release();
    // The review F3 (LATER 1147): the pad reset with the trigger. The page runs no kit step while mounted (`./matchFirearm`
    // `fireFrame`), so its pad is not stepped there; the console's is, every update (`FUN_002d9ff0` D:L179137-179168), so
    // a trigger let go in the mount has read 3 then 0 by its end and a press after it reads 1 before 2. Was: the pad left
    // at 2, so that press fired on its first read.
    this.pad = 0;
    this.endReload('cancelled', clip !== null);
    this.pressOf = null;
    // LATER 526's review F5(D): what is handed over is kept for the room's refusal of the take (`mountUntake`); set after the
    // cancel above, which lets a kept take go (R3).
    this.takeKept = carried === null && clip === null ? null : { carried, pressOf: carried?.kind === 'reload' ? p : null, clip, waited: 0 };
    return carried;
  }

  /**
   * LATER 526's second re-look, R1: one frame of the take's wait. The turret's take holds the hand at once (`TurretPage.takeOwn`),
   * so `mounted()` is true throughout and `fireFrame` never runs `update` in it: the kept timer's run-down (the original's
   * `+0x820` ran on in the body) is advanced here, from `fireFrame`'s mounted branch. Nothing else of the rifle moves.
   */
  mountWait(dt: number): void {
    if (this.takeKept) this.takeKept.waited += dt;
  }

  /**
   * LATER 526's review F5(D): the timer `mountTake` handed over (once), and the time the take has stood since. LATER 530: and
   * the clip under way it cut (`clip`: its kind, its lock's seconds left, the weapon and the ring it played for).
   */
  private takeKept: {
    carried: ReturnType<FireCore['mountTake']>; pressOf: { weapon: string; ring: MagazineRing; delay: number } | null;
    clip: { kind: 'reload' | 'afterShot'; left: number; weapon: string; ring: MagazineRing } | null; waited: number;
  } | null = null;

  /**
   * LATER 526's review F5(D): the room refused the take (`./turretPage` `untook`), so the original never took: the refusal
   * tests run before the take block (`FUN_005463c0` D:L412131-412166; the block opens at D:L412188), and the kit's steps
   * (`FUN_005bc5d0`, `FUN_005c4b10`) sit in it (D:L412217-412218) -- the reload's timer `+0x820` stayed with the body and ran
   * on. Handed back what `mountTake` kept, once: a reload's delay (the press's window's end, `pressUntil` -- the page's copy
   * of the room's `pressLock.until` -- and the press's record) or an after-shot's lock, each run down by the time the take
   * stood (`mountWait`, from `fireFrame`'s mounted branch), so the timer ends as the original's did; a delay that ran out in the wait begins its reload at the
   * next update (the clip's first moments not drawn: a round trip late). Not handed back when the kit has moved on in the
   * wait (a timer or a clip pending, another weapon or ring: the page's own tells stand; `./netPage`'s undo is the backstop).
   * No wire field: the page's own record of what it handed over.
   *
   * LATER 530 (R2 of LATER 526's second re-look): and the clip under way the take cut -- a reload's or an after-shot's -- for
   * the original's clip was never popped (`FUN_0058c350` D:L447983-447992 sits in the take block) and played on: its lock
   * back with what the wait left of it (`reloadLeft` / `afterShotLeft`, on the same clock as the timer's: `mountWait`), so
   * the reload completes when the uncut clip would have, and its layers told (`reloadResume`, with that wait) to lay their
   * kept run back at the phase the wait reached. Not when it ran out in the wait (it ended as the original's did, the
   * magazine already in: `beginReload`), nor when the kit moved on (another weapon or ring, a timer or a clip since), nor
   * when a knock was heard in the wait (LATER 530's review F1: `popClip('knock')` drops it, as the room's knock ended it),
   * nor on a body dead at the refusal (`dead`: a death ends a reload under way, PAR-19's `cancelReload('death')`; the
   * original's death, `FUN_005a2490`, clears the second channel, `FUN_005a5da0` D:L459781, and pops the stack to its
   * base, `FUN_0058a4d0` D:L459803, the kit's timer untouched; so a timer is still handed back, as PAR-19 leaves a delay
   * over a death -- the room keeps its lock). At the respawn the port's `refill` clears the timer (`cancelReload('replaced')`);
   * the original's `+0x820` across a death and a respawn is unread (the respawn's `FUN_00599f00` rebuilds the slots and
   * their magazines, D:L455790-455830; no write of `+0x820` found in that chain).
   */
  mountUntake(dead = false): void {
    const k = this.takeKept;
    this.takeKept = null;
    if (!k) return;
    if (this.reloadPending >= 0 || this.afterShotPending >= 0 || this.reloadLeft > 0 || this.afterShotLeft > 0) return;
    const c = k.carried;
    if (c) {
      const left = Math.max(0, c.seconds - k.waited);
      if (c.kind === 'reload') {
        const p = k.pressOf;
        if (!p || p.weapon !== this.rifle.name || p.ring !== this.mags) return;
        this.reloadPending = left;
        this.pressUntil = c.until;
        this.pressOf = p;
        if (left > GAME_FRAME_DT) this.openKitWindow(0);
      } else {
        this.afterShotPending = left;
        if (this.roundMode_ === null) this.openKitWindow(0);
      }
    }
    const clip = k.clip;
    if (!clip || dead || clip.weapon !== this.rifle.name || clip.ring !== this.mags) return;
    const left = clip.left - k.waited;
    if (!(left > 1e-9)) return;
    if (clip.kind === 'reload') this.reloadLeft = left; else this.afterShotLeft = left;
    this.emit({ type: 'reloadResume', weapon: this.weapon(), kind: clip.kind, seconds: left, wait: k.waited });
  }

  /**
   * WEAPON: the accuracy pip's ray (`FUN_005aa6e0` -> `FUN_005b6240`, research 84 §9, §19): from the muzzle toward the
   * point under the reticle (the eye's ray's kept hit -- a body's too, `bodyAim` -- or its end at the reach), the
   * nearest hit the muzzle's query keeps, when the eye kept none or that hit is off the eye's by more than 0.008 on some
   * axis (`PIP_TOLERANCE`, D:L464339-464370) -- the world point of a blocked muzzle, or null (no muzzle, no aim, nothing
   * kept in the way). AD-2 (reconciliation C10, LATER 35): both rays take the original's admission -- the eye's ray is the
   * shot's own (`eyeStops`), the muzzle's `aimKeeps('muzzle')` (`aimQueryAdmits`, `aimHitKept`) -- so behind a fence the
   * pip and the round aim at one point and the fence is no block. The muzzle's query holds every node but the shooter's
   * (D:L470353-470358), the others' bodies with it: a body on the muzzle's segment (`FireSource.targetDistance` from the
   * muzzle, a `PERSON` 0.97 hit the rule keeps) is a hit as the hull's are, the nearer one taken.
   */
  blockedMuzzle(): Vec3 | null {
    const aim = this.source.aim(), grid = this.source.grid(), muzzle = this.source.muzzle?.() ?? null;
    if (!aim || !grid || !muzzle) return null;
    const look = unit(sub(aim.far, aim.eye));
    const reach = this.eyeReach();                                   // AD-1: the eye's aim ray's own length
    const eyeEnd: Vec3 = [aim.eye[0] + look[0] * reach, aim.eye[1] + look[1] * reach, aim.eye[2] + look[2] * reach];
    const seen = segmentHit(grid, aim.eye, eyeEnd, this.eyeStops());  // AD-2: the shot's eye filter (LATER 35)
    const body = this.bodyAim(aim.eye, look, reach, seen ? seen.t * reach : reach);
    const target: Vec3 = body ?? (seen ? [...seen.point] : eyeEnd);
    const kept = body !== null || seen !== null;                     // `bVar3`: the eye's ray kept a hit
    const toward = sub(target, muzzle);
    const length = Math.hypot(...toward);
    if (!(length > AIM_MARGIN)) return null;
    const dir: Vec3 = [toward[0] / length, toward[1] / length, toward[2] / length];
    const h = segmentHit(grid, muzzle, target, this.aimKeeps('muzzle'));
    let p: Vec3 | null = h ? [h.point[0], h.point[1], h.point[2]] : null;
    const t = this.source.targetDistance?.(muzzle, dir, length) ?? null;
    if (t !== null && Number.isFinite(t) && t > 0 && t <= length && (!h || t < h.t * length)) {
      p = [muzzle[0] + dir[0] * t, muzzle[1] + dir[1] * t, muzzle[2] + dir[2] * t];
    }
    if (!p) return null;
    if (kept && Math.abs(p[0] - target[0]) <= PIP_TOLERANCE && Math.abs(p[1] - target[1]) <= PIP_TOLERANCE
      && Math.abs(p[2] - target[2]) <= PIP_TOLERANCE) return null;
    return p;
  }

  /**
   * AD-1 (research 84 §19): the eye's aim ray's length, `aimReach` of the held item's range and the source's cap. In a
   * round mode the item is the round's record (`FUN_005c3780` through `FUN_005c6600`'s redirect, D:L479603-479660,
   * research 94 §C4: a slot mode over 3 names the round's slot), whose `Maximum_Range` is already x 10; else the firearm's.
   * Public: the reticle's pick (`./matchFirearm` `aimTarget`, NU-3b C4) is the same `FUN_005aa6e0` ray and casts as far
   * (F1 of AD-1's review).
   */
  eyeReach(): number {
    const range = this.roundMode_ ? this.roundMode_.round.record.maximumRange : this.rifle.maximumRange * UNITS_PER_METRE;
    return aimReach(range, this.source.aimCap?.() ?? null);
  }

  /**
   * INT-NET-2 (research 84 §19): the aim point on a body -- the point `distance` along the eye's unit `ray` where
   * `FireSource.targetDistance` meets the nearest body, when that is nearer than the hull's hit (`world`, the distance
   * along the ray; `reach` when none) -- or null, the hull's point standing. `FUN_005aa6e0` keeps the nearest hit of
   * either kind (D:L464164-464170); a wall in front of the body wins.
   */
  private bodyAim(eye: Vec3, ray: Vec3, reach: number, world: number): Vec3 | null {
    // AIM_BEHIND_SHOOTER_OWNER: the query starts abreast of the shooter, so a body between the camera and him is passed.
    const skip = this.behindShooter(eye, ray, reach);
    const from: Vec3 = skip > 0 ? [eye[0] + ray[0] * skip, eye[1] + ray[1] * skip, eye[2] + ray[2] * skip] : eye;
    const found = this.source.targetDistance?.(from, ray, reach - skip) ?? null;
    const t = found === null ? null : found + skip;
    if (t === null || !Number.isFinite(t) || !(t > 0) || !(t < world)) return null;
    return [eye[0] + ray[0] * t, eye[1] + ray[1] * t, eye[2] + ray[2] * t];
  }

  /**
   * AIM_BEHIND_SHOOTER_OWNER (the owner's departure, MISSION OT.R212 (15), 2026-12-07; research 84 §19a): how far
   * along the eye's unit `ray` it runs before it is abreast of the shooter's own axis (`FireSource.startBody`'s feet,
   * measured across the ground) -- 0 where the eye is at or past it (first person, the scope), the look is straight up or
   * down, or there is no body. The port's eye leaves the third-person camera and keeps the nearest body, as §19 reads the
   * original's (r0001 `FUN_005aa6e0`): in a recorded match of the port (2026-12-06) a teammate standing where the camera
   * sat became the aim point and the round left the muzzle backwards into him. Whether the original's round leaves toward
   * such a body is unread (§19a). A body ahead of the axis -- one pressed against the shooter, short of the muzzle,
   * included -- is aimed at as before.
   */
  private behindShooter(eye: Vec3, ray: Vec3, reach: number): number {
    const feet = this.source.startBody?.()?.feet ?? null;
    if (!feet) return 0;
    const flat = ray[0] * ray[0] + ray[2] * ray[2];
    if (!(flat > 1e-6)) return 0;
    const t = ((feet[0] - eye[0]) * ray[0] + (feet[2] - eye[2]) * ray[2]) / flat;
    return t > 0 && t < reach ? t : 0;
  }

  /**
   * P12 (SW-2): the bodies on a round's line from `from` along the unit `dir` within `reach`, each a surface of the walk
   * at `BODY_PENETRATION` tagged BODY_STOP (no mark, no through-surface): every body `FireSource.bodyDistances` names,
   * else none; and `stop`, the body the round was aimed at (the reticle's, or the nearest on its own leg), unless a
   * listed body lies at or before it -- the round's line ends on the aim body's surface, so a listed one at or before
   * that point is it, or one in front of it.
   */
  private bodySurfaces(from: Vec3, dir: Vec3, reach: number, stop: number | null): ExtraSurface[] {
    const ok = (t: number): boolean => Number.isFinite(t) && t > 0 && t < reach;
    const listed = (this.source.bodyDistances?.(from, dir, reach) ?? []).filter(ok);
    if (stop !== null && ok(stop) && !listed.some((t) => t <= stop + AIM_MARGIN)) listed.push(stop);
    const back: Vec3 = [-dir[0], -dir[1], -dir[2]];
    return listed.sort((a, b) => a - b).map((t): ExtraSurface => ({
      distance: t, penetration: BODY_PENETRATION, point: [from[0] + dir[0] * t, from[1] + dir[1] * t, from[2] + dir[2] * t], normal: [...back], tag: BODY_STOP,
    }));
  }

  /**
   * `R`: the next magazine with rounds, `RELOAD_DELAY` from now; false when there is no other magazine with rounds, a
   * reload is already asked for or running, or an action holds the weapon (a swap: `FireSource.ready`).
   *
   * The game's chain reads no fullness anywhere (`FUN_00594cf0` 453459-453463 -> `FUN_005c32b0` 477655-477679 ->
   * `FUN_005c0fd0` 476549-476561 -> `FUN_005c2a90`; its walk from `m_currentmag + 1`, 477462-477483, is the only gate on
   * the magazines): a full magazine reloads whenever another slot holds rounds. The request itself is refused only
   * while `FUN_005a7ab0` answers (453461: the swap/action lock -- `ready`; M4: an after-shot clip playing is such an
   * action). PAR-88 (research 251 §12.3): it answers too while the kit's one timer runs (`FUN_005c2400`, `kit+0x820`,
   * D:L462522-462523) -- a reload's delay or a bolt's or a pump's lock (`afterShotPending`, `FUN_005c5340`
   * D:L479329-479342) -- so R in the lock is refused, not a rewrite of the timer (was: "the reload replaces it"). The
   * refusal keeps nothing: R is the press's first frame (`FUN_002c64e0(6)` == 1, `FUN_002d9ff0` D:L179137-179169) and
   * D:L453460-453463 has no else.
   */
  reload(): boolean {
    if (this.source.reloadTaken?.()) return false;                // TURRET-AMMO: mounted, R is the turret's
    if (this.source.itemUp?.()) return false;                     // GRENADE-RELOAD: R is the item's slot (RELOAD_ITEM_UP_READING)
    if (this.source.launcherUp?.()) return false;                 // GRENADE-RELOAD fold: R is the round's slot (RELOAD_LAUNCHER_UP_READING)
    // NET-REFILL (research 312 §2.2): online the walk finding nothing refills a refill weapon (`reloadable`), so R on its
    // part-spent or empty last magazine is taken as any reload.
    if (this.reloadLeft > 0 || this.reloadPending >= 0 || this.afterShotPending >= 0 || this.afterShotLeft > 0 || !this.reloadable()) return false;
    if (this.source.ready && !this.source.ready()) return false;
    this.pressReload();
    return true;
  }

  /** LATER 72: the delay timer started by a press (`FUN_005c32b0`), told (`reloadPress`) so the page's net tells the room. */
  private pressReload(): void {
    this.reloadPending = this.reloadDelay();
    this.pressOf = { weapon: this.rifle.name, ring: this.mags, delay: this.reloadPending };   // A1 fold 3: the room's `pressLock`
    // HS-059 part 1: R's delay of a frame or less is spent in R's own frame (D4:L494403-494407 before D4:L518305-518325).
    if (this.reloadPending > GAME_FRAME_DT) this.openKitWindow(0);
    this.emit({ type: 'reloadPress', weapon: this.weapon(), seconds: this.reloadPending });
    // LATER 330 / 1743: UNREACHABLE at the shipped 'next', and one frame SHORT if reached (it runs a frame down at the
    // press, before any read of R): kept only as the rejected reading's shape; see RELOAD_PRESS_FRAME_READING.
    if (RELOAD_PRESS_FRAME_READING === 'same') { this.frameTimed = true; this.kitTimerStep(0); }
  }

  /** LATER 72: online, the reload's delay window's end in commands (the room's `pressLock.until`), from the page's net. */
  setPressWindow(until: number | null): void {
    this.pressUntil = until;
  }

  /**
   * NU-1b B1 (research 313 section 1.3; `./traversal` `CLIMB_OFFER_GATE_READING`): the reload lock the climb's offer is
   * refused under (`FUN_005b4340(actor, 2)` D:L469416; the walk's `Walker.climbLock`) as the room counts it (its
   * `reloadUntil`): a reload's clip under way, a bolt's or a pump's timer and its after-shot clip. NU-1b's review F1: not
   * the reload's delay timer (`CLIMB_LOCK_RELOAD_DELAY_READING` 'counted', `kit+0x820` D:L462522-462523): LATER 72,
   * online by the press's window on the walk's command `cmd` (the room's `pressLock`), offline by its time.
   */
  reloadLocked(cmd?: number): boolean {
    // LATER 72: the delay timer counted -- online by the press's window on the command `cmd` the walk runs (the room's
    // commands), else by the timer's time.
    const delay = this.pressUntil !== null && cmd !== undefined ? cmd < this.pressUntil
      : CLIMB_LOCK_RELOAD_DELAY_READING === 'counted' && this.reloadPending >= 0;
    return delay || this.reloadLeft > 0 || this.afterShotPending >= 0 || this.afterShotLeft > 0;
  }

  /**
   * L50 (`./traversal` `LEAN_RELOAD_GATE_READING`; the fable review's F1, reading, pending review): IsReloading (r0004
   * 0x5ad790, r0001 `FUN_005a7ab0` D:L462512-462565), the lean's gate -- narrower than `reloadLocked`: the kit's timer
   * (`FUN_005c2400`, `kit+0x820 > 0`, D:L477156-477159: the reload's delay -- online by the press's window on the command
   * `cmd`, offline by its time, with no `CLIMB_LOCK_RELOAD_DELAY_READING` condition -- or a bolt's or a pump's lock), else
   * a reload or after-shot clip under way that IsReloading counts (`clipCounted`: not the shotgun's moving reload or pump,
   * D:L462548-462553).
   */
  isReloading(cmd?: number): boolean {
    const delay = this.pressUntil !== null && cmd !== undefined ? cmd < this.pressUntil : this.reloadPending >= 0;
    return delay || this.afterShotPending >= 0 || ((this.reloadLeft > 0 || this.afterShotLeft > 0) && this.clipCounted);
  }

  /**
   * HS-059 part 1 (`./traversal` `PEEK_HOLD_CONTINUES_READING`; r0004; reading, pending review): whether the walk's command
   * `cmd` starts with the kit's timer still above 0 (`FUN_005c98d0` D4:L519157-519163) and no clip pushed yet: a bolt's or a
   * pump's lock from a covered shot, or a reload's delay longer than a game frame. NOT a launched round's lock
   * (`launch`): left as it was, a reading not built (research 86 s7.2).
   */
  kitTimer(cmd: number): boolean {
    const k = this.kitWindow;
    if (k === null || cmd <= k.from) return false;
    return k.until === null ? this.reloadPending >= 0 || this.afterShotPending >= 0 : cmd <= Math.max(k.until, k.from + k.least);
  }
  private openKitWindow(least: 0 | 1): void {
    this.kitWindow = { from: this.source.command?.() ?? -Infinity, until: null, least };
  }
  private closeKitWindow(): void {
    const k = this.kitWindow, at = this.source.command?.();
    if (k?.until === null) { if (at === undefined) this.kitWindow = null; else k.until = at; }
  }

  /**
   * WEAPON (research 91 §4.3): a spawn's fresh kit -- a respawn and every round's start rebuild it at `Ammo_Capacity` x
   * `NumMags` (`FUN_00598b90` -> `FUN_00599b60` 455604-455700 -> `FUN_00599f00` 455760-455800), as the server's room
   * does: every weapon's magazines full again, the first in the weapon, a reload cut short. The marks stay (they are
   * the world's, not the kit's; a round's end drops them, `clearMarks`).
   */
  refill(): void {
    this.journal = [];                                            // LOW-2: the old kit's magazines are no more
    this.lastReload = null;
    this.cancelReload('replaced');
    this.release();
    this.pulled = 0;                                              // a fresh kit's pull count (LATER 1147: `release` keeps it)
    this.pad = 0;                                                 // the review F3: the pad reset with the trigger (below)
    this.stowedMags.clear();
    this.fillMags();
    this.wait = 0;
    this.kick.reset();
  }

  /**
   * The test room's infinite ammo (`./devPanel`): the magazine in the weapon is full again, and a reload the empty
   * round asked is cancelled, so a spare is not taken. The trigger and the rate stay. A browser adaptation, a
   * development instrument with no original: called only from `./devPanel` (`devRefillEmptied`,
   * `devRefillMagazine`), which `./main` loads only under its release-folded gate, so the game never calls it
   * (`devPanelGate.test.ts`).
   */
  replenishMagazine(): void {
    this.cancelReload('replaced');
    this.ring.refill();
  }

  /**
   * `FUN_005c2a90`: the reload begins -- the next magazine goes in at once (decomp 477483: **the magazine is refilled at
   * the start**; the old one keeps its rounds in the ring), the reload sound plays (`reloadStart`), and for the clip's
   * length (`FireSource.reloadSeconds`, else `RELOAD_SECONDS_PLACEHOLDER`) no round leaves (`FUN_005a7de0` via `FUN_005a7ab0`).
   */
  private beginReload(): void {
    this.reloadPending = -1;
    this.closeKitWindow();
    // FUN_005c2a90's gates (477392-477397, 477410): refused in the air (body +0x105e bit 5), while an action holds the
    // weapon (FUN_005a7ab0) or with the binoculars up (+0x200 == 4); the timer is spent either way (FUN_005c0fd0 476557-476559 clears it), so the ask is dropped.
    if (this.source.airborne?.() || (this.source.ready && !this.source.ready()) || this.source.reloadRefused?.()) return;
    if (this.source.flinching?.()) return;                       // PF-18: FUN_005b4340(actor, 3), D:L477394-477407
    if (this.netRule === null && this.source.knockCovered?.()) return;   // HS-064 part 2: offline alone, D4:L510832
    if (CLIMB_RELOAD_REFUSED_READING === 'refused' && this.source.climbHolds?.()) return;   // NU-1b B5: D:L477404, D:L469517
    // The ring is the one the mode redirects to when the reload *lands*: `FUN_005c2a90` (L477408-477440) looks up the
    // slot's mode (`kit+0x6fc`) and the round slot then, not when it was asked -- a mode switched meanwhile takes it.
    const ring = this.ring;
    // NET-REFILL (research 312 §2.2 item 3, §2.3): the walk finding nothing, online a refill weapon has the magazine in
    // the weapon refilled (`FUN_005c2a90` D:L477498-477500, D:L477525-477527) and goes on as an ordinary reload (the
    // clip and the sound, D:L477501-477509): the room's `reload` decides alike (`./net/netRefill`).
    const refills = this.refills();
    if (!ring.canReload() && !refills) return;
    const id = this.log('reload', ring, refills);                // PF-18, LOW-2: what `undoReload` / `restoreReload` take back
    if (!ring.reload()) ring.refill();
    this.lastReload = { id, ring };
    // M4: the class's clip (`FUN_005a82e0`: the shotgun reload for the 870 and the bolts, `Rifle m203 reload` in a
    // round mode), over the record's `ReloadTime` when still (the round's in a round mode: none has one).
    const family = this.family(false);
    const clip = this.source.reloadSeconds?.(family, this.roundMode_ ? 0 : this.rifle.reloadTime ?? 0) ?? null;
    this.reloadLeft = clip !== null && clip > 0 ? clip : RELOAD_SECONDS_PLACEHOLDER;
    this.clipCounted = this.source.reloadCounted?.(family) ?? true;   // L50 fold F1: IsReloading's clips
    this.emit({ type: 'reloadStart', weapon: this.weapon(), seconds: this.reloadLeft, family, reload: id });
  }

  /**
   * `FUN_005c3000` (L477551-477650), the bolt's or the pump's lock run out: the after-shot clip (`FUN_005a82e0(body, 1)`:
   * the pump on the shotgun class, the shotgun reload on a bolt, `Rifle m203 reload` in a round mode) and the held
   * weapon's `ReloadAfterShotSound` (`+0xa0`, the kit's selected slot's record). The clip is a reload action: the fire
   * waits it out (`FUN_005a7ab0` L462527-462540 -- `PUMP_BLOCKS_FIRE_READING`, `./firearms`). Without the clips, no hold.
   */
  private beginAfterShot(): void {
    this.afterShotPending = -1;
    this.closeKitWindow();
    const family = this.family(true);
    // B-18 F1: under a `dive_to_prone` top no clip is pushed (`FUN_005b4340` D:L469334-469335) and `FUN_005a7ab0` holds
    // the fire past the timer only while one is (D:L462522-462555): the lock ends here, at the timer (was: the clip's
    // length after it). The room's twin: `room.ts` `afterShotPick`. Not in a round mode: the room's M203 after-shot is
    // still picked at the round (`AFTER_SHOT_DIVE_FIRE_LOCK_READING`, `./reloadClip`), so the page keeps its lock there.
    const dive = this.roundMode_ === null && this.source.diving?.() === true;
    const clip = dive ? null : this.source.reloadSeconds?.(family, this.roundMode_ ? 0 : this.rifle.reloadTime ?? 0) ?? null;
    this.afterShotLeft = clip !== null && clip > 0 ? clip : 0;
    this.clipCounted = dive || (this.source.reloadCounted?.(family) ?? true);   // L50 fold F1: IsReloading's clips
    this.emit({ type: 'afterShot', weapon: this.weapon(), sound: this.rifle.afterShotSound ?? null, family, seconds: this.afterShotLeft });
  }

  /**
   * LATER 330 (reading, pending review): one game frame of the kit's other timer `+0x820` -- a reload's delay
   * (`reloadPending`) or a bolt's or a pump's lock (`afterShotPending`) -- run down by the frame's dt in float32 and ended
   * on the frame it goes below 0, the reload (`FUN_005c2a90`) or the after-shot (`FUN_005c3000`) begun then
   * (`FUN_005c0fd0` D:L476550-476560; the count the room's bots take, `match/src/bots/roles.ts` `botFireFrames`). Was: run
   * down a browser frame at a time, so its end came up to a game frame early on a fast page. A clip begun here runs on the
   * page's time (`FUN_005a7ab0`'s lock, the pose's clip) as before: a reload's counted from the command its `reloadStart`
   * is named on, the frame's last, as the room counts its lock (LATER 1599: at most a tick behind the frame's end; was the
   * page frame's start), an after-shot's from the next.
   */
  private kitTimerStep(dt: number): void {
    const f = Math.fround, frame = f(GAME_FRAME_DT);
    if (this.reloadPending >= 0) {
      this.reloadPending = f(f(this.reloadPending) - frame);
      if (!(this.reloadPending < 0)) return;
      this.beginReload();
      if (this.reloadLeft > 0) {
        // LATER 1599: the reload is named at the frame's LAST command (`./net/firearmWire`), and the room counts its lock
        // from there: at most that command's own tick is behind it. Was: the whole frame's `dt` -- the same at 60 a second
        // and above; below, the lock counted from the frame's start and ended before the room's.
        this.reloadLeft -= Math.min(dt, TICK);
        if (this.reloadLeft <= 1e-9) {
          this.reloadLeft = 0;
          this.emit({ type: 'reloadEnd', weapon: this.weapon(), completed: true, reason: 'complete' });
        }
      }
    } else if (this.afterShotPending >= 0) {
      this.afterShotPending = f(f(this.afterShotPending) - frame);
      if (this.afterShotPending < 0) this.beginAfterShot();
    }
  }

  /**
   * One frame, before it is drawn: the reload, the rate's wait, a held trigger's rounds, the scoped kick, and the
   * tracer's one frame -- a tracer lit since the last frame is drawn in this one and gone in the next.
   */
  update(dt: number): number {
    this.takeKept = null;                                           // LATER 526's R3: the rifle updates only unmounted -- the take was accepted and is released; its wait ran in `mountWait`
    // LATER 330: the timer runs down at the game-frame steps below (`kitTimerStep`); one already spent (`mountUntake`'s
    // timer that ran out in the take's wait) begins at once, as before.
    // Begun here, its reload is named at this frame's last command as `kitTimerStep`'s is, so no more of the frame is its.
    let begun = false;
    if (this.reloadPending >= 0 && this.reloadPending <= 1e-9) { this.beginReload(); begun = true; }
    if (this.afterShotPending >= 0 && this.afterShotPending <= 1e-9) this.beginAfterShot();
    // PF-18: the clip's cut (`FireSource.reloadCut`) ends the lock at the clip's life -- the pose's step ran before this
    // frame's update (`main.ts`), so the life left counts from this frame's end, past which the margin holds.
    const cut = this.reloadLeft > 0 || this.afterShotLeft > 0 ? this.source.reloadCut?.() ?? null : null;
    this.lockOpen = 0;
    if (this.reloadLeft > 0) {
      const held = this.reloadLeft;
      this.reloadLeft -= begun ? Math.min(dt, TICK) : dt;
      if (cut && this.reloadLeft > 1e-9) this.reloadLeft = Math.min(this.reloadLeft, cut.left + RELOAD_CUT_MARGIN_S);
      if (this.reloadLeft <= 1e-9) {
        this.reloadLeft = 0;
        this.lockOpen = held;                                       // LATER 1599
        this.emit({ type: 'reloadEnd', weapon: this.weapon(), completed: true, reason: 'complete' });
      }
    }
    // M4: the bolt's or the pump's clip after its lock (the lock is the kit's timer: `kitTimerStep`).
    if (this.afterShotLeft > 0) {
      const held = this.afterShotLeft;
      this.afterShotLeft -= dt;
      if (cut && this.afterShotLeft > 1e-9) this.afterShotLeft = Math.min(this.afterShotLeft, cut.left + RELOAD_CUT_MARGIN_S);
      if (this.afterShotLeft <= 1e-9) { this.afterShotLeft = 0; this.lockOpen = held; }   // LATER 1599
    }
    this.presentationFrame();
    // LATER 326 (reading, pending review): the kit's frame (`FUN_005c0fd0`) runs once a game frame -- the gate
    // (`FUN_005c0ae0` D:L476446-476448: no round while the timer is above 0), a held trigger's one round, then the timer
    // run down and clamped at 0 (D:L476644-476646) -- so the browser's time is stepped in whole game frames
    // (`GAME_FRAME_DT`, as PF-02's camera regrow) and a round sets the timer (`pullRound`). Each step is a frame's
    // boundary: the frame that ended runs its timer down, then the next frame's pad read and gate (LATER 1147: every
    // trigger round at a step, none at the press). Online a round names the
    // frame's last command, as before (its claim is the frame's camera, that command's look: the walk spreads a frame's
    // turn over its ticks, NET-LOOK round 3); two rounds of one long frame share it, the second refused 'rate' as before
    // -- LATER 338: each round named at its own game frame with that tick's look. A frame longer than the page's clamp
    // (0.1 s, PAR-24) runs no more than the clamp's steps: a hitch's rounds come later, never closer. Was: `wait -= dt` a browser frame and `wait +=`
    // the rate a round, the leftover carried -- rounds up to a frame early against the rate, refused 'rate' by the room
    // and its cone left behind (game 195, #455), and faster than the original on a fast page.
    const before = this.gameTime;                         // LATER 338: the time since the last step, at this frame's start
    this.gameTime += dt;
    const steps = Math.floor((this.gameTime + 1e-9) / GAME_FRAME_DT), left = Math.max(0, this.gameTime - steps * GAME_FRAME_DT);
    let fired = 0;
    for (let k = 0; k < steps; k++) {
      // LATER 338: the step's own moment in this page frame -- its round named at the walk's tick there, on its camera.
      const at = (k + 1) * GAME_FRAME_DT - before;
      // The frame that ended: its run-down (D:L476644-476646) -- LATER 330: only if it ran its fire tick (`frameTimed`).
      if (!this.frameTimed) this.wait = Math.max(0, this.wait - GAME_FRAME_DT);
      // LATER 1147 (research 443 §1; reading, pending review): the next frame's pad read, the controller before the kit
      // (`FUN_005506a0` D:L417905-417907) -- the button stepped once a game frame (`FUN_002d9ff0` D:L179137-179168) whatever
      // the kit does in that frame. The build models the DIGITAL path only: `FUN_00594cf0`'s pressure branch
      // (D:L453478-453540, ctrl+0x118 moved from an analog value) is not modelled -- research 443 §3.0,
      // `TRIGGER_PRESSURE_BRANCH`, a named unknown.
      this.pad = padStep(this.pad, this.held);
      // LATER 330: the next frame's `+0x820` running -- run down, perhaps ended -- and no fire tick in it (no gate, no count
      // clear: D:L476549-476566).
      this.frameTimed = this.reloadPending >= 0 || this.afterShotPending >= 0;
      if (this.frameTimed) { this.kitTimerStep(dt); continue; }
      // LATER 1147: a read not held clears the pull's count -- ctrl+0x118 is stepped from the held answer alone and reads 0
      // or 3 whenever it is false, every pad state but 2 (`FUN_00594cf0` D:L453543-453565; the review F1), and 0 or 3
      // clears the count (`FUN_005c0ae0` D:L476380-476382, D:L476399-476400).
      // [reading] `PULL_COUNT_CLEAR_AIM_GATE_READING` (research 443 §3.1; the main controller 581a5036's ruling,
      // 2026-11-17): the port clears on "not held" at every untimed step, unconditionally. The original clears only
      // inside `FUN_005c0ae0`, reached when `FUN_005c1970` answers (D:L476564-476567). `FUN_005c1970` is not read
      // whole (held with LATER 1143), so where it refuses the two may differ; its whole read decides.
      if (!padHeld(this.pad)) this.pulled = 0;
      // The next frame's gate and its round: the trigger read held -- state 2, the second read that sees the press
      // (`FUN_002c60c0` D:L166671-166686; measured online, research 443 §1) -- and the timer spent (D:L476446-476448).
      if (padHeld(this.pad) && this.wait <= 1e-9 && this.pullRound(at)) fired++;
      // LATER 179 / 48: the kit frame's dry branch, when no round left this frame (`FUN_005c0ae0` 0, D:L476569-476573) --
      // so on the frame after the emptying round, never on its own; a round since the last step (the hook's `shoot`) is
      // this step's.
      if (this.shots === this.shotsSeen) this.dryFrame();
      this.shotsSeen = this.shots;
    }
    this.gameTime = left;
    // LATER 1147: every trigger round leaves at a kit step, named at its step's tick (LATER 338). A gate `pullRound` reads
    // on the page's own time (the raise, LATER 180; a reload's or a bolt's clip, the swap's `ready`, the binoculars, the
    // aim) lifting between steps lets the held round go at the next step, as the console's kit reads its gates only in
    // its frame. Was (LATER 326, B135's re-gate): the round on the page frame the gate lifted, the kit's clock restarted
    // there.
    if (fired > 0) this.tracerDrawnInFrame();           // lit in this frame: drawn in it, gone in the next
    const look = this.source.look?.() ?? null;
    const ticks = !this.gun?.kickTicks || this.gun.kickTicks();   // research 84 §8: the kick ticks only scoped
    if (look && ticks) {
      const turn = this.kick.frame(dt, look.pitch, look.pitchPush ?? 0);
      if (turn !== 0) this.source.kickPitch?.(turn);
    } else this.kick.reset();
    return fired;
  }

  state(): FireState {
    return {
      shots: this.shots,
      magazine: {
        rounds: this.rounds, capacity: this.ring.capacity, spare: this.spare, reloading: this.reloadLeft > 0 || this.reloadPending >= 0,
        // NET-REFILL N4: the hand's record's class (`FUN_005c8040`: the slot in the hand, a round mode's carrier), online.
        ...(this.netRule !== null && netMagsHidden(this.rifle.id, this.netRule) ? { magsHidden: true as const } : {}),
      },
      lastHit: this.lastHit ? { ...this.lastHit, point: [...this.lastHit.point], normal: [...this.lastHit.normal] } : null,
      ...this.presentationStats(),
      kick: this.kick.stats(),
      afterShot: this.afterShotPending >= 0 || this.afterShotLeft > 0,
    };
  }

  /** A new map: the marks go, the magazines are full again. */
  reset(): void {
    if (this.reloadLeft > 0) this.emit({ type: 'reloadEnd', weapon: this.weapon(), completed: false, reason: 'replaced' });
    this.clearMarks();
    this.stowedMags.clear();
    this.fillMags();
    this.reloadPending = -1;
    this.pressUntil = null;                        // LATER 72
    this.reloadLeft = 0;
    this.afterShotPending = -1;
    this.kitWindow = null;
    this.afterShotLeft = 0;
    this.wait = 0;
    this.held = false;
    this.pad = 0;                                  // LATER 1147
    this.lastHit = null;
    this.pulled = 0;
    this.kick.reset();
    this.resetPresentation();
  }

  /**
   * `R` on `target` while walking (the aim is there), ignored with a modifier -- Ctrl+R stays the browser's -- and on repeat.
   * RB-8 (OT.R114, RB.R4): `kbm`, a page's opt-in (the test room's `kbmAllowed`), attaches the keys in every build and is asked again at each press.
   */
  bindKey(target: EventTarget = globalThis, kbm: (() => boolean) | null = null): void {
    this.unbindKey();
    this.kbm = kbm;
    if (import.meta.env.DEV || kbm !== null) {                       // OT.R29: the keys a development build's only; RB-8: or a `kbm` page's
      if (import.meta.env.DEV) keyboardSite('s2u-kb-fire');
      target.addEventListener('keydown', this.onKey as EventListener);
    }
    this.bound = target;
  }

  /** RB-8: the page's keyboard opt-in given at `bindKey`, else null. */
  private kbm: (() => boolean) | null = null;

  unbindKey(): void {
    this.bound?.removeEventListener('keydown', this.onKey as EventListener);
    this.bound = null;
  }

  private readonly onKey = (e: KeyboardEvent): void => {
    if (!import.meta.env.DEV && !this.kbm?.()) return;
    if (e.code !== 'KeyR' || e.ctrlKey || e.metaKey || e.altKey || e.repeat || !this.source.aim()) return;
    const target = e.target;
    if (typeof HTMLElement !== 'undefined' && target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'SELECT')) return;
    e.preventDefault();
    this.reload();
  };

  private tryFire(at?: number): Shot | null {
    if (this.wait > 1e-9 || this.reloadLeft > 0 || this.reloadPending >= 0 || this.rounds <= 0) return null;
    // M4: the kit's lock after a bolt's or a pump's round (`FUN_005c1970` is not called while `kit+0x820` runs) and
    // the after-shot clip it plays (`FUN_005a7de0` via `FUN_005a7ab0`).
    if (this.afterShotPending >= 0 || this.afterShotLeft > 0) return null;
    if (this.source.ready && !this.source.ready()) return null;          // WEAPON: no round mid-swap (`./kit`)
    if (this.source.fireRefused?.()) return null;                         // FUN_005be9a0: none in the binoculars
    // LATER 338: a step's round on its own tick's camera, named at that tick's command; else the frame's aim.
    const ticked = at !== undefined ? this.source.tickAim?.(at) ?? null : null;
    const aim: FireAim | null = ticked ? { eye: ticked.eye, far: ticked.far } : this.source.aim(), grid = this.source.grid();
    if (!aim || !grid) return null;
    if (this.roundMode_) return this.launch(aim, grid, this.roundMode_);
    // M4: a pull's rays (`FUN_005be9a0` L475580-475677): the round's `NumProjectilesFired` -- the 12 gauge's 4, each
    // its own cone draw (the controller's `+0x74` per pellet) and path -- then one shell off the magazine (L475608).
    const n = pelletsOf(this.rifle);
    const volley: ReturnType<FireCore['ray']>[] = [];
    for (let i = 0; i < n; i++) volley.push(this.ray(aim, grid));
    const roundId = this.log('fire', this.ring);                 // LOW-2: what `refundRound` gives back
    this.ring.fire();
    const left = this.rounds;
    if (left <= 0) {
      // LATER 179 (research 94 §C1.1): `FUN_005c5340` arms `ReloadDelay` unmounted only at 0 before the spend
      // (D:L479296-479300, D:L479317-479320) -- a shotgun's pellets after the first, its shell spent at the first
      // (D:L475604-475624) -- so a pull of one projectile arms nothing at its last round: its empty magazine reloads from
      // the dry branch (`dryFrame`). Mounted, the turret's (`./turretPage`). `reloadable` as before (NET-REFILL: online the
      // timer lands on the refill). Was: every firearm armed here (research 94's old "== 1").
      if (n > 1 && this.reloadable()) this.pressReload();
    } else {
      // M4: the bolt's or the pump's lock (`FUN_005c5340` L479321-479343, `./firearms` `afterShotLock`).
      const lock = afterShotLock(this.rifle.id, this.rifle, left, this.rifle.id);
      if (lock !== null) { this.afterShotPending = lock; this.openKitWindow(1); }   // HS-059 part 1: not `launch`'s
    }
    this.shots++;
    this.wait = this.gun ? this.gun.interval(this.rifle.fireWait) : this.rifle.fireWait;   // LATER 326: set (D:L475488), not added
    const first = volley[0]!;
    // The surface it stopped on, or -- went through everything and was spent in the air -- the last it struck.
    this.lastHit = first.shot.hit ?? first.through[first.through.length - 1] ?? null;
    // EFFECTS: the game's rule, when one is set (`setTracerRule`): the M4A1 SD draws none (research 89 §6).
    // The travelling model replaces the line when `setTracerModel` says the map can draw it (research 89 §19).
    const tracer = !this.tracerRule || this.tracerRule(this.rifle.id, this.shots);
    const tracerKind = tracerKindFor(this.rifle.id, true);
    if (tracer && !this.tracerModel?.(tracerKind)) this.drawTracer(first.tracerFrom ?? first.shot.from, first.dir, first.shot.to, first.fromMuzzle);
    const aimNow = this.source.look?.() ?? null;
    if (aimNow && (!this.gun?.kickStarts || this.gun.kickStarts())) this.kick.round(aimNow.pitch, aimNow.stance);
    volley.forEach(({ shot, ray, at, through, tracerFrom }, i) => {
      const hit = shot.hit;
      this.emit({
        type: 'round', weapon: this.weapon(), from: [...shot.from], to: [...shot.to], hit: hit !== null, rounds: left,
        eye: [...aim.eye], aim: [...ray], ...(at ? { at: [...at] as Vec3 } : {}), ...(ticked ? { seq: ticked.seq } : {}),
        normal: hit ? [...hit.normal] : null, material: hit?.material ?? null,
        ...(through.length ? { through: through.map((t) => ({ point: [...t.point] as Vec3, normal: [...t.normal] as Vec3, material: t.material ?? null })) } : {}),
        ...(n > 1 ? { pellet: i, pellets: n } : {}), shot: roundId,
        ...(tracer && i === 0 ? { tracer: true as const, tracerKind } : {}),
        ...(tracerFrom ? { tracerFrom: [...tracerFrom] as Vec3 } : {}),   // LATER 366: a walled muzzle's tracer start
      });
    });
    return n > 1 ? { ...first.shot, volley: volley.map((v) => v.shot) } : first.shot;
  }

  /**
   * M4 (research 94 §C4.2): a round mode's pull -- the eye's ray through the cone (the pellet loop's draw, `FUN_005be9a0`
   * L475598, one for a round) finds the aimed point; the round leaves `firepoint_203` (`FIREPOINT_203_READING`) along
   * the direction lofted onto it at the round's `Muzzle_Velocity` (`FUN_005bf8a0` L475688-475740, the player's own
   * controller: `loftAim`); one round off the round's slot; the round record's `FireWait` (`FUN_005c09f0` with the
   * redirected record); its lock after (`afterShotLock`: the M203 rounds' 0.5, none on the MGL).
   */
  private launch(aim: FireAim, grid: Grid, mode: FireRound): Shot {
    const look = unit(sub(aim.far, aim.eye));
    const ray = this.gun ? unit(this.gun.round(look)) : look;
    const reach = this.eyeReach();                                   // AD-1: the round's record, floored and capped
    const eyeEnd: Vec3 = [aim.eye[0] + ray[0] * reach, aim.eye[1] + ray[1] * reach, aim.eye[2] + ray[2] * reach];
    const seen = segmentHit(grid, aim.eye, eyeEnd, this.eyeStops());
    // The loft aims at `FUN_005aa6e0`'s hit (`+0x3c0`, D:L464277; `FUN_005bf8a0` from D:L475574): a body's too (§19).
    const target: Vec3 = this.bodyAim(aim.eye, ray, reach, seen ? seen.t * reach : reach) ?? (seen ? [...seen.point] : eyeEnd);
    const FIREPOINT = FIREPOINT_203_READING === 'firepoint' ? this.source.muzzle?.() ?? null : null;
    const from: Vec3 = [...(this.source.launchPoint?.() ?? FIREPOINT ?? aim.eye)];
    const speed = mode.round.record.muzzleVelocity;
    const dir = loftAim(unit(sub(target, from)), speed, from, target);
    // P4 (TB-10, WK-1; the network's bookkeeping): journalled on the round's ring (`of: 'round'`), as a rifle round is
    // on its weapon's, so the room's `stale` for it gives it back (`refundRound`). Was: spent with no journal entry.
    const shot = this.log('fire', mode.ring);
    mode.ring.fire();
    const left = mode.ring.rounds();
    this.shots++;
    this.wait = this.gun ? this.gun.interval(mode.round.fireWait) : mode.round.fireWait;   // LATER 326: set (D:L475488), not added
    const lock = afterShotLock(this.rifle.id, mode.round, left, this.rifle.id);
    if (lock !== null) this.afterShotPending = lock;
    this.lastHit = null;
    this.emit({
      type: 'launch', weapon: this.weapon(), round: { id: mode.id, name: mode.round.record.name }, from: [...from], dir: [...dir],
      velocity: [dir[0] * speed, dir[1] * speed, dir[2] * speed], to: [...target], rounds: left, shot,
    });
    return { from, to: target, hit: null };
  }

  /** One ray of a pull: the cone's draw, the eye's aim point, the muzzle's path to it, the marks it leaves. */
  private ray(aim: FireAim, grid: Grid): { shot: Shot; ray: Vec3; at: Vec3 | null; through: ShotHit[]; dir: Vec3; fromMuzzle: boolean; tracerFrom: Vec3 | null } {
    const look = unit(sub(aim.far, aim.eye));
    // AD-1: the eye's aim ray is `eyeReach` long (FUN_005aa6e0 D:L464097-464114); the round flies its own range.
    const reach = this.eyeReach(), range = this.rifle.maximumRange * UNITS_PER_METRE;
    const muzzle = this.source.muzzle?.() ?? null;
    // LATER 1141 (way (a), research 441; reading, pending review): with a muzzle the eye's ray is the BARE look -- it finds
    // the aim point P1 (`FUN_005aa6e0`: `FUN_005ab1c0`'s reticle hit) -- and the cone rolls at the firepoint about the
    // line to it (`FUN_00592260` on that direction; the offsets x 1 / (scale x f), `FUN_005bd100`), f the depth ratio
    // (`depthRatio`). Without a muzzle the eye stands in for the firepoint (d_fire 0, f 1): the eye's ray leaves by the
    // cone, as before (research 84; without a gun, straight down the view).
    const ray = muzzle || !this.gun ? look : unit(this.gun.round(look));
    const eyeEnd: Vec3 = [aim.eye[0] + ray[0] * reach, aim.eye[1] + ray[1] * reach, aim.eye[2] + ray[2] * reach];
    // The aim point the cone was rolled toward -- only for a round rolled at the muzzle (the eye's own round names none).
    let at: Vec3 | null = null;
    // Without a muzzle the eye stands in for it: the round runs its range down the eye's line.
    let from: Vec3 = [...aim.eye], dir = ray, end: Vec3 = [aim.eye[0] + ray[0] * range, aim.eye[1] + ray[1] * range, aim.eye[2] + ray[2] * range], fromMuzzle = false;
    // INT-NET-2 (research 84 §19): a body nearer than the hull under the reticle is the aim point; the page's round
    // strikes it unmarked, with no impact of its own -- the room decides the hit and sends its blood (`impact`) -- and
    // goes on past it at PERSON's PENETRATION (P12, `BODY_PENETRATION`).
    let body: Vec3 | null = null;
    let tracerFrom: Vec3 | null = null;
    if (muzzle) {
      // Two legs: the eye's ray finds the point under the reticle, the muzzle's segment what the round meets on the
      // way to it (see the header). The segment runs a hair past the aim point, so rounding cannot stop it short.
      // (The eye's ray looks through what `FUN_005aa6e0` looks through -- VOLUMETRIC, LIQUID, PENETRATION >= 0.98
      // non-PICKUP, and reaches only what its query reaches, AD-2: `eyeStops`; the muzzle's leg below keeps the round's own
      // rule, passing only PENETRATION exactly 1.)
      const seen = segmentHit(grid, aim.eye, eyeEnd, this.eyeStops());
      body = this.bodyAim(aim.eye, ray, reach, seen ? seen.t * reach : reach);
      const target: Vec3 = body ?? (seen ? [...seen.point] : eyeEnd);
      // LATER 366 (OT.R80, Scotho's option 1, 2026-10-23; an intended divergence by the owner's ruling): a muzzle the
      // room's start lines meet a wall on (`./net/startLine`, `room.ts` `startRefused`) leaves its round from the kept
      // head toward the same point, so the room takes it and the round stops at the wall the barrel poked through. The
      // tracer is still drawn from the muzzle. The original's round past a poked barrel is retired.
      const start = this.source.startBody?.() ?? null;
      // LEAN-WALLED (issue #752 defect 2, research 390): the lines meet only what this round's flight meets.
      const walled = start !== null && startWalled(grid, start, muzzle, roundStartAdmits(this.penetrationOf));
      const leave: Vec3 = walled ? startLines(grid, start).head : muzzle;
      // P1 the target; P2 the posed firepoint (`+0x14b0` through `+0x1c`), the muzzle -- or, for a walled round (LATER 366,
      // the owner's divergence: the round leaves the kept head), that head, the point the round leaves and the room
      // judges from (`../net/shotCone` `claimDepth` takes `from`): one P2 on both sides (the fresh review's finding 1).
      const depth = depthRatio(aim.eye, look, target, leave);
      const toward = sub(target, leave);
      const length = Math.hypot(...toward);
      if (length > AIM_MARGIN) {
        from = [...leave];
        fromMuzzle = true;
        if (walled) tracerFrom = [...muzzle];
        const line = unit(toward);
        at = target;
        dir = this.gun ? unit(this.gun.round(line, depth)) : line;
        if (dir[0] === line[0] && dir[1] === line[1] && dir[2] === line[2]) {
          end = [from[0] + dir[0] * (length + AIM_MARGIN), from[1] + dir[1] * (length + AIM_MARGIN), from[2] + dir[2] * (length + AIM_MARGIN)];
          // Nothing under the reticle: the aim point is the eye's ray's end, and the round flies on past it to its range.
          if (!seen && !body) end = [from[0] + dir[0] * range, from[1] + dir[1] * range, from[2] + dir[2] * range];
        } else {
          // Off the line by the cone: the round flies its range on its own line. The body under the reticle was the aim
          // point only; the body the round meets is asked down its own leg (below, F2).
          end = [from[0] + dir[0] * range, from[1] + dir[1] * range, from[2] + dir[2] * range];
          body = null;
        }
      } else if (this.gun) {
        // The muzzle on the aim point: the eye's line through the cone, as without a muzzle (the gun asked once a round).
        dir = unit(this.gun.round(look));
        end = [aim.eye[0] + dir[0] * range, aim.eye[1] + dir[1] * range, aim.eye[2] + dir[2] * range];
        body = null;
      }
    } else body = this.bodyAim(aim.eye, ray, reach, reach);      // the eye's round: a wall before the body meets it first
    // F2 of AD-1's review: no body under the reticle within the eye's reach, but one on the round's own line within its
    // range (past a cap of 550, say) is still a body the page's round meets -- asked down the round's own leg, as
    // `drawRound` asks (no mark, no impact of its own). P12: it no longer stops the round with the table (below).
    if (!body) {
      const t = this.source.targetDistance?.(from, dir, range) ?? null;
      if (t !== null && Number.isFinite(t) && t > 0 && t < range) body = [from[0] + dir[0] * t, from[1] + dir[1] * t, from[2] + dir[2] * t];
    }
    if (body) end = [...body];
    const stop = body ? Math.hypot(...sub(body, from)) : null;
    const span = Math.hypot(...sub(end, from));
    const face = (h: { point: readonly number[]; normal: readonly number[]; t: number; poly: { material?: number } }, scale: number): ShotHit => {
      // Newell's normal points either way: the mark faces the shooter.
      const d = h.normal[0]! * dir[0] + h.normal[1]! * dir[1] + h.normal[2]! * dir[2];
      const normal: Vec3 = d > 0 ? [-h.normal[0]!, -h.normal[1]!, -h.normal[2]!] : [h.normal[0]!, h.normal[1]!, h.normal[2]!];
      return { point: [h.point[0]!, h.point[1]!, h.point[2]!], normal, distance: h.t * scale, material: h.poly.material };
    };
    let hit: ShotHit | null = null;
    const through: ShotHit[] = [];
    if (this.penetrationOf) {
      // Research 84 section 13: the round's own path from where it leaves, its whole range, every surface in order
      // (`./round`, the walk the multiplayer server re-runs).
      // P12 (SW-2): every body on the round's line is a surface of the walk at PERSON's PENETRATION, as the room's are
      // (`room.ts` `fire`, `BODY_PENETRATION`; FUN_003c8920 D:L319473-319518) -- struck, unmarked (BODY_STOP, not a
      // polygon; the room's `impact` brings the blood), and passed: the wall behind it is marked and its impact played,
      // the tracer runs to the round's end. Was (INT-NET-2 to P12): penetration 0, the round ending at the body.
      const path = roundPath(grid, from, dir, range, this.penetrationOf, this.rifle.piercing ?? 0, this.bodySurfaces(from, dir, range, stop));
      for (const s of path.struck) if (s.tag !== BODY_STOP) this.place(s, dir);
      hit = path.hit?.tag === BODY_STOP ? null : path.hit;
      through.push(...path.through.filter((s) => s.tag !== BODY_STOP));
      if (!hit) end = path.end;                           // a body it was spent at, or the air
    } else {
      const h = segmentHits(grid, from, end, roundAdmits, undefined, true)[0] ?? null;   // LATER 413: the round's query class; one-sided (LATER 1636)
      if (h) { hit = face(h, span); this.place(hit, dir); }
    }
    const shot: Shot = { from, to: hit ? [...hit.point] : end, hit, ...(through.length ? { through } : {}) };
    return { shot, ray, at, through, dir, fromMuzzle, tracerFrom };
  }

  private markRows: FireMarkRows | null = null;
  private markClipped = false;
  setMarkRows(rows: FireMarkRows | null): void { this.markRows = rows; }
  setMarkClipped(clipped: boolean): void { this.markClipped = clipped; }
  private place(hit: ShotHit, dir: Vec3): void {
    this.markAsked();
    const row = this.markRows && hit.material !== undefined ? this.markRows.row(hit.material) : this.mark;
    if (!row) return;
    const projected = this.markRows !== null || this.markClipped;
    let sampled: { side: number; rotation: number | null } | null = null;
    const plan: FireMarkPlan = { row, sample: () => {
      if (!sampled) {
        const rotation = projected ? null : this.random() * Math.PI * 2;
        sampled = { rotation, side: row.minSize + this.random() * (row.maxSize - row.minSize) };
      }
      return sampled;
    } };
    this.drawMark(hit, dir, plan);
    plan.sample(); // An adapter may omit drawing, but never skip the shared random draws.
  }
  protected drawMark(_hit: ShotHit, _dir: Vec3, plan: FireMarkPlan): void { plan.sample(); }
  protected drawTracer(_eye: Vec3, _dir: Vec3, _to: Vec3, _fromMuzzle = false): void {}
  protected presentationFrame(): void { this.tracerFrame(); }
  protected tracerDrawnInFrame(): void {}
  protected resetPresentation(): void {}
  /** A mark is about to be asked for a hit (before its row is known): the adapter's test instrument resets here. */
  protected markAsked(): void {}
  protected presentationStats(): Pick<FireState, 'decals' | 'lastShade' | 'lastKept'> { return { decals: 0, lastShade: null, lastKept: null }; }
  tracerFrame(): void {}
  clearMarks(): void {}
  dispose(): void { this.unbindKey(); this.clearMarks(); }
}
