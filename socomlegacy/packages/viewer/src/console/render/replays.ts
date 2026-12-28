import { mapVariantLabel } from '@s2u/archive/mapNames';
import { dpad, esc, ico } from '../icons';
import { browseHtml, type BrowseAction, type BrowseCard, type BrowseFigure, type BrowseRow, type BrowseStill } from './browse';
import { screenHead } from './head';
import { rowHtml } from './rows';
import { discOutWords, replaysTally, replayRows, replayStatus, roundRunning, type Adapters, type ConsoleState, type HomeItem, type ReplayRow, type ReplaysMore } from '../state';

/**
 * The replays list (slice 2; not in the prototype, which draws only the empty Replays item): a pushed screen opened from
 * Profile's Replays item (the ActionList README: "A long collection (rooms, replays) is its own pushed
 * screen") -- a row per recorded match, newest first, and the focused match's card: what the record holds and Watch,
 * locked "Needs disc" while the disc is out. LUI-7: drawn on LUI-0's Browse template (`./browse`; was the RoomTable's
 * and RoomDrawer's parts). Every server string is drawn as text. The rows sit in their own scroll container
 * (`data-scroll`, CX-11). A browser adaptation with no original (OT.R28).
 */

/**
 * RV-4 on the release path (the sprint 39 close review's item 1): the list's end while the server has a page after the
 * rows read -- in existing words only (CX.R5): not asked yet, the Replays section's More (`../../modern/replays/view`
 * `moreView`, "More matches"); being read, its loading label ("Loading more"); failed, the failure's title and line in
 * the section's words (`../adapters/replays` `FAILURE_WORDS`) and the console's failed item's verb ("Try again",
 * `../state` `replaysItems`), the D-pad's down its press (`../grammar`). Not a row: the pad's focus never stands on it.
 * The close's round 2 (CX.R6: touch and mouse are release inputs too): idle or failed, it is a button
 * (`data-act="replays-more"`, out of the tab order, no `data-fk`), whose click asks as the down press on the last row
 * does (`../grammar` `replaysMore`); while the page is read it is a plain line, no control.
 */
function moreHtml(m: ReplaysMore | undefined): string {
  if (!m) return '';
  if (m.kind === 'loading') return '<div class="cx-empty" data-more="loading" aria-busy="true"><span class="cx-item__title">Loading more</span></div>';
  const body = m.kind === 'idle' ? `<span class="cx-item__title">${dpad('v')}More matches</span>`
    : `<span class="cx-item__title">${esc(m.title)}</span><span class="cx-item__sub">${esc(m.words)}</span><span class="cx-item__sub">${dpad('v')}Try again</span>`;
  // Failed, its words are said through the page's live region (MU2-14e: `../grammar` `sayReplaysFailure`, `#live`, in the
  // page before the failure), not by an `aria-live` on this button, which appears together with its words and so may
  // never be announced; the button keeps its role and its words.
  return `<button type="button" tabindex="-1" class="cx-empty" data-act="replays-more" data-more="${m.kind}">${body}</button>`;
}

/**
 * REPLAY-STILLS (product track, a browser adaptation; the owner, 2026-11-12, seat 2f: "you can just use the ones we got
 * for the leaderboards and cards"): the drawer's map picture is the map's still -- LCM.R6's owner stills
 * (`shared/map-stills/`), at central's public, same-origin route `/api/maps/<STEM>/still.png` (LCM-9,
 * `MAP_STILLS_API_PATH`), the picture the match page, the player page, the leaderboard and the public replay page already
 * draw (`../../matchPage` `stillOf`) -- for a stem the route can answer (`MP<n>`) whose picture has not failed in this
 * page. Not the disc's: no screen of the launcher decodes a map picture from the disc (a live room's `art` is never set),
 * so a map with no still says its name (REPLAY-STILL-STEM, the owner 2026-11-22: was "Map picture from your disc"; the
 * disc's picture as the fallback is owed, the next release).
 */
export const REPLAY_MAP_STILL_ADAPTATION = "the replay drawer shows LCM.R6's map still at /api/maps/<STEM>/still.png" as const;
const STILL_STEM = /^MP\d{1,2}$/;
/** The stems whose still failed to load in this page: drawn as the text from then on (no retry, no flicker). */
const failedStills = new Set<string>();
/** DAY-STILLS (a browser adaptation): a variant's still at `/api/maps/<STEM>/<variant>/still.png` (central falls back to the night one). */
export const stillKey = (map: string, variant?: string): string => (variant ? `${map}/${variant}` : map);
/** LUI-19: exported for the match report's hero (`./report`), the same still and failed-still key. */
export const stillOf = (map: string, variant?: string): string | null =>
  (STILL_STEM.test(map) && !failedStills.has(stillKey(map, variant)) ? `/api/maps/${stillKey(map, variant)}/still.png` : null);

