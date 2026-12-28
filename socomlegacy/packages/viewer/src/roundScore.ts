import type { Settings } from '@s2u/card';
import type { Rules } from './net/protocol';
import { pageSettings } from './pageStore';

/**
 * HUD-ROUND-SCORE's setting (product track, **a browser adaptation**): the rounds each side has won, drawn on the
 * in-round HUD (`./hudLayout` `HUD_ROUND_SCORE_ADAPTATION`) and beside the captions of ROUND COMPLETE and FINAL ROUND
 * (`./roundScreens` `ROUND_SCREEN_SCORE_ADAPTATION`). The original shows them in neither place, so Off is the game's own
 * look; On is the owner's departure (OT.R237 (3), verbatim: "yes as a setting, on by default"). Options > HUD > Round
 * score; read once at a match's mount into the net page's deps (`./netPage` `roundScore`), as Join/leave lines is.
 */
export const ROUND_SCORE_KEY = 's2u.viewer.roundScore';
export type RoundScore = 'off' | 'on';
/** The values in the launcher row's order (HUD > Round score). */
export const ROUND_SCORE_VALUES: readonly RoundScore[] = ['off', 'on'];
export const ROUND_SCORE_WORDS: Readonly<Record<RoundScore, string>> = { off: 'Off', on: 'On' };
/** Unset: On -- the owner's ruling (OT.R237 (3)). A browser adaptation. */
export const ROUND_SCORE_DEFAULT_ADAPTATION: RoundScore = 'on';

/** The value this browser keeps; unset or unknown, the default. */
export function readRoundScore(settings: Settings = pageSettings): RoundScore {
  const v = settings.get(ROUND_SCORE_KEY);
  return v === 'off' || v === 'on' ? v : ROUND_SCORE_DEFAULT_ADAPTATION;
}

export function saveRoundScore(value: RoundScore, settings: Settings = pageSettings): void {
  settings.set(ROUND_SCORE_KEY, value);
}

/**
 * Whether a match has a running score to draw in its rounds: more than one round. Respawn plays one whatever count it is
 * told (`./net/rules` `isMatchOver`), and a replay's welcome names the default count, so the rules are asked too.
 */
export const manyRounds = (rules: Rules, rounds: number): boolean => rules !== 'respawn' && rounds > 1;
