import { esc, ico } from '../icons';
import { launcherBackLabel } from '../routes';
import { serverItems, type Adapters, type ConsoleState } from '../state';
import { screenHead } from './head';
import { rowHtml, type InfoTone, type Row } from './rows';

/**
 * CX-28 (CX.R14): the Server screen. A browser adaptation with no original (OT.R28).
 *
 * LUI-6 (the launcher submenus plan, `docs/plans/2026-12-09-launcher-submenus.md`, the row LUI-6; LUI.R1 (6, 7), the owner:
 * "add a batch to update our server status to use the same design", "merge server status and server information";
 * LUI.R5, reversed in part by the controller on 2026-12-09: Home keeps its row): one screen, Server status, with two doors
 * -- Home's Server status row and Online's, which was Server Information. In the plan's design, built from the console's existing parts until LUI-0's shared Browse template
 * lands: on the left a list -- the verbs first (`serverItems`' order, the click `data-act="svrow"` with the item's index
 * as before), then the server's news as rows under their header, or the shared empty block when it posts none; on the
 * right a card (`cx-drawer`) -- the state as its hero (Online, Checking, Offline / Server unavailable with its retry),
 * the universe, Users / Players / Rooms as figures, and the announcement as its own card, each in the news dialog's
 * words (`./overlay` `newsHtml`). What it says is the server adapter's (CX.R5); a figure the server does not report --
 * the game version, patch level, uptime, region -- is absent, never invented. Its Back names the category it was opened
 * from (`../routes` `launcherBackLabel`). Was (LR-3, LR-37 (6, 7)): one list of info rows titled Server Information.
 */
export const SERVER_STATUS_TITLE = 'Server status';
export const SERVER_STATUS_DESC = 'The server you connect to, as it reports itself. An independent fan project; it needs your own SOCOM II disc image.';

/** The state's tone: ready good, a server that does not answer bad, checking warn. */
const statusTone = (st: ReturnType<Adapters['server']['status']>): InfoTone => (st.ready ? 'good' : st.alert === false ? 'warn' : 'bad');

/** A server text's lines, each trimmed, the blank ones dropped. */
function textLines(text: string): string[] {
  return text.split('\n').map((l) => l.trim()).filter((l) => l !== '');
}

/**
 * LUI-6: a text the server sends while the owner has not written ours says so in its first word (central's texts for
 * an empty data directory, `central/src/serverTexts.ts`: "Placeholder server news: ...", "Placeholder description: ...",
 * H73). Such a text is never drawn for a player: the screen shows the shared empty block in its place.
 */
export function isPlaceholderText(text: string): boolean {
  return /^\s*placeholder\b/i.test(text);
}

/** A text's lines unless the whole text is a placeholder (`isPlaceholderText`). */
const shownLines = (text: string): string[] => (isPlaceholderText(text) ? [] : textLines(text));

/** One of the card's figures, in the order the screen draws them. */
export interface ServerFigure { id: 'users' | 'players' | 'rooms'; label: string; value: string }

/** What the Server status screen shows, read from the server adapter (CX.R5). */
export interface ServerStatusView {
  /** The hero: the state in its one wording and its tone. */
  state: { line: string; tone: InfoTone };
  /** The universe's name, or the news dialog's words while it is read or when it failed; null with no news source. */
  universe: { value: string; tone?: InfoTone } | null;
  /** Users once the universe answers; Players and Rooms once the server reports them. */
  figures: ServerFigure[];
  /** The news as lines: the universe's description, then the news text (its chunks joined), placeholders dropped. */
  news: string[];
  /** The shared empty block's words when there are no news lines, else null. */
  newsEmpty: { title: string; sub: string } | null;
  /** The announcement's lines (signed in only, the sign-in line otherwise), or null with no news source. */
  announcement: string[] | null;
}