/**
 * REPLAY-STILLS: a still that fails to load (an unknown stem's 404, the server down) is remembered and `onFail` asked to
 * draw again -- the slot then shows the text. An image's `error` does not bubble, so it is heard in the capture phase at
 * the document; no inline handler. Returns the detach.
 */
export function attachMapStillFallback(doc: Document, onFail: (stem: string) => void): () => void {
  const heard = (e: Event): void => {
    const t = e.target;
    if (!(t instanceof Element) || t.tagName !== 'IMG') return;
    const stem = t.getAttribute('data-map-still');
    if (stem === null || failedStills.has(stem)) return;
    failedStills.add(stem);
    onFail(stem);
  };
  doc.addEventListener('error', heard, true);
  return () => { doc.removeEventListener('error', heard, true); };
}

/**
 * LUI-7 (docs/plans/2026-12-09-launcher-submenus.md, "Replays list"): a row as the live adapter hands it, with what the
 * record holds beyond `ReplayRow` (`../adapters/replays` `rowOf`; LUI-8 owns the listing itself): `wins` the rounds each
 * side won and `rounds` the rounds played (the record's result, `wins` and `round`), `side` the side the listing names
 * for the signed-in account (absent: no result, or no side named for it). A hand-built row carries none of them.
 */
export interface ReplayListRow extends ReplayRow {
  wins?: { seal: number; terrorist: number };
  rounds?: number;
  side?: 'seal' | 'terrorist';
  /** The players' names in the listing's order (`names` split safely); absent on a hand-built row: `names` is split. */
  roster?: readonly string[];
  /** The signed-in account's name, when the listing names it among the players. */
  me?: string;
  /** LUI-19: the recording's own start (ISO 8601, `ReplayEntry.startedAt`), which joins it to its stored match. */
  started?: string;
}

/**
 * LUI-7 (the coordinator's clip 2: with 8 players the two-line Players fact could hide the viewer's own name): the most
 * characters the card's Players fact draws -- the account's name first, marked "(you)", then the listing's order, then
 * "+N more" for the rest. test/console/replaysBrowseFit.test.ts holds that two lines of the fact hold it.
 */
export const REPLAY_PLAYERS_CHARS = 56;

/** The card's Players words: the account first when it played, then the others in order, cut to the budget with +N more. */
function playersWords(r: ReplayListRow): string {
  const all = r.roster ?? (r.names ? r.names.split(', ') : []);
  if (!all.length) return String(r.players);
  const at = r.me !== undefined ? all.indexOf(r.me) : -1;
  const order = at < 0 ? [...all] : [`${all[at]} (you)`, ...all.slice(0, at), ...all.slice(at + 1)];
  const shown: string[] = [];
  for (let i = 0; i < order.length; i++) {
    const rest = order.length - i - 1;
    const words = [...shown, order[i]!].join(', ') + (rest > 0 ? `, +${rest} more` : '');
    if (shown.length > 0 && words.length > REPLAY_PLAYERS_CHARS) break;
    shown.push(order[i]!);
  }
  const left = order.length - shown.length;
  return `${shown.join(', ')}${left > 0 ? `, +${left} more` : ''}`;
}

/** The sides in the Replays section words (`../../modern/replays/view` `resultWords`: research 91 names them). */
const SIDES = { seal: 'SEALs', terrorist: 'Terrorists' } as const;
const other = (s: 'seal' | 'terrorist'): 'seal' | 'terrorist' => (s === 'seal' ? 'terrorist' : 'seal');
const roundsWords = (n: number): string => `${n} ${n === 1 ? 'round' : 'rounds'}`;

/** The match winner when the record ended the match (GAME COMPLETE: more rounds won; equal, none), as `resultWords` says it. */
function winnerOf(r: ReplayListRow): 'seal' | 'terrorist' | null {
  const w = r.wins!;
  return w.seal > w.terrorist ? 'seal' : w.terrorist > w.seal ? 'terrorist' : null;
}

/** How the match went for your side: the record ended the match, has a score and the listing names your side; else null. */
function outcome(r: ReplayListRow): 'won' | 'lost' | 'draw' | null {
  if (r.end !== 'match-over' || !r.wins || !r.side) return null;
  const mine = r.wins[r.side], theirs = r.wins[other(r.side)];
  return mine > theirs ? 'won' : mine < theirs ? 'lost' : 'draw';
}

