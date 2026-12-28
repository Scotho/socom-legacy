import { sideRounds, type SideRoundsSeat } from '../../../../match/src/stats/sideRounds';
import { mapVariant, mapVariantLabel } from '@s2u/archive/mapNames';
import { accountServiceBase, replayDevDoors } from '../../connectHost';
import { noteKeptDisc } from '../../discPrompt';
import { firstLoadVeilStands, liftFirstLoadVeil } from '../../firstLoadVeil';
import { durationText, fetchPublicReplayEntry, type ReplayEntry } from '../../modern/replays/data';
import type { ReplayStage } from '../../modern/replays/stage';
import { PAD_L3, PAD_SELECT, PAD_START } from '../../modern/replays/viewerKeys';   // LUI-20
import { clanTagText } from '../../site/playerLink';
import { liveDisc } from '../adapters/disc';
import { livePad } from '../adapters/pad';
import { mountReplayWatch, type ReplayWatchHandle } from '../adapters/replays';   // LUI-20: the launcher's watch handle
import { fit } from '../fit';
import { handledKeys, viewerOwner, viewerPress, type HandledKeys } from '../grammar';           // LUI-20: the one table, the one viewer branch
import { btn, dpad, esc, ico, shoulders, type FaceButton } from '../icons';
import { padFrame, type Held, type PadLike } from '../input';                       // LUI-20: the console's pad edge and repeat
import type { ReplayPageRoute } from '../routes';
import { CHECKING_DISC_WORDS, KEPT_CHECK_LINE, type Adapters, type Button, type ConsoleState, type DiscState } from '../state';
import type { ExtractEnv, ExtractionState } from '../../discExtract';
import { screenHead } from './head';
import { BRAND_LOGO_ALT, BRAND_LOGO_URL } from './header';
import { fitLegend, prompts, PROMPT_RANK, type BarView, type Prompt } from './legend';                     // LUI-20: the one hint derivation
// RV2-04 (RV2.R4): the viewer's chrome is the console's own sheet, as the launcher's Watch loads it (`../adapters/replays`).
import '../replay.css';
// LCM-RP's render fold (REPLAY_PUBLIC_LAYOUT_ADAPTATION): this page's own layout -- one scrolling document, the stage, the board
import '../replayPage.css';

/**
 * LCM-RP (the replay batch's RB-12, its Q2 and Q8; the LCM plan, LCM.R20 overturned by the owner 2026-11-10: "our match
 * history is missing a link to replays"; the design's Part 7/8): the replay page `/replay/<id>[?match=<matchId>]`, the
 * launcher's own document (central injects its head, `packages/central/src/replayLinkHttp.ts`) booted by its path
 * (`../main`, `../routes` `replayPageOf`) into the existing replay viewer on that replay. A browser adaptation with no
 * original (OT.R28, OT.R53, product track): SOCOM II shares no replay, and nothing of the game is read or changed here.
 *
 * - **The entry** is central's public one (RB-6, `../../modern/replays/data` `fetchPublicReplayEntry`): its 404 -- an id
 *   central does not know, a replay not public, a `match` that does not name it -- is said plainly ("not found"); any
 *   other failure is "could not load" with Try again, never "not found". A malformed id never reaches here: Home.
 * - **The names and the match's scoreboard always show** (Q2): the stats route's match (`/api/stats/match/<matchId>`,
 *   `replayBoardOf`) -- each side's score as the match page counts it (rounds won; a respawn match's side totals) and
 *   every player's kills, deaths and score -- or, with no match named or its answer unreadable, the entry's own names by
 *   side. Never a dead panel.
 * - **The world needs the visitor's own disc** (Q8, OT.R34: a build hosts no game data): with no disc in, the world's
 *   place is the console's "Needs disc" block and the two choosers (an image, a folder: the console's disc adapter,
 *   `../adapters/disc` `liveDisc`, read for this visit only -- nothing is extracted here); a copy kept in this browser
 *   counts as in (`liveReplayPageDisc`). With it in, the existing viewer opens there (`../../modern/replays/view`
 *   `mountReplayViewer` over `./worldStage`), signed out: Watch asks no grant (RB-11, `loadPublicSegment`). A disc taken
 *   out puts the prompt back.
 * - **Back** -- the head's, the viewer's crumb -- goes to the match's page `/match/<matchId>` (labelled "Match") when the
 *   match is known (the entry's own match once it is read, else `?match=`), otherwise to `/watch`, the launcher's Replays
 *   (the render fold). Not found says the same way on as a link in its body ("Full match stats", else "All replays").
 * - **The layout** (the render fold, `REPLAY_PUBLIC_LAYOUT_ADAPTATION`, `../replayPage.css`): one scrolling document --
 *   the head (the map, its facts, the match's result line), the stage (16:9, at most the content column's width and at
 *   most 66% of the viewport's height, centred; the map's still dimmed behind it; the disc prompt centred in it, or the
 *   viewer), the board under it. A note (loading, not found, failed) sizes its box to its words.
 * - **The chrome is the console's** (the design system's cx layer, the viewer's own sheet `../replay.css`); the
 *   background is the map's still (the design's Part 7/8: "use these images for the replay background as well"; LCM-9's
 *   `/api/maps/<STEM>/still.png`), in the console's backdrop.
 *
 * - **The pad** (LUI-20; the launcher submenus plan, row LUI-20; LATER 861; a browser adaptation): the launcher's Watch
 *   pad map (LUI-17, RB.R9) on this page, with no second map. The launcher's grammar is not booted here; what the page
 *   shares with it is the watch handle (`../adapters/replays` `mountReplayWatch`: the walk, the pad ring, the replay
 *   menu, the pad gate the framed world reads, LUI-15), the table (`../grammar` `handledKeys`, its viewer entry, read
 *   through `publicViewerKeys`) and the hint derivation (`./legend` `prompts`, `publicViewerPrompts`). The page polls the
 *   pad itself (`../input` `padFrame`, the console's own edge and repeat) and hands each press to the handle as the
 *   console does, through the console's own viewer branch (`../grammar` `viewerPress`; L3 read
 *   each frame, as `viewerFrame`). With the world focused (LUI-17 mend) only Circle is the viewer's: the way back.
 *   Circle backs out -- the world (the focus back on the controls), the replay menu, the keys list, then the page's
 *   Back (the match's page, else `/watch`), also used for Escape when freed by rebinding START. Outside the viewer (loading, not
 *   found, failed, the disc prompt) Circle is Back alone; the disc choosers stay the pointer's (a pad press opens no file
 *   chooser). The hint bar (`#legend`) is drawn while a controller is connected, every hint a handled button (the world's
 *   drawn, not clickable); nothing is asked of a server.
 */
