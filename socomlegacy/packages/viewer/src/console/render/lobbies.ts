import { LOBBY_WORDS } from '../adapters/lobbies';
import { esc, ico, type IconName } from '../icons';
import { OVERLAY_LOCK_WORDS, browseCustom, browseRows, overGame, roomFull, type Adapters, type ConsoleState, type LobbyGameView, type LobbyLine, type LobbyPlayers, type LobbySeat } from '../state';
import { screenHead } from './head';
import { browseCardHtml, browseHtml, browseMapStill, type BrowseCard, type BrowseFact, type BrowseRow } from './browse';
import { rowHtml, type Row } from './rows';
import { aside, checksOf } from './profile';

/**
 * CX-LOBBIES' screens (the console launcher plan; OT.R60 (c)): a briefing room's detail and a game's, pushed from Browse
 * rooms, and Play online's Custom matches, pushed from its row -- the retired modern Lobbies section's detail panel and
 * its Custom matches area, drawn in the console's own parts only, as `./profile` draws its screens: the ScreenHead (its
 * checks the room's or the game's count, state and lock), an ActionList item per game, fact, note and player, and the
 * aside. The rows sit in their own scroll container (`data-scroll`, CX-11). Every string from the server is set as text;
 * no medal and no game asset is drawn (MU.R3; the ranks are the original's names as text). A browser adaptation with no
 * original (OT.R28): nothing of the game's behaviour.
 */

/** One row of a lobby screen: a game (Cross opens it), a fact or a note (read only), a player, a custom match (Cross is JOIN). */
export interface LobbyItem {
  kind: 'game' | 'fact' | 'note' | 'player' | 'match';
  icon: IconName;
  title: string;
  sub: string;
  /** A game's or a custom match's id. */
  id?: string;
  /** A custom match that asks its password (FG-48a): its lock mark. */
  locked?: boolean;
}

/** The Custom matches' line while the first answer is out. */
export const CUSTOM_WAITING_WORDS = 'Reading the custom matches…';

const playerItems = (p: LobbyPlayers): LobbyItem[] => (p.kind === 'names'
  ? p.names.map((n): LobbyItem => ({ kind: 'player', icon: 'user', title: n, sub: '' }))
  : [{ kind: 'note', icon: p.private ? 'lock' : 'user', title: p.line, sub: '' }]);

/** A room's detail list: its games (or "No games yet"), then its players by name (or the line saying why none). */
export function lobbyRoomItems(a: Adapters, id: string | null): LobbyItem[] {
  const v = id === null ? null : a.rooms.room?.(id) ?? null;
  if (!v || v.kind !== 'ok') return [];
  const games: LobbyItem[] = v.games.length > 0
    ? v.games.map((g): LobbyItem => ({ kind: 'game', icon: g.locked ? 'lock' : 'armory', title: g.name, sub: g.sub, id: g.id }))
    : [{ kind: 'note', icon: 'armory', title: LOBBY_WORDS.noGames, sub: '' }];
  return [...games, ...playerItems(v.players)];
}

const lineItem = (l: LobbyLine, icon: IconName): LobbyItem => (l.kind === 'note' ? { kind: 'note', icon: 'disc', title: l.label, sub: '' } : { kind: 'fact', icon, title: l.label, sub: l.value });

/** A game's detail list: its facts, GAME DETAILS' lines, then its players. */
export function lobbyGameItems(a: Adapters, id: string | null): LobbyItem[] {
  const v = id === null ? null : a.rooms.game?.(id) ?? null;
  if (!v || v.kind !== 'ok') return [];
  return [...v.facts.map((l) => lineItem(l, 'record')), ...v.details.map((l) => lineItem(l, 'disc')), ...playerItems(v.players)];
}

/**
 * The Custom matches list: a row per listed lobby (its map, players / seats, its lock, in match), else the list's one line.
 * Over a game page JOIN is locked (OT.R60's refinement: each locked row says why in one line, as CX-PERSONA's locked rows):
 * each row carries the lock and the lock's line as its own line.
 */