/**
 * LUI-7: the row result figure. With your side named and the match over, WON / LOST / DRAW with your rounds first (the
 * good and bad tones beside the word, never colour alone); otherwise the score SEALs first, as the section says it, under
 * a caption that says how it ended. No result, none.
 */
function resultFigure(r: ReplayListRow): BrowseFigure | null {
  if (!r.wins) return null;
  const over = r.end === 'match-over';
  const how = outcome(r);
  if (how && r.side) {
    const mine = r.wins[r.side], theirs = r.wins[other(r.side)];
    return { value: `${how.toUpperCase()} ${mine}-${theirs}`, ...(how === 'won' ? { tone: 'good' as const } : how === 'lost' ? { tone: 'bad' as const } : {}) };
  }
  const won = over ? winnerOf(r) : null;
  return { value: `${r.wins.seal}-${r.wins.terrorist}`, label: !over ? 'Cut short' : won ? `${SIDES[won]} won` : 'Draw' };
}

/** A row or card still: the map's (REPLAY-STILLS, DAY-STILLS), keyed for the failed-still fallback; none, `alt` as words. */
function stillFor(r: ReplayRow, map: string, guide: string): BrowseStill {
  const src = stillOf(r.stem ?? r.map, r.variant);
  return { src, alt: src ? map : guide, key: stillKey(r.stem ?? r.map, r.variant) };
}

/**
 * LUI-7: one row of the list -- the still, the map, two lines under it, the result and the players. The coordinator's
 * clip 1 (a render at 1280x720 cut the one line and lost the length): each line leads with what it keeps first -- the
 * rules, then the rounds; the length, then the date alone (the time stays in the card's Recorded fact and the row's
 * spoken label). test/console/replaysBrowseFit.test.ts holds both at 1280x720 with the longest plausible words.
 */
function rowOf(r: ReplayListRow): BrowseRow {
  const map = mapVariantLabel(r.map, r.variant);                            // MN-1 (OT.R113): the map's name, never its stem
  const sub = [r.rules, ...(r.rounds !== undefined ? [roundsWords(r.rounds)] : [])].join(' · ');
  const sub2 = `${r.length} · ${r.when.split(' ')[0] ?? r.when}`;
  const result = resultFigure(r);
  return {
    id: r.id, title: map, sub, sub2, still: stillFor(r, map, map),
    figures: [...(result ? [result] : []), { value: String(r.players), label: 'Players' }],
    label: `Replay on ${map}, ${r.rules}, recorded ${r.when} UTC, ${r.length}, ${r.players} players${r.result !== undefined ? `, ${r.result}` : ''}`,
  };
}

/**
 * LUI-7: the card's own part, the result -- the rounds as a strip by side (the record holds each side's total, not the
 * order the rounds were won in: the strip is grouped by side and says so; the order is LUI-19's, from central's rounds),
 * then RV-4's result line in the Replays section's words (`resultWords`; `data-field="result"`, its end in `data-end`, as
 * the section's card has them). No result, nothing.
 */
function resultHtml(r: ReplayListRow): string {
  if (r.result === undefined) return '';
  let strip = '';
  if (r.wins) {
    const none = Math.max(0, (r.rounds ?? 0) - r.wins.seal - r.wins.terrorist);
    const cells = [...Array<string>(r.wins.seal).fill('seal'), ...Array<string>(r.wins.terrorist).fill('terrorist'), ...Array<string>(none).fill('none')];
    const said = `Rounds by side: ${SIDES.seal} won ${r.wins.seal}, ${SIDES.terrorist} won ${r.wins.terrorist}${none ? `, ${none} with no winner` : ''}`;
    strip = `<div class="cx-replays__strip" role="img" aria-label="${esc(said)}">${cells.map((c) => `<span class="cx-replays__round" data-side="${c}"></span>`).join('')}</div>`;
  }
  return `<div class="cx-replays__result">${strip}<p class="cx-replays__words cx-tv-sub" data-field="result"${r.end ? ` data-end="${r.end}"` : ''}>${esc(r.result)}</p></div>`;
}

/**
 * LUI-7: the focused match's card -- the still as its hero (no still: the map's name, or "Needs disc" while the disc is
 * out, as the drawer said), the rules and rounds over the map's name, the facts (when and how long, the players, your
 * side and how it went when the listing names it), the result, and Watch (Cross; locked "Needs disc to watch" while the
 * disc is out; after the round in a running round, as the legend says). Match report is LUI-19's; Share is not offered
 * here (Square refreshes this list, `../grammar`).
 */
