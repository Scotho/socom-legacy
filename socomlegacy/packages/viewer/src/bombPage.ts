import { Matrix4 } from 'three';
import { handAnim, PLACE_CLAYMORE_ANIM, type ThrowAnim } from '@s2u/scene';
import type { ActionPrompt, CompassMark } from './hud';
import type { MapAction } from './mapActions';
import { isHoldClip, type HoldPass, type Stance } from './mover';
import { BOMB_STATE, canDrop, HOLD_TICKS, holdKind, plantAimAt, plantClockOpen, plantReachFrom, plantSite, type BombHold, type BombWire, type PlantPick } from './net/objective';
import { TICK_HZ, type ServerEvent, type Team } from './net/protocol';
import { bombPulses, type BombCueKind, type BombPulses } from './roundCues';
import { asKept, replayingKept } from './net/keptEvents';
import type { WorldState } from './worldState';

/**
 * XR-05 (socomlegacy/docs/research/214-demolition-as-built.md s1-s2): DEMOLITION's bomb on the page -- the follower half.
 * The room owns the bomb (`match/src/bomb.ts`); the page takes its state from the welcome's `objective` and every
 * `bomb` event (`NetClient.on` forwards both), predicts its own player's 5 s hold from the Action-held commands it
 * sends (`tick`, the room's rule: `./net/objective` `holdKind`; PAR-34: on the room's ticks), and answers the HUD: the prompt, the hold's progress,
 * the defuse timer. Headless: the page's drawers come injected (`BombPageView`), and `main.ts` constructs it (the wiring
 * is the controller's, PF.R22).
 *
 * XR-06 (research 214 s3-s4): the drawing half, through what `main.ts` lends at construction -- so `netPage.ts` needs
 * nothing:
 * - **the phase gate**: the prediction (`tick`, `holdProgress`) and the prompt only while the round is in play -- from a
 *   `roundStart` (or a welcome into a round begun: its `startTick`, no `waiting`, no `countdown`) until an `eliminated`,
 *   a `roundOver`, an `abandoned` or the bomb's own result (state 4 or 5): the room counts no hold in a decided round;
 * - **the cues** (`RoundAudioHost.bomb`): on a live state change the script's sequence by the bomb's side and the local
 *   team (`./roundCues` `BombCues`), its lines to the HUD's message window; a joiner's welcome plays none;
 * - **the satchel** (`./bodyView` `HIDDEN_AT_SPAWN`): shown on the carrier's body, off again on a drop or a plant
 *   (`FUN_005bbf10` -> `FUN_0059df60(owner, 1)`; `FUN_0059dd30`, `FUN_0059ddb0`; `FUN_005bc730`, `FUN_005bc200`) -- the
 *   others' through `RemotePlayers`, and (PB-1) the page's own through `ownBody`;
 * - **the plant's and the manual drop's clip** (PB-1, `PLANT_ANIM`): `Place claymore` on the own body when the room's
 *   placement begins for this page's id, or when the room drops the bomb this page carried for its own drop (`dropWhy`
 *   'manual', `DROP_WHY_MANUAL`); the
 *   others see it on the body's hold code;
 * - **the pickup's sound** (PB-1, `PICKUP_SOUND`): `.FOOTBOMB` at the carrier; the plant has none of its own
 *   (`PLANT_SOUND_READING`);
 * - **the world bomb** (`BOMB_MODEL_READING`) at `pos` on the ground (1), planted (3) and defused (4), never carried (2)
 *   nor after the blast (5: `FUN_002c1c30` hides its node);
 * - **`base_explosion1`** at the bomb on a live 3 -> 5 (`FUN_002c1c30` D:L163920: context type 3, the bomb's node);
 * - **the HUD** (`hudFrame`, once a frame): the compass's `ret_bomb` / `ret_base` (`COMPASS_BASE_MARK_READING`), the
 *   fuse in the round timer's place (`./hud` `DEFUSE_TIMER_LAYOUT_READING`) and (PB-8) the hold bar while this page's
 *   player holds the plant or the defuse (`holdBar`: `HOLD_BAR_DIRECTION_READING`, `HOLD_BAR_PLACEMENT_READING`).
 *   The prompt goes through the action context (`./actionContext` `contextPrompt`: `prompt()` feeds its `bombPlant`,
 *   `bombDefuse` and `bombDrop`), one prompt slot for every context.
 * - **the bases' pulse** (PB-9b, research 284 s3, s8; ruling PB2.R5): on a live change into carried, the carrier's
 *   target outline lit and pulsing -- the program the map's `objectives` calls for the carrier's side (`bomb_owner`),
 *   run on the page's world (`worldPulse`); on the ground, both stopped (`bomb_drop`), their cleanup putting the outline
 *   out. A plant, a defuse and a detonation leave it; the round's reset hides it (`WorldState.reset`). Every page draws
 *   it, whatever its team: no branch of the script tests `player_team` (research 284 s3).
 */

/**
 * DEFUSE_PROMPT_ICON_READING: the prompt beside a planted bomb the player may defuse. LkPaioX5 part 2 (b) (research 87
 * §5, "The action list"; reading, pending review): read -- the plant and the defuse are one record, action 7 (bit 0x80,
 * `FUN_0021f850` D:L74109-74116), and `FUN_002209c0` gives it a map action's icon only while the world bomb's node
 * (`DAT_0044d4a0`) is clear (the plant, D:L74560-74584); with the node set (the defuse) it keeps the record's own
 * (D:L74585-74586), `action_MP_bomb.tif` (`FUN_0021ded0` D:L73664) -- so `bomb_defuse`, `ACTION_ICONS`'
 * `action_mp_bomb.tif`, its caption HudCLOC's BOMB DEFUSAL (`ACTION_BOMB_CAPTION_IDS`). (Was: the generic
 * `action_x.tif`, `'action'`, unread.) The deviation: D:L74586 writes the record's icon word to itself, so once this
 * console has planted, every later defuse keeps the site's icon the plant wrote -- until `FUN_0021ded0` sets the records
 * up again (the HUD's init, D:L57421), not only for the round; the port always draws `bomb_defuse`. Not ported. What
 * makes it proven: capture B item 8 (a defuse by a console that planted before it).
 */
export const DEFUSE_PROMPT_ICON_READING: ActionPrompt = 'bomb_defuse';

/**
 * HOLD_BAR_DIRECTION_READING (PB-8, research 214 s3 and s6): which way the hold bar runs. `FUN_00220350` draws the fill
 * over the hold timer's seconds left (the kit's +0x160, clamped at 0) when `DAT_0044d4a0` is set, and over 5 less them
 * when it is 0 (D:L74430-74436). `DAT_0044d4a0` is the world bomb's node, "MPFootBomb": `FUN_0059dab0` sets it where it
 * makes the Satchel on the ground or planted (D:L457506-457509, D:L457536; from the state-1 and state-3 handlers,
 * `FUN_002c1c30` D:L163940-163963, `FUN_005bc200` D:L473724), the pickup clears it (`FUN_005bbf10` D:L473669). So the
 * plant's bar (the carrier holds the bomb: no node) fills, and the defuse's (its target the planted node,
 * `FUN_005920c0` D:L451500, +0x158 set from `DAT_0044d4a0` at D:L452587) empties. A reading of the code, pending
 * review; capture B items 7 and 8 (the plant's and the defuse's frames) settle it.
 */
export const HOLD_BAR_DIRECTION_READING = { plant: 'fills', defuse: 'empties' } as const;

/**
 * HOLD_BAR_PLACEMENT_READING (PB-8, research 214 s3 and s6): the bar ends at the plant's commit and does not show
 * through the 2.25 s placement. The commit clears the hold flag, +0x171 bit 5 (`FUN_005920c0` D:L451509-451516), so the
 * bar fades out over a quarter second (`./hud` `HOLD_BAR_FADE`); the flag cannot be set again in the placement, the
 * plant's eligibility needing the kit's +0x81c at or under 0 (`FUN_00594480` D:L452769), which the placement's start
 * sets to `DAT_00650678`, 3.0 off the ELF (`FUN_005be9a0` D:L475488, through `FUN_005c0020` D:L475994 from the commit's
 * D:L451514). The page ends its bar at the 300th held tick, its commit. The defuse's commit clears only the target
 * (D:L451519-451524), leaving the flag: its box stays empty for 1.0 s (+0x238, D:L451520-451522), then a still-held defuse restarts
 * (D:L452578-452587, D:L453267-453270); here the empty box lasts until the room's state 4, the same under normal latency. A
 * reading of the code, pending review; capture B item 7 (the plant's frames) settles it.
 */
export const HOLD_BAR_PLACEMENT_READING = 'ends-at-commit' as const;