export const REPLAY_PUBLIC_PAGE_ADAPTATION = 'the replay page /replay/<id>[?match=]: central\'s public entry, the names and the match\'s scoreboard always, the existing viewer with the visitor\'s own disc (else the disc prompt in its place), Back to the match\'s page when the match is known, else /watch' as const;

/**
 * LCM-RP's render fold (the controller's renders of 2026-11-10, Scotho's bar for the site's stats pages; its review's fold):
 * the page scrolls as one document (no inner scroll box); the stage is a true 16:9 box -- as wide as the content column
 * until 66% of the viewport's height caps it, then narrower and centred -- the map's still dimmed behind it; a note in the
 * stage's place (loading, not found, failed) as tall as its words; the board two side columns from 768 px, stacked below,
 * every row one height, tagged or not; every line drawn (the console's focus-reveal of `.cx-item__sub` does not apply
 * here). A browser adaptation (OT.R28, OT.R53): the layout only.
 */
export const REPLAY_PUBLIC_LAYOUT_ADAPTATION = 'the replay page as one scrolling document: head with the result line, a true 16:9 stage (the column\'s width, narrower and centred where 66% of the viewport\'s height caps it; the still dimmed, the disc prompt centred or the viewer), a note sized to its words, the board in two side columns from 768px with rows of one height' as const;

/** The match page's address under the base, as the match page reads it (`../../matchPage` `matchPageIdOf`: one segment, encoded). */
const matchPageHref = (pageBase: string, matchId: string): string => `${pageBase}match/${encodeURIComponent(matchId)}`;

/** The disc as the page reads it: the console's states and choosers, and a change heard. */
export interface ReplayPageDisc {
  state(): DiscState;
  /** In the `error` state, the reader's words (else ''). */
  error(): string;
  choose(): Promise<boolean>;
  chooseFolder?(): Promise<boolean>;
  onChange(cb: () => void): () => void;
  /** KEPT-DISC-WAIT: the page is still looking for the disc kept in this browser, and no other was chosen. */
  checking?(): boolean;
}

export interface ReplayPageDeps {
  /** Central's base (`accountServiceBase`); absent, the page's. */
  base?: string;
  /** The page's base (Vite's `BASE_URL`); absent, the build's. */
  pageBase?: string;
  fetch?: typeof fetch;
  /** The disc; absent, the page's (`liveReplayPageDisc`). */
  disc?: ReplayPageDisc;
  /** Where Watch opens the replay; absent, the viewer's own (the match's world). */
  stage?: ReplayStage;
  /** The viewer's frame scheduler; absent, `requestAnimationFrame`. */
  frame?: (run: () => void) => void;
  /** Goes to `href` (Back, a malformed id's Home); absent, the window's location. */
  navigate?: (href: string, replace?: boolean) => void;
  /**
   * RVK-B (LATER 966, V21.R7; the owner, 2026-11-12: "The replay mode should be fully navigable with keyboard and mouse.
   * Every view."): whether the viewer reads its keys (`ReplayViewerOptions.keys`); absent, true -- every build (was a
   * development build's only). Escape defaults to the replay menu, or Back when freed by rebinding.
   */
  keys?: boolean;
  /** Logical pad samples for tests. By default use the launcher's chosen device and saved button mapping. */
  pads?: () => readonly PadLike[];
  /** LUI-20: the pad poll's scheduler (one run a frame); absent, `requestAnimationFrame`. */
  poll?: (run: (now: number) => void) => void;
}

/**
 * LUI-20: the watch handle as this page holds it (`../adapters/replays` `ReplayWatchHandle`): the console's `ReplayWatch`,
 * its inner-layer Back and the pad map's side.
 */
export type PublicWatch = ReplayWatchHandle;

/**
 * LUI-20: the one table's viewer entry, reached with no console booted: `handledKeys` reads, for the viewer, only that the
 * overlay is the viewer, that no account menu is open, and the handle (`A.replays.watching`); `prompts` reads beside them
 * only the sign-in (none here) and, to fit a short bar, the interface size (this page's `fit` is at 0). Nothing else of a
 * console state or its adapters is made up: `replayPublicPad.test.ts` holds both equal to the launcher's for a handle.
 */
const VIEWER_STATE = { overlay: 'viewer', accountOpen: false } as unknown as ConsoleState;
const viewerAdapters = (w: PublicWatch): Adapters => ({
  replays: { watching: () => w }, session: { signedIn: () => false }, options: { value: () => 0 },
}) as unknown as Adapters;

/** LUI-20: what each button does in the viewer on this page -- the launcher's table (`../grammar` `handledKeys`). */
export function publicViewerKeys(w: PublicWatch): HandledKeys {
  return handledKeys(VIEWER_STATE, viewerAdapters(w)) ?? {};
}

/**
 * LUI-20: the viewer's hints on this page -- the launcher's (`./legend` `prompts`: the same table, the same ranks and
 * fitting, Circle named Back in every state since the LUI-17 mend, the world's hints drawn with no press).
 */
export function publicViewerPrompts(w: PublicWatch, view?: BarView): Prompt[] {
  return prompts(VIEWER_STATE, viewerAdapters(w), false, view);
}