export function customItems(s: ConsoleState, a: Adapters): LobbyItem[] {
  const v = a.custom?.view();
  if (!v) return [];
  if (v.kind === 'waiting') return [{ kind: 'note', icon: 'hammer', title: CUSTOM_WAITING_WORDS, sub: '' }];
  if (v.kind === 'unavailable') return [{ kind: 'note', icon: 'alert', title: v.line, sub: '' }];
  if (v.empty !== null) return [{ kind: 'note', icon: 'hammer', title: v.empty, sub: '' }];
  const joinLocked = overGame(s);
  return v.rows.map((m): LobbyItem => ({
    kind: 'match', icon: m.locked || joinLocked ? 'lock' : 'hammer', title: m.name, id: m.id, locked: m.locked,
    sub: joinLocked ? OVERLAY_LOCK_WORDS.join
      : [m.map, `${m.players}/${m.max} players`, m.locked ? 'Password' : '', m.inMatch ? LOBBY_WORDS.inMatch : ''].filter((x) => x !== '').join(' · '),
  }));
}

/** The retired section's focus adaptation, kept by the console (`keepFocus`, and Circle one level back in `../grammar`). */
export const MU_LOBBY_PAD_FOCUS_ADAPTATION = 'Circle backs out one level; a poll\'s redraw keeps the focus on its row by key; a vanished row hands it on' as const;

/** A row's key for the focus to follow: a room's, a game's or a lobby's id, else its kind and its words. */
const keyOf = (x: LobbyItem): string => x.id ?? `${x.kind}:${x.title}`;

/** The rows each list had at the last draw, and the one the focus was on (`keepFocus`). */
interface Seen { all: string; ids: readonly string[]; id: string | null }
const seen = new WeakMap<ConsoleState, Partial<Record<'rooms' | 'room' | 'custom', Seen>>>();

/** LUI-9: the briefing room tab shown at the last draw (`normalizeLobbies` keeps a poll's focus inside it). */
const roomTabShown = new WeakMap<ConsoleState, number>();

/** A screen pushed or returned to with its focus set on purpose: its list's last draw forgotten, so nothing moves it. */
export function forgetFocus(s: ConsoleState, list: 'rooms' | 'room' | 'custom'): void {
  const book = seen.get(s);
  if (book) delete book[list];
}

/**
 * MU_LOBBY_PAD_FOCUS_ADAPTATION (the retired section's, MU2-5; a browser adaptation, OT.R28): when a poll's answer changes
 * a list under the focus, the focus stays on the same row by its key, never its place; a row gone from under it hands it
 * to its neighbour -- the next row the old order had that is still there, else the one before. A list that did not change
 * (a press moved the focus, a filter or the search narrowed it) keeps the focus where the press put it. Answers the row.
 */
function keepFocus(s: ConsoleState, list: 'rooms' | 'room' | 'custom', all: readonly string[], shown: readonly string[], at: number): number {
  const book = seen.get(s) ?? {};
  seen.set(s, book);
  const prev = book[list];
  const key = all.join('\n');
  let row = at;
  if (prev && prev.all !== key && prev.id !== null && shown[at] !== prev.id) {
    const keyed = (id: string): number => shown.indexOf(id);
    const old = prev.ids.indexOf(prev.id);
    const next = [prev.id, ...prev.ids.slice(old + 1), ...prev.ids.slice(0, Math.max(0, old)).reverse()].map(keyed).find((i) => i >= 0);
    if (next !== undefined) row = next;
  }
  row = Math.max(0, Math.min(row, shown.length - 1));
  book[list] = { all: key, ids: shown, id: shown[row] ?? null };
  return row;
}

/**
 * The screens stand only while the lobby holds what they show (a room gone from the answer, a sign-out): a game goes
 * back to the room it was opened in when that stands, else to Browse rooms; Custom matches only over its adapter; each
 * screen's focus on one of its rows, following its row across a poll (`keepFocus`).
 */
