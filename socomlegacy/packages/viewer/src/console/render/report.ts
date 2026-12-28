import { sideRounds } from '../../../../match/src/stats/sideRounds';
import { mapVariantLabel, type MapVariant } from '@s2u/archive/mapNames';
import { drawnGameName } from '@s2u/ui';
import { durationText } from '../../modern/replays/data';
import { ico } from '../icons';
import { browseHtml, type BrowseCard, type BrowseFact, type BrowseFigure, type BrowseRow, type BrowseState } from './browse';
import { screenHead } from './head';
import { stillKey, stillOf } from './replays';
import { replayRows, type Adapters, type ConsoleState, type ReplayRow } from '../state';

/**
 * LUI-19 (docs/plans/2026-12-09-launcher-submenus.md, "Match report"; the owner: "approved on match report"), scoped for
 * tonight to its Summary: one finished match as central already stores and serves it (`/api/stats/match/<id>`, the
 * match page's route, `../../matchPage`), drawn on LUI-0's Browse template (`./browse`) -- the players on the left, a
 * line each by side (kills, deaths, score, and assists marked Ours where the match tracked them, LCM.R12; the line under
 * the name: the side, a bot, head shots and the share of shots that hit), and the match on the right (the map still as
 * the hero, the winner and the score over the map name, the rules, the room name, when and how long, the teams). Every
 * server string through the Browse parts' escape. Opened from the Replays card by Triangle (`../grammar` `openReport`);
 * Circle returns to the replay. Not tonight (the plan's row, left for its next part): the Rounds tab, the rounds strip
 * with how each ended, MVP, your stats in the original's nine rows, kills by weapon, duels, kill distance, the kill map.
 * A browser adaptation with no original (OT.R28): the launcher look, nothing of the game.
 */

/** One player line of a stored match (`/api/stats/match/<id>` `players[]`), the fields the report draws. */
export interface MatchReportPlayer {
  name: string; bot: boolean;
  /** The record's sides: 0 SEALs, 1 Terrorists; null none (a spectator, or a side the record does not name). */
  side: 0 | 1 | null;
  kills: number; deaths: number; score: number; headShots: number; hits: number; shots: number; assists: number;
  /** HS-041: the seat's own rounds; absent from an older answer, and then the stored rounds alone decide. */
  roundsWon?: number; roundsLost?: number;
}

/** A stored match (`/api/stats/match/<id>`), the fields the report draws (`../adapters/matchReport` `reportDataOf`). */
export interface MatchReportData {
  id: string;
  /** The map stem (`MP2`) and central's own name for it; either may be null. */
  map: string | null; mapName: string | null;
  /** DAY-VARIANT-STATS: the match's variant. */
  variant?: MapVariant;
  mode: string | null; counted: boolean; reason: string | null;
  startedAt: number; endedAt: number | null;
  /** The room's name as stored (`settings.lobbyName`), uncut: the report cuts it at "$~" (`drawnGameName`). */
  room: string | null;
  /** A respawn match: each side's points, not its rounds, are the score (the match page's `resultOf`). */
  respawn: boolean;
  assistsTracked: boolean;
  /** The match is still running (the route's `live`, LCM.R3): its score so far, no winner. */
  live: boolean;
  /** The match never closed (the route's `ended` null; past its stale time `live` is false): no winner either. */
  open: boolean;
  rounds: readonly { winner: 0 | 1 | null }[];
  players: readonly MatchReportPlayer[];
}

/** The report's state for one match: being read, read, gone (central's 404), or not read. */
export type MatchReportView = { kind: 'loading' } | { kind: 'ok'; data: MatchReportData } | { kind: 'missing' } | { kind: 'failed' };

/** The report reader (`../adapters/matchReport` `liveMatchReport`). */
export interface MatchReportAdapter {
  /** The stored match a replay row is joined to, or null (none found, not read yet, signed out). */
  matchOf(row: { stem?: string; started?: string }): string | null;
  /** Reads the match `id` again. */
  open(id: string): void;
  /** The match `id` as read; a match never asked for is asked for once. */
  view(id: string): MatchReportView;
}

/** The panel head line under the title (one line at the TV sizes, as the Replays head). */
export const REPORT_DESC = 'The finished match as the server stored it.';

/** The most facts the card draws (Rules, Room, Played, Players): `test/console/matchReportFit.test.ts` holds them. */
export const REPORT_FACTS_MAX = 4;

