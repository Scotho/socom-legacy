import type { SessionAccount } from './modern/session';

// Allow central's ten-second provider check to answer, but never lock Play or CONNECT on a lost response.
export const launchDeadline = () => AbortSignal.timeout(15_000);

/** Browser adaptation. The launcher releases its ticket before mounting ONLINE. Only the selected
 * profile's public identifiers cross that boundary, in memory. Central must authorize it again. */
export type OnlineProfile = { name: string; id: number };
/** Scoped to a single ONLINE form. The overlay supplies open while it can present the picker. */
export interface OnlinePicker {
  (profile: OnlineProfile): boolean;
  open?(): boolean;
  cardNames?(): readonly string[];
  useCard?(name?: string): boolean;
  showCard?(): boolean;
}
let selected: OnlineProfile | null = null;
let restoreCard: (() => void) | undefined;
export function stageLaunchProfile(account: SessionAccount | null, restore?: () => void): void {
  const previous = restoreCard;
  selected = account?.linked ? { name: account.name, id: account.linked } : null;
  restoreCard = selected ? restore : undefined;
  // The ONLINE form owns its transient records. Drop them with the selection, even from a different dialog.
  if (!selected) previous?.();
}
export function launchProfile() { return selected; }