export function normalizeLobbies(s: ConsoleState, a: Adapters): void {
  const lb = s.lb;
  if (s.screen === 'rooms' && (a.rooms.room || a.custom)) {
    // LR-37 (9): the merged list's rows -- the classic rooms, then the custom matches -- followed by key.
    const ids = browseRows(s, a).map((r) => (r.kind === 'custom' ? `custom:${r.id}` : r.id));
    const all = [...a.rooms.list().map((r) => r.id), ...browseCustom(s, a).map((r) => `custom:${r.id}`)];
    s.rooms.row = keepFocus(s, 'rooms', all, ids, s.rooms.row);
  }
  if (s.screen === 'game' && (lb.game === null || a.rooms.game?.(lb.game).kind !== 'ok')) {
    s.screen = lb.from === 'room' && lb.room !== null && a.rooms.room?.(lb.room).kind === 'ok' ? 'room' : 'rooms';
    lb.game = null;
  }
  if (s.screen === 'room' && (lb.room === null || a.rooms.room?.(lb.room).kind !== 'ok')) { s.screen = 'rooms'; lb.room = null; }
  if (s.screen !== 'room' && s.screen !== 'game' && lb.card !== undefined) delete lb.card;   // LUI-12: the room left, its card view forgotten
  if (s.screen === 'room') {
    const keys = lobbyRoomItems(a, lb.room).map(keyOf);
    const all = [lb.room ?? '', ...keys];
    const prev = seen.get(s)?.room;
    const changed = prev !== undefined && prev.all !== all.join('\n');
    const tab = roomTabShown.get(s);
    lb.row = keepFocus(s, 'room', all, keys, lb.row);
    // LUI-9: a poll that changed the list keeps the focus inside the tab that was shown -- a vanished last game hands it
    // to the game before it, not to the first player -- as each tab always holds a row ("No games yet" at least). A press
    // changes no list, so L1 / R1 still switch the tab.
    if (changed && tab !== undefined && roomTabOf(a, lb.room, lb.row) !== tab) {
      const [lo, hi] = roomTabRows(a, lb.room, tab);
      lb.row = Math.max(lo, Math.min(hi, lb.row));
    }
    roomTabShown.set(s, roomTabOf(a, lb.room, lb.row));
  }
  if (s.screen === 'game') lb.grow = Math.max(0, Math.min(lb.grow, lobbyGameItems(a, lb.game).length - 1));
  if (s.screen === 'custom' && !a.custom) s.screen = 'home';
  if (s.screen === 'custom') {
    const keys = customItems(s, a).map(keyOf);
    lb.crow = keepFocus(s, 'custom', keys, keys, lb.crow);
  }
}

const head = (eyebrow: string, title: string, checks = '', back: string | null = 'Play online'): string =>
  screenHead(`${ico('globe')}${esc(eyebrow)}`, title, back, checks);

/**
 * LR-3 (the launcher redesign plan, the row "Online"; LR.R8): an item in LR-1's row kinds (`./rows`; the artifact's
 * `rowsFor`): a game or a custom match a link row (its icon, its name, its line; Cross opens it or JOINs), a fact an info
 * row (its label and its value), a note or a player an info row. Its click is CX-LOBBIES' (`data-act`, `data-i` the
 * item's index, on a read-only row too, as every item carried them), its marks too: `data-item` its kind, `data-locked` a match's password, and over a game page a match
 * muted (`aria-disabled`) with the lock's line as its line. What it says is the adapter's, set as text.
 */
function itemRow(act: string, i: number, focused: boolean, x: LobbyItem, acts: boolean): string {
  const r: Row = x.kind === 'game' || x.kind === 'match' ? { kind: 'link', id: x.id ?? '', label: x.title, hint: x.sub, icon: x.icon }
    : x.kind === 'fact' ? { kind: 'info', label: x.title, value: x.sub } : { kind: 'info', label: x.title, value: '' };
  // A read-only row keeps the act and index every row carried (LR-10: reachable by Tab and by the frame's focus).
  const isLink = r.kind === 'link';
  return rowHtml(r, {
    focused, index: i, act, reach: !isLink, muted: isLink && !acts, ...(!isLink && x.icon === 'lock' ? { icon: 'lock' as const } : {}),
    attrs: `${x.locked ? 'data-locked ' : ''}data-item="${x.kind}"`,
  });
}