/**
 * PLANT_AIM_RESEND_ADAPTATION (PLANT-AIM, the review's F3; a network adaptation, no game value): while the plant's pick
 * stays on the same node, the page names it again only once it has moved `move` units and `ticks` room ticks have passed
 * since the last -- at most 10 a second, under the room's text bank (match `server.ts`, 40 a second). The room does not
 * need the point to follow the look: it re-picks along its own look each tick (`room.ts` `plantAimSees`); the point
 * serves its second line, from the page's eye.
 */
export const PLANT_AIM_RESEND_ADAPTATION = { move: 4, ticks: 6 } as const;

/**
 * BOMB_MODEL_READING: the world bomb's model. Item 154's (MPBOMB, 0x9a) `zweapon.rdr` record has no `ModelName` (the
 * arsenal reads null on the MP72 fixture's ZWEAPON.ZAR); the bomb on the ground is made by `FUN_0059dab0` (from
 * `FUN_002c1c30` D:L163956-163964 with no carrier, and from `FUN_0059ddb0` D:L457601 after a drop), which asks the model
 * libraries for "Satchel" (`FUN_0031fd10(0x65f0f8)`, D:L457499; a case-blind name walk, research 188 s1.1), makes it at
 * the bomb's point with no turn (`FUN_00307360(0,0,0)`, `FUN_00317d90`, D:L457497-457500) and names the node
 * "MPFootBomb" (`FUN_00314ee0(.., 0x65f100)`, D:L457506). The library that holds a `Satchel` is the fittings'
 * (`FLIB_MDL.ZED`, the carrier's gear of the same name; the weapons' holds none) -- MP72's stands on its origin, 4.114
 * high. A reading of the code and the disc, pending review; the look on the ground settles with capture B items 5 and 11.
 */
export const BOMB_MODEL_READING = { item: 154, model: 'Satchel', node: 'MPFootBomb' } as const;

/**
 * COMPASS_BASE_MARK_READING: who sees the objective's compass marks. While the bomb is carried, `ret_base` marks the tent
 * the CARRIER's side must reach (`plantSite` of his side) on every side's compass -- BOMB-MARKS (the owner, seat b6,
 * 2026-11-06; reading, pending review, research 214 s3 "The base mark for both sides"): the pickup runs `FUN_005bbf10`
 * on every console, which makes the viewer's `ALL_YOUR_BASE` mark at the base `FUN_002c30b0` picks for the carrier
 * (`DAT_00437dcc` / `DAT_00437dd0`, D:L473686-473690; the plant check `FUN_00594480` picks it the same way,
 * D:L452753-452760), made at its `+0x30` (D:L473695), of type 2 when the viewer's `+200` mask meets the carrier's, else
 * type 3 (D:L473696-473700), and held as the viewer's base mark (D:L473701): the
 * mark's `type`, its colour `./hud` `BASE_MARK_TYPE_RGB_READING`, pulsing as types 1-13 do (`FUN_00211510`
 * D:L68125-68130). *Was* `'carrier-side'`: the carrier's side alone, in the nav marks' green. A drop takes it away
 * (`FUN_0059dab0` D:L457531-457532). A side-less viewer: `BASE_MARK_SPECTATOR_PLACEHOLDER`.
 *
 * After a plant (C-2 #10, 2026-12-22; r0004, `D4:` its export's lines; reading, pending review): the base mark stands and
 * the bomb has none. The base slot (`+0xec4`) is written by the pickup alone (`FUN_005c2a40` D4:515364 the bomb's mark
 * away, D4:515371-515383 the base's made) and by `FUN_005a3530`, which makes the bomb's mark and takes the base's away
 * only when called with 0, the ground (D4:498530-498549); the plant (`FUN_005c2d90`) calls it with 1 (D4:515406), which
 * does neither. The one other end is the actor's own (`FUN_00558700` D4:457930-457931). A console that joins after the
 * plant hears state 3 alone (`FUN_002c38a0` D4:172699-172707) and here has neither mark (`BombPage` `plantedBase`). Open:
 * a state heard before the mission is up is kept and run later with 0 (D4:498499-498505, D4:456768-456770), which would
 * make a joiner the bomb's mark; which comes first is not read (research 214 s3 "The compass after a plant"). The marks
 * go as the bomb decides the round (`BombPage.hudFrame`: the page's `playing`).
 *
 * `ret_bomb` marks the bomb for everyone where it lies on the ground (state 1). The carried bomb is marked on nobody's
 * compass (OT.R99, as amended 2026-11-02 to match the original; research 214 s3 "The compass while carried"): the pickup frees
 * the viewer's `BOMB_GROUND` mark (`FUN_005bbf10` D:L473680-473685); the one type-1 (`ret_bomb`) maker is the ground's
 * (`FUN_0059dab0` D:L457516-457526). Settles: capture B (an enemy's compass while carried; one planted).
 */
export const COMPASS_BASE_MARK_READING = 'both-sides-by-type' as const;

/**
 * BASE_MARK_SPECTATOR_PLACEHOLDER (BOMB-MARKS; research 214 s6): the base mark on the compass of a viewer with no side
 * (a watcher's page). The original's test is the local player's `+200` mask against the carrier's
 * (`FUN_005bbf10` D:L473697), and what a spectating console's local player holds there is not read; the port
 * keeps its default from before BOMB-MARKS: none. Settles: a spectator's compass while the bomb is carried (capture), or
 * a read of the spectator's `+200`.
 */
export const BASE_MARK_SPECTATOR_PLACEHOLDER = 'none' as const;

/**
 * PB-1 (research 214 s3): the plant's clip. The plant's commit runs `FUN_005be9a0`'s MPBOMB branch (the item's type byte
 * -0x66 = 0x9a), which pushes `FUN_0057d540(actor, DAT_003deb48, 0)` (D:L475480-475481) -- `DAT_003deb48` is the action
 * type `Place claymore` (`FUN_005e4f90(0x661628)`, D:L495216; the string at 0x661628), the claymore's and the PMN's
 * placing (D:L475322, D:L475354), not C4's `Put on wall` (D:L475420). With the sidearm in the hand the body plays its
 * rifle clip: its pair `Pistol place claymore` (`FUN_005e1cf0` D:L494772) is never picked (`handAnim`, LATER 1442). The
 * Seal anim set names its clip `seal_place_claymore` (`test/equipmentAnim.test.ts` reads it off `animset.rdr`).
 */
export const PLANT_ANIM: ThrowAnim = PLACE_CLAYMORE_ANIM;

/**
 * PAR-74 (research 251 section 12.5, "PAR-74"): the plant's clip is pushed before the frame's driver -- the plant's hold
 * timer (`+0x160`) runs out in the player controller's tick (`FUN_00594cf0` D:L453273 -> `FUN_005920c0` D:L451514 ->
 * `FUN_005c0020(..., 0x9a)` -> `FUN_005be9a0` -0x66, D:L475481), `entity_pre_tick` -- so its hold runs on the push's own
 * clock (`./mover` `holdPassOf`), where the claymore's and the PMN's (the same code) lag. Read.
 */
export const PLANT_PUSH_PASS: HoldPass = 'before';

/**
 * BOMB_DROP_PUSH_PASS_READING (PAR-74, research 251 section 12.5, "PAR-74"): the pass of the manual drop's clip push. The
 * dropper's Action (`FUN_00592d50` D:L452153 -> `FUN_0059dd30` D:L457567 -> `FUN_002b9910`) reaches the bomb's state
 * directly on the host (D:L159496 -> `FUN_002c1f10` -> `FUN_002c20c0` D:L164040 -> `FUN_002c1c30` D:L163962 ->
 * `FUN_0059ddb0` D:L457611), all in the controller's tick (`entity_pre_tick`): before the driver -- read for a host
 * dropper. A peer's drop goes to the host as a message (D:L159489) and comes back through the shared state's callback
 * (`FUN_002c23b0` D:L164158, registered by `FUN_0030ce80` D:L164261), whose pass in the frame is not read. The page
 * plays the drop's clip on this pass since the online-parity sweep's P25 (the room names the manual drop,
 * `BombWire.dropWhy`; `dropped`); the room's mover does not derive it yet -- `room.ts` `placingPass` answers the plant's
 * clip alone, so the room lays the drop's hold on the code's default, after the driver (LATER 659). Settles: the network
 * library's dispatch of the shared state's callbacks against the scheduler's tasks (`FUN_001ec480` D:L50920-50934), or a
 * capture of a peer's drop.
 */
export const BOMB_DROP_PUSH_PASS_READING: HoldPass = 'before';

/**
 * PLANT_SOUND_READING (PB-1, research 214 s6): the plant makes no sound of its own; its sound is the map's `objectives`
 * script's `switch_timer` on `mp_bomb == 3` (`RoundCues.bomb`'s `planted`, s3). Read: item 154 (MPBOMB) names no
 * `FireAnimName` (`zweapon.rdr`: `NOT FOUND`; the claymore's and C4's are `c4_start`, `.PLACE_CHARGE`); the `Place claymore`
 * clips carry no `zanim_callback` (`motion.rdr`); and the placement's end, `FUN_005bc730`, on a network game
 * (`DAT_0045a0c1`, research 107) hides the satchel and sends state 3 for the bomb and returns (D:L473973-473984) before the
 * item's `FireAnim` is looked up and played (`FUN_003d22b0`, `FUN_00272bb0`, D:L474051-474059). No sequence of the script
 * waits on the placement (`mp_bomb` stays 2). A reading of the code and the disc, reviewed 2026-10-09; capture B item 7 (the
 * plant's frames, with their audio) settles it.
 */
