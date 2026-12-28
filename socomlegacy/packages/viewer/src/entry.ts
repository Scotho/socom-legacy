import './threeMeetingPlacesInstall';   // FIRST: three's meeting places closed before any three code runs (XBOX-PERF piece 3, a browser adaptation)
import { bootFailure } from './bootFailure';
import { installClientErrorBeacon, pageClientErrorBeacon } from './clientErrorBeacon';
import { installInputSources } from './inputSources';
import { bootPage } from './pageEntry';
import { startPwa } from './pwa/boot';

/**
 * `index.html`'s one script (OT.R12, 2026-10-03; OT.R19, 2026-10-04): the address decides what the page is -- the
 * front end alone at the page's base path and every path but `<base>/testroom`, the map viewer and the match (`./main`)
 * at `<base>/testroom`. The decision and its test are `./pageEntry`'s; this file only runs it on the page's own address,
 * so a test can import the decision without booting anything.
 */
// A navigation that aborts the page chunk's import rejects the boot: said, never an unhandled rejection (the WebKit
// pageerror); any other boot failure is rethrown and stays one (`./bootFailure`).
// CLIENT_ERROR_BEACON_ADAPTATION, part A (Codex on #685): the capture is on before the selected page's chunk is even asked
// for, so a failed import (`chunkload`) and every error or graphics event of the front end or the test room has its
// listener; the pages' own installs after this are no-ops (one install a window).
installClientErrorBeacon(window, pageClientErrorBeacon());
installInputSources(window);   // XBOX-DIAG (`./inputSources`): which input drove the menus and the match, counts only
// LATER 2013 (i) (a browser adaptation, OT.R28): a DualShock 3 this origin already granted is re-opened and re-selected
// (`./padBinding` `reopenPressurePad`: WebHID's granted list, no chooser); nothing to do or a failure changes nothing.
void import('./padBinding').then((m) => m.reopenPressurePad()).catch(() => undefined);
startPwa(window);
const boot = (): Promise<unknown> => bootPage(location.pathname + location.search).catch(bootFailure);
// Browser adaptation: install the bounded local recorder before any load only on the explicit diagnostic URL.
// An unavailable diagnostic chunk must not prevent the game from booting. Ordinary visits import no diagnostic UI.
if (new URLSearchParams(location.search).get('xboxdiag') === '1') {
  void import('./xboxDiagnostics').then(m => { m.installXboxDiagnostics(window); })
    .catch(() => undefined).then(boot);
} else {
  void boot();
}
