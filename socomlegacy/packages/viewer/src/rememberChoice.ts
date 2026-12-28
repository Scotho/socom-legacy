import type { Settings } from '@s2u/card';
import { pageSettings } from './pageStore';

/**
 * ROLLING-SIGN-IN (OT.R288; product track, a browser adaptation, GUARDED: sign-in): what this browser's player last chose at
 * "Remember me", for a sign-in that shows no such tick. '1' or '0', no name; null where nothing was ever chosen.
 */
export const REMEMBER_CHOICE_KEY = 's2u.console.remember.v1';

type Store = Pick<Settings, 'get' | 'set'>;

export function rememberChoice(store: Store = pageSettings): boolean | null {
  const v = store.get(REMEMBER_CHOICE_KEY);
  return v === '1' ? true : v === '0' ? false : null;
}
export function chooseRemember(on: boolean, store: Store = pageSettings): void {
  if (rememberChoice(store) !== on) store.set(REMEMBER_CHOICE_KEY, on ? '1' : '0');
}
