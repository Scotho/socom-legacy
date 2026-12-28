import type { LoadoutProfile, LoadoutRecord, LoadoutSide } from './serviceStore';

export type { LoadoutProfile, LoadoutRecord, LoadoutSide } from './serviceStore';

/**
 * SVC-24's persistence seen through one small interface (web research 167 §2): the endpoint (`loadoutHttp.ts`) and the
 * bridge's launch read (`bridge.ts`) depend on this, never on the store's file shape, so the storage behind the accounts
 * (`serviceStore.ts`'s database today, beside `accounts.ts`) can change in this one seam. `ServiceStore` is its
 * implementation: the records live on the account record and go with it.
 */
export interface LoadoutStore {
  /** Every record of the account, mission by mission. */
  loadouts(accountId: number): LoadoutRecord[];
  /** One side's record of a mission, or null. */
  loadout(accountId: number, mission: string, side: LoadoutSide): LoadoutProfile | null;
  /** One side's record of a mission kept; a `StoreError` 'full' when the account's table is full (a closed store's is 'state'). */
  setLoadout(accountId: number, mission: string, side: LoadoutSide, profile: LoadoutProfile): void;
  /** Every record of the account dropped (an account deleted or banned goes with its records). */
  deleteLoadouts(accountId: number): void;
}