export function serverStatusView(a: Adapters): ServerStatusView {
  const st = a.server.status();
  const t = a.server.totals();
  const n = a.server.news?.();
  const u = n?.universe;
  const universe = u?.kind === 'ok' ? { value: u.name }
    : u?.kind === 'waiting' ? { value: 'Reading the universe…' }
    : u?.kind === 'failed' ? { value: 'The universe did not answer.', tone: 'warn' as const } : null;
  const figures: ServerFigure[] = [];
  if (u?.kind === 'ok') figures.push({ id: 'users', label: 'Users', value: `${u.users}/${u.max}` });
  if (t) figures.push({ id: 'players', label: 'Players', value: String(t.players) }, { id: 'rooms', label: 'Rooms', value: String(t.rooms) });
  // LR-37 (6; the owner, 2026-10-29: "Remove server news. Put it in server information."): the universe's description and
  // the news, the news dialog's. The news is ONE text the server cut into chunks wherever 255 bytes fell (SVC-05
  // `chunkText`), so its chunks are joined first, as the original's SERVER_NEWS joins them (`@s2u/ui` universeCommands),
  // then shown a row per line, blank lines dropped (OT.R94's playtest texts are written in lines).
  const news = u?.kind === 'ok' ? [...shownLines(u.description), ...shownLines(u.news.join(''))] : [];
  const newsEmpty = news.length ? null
    : u?.kind === 'waiting' ? { title: 'Reading the news', sub: 'One moment.' }
    : u?.kind === 'failed' ? { title: 'The news did not answer.', sub: 'Press Square to try again.' }
    : { title: 'No server news', sub: 'News from the server shows here when it posts some.' };
  const an = n?.announcement;
  const announcement = !an ? null
    : textLines(an.kind === 'signed-out' ? "Sign in to read the server's announcement."
      : an.kind === 'waiting' ? 'Reading the announcement…' : an.kind === 'failed' ? 'The announcement did not answer.' : an.text);
  return { state: { line: st.line, tone: statusTone(st) }, universe, figures, news, newsEmpty, announcement };
}

/**
 * LUI-6: scrolls the Server status card's body (`data-key="server-card-body"`) by three quarters of its height, bounded to
 * its content, as a read-only modal scrolls (`../app` `scrollDialog`); answers whether it moved (false at an end or with
 * no card), so the grammar knows when the announcement's end, or the card's top, is reached.
 * LATER 2350 with LUI-6 (the 844x390 render): at the short landscape rule (`../console.css`, max-height 550px) the
 * announcement readout is its own scroller, so the INNERMOST box with room in the pressed direction is scrolled -- the
 * readout first, then the card body -- one box a press, by three quarters of that box: at the readout's end the next
 * press scrolls the body; true only where a scrollTop really changed (read back: an engine that does not scroll a box
 * keeps it), so no press is swallowed with nothing moved. Where the readout has no room (every larger layout) the body
 * is scrolled as before. A browser adaptation.
 */
export function scrollServerCard(doc: Document, direction: -1 | 1): boolean {
  const body = doc.querySelector<HTMLElement>('#stage [data-key="server-card-body"]');
  if (!body) return false;
  const readout = body.querySelector<HTMLElement>('[data-card="announcement"]');
  for (const box of readout ? [readout, body] : [body]) {
    const max = Math.max(0, box.scrollHeight - box.clientHeight);
    const was = box.scrollTop;
    const next = Math.max(0, Math.min(max, was + direction * Math.max(1, Math.floor(box.clientHeight * 0.75))));
    // A 1 px tolerance (the 844x390 render: a fractional layout must make no press that answers moved with nothing seen):
    // under a pixel of room is none, and a read-back under a pixel from where it was is no move.
    if (Math.abs(next - was) < 1) continue;
    box.scrollTop = next;
    if (Math.abs(box.scrollTop - was) >= 1) return true;
  }
  return false;
}

/** The verbs, as `serverItems` lists them: the status's Refresh an action row, each page a link row. */
function verbRows(a: Adapters): Row[] {
  return serverItems(a).map((x, i): Row => (i === 0
    ? { kind: 'action', id: 'refresh-server', label: x.verb, hint: 'Ask the server again', tone: 'primary' }
    : { kind: 'link', id: x.act, label: x.title, hint: x.sub, icon: x.icon }));
}

