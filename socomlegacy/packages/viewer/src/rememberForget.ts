import { pageSettings } from './pageStore';

/**
 * LATER 2355 (the main controller's R3266-R3268; a browser adaptation, GUARDED: sign-in and auth -- the console had no
 * launcher and no remember cookie): the profile delete's PENDING FORGET, kept in one place. The launcher's Delete asks
 * central to forget that profile's remembered sign-in on this browser (`POST /account/forget` `{ name }`, central's
 * `accountHttp.ts` contract step 10; `console/adapters/profile.ts` asks it). The remember cookie is HttpOnly, so only
 * central's answer can clear it; when central does not answer, the name stays MARKED here and the adapter asks again at
 * its next contact with central. One mark a name, no queue and no timer:
 * - marked by the delete before it asks (`markForget`), so an ask answered late can never mark a name again;
 * - dropped by the forget's 204 (the adapter), and nothing else of an answer;
 * - dropped by a REMEMBERED sign-in of that name that central accepts (`../connectHost` `fetchAccountService`'s login,
 *   credentials included: the console's ticked and quick sign-ins and the game's LOGIN under SAVE PASSWORD: YES) -- the
 *   player's newer choice wins, and a stale mark never forgets it (R3267). A plain sign-in leaves it: its old cookie is
 *   never shown, so the old chain lives until the mark's forget;
 * - dropped for the signed-in name by Forget this device (`./modern/session` `signOut`), whose logout clears that
 *   cookie; the other names' marks stay (R3268 (A)).
 * Names compare under central's ASCII case fold (`central/src/serviceStore.ts` `nameKey`). Stored in the page's settings
 * (`./pageStore` `pageSettings`, this origin's: the cookie is this host's, so a mark never names another server's
 * profile), as a JSON list of names. A value it did not write reads as no marks.
 */
export const FORGET_PENDING_KEY = 's2u.console.forgetPending.v1';

/** What the marks read and write: the page's settings, or a test's. */
export interface ForgetMarkStore {
  get(key: string): string | null;
  set(key: string, value: string): { ok: boolean };
}

/** Central's ASCII case fold of an account name (`nameKey`): two names an account's, or not. */
export const sameAccountName = (a: string, b: string): boolean =>
  a.replace(/[A-Z]/g, (c) => c.toLowerCase()) === b.replace(/[A-Z]/g, (c) => c.toLowerCase());

/** The names marked, oldest first. */
export function forgetMarks(store: ForgetMarkStore = pageSettings): string[] {
  let v: unknown;
  try { v = JSON.parse(store.get(FORGET_PENDING_KEY) ?? '[]'); } catch { return []; }
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

/**
 * Marks `name` (once: a name already marked, in any case, is left as it is). True when the name is marked now; false
 * when the browser refused the write (quota, storage blocked: L1 of R3275) -- the caller then asks central directly.
 */
export function markForget(name: string, store: ForgetMarkStore = pageSettings): boolean {
  const held = forgetMarks(store);
  if (held.some((n) => sameAccountName(n, name))) return true;
  return store.set(FORGET_PENDING_KEY, JSON.stringify([...held, name])).ok;
}

/** Drops `name`'s mark, in any case; nothing is written when it holds none. */
export function dropForgetMark(name: string, store: ForgetMarkStore = pageSettings): void {
  const held = forgetMarks(store);
  const kept = held.filter((n) => !sameAccountName(n, name));
  if (kept.length !== held.length) store.set(FORGET_PENDING_KEY, JSON.stringify(kept));
}