/** The rows under their section headers (the artifact's `H`): `parts` the headers and how many items each covers. */
function sections(act: string, focus: number, items: readonly LobbyItem[], acts: (x: LobbyItem) => boolean, parts: readonly [string, number][]): string {
  let at = 0;
  return parts.map(([label, n]) => {
    const part = items.slice(at, at + n).map((x, k) => itemRow(act, at + k, at + k === focus, x, acts(x))).join('');
    const head = n > 0 && label ? rowHtml({ kind: 'header', label }, { focused: false, index: at, act }) : '';
    at += n;
    return head + part;
  }).join('');
}

const rlist = (key: string, label: string, body: string): string =>
  `<div class="cx-rlist" role="group" aria-label="${esc(label)}" data-scroll data-key="${key}">${body}</div>`;

/** The head's "Launch target" line on the room or game that is the target (the launcher's only; the overlay sets none). */
const targetCheck = (s: ConsoleState, id: string): { text: string; ok: boolean }[] =>
  (s.mode !== 'overlay' && s.rooms.selected === id ? [{ text: 'Launch target', ok: true }] : []);

const empty = (key: string, label: string, eyebrow: string, back: string): string =>
  `<section class="cx-screen" aria-label="${esc(label)}" data-key="${key}">${head(eyebrow, label, '', back)}<div class="cx-screen__body">${rlist(`${key}-list`, label, '')}</div></section>`;

/**
 * LUI-9 (docs/plans/2026-12-09-launcher-submenus.md, "Briefing room"; LUI.R3): the briefing room on the Browse template
 * (`./browse`, LUI-0) -- its items (`lobbyRoomItems`, unchanged: the games, then the players) under two tabs L1 / R1 step,
 * Games and Players, each the run of items it holds, so the pad's row (`ConsoleState.lb.row`) says which tab is shown and
 * every row keeps its index for the click. A browser adaptation: the launcher look, nothing of the game.
 */
export const BRIEFING_TABS = ['Games', 'Players'] as const;
/**
 * LUI-9: the card's views by name. LUI-12 (LUI.R4; the owner: "while hovering a briefing room allow l2/r2 to swithc the
 * cards area, with the new view being the players on each side and the spectators above or below"): Details, and
 * Players -- the focused game's seats by side, the spectators below. L2 / R2 switch them on a game (`../grammar`
 * `pressLobbies`); they no longer page the room's list, which scrolls by its focus.
 */
export const BRIEFING_CARD_VIEWS = ['details', 'players'] as const;
export type BriefingCardView = (typeof BRIEFING_CARD_VIEWS)[number];

/** LUI-12: the view the room's card shows -- Players while `lb.card` names the open room, else Details. */
export const briefingCardView = (s: ConsoleState): BriefingCardView => (s.lb.card !== undefined && s.lb.card === s.lb.room ? 'players' : 'details');

/** LUI-12: L2 / R2 switch the card only with a game focused that the rooms adapter reads (on a player row the card is the room). */
export function briefingCardFlips(s: ConsoleState, a: Adapters): boolean {
  const it = lobbyRoomItems(a, s.lb.room)[s.lb.row];
  return it?.kind === 'game' && it.id !== undefined && a.rooms.game?.(it.id).kind === 'ok';
}

/** LUI-12: L2 or R2 on a game: Details to Players, or back; remembered while the room is open (`normalizeLobbies`). */
export function flipBriefingCard(s: ConsoleState): void {
  if (briefingCardView(s) === 'players') delete s.lb.card;
  else if (s.lb.room !== null) s.lb.card = s.lb.room;
}

/** LUI-12: the hint bar names the view L2 / R2 switch to. */
export const briefingCardHint = (s: ConsoleState): string => (briefingCardView(s) === 'players' ? 'Details' : 'Players');