/** LUI-20: outside the viewer the page's pad does one thing, Back (the head's), and its bar says so. */
const OUTSIDE_PROMPTS: readonly Prompt[] = [{ k: 'circle', label: 'Back', act: 'circle' }];

const FACE: readonly string[] = ['cross', 'circle', 'square', 'triangle'];

/**
 * LUI-20: the hint bar's markup, as the launcher's legend draws its prompts (`./legend` `promptsHtml`): a glyph and the
 * word, a button where the prompt has a press (its click is that press). Every word through `esc` (a control's name can
 * come from the recording); empty, nothing (`../replayPage.css` hides the empty bar).
 */
export function padBarHtml(list: readonly Prompt[]): string {
  if (list.length === 0) return '';
  const item = (p: Prompt): string => {
    const glyph = FACE.includes(p.k) ? btn(p.k as FaceButton) : p.k === 'dpad-h' ? dpad('h') : p.k === 'dpad-v' ? dpad('v') : shoulders(esc(p.k));
    const open = p.act ? `<button type="button" class="cx-prompt" data-act="press" data-b="${esc(p.act)}">` : '<span class="cx-prompt">';
    // the hint's button (`data-hint`, the prompt's key) on its item, so a reader finds a hint by its button, never its place
    // HINT-BAR-FIT on this page (LUI-20): each item's rank (`data-rank`), as the launcher's, for the one fit (`fitLegend`)
    return `<li data-hint="${esc(p.k)}" data-rank="${p.rank ?? PROMPT_RANK.keep}">${open}${glyph}<span class="cx-label">${esc(p.label)}</span>${p.act ? '</button>' : '</span>'}</li>`;
  };
  return `<ul class="cx-prompts" aria-label="Controller prompts">${list.map(item).join('')}</ul>`;
}

/** LUI-20: a pad button down (a `Gamepad`'s, or a number's), as the console's viewer frame reads START and L3. */
const downAt = (pads: readonly PadLike[], i: number): boolean => pads.some((p) => {
  const b = p.buttons[i];
  return b !== undefined && (typeof b === 'number' ? b > 0.5 : b.pressed || b.value > 0.5);
});

const withSlash = (b: string): string => (b.endsWith('/') ? b : `${b}/`);
const SIDE_NAMES: readonly [string, string] = ['SEALs', 'Terrorists'];

/** One player as the scoreboard draws them. */
export interface ReplayBoardPlayer { name: string; tag: string; side: 0 | 1 | null; kills: number; deaths: number; score: number }
/** The match's scoreboard: each side's score and its players. */
export interface ReplayBoard { seal: number; terrorist: number; players: ReplayBoardPlayer[] }

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);

/**
 * The stats route's match (`/api/stats/match/<id>`, the fields this page reads) as a scoreboard, or null for another
 * shape. Each side's score as the match page counts it (`../../matchPage` `resultOf`): a respawn match's side totals of
 * score, else the rounds each side won (`sideRounds`, HS-041: the seats' tally where a round's report is missing, when the
 * answer carries it; an open match its ended rounds alone).
 */
export function replayBoardOf(raw: unknown): ReplayBoard | null {
  const a = rec(raw);
  const m = rec(a?.['match']);
  const players = a?.['players'];
  const rounds = a?.['rounds'];
  if (!m || !Array.isArray(players) || !Array.isArray(rounds)) return null;
  const out: ReplayBoardPlayer[] = [];
  const seats: SideRoundsSeat[] = [];
  const open = m['live'] === true || m['ended'] === null;
  for (const p of players) {
    const q = rec(p);
    if (!q || typeof q['name'] !== 'string' || !isNum(q['kills']) || !isNum(q['deaths']) || !isNum(q['score'])) return null;
    const side = q['side'] === 0 || q['side'] === 1 ? q['side'] : null;
    const tag = typeof q['tag'] === 'string' ? q['tag'].trim() : '';
    out.push({ name: q['name'], tag, side, kills: q['kills'], deaths: q['deaths'], score: q['score'] });
    if (!open && isNum(q['roundsWon']) && isNum(q['roundsLost'])) seats.push({ side, roundsWon: q['roundsWon'], roundsLost: q['roundsLost'] });
  }
  const winners = rounds.map((r) => { const w = rec(r)?.['winner']; return w === 0 || w === 1 ? w : null; });
  const settings = rec(m['settings']);
  const respawn = settings?.['respawn'] === true || m['reason'] === 'respawn';
  const total = (side: 0 | 1): number => (respawn
    ? out.filter((p) => p.side === side).reduce((s, p) => s + p.score, 0)
    : sideRounds(side, winners, seats).won);
  return { seal: total(0), terrorist: total(1), players: out };
}

/** The listing's team words to a side (`ReplayPlayerEntry.team`); anything else, none. */
const sideOfTeam = (team: string | null): 0 | 1 | null => {
  const t = (team ?? '').toLowerCase();
  return t === 'seal' || t === 'seals' ? 0 : t === 'terrorist' || t === 'terrorists' ? 1 : null;
};

/**
 * The board: the match's scoreboard by side, or the entry's names by side; a third group for any player of no side. Each
 * side a table (the render fold): its name and score over it, a row per player -- the clan tag, the name, then K, D and
 * Score as their own cells (`data-fig`), every value as text.
 */
