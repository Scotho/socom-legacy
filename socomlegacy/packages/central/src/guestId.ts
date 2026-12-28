/**
 * FG-28 (W19.R6; the owner's ruling OT.R55): the account-backed guest's id range, a product-track adaptation with no
 * original behind it (OT.R53). A module of its own, with no import, so the results queue (`stats/results.ts`) can test
 * an id without loading `accounts.ts` (whose password hasher starts its worker threads at load).
 *
 * The range: the negative integers, from `GUEST_ID_FIRST` down, one a guest, never reused while the process lives. No
 * stored account's id is negative -- the store numbers accounts from 1 (`ServiceStore`'s `next.account`, an
 * `INTEGER PRIMARY KEY` counted up) -- so a guest's id can never name a stored account, nor a stored account's a guest:
 * every account-keyed store write refuses a guest's id (`not-found`), and a guest's id kept nowhere can never come back
 * as anyone's after a restart.
 */

/** The first guest's id; each next guest's is one below the last (`AccountService.guest`). */
export const GUEST_ID_FIRST = -1;

/** Whether an account id is a guest's (OT.R55): a negative integer. */
export function isGuestId(accountId: number): boolean {
  return Number.isInteger(accountId) && accountId < 0;
}
