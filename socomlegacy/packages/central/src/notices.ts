/**
 * SA-43c RESTART-NOTICE (the server split): central's notices -- the store, `notices.json`'s file layer, the wording and
 * the severity -- live in `packages/match/src/notices.ts` since Part 2, the one source central and the host's supervisor
 * read (the host's `host-notices.json`, told down its games' pipes); re-exported here unchanged, as SA-7a's game line
 * (`./chat.ts` from `match/src/gameChat.ts`). Part 1's whole description is there. Central's own timing stays here.
 */
export {
  NOTICES_FILE, NOTICES_FILE_POLL_MS_ADAPTATION, NOTICES_KEPT_ADAPTATION, NOTICE_LIVE_MS_ADAPTATION, NOTICE_TWIN_MS_ADAPTATION, Notices,
  RESTART_NOTICE_SEVERITY_ADAPTATION, RESTART_NOTICE_TEXT_ADAPTATION, nextNoticeId, readNoticeFile, restartNoticeText, watchNoticeFile, writeNotice,
  writeNoticeOnce, type Notice, type Say, type SayWithdrawn, type SystemNotice,
} from '../../match/src/notices';

/**
 * RESTART_NOTICE_LEAD_ADAPTATION: when the notices go (the merge controller's approval, 2026-10-21; the scripts are
 * `deploy/central/autorelease.sh` and `deploy/central/box.sh`).
 */
export const RESTART_NOTICE_LEAD_ADAPTATION = 'autorelease: "in about N minutes" at its first sight of a new tip of main (N its debounce, the minutes to go), then box.sh deploy sends "now" just before systemctl restart; a hand box.sh deploy or rollback: "now" alone, or with --notice-minutes N "in about N minutes", N minutes waited, then "now" and the restart' as const;