function cardOf(r: ReplayListRow, s: ConsoleState, a: Adapters): BrowseCard {
  const ready = a.disc.state() === 'ready';
  const map = mapVariantLabel(r.map, r.variant);
  const how = outcome(r);
  const you = r.side ? [{ label: 'You', value: how ? `${SIDES[r.side]}, ${how}` : SIDES[r.side] }] : [];
  const watch: BrowseAction = roundRunning(s) ? { button: 'cross', label: 'Watch after the round', act: 'replay', i: s.rp.row, muted: true }
    : ready ? { button: 'cross', label: 'Watch', act: 'replay', i: s.rp.row }
    : { button: 'cross', label: discOutWords(a, 'Needs disc to watch'), act: 'replay', i: s.rp.row, muted: true };
  // LUI-19: Match report (Triangle) only where the replay is joined to a stored match (`../adapters/matchReport`)
  const report: BrowseAction[] = a.matchReport?.matchOf(r) ? [{ button: 'triangle', label: 'Match report', act: 'replay-report', i: s.rp.row }] : [];
  return {
    label: `Replay ${map}`, title: map,
    kicker: [r.rules, ...(r.rounds !== undefined ? [roundsWords(r.rounds)] : [])].join(' · '),
    still: stillFor(r, map, ready ? map : discOutWords(a)),
    facts: [{ label: 'Recorded', value: `${r.when} UTC, ${r.length} long` }, { label: 'Players', value: playersWords(r) }, ...you],
    html: resultHtml(r),
    actions: [watch, ...report],
  };
}

/**
 * LR-4 (the launcher redesign plan, the row "Profile"): the panel head's line under the title, as the artifact's Replays
 * panel has one -- in the launcher's truth: the server records the matches (the artifact's "on this device" is not so).
 * LUI-7: one line at the TV sizes (the head's 48ch), so the card keeps its room at 1280x720.
 */
export const REPLAYS_DESC = 'Your matches on this server, newest first.';

/**
 * LR-11 (review-lr-4 F3): with no list, the status line -- signed out, reading, refused, none -- is LR-1's info row
 * (`./rows`), as LR-3's rows beside it are drawn, not the home list's `.cx-item`: the same facts (its icon, its title,
 * the line under it, its verb where a value stands), focused, reachable by Tab and the frame's focus (LR-10's `reach`),
 * its act (`replay-status`: Cross, `../grammar`) and its focus key as before; busy while the list is read.
 */
function statusHtml(status: HomeItem, loading: boolean): string {
  return rowHtml({ kind: 'info', label: status.title, hint: status.sub, value: status.verb }, {
    focused: true, index: 0, act: 'replay-status', icon: status.icon, reach: true,
    attrs: `data-fk="replay-status"${loading ? ' aria-busy="true"' : ''}`,
  });
}

/**
 * LUI-7 (docs/plans/2026-12-09-launcher-submenus.md, "Replays list"; the owner: "approved on the replays", "give it
 * another polish pass"): the screen called Replays (was "Your matches") on LUI-0's Browse template (`./browse`): the rows
 * on the left (the act `replay`, the focus key `replay-<id>` as before), the focused match's card on the right, the
 * tally under the list; the More line, or with no rows the status row, at the list's end (`after`). The card's room at
 * 1280x720 is `../replay.css`'s LUI-7 block (the hero gives way before the facts and Watch). A browser adaptation.
 */
export function replaysHtml(s: ConsoleState, a: Adapters): string {
  const rows = replayRows(a) as readonly ReplayListRow[];
  const focus = rows[s.rp.row];
  const v = a.replays.view?.();
  const status = replayStatus(a);
  const after = rows.length ? moreHtml(v?.kind === 'ok' ? v.more : undefined) : status ? statusHtml(status, v?.kind === 'loading') : '';
  const body = browseHtml(rows.map(rowOf), {
    key: 'replay', act: 'replay', focus: s.rp.row, label: 'Recorded matches', after,
    ...(v?.kind === 'ok' ? { foot: `${replaysTally(v)} · newest first` } : {}),
    card: focus ? cardOf(focus, s, a) : null,
  });
  return `<section class="cx-screen" aria-label="Replays" data-key="replays">
    ${screenHead(`${ico('replay')}Replays`, 'Replays', 'Profile', '', REPLAYS_DESC)}
    <div class="cx-screen__body">${body}</div>
  </section>`;
}
