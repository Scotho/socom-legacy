import type { Object3D } from 'three';
import type { EffectHandle, EffectPlace } from './effects';
import type { PlayEvent } from './play';

/**
 * The drawing a clip's callback starts on its body (research 91 section 23.2; reading, pending review).
 *
 * `motion.rdr`'s `zanim_callback (name, time)` on a clip names a zAnim animation (research 77 section 7). The original
 * (`FUN_0028c9e0`, `CZBodyAnimBlend::CallbackTick`, D:L134377-134447) tests a clip's callbacks, up to four (D:L134442),
 * as its phase crosses each (D:L134419): the animation is looked up by name once (`FUN_0026a250`, D:L134425) and started
 * on the body -- its root part's node's parent, else that node (D:L134430-134434) -- as the animation's ROOT node:
 * `FUN_00272bb0(anim, 1, 2, node, 0)` (D:L134436). Argument type 2 (`FUN_00272c30` D:L120442-120465) puts the node in the
 * animation's root slot (`FUN_00270460`, D:L118724), and a named node of the animation is then found under its root
 * first, the world after (`FUN_0026f4e0` D:L118193-118197, D:L118215): `./effects` `EffectPlace.root`.
 *
 * The page hears a callback's sound already (`./walkSounds`, `./soundData`: the zAnim's `SOUND` commands). This is its
 * drawing: the standing head-shot deaths (`death_stand_head01`-`04`) carry `knife_blood_squirt` at 0.1 of the clip -- a
 * particle source on the body's `head`, followed, two particles every 0.05 s for half a second -- and
 * `death_stand_chest01` carries `vomit_blood` at 0, three times in ten (`test/golden/motion-rdr.json`; the disc's
 * `CZANIM`). Presentation only: nothing here touches a clip, a death, a hit or the room.
 */

/**
 * CALLBACK_DRAWN_READING: the callbacks whose zAnim the page draws on the body: the two blood animations, whose only
 * commands are particle sources on `head`, waits and a coin. The original starts every callback's zAnim on the body
 * (`FUN_0028c9e0`); the others that draw are owed, each with what it needs read first -- `show_radio`, `hide_radio` and
 * `toss_radio` (the body's `h_radio`, `handheld` and `toggle` nodes, which the page's bodies do not hold),
 * `show_cigarette`, `toss_cigarette`, `cigarette_flame`, `cigarette_smoke`, `cigarette_whisps` and `vomit` (the guards'
 * idles), and `cold_breath` (its condition's command 70 is unread, research 89). [reading: each drawn in its own task]
 */
export const CALLBACK_DRAWN_READING: ReadonlySet<string> = new Set(['knife_blood_squirt', 'vomit_blood']);

/**
 * BODY_GONE_EFFECTS_PLACEHOLDER (Codex C93 on PR 1103, 2026-12-14; research 91 s23.2-23.3): what the page does with the
 * effects rooted on a body whose object it destroys -- another's (`./remotePlayers` `remove`: its player gone, a side,
 * type or appearance rebuild, a room's clear) and its own (`./teamBody` `OwnBody`'s replacement): each stopped, its
 * particles gone at once (`./effects` `stopUsingNode`, as `FUN_00270570` D:L118735-118826 does for a node it is handed).
 * The original hands a recycled entity's node to its animations only with the entity's +0xe1 bit 5
 * (`FUN_002b2310` D:L155553-155557; r0004 `FUN_002b3d20` D4:L164137-164141), set by CTCreate::Tick alone (`FUN_005dd990`
 * D:L493188; r0004 D4:L535371) on the actors a zAnim create command makes -- never a player's body; so a player's
 * respawn stops nothing (the port's copy is drawn on), and what the original draws for an animation on a player's node
 * when that body leaves is unread. [placeholder: the port's object goes, so its effects go with it; settled by a read
 * of the player-leave path's node deletion, or a capture of a player leaving during a head-shot squirt]
 */
export const BODY_GONE_EFFECTS_PLACEHOLDER = 'stopped with the body the page destroys' as const;

type Runner = { run(name: string, place: EffectPlace): EffectHandle | null };

/**
 * A callback `name` crossed on the body whose group is `body`: its zAnim started rooted on that body, when it is one the
 * page draws (CALLBACK_DRAWN_READING) and the map holds it. Whether it was started.
 */
export function clipCallbackEffect(effects: Runner, body: Object3D | null, name: string): boolean {
  if (!body || !CALLBACK_DRAWN_READING.has(name)) return false;
  return effects.run(name, { root: body }) !== null;
}

/** What `drawClipCallbacks` asks of a play: its events, and its body's group (null with no body). */
export interface ClipCallbackSource {
  onEvent(listener: (e: PlayEvent) => void): () => void;
  bodyGroup(): Object3D | null;
}

/**
 * The page's own body: each callback its play crosses (`Play.onEvent`'s `callback`) drawn on its group. `effects` is
 * asked at each callback (the effects may be mounted after the play); a hidden tab draws none (`hidden`), as it plays no
 * round's impact (`./matchFirearm` `roundImpact`). The listener's removal.
 */
export function drawClipCallbacks(play: ClipCallbackSource, effects: () => Runner | null, hidden: () => boolean = () => false): () => void {
  return play.onEvent((e) => {
    if (e.kind !== 'callback' || hidden()) return;
    const fx = effects();
    if (fx) clipCallbackEffect(fx, play.bodyGroup(), e.name);
  });
}