/** LUI-12: the players view's words -- the sides as the launcher names them elsewhere (`../adapters/loadouts`, `./replays`). */
export const BRIEFING_PLAYERS_WORDS = {
  seal: 'SEALs', terrorist: 'Terrorists', players: 'Players', spectators: 'Spectators', joining: 'Joining',
  emptySide: 'No players yet', noSpectators: 'No spectators', label: 'Players by side',
} as const;
/**
 * LUI-12: the most rows a side's column draws -- 8 v 8 whole when nobody is joining; past it, its last row says how many
 * more ("+N more"). One row fewer while a Joining line is drawn too, so the card's height is the same either way
 * (`briefingRoomFit.test.ts`). The one list of a game with no side named fills two columns of as many rows.
 */
export const BRIEFING_SIDE_ROWS = 8;
/** LUI-12: the most names the spectators' or Joining line draws before its "+N more" (its heading counts them all). */
export const BRIEFING_LINE_NAMES = 6;
const moreWords = (n: number): string => `+${n} more`;

/**
 * LUI-12: a side's column (`seal`, `terrorist`), or the one list of a game whose seats name no side (`all`, across both
 * columns): its heading with its count, its names (one a row, at most `most`), or that it is empty.
 */
function sideHtml(side: 'seal' | 'terrorist' | 'all', names: readonly string[], most: number): string {
  const title = side === 'all' ? BRIEFING_PLAYERS_WORDS.players : BRIEFING_PLAYERS_WORDS[side];
  const shown = names.length > most ? names.slice(0, most - 1) : names;
  const rows = names.length === 0
    ? `<li class="cx-bplayers__empty">${esc(BRIEFING_PLAYERS_WORDS.emptySide)}</li>`
    : shown.map((n) => `<li>${esc(n)}</li>`).join('') + (shown.length < names.length ? `<li class="cx-bplayers__more">${esc(moreWords(names.length - shown.length))}</li>` : '');
  return `<section class="cx-bplayers__side is-${side}" aria-label="${esc(`${title}, ${names.length}`)}">`
    + `<h3 class="cx-bplayers__head">${esc(title)} <span class="cx-bplayers__n">${names.length}</span></h3><ul class="cx-bplayers__names${side === 'all' ? ' is-two' : ''}">${rows}</ul></section>`;
}

/** LUI-12: the spectators' or Joining line: its heading with its count, then its names in one line (or that there are none). */
function lineHtml(kind: 'spectators' | 'joining', names: readonly string[]): string {
  const shown = names.slice(0, BRIEFING_LINE_NAMES);
  const words = names.length === 0 ? BRIEFING_PLAYERS_WORDS.noSpectators
    : [...shown, ...(shown.length < names.length ? [moreWords(names.length - shown.length)] : [])].join(' · ');
  return `<p class="cx-bplayers__line is-${kind}"><span class="cx-bplayers__head">${esc(BRIEFING_PLAYERS_WORDS[kind])} <span class="cx-bplayers__n">${names.length}</span></span> `
    + `<span class="cx-bplayers__who">${esc(words)}</span></p>`;
}

/**
 * LUI-12: the players view's own part, from the seats the wire gives (LUI-11): the SEALs and the Terrorists in two
 * columns, then the spectators (LUI.R4: below the sides, as the original's GAME LOBBY lists SEALS, TERRORISTS,
 * SPECTATORS), then a seat with no side named under Joining. Every name escaped here: the card's `html` slot takes it as
 * markup. Null where the wire withholds the names (a private game, the names route not answering): the caller says the
 * counts instead.
 */
