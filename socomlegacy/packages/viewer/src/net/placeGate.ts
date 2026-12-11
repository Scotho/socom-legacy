import { LADDER_RELOAD_CLIPS, NOFIRE_STATE_READING, type TraversalKind } from '../traversal';

/**
 * Research 392 s3 (the CanStartAction fix; reading, pending review): r0004 asks the actor's action gate with action 0
 * before the claymore's push (r4 0x5c5780-0x5c578c, after the wading test) and before the PMN's (r4 0x5c58b8-0x5c58c4,
 * after the wading test). On a 0 answer the branch returns before the push, the kit's placing bit, the 1.3 s timer and
 * the count, with no message. r0001 asks none (0x5bebd0, 0x5bece0). The gate is r4 0x5ba680, the twin of r0001
 * `FUN_005b4340` (D:L469307-469545). With argument 0 it runs only its prelude (D:L469320-469335; r4 0x5ba694-0x5ba75c),
 * misses every argument test, and answers 1 (D:L469536). So action 0 refuses exactly the prelude's cases:
 *   - the alive bit (`+0xe1` 0x10) clear, or state 8 ('dead');
 *   - `Fall forward` / `Fall backwards` playing (`FUN_00588030`, IsFallBlend) ('fall');
 *   - `Land forward` / `Land backwards` (`FUN_00587fe0`, IsKnockdownLandingBlend; the port's `landDeath`,
 *     `landBackwards`) ('landing');
 *   - the action `seal_180` (`FUN_00577e40` with `DAT_003deae0`, r4 0x409cb0) ('180');
 *   - state 5, or the top motion's kind (`+0x2b`) 5: the ladder (research 201 s1; the port's `LADDER_RELOAD_CLIPS`,
 *     the same law LATER 562 reads off this prelude) ('ladder');
 *   - the action `seal_dive2prone` (`FUN_00577e40` with `DAT_003def08`, r4 0x40a0d8) ('dive').
 * The identities of the two statics are research 392 s1's, twinned by their place in otherwise identical words.
 * The page asks it in `GrenadeThrower.startPlacing` (silently, the original's), the room in `MoverSim` at the
 * command whose hold code lays `Place claymore` for the claymore or the PMN, on the same mover state. The bomb's plant
 * (the same clip, pass 'before') is not asked: it is not the kit's fire.
 */
export type PlaceGateRefusal = 'dead' | 'fall' | 'landing' | '180' | 'ladder' | 'dive' | 'climb' | 'posture';

/**
 * LATER 1742 CANFIRE-CLIMB-ACTIONS (W5 batch 6 #45; atlas-parity's reading, pending review): r0004's CanFire
 * `FUN_005adae0` refuses six actions outright (D4:L503736-503749) -- 0x2a `Climb crate`, 0x21 `Stand -> Hang`, 0x2c
 * `Stand -> Ladder` (research 313 s1 item 1's types), r4 0x409e60 `Climb medium`, 0x409e70 `Climb over`, 0x409e50
 * `Step up` (the r0004 anim-type table) -- so a claymore's or a PMN's placing pressed mid-climb is refused, silently, as
 * the prelude's are ('climb'). Their clips in the port (`../traversal` `CLIPS`). The hang itself is not one of the six.
 * Asked here after the prelude's ladder (Stand -> Ladder is in both: refused either way). At the placing r0004 asks CanFire
 * first (WillFireWeapon, before the count): `placeCanFireRefused`, LATER 1862 fold 1.
 */
/**
 * LATER 1742's review F1 (reading, pending review): CanFire's posture test (r4 0x5adb10-0x5adb50) refuses an actor
 * state outside {0, 1, 2, 3, 6}. The port's moves in such a state are `NOFIRE_STATE_READING`'s (the ladder's, state 5,
 * and the hang's, state 4: research 313 s1.4, D:L442288-442293); the ladder and the "180" answer the prelude first, so
 * what this adds is the hang ('posture'). The state each move writes is the reading's, not read per move (`../traversal`).
 */
const CANFIRE_STATE_REFUSED: ReadonlySet<TraversalKind> = new Set(NOFIRE_STATE_READING);

const CANFIRE_CLIMB_CLIPS: ReadonlySet<string> = new Set([
  'seal_climbcrate', 'seal_stand2hang', 'seal_stand2ladder', 'seal_climb_medium', 'seal_climb_over', 'seal_step_up',
]);

/** What the gate reads of the mover: the clip on its action layer, and the traversal's state. */
export interface PlaceGateMover {
  readonly action: { readonly name: string } | null;
}
export interface PlaceGateMoves {
  state?(): { kind: string; clip: string | null };
}

const FALLS: ReadonlySet<string> = new Set(['fallForward', 'fallBackwards']);
const LANDINGS: ReadonlySet<string> = new Set(['landDeath', 'landBackwards']);

/**
 * Why r0004's action gate 0 refuses the claymore's or the PMN's placing now, or null when it lets it start. `moves` is
 * any mover's traversal (`TraversalHooks`, `Moves`); its `state()` is read where it has one (`../traversal` `Traversal.state`).
 */
