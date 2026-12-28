import { startCentral } from './central';
import { ffMain } from './cli/ffMain';
import { hostMain } from './cli/hostMain';
import { PUBLIC_EDITION, SIGN_UP } from './publicEdition';

/**
 * PSYNC-2 (product track, a service adaptation with no original): central as people run it themselves. Its settings are read
 * from the environment (`./central.ts`), who may sign up from `S2U_SIGN_UP` (`./publicEdition.ts`); its edition is this
 * file's alone and no setting picks another.
 *
 *   publicMain.ts                               the server
 *   publicMain.ts host add | revoke | list      the hosts that may play its games, over DATA_DIR's list, then the exit
 *   publicMain.ts ff list | open | close | move the friendly-fire lobbies, over DATA_DIR's list, then the exit
 */
const [command] = process.argv.slice(2);
if (command === 'host') process.exit(hostMain(process.argv.slice(2), process.env));
if (command === 'ff') process.exit(ffMain(process.argv.slice(2), process.env));
if (command !== undefined) {
  console.error(`unknown command: this server takes "host" or "ff", or none to start (sign-up is the setting ${SIGN_UP})`);
  process.exit(2);
}
await startCentral(PUBLIC_EDITION);