export const PLANT_SOUND_READING = 'script-only' as const;

/**
 * PB-1 (research 214 s3): the pickup's sound. `FUN_005bbf10`, run on every machine by the state-2 handler
 * (`FUN_002c1c30` D:L163953), finds the world bomb (`FUN_00541c60`: the item of type 0xb) and plays the sound named
 * `.FOOTBOMB` (the string at 0x65f860; `FUN_00344f30`, research 122 R122.1) at the carrier's place (`actor + 0x1c`) at 1.0
 * (D:L473662-473664). `.FOOTBOMB` is in the walk banks (`golden/walk-sounds.json`: group 2, range 100-600).
 */
export const PICKUP_SOUND = '.FOOTBOMB';

/**
 * The bomb's transients -- the blast (`base_explosion1`) and the pickup's `.FOOTBOMB` -- are not played for a kept event
 * (`./net/keptEvents` `JOINER_KEPT_PRESENTATION_READING`, R2749: the adoption is the welcome). The original starts no
 * animation mid-way (its start, `FUN_0026ae20` D:L115457-115509, takes the player and the animation only: no elapsed
 * time), so a blast still running at the join is not one the joiner could take up part-way. What stands is the after-state
 * as adopted: the bomb gone (`FUN_002c1c30` hides its node after the blast), the base swapped by the room's world
 * (`whats_left`, laid with the environment), and no scorch (a joiner's page holds none from before its join, RV-7).
 * Settled by: a console joining during a blast. A door that hands kept events to a bomb's view outside a kept replay (an
 * adopter on the constructor's door that emits them afterwards: none in production) would get them back (the review's L5).
 */

/**
 * PB-1 re-review (option B): the wire's reason for a drop the carrier made himself (`BombWire.dropWhy`, set by the room's
 * `BombAuthority.manualDrop` since P25; 'death', 'leave' and 'gone' the others) -- the only drop whose clip the dropper
 * plays.
 */
export const DROP_WHY_MANUAL = 'manual';

/**
 * BASE_PULSE_JOIN_READING (PB-9b; research 284 s7): a page that joins while the bomb is carried lights the carrier's
 * target outline at its welcome, as a pickup would -- the joiner's `objectives` starts with the round, finds `mp_bomb ==
 * 2` and `bomb_owner` set (`FUN_002c23b0` D:L164156-164158 replicates the state) and calls the pulse; a welcome into
 * any other state lights none (the script waits for 2, and a plant comes after it) [reading: the join's replay of the
 * bomb's state before the script's first tick is not traced; settles: a joiner's first frames on a live round, or a
 * capture].
 */
export const BASE_PULSE_JOIN_READING = 'welcome-carried' as const;

/** PB-9b: the bases' pulse, as the page's world runs it (`worldPulse`). */
export interface BombPulseView {
  /** `bomb_pickup`'s calls for the carrier's side (`bomb_owner`): the target's outline lit and pulsing. */
  pickup(side: Team): void;
  /** `bomb_drop`'s stops: both outlines out. */
  drop(): void;
  /**
   * The round's reset (state 0): the Forge's own site outlines put out (a browser adaptation, FG.R2), nothing else -- the
   * disc's `pulse_*` programs are the world's reset's to stop (`WorldState.reset`), as before the Overhaul (FP-1b,
   * REVIEW-B 12). A view without it does nothing at a reset.
   */
  reset?(): void;
}

/**
 * PB-9b: the pulse on a page's world (both pages lend theirs): the names read off the map's own `objectives`
 * (`./roundCues` `bombPulses`, once a world), run for the drawing alone (`WorldState.runDisplay`) and stopped
 * (`WorldState.stopProgram`). A world with no `objectives` (a map with no bomb, or none yet) does nothing.
 */
export function worldPulse(world: () => WorldState | null, outlines: () => readonly { path: string; side: Team }[] = () => []): BombPulseView {
  const read = new WeakMap<WorldState, BombPulses | null>();
  const pulses = (w: WorldState): BombPulses | null => {
    if (!read.has(w)) { const o = w.program('objectives'); read.set(w, (o && bombPulses(o.program)) ?? null); }
    return read.get(w) ?? null;
  };
  const forge = forgeOutlinePulse(world, outlines);
  return {
    pickup: (side) => { const w = world(); if (w) for (const name of pulses(w)?.pickup[side] ?? []) w.runDisplay(name); forge.pickup(side); },
    drop: () => { const w = world(); if (w) for (const name of pulses(w)?.drop ?? []) w.stopProgram(name); forge.drop(); },
    reset: () => forge.drop(),
  };
}

/**
 * The bases' pulse as `pulse_terrorist` / `pulse_seal` run it (research 284 s3: the node on, then forever its opacity
 * 0.2 -> 0.05 over 1.0 s and 0.05 -> 0.2 over 0.2 s; off at the stop's cleanup), for the forge's placed sites' outlines
 * no program of the map's set names (`LoadedMap.forgeSiteOutlines`, `./forge/siteOutlines`; a browser adaptation,
 * FG.R2: a blank floor's library has no `objectives`). Lit for the carrier's side at a pickup, put out at a drop.
 */
export const SITE_PULSE_CYCLE = { high: 0.2, low: 0.05, fadeS: 1.0, riseS: 0.2 } as const;

/** The pulse's opacity `t` seconds into its cycle (`SITE_PULSE_CYCLE`): down over `fadeS`, back up over `riseS`. */
export function sitePulseOpacity(t: number): number {
  const { high, low, fadeS, riseS } = SITE_PULSE_CYCLE;
  const at = ((t % (fadeS + riseS)) + fadeS + riseS) % (fadeS + riseS);
  return at < fadeS ? high + (low - high) * (at / fadeS) : low + (high - low) * ((at - fadeS) / riseS);
}

function forgeOutlinePulse(world: () => WorldState | null, outlines: () => readonly { path: string; side: Team }[]): BombPulseView {
  let lit: string[] = [];
  let frame: number | null = null;
  const raf = globalThis.requestAnimationFrame?.bind(globalThis), caf = globalThis.cancelAnimationFrame?.bind(globalThis);
  const stop = (): void => {
    if (frame !== null) caf?.(frame);
    frame = null;
    const w = world();
    if (w) for (const path of lit) { w.displayOpacity(path, 1); w.displayNode(path, false); }
    lit = [];
  };
  return {
    pickup: (side) => {
      const w = world();
      const paths = outlines().filter((o) => o.side === side).map((o) => o.path);
      if (!w || !paths.length || lit.length) return;           // a call of a running pulse starts none (`runDisplay`)
      lit = paths;
      const from = globalThis.performance?.now() ?? Date.now();
      const tick = (): void => {
        const ww = world();
        if (!ww || !lit.length) return;
        const f = sitePulseOpacity(((globalThis.performance?.now() ?? Date.now()) - from) / 1000);
        for (const path of lit) ww.displayOpacity(path, f);
        frame = raf ? raf(tick) : null;
      };
      for (const path of lit) { w.displayNode(path, true); w.displayOpacity(path, SITE_PULSE_CYCLE.high); }
      frame = raf ? raf(tick) : null;
    },
    drop: stop,
  };
}