function seatsHtml(g: Extract<LobbyGameView, { kind: 'ok' }>): string | null {
  const seats: readonly LobbySeat[] | null = g.seats && g.seats.length > 0 ? g.seats
    : g.players.kind === 'names' ? g.players.names.map((name): LobbySeat => ({ name, side: null, spectator: false }))
      : g.players.line === LOBBY_WORDS.nobody ? [] : null;
  if (seats === null) return null;
  const on = (side: LobbySeat['side']): string[] => seats.filter((x) => !x.spectator && x.side === side).map((x) => x.name);
  const watching = lineHtml('spectators', seats.filter((x) => x.spectator).map((x) => x.name));
  const open = `<div class="cx-bplayers" role="group" aria-label="${esc(BRIEFING_PLAYERS_WORDS.label)}">`;
  // The review F1: no player seat names a side (an older central, sides not picked yet): one list, never two empty sides.
  if (!seats.some((x) => !x.spectator && x.side !== null)) {
    return `${open}<div class="cx-bplayers__sides">${sideHtml('all', on(null), 2 * BRIEFING_SIDE_ROWS)}</div>${watching}</div>`;
  }
  const joining = on(null);
  const most = joining.length > 0 ? BRIEFING_SIDE_ROWS - 1 : BRIEFING_SIDE_ROWS;
  return `${open}<div class="cx-bplayers__sides">${sideHtml('seal', on('seal'), most)}${sideHtml('terrorist', on('terrorist'), most)}</div>`
    + `${watching}${joining.length > 0 ? lineHtml('joining', joining) : ''}</div>`;
}

/** How many of a room's items its Games tab holds: its games, or the one "No games yet" line; 0 for a room not read. */
function gamesSpan(a: Adapters, id: string | null): number {
  const v = id === null ? null : a.rooms.room?.(id) ?? null;
  return v && v.kind === 'ok' ? Math.max(1, v.games.length) : 0;
}

/** LUI-9: the first and the last item index a room's tab holds (0 Games, 1 Players). */
export function roomTabRows(a: Adapters, id: string | null, tab: number): [number, number] {
  const last = Math.max(0, lobbyRoomItems(a, id).length - 1);
  const g = gamesSpan(a, id);
  return tab === 0 ? [0, Math.max(0, Math.min(last, g - 1))] : [Math.min(g, last), last];
}

/** LUI-9: the tab a room's item index is in. */
export const roomTabOf = (a: Adapters, id: string | null, row: number): number => (row < gamesSpan(a, id) ? 0 : 1);

/**
 * LUI-9 (the render fold, words): what Cross does on a game of the room, said by the card's action and the legend alike.
 * Cross opens the game's screen (`../grammar` `openGame`) and, on the launcher, makes the game the launch target
 * (`setTarget`) -- unless it is the target already, it is full (refused with its toast), the rooms adapter has no row
 * for it (nothing is set), or the console is over a game page (the overlay sets none). The plan's words "Set as launch
 * target" name only the second half: the press opens the game first, so both are said where both happen.
 */
export const BRIEFING_CROSS_WORDS = { open: 'Open this game', target: 'Open and set as target' } as const;
export function briefingCrossWords(s: ConsoleState, a: Adapters, id: string): string {
  if (s.mode === 'overlay' || s.rooms.selected === id) return BRIEFING_CROSS_WORDS.open;
  const r = a.rooms.row?.(id) ?? null;
  return r && !roomFull(r) ? BRIEFING_CROSS_WORDS.target : BRIEFING_CROSS_WORDS.open;
}

/** A count fact of a game, by its label, when the game has it. */
const factOf = (lines: readonly LobbyLine[], label: string): BrowseFact[] =>
  lines.filter((l) => l.kind === 'fact' && l.label === label).map((l) => ({ label: l.label, value: l.value }));

/**
 * LUI-9: the card of the game the focus is on, Details: the map still as its hero (`./browse` `browseMapStill`, by the
 * game's stem; none, the map's name in words), the game's name over it under its state, GAME DETAILS' facts in their order
 * (`../adapters/lobbies` `gameDetail`), then the players and the spectators as counts -- only the facts the game has --
 * and a note line where GAME DETAILS has one. Cross opens the game (and, on the launcher, makes it the launch target, as
 * the row's Cross does). On a player's row, or a room with no game, the card is the room: its name, its facts, its games.
 */