function boardHtml(entry: ReplayEntry, board: ReplayBoard | null): string {
  type Row = { name: string; tag: string; side: 0 | 1 | null; figs: readonly [number, number, number] | null };
  const players: Row[] = board
    ? [...board.players].sort((x, y) => y.score - x.score || y.kills - x.kills).map((p) => ({ name: p.name, tag: p.tag, side: p.side, figs: [p.kills, p.deaths, p.score] as const }))
    : entry.players.map((p) => ({ name: p.name, tag: '', side: sideOfTeam(p.team), figs: null }));
  const FIGS = [['k', 'K', 'Kills'], ['d', 'D', 'Deaths'], ['score', 'Score', 'Score']] as const;
  const row = (p: Row): string => {
    const shownTag = clanTagText(p.tag);                         // "[TAG]" as every page prints it, one pair of brackets
    const tag = shownTag !== '' ? `<span class="cx-rp-tag" data-tag>${esc(shownTag)}</span>` : '';
    const figs = p.figs ? p.figs.map((v, i) => `<td class="cx-rp-fig" data-fig="${FIGS[i]![0]}">${esc(v)}</td>`).join('') : '';
    return `<tr class="cx-rp-row" data-player="${esc(p.name)}"><th scope="row" class="cx-rp-who"><span class="cx-rp-ident">${tag}<span class="cx-player__name">${esc(p.name)}</span></span></th>${figs}</tr>`;
  };
  const group = (label: string, side: 0 | 1 | null, n: number | null): string => {
    const rows = players.filter((p) => p.side === side);
    if (side === null && rows.length === 0) return '';
    const heads = board ? FIGS.map(([, short, long]) => `<th scope="col" class="cx-rp-fig">${short === long ? esc(short) : `<abbr title="${long}">${short}</abbr>`}</th>`).join('') : '';
    const cap = n === null ? label : `${label}, ${n}`;
    return `<div class="cx-side" data-side="${side ?? 'none'}"><div class="cx-rp-sidehead" aria-hidden="true"><span class="cx-side__name">${esc(label)}</span>${n === null ? '' : `<span class="cx-side__n">${n}</span>`}</div>`
      + `<table class="cx-rp-table${board ? '' : ' cx-rp-table--names'}"><caption class="s2u-visually-hidden">${esc(cap)}</caption><thead><tr><th scope="col" class="cx-rp-who">Player</th>${heads}</tr></thead><tbody>${rows.map(row).join('')}</tbody></table></div>`;
  };
  const title = board ? 'Scoreboard' : 'Players';
  return `<section class="cx-rp-board" data-replay-board aria-label="${title}"><h2 class="cx-eyebrow">${title}</h2><div class="cx-sides">${group(SIDE_NAMES[0], 0, board ? board.seal : null)}${group(SIDE_NAMES[1], 1, board ? board.terrorist : null)}${group('Players', null, null)}</div></section>`;
}

/**
 * The head's result line, as the match page says it (`../../matchPage` `heroNodes`): "<Side> win <a>–<b>", the winner's
 * figure first, or "Draw <a>–<b>"; each figure in its side's colour (`data-side`). Only with the match's scoreboard.
 */
function resultHtml(board: ReplayBoard | null): string {
  if (!board) return '';
  const winner = board.seal > board.terrorist ? 0 : board.terrorist > board.seal ? 1 : null;
  const order: readonly [0 | 1, 0 | 1] = winner === 1 ? [1, 0] : [0, 1];
  const val = (side: 0 | 1): number => (side === 0 ? board.seal : board.terrorist);
  const word = winner === null ? 'Draw' : `<span class="cx-rp-sidename">${esc(SIDE_NAMES[winner])}</span> win`;
  const n = (side: 0 | 1): string => `<span class="cx-rp-result__n" data-side="${side}">${val(side)}</span>`;
  return `<p class="cx-rp-result" data-replay-result><span class="cx-rp-result__word">${word}</span> <span class="cx-rp-result__tally">${n(order[0])}<span class="cx-rp-result__dash">–</span>${n(order[1])}</span></p>`;
}

/** The disc prompt's sentence (the render fold): where the replay plays and that the disc stays the visitor's. */
const DISC_LINE = 'This replay plays on your own copy of SOCOM II: the match\'s world is drawn from your disc, and your disc stays on your device.';

/**
 * The world's place with no disc in (Q8): "Needs disc", a heading, the sentence, the reader's state, the two choosers.
 * KEPT-DISC-WAIT (LATER 3239): while the page looks for a kept disc it says that instead; the choosers stay.
 */
function promptHtml(disc: ReplayPageDisc): string {
  const state = disc.state();
  const checking = disc.checking?.() === true;
  const status = checking ? (state === 'reading' ? KEPT_CHECK_LINE : 'One moment…') : state === 'reading' ? 'Your disc is being read' : state === 'error' ? disc.error() || 'Your disc could not be read.' : '';
  const chooser = (kind: 'image' | 'folder', title: string, sub: string): string =>
    `<li><button type="button" class="cx-item cx-rp-choose" data-replay-disc="${kind}"><span class="cx-item__icon">${ico('disc')}</span><span class="cx-item__text"><span class="cx-item__title">${title}</span><span class="cx-item__sub">${sub}</span></span></button></li>`;
  return `<div class="cx-rp-prompt" data-locked><p class="cx-eyebrow">${checking ? `${ico('disc')}${CHECKING_DISC_WORDS}` : `${ico('lock')}Needs disc`}</p><h2 class="cx-rp-prompt__title">Watch it with your disc</h2>`
    + `<p class="cx-rp-prompt__line" data-replay-disc-line>${esc(DISC_LINE)}</p>`
    + `<p class="cx-rp-prompt__state" role="status"${state === 'error' ? ' data-error' : ''}>${esc(status)}</p>`
    + `<ul class="cx-rp-choosers" role="list">${chooser('image', 'Choose disc image', 'An ISO of your SOCOM II disc')}${disc.chooseFolder ? chooser('folder', 'Choose disc folder', 'Your disc in a drive, or a copy of its files') : ''}</ul></div>`;
}

/** The head's facts: when, how long, the rules, the mode, the players. */
const factsOf = (e: ReplayEntry): string => [
  ...(e.mode ? [e.mode] : []), `${e.rules} rules`, `${e.startedAt.slice(0, 16).replace('T', ' ')} UTC`, durationText(e.seconds),
  `${e.players.length} ${e.players.length === 1 ? 'player' : 'players'}`,
].join(' · ');