/** What the page lends the bomb. */
export interface BombPageDeps {
  /** The page's own seat (`NetClient`'s id and team), null before a welcome or for a spectator. */
  id(): number | null;
  team(): Team | null;
  alive(): boolean;
  /** The walk's feet, null when not walking. */
  feet(): readonly number[] | null;
  /** The map's actions (`LoadedMap.meta.actions`): the two MPBOMB records. */
  actions(): readonly MapAction[];
  /** The last command's stick and the look's pitch (degrees, up positive): the manual drop's gate. */
  look(): { forward: number; right: number; pitch: number } | null;
  /** The room's tick as the page reckons it now (`NetClient.serverTick`). */
  serverTick(): number;
  /**
   * PLANT-CLOCK (`./net/objective` `plantClockOpen`): the round clock's seconds left as the page draws it, unrounded; null
   * with none running. No plant prompt and no hold bar at 0:00, as the room's. Absent: no clock test.
   */
  timeLeft?(): number | null;
  /** XR-06: a player's side (`RemotePlayers.teamOf`, the page's own for its id); null when unknown. */
  teamOf?(id: number): Team | null;
  /** XR-06: a player's body's feet (`RemotePlayers.feet`): where the pickup's sound plays; null when not drawn. */
  bodyAt?(id: number): readonly number[] | null;
  /**
   * PB-1 (review F2): whether the followed room's socket is open (`NetClient.state`); read once a frame (`hudFrame`). A
   * room lost with no new welcome takes the own body's satchel off -- a browser adaptation: the original's console has
   * no lost room to draw.
   */
  open?(): boolean;
  /**
   * LATER 220's second head (research 369 §2): the action prompts' common gate shut on the command just sent
   * (`./walk` `WalkMode.actionGateShut`): no hold predicted under it. Absent: open.
   */
  gateShut?(): boolean;
  /**
   * PLANT-AIM (`./net/objective` `PLANT_REACH_READING`): the action button's pick now -- the surface the use prompt's ray
   * strikes (`./equipment` `actionRayPick` along `WalkMode.lookAim`) and the eye it left -- or null. Absent: none, so no
   * disc tent's plant (a forge site's reach needs none).
   */
  pick?(): (PlantPick & { point: [number, number, number]; eye?: [number, number, number] }) | null;
  /**
   * PLANT-AIM: the body's facing (degrees, the last command's yaw) and stance (`WalkMode.posture`): the plant's reach point
   * (`plantReachFrom`, `PLANT_PICK_FIREPOINT_READING`). Absent: the reach from the feet.
   */
  body?(): { yaw: number; posture: Stance } | null;
  /**
   * PLANT-AIM: name the plant's pick to the room (`bombAction` 'aim'), or none (null): called when it changes, while the
   * page carries the bomb (`BombPage.tick`).
   */
  aim?(claim: { surface: { path: string; point: [number, number, number] }; eye?: [number, number, number] } | null): void;
}

/** XR-06: the HUD's part the bomb draws through (`./hud` `Hud`). */
export interface BombHud {
  setExtraMarks(marks: readonly CompassMark[]): void;
  setDefuseTimer(seconds: number | null): void;
  /** PB-8: the hold bar's fill, 0..1 of its width, or null with no hold (`./hud` `Hud.setHoldBar`). */
  setHoldBar(fill: number | null): void;
  /** BOMB-MARKS: the carrier's id for the scoreboard's satchel, or null (`./hud` `Hud.setBombCarrier`). */
  setBombCarrier?(id: number | null): void;
  postMessage(text: string, scale: number): void;
}

/** XR-06: the page's drawers, lent at construction (`main.ts`); each absent one is not drawn. */
export interface BombPageView {
  /** The round's audio (`./roundAudioHost` `RoundAudioHost.bomb`). */
  roundAudio?: { bomb(kind: BombCueKind, owner: Team, team: Team | null, post?: (text: string, scale: number) => void): void } | null;
  hud?: BombHud | null;
  /** The others' bodies (`./remotePlayers` `RemotePlayers.setGearVisible`): the satchel. */
  remotePlayers?: { setGearVisible(id: number, name: string, on: boolean): void } | null;
  /** The effects (`./effects` `Effects.play`): `base_explosion1`. */
  effects?: { play(name: string, place: { node?: Matrix4; position?: [number, number, number] | null; normal?: [number, number, number] | null }): boolean } | null;
  /** The world bomb's model (`./grenade` `Grenade.worldBomb`): placed at a point, or taken away (null). */
  worldBomb?: { place(pos: readonly [number, number, number] | null): void } | null;
  /**
   * PB-1: the page's own body -- its gear (`./play` `Play.setGearVisible`: the satchel), the plant's clip (`startClip`:
   * the throw's pose layer and the mover's hold, as C4's and the claymore's placing start them, `./matchThrow`'s
   * `throwStart`; `hold` a `HOLD_CLIPS` name, the command's and the body's hold code) and the sidearm in the hand
   * (`pistol`: `+0xf79` 2).
   */
  ownBody?: {
    setGearVisible(name: string, on: boolean): unknown;
    startClip?(anim: ThrowAnim, hold: string, pass?: HoldPass): void;
    pistol?(): boolean;
    /**
     * LATER 1427 review F1: the clip `startClip` last started is still the own body's top play (its pop not yet come), for
     * d-pad Up's placing term (`BombPage.ownPlacingClip`); absent, never.
     */
    placing?(): boolean;
  } | null;
  /** PB-1: the game's sounds at a place (`./audio` `GameAudio.play`): the pickup's `.FOOTBOMB`. */
  sound?: { play(name: string, at: readonly [number, number, number]): void } | null;
  /** PB-9b: the bases' pulse on the page's world (`worldPulse`). */
  pulse?: BombPulseView | null;
  /**
   * The game's own valves on the page's world (`WorldState.setValve`): `mp_bomb`, the bomb's state as the room sends it
   * (its numbers are the game's, research 214; `objectives` tests them, research 192 s2), and the round's others
   * (`./gameValves`, through this same hook), for a Forge map script to read (`SCRIPT_GAME_VALUES`). Nothing of the
   * page's own reads them.
   */
  valve?: ((name: string, value: number) => void) | null;
}

/**
 * PB-1: the own body as both pages lend it (`./main`, `./matchMount`): the gear through `./play` `Play.setGearVisible`,
 * the plant's clip on the throw's pose layer (`./throwPose` `ThrowPose.start`) with the mover's hold (`./walk`
 * `WalkMode.hold`) -- as `./matchThrow` starts the claymore's own placing on `throwStart` -- and the sidearm in the hand.
 * NU-8b B3 (research 326 section 3; reading, pending review): the plant's `Place claymore` is the stack's top as the
 * claymore's placing is, so the hold goes first and the clip is started as the one it carries (`held`): an earlier
 * hold the new one replaces ends on the earlier clip, and the plant's pops at its own hold's end (`throwPoseEnds`; the
 * bomb's 156th command, PAR-74). *Was*: the clip first, carried by no hold, out on its own clock from its last key.
 */
export function ownBombBody(
  play: { setGearVisible(name: string, on: boolean): unknown },
  pose: { start(anim: ThrowAnim, held?: boolean): unknown; stats?(): { clip: string | null } },
  walk: { hold(clip: string, period?: number, pass?: HoldPass): boolean },
  pistol: () => boolean,
): NonNullable<BombPageView['ownBody']> {
  // LATER 1427 review F1: the clip this body started for the bomb (its name, the pose's own once drawn), for `placing`.
  let started: string | null = null;
  return {
    setGearVisible: (name, on) => play.setGearVisible(name, on),
    startClip: (anim, hold, pass) => {
      const held = walk.hold(hold, undefined, pass);                                                   // PAR-74: the push's pass
      started = pose.start(anim, held) === false ? null : anim.clip;
    },
    pistol,
    // The pose still draws that clip (`ThrowPose.stats`: null once popped or stopped; another clip once a throw replaced it).
    placing: () => started !== null && pose.stats?.().clip === started,
  };
}

/** PB-1: the bomb's sounds on a page's game audio (`./audio` `GameAudio.play`), at the place, at 1.0 (D:L473664). */
export function bombSound(
  audio: { play(name: string, at: readonly [number, number, number] | null, event: 'play', volume: number): unknown },
): NonNullable<BombPageView['sound']> {
  return { play: (name, at) => { audio.play(name, at, 'play', 1); } };
}

/** The gear the carrier wears (`./bodyView` `HIDDEN_AT_SPAWN`; the string at 0x65f0f8). */
const SATCHEL = 'Satchel';
/** The effect the detonation plays at the bomb (`FUN_002c1c30` D:L163920). */
export const BLAST_EFFECT = 'base_explosion1';

/**
 * FUSE-MONOTONE (a browser adaptation, the port's own display rule; `BombPage.defuseTimer`): the largest backward step
 * of the page's fuse ESTIMATE, in seconds, held rather than drawn. 0.1 s: above the measured flick (0.001-0.004 s on a
 * local link) and snapshot jitter (tens of ms; the unit test's 0-60 ms late snapshots), above one room tick (1/60 s), and
 * below a real correction after a room stall (hundreds of ms or seconds), which is shown at once. Not a game value.
 */
export const FUSE_HOLD_MAX_S_ADAPTATION = 0.1;

/** Where the room's events come from (`NetClient.on`). */
export interface BombEvents { on(listener: (ev: ServerEvent) => void): () => void }

