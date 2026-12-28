/**
 * SA-29's review F1 (the server split; product track, an adaptation): a hello whose token names a key its process does
 * not hold yet -- central rotated, and the token reached the page's process before its host's refetched document -- is
 * held for the key, as `MatchGame` holds a game's (`game.ts` `holdHello`, `HELLO_HOLD_MS_ADAPTATION`), then judged again:
 * seated by the new key, or refused 4003 as before. A standing room's (`standing.ts`) and a forge process's
 * (`forgeProcess.ts`) hellos, through `MatchServer`'s hello (`StandingSeats.awaitKey`, `ForgeJoin.awaitKey`).
 */
import { HELLO_HOLD_MS_ADAPTATION } from './game';

/** The `kid` a token's header names, or null for a token that names none (not a string, no header, no kid). */
export function tokenKid(token: unknown): string | null {
  if (typeof token !== 'string') return null;
  let kid: unknown;
  try { kid = (JSON.parse(Buffer.from(token.split('.')[0] ?? '', 'base64url').toString('utf8')) as { kid?: unknown }).kid; } catch { return null; }
  return typeof kid === 'string' && kid.length > 0 && kid.length <= 128 ? kid : null;
}

/** The hellos held for a key: each released when its key comes (`check`, at every key document down) or its time passes. */
export class KeyWaits {
  private readonly held = new Set<() => void>();

  constructor(private readonly holdMs: number = HELLO_HOLD_MS_ADAPTATION) {}

  /** Resolves once `has()` holds -- re-checked at each `check` -- or after the hold; never rejects. Its timer is unref'd. */
  wait(has: () => boolean): Promise<void> {
    if (has()) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const finish = (): void => { this.held.delete(check); clearTimeout(timer); resolve(); };
      const check = (): void => { if (has()) finish(); };
      const timer = setTimeout(finish, this.holdMs);
      (timer as { unref?: () => void }).unref?.();
      this.held.add(check);
    });
  }

  /** A new key document is held: every waiting hello whose key it has goes on. */
  check(): void {
    for (const c of [...this.held]) c();
  }
}