/** The left list: the verbs (focus `S.sv.row`), then the news under its header, or the shared empty block. */
function listHtml(s: ConsoleState, a: Adapters, v: ServerStatusView): string {
  const verbs = verbRows(a).map((r, i) => rowHtml(r, { focused: i === s.sv.row, index: i, act: 'svrow' }));
  // The read-only rows take their places after the verbs (`data-row`); they carry no act (an info row is not reachable).
  const at = verbs.length;
  const news = v.news.map((l, i) => rowHtml({ kind: 'info', label: l, value: '' }, { focused: false, index: at + 1 + i, act: 'svrow' }));
  // The shared empty block (Browse rooms' `.cx-empty`, `./rooms`), until LUI-0's shared one replaces it.
  const empty = v.newsEmpty
    ? `<div class="cx-empty" data-field="news-empty"><span class="cx-item__title">${esc(v.newsEmpty.title)}</span><span class="cx-item__sub">${esc(v.newsEmpty.sub)}</span></div>`
    : '';
  return [...verbs, rowHtml({ kind: 'header', label: 'News' }, { focused: false, index: at, act: 'svrow' }), ...news, empty].join('');
}

/**
 * The right card: the state as the hero, the universe, the figures, the announcement as its own card. The body is a scroll
 * box (`data-scroll`) only a long announcement fills; the announcement card is the screen's last pad stop (`serverRowCount`,
 * its index after the verbs), so the pad's focus brings it into view; the pointer and Tab reach it too.
 */
function cardHtml(s: ConsoleState, a: Adapters, v: ServerStatusView): string {
  const at = serverItems(a).length;
  const universe = v.universe
    ? `<dl class="cx-facts"><dt>Universe</dt><dd data-field="universe"${v.universe.tone ? ` data-tone="${v.universe.tone}"` : ''}><span data-v>${esc(v.universe.value)}</span></dd></dl>`
    : '';
  const figures = v.figures.length
    ? `<div class="cx-sides">${v.figures.map((f) => `<div class="cx-side" data-field="${f.id}"><span class="cx-side__name">${esc(f.label)}</span><span class="cx-side__n" data-v>${esc(f.value)}</span></div>`).join('')}</div>`
    : '';
  const announcement = v.announcement
    ? `<section class="cx-readout${s.sv.row === at ? ' is-focused' : ''}" data-card="announcement" aria-label="Announcement" tabindex="0" data-act="svrow" data-i="${at}"><h2 class="cx-readout__head">Announcement</h2>${v.announcement.map((l) => `<p class="cx-readout__line">${esc(l)}</p>`).join('')}</section>`
    : '';
  return `<aside class="cx-drawer" aria-label="${SERVER_STATUS_TITLE}" data-key="server-card">
    <div class="cx-drawer__map is-guide" data-field="state" data-tone="${v.state.tone}"><span class="cx-drawer__name" data-v>${esc(v.state.line)}</span></div>
    <div class="cx-drawer__body" data-scroll data-key="server-card-body">${universe}${figures}${announcement}</div>
  </aside>`;
}

export function serverHtml(s: ConsoleState, a: Adapters): string {
  const v = serverStatusView(a);
  return `<section class="cx-screen" aria-label="${SERVER_STATUS_TITLE}" data-key="server">
    ${screenHead(`${ico('globe')}Play online`, SERVER_STATUS_TITLE, launcherBackLabel(s) ?? 'Play online', '', SERVER_STATUS_DESC)}
    <div class="cx-screen__body">
      <div class="cx-rlist" role="group" aria-label="${SERVER_STATUS_TITLE}" data-scroll data-key="server-rows">${listHtml(s, a, v)}</div>
      ${cardHtml(s, a, v)}
    </div>
  </section>`;
}