export class BombPage {
  private bomb: BombWire | null = null;
  /**
   * The page's own hold: the room's ticks it has run (PAR-34: counted from `since`, the room's tick as the page reckoned
   * it at the first held command, never back), and what for.
   */
  private held = 0;
  private heldKind: 'plant' | 'defuse' | null = null;
  private since = 0;
  /** BUG-B81: whether the page's last command held Action (`tick`): none held, no bar (`holdBar`). */
  private actionDown = false;
  /**
   * BUG-B81: the room's hold for this page's player ended (gone from the wire, or another) while the page's guess still
   * runs: that guess draws no bar until it ends or begins again (`holdBar`).
   */
  private roomHoldEnded = false;
  /** BUG-B81: the `sinceTick` of the hold on the wire when Action was let go, or null: that hold is over for the bar (`ownRoomHold`). */
  private letGo: number | null = null;
  private readonly off: () => void;
  /**
   * C-2 #10 (`COMPASS_BASE_MARK_READING`): the side whose base stays marked while the bomb is planted -- the last
   * carrier's, of a bomb this page saw carried -- or null (off the planted state, at a round's start, at every welcome).
   */
  private plantedBase: Team | null = null;
  /** XR-06: the bomb live -- the round in play or in its decided hold (LATER 145; the phase gate). */
  private playing = false;
  /**
   * LATER 145 (the review's F1) / 150: what decided the round, the first of them -- 'timeout' a `timedOut`; 'other' an
   * `eliminated`; a welcome in `decided`, by its `decided.reason` (LATER 155; an older room names none: 'other'); null in play. After 'other' the
   * plant's cue plays nothing (`switch_timer`, stopped by `start`'s every elimination branch); after 'timeout' the round
   * audio decides by the map's cues (`DecidedCues.timeoutPlantLive`: MP61's and MP62's time-out leave it running, MP73's
   * does not). A page that joins or reconnects in the hold knows it here, its round audio too (LATER 155, `markDecided`). Cleared at a `roundStart`.
   */
  private decidedRound: 'timeout' | 'other' | null = null;
  /** XR-06: whose body wears the satchel now, or null. */
  private satchelOn: number | null = null;
  /** PB-1: whether the page's own body wears it. */
  private ownSatchel = false;
  /** PB-1: the placement whose clip the own body has played (its hold's `sinceTick`), or null. */
  private plantClip: number | null = null;
  /** PLANT-AIM: the pick last named to the room (`aimed`) and the room tick it was named on; null for none. */
  private aimSent: { path: string; point: readonly number[]; tick: number } | null = null;
  /**
   * FUSE-MONOTONE -- a browser adaptation, the port's own display rule: the plant (its `detonateTick`) whose fuse
   * `defuseTimer` last handed out, or null, and the estimate behind the figure it handed out (`fuseShown`, seconds,
   * UNCLAMPED: below 0 once the estimate passes the fuse tick; the step back is measured on it, and only the figure
   * handed out is clamped to 0, so an early 0 is never latched by a correction it would have hidden). The page shows an
   * ESTIMATE of the room's exact fuse (the room detonates at its own tick, `match/src/bomb.ts`): the room's tick as the
   * page reckons it from the newest snapshot (`NetClient.serverTick`), re-estimated at each arrival, so a late snapshot
   * steps it back a few ms and the floored fuse read 27, 26, 27, 26 for a frame each (measured on a local link: 26.9994
   * then 27.0029). This only stops that estimate's SMALL backward steps from being drawn: under one plant a fresh figure
   * above the one handed out by at most `FUSE_HOLD_MAX_S_ADAPTATION` is held at it; one above by more is a real
   * correction (a room stall the estimate ran ahead of, an early 0) and is shown at once, as before this rule, and counted
   * on from. Reset by a new plant (another `detonateTick`), the bomb leaving the planted state (defused, detonated, the
   * round's reset: `event`, `defuseTimer`) and every welcome (a join, a reconnect, a replay's seek or step back,
   * `ReplayClient.seekTo`: the replay's clock may move back, so its figure rises with it). Nothing on the wire, the room
   * or the round clock changes; `serverTick` is untouched.
   */
  private fuseAt: number | null = null;
  private fuseShown = 0;

  constructor(events: BombEvents, private readonly deps: BombPageDeps, private readonly view: BombPageView = {}) {
    this.off = events.on((ev) => asKept(ev, () => this.event(ev)));   // JOINER_KEPT_PRESENTATION_READING: a kept event's, inside the replay
  }

  /** XR-06: whether the bomb is live -- the round in play or its decided hold (LATER 145; the gate of `tick`, `holdProgress` and `prompt`). */
  inPlay(): boolean { return this.playing; }

  /** Stop following (the page leaves the match); the own body's satchel taken off (review F2). */
  dispose(): void {
    this.off();
    this.ownSatchelOff();
  }

  /** The bomb as the room last told it, or null (no bomb on this map, or before a welcome). */
  state(): BombWire | null {
    return this.bomb && { ...this.bomb, pos: [...this.bomb.pos] };
  }

  /**
   * One command of the page's own (60 Hz), `actionHeld` its `Button.ActionHeld` bit: the hold begun or kept while
   * eligible, back to 0 on a command without it, out of reach, or under the prompts' common gate (`FUN_00594cf0`'s hold, D:L453249-453287; *was*
   * cited `FUN_00594600`), as the room's `command` does.
   *
   * PAR-34 (research 252 s3; ACT.R8): the hold's progress is the room's ticks, not the page's commands -- the room
   * advances a hold one a tick while it is live (`match/src/bomb.ts` `step`), and a page below 10 fps sends fewer than
   * 60 commands a second (one a 1/60 tick of its clamped step), so counting them ran the bar at half the room's rate at
   * 5 fps, and a flood would have hurried it. The page counts the room's tick as it reckons it (`serverTick`) from the
   * first held command's: one tick at that command, as the room's first `step` counts it. Not modelled: the room's pause
   * of a hold whose commands stop for `HOLD_LIVE_TICKS_PLACEHOLDER` ticks: below about 4 fps (frames over 0.25 s) the room
   * pauses the hold for part of each frame, so this bar runs ahead of its commit (at 3 fps, 5 s against about 6.7 s) and a
   * player who lets go when it ends plants nothing -- the review's F-a.
   */
  tick(actionHeld: boolean): void {
    const pick = this.carrying() ? this.deps.pick?.() ?? null : null;
    this.aimed(pick);
    if (this.actionDown && !actionHeld) this.letGo = this.bomb?.hold?.sinceTick ?? null;
    this.actionDown = actionHeld;
    // LATER 220's second head, its review's F1: the bar needs the bomb's prompt heading the list (research 214, flag bit 4,
    // D:L74302-74307, D:L74429), built past the prompts' common gate (research 369 §2): under it, no hold, as the room's.
    const kind = actionHeld && this.playing && this.deps.alive() && !(this.deps.gateShut?.() ?? false) ? this.eligible(pick) : null;
    if (!kind) { this.held = 0; this.heldKind = null; return; }
    if (kind !== this.heldKind) { this.held = 0; this.heldKind = kind; this.since = this.deps.serverTick(); this.roomHoldEnded = false; }
    this.count();
  }

  /** PAR-34: the hold's ticks now -- the room's ticks since `since`, its first counted, at most `HOLD_TICKS`, never back. */
  private count(): number {
    if (!this.heldKind) return 0;
    const ticks = Math.floor(this.deps.serverTick() - this.since + 1e-9) + 1;
    this.held = Math.min(HOLD_TICKS, Math.max(this.held, ticks));
    return this.held;
  }

  /** The predicted hold's progress, 0..1 of the 5 s (`HOLD_TICKS`), or null with none (PB-8 draws it: `holdBar`). */
  holdProgress(): number | null {
    return this.heldKind && this.count() > 0 ? this.held / HOLD_TICKS : null;
  }

  /**
   * PB-8: the hold bar's fill now, 0..1, or null for none: the plant's grows with the hold, the defuse's shrinks
   * (`HOLD_BAR_DIRECTION_READING`); the plant's ends at its commit (`HOLD_BAR_PLACEMENT_READING`). The share is the
   * room's ticks the hold has run as the page reckons them (`tick`, PAR-34), where the original's timer takes the frame's
   * dt (`FUN_005920c0` D:L451498-451505): real time either way, at any frame rate (ACT.R8).
   *
   * BUG-B81 -- the port's adaptation (browser and network; no new value): in the original one timer on one machine draws
   * the bar and commits the plant (r0004 `FUN_005978f0` D4:L492347, the bar `FUN_00220350` D4:L80483-80500, both on the
   * controller's `+0x160`). The port's room counts the hold (`match/src/bomb.ts` `command`, `step`) and publishes it
   * (`BombWire.hold`), and the page's guess can disagree with it: the page's pick off the tent for a command the room
   * never judged, the page's gate shut while the room's is open (either way the guess back at 0 while the plant works),
   * or the page's count begun before the room's (the bar cut before the commit). So the bar draws the room's hold for this
   * page's player once its event is in: its ticks counted as `step` counts them (the first tick its `sinceTick`, the
   * commit on the `HOLD_TICKS`th), on the page's reckoning of the room's tick. The page's guess covers only the gap before
   * the room's event, and nothing once the room's hold has ended (`roomHoldEnded`) until a new press.
   *
   * The page's own word ends the bar in two cases, the room's end of the hold not yet in: its player dead, as the guess's
   * own gate; and Action let go (`actionDown`), as the original clears the hold bit and puts the timer back to 5.0 on that
   * frame (twin `0x0059a6e0`, D4:L494199-494202) -- so a new press never draws the hold let go (`letGo`).
   *
   * Its limits: the room pauses a stalled hold -- no command within `HOLD_LIVE_TICKS_PLACEHOLDER` ticks (`step`) -- and
   * the wire carries only `sinceTick`, so on a page under about 4 fps, or across as long a gap, this bar can end before the
   * room's commit (the guess's F-a too, `tick`). The wire carries one hold (`bomb.ts` `hold()`, the oldest): of two
   * players defusing at once the second's page draws its guess, and a hold he begins again after an earlier one of his
   * ended on the wire (`roomHoldEnded`) can draw no bar until he lets go and presses again. A let-go the room never ran
   * leaves its old hold counting: the page draws its guess for it, as before.
   */
  holdBar(): number | null {
    if (!this.actionDown || !this.deps.alive()) return null;
    const room = this.ownRoomHold();
    if (room) {
      const ticks = Math.min(HOLD_TICKS, Math.max(0, Math.floor(this.deps.serverTick() - room.sinceTick + 1e-9) + 1));
      if (room.kind === 'plant') return ticks >= HOLD_TICKS ? null : ticks / HOLD_TICKS;
      return 1 - ticks / HOLD_TICKS;
    }
    if (this.roomHoldEnded) return null;
    const progress = this.holdProgress();
    if (progress === null) return null;
    if (this.heldKind === 'plant') return this.held >= HOLD_TICKS ? null : progress;
    return 1 - progress;
  }