export function briefingCard(s: ConsoleState, a: Adapters, view: BriefingCardView): BrowseCard | null {
  const v = s.lb.room === null ? null : a.rooms.room?.(s.lb.room) ?? null;
  if (!v || v.kind !== 'ok') return null;
  const it = lobbyRoomItems(a, s.lb.room)[s.lb.row];
  const g = it?.kind === 'game' && it.id !== undefined ? a.rooms.game?.(it.id) ?? null : null;
  if (view === 'players' && it?.kind === 'game' && g && g.kind === 'ok') {
    // LUI-12: the same hero and Cross; the seats by side in place of the facts -- or, the names withheld, the counts the
    // wire gives (Players, Spectators) and its line saying why.
    const map = g.details.find((l) => l.kind === 'fact' && l.label === 'Map')?.value ?? it.title;
    const html = seatsHtml(g);
    const why = g.players.kind === 'note' ? g.players.line : '';
    return {
      label: `Game ${g.name}, players`, title: g.name, kicker: BRIEFING_PLAYERS_WORDS.label,
      still: browseMapStill(g.stem ?? null, g.variant, map),
      ...(html !== null ? { html } : { facts: [...factOf(g.facts, 'Players'), ...factOf(g.facts, 'Spectators')], ...(why ? { note: why } : {}) }),
      actions: [{ button: 'cross', label: briefingCrossWords(s, a, g.id), act: 'lbrow', i: s.lb.row }],
    };
  }
  if (it?.kind === 'game' && g && g.kind === 'ok') {
    const map = g.details.find((l) => l.kind === 'fact' && l.label === 'Map')?.value ?? it.title;
    const facts: BrowseFact[] = [
      ...g.details.filter((l) => l.kind === 'fact').map((l) => ({ label: l.label, value: l.value })),
      ...factOf(g.facts, 'Players'), ...factOf(g.facts, 'Spectators'),
    ];
    const note = g.details.filter((l) => l.kind === 'note').map((l) => l.label).join(' ');
    return {
      label: `Game ${g.name}`, title: g.name, kicker: g.inProgress ? LOBBY_WORDS.inProgress : LOBBY_WORDS.inLobby,
      still: browseMapStill(g.stem ?? null, g.variant, map), facts, ...(note ? { note } : {}),
      actions: [{ button: 'cross', label: briefingCrossWords(s, a, g.id), act: 'lbrow', i: s.lb.row }],
    };
  }
  return {
    label: `Briefing room ${v.name}`, title: v.name, kicker: 'Briefing room',
    facts: [...v.facts.filter((l) => l.kind === 'fact').map((l) => ({ label: l.label, value: l.value })), { label: 'Games', value: String(v.games.length) }],
  };
}

/** LUI-9: the card's markup for a view (empty when the room is not read). */
export function briefingCardHtml(s: ConsoleState, a: Adapters, view: BriefingCardView): string {
  const c = briefingCard(s, a, view);
  return c ? browseCardHtml(c) : '';
}

/** LUI-9: an item as a Browse row: a game opens (its line under its name); a player or a note is read only (muted). */
const briefingRow = (x: LobbyItem, at: number): BrowseRow => ({
  id: x.id ?? `${x.kind}-${at}`, title: x.title, ...(x.sub ? { sub: x.sub } : {}), at, ...(x.kind === 'game' ? {} : { muted: true }),
});

/**
 * A briefing room's detail (LUI-9): its count, ranks and lock in the head (as before); under it the Browse template --
 * the tabs, the shown tab's rows (each its item's index, the click `lbrow` as before), and the card of the focused row.
 */