/**
 * The page's disc: the console's disc adapter with no extraction (a disc chosen here is read for this visit only), and a
 * copy kept whole in this browser counting as in -- noted for the world's frame (`../../discPrompt` `noteKeptDisc`,
 * LATER 322's way), as the console publishes it. The console's own check (`checkKeptDisc`), said while it runs. `parts`: a
 * test's storage and check of the files. A browser adaptation.
 */
export function liveReplayPageDisc(doc: Document, parts: { env?: ExtractEnv; state?: (env: ExtractEnv) => Promise<ExtractionState> } = {}): ReplayPageDisc {
  const subs = new Set<() => void>();
  const notify = (): void => { for (const cb of [...subs]) cb(); };
  const disc = liveDisc(doc, notify);
  let kept = false;
  let looking: 'record' | 'files' | null = 'record';
  void (async () => {
    const [{ checkKeptDisc }, { storedRequestOf }] = await Promise.all([import('../../discExtractRecord'), import('../../discStart')]);
    const { record, state } = await checkKeptDisc(parts.env, { ...(parts.state ? { state: parts.state } : {}), whole: () => { looking = 'files'; notify(); } });
    if (state !== 'whole' || !record) return;
    noteKeptDisc(() => storedRequestOf(record, null));
    kept = true;
  })().catch(() => undefined).finally(() => { looking = null; notify(); });
  const checking = (): boolean => looking !== null && disc.state() === 'empty';
  return {
    state: () => (kept && disc.state() !== 'reading' ? 'ready' : looking === 'files' && checking() ? 'reading' : disc.state()),
    checking,
    error: () => disc.error(),
    choose: () => disc.choose(),
    chooseFolder: () => disc.chooseFolder(),
    onChange(cb) { subs.add(cb); return () => { subs.delete(cb); }; },
  };
}