  /** BUG-B81: the room's plant or defuse hold for this page's player on `b` (the last wire), or null; none out of play, nor the one let go. */
  private ownRoomHold(b: BombWire | null = this.bomb): { kind: BombHold['kind']; sinceTick: number } | null {
    const h = b?.hold, id = this.deps.id();
    return this.playing && h && id !== null && h.by === id && h.kind !== 'place' && h.sinceTick !== this.letGo ? h : null;
  }

  /**
   * The context prompt the bomb asks (research 87 s5, `ACTION_ICONS`): `bomb` (`action_mp_bomb.tif`) for the carrier at
   * its side's site; `bomb_drop` (`action_drop_mp_bomb.tif`) when the manual drop's gate is open (`canDrop`); the defuse's
   * (`DEFUSE_PROMPT_ICON_READING`) beside a planted bomb of the other side; else null.
   */
  prompt(): ActionPrompt | null {
    const b = this.bomb, id = this.deps.id();
    if (!b || id === null || !this.playing || !this.deps.alive()) return null;
    const kind = this.eligible();
    if (kind === 'plant') return 'bomb';
    if (kind === 'defuse') return DEFUSE_PROMPT_ICON_READING;
    const look = this.deps.look();
    const carrying = b.state === BOMB_STATE.carried && b.carrier === id && b.hold?.kind !== 'place';
    if (look && canDrop({ carrying, tick: this.deps.serverTick(), pickupAfterTick: b.pickupAfterTick, ...look })) return 'bomb_drop';
    return null;
  }

  /**
   * Seconds left on the fuse ("MP DEFUSE BOMB"), from the room's `detonateTick` against its tick now; null unless planted.
   * FUSE-MONOTONE: a small backward step of the estimate under the same plant held at the figure last handed out
   * (`fuseAt`, `fuseShown`, `FUSE_HOLD_MAX_S_ADAPTATION`).
   */
  defuseTimer(): number | null {
    const b = this.bomb;
    if (!b || b.state !== BOMB_STATE.planted || b.detonateTick === null) { this.fuseAt = null; return null; }
    // unclamped (it may be negative: the estimate past the fuse tick), so the step back is measured on the estimate itself
    const fresh = (b.detonateTick - this.deps.serverTick()) / TICK_HZ;
    const hold = this.fuseAt === b.detonateTick && fresh - this.fuseShown <= FUSE_HOLD_MAX_S_ADAPTATION;
    this.fuseShown = hold ? Math.min(this.fuseShown, fresh) : fresh;
    this.fuseAt = b.detonateTick;
    return Math.max(0, this.fuseShown);                     // clamped to 0 only as handed out
  }

  /**
   * XR-06: the HUD's frame (`main.ts`, `matchMount.ts`, once a frame): the compass's marks
   * (`COMPASS_BASE_MARK_READING`), the fuse in the round timer's place, (PB-8) the hold bar and (BOMB-MARKS) the
   * scoreboard's carrier; nothing while the round is not in play. `hud`: the one lent at construction unless given.
   */
  hudFrame(hud: BombHud | null = this.view.hud ?? null): void {
    if (this.deps.open?.() === false) this.ownSatchelOff();     // review F2: no room, no satchel on the own body
    if (!hud) return;
    hud.setExtraMarks(this.playing ? this.marks() : []);
    hud.setDefuseTimer(this.playing ? this.defuseTimer() : null);
    hud.setHoldBar(this.playing ? this.holdBar() : null);
    // BOMB-MARKS: the scoreboard's satchel is the row of the player holding item 0x9a (FUN_0022a290 D:L79026): the
    // carrier, carried state only; the board shows it to every viewer, as the original (OT.R109 as amended).
    const b = this.bomb;
    hud.setBombCarrier?.(this.playing && b && b.state === BOMB_STATE.carried ? b.carrier : null);
  }

  /**
   * POV_HUD_ADAPTATION (`./povHud`; a browser adaptation, a replay's player's view alone): what `hudFrame` shows, for the
   * seat being watched -- the marks as his side has them and his own hold's bar, from the room's own word of who holds and
   * since which tick (`BombHold`), by `holdBar`'s rule. `tick`: the picture's.
   */
  watchedFrame(hud: Pick<BombHud, 'setExtraMarks' | 'setHoldBar'>, seat: { id: number; team: Team | null }, tick: number): void {
    if (!this.playing) return;
    hud.setExtraMarks(this.marks(seat.team));
    const h = this.bomb?.hold;
    if (!h || h.by !== seat.id || h.kind === 'place') return;
    const held = Math.min(HOLD_TICKS, Math.floor(tick - h.sinceTick + 1e-9) + 1);
    if (held > 0 && !(h.kind === 'plant' && held >= HOLD_TICKS)) hud.setHoldBar(h.kind === 'plant' ? held / HOLD_TICKS : 1 - held / HOLD_TICKS);
  }

  /** The compass's objective marks now, as `team` has them. */
  private marks(team: Team | null = this.deps.team()): CompassMark[] {
    const b = this.bomb;
    if (!b) return [];
    const out: CompassMark[] = [];
    // OT.R99: no ret_bomb while carried, for any viewer (FUN_005bbf10 D:L473680-473685 frees BOMB_GROUND at the pickup).
    // Type 1 (FUN_0059dab0 D:L457521-457523): in its type's yellow (`OBJECTIVE_MARK_RGB_READING`) and pulsing, as types
    // 1-13 do (FUN_00211510 D:L68125-68130). C-2 #10: on the ground alone, none once planted (FUN_005c2d90 calls
    // FUN_005a3530 with 1, D4:515406; the maker runs with 0, D4:498530-498545).
    if (b.state === BOMB_STATE.ground) out.push({ bitmap: 'ret_bomb.tif', x: b.pos[0]!, z: b.pos[2]!, pulse: true });
    // BOMB-MARKS (COMPASS_BASE_MARK_READING): the carrier's side's site for every side, type 2 for his side, 3 for the
    // other (FUN_005bbf10 D:L473686-473700); none for a side-less viewer (BASE_MARK_SPECTATOR_PLACEHOLDER). Planted, the
    // pickup's mark stands (`plantedBase`).
    const carrierTeam = b.state === BOMB_STATE.planted ? this.plantedBase
      : b.state === BOMB_STATE.carried && b.carrier !== null ? this.teamOf(b.carrier) : null;
    if (carrierTeam && team) {
      const site = plantSite(carrierTeam, this.deps.actions());
      if (site) out.push({ bitmap: 'ret_base.tif', x: site.at[0], z: site.at[2], type: carrierTeam === team ? 2 : 3, pulse: true });
    }
    return out;
  }

  private teamOf(id: number): Team | null {
    return id === this.deps.id() ? this.deps.team() : this.deps.teamOf?.(id) ?? null;
  }

  /**
   * The hold this page's player may count now (`holdKind`, the room's rule). PLANT-AIM: the plant on the action button's
   * pick (`pick`, the deps' when not given), as the room judges the one the page names (`aimed`). PLANT-CLOCK: no plant once
   * the round clock reads 0:00 (`plantClockOpen`), by the room's rule; the defuse has no clock test.
   */
  private eligible(pick: ReturnType<NonNullable<BombPageDeps['pick']>> | undefined = undefined): 'plant' | 'defuse' | null {
    const b = this.bomb, id = this.deps.id(), team = this.deps.team(), feet = this.deps.feet();
    if (!b || id === null || !team || !feet) return null;
    const state = { state: b.state, carrier: b.carrier, placing: b.hold?.kind === 'place', plantingTeam: b.plantingTeam, pos: b.pos };
    const p = pick !== undefined ? pick : this.carrying() ? this.deps.pick?.() ?? null : null;
    const actions = this.deps.actions();
    const kind = holdKind(state, { id, team, feet, pick: p, from: this.reachFrom(feet) }, plantSite(team, actions), actions);
    return kind === 'plant' && !plantClockOpen(this.deps.timeLeft?.() ?? null) ? null : kind;
  }

