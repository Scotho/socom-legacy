/**
 * LCM-11b: the `/leaderboard` document's entry (`leaderboard/index.html`): mounts the page (`./leaderboardPage`) on the
 * design system. LATER 1798 stage 2b: the page left the project site's shell for the launcher's console look, so only
 * its own stylesheet (`./leaderboard.css`, on the ds tokens `index.html` loads) comes with it -- LATER 1798 stage 2c: after
 * the stats pages' shared look (`../site/statsPage.css`), which the player and match pages load too. A browser adaptation
 * (product track, OT.R53): nothing here is a menu place.
 */
import '../site/statsPage.css';
import './leaderboard.css';
import { mountLeaderboard } from './leaderboardPage';

mountLeaderboard(document.querySelector('#leaderboard')!);
