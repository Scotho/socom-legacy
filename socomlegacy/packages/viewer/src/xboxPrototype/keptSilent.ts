// src/xboxPrototype/keptSilent.ts -- the Xbox lite runtime's door for the lobby's kept events: what presents, silent; what is timed, aged
import { heardTickOf, replayingKept } from '../net/keptEvents';
import type { WalkingSound } from './sound';

/**
 * JOINER_KEPT_PRESENTATION_READING (`../net/keptEvents`; the coordinator's R2749, the adoption is the welcome) on the Xbox
 * lite page -- that file's THIRD DOOR, `./walkingRuntime`'s replay over `adopt.events`, which holds no NetPage. The door
 * runs its replay inside the kept-replay signal, as `../netPage` `replayKept` does (each event marked, `leaveKeptReplay`
 * in a `finally`), and these are its parts that mirror the full page's, line for line:
 *
 * - the events not taken when kept are the shared list, `../net/keptEvents` `KEPT_PRESENTATION_EVENTS` (the runtime's
 *   `hear` asks it, as `../netPage` `event`'s first gate does); this door silences no kind that list does not hold.
 * - `keptSilentSound`, `keptSilentHud`: the runtime's PRESENTATION SINKS, each silent while a door replays kept events --
 *   `../netPage` `keptSilent`'s ONE RULE AT THE SINKS. The round audio is not a sink here: its state folds (a round
 *   started, decided, over) and its own queue schedules no kept cue (`../roundAudio` `schedule`) but the intro of a launch's own
 *   round start (`../net/keptEvents` `LAUNCH_KEPT_START_READING`), as on the full page --
 *   for which the sound is lent, with the map's data, before the replay (`./walkingRuntime` `WalkingExtras.sound`).
 * - `keptAged`: `../netPage` `keptAged`, the receipt-tick rule for a kept timed thing; `keptSince`: its welcome's `since`,
 *   the same rule for what a kept welcome dates.
 */

/**
 * The Lite sound's presentation sinks (`./sound` `walkingSound`): a world program's SOUND, an effect's, a landing, the own
 * body's fire and play events, a remote footstep, another's gun report, its round passing, its reload and its pump. The rest --
 * the audio itself, the round audio, the screen gate, the frame, the data -- passes through (`../netPage` `keptSilent`
 * gates its deps' presentation callbacks and leaves the round audio to its own queue).
 */
export const KEPT_SILENT_SOUND = ['sceneSound', 'animCallback', 'effect', 'ladderLand', 'fireEvent', 'roundFired', 'roundPast', 'reloadSound', 'afterShotSound', 'playEvent', 'remoteStep'] as const;

/** `sound` with its presentation sinks silent while a door replays kept events (`replayingKept`). */
export function keptSilentSound(sound: WalkingSound): WalkingSound {
  const out: Record<string, unknown> = { ...sound };
  for (const k of KEPT_SILENT_SOUND) {
    const f = (sound as unknown as Record<string, unknown>)[k];
    if (typeof f === 'function') out[k] = (...a: unknown[]): unknown => (replayingKept() ? undefined : (f as (...x: unknown[]) => unknown).apply(sound, a));
  }
  return out as unknown as WalkingSound;
}

/**
 * `hud` with its message window silent while a door replays kept events: `../netPage` `keptSilent`'s HUD proxy, the same
 * form (the kill feed, the elimination lines, a decision's posted lines). Every other call reaches the HUD bound to it.
 */
export function keptSilentHud<H extends object>(hud: H): H {
  return new Proxy(hud, {
    get(t, k) {
      const v = Reflect.get(t, k, t) as unknown;
      if (typeof v !== 'function') return v;
      const f = v as (...x: unknown[]) => unknown;
      return k === 'postMessage' ? (...a: unknown[]): unknown => (replayingKept() ? undefined : f.apply(t, a)) : f.bind(t);
    },
  });
}

/**
 * `../netPage` `keptAged` (the coordinator's word on R2749's limit of the fold): a kept event that starts a timed thing is
 * aged to the adoption -- its own age at the event (`ageTicks`) plus the room's ticks from its receipt (`heardTickOf`) to
 * the adoption (`at`, the newest snapshot tick when the replay began) -- or null, DROPPED as before the adoption (R2737),
 * when either tick is unknown. Outside a kept replay: `ageTicks` as it is.
 */
export function keptAged(ev: object, ageTicks: number, at: number | null): number | null {
  if (!replayingKept()) return ageTicks;
  const heard = heardTickOf(ev);
  if (heard === null || at === null) return null;
  return ageTicks + Math.max(0, at - heard);
}

/**
 * `../netPage`'s `since` in its welcome (F3 (a), the review of 150cf52954): the room's ticks from a KEPT welcome -- one the
 * lobby's connection heard -- to the adoption (`at`), by the welcome's own tick: how much older its standing result, its
 * corpses and its dead hostages are when they are laid. 0 for a live welcome, with no adoption tick, or one ahead of it.
 */
export function keptSince(welcome: { tick: number }, at: number | null): number {
  return replayingKept() && at !== null ? Math.max(0, at - welcome.tick) : 0;
}
