import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { Directory } from '../directory';
import { HOSTS_LOCK_WAIT_MS_ADAPTATION, hostFileStore } from '../hostStore';
import { FF_LOBBIES_FILE, FF_LOBBIES_STATE_FILE, HOSTS_FILE } from '../splitEnv';
import { FF_LOBBY_ROOM_SETTING, ffLobbyRoomSetting } from '../ffLobby';
import { BRIEFING_ROOM_NAMES_READING } from '../rooms';
import { ffCli } from './ff';

/**
 * FF-6 (`docs/plans/2026-10-27-ff-respawn-247-lobby.md`, FF.R7): `node --import tsx packages/central/src/main.ts ff <sub>
 * ...` -- on the box `$CENTRAL_CLI ff ...` as the service user, as `host` (`./hostMain.ts`) -- runs here, before
 * `main.ts` reads anything else (no disc, no port), over DATA_DIR's `ff-lobbies.json` (`./ff.ts`). Run it beside a
 * running central, which polls the file and applies each edit; the two write it under one lock, which the CLI waits for
 * (`HOSTS_LOCK_WAIT_MS_ADAPTATION`, as `host`). `--host` is resolved through DATA_DIR's hosts.json, as `host` resolves
 * its targets. Exit 0 done, 1 refused (the line says why; the file held by another writer past the lock's wait, or one
 * that does not read), 2 no DATA_DIR. **Product track, an adaptation.**
 */

export interface FfCliIo { out: (line: string) => void; err: (line: string) => void }

const CONSOLE: FfCliIo = { out: (l) => console.log(l), err: (l) => console.error(l) };

/**
 * Runs `argv` (`['ff', <sub>, ...]`) over `env.DATA_DIR`'s files; answers the exit code. WM-3: `CENTRAL_FF_LOBBY_ROOM` in
 * the command's own environment names the FF lobby's room in the usage's words; a lobby's name is held to 51 whatever the
 * room (`FF_LOBBY_NAME_MAX_ADAPTATION`, which fits every room); a room not of the eight exits 2. This process reads no
 * `CENTRAL_BRIEFING_ROOMS`, so whether the room is shown is central's start's check, not this one's.
 */
export function ffMain(argv: readonly string[], env: { DATA_DIR?: string | undefined; CENTRAL_FF_LOBBY_ROOM?: string | undefined }, io: FfCliIo = CONSOLE, now: () => number = Date.now): number {
  const dataDir = env.DATA_DIR;
  if (!dataDir) { io.err('ff: DATA_DIR is not set (the directory holding central\'s ff-lobbies.json)'); return 2; }
  const room = ffLobbyRoomSetting(env[FF_LOBBY_ROOM_SETTING], BRIEFING_ROOM_NAMES_READING);
  if ('error' in room) { io.err(`ff: ${room.error}`); return 2; }
  mkdirSync(dataDir, { recursive: true });
  let r: { code: 0 | 1; lines: string[] };
  try {
    r = ffCli(join(dataDir, FF_LOBBIES_FILE), join(dataDir, FF_LOBBIES_STATE_FILE), argv, {
      now: now(),
      room: room.room,                                               // WM-3: the usage's words name the room
      lockWaitMs: HOSTS_LOCK_WAIT_MS_ADAPTATION,
      // read only when --host is given: the validated list as `host` reads it (a file that does not read refuses, below)
      resolveHost: (target) => {
        const h = new Directory(hostFileStore(join(dataDir, HOSTS_FILE))).find(target);
        return h ? { name: h.name, hostId: h.hostId, revoked: h.revoked !== undefined } : null;
      },
    });
  } catch (e) {
    io.err(`ff: ${e instanceof Error ? e.message : 'the files did not open'}`);
    return 1;
  }
  for (const line of r.lines) (r.code === 0 ? io.out : io.err)(line);
  return r.code;
}