export function lobbyRoomHtml(s: ConsoleState, a: Adapters): string {
  const v = s.lb.room === null ? null : a.rooms.room?.(s.lb.room) ?? null;
  if (!v || v.kind !== 'ok') return empty('lobby-room', 'Briefing room', 'Play online · Browse rooms', 'Browse rooms');
  const items = lobbyRoomItems(a, s.lb.room);
  const tab = roomTabOf(a, s.lb.room, s.lb.row);
  const [lo, hi] = roomTabRows(a, s.lb.room, tab);
  const rows = items.slice(lo, hi + 1).map((x, k) => briefingRow(x, lo + k));
  const checks = [...v.facts.map((x) => ({ text: `${x.label}: ${x.value}`, ok: true })), ...(v.locked ? [{ text: 'Password', ok: false }] : []), ...targetCheck(s, v.id)];
  const card = briefingCard(s, a, briefingCardView(s));                // LUI-12: the view L2 / R2 last chose in this room
  return `<section class="cx-screen" aria-label="${esc(`Briefing room ${v.name}`)}" data-key="lobby-room">
    ${head('Play online · Browse rooms', v.name, checksOf(checks), 'Browse rooms')}
    <div class="cx-screen__body">
      ${browseHtml(rows, {
        key: 'lobby-room', act: 'lbrow', focus: s.lb.row - lo, label: BRIEFING_TABS[tab] ?? 'Games',
        tabs: { items: BRIEFING_TABS, current: tab, act: 'lbtab', label: 'Games and players' }, card,
      })}
    </div>
  </section>`;
}

/** A game's detail: its count, state and lock in the head; its facts, GAME DETAILS, then its players by name. */
export function lobbyGameHtml(s: ConsoleState, a: Adapters): string {
  const v = s.lb.game === null ? null : a.rooms.game?.(s.lb.game) ?? null;
  if (!v || v.kind !== 'ok') return empty('lobby-game', 'Game', 'Play online · Browse rooms', s.lb.from === 'room' ? 'Briefing room' : 'Browse rooms');
  const items = lobbyGameItems(a, s.lb.game);
  const players = v.facts.find((x) => x.label === 'Players')?.value ?? '';
  const checks = [{ text: `Players: ${players}`, ok: true }, { text: v.inProgress ? LOBBY_WORDS.inProgress : LOBBY_WORDS.inLobby, ok: true }, ...(v.locked ? [{ text: 'Password', ok: false }] : []), ...targetCheck(s, v.id)];
  return `<section class="cx-screen" aria-label="${esc(`Game ${v.name}`)}" data-key="lobby-game">
    ${head(`Play online · ${v.roomName ?? 'Browse rooms'}`, v.name, checksOf(checks), s.lb.from === 'room' ? (v.roomName ?? 'Briefing room') : 'Browse rooms')}
    <div class="cx-screen__body">
      ${rlist('lobby-game-list', 'Game details and players', sections('lbgame', s.lb.grow, items, () => false, [['Game', v.facts.length], ['Game details', v.details.length], ['Players', items.length - v.facts.length - v.details.length]]))}
      ${aside('About this game', 'Game details', 'Its settings as the original\'s GAME DETAILS reads them from the list, then who is in it, by name only.', '')}
    </div>
  </section>`;
}

/** Custom matches: a row per listed forge lobby, Cross its JOIN -- locked over a game page with its line (OT.R60's locks). */
export function customHtml(s: ConsoleState, a: Adapters): string {
  const items = customItems(s, a);
  const locked = overGame(s);
  const v = a.custom?.view();
  const checks = [...(v?.kind === 'ok' ? [{ text: `${v.rows.length} listed`, ok: true }] : []), ...(locked ? [{ text: OVERLAY_LOCK_WORDS.join, ok: false }] : [])];
  return `<section class="cx-screen" aria-label="Custom matches" data-key="custom">
    ${head('Play online', 'Custom matches', checksOf(checks))}
    <div class="cx-screen__body">
      ${rlist('custom-list', 'Custom matches', sections('lbcustom', s.lb.crow, items, (x) => x.kind === 'match' && !locked, [['', items.length]]))}
      ${aside('About custom matches', 'Custom matches', 'Forge lobbies their hosts listed. Joining opens the forge at the lobby; a lobby with a password asks it there.', 'Not part of the original game: a browser adaptation.')}
    </div>
  </section>`;
}