/** The page (the module's doc) in the launcher's document: its header, its stage and its backdrop. */
export function mountReplayPage(doc: Document, win: Window, route: ReplayPageRoute, deps: ReplayPageDeps = {}): { dispose(): void } {
  const pageBase = withSlash(deps.pageBase ?? import.meta.env.BASE_URL ?? '/');
  const navigate = deps.navigate ?? ((href: string, replace = false): void => { if (replace) win.location.replace(href); else win.location.assign(href); });
  if (route.kind === 'malformed') { navigate(pageBase, true); return { dispose() {} }; }
  const dev = (import.meta.env as Record<string, unknown> | undefined)?.['DEV'] === true;
  const base = deps.base ?? accountServiceBase(win.location.search, win.location, dev);
  const disc = deps.disc ?? liveReplayPageDisc(doc);
  const stageEl = doc.getElementById('stage');
  const header = doc.getElementById('header');
  if (!stageEl) return { dispose() {} };
  doc.documentElement.dataset['replayPublic'] = '';                  // the render fold: this page's layout (`../replayPage.css`)
  if (header) header.innerHTML = `<div class="cx-header__identity"><div class="cx-brand"><img class="cx-brand__logo" src="${esc(BRAND_LOGO_URL)}" alt="${BRAND_LOGO_ALT}" width="480" height="174" decoding="async" draggable="false"></div></div>`;
  const refit = (): void => { fit(doc, win, 0); };
  refit();
  win.addEventListener('resize', refit);
  /** Back's place (the render fold): the match's page when the match is known, else the launcher's Replays. */
  const matchOf = (): string | null => entry?.matchId ?? route.match;
  const backLabel = (): string => (matchOf() !== null ? 'Match' : 'Replays');
  const back = (): void => { const m = matchOf(); navigate(m !== null ? matchPageHref(pageBase, m) : `${pageBase}watch`); };
  // Browser adaptation. Show HUD Back only for Watch from this match's leaderboard detail page.
  // A copied ?match= link can open anywhere. The destination is always the local path built above.
  const fromMatch = (e: ReplayEntry): boolean => {
    if (!e.matchId || route.match !== e.matchId || !doc.referrer) return false;
    try {
      const from = new URL(doc.referrer);
      return from.origin === win.location.origin && from.pathname === matchPageHref(pageBase, e.matchId);
    } catch { return false; }
  };

  let state: 'loading' | 'ok' | 'missing' | 'failed' = 'loading';
  let entry: ReplayEntry | null = null;
  let pending: AbortController | null = null;
  let viewer: PublicWatch | null = null;                            // LUI-20: the launcher's watch handle over the viewer
  let disposed = false;
  let gen = 0;

  // REPLAY-MAP-VARIANT: a Day record asks its own still (`/api/maps/<STEM>/day/still.png`; central falls back to the night
  // one where it has none); a night record, or one with no variant, the map's plain (night) still -- never a Day still.
  const stillOf = (map: string | null, variant?: string): string | null => (map !== null && /^MP\d{1,2}$/.test(map)
    ? `${base}/api/maps/${map}${variant === 'day' && mapVariant(map, 'day') ? '/day' : ''}/still.png` : null);
  const backdrop = (map: string | null, variant?: string): void => {
    const img = doc.querySelector<HTMLImageElement>('#backdrop img');
    if (!img) return;
    const src = stillOf(map, variant);
    if (src === null) { img.removeAttribute('src'); return; }
    img.addEventListener('error', () => { img.removeAttribute('src'); }, { once: true });   // no still: the plain ground
    img.src = src;
  };
  /** The stage's own still, dimmed behind the prompt or the viewer (the render fold); one that fails is removed. */
  const stageStill = (): void => {
    const img = stageEl.querySelector<HTMLImageElement>('img[data-replay-still]');
    const src = stillOf(entry?.map ?? null, entry?.variant);
    if (!img) return;
    if (src === null) { img.remove(); return; }
    img.addEventListener('error', () => { img.remove(); }, { once: true });
    img.src = src;
  };

  const closeViewer = (): void => { const w = viewer; viewer = null; if (w) { w.close(); drawBar(); } };   // LUI-20: the bar follows

  /** The world's place: the viewer with the disc in (opened once), else the prompt. */
  const drawWorld = (): void => {
    const world = stageEl.querySelector<HTMLElement>('[data-replay-world]');
    const slot = world?.querySelector<HTMLElement>('[data-replay-slot]');
    const head = stageEl.querySelector<HTMLElement>('.cx-screenhead');
    if (!world || !slot || !entry) return;
    if (disc.state() !== 'ready') {
      closeViewer();
      if (head) head.hidden = false;
      world.dataset['world'] = 'prompt';
      slot.innerHTML = promptHtml(disc);
      return;
    }
    if (viewer) return;
    if (head) head.hidden = true;                                   // the viewer's head says the same, with its own Back
    world.dataset['world'] = 'viewer';
    // LUI-20: the launcher's layer and watch handle (`../adapters/replays` `mountReplayWatch`), in the stage's slot and
    // without the launcher's full-stage mark: the same markup as before (`[data-cx-viewer]`, `data-replays`, `data-mode`,
    // the region and its name, `.cx-replay-host`), now with the walk, the replay menu and the pad gate the world reads
    viewer = mountReplayWatch(doc, {
      id: entry.id, entry, fullStage: false,
      keyboard: deps.keys ?? true,                                  // RVK-B: the viewer's keys and mouse, every build
      notify: () => { drawBar(); },
      attach: (layer) => { slot.replaceChildren(layer); },
      ...(deps.stage ? { stage: deps.stage } : {}),
      ...(deps.frame ? { frame: deps.frame } : {}),
      context: {
        base, ticket: () => null, name: 'Replay', devDoors: replayDevDoors(win.location.search, dev),   // RB-11: signed out
        // Public Watch uses the recording alone. An explicit linked player still has priority.
        participants: () => [],
        ...(deps.fetch ? { fetch: deps.fetch } : {}),
      },
      discReading: () => disc.state() === 'reading',
      onClose: () => { back(); },                                   // its Back control by the pointer: one click leaves
      escape: () => { leave(); },                                    // LUI-20: Escape past the ladder, the two-step
      keyed: () => { touched(); },                                   // LUI-20: any other key reaching the viewer ends it
      viewer: {
        backLabel: backLabel(),                                     // the render fold: the head's Back, the same place
        ...(fromMatch(entry) ? { hudBack: 'Match' as const } : {}),
        // REPLAY-LINK-TIME (`../../replay/linkTime`, a browser adaptation): the link's tick= or t=, read once into the route
        // at boot, so it survives the disc prompt and the entry's read; a viewer opened again (the disc back in) starts there too
        ...(route.start ? { start: route.start } : {}),
      },
    });
    drawBar();
  };

  /*
   * LUI-20 (the module's doc, "The pad"): the pad, polled each frame while the page is up -- L3
   * read off it as the console's `viewerFrame` reads them, then the console's own presses (`../input` `padFrame`: the edge,
   * the held directions' and L1 / R1's repeat) -- and the hint bar, drawn while a controller is connected.
   */
  const legend = doc.getElementById('legend');
  // BXR-2: the launcher and a direct link must both see logical buttons before deciding what seeks.
  const readPads = deps.pads ?? livePad(() => {}, { source: win.navigator }).read;
  const padsNow = (): readonly PadLike[] => { try { return readPads(); } catch { return []; } };
  const held: Held = {};
  let vL3 = false;
  /** LATER 3151: as the launcher's (`../input`): no press counts while the first load's veil stands, nor one held through it. */
  let veiled = firstLoadVeilStands(doc);
  let padOn = false;
  let rafId = 0;
  /** LUI-20 (B): who held the viewer's pad at the last frame's end (`../grammar` `viewerOwner`); null with no viewer. */
  let owner: string | null = null;
  const ownerNow = (): string | null => (viewer ? viewerOwner(viewer) : null);
  const pageView = (): BarView | undefined => (typeof win.innerWidth === 'number' && typeof win.innerHeight === 'number' ? { w: win.innerWidth, h: win.innerHeight } : undefined);
  /** The markup last drawn in the bar (the coordinator's mend (a)). */
  let barDrawn = '';
  /** The bar: nothing with no controller; the viewer's hints (the launcher's) with the viewer open, else Back alone. */
  const drawBar = (): void => {
    if (!legend || disposed) return;
    padOn = padsNow().length > 0;
    const list = !padOn ? [] : viewer ? publicViewerPrompts(viewer, pageView()) : OUTSIDE_PROMPTS;
    const html = padBarHtml(list);
    // the coordinator's mend (a): compared with the last markup drawn, never the bar's own (which carries the `hidden` marks
    // `fitLegend` writes): a draw that changes nothing replaces no node, so a press never loses its click to a rebuild
    if (html !== barDrawn) { legend.innerHTML = html; barDrawn = html; }
    fitLegend(doc);                                                  // LUI-20: a hint whole or hidden whole, by rank
  };
  /*
   * LUI-20, the coordinator's decision (a matter of taste on the product track, logged for the owner, his to flip): on
   * this page the ladder's last rung would leave the page and lose the replay just opened, so it has one more rung, with
   * no dialog -- at rest (no menu, no keys list, the world not focused: what `viewerPress` and the handle's `back` leave
   * to `close`), Circle or a freed Escape puts the focus on the viewer's own Back control (the bar then names it on Cross), and a
   * second one while that stand holds leaves (`back`); Cross on it leaves too (its click, `onClose`). Any other input
   * between -- another press, a seek, START's or L3's act, a key that reaches the viewer (the joint review of
   * 0a66205bc1), the focus moved to another control, a pointer press off the bar -- ends the stand. The pointer's click
   * on that Back control leaves at once; the launcher's Watch keeps one Circle.
   * The stand is one check at the second press, not a flag each path must clear: every input path bumps `inputs`
   * (`touched`), the first press notes the count it stood on Back at (`stoodAt`), and the second leaves only if nothing
   * bumped it since and the focus is still Back's (a hint pressed by the pointer takes no focus, `onBarPress`).
   */
  let inputs = 0;
  let stoodAt = -1;
  const touched = (): void => { inputs++; };
  const backControl = (): HTMLElement | null => stageEl.querySelector<HTMLElement>('[data-replay-world] [data-cx-viewer] [data-back]');
  const leave = (): void => {
    const w = viewer;
    const b = backControl();
    if (!w || !b || b.closest('[hidden]') || b.matches(':disabled')) { stoodAt = -1; back(); return; }
    const at = doc.activeElement;
    if (stoodAt === inputs && at === b) { stoodAt = -1; back(); return; }
    // Arc folds the page header. Make the real Back button visible before the first Circle asks for focus.
    if (b.closest('[data-arc]') && !b.hasAttribute('data-confirm-back')) {
      b.setAttribute('data-confirm-back', '');
      b.addEventListener('blur', () => b.removeAttribute('data-confirm-back'), { once: true });
    }
    if (w.focusOn) w.focusOn(b); else b.focus({ preventScroll: true });
    stoodAt = inputs;
    drawBar();
  };
  const onStageFocus = (e: Event): void => { if (e.target !== backControl()) touched(); };
  stageEl.addEventListener('focusin', onStageFocus);
  /** One press, the pad's or a hint's click: the viewer's map with the viewer open, else Circle the page's Back. */
  const pressPad = (b: Button): void => {
    if (disposed) return;
    if (b !== 'circle') touched();                                  // LUI-20: any other press ends the stand on Back
    if (viewer) viewerPress(viewer, b, { close: leave });   // the console's own branch
    else if (b === 'circle') back();
    drawBar();
  };
  /** L3 has no console button. START is the regular OPTIONS press, as on the launcher. */
  const viewerFrame = (pads: readonly PadLike[]): void => {
    const w = viewer;
    if (!w) { vL3 = false; return; }
    w.sampleSelect?.(downAt(pads, PAD_SELECT));
    const l3 = downAt(pads, PAD_L3);
    const l3Press = l3 && !vL3;
    vL3 = l3;
    if (l3Press && !downAt(pads, PAD_START) && !w.menuOpen()) {
      w.pad('next-kill');
      touched(); doc.documentElement.dataset['input'] = 'pad'; drawBar();
    }
  };
  const schedule = (): void => {
    if (disposed) return;
    if (deps.poll) deps.poll(poll);
    else if (typeof win.requestAnimationFrame === 'function') rafId = win.requestAnimationFrame(poll);
  };
  function poll(now: number): void {
    if (disposed) return;
    const pads = padsNow();
    if ((pads.length > 0) !== padOn) drawBar();
    const unseen = veiled;
    veiled &&= firstLoadVeilStands(doc);
    if (unseen) vL3 = true; else viewerFrame(pads);
    // LUI-20 (B), as the console poll (`../input`): the pad changed owner since the last frame (the replay menu, a click on the world or a hint): what was held across the change is spent before its repeats are read; a
    // press here that changes it (the world handed back by Circle): the frame's later presses dropped, everything held spent
    const atStart = ownerNow();
    if (atStart !== owner) for (const h of Object.values(held)) h.spent = true;
    let handed = unseen;
    const presses = padFrame(pads, held, now);
    if (presses.length > 0 && !unseen) doc.documentElement.dataset['input'] = 'pad';   // the pad ring shows (shared/ds `is-focused`)
    for (const b of presses) {
      if (handed) break;
      pressPad(b);
      if (disposed) return;
      if (ownerNow() !== atStart) handed = true;
    }
    if (handed) for (const h of Object.values(held)) h.spent = true;
    owner = ownerNow();
    schedule();
  }
  /** A hint is a button, as on the launcher's bar: its click is its press. */
  const onBarClick = (e: Event): void => {
    const el = e.target as Element | null;
    const t = el && typeof el.closest === 'function' ? el.closest<HTMLElement>('[data-act="press"][data-b]') : null;
    if (t && legend?.contains(t)) pressPad(t.dataset['b'] as Button);
  };
  legend?.addEventListener('click', onBarClick);
  /**
   * The coordinator's mend (b): a resize draws the bar again -- derived anew for the new width (the short bar's model drops
   * hints by it, `prompts`' `fitBar`), then fitted (`fitLegend`) -- so hints dropped narrow come back widened with no press.
   * The markup that changes is rebuilt; a resize is never between a press and its click.
   */
  const onBarResize = (): void => { drawBar(); };
  win.addEventListener('resize', onBarResize);
  /**
   * A pointer press: the page is the pointer's again (no pad ring), as the console's input mode turns -- but a press on a
   * shown hint keeps the mode (`../input`, LUI-16: its click does what the button does).
   */
  const onPointer = (e: Event): void => {
    const el = e.target as Element | null;
    if (el && typeof el.closest === 'function' && el.closest('.cx-prompts .cx-prompt')) return;   // LUI-20: an act-less hint too
    touched();                                                       // LUI-20: a pointer press off the bar ends the stand on Back
    if (doc.documentElement.dataset['input'] === 'pad') doc.documentElement.dataset['input'] = 'pointer';
  };
  doc.addEventListener('pointerdown', onPointer, true);
  /**
   * LUI-20 (the real render of a827fbf1ba; the joint review of a0b6431662): a press anywhere on the bar takes no focus --
   * a hint with no act (the world's own, drawn, not clickable), its gaps, and its buttons too (their click still fires and
   * does its act, `onBarClick`) -- so the focus stays in the viewer: the world keeps its own, and Escape and every viewer
   * key keep reaching it after a hint is clicked.
   */
  const onBarPress = (e: Event): void => {
    const el = e.target as Element | null;
    if (el && typeof el.closest === 'function' && el.closest('.cx-prompts')) e.preventDefault();
  };
  doc.addEventListener('mousedown', onBarPress, true);

  const draw = (): void => {
    if (disposed) return;
    closeViewer();
    const shell = (title: string, desc: string, body: string, tail = ''): string =>
      `<section class="cx-screen cx-rp" aria-label="Replay" data-replay-page data-state="${state}">${screenHead('Replay', title, backLabel(), tail, desc)}<div class="cx-screen__body cx-rp-body">${body}</div></section>`;
    // a note in the stage's place (loading, not found, failed): the same box, its words centred
    const note = (inner: string): string => `<div class="cx-rp-stage" data-world="note"><div class="cx-rp-stage__body"><div class="cx-empty cx-rp-note">${inner}</div></div></div>`;
    if (state === 'loading') {
      stageEl.innerHTML = shell('Replay', '', note('<p class="cx-item__sub" role="status">Loading the replay</p>'));
    } else if (state === 'missing') {
      // the review fold: a real way on in the body -- the match's page when the match is known, else the launcher's Replays
      const m = matchOf();
      const onward = m !== null ? { href: matchPageHref(pageBase, m), label: 'Full match stats', icon: 'monitoring' as const } : { href: `${pageBase}watch`, label: 'All replays', icon: 'replay' as const };
      stageEl.innerHTML = shell('Replay not found', '', note(`${ico('replay')}<h2 class="cx-item__title">This replay was not found</h2><p class="cx-item__sub">There is no public replay at this address: the link may be wrong, or the replay is no longer kept.</p>`
        + `<a class="cx-item cx-rp-onward" data-replay-onward href="${esc(onward.href)}"><span class="cx-item__icon">${ico(onward.icon)}</span><span class="cx-item__text"><span class="cx-item__title">${onward.label}</span></span></a>`));
    } else if (state === 'failed') {
      stageEl.innerHTML = shell('Replay', '', note(`${ico('alert')}<h2 class="cx-item__title">The replay could not be loaded</h2><p class="cx-item__sub" role="alert">The replay service did not answer. Try again in a moment.</p><button type="button" class="cx-item" data-replay-retry><span class="cx-item__icon">${ico('refresh')}</span><span class="cx-item__text"><span class="cx-item__title">Try again</span></span></button>`));
    } else if (entry) {
      // the stage (the still dimmed, the prompt or the viewer in it), then the board under it; the document scrolls
      stageEl.innerHTML = shell(mapVariantLabel(entry.map, entry.variant), factsOf(entry),                // MN-1 (OT.R113): the one name table
        `<div class="cx-rp-stage" data-replay-world><img class="cx-rp-stage__still" data-replay-still alt="" decoding="async"><div class="cx-rp-stage__body" data-replay-slot></div></div>${boardHtml(entry, null)}`);
      stageStill();
      drawWorld();
    }
  };

  const load = (): void => {
    const mine = ++gen;
    state = 'loading';
    pending?.abort();
    pending = new AbortController();
    const { signal } = pending;
    const get = deps.fetch ?? globalThis.fetch.bind(globalThis);
    draw();
    void fetchPublicReplayEntry(base, route.id, route.match, (input, init) => get(input, { ...init, signal })).then(async (a) => {
      if (mine !== gen || disposed) return;
      if (a.kind !== 'ok') { state = a.kind === 'missing' ? 'missing' : 'failed'; backdrop(null); draw(); return; }
      entry = a.entry;
      backdrop(entry.map, entry.variant);
      state = 'ok';
      draw();
      if (entry.matchId) {
        const board = await get(`${base}/api/stats/match/${encodeURIComponent(entry.matchId)}`, { credentials: 'omit', redirect: 'error', headers: { accept: 'application/json' }, signal })
          .then((r) => (r.ok ? r.json() : null)).then(replayBoardOf, () => null);
        if (!board || mine !== gen || disposed) return;
        // A full draw would dispose playback and reopen the same recording.
        const section = stageEl.querySelector('[data-replay-board]');
        if (section) section.outerHTML = boardHtml(a.entry, board);
        stageEl.querySelector('.cx-screenhead')?.insertAdjacentHTML('beforeend', resultHtml(board));
      }
    });
  };

  const onClick = (e: Event): void => {
    const t = (e.target as Element | null)?.closest?.('button');
    if (!t || !stageEl.contains(t) || t.closest('[data-cx-viewer]')) return;   // the viewer's own controls are its own (its Back: `onClose`)
    if (t.classList.contains('cx-back')) back();
    else if (t.hasAttribute('data-replay-retry')) load();
    else if (t.getAttribute('data-replay-disc') === 'image') void disc.choose();
    else if (t.getAttribute('data-replay-disc') === 'folder') void disc.chooseFolder?.();
  };
  stageEl.addEventListener('click', onClick);
  const off = disc.onChange(() => { if (state === 'ok') drawWorld(); });
  load();
  drawBar();                                                        // LUI-20: the bar, and the pad's poll
  schedule();

  return {
    dispose(): void {
      disposed = true;
      pending?.abort();
      off();
      closeViewer();
      stageEl.removeEventListener('click', onClick);
      win.removeEventListener('resize', refit);
      // LUI-20: the poll stopped (an injected one's pending run schedules none), the bar and its listeners gone
      if (!deps.poll && rafId && typeof win.cancelAnimationFrame === 'function') win.cancelAnimationFrame(rafId);
      legend?.removeEventListener('click', onBarClick);
      doc.removeEventListener('pointerdown', onPointer, true);
      doc.removeEventListener('mousedown', onBarPress, true);
      stageEl.removeEventListener('focusin', onStageFocus);
      win.removeEventListener('resize', onBarResize);
      if (legend) legend.innerHTML = '';
      barDrawn = '';
      delete doc.documentElement.dataset['replayPublic'];
    },
  };
}

/** The launcher's entry on `/replay/` (`../main`): the page on the window's own document. */
export function bootReplayPage(doc: Document, win: Window, route: ReplayPageRoute): void {
  mountReplayPage(doc, win, route);
  liftFirstLoadVeil(doc);                                            // LATER 3151: the page's own frame drawn; its map's still comes later
}