  /** PLANT-AIM: the plant's reach point (`plantReachFrom`) from the body the page lends, else the feet. */
  private reachFrom(feet: readonly number[]): readonly number[] {
    const b = this.deps.body?.();
    return b ? plantReachFrom(feet, b.yaw, b.posture) : feet;
  }

  /** PLANT-AIM: this page's player carries the bomb with no placement running (the plant's pick is read only then). */
  private carrying(): boolean {
    const b = this.bomb, id = this.deps.id();
    return !!b && id !== null && b.state === BOMB_STATE.carried && b.carrier === id && b.hold?.kind !== 'place';
  }

  /**
   * PLANT-AIM (`PLANT_REACH_READING`): the room is told the plant's pick -- the pick while it offers this side's site in
   * play (`plantAimAt`), else none -- so the room, which sees no reticle, knows the node to re-pick each tick along its
   * own look (`match/src/room.ts` `plantAimSees`). Named before the press, so the hold's first command finds it; named
   * again at once when the struck node changes (none included), and otherwise only past `PLANT_AIM_RESEND_ADAPTATION`
   * (the review's F3: one a frame overran the room's text bank).
   */
  private aimed(pick: ReturnType<NonNullable<BombPageDeps['pick']>>): void {
    const id = this.deps.id(), team = this.deps.team(), feet = this.deps.feet();
    const actions = this.deps.actions(), site = team ? plantSite(team, actions) : null;
    const offered = pick && this.playing && id !== null && site && feet && plantAimAt(site, feet, pick, actions, this.reachFrom(feet)) ? pick : null;
    const was = this.aimSent, tick = this.deps.serverTick();
    if (!offered && !was) return;
    if (offered && was && offered.path === was.path) {
      const moved = Math.hypot(offered.point[0] - was.point[0]!, offered.point[1] - was.point[1]!, offered.point[2] - was.point[2]!);
      if (moved < PLANT_AIM_RESEND_ADAPTATION.move || tick - was.tick < PLANT_AIM_RESEND_ADAPTATION.ticks) return;
    }
    this.aimSent = offered ? { path: offered.path, point: [...offered.point], tick } : null;
    this.deps.aim?.(offered ? { surface: { path: offered.path, point: [offered.point[0], offered.point[1], offered.point[2]] }, ...(offered.eye ? { eye: offered.eye } : {}) } : null);
  }

  private event(ev: ServerEvent): void {
    const was = this.bomb;
    if (ev.type === 'welcome') {
      this.bomb = ev.objective ?? null;
      this.fuseAt = null;                                               // FUSE-MONOTONE: a join or a replay seek starts afresh
      this.roomHoldEnded = false;                                       // BUG-B81: a new room's hold is its own
      this.letGo = null;
      this.plantedBase = null;                                          // C-2 #10: a joiner after the plant has no base mark
      this.aimSent = null;                                            // PLANT-AIM: a new room holds no pick of this page's
      // ONL-18b (web research 221; XR-06's join reading retired): the room's own state, the welcome's
      // `phase` -- live in `play` and, since LATER 145 (`DECIDED_HOLD_BOMB_READING`), in a decided hold -- and not decided
      // by the bomb. From a server before `phase`: a round begun (`startTick`), not waiting for its sides nor counting
      // down to its launch.
      this.playing = (ev.phase !== undefined ? ev.phase === 'play' || ev.phase === 'decided' : ev.startTick !== undefined && !ev.waiting && ev.countdown === undefined) && !decided(this.bomb);
      // LATER 150 / 155: in a decided hold, the welcome's reason -- a time-out's, else 'other' (an older room names none: an
      // elimination's taken, as before).
      this.decidedRound = ev.phase === 'decided' ? (ev.decided?.reason === 'timeout' ? 'timeout' : 'other') : null;
      this.plantClip = this.ownPlacement(this.bomb);                     // a placement under way at a welcome: no clip
      this.draw(null, this.bomb);
      this.pulse(null, this.bomb);
      this.view.valve?.('mp_bomb', this.bomb?.state ?? 0);
    } else if (ev.type === 'bomb') {
      const { type: _type, ...wire } = ev;
      // BUG-B81: the room's hold for this page ended (or became another's): the page's running guess draws no bar after it.
      if (this.ownRoomHold(wire)) this.roomHoldEnded = false;
      else if (this.ownRoomHold(was)) this.roomHoldEnded = true;
      this.bomb = wire;
      if (wire.state !== BOMB_STATE.planted) this.fuseAt = null;        // FUSE-MONOTONE: off the planted state, cleared
      // C-2 #10: planted off a carry, the carrier's base stays marked; the same plant told again keeps it; else none.
      if (wire.state !== BOMB_STATE.planted) this.plantedBase = null;
      else if (was?.state === BOMB_STATE.carried) this.plantedBase = (was.carrier !== null ? this.teamOf(was.carrier) : null) ?? wire.plantingTeam;
      this.view.valve?.('mp_bomb', wire.state);
      this.draw(was, wire);
      this.pulse(was, wire);
      this.plant(wire);
      this.dropped(was, wire);
      if (this.playing && was) this.cue(was, wire);
      if (decided(wire)) this.playing = false;
    } else if (ev.type === 'roundStart') {
      this.playing = true;
      this.decidedRound = null;
      this.plantedBase = null;
    } else if (ev.type === 'score') {
      // The room's clock: null between rounds and in the expired and over phases (`Room.timeLeft`); a counting clock
      // changes nothing (the decided hold counts too: the welcome's `phase` told it).
      if (ev.timeLeft === null) this.playing = false;
      else return;
    } else if (ev.type === 'eliminated' || ev.type === 'timedOut') {
      this.decidedRound ??= ev.type === 'timedOut' ? 'timeout' : 'other';   // LATER 145: the bomb stays live; LATER 150: the reason
      return;
    } else if (ev.type === 'roundOver' || ev.type === 'abandoned') {
      // LATER 145: an `eliminated` or a `timedOut` decides the round, not the bomb -- it stays live through the hold.
      this.playing = false;
    } else return;
    if (!this.playing || !this.eligible()) { this.held = 0; this.heldKind = null; }
  }

  /** The satchel, the world bomb and the blast for a change from `was` (null: a welcome, drawn silently) to `now`. */
  private draw(was: BombWire | null, now: BombWire | null): void {
    const v = this.view;
    const carrier = now?.state === BOMB_STATE.carried ? now.carrier : null;
    if (carrier !== this.satchelOn) {
      if (this.satchelOn !== null) v.remotePlayers?.setGearVisible(this.satchelOn, SATCHEL, false);
      if (carrier !== null) v.remotePlayers?.setGearVisible(carrier, SATCHEL, true);
      this.satchelOn = carrier;
    }
    // PB-1: the page's own body by the same rule (`FUN_0059df60` is every actor's): on while this page's seat carries.
    const own = carrier !== null && carrier === this.deps.id();
    if (own !== this.ownSatchel) {
      v.ownBody?.setGearVisible(SATCHEL, own);
      this.ownSatchel = own;
    }
    // PB-1: the pickup's `.FOOTBOMB` at the carrier (`FUN_005bbf10` D:L473662-473664): a live change into carried only --
    // not a welcome, nor a takeover's rekey (carried to carried).
    const kept = replayingKept();                                  // JOINER_KEPT_PRESENTATION_READING: a kept event's
    if (was && was.state !== BOMB_STATE.carried && carrier !== null && !kept) {
      const at = carrier === this.deps.id() ? this.deps.feet() : this.deps.bodyAt?.(carrier);
      const p = at ?? now!.pos;
      v.sound?.play(PICKUP_SOUND, [p[0]!, p[1]!, p[2]!]);
    }
    if (was?.state === BOMB_STATE.planted && now?.state === BOMB_STATE.detonated && !kept) {
      // FUN_002c1c30 D:L163926 passes type 3: FIRE_WEAPON resolves NODE_CALLER, not a type-5 point.
      // Keep the point for the existing view contract; the command has no atContext flag, so it is not added twice.
      const position: [number, number, number] = [now.pos[0]!, now.pos[1]!, now.pos[2]!];
      v.effects?.play(BLAST_EFFECT, { node: new Matrix4().makeTranslation(...position), position, normal: [0, 1, 0] });
    }
    const lies = now && (now.state === BOMB_STATE.ground || now.state === BOMB_STATE.planted || now.state === BOMB_STATE.defused);
    v.worldBomb?.place(lies ? [now.pos[0]!, now.pos[1]!, now.pos[2]!] : null);
  }

