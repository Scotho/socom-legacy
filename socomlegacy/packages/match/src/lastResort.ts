/**
 * SA-7a (the server split): moved here from `packages/central/src/lastResort.ts`, which re-exports it unchanged; central
 * and the match process install it alike. For central the supervisor restarts the process; for a match process
 * (`./main.ts`) exit 70 means its one game ended -- the host's supervisor never restarts it (SA-7c).
 */
/**
 * The process's last resort (an unpublished note, its rest; HARD-FLOOD): a throw that nothing caught -- not the
 * socket's message guard (`server.ts` `connect`), not a room's step guard (`stepRoom`, which ends that room only) -- or a
 * promise rejected with nobody waiting on it. The process is then in a state nobody reasoned about, so it is not kept
 * running: one line is logged, naming the kind and the error's class only (never its message or stack, which may carry
 * a page's input or a player's name), and it exits with `LAST_RESORT_EXIT` so the supervisor starts it again (compose's
 * `restart: unless-stopped`; the systemd unit's `Restart=`). Every room and session goes with it, as on any restart
 * (an unpublished note). A server policy with no original.
 */

/** The exit code of a fault nothing caught: EX_SOFTWARE (sysexits.h), non-zero so every supervisor restarts. */
export const LAST_RESORT_EXIT = 70;

export type LastResortKind = 'uncaughtException' | 'unhandledRejection';

/** The handler, its log and its exit injected (the tests'); `installLastResort` gives it the process's. */
export function lastResortHandler(
  log: (entry: Record<string, unknown>) => void,
  exit: (code: number) => void,
): (kind: LastResortKind, error: unknown) => void {
  return (kind, error) => {
    try {
      log({ t: new Date().toISOString(), level: 'fatal', msg: 'uncaught', kind, error: error instanceof Error ? error.constructor.name : typeof error });
    } catch { /* the log itself is gone: exit all the same */ }
    exit(LAST_RESORT_EXIT);
  };
}

/** `main.ts`: the handler on the process's two events, exiting the process. */
export function installLastResort(log: (entry: Record<string, unknown>) => void): void {
  const handle = lastResortHandler(log, (code) => process.exit(code));
  process.on('uncaughtException', (e) => handle('uncaughtException', e));
  process.on('unhandledRejection', (e) => handle('unhandledRejection', e));
}
