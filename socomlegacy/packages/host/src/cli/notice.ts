import { join } from 'node:path';
import { NOTICE_LEAD_MAX_MS_ADAPTATION, NOTICE_LIVE_MS_ADAPTATION, RESTART_NOTICE_SEVERITY_ADAPTATION, restartNoticeText, writeNoticeOnce } from '../../../match/src/notices';

/**
 * SA-43c RESTART-NOTICE, Part 2 (the server split, `docs/plans/2026-10-17-server-split.md`; product track, an
 * adaptation): the host operator's notice command, `node /app/host.mjs notice restart <minutes>|now` -- run inside the
 * supervisor's container by `deploy/host/update-host.sh` (`compose exec`) before it swaps the release, after the drop to
 * `s2uhost` (`main.ts`), so the file is the supervisor's in its data directory. It writes one notice into HOST_DATA_DIR's
 * `host-notices.json` with Part 1's file layer (`match/src/notices.ts` `writeNoticeOnce`: written whole and renamed,
 * owner-only), at `RESTART_NOTICE_SEVERITY_ADAPTATION` with the approved text (`RESTART_NOTICE_TEXT_ADAPTATION`); the
 * running supervisor polls the file and tells each notice written since its start down every game's pipe
 * (`supervisor.ts`), each game's process to every seat (`system`), which the page draws as the original's server system
 * message (research 345). No free text: the command's only words are the restart's minutes or `now`. Idempotent over a
 * retry: the same notice written within `NOTICE_TWIN_MS_ADAPTATION` is not written again (said, exit 0). Exit 0 written
 * or already written; 1 not written (the line says why); 2 a usage error or no HOST_DATA_DIR. Central's own is
 * `packages/central/src/cli/noticeMain.ts`; the two share the file layer, never the file. LATER 261: a lead's notice
 * records its restart (`restartAt` = the command's clock + its minutes; the "now" none), so the games keep it and tell
 * each page welcomed later the minutes left; update-host.sh is unchanged (its `--notice-minutes` is the command's N).
 */

/** The file in HOST_DATA_DIR the command writes and the supervisor polls. */
export const HOST_NOTICES_FILE = 'host-notices.json';

/** The command's usage; its first words are update-host.sh's mark of an image that has the command (`NOTICE_MARK`). */
export const HOST_NOTICE_USAGE = 'usage: notice restart <minutes>|now   (minutes: a whole number, 1 to 1440; HOST_DATA_DIR set)';

/** The longest lead a notice may name: a day (central's own bound; LATER 261's reader refuses a `restartAt` past it). */
const MINUTES_MAX = NOTICE_LEAD_MAX_MS_ADAPTATION / 60_000;

export interface HostNoticeIo { out: (line: string) => void; err: (line: string) => void }
const CONSOLE: HostNoticeIo = { out: (l) => console.log(l), err: (l) => console.error(l) };

/** Runs `argv` (`['notice', 'restart', <minutes>|'now']`) over `env.HOST_DATA_DIR`; answers the exit code. */
export function hostNoticeMain(argv: readonly string[], env: { HOST_DATA_DIR?: string | undefined }, io: HostNoticeIo = CONSOLE, now: () => number = Date.now): number {
  const [, sub, when, ...rest] = argv;
  const minutes = when !== undefined && /^[1-9][0-9]{0,3}$/.test(when) ? Number(when) : null;
  if (sub !== 'restart' || rest.length > 0 || when === undefined || (when !== 'now' && (minutes === null || minutes > MINUTES_MAX))) {
    io.err(HOST_NOTICE_USAGE);
    return 2;
  }
  const dir = env.HOST_DATA_DIR;
  if (!dir) { io.err('notice: HOST_DATA_DIR is not set (the supervisor\'s data directory, which holds host-notices.json)'); return 2; }
  const text = restartNoticeText(when === 'now' ? 'now' : minutes!);
  try {
    const t = now();
    // LATER 261: a lead records its restart, for the games to tell each later welcome the minutes left; the "now" none
    const { notice: n, written } = writeNoticeOnce(join(dir, HOST_NOTICES_FILE), {
      severity: RESTART_NOTICE_SEVERITY_ADAPTATION, text, ...(when === 'now' ? {} : { restartAt: t + minutes! * 60_000 }),
    }, t, NOTICE_LIVE_MS_ADAPTATION);
    if (!written) {
      io.out(`notice ${n.id}: "${n.text}" was already written ${Math.round((t - n.at) / 1000)} s ago (within NOTICE_TWIN_MS_ADAPTATION): nothing written`);
      return 0;
    }
    const restart = n.restartAt !== undefined ? `, the restart at ${new Date(n.restartAt).toISOString()}` : '';
    io.out(`notice ${n.id}: "${n.text}" (severity ${n.severity})${restart}, live until ${new Date(n.until).toISOString()}; a running supervisor tells its games within seconds`);
    return 0;
  } catch (e) {
    io.err(`notice: not written: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}