  /**
   * PB-9b: the bases' pulse for a change from `was` (null: a welcome, BASE_PULSE_JOIN_READING) to `now`. Into carried
   * (`bomb_pickup` on `mp_bomb == 2`): the carrier's side's program -- a carried bomb's new carrier with no state change
   * (a takeover's rekey) is no pickup; a carrier whose side the page does not know lights nothing. On the ground
   * (`bomb_drop` on `mp_bomb == 1`): both stopped. A welcome first puts out what the page's world had lit: the joiner's
   * world opens with both outlines off.
   */
  private pulse(was: BombWire | null, now: BombWire | null): void {
    const v = this.view.pulse;
    if (!v) return;
    if (was === null) v.drop();
    // The round's reset (state 0): the world's reset stops the bases' programs (`WorldState.reset`); only the forge's own
    // outlines (`forgeOutlinePulse`) are put out here (`BombPulseView.reset`; FP-1b, REVIEW-B 12).
    if (now?.state === BOMB_STATE.reset) { v.reset?.(); return; }
    if (now?.state === BOMB_STATE.ground) { v.drop(); return; }
    if (now?.state !== BOMB_STATE.carried || now.carrier === null || was?.state === BOMB_STATE.carried) return;
    const side = this.teamOf(now.carrier);
    if (side) v.pickup(side);
  }

  /**
   * PB-1: the plant's clip on the own body (`PLANT_ANIM`, its pistol pair with the sidearm in the hand), once a
   * placement, when the room's placement for this page's seat begins. ROOM-AUTHORITY TIMING (PF.R27; review F3; research
   * 214 s6's open question): the room is the bomb's authority, so three things the original's planter does locally at
   * its commit come a round trip later here -- this clip, the mover's hold it brings (`walk.hold`), and the own satchel's
   * hide at a drop or a plant (the original hides it locally and at once: the dropper right after sending the drop, in the
   * same call -- the send D:L457567, the hide D:L457568-457570 -- and the planter before its send, D:L473974 then
   * D:L473982). The mover's hold
   * rides the command and the body's hold code, so the room's mover and the others' bodies play it too.
   */
  private plant(now: BombWire): void {
    const since = this.ownPlacement(now);
    if (since === null || since === this.plantClip) return;
    this.plantClip = since;
    // JOINER_KEPT_PRESENTATION_READING (`./net/keptEvents`; the controller's addition to C85c): a kept placement (heard by
    // the lobby's connection before this page came: a rejoin through the lobby) is recorded as a welcome records one under
    // way -- no clip, no mover's hold; its state is the bomb's wire above.
    if (replayingKept()) return;
    this.startOwnClip(PLANT_PUSH_PASS);
  }

  /**
   * PB-1 (review F1): the manual drop's clip. Every machine's state-1 handler `FUN_0059ddb0` pushes `Place claymore`
   * (`DAT_003deb48`) on the dropper only where its controller is not remote (vtable +0x34, `CRemoteCtrl::IsRemote`;
   * research 193 s12.6), D:L457606-457612 -- the dropper's own console; the others see it through the push's replication
   * (`FUN_00588bc0` D:L446408-446416 -> `FUN_002bbaf0` Push Blend, the type's `network_log` in `animset.rdr`). Played
   * when the room puts the bomb this page carried on the ground for its own drop -- the wire's `dropWhy` 'manual', which
   * the room sets in `BombAuthority.manualDrop` against `dropped` at a death or a leave (PB-1 re-review, option B; the
   * room's hunk landed by the online-parity sweep's P25) -- in play. A page's own ask cannot tell it: the room refuses a
   * drop with no bomb event (`Room.bombAction`), and its drop for a death comes before its `kill` (`Room.kill`), so an
   * unanswered ask would reach a death drop. Whether the original's push takes on a dead actor is
   * `DEATH_DROP_CLIP_READING` (none here). The same clip as the plant's, with its pistol pair.
   */
  private dropped(was: BombWire | null, now: BombWire): void {
    const id = this.deps.id();
    if (!this.playing || id === null || was?.state !== BOMB_STATE.carried || was.carrier !== id) return;
    if (now.state !== BOMB_STATE.ground || now.dropWhy !== DROP_WHY_MANUAL) return;
    if (replayingKept()) return;                       // JOINER_KEPT_PRESENTATION_READING: a kept drop's clip and hold are history
    this.startOwnClip(BOMB_DROP_PUSH_PASS_READING);
  }

  /**
   * The own body's `Place claymore` (`PLANT_ANIM`, its pistol pair with the sidearm in the hand) and the mover's hold, on
   * its push's pass (PAR-74: `PLANT_PUSH_PASS`, `BOMB_DROP_PUSH_PASS_READING`).
   */
  private startOwnClip(pass: HoldPass): void {
    const body = this.view.ownBody;
    if (!body?.startClip) return;
    const anim = handAnim(PLANT_ANIM, body.pistol?.() ?? false);
    body.startClip(anim, isHoldClip(anim.clip) ? anim.clip : PLANT_ANIM.clip, pass);
  }

  /**
   * LATER 1427 review F1 (research 84 §7.2, "Up under a placing"; ZOOM_UP_PLACING_REFUSED_READING): whether the bomb's own
   * `Place claymore` -- the plant's or the manual drop's, `startOwnClip` -- is still the own body's top play. r0004 pushes
   * that type for both (the MPBOMB branch -0x66 at 0x5c5d08; the bomb's state-1 handler 0x5a3860 at 0x5a3960, the twin of
   * r0001 `FUN_0059ddb0` D:L457606-457612), through the push 0x582720 that writes the body's action word `+0x534`, which
   * d-pad Up's term reads (0x59b318 -> 0x57d220). The port plays both outside `GrenadeCore`, so the page's hands ask this
   * beside `GrenadeCore.placingClipActive` (`PageHands.placingClip`, `./matchActions`). Read only.
   */
  ownPlacingClip(): boolean {
    return this.view.ownBody?.placing?.() ?? false;
  }

  /** Review F2: the own body's satchel off, if it was on. */
  private ownSatchelOff(): void {
    if (!this.ownSatchel) return;
    this.view.ownBody?.setGearVisible(SATCHEL, false);
    this.ownSatchel = false;
  }

  /** The `sinceTick` of the room's placement for this page's seat, or null. */
  private ownPlacement(b: BombWire | null): number | null {
    const id = this.deps.id();
    return b?.hold?.kind === 'place' && id !== null && b.hold.by === id ? b.hold.sinceTick : null;
  }

  /** The script's cue for a live change (research 214 s3): by the bomb's side and the local team. */
  private cue(was: BombWire, now: BombWire): void {
    const audio = this.view.roundAudio;
    if (!audio || was.state === now.state) return;
    let kind: BombCueKind | null = null, owner: Team | null = null;
    // Entering mp_bomb == 2 only (`bomb_pickup`'s trigger): a carried bomb's new carrier without a state change is a session
    // takeover's rekey (`BombAuthority.rekey`), no pickup -- the satchel moves (`draw`), nothing plays.
    if (now.state === BOMB_STATE.carried && now.carrier !== null && was.state !== BOMB_STATE.carried) {
      kind = 'pickup';
      owner = this.teamOf(now.carrier);
    } else if (now.state === BOMB_STATE.ground && was.state === BOMB_STATE.carried) {
      kind = 'drop';
      owner = was.carrier !== null ? this.teamOf(was.carrier) : null;
    } else if (now.state === BOMB_STATE.planted && was.state !== BOMB_STATE.planted) {
      if (this.decidedRound === 'other') return; // LATER 145 (F1): `switch_timer` stopped by the deciding elimination (150: a time-out's, the cues')
      kind = 'planted';
      owner = now.plantingTeam;
    } else if (now.state === BOMB_STATE.defused && was.state === BOMB_STATE.planted) {
      kind = 'defused';
      owner = now.defuser !== null ? this.teamOf(now.defuser) : null;
      owner ??= now.plantingTeam === 'seal' ? 'terrorist' : now.plantingTeam === 'terrorist' ? 'seal' : null;
    } else if (now.state === BOMB_STATE.detonated && was.state === BOMB_STATE.planted) {
      kind = 'detonated';
      owner = now.plantingTeam;
    }
    // A side unknown (a carrier this page has not seated): the pickup's and the drop's cues are the same for both sides
    // on the disc (213 s2.4), so the SEALs' stand in; a result needs its side.
    if (kind && !owner && (kind === 'pickup' || kind === 'drop')) owner = 'seal';
    if (!kind || !owner) return;
    const hud = this.view.hud;
    audio.bomb(kind, owner, this.deps.team(), hud ? (text, scale) => hud.postMessage(text, scale) : undefined);
  }
}

/** The bomb decided the round: defused or detonated. */
function decided(b: BombWire | null): boolean {
  return b?.state === BOMB_STATE.defused || b?.state === BOMB_STATE.detonated;
}