export function placeActionRefused(walker: PlaceGateMover, moves: object | null | undefined, alive = true): PlaceGateRefusal | null {
  if (!alive) return 'dead';
  const a = walker.action?.name;
  if (a !== undefined && FALLS.has(a)) return 'fall';
  if (a !== undefined && LANDINGS.has(a)) return 'landing';
  const st = (moves as PlaceGateMoves | null | undefined)?.state?.();
  if (st?.kind === 'turn180') return '180';
  if (st && (st.kind.startsWith('ladder') || (st.clip !== null && LADDER_RELOAD_CLIPS.has(st.clip)))) return 'ladder';
  if (st?.kind === 'dive') return 'dive';
  if (st?.clip != null && CANFIRE_CLIMB_CLIPS.has(st.clip)) return 'climb';   // LATER 1742: CanFire's climb actions
  if (st && CANFIRE_STATE_REFUSED.has(st.kind as TraversalKind)) return 'posture';   // F1: CanFire's states (the hang)
  return null;
}

/**
 * LATER 1862 fold 1 (the reviews' Codex 1 / Fable F1; reading, pending review): CanFire's posture test as the port has
 * it read -- `NOFIRE_STATE_READING`'s moves (the ladder's state 5 by kind, the hang's state 4) but the "180", whose state
 * is not read per move (below).
 */
const CANFIRE_POSTURE_KINDS: ReadonlySet<TraversalKind> = new Set(NOFIRE_STATE_READING.filter((k) => k !== 'turn180'));

/**
 * LATER 1862 fold 1 (reading, pending review): whether r0004's CanFire (`FUN_005adae0`) refuses this body now, by
 * CanFire's OWN tests as the port has them read -- not by which label `placeActionRefused` answers first (its order,
 * the prelude's, stays for its other callers: `MoverSim`, the mount offer, `WalkMode.placeRefused`). WillFireWeapon
 * (`FUN_005c77f0`) asks it at D4:L518200 (a 0 returns 0, D4:L518201-518203), before its online cap (D4:L518243-518244),
 * and `FUN_005c7ce0` reaches the placing branch's count (`FUN_005c5550`, D4:L517004-517005) only on a 1 (the call
 * D4:L518328, its answer tested D4:L518332). So `GrenadeCore.placingGates` refuses silently, before the cap and the count,
 * when this answers true. Its tests:
 *   - the posture test (D4:L503680): an actor state (`+0x174`) outside {6, 3, 2, 1, 0}. In the port: the ladder BY KIND
 *     (every `ladder*` move, state 5 under `NOFIRE_STATE_READING`), the hang's moves (state 4), and the death -- the port's
 *     death is the one it lays in state 8 (`../walk` `setDead`; `FUN_005af590`, D:L466696-466699, research 423), so
 *     `alive` false is state 8;
 *   - the six climb actions (D4:L503737-503742, refusing at D4:L503748-503749): `CANFIRE_CLIMB_CLIPS`, `seal_stand2ladder`
 *     included (it is also a ladder clip, where the prelude answers 'ladder' first).
 * LEFT UNREAD (research 218 / 101, `R4_PLACE_NOFIRE_READING`'s row): the "180" (`seal_180`; the state the turn writes is
 *   not read per move, so it keeps the count's message); the ladder by clip only (a `LADDER_RELOAD_CLIPS` clip under a
 *   non-ladder kind: its state is not read); the death by the alive bit (`+0xe1` 0x10) alone with a state other than 8 (the
 *   port keeps no such body); and CanFire's other refusals -- the `+0x1060` bit 0x20 (D4:L503681), a kind-8 top motion
 *   (`+0x2b`, D4:L503684), `FUN_005ad9f0` / `FUN_005ad790` / `FUN_005ad660` (D4:L503688-503692), the three action-type
 *   pairs (D4:L503695-503726), state 9 (D4:L503729), `FUN_0058d5c0` (D4:L503733), `+0x1e4` (D4:L503735), `+0xeac`
 *   (D4:L503751), the `+0x1060` bit 0x10 (D4:L503752), and the placed-charge class refusal (D4:L503756-503763: the
 *   actions 8/9 `FUN_0058d580` or 10/11 `FUN_0058d540`, or the hand byte `+0xf79` at 4, with the item's class -0x69,
 *   i.e. 0x97, the claymore's and the PMN's -- `FIRE_PLACED_CHARGE_HAND_READING`'s rule in `./fireCapability`, whose
 *   wiring into the placing start is LATER 1482) -- none modelled here.
 */
export function placeCanFireRefused(_walker: PlaceGateMover, moves: object | null | undefined, alive = true): boolean {
  if (!alive) return true;
  const st = (moves as PlaceGateMoves | null | undefined)?.state?.();
  if (!st) return false;
  if (st.clip != null && CANFIRE_CLIMB_CLIPS.has(st.clip)) return true;
  return CANFIRE_POSTURE_KINDS.has(st.kind as TraversalKind);
}
