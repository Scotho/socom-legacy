/**
 * SA-7a (the server split; the seat's ruling 10): the process's last resort lives in `packages/match/src/lastResort.ts`,
 * which central's `main.ts` and the match process's install alike; re-exported here unchanged (an unpublished note).
 */
export { LAST_RESORT_EXIT, installLastResort, lastResortHandler, type LastResortKind } from '../../match/src/lastResort';
