/** Ordered explicit mission lists: research 192 §3.8, FUN_002f8120 D:L196971.
 * The host advances once after a completed game and wraps at the list's zero terminator.
 * Medley/Random tokens are not offered by CREATE GAME and are not interpreted here.
 */
export interface MapRotation { index: number; serial: number }

export function explicitPlaylist(bytes: ArrayLike<number>, current: string): string[] {
  const maps: string[] = [];
  for (let i = 8; i < Math.min(bytes.length, 40) && bytes[i] !== 0; i++) {
    const n = bytes[i]!;
    if (!Number.isInteger(n) || n < 1 || n > 99) return [current];
    maps.push(`MP${n}`);
  }
  return maps.length ? maps : [current];
}

export function validRotation(x: unknown, length = 32): x is MapRotation {
  if (!x || typeof x !== 'object' || Array.isArray(x) || Object.keys(x).length !== 2 || !Object.hasOwn(x, 'index') || !Object.hasOwn(x, 'serial')) return false;
  const r = x as MapRotation;
  return Number.isSafeInteger(r.index) && r.index >= 0 && r.index < length
    && Number.isSafeInteger(r.serial) && r.serial >= 0;
}

export function nextRotation(maps: readonly string[], current: MapRotation): MapRotation {
  if (!maps.length || !validRotation(current, maps.length) || current.serial === Number.MAX_SAFE_INTEGER) throw new Error('invalid map rotation');
  return { index: (current.index + 1) % maps.length, serial: current.serial + 1 };
}

/** Transport adaptation: a fresh socket discards every old-map command, event and prediction.
 * This non-final close uses the lobby's existing authenticated reconnect path.
 */
export const MAP_ROTATION_CLOSE = { code: 4021, reason: 'Loading next map' } as const;
/** Transport adaptation: retained seats have one minute to reconnect, then ordinary leave rules apply. */
export const MAP_REJOIN_MS_ADAPTATION = 60_000;

/** Transport adaptation: new arrivals take no team slot a retained seat has yet to reclaim (`waitingLine.ts` `letIn`).
 * No timers here: the owning service sweep expires reservations even when the room is empty.
 */
export class PendingMapRejoins extends Map<number, number> {
  private readonly waiters = new Set<() => void>();
  /** ROTATION-REJOIN-QUEUED: the hellos waiting on a condition of the set (`waitUntil`), each re-read at every delete. */
  private readonly conditions = new Set<{ met: () => boolean; done: () => void }>();
  /**
   * ROTATION-REJOIN-QUEUED (`ROTATION_REJOIN_HOLD_ADAPTATION`, swapQueue.ts): the pending members whose hello is here and
   * waiting (`waitUntil`), each with how many of its hellos wait. A member waiting is back: the owning service's sweep
   * does not end its window as a seat never claimed (`waiting`).
   */
  private readonly back = new Map<number, number>();
  wait(): Promise<void> {
    if (this.size === 0) return Promise.resolve();
    return new Promise(resolve => { this.waiters.add(resolve); });
  }
  /**
   * ROTATION-REJOIN-QUEUED: resolves once `met` reads true -- now, or after a delete (a rejoin seated, a seat freed, a
   * window over), or when the set is cleared or empties. `account` is the pending member whose hello waits (`waiting`).
   */
  async waitUntil(account: number, met: () => boolean): Promise<void> {
    if (this.size === 0 || met()) return;
    this.back.set(account, (this.back.get(account) ?? 0) + 1);
    try {
      await new Promise<void>(resolve => { this.conditions.add({ met, done: resolve }); });
    } finally {
      const n = (this.back.get(account) ?? 1) - 1;
      if (n > 0) this.back.set(account, n); else this.back.delete(account);
    }
  }
  /** ROTATION-REJOIN-QUEUED: whether a hello of this pending member is waiting here (`waitUntil`). */
  waiting(account: number): boolean { return this.back.has(account); }
  override delete(account: number): boolean {
    const removed = super.delete(account);
    this.reread();
    return removed;
  }
  /** The conditions read again: at every delete, and by the owning service where a place came free with nobody deleted (a seated player left). */
  reread(): void {
    if (this.size === 0) this.release();
    else for (const c of [...this.conditions]) if (c.met()) { this.conditions.delete(c); c.done(); }
  }
  override clear(): void { super.clear(); this.release(); }
  private release(): void {
    for (const done of this.waiters) done();
    this.waiters.clear();
    for (const c of this.conditions) c.done();
    this.conditions.clear();
  }
}