/** The record's sides, as the match page names them (`../../matchPage` `SIDE_NAMES_ADAPTATION`). */
const SIDES = { 0: 'SEALs', 1: 'Terrorists' } as const;

/** The players in the drawn order: SEALs, then Terrorists, then no side; within a side the best score, then kills, then the name. */
export function reportPlayers(d: MatchReportData): MatchReportPlayer[] {
  const rank = (p: MatchReportPlayer): number => (p.side === null ? 2 : p.side);
  return [...d.players].sort((x, y) => rank(x) - rank(y) || y.score - x.score || y.kills - x.kills || (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
}

/**
 * The stored match of the replay the Replays list has focused, or null -- what Triangle opens there and what the card's
 * Match report action is offered for (`./replays` `cardOf`, `../grammar` `openReport`, `./legend`).
 */
export function replayMatchOf(s: ConsoleState, a: Adapters): string | null {
  const row = replayRows(a)[s.rp.row] as (ReplayRow & { started?: string }) | undefined;
  return row && a.matchReport ? a.matchReport.matchOf(row) : null;
}

/** The report open now, read: its data, or null. */
function dataOf(s: ConsoleState, a: Adapters): MatchReportData | null {
  const id = s.rp.match;
  const v = id && a.matchReport ? a.matchReport.view(id) : null;
  return v?.kind === 'ok' ? v.data : null;
}

/** The rows the pad walks on the report (`../grammar` `pressReport`). */
export function reportRowCount(s: ConsoleState, a: Adapters): number {
  return dataOf(s, a)?.players.length ?? 0;
}

/**
 * Each side's total -- the rounds it won, or a respawn match's points summed from its players' signed scores -- and the
 * winner (null a draw): the match page's own rule (`../../matchPage` `resultOf`, not imported: the launcher loads none
 * of that page, LCM-18d; the rounds' rule is the one small file both load, `sideRounds`, HS-041, an open match its ended
 * rounds alone), held equal to its `matchTitle` case by case by `test/console/matchReport.test.ts`.
 */
function resultOf(d: MatchReportData): { seal: number; terrorist: number; winner: 0 | 1 | null } {
  const seats = d.live || d.open ? [] : d.players;
  const total = (side: 0 | 1): number => (d.respawn
    ? d.players.filter((p) => p.side === side).reduce((n, p) => n + p.score, 0)
    : sideRounds(side, d.rounds.map((r) => r.winner), seats).won);
  const seal = total(0), terrorist = total(1);
  return { seal, terrorist, winner: seal > terrorist ? 0 : terrorist > seal ? 1 : null };
}

/** The result in words, the winner first ("SEALs win 4-2"; a draw "Draw 3-3"). */
function resultWords(d: MatchReportData): string {
  const r = resultOf(d);
  // the review of 437b7f9e4d: a running match has no winner yet -- its score so far, SEALs first, as the page's live title
  if (d.live) return `In progress · ${SIDES[0]} ${r.seal}-${r.terrorist} ${SIDES[1]}`;
  // never closed and no longer live: the score alone, as the match page title (`matchTitle`, its ended null branch)
  if (d.open) return `${SIDES[0]} ${r.seal}-${r.terrorist} ${SIDES[1]}`;
  if (r.winner === null) return `Draw ${r.seal}-${r.terrorist}`;
  return r.winner === 0 ? `${SIDES[0]} win ${r.seal}-${r.terrorist}` : `${SIDES[1]} win ${r.terrorist}-${r.seal}`;
}

const mapNameOf = (d: MatchReportData): string => (d.map ? mapVariantLabel(d.map, d.variant) : d.mapName ?? 'Unknown map');
/** A UTC wall-clock time as the Replays list writes one ("2026-10-03 21:30 UTC"). */
const utc = (ms: number): string => `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/** The card facts: the rules, the room name cut at "$~", when and how long, the players on each side. */
function factsOf(d: MatchReportData): BrowseFact[] {
  const ranked = d.counted ? 'Ranked' : d.reason === 'pending' ? '' : 'Unranked';   // as the match page words it
  const rounds = d.respawn || d.rounds.length === 0 ? '' : `${d.rounds.length} ${d.rounds.length === 1 ? 'round' : 'rounds'}`;
  const rules = [d.mode ?? '', ranked, rounds].filter((x) => x !== '').join(' · ');
  const room = d.room === null ? '' : drawnGameName(d.room).trim();
  const played = `${utc(d.startedAt)}${d.endedAt !== null && d.endedAt >= d.startedAt ? `, ${durationText((d.endedAt - d.startedAt) / 1000)} long` : ''}`;
  const count = (side: 0 | 1 | null): number => d.players.filter((p) => p.side === side).length;
  const none = count(null);
  const teams = `${SIDES[0]} ${count(0)}, ${SIDES[1]} ${count(1)}${none ? `, ${none} with no side` : ''}`;
  return [
    ...(rules !== '' ? [{ label: 'Rules', value: rules }] : []),
    ...(room !== '' ? [{ label: 'Room', value: room }] : []),
    { label: 'Played', value: played },
    { label: 'Players', value: teams },
  ];
}

function cardOf(d: MatchReportData): BrowseCard {
  const map = mapNameOf(d);
  const src = d.map ? stillOf(d.map, d.variant) : null;
  return {
    label: `Match on ${map}`, title: map, kicker: resultWords(d),
    still: { src, alt: map, ...(d.map ? { key: stillKey(d.map, d.variant) } : {}) },
    facts: factsOf(d),
  };
}

/**
 * A player line: the name; under it the side and a bot, then (the box run's fit red at 1280x720: one line held all four
 * and ran 11rem past the text column) a second line of head shots and the share of shots that hit; at the right kills,
 * deaths, score and assists (Ours). `test/console/matchReportFit.test.ts` holds both lines at 1280x720.
 */
function rowOf(p: MatchReportPlayer, i: number, d: MatchReportData): BrowseRow {
  const sub = [p.side === null ? 'No side' : SIDES[p.side], ...(p.bot ? ['Bot'] : [])].join(' · ');
  const sub2 = [
    ...(p.headShots > 0 ? [`${p.headShots} ${p.headShots === 1 ? 'head shot' : 'head shots'}`] : []),
    ...(p.shots > 0 ? [`${Math.round((100 * p.hits) / p.shots)}% hit`] : []),
  ].join(' · ');
  const figures: BrowseFigure[] = [
    { label: 'Kills', value: String(p.kills) }, { label: 'Deaths', value: String(p.deaths) }, { label: 'Score', value: String(p.score) },
    ...(d.assistsTracked ? [{ label: 'Assists', value: String(p.assists), ours: true }] : []),
  ];
  return { id: String(i), title: p.name, sub, ...(sub2 !== '' ? { sub2 } : {}), figures };
}

/** The one block for a report not read: its words in plain language. */
function stateOf(kind: 'loading' | 'missing' | 'failed' | 'none'): BrowseState {
  if (kind === 'loading') return { kind: 'loading', title: 'Reading the match', line: 'One moment.' };
  if (kind === 'missing') return { kind: 'empty', title: 'This match is no longer kept', line: 'The server keeps finished matches for a while, then lets them go.' };
  return { kind: 'error', title: 'The match could not be read', line: 'Go back and try again in a moment.' };
}

/**
 * LUI-19: the Match report screen -- the players (the act `report-player`, the focus key `report-<i>`) and the match card;
 * reading, gone or failed, the one block and no card. Pushed from Replays (`../routes`: `watch/report/<id>`).
 */
export function reportHtml(s: ConsoleState, a: Adapters): string {
  const id = s.rp.match;
  const v = id && a.matchReport ? a.matchReport.view(id) : null;
  const d = v?.kind === 'ok' ? v.data : null;
  const players = d ? reportPlayers(d) : [];
  const focus = Math.max(0, Math.min(s.rp.prow ?? 0, players.length - 1));
  const body = browseHtml(d ? players.map((p, i) => rowOf(p, i, d)) : [], {
    key: 'report', act: 'report-player', focus: d ? focus : -1, label: 'Players',
    ...(d ? {} : { state: stateOf(v ? (v.kind === 'ok' ? 'none' : v.kind) : 'failed') }),
    card: d ? cardOf(d) : null,
  });
  return `<section class="cx-screen" aria-label="Match report" data-key="report">
    ${screenHead(`${ico('replay')}Match report`, 'Match report', 'Replays', '', REPORT_DESC)}
    <div class="cx-screen__body">${body}</div>
  </section>`;
}
