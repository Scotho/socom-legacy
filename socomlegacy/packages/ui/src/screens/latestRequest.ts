/**
 * REQUEST_FAILED_ADAPTATION (research 311 §3.7; the online menus' requests, `LatestRequest`): a request that FAILS -- the
 * page's HTTP call refused, broken off or unreadable, so its promise rejects -- ends its wait, and the screen's next visit
 * or press asks again. One that never settles is as it was: no time limit is made up. A late answer, or a late failure,
 * counts only for the newest request, under the ticket it was sent with. The console's requests go over one connection:
 * a lost one ends the whole session, so it has no failed request that leaves the menus up. A browser adaptation of the
 * transport.
 */
export const REQUEST_FAILED_ADAPTATION = 'a failed request ends its wait and the next visit or press asks again; one that never settles is as it was' as const;

/** Whether the session's ticket is still the one held at the call; with no ticket to read, always. */
export function sameSession(ticket: (() => string | null) | undefined): () => boolean {
  if (ticket === undefined) return () => true;
  const held = ticket();
  return () => held !== null && ticket() === held;
}

/** One kind of request, of which only the newest counts (`REQUEST_FAILED_ADAPTATION`). */
export class LatestRequest {
  private newest = 0;

  /**
   * `ask` sent, the ones before it no longer counted: its answer to `answered`, its failure to `failed`, each only while it
   * is the newest and `held` (`sameSession`). `ask` giving nothing -- no service -- is a request never answered.
   */
  send<T>(held: () => boolean, ask: () => Promise<T> | undefined, answered: (r: T) => void, failed: () => void = () => {}): void {
    const n = ++this.newest;
    const counts = (): boolean => n === this.newest && held();
    ask()?.then((r) => { if (counts()) answered(r); }, () => { if (counts()) failed(); });
  }
}
