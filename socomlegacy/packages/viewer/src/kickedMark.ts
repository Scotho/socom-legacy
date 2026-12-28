import type { Settings } from '@s2u/card';
import { pageSettings } from './pageStore';

/**
 * ROLLING-SIGN-IN part C (OT.R288; product track, a browser adaptation, GUARDED: sign-in): staff kicked this browser's
 * session. While the mark stands, no load signs the player in by itself (`console/adapters/session.ts` `quick`): the next
 * sign-in is by hand. Set where a page hears central's `kicked` (`connectHost.ts` `sessionEndedWhy`, every page's); cleared
 * by a sign-in by hand and by Forget this device. It holds no name. A browser that keeps no settings keeps no mark.
 */
export const KICKED_KEY = 's2u.console.kicked.v1';

type Store = Pick<Settings, 'get' | 'set' | 'remove'>;

export const kicked = (store: Store = pageSettings): boolean => store.get(KICKED_KEY) !== null;
export function markKicked(store: Store = pageSettings): void { store.set(KICKED_KEY, '1'); }
/** Nothing is written when there is no mark. */
export function dropKicked(store: Store = pageSettings): void { if (kicked(store)) store.remove(KICKED_KEY); }
