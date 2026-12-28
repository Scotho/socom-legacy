/**
 * LCM-7 (the LCM plan, `docs/plans/2026-11-09-live-cards-and-match-pages.md`; the design's Part 7; product track, an
 * adaptation throughout -- the original has no match history, no awards and no post-match card): the match history
 * channel's card and its link line. The card follows the owner's approved mockup
 * (`docs/specs/assets/live-cards/post-match-card.html`, drawn 800 wide; this card is 1200, every measure x1.5): the map's
 * still as a band across the top fading into the ink, the logo, the date and length, the map, the mode, the result and
 * its score; the rounds as dots per side; the awards; both sides in full. No legend and no link in the image (the link
 * line is the Discord message's text, `historyLine`). A match without assists tracked (LCM-6b's `assistsTracked`) leaves
 * the A and DMG columns and the most-assists award out, never zeroed.
 *
 * The view is the match route's JSON (`GET /api/stats/match/<id>`, `statsApiHttp.ts`) plus `awards` (`awardsOf`) and
 * each player's medal and clan tag for the name cell. Sides are the record's numbers (`match/src/stats/matchRecord.ts`
 * `sideNumber`: SEALs 0, Terrorists 1).
 */
import { SIDE_ROUNDS_MAX_ADAPTATION, sideRounds } from '../../../match/src/stats/sideRounds';
import type { CardAssets } from './assets';
import { CARD_COLOURS, CARD_DISPLAY_FAMILY_ADAPTATION, drawable, escapeXml, etTime, logoSvg, nameCellSvg, photoSvg } from './kit';

/** An adaptation (the design's Part 7): the sharpshooter award needs at least this many kills. */
export const SHARPSHOOTER_MIN_KILLS_ADAPTATION = 5;

/** An adaptation: an award's tie after its own rule is broken by the name (code unit order), then the earlier round. */
export const AWARD_TIE_ORDER_ADAPTATION = 'an award tied on its rule goes to the name first in code unit order, then the earlier round' as const;

/** An adaptation: what opens a round for first blood -- its first kill by a player of another (no team kill, suicide or killer-less death). */
export const FIRST_BLOOD_KILL_ADAPTATION = 'first blood: a round\'s first kill event (by tick, then seq) with a killer, on another seat, not a team kill' as const;

/** An adaptation: the sides' names as the card and the link line write them (the plan's Global constraints). */
export const MATCH_SIDE_NAMES_ADAPTATION: Readonly<Record<0 | 1, string>> = { 0: 'SEALs', 1: 'Terrorists' };

/**
 * An adaptation (the owner's §8 answer 2): a respawn match's result is its sides' total scores (each side's players'
 * `score` summed), the higher winning, equal a draw -- never its rounds.
 */
export const RESPAWN_RESULT_BY_SIDE_TOTALS_ADAPTATION = 'respawn: the side totals of score decide and are the score; equal is a draw' as const;

/** An adaptation (the plan's Global constraints, as LCM.R20 amends them: no "and replay" until the replay page exists): the history post's link line. */
export const HISTORY_LINE_ADAPTATION = '▶ <Map> · <Side> win <a>–<b> · full stats; a draw "Draw <a>–<b>"' as const;

/** An adaptation: a player with no side (`side` null) is on neither side's table. */
export const POST_MATCH_SIDELESS_ADAPTATION = 'a seat with no side is drawn on neither table' as const;

/** An adaptation: the date line's zone, as the kit's "<time> ET". */
const POST_MATCH_DATE_ZONE_ADAPTATION = 'America/New_York';

/**
 * An adaptation: the card's measures -- the mockup's at 1200/800. `band` the still's height; the rows' heights grow
 * the card ("1200 wide, height by rows", the plan's Global constraints).
 */
const POST_MATCH_LAYOUT_ADAPTATION = {
  width: 1200, side: 39, band: 315, bottom: 30,
  logo: { x: 39, y: 22, width: 190 },
  badge: { top: 24, height: 33, padX: 15, size: 16.5, tracking: 2.25, label: 'MATCH RESULT' },
  when: { size: 15, gap: 18 },
  map: { baseline: 268, size: 90, room: 660, advanceEm: 0.55 },
  mode: { baseline: 300, size: 19.5, tracking: 6 },
  result: { label: 206, labelSize: 19.5, labelTracking: 4.5, score: 290, scoreSize: 87 },
  rounds: { centre: 348, size: 16.5, tracking: 3, dot: 13.5, dotGap: 6, labelGap: 12, sideGap: 42, labelSize: 15 },
  tiles: { top: 376, height: 96, gap: 10.5, padX: 12, key: 13.5, keyTracking: 2, value: 28.5, who: 16.5, whoAdvanceEm: 0.5 },
  table: { gap: 24, head: 30, row: 34, size: 18, headSize: 14, headTracking: 2, nameGap: 36, mvpSize: 12 },
  advanceEm: 0.6,
} as const;

/** An adaptation: the mockup's colours beside the kit's -- its muted brass (`.mut`), the row rule (`td` border) and the MVP row's tint. */
const POST_MATCH_COLOURS_ADAPTATION = { muted: '#786e3b', rule: '#0d595c', ruleOpacity: 0.45, mvpOpacity: 0.1, tileOpacity: 0.45, dim: '#a3b0b2' } as const;

/** An adaptation: the longest weapon name the TOP WEAPON column draws, in code points. */
const POST_MATCH_WEAPON_MAX_CODEPOINTS_ADAPTATION = 10;

export interface PostMatchPlayer {
  name: string; bot: boolean; side: number | null;
  kills: number; deaths: number; suicides: number; teamKills: number; headShots: number; hits: number; shots: number; score: number;
  bombsPlanted: number; bombsDefused: number; rescues: number; assists: number; damage: number;
  joinedInProgress?: boolean; playedMs?: number; roundsWon?: number; roundsLost?: number;
  /** The name cell's medal (0 none) and clan tag ('' none): the card's, not the match route's. */
  medal?: number; tag?: string;
}
export interface PostMatchEvent {
  round: number; seq: number; tick: number; kind: string; actor: string | null; target: string | null; weapon: string | null; part: string | null; how: string | null;
}
export interface PostMatchRound { round: number; winner: number | null; reason: string; ms: number }
export interface PostMatchHeader {
  id: string; map: string | null; mapName: string | null; mode: string | null; settings: Record<string, unknown> | null;
  startedAt: number; endedAt: number | null; ended: string | null; counted: boolean; reason: string | null; assistsTracked: boolean;
  host?: string | null; replay?: string | null;
}
export interface Award { name: string; value: number; round?: number }
export interface Awards {
  mvp: Award | null; topFragger: Award | null; sharpshooter: Award | null; mostAssists: Award | null; firstBlood: Award | null; bestRound: Award | null;
}
/** The match route's JSON plus its awards. */
export interface PostMatchView {
  match: PostMatchHeader; players: PostMatchPlayer[]; rounds: PostMatchRound[]; events: PostMatchEvent[]; awards: Awards;
}

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The best of `xs` by `cmp` (negative: the first is better), or null. */
function best<T>(xs: readonly T[], cmp: (a: T, b: T) => number): T | null {
  let out: T | null = null;
  for (const x of xs) if (out === null || cmp(x, out) < 0) out = x;
  return out;
}

/** A kill event that counts for an award: a killer, on another seat, not a team kill. */
function realKill(e: PostMatchEvent): e is PostMatchEvent & { actor: string } {
  return e.kind === 'kill' && e.actor !== null && e.actor !== e.target && e.how !== 'teamkill';
}

/** Each award by its rule (the design's Part 7), ties by `AWARD_TIE_ORDER_ADAPTATION`; null where nobody qualifies. */
export function awardsOf(players: readonly PostMatchPlayer[], events: readonly PostMatchEvent[]): Awards {
  const mvpOf = best(players, (a, b) => b.score - a.score || b.kills - a.kills || byName(a.name, b.name));
  const most = (pick: (p: PostMatchPlayer) => number): Award | null => {
    const p = best(players.filter((x) => pick(x) > 0), (a, b) => pick(b) - pick(a) || byName(a.name, b.name));
    return p ? { name: p.name, value: pick(p) } : null;
  };
  // the head-shot share compared exactly (a.h / a.k against b.h / b.k by cross products), then kills, then the name
  const sharp = best(players.filter((p) => p.kills >= SHARPSHOOTER_MIN_KILLS_ADAPTATION && p.headShots > 0),
    (a, b) => b.headShots * a.kills - a.headShots * b.kills || b.kills - a.kills || byName(a.name, b.name));

  const kills = events.filter(realKill).slice().sort((a, b) => a.round - b.round || a.tick - b.tick || a.seq - b.seq);
  const openers = new Map<string, number>();
  const opened = new Set<number>();
  const perRound = new Map<string, { name: string; round: number; value: number }>();
  for (const e of kills) {
    if (!opened.has(e.round)) { opened.add(e.round); openers.set(e.actor, (openers.get(e.actor) ?? 0) + 1); }
    const key = `${e.round}\u0000${e.actor}`;
    const r = perRound.get(key) ?? { name: e.actor, round: e.round, value: 0 };
    r.value++;
    perRound.set(key, r);
  }
  const first = best([...openers], (a, b) => b[1] - a[1] || byName(a[0], b[0]));
  const round = best([...perRound.values()], (a, b) => b.value - a.value || byName(a.name, b.name) || a.round - b.round);
  return {
    mvp: mvpOf ? { name: mvpOf.name, value: mvpOf.score } : null,
    topFragger: most((p) => p.kills),
    sharpshooter: sharp ? { name: sharp.name, value: Math.round((100 * sharp.headShots) / sharp.kills) } : null,
    mostAssists: most((p) => p.assists),
    firstBlood: first ? { name: first[0], value: first[1] } : null,
    bestRound: round ? { name: round.name, value: round.value, round: round.round } : null,
  };
}

/** Whether the match is played with respawn (central's record of the lobby, or the record's reason). */
function isRespawn(m: PostMatchHeader): boolean {
  return m.settings?.['respawn'] === true || m.reason === 'respawn';
}

/** The result: each side's rounds won (`sideRounds`, HS-041: the seats' tally where a round's report is missing, an open match its ended rounds alone; respawn: its total score, `RESPAWN_RESULT_BY_SIDE_TOTALS_ADAPTATION`), the winner (null a draw), `a` the winner's (a draw: SEALs') and `b` the other's. */
export function resultOf(v: Pick<PostMatchView, 'match' | 'players' | 'rounds'>): { respawn: boolean; seal: number; terrorist: number; winner: 0 | 1 | null; a: number; b: number } {
  const respawn = isRespawn(v.match);
  const total = (side: number): number => (respawn
    ? v.players.filter((p) => p.side === side).reduce((s, p) => s + p.score, 0)
    : sideRounds(side, v.rounds.map((r) => r.winner), v.match.ended === null ? [] : v.players).won);
  const seal = total(0);
  const terrorist = total(1);
  const winner = seal > terrorist ? 0 : terrorist > seal ? 1 : null;
  return { respawn, seal, terrorist, winner, a: winner === 1 ? terrorist : seal, b: winner === 1 ? seal : terrorist };
}

/** The history post's link line (`HISTORY_LINE_ADAPTATION`). */
export function historyLine(v: Pick<PostMatchView, 'match' | 'players' | 'rounds'>): string {
  const r = resultOf(v);
  const map = v.match.mapName ?? v.match.map ?? 'Unknown map';
  const result = r.winner === null ? 'Draw' : `${MATCH_SIDE_NAMES_ADAPTATION[r.winner]} win`;
  return `▶ ${map} · ${result} ${r.a}–${r.b} · full stats`;
}

// --- drawing ---------------------------------------------------------------------------------------------------------

const L = POST_MATCH_LAYOUT_ADAPTATION;
const C = POST_MATCH_COLOURS_ADAPTATION;

function n(v: number): string {
  return String(Math.round(v * 100) / 100);
}
/** An estimate of a tracked text's width (Oswald capitals, the kit's advance). */
function widthOf(s: string, size: number, tracking = 0): number {
  return [...s].length * (size * L.advanceEm + tracking);
}
function cut(s: string, max: number): string {
  const points = [...s];
  return points.length <= max ? s : `${points.slice(0, Math.max(0, max - 1)).join('')}…`;
}
/** One text, escaped and without control characters (a host-sent mode or weapon may carry them; resvg refuses them). */
function text(x: number, y: number, s: string, o: { size: number; fill: string; weight?: number; anchor?: 'end' | 'middle'; tracking?: number; family?: string; opacity?: number; italic?: boolean }): string {
  return `<text x="${n(x)}" y="${n(y)}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''} font-family="${o.family ?? 'Oswald'}"${o.italic ? ' font-style="italic"' : ''}`
    + ` font-weight="${o.weight ?? 400}" font-size="${n(o.size)}"${o.tracking ? ` letter-spacing="${n(o.tracking)}"` : ''}`
    + ` fill="${o.fill}"${o.opacity !== undefined ? ` fill-opacity="${o.opacity}"` : ''}>${escapeXml(drawable(s))}</text>`;
}

/**
 * A side's name in the card's tracked capitals: the Terrorists in capitals, "SEALs" always as written (the plan's Global
 * constraints fix the team name as "SEALs", never uppercased).
 */
function sideCaps(side: 0 | 1): string {
  return side === 0 ? MATCH_SIDE_NAMES_ADAPTATION[0] : MATCH_SIDE_NAMES_ADAPTATION[1].toUpperCase();
}

/**
 * A head-shot share as drawn, in whole percent, at most 100: the share of kills cannot exceed all of them, but the source
 * data counts head hits (`headShots`), which can outnumber the kills (a fixture with 5 head hits and 2 kills drew 250%).
 */
function headShotPct(headShots: number, kills: number): number {
  return kills > 0 ? Math.min(100, Math.round((100 * headShots) / kills)) : 0;
}

const DATE_FORMAT = new Intl.DateTimeFormat('en-US', { timeZone: POST_MATCH_DATE_ZONE_ADAPTATION, month: 'short', day: 'numeric' });

function headerSvg(v: PostMatchView, assets: CardAssets): string {
  const m = v.match;
  const right = L.width - L.side;
  const out: string[] = [logoSvg(assets, L.logo.x, L.logo.y, L.logo.width)];
  const B = L.badge;
  const badgeW = widthOf(B.label, B.size, B.tracking) + 2 * B.padX;
  out.push(`<rect x="${n(right - badgeW)}" y="${n(B.top)}" width="${n(badgeW)}" height="${n(B.height)}" rx="4" fill="${CARD_COLOURS.ink}" fill-opacity="0.6" stroke="${CARD_COLOURS.brass}" stroke-width="1.5"/>`);
  out.push(text(right - badgeW / 2, B.top + B.height / 2 + B.size * 0.36, B.label, { size: B.size, fill: CARD_COLOURS.brass, anchor: 'middle', tracking: B.tracking }));
  const end = new Date(m.endedAt ?? m.startedAt);
  const minutes = m.endedAt === null ? null : Math.max(0, Math.round((m.endedAt - m.startedAt) / 60_000));
  const when = [DATE_FORMAT.format(end).toUpperCase(), etTime(end), ...(minutes === null ? [] : [`${minutes} MIN`])].join(' · ');
  out.push(text(right - badgeW - L.when.gap, B.top + B.height / 2 + L.when.size * 0.36, when, { size: L.when.size, fill: CARD_COLOURS.brass, anchor: 'end', family: 'JetBrains Mono' }));

  const mapText = (m.mapName ?? m.map ?? 'Unknown map').toUpperCase();
  const mapSize = Math.min(L.map.size, L.map.room / Math.max(1, [...mapText].length * L.map.advanceEm));
  out.push(text(L.side, L.map.baseline, mapText, { size: mapSize, fill: CARD_COLOURS.bone, weight: 800, family: CARD_DISPLAY_FAMILY_ADAPTATION, italic: true }));
  const humans = v.players.length;
  const mode = [m.mode, m.counted ? 'RANKED' : 'UNRANKED', `${humans} PLAYER${humans === 1 ? '' : 'S'}`].filter((x): x is string => !!x).join(' · ').toUpperCase();
  out.push(text(L.side, L.mode.baseline, mode, { size: L.mode.size, fill: CARD_COLOURS.brass, tracking: L.mode.tracking }));

  const r = resultOf(v);
  const R = L.result;
  const label = r.winner === null ? 'DRAW' : `${sideCaps(r.winner)} WIN`;
  out.push(text(right, R.label, label, { size: R.labelSize, fill: CARD_COLOURS.brass, anchor: 'end', tracking: R.labelTracking }));
  out.push(`<text x="${n(right)}" y="${n(R.score)}" text-anchor="end" font-family="Oswald" font-weight="400" font-size="${n(R.scoreSize)}">`
    + `<tspan fill="${CARD_COLOURS.brass}">${r.seal}</tspan><tspan fill="${C.muted}"> – </tspan><tspan fill="${CARD_COLOURS.teal}">${r.terrorist}</tspan></text>`);
  return out.join('');
}

function roundsSvg(v: PostMatchView): string {
  const R = L.rounds;
  const r = resultOf(v);
  const base = R.centre + R.size * 0.36;
  const out: string[] = [];
  let x = L.side;
  const side = (label: string, colour: string, won: number, kind: string): void => {
    out.push(text(x, base, label, { size: R.size, fill: colour, tracking: R.tracking }));
    x += widthOf(label, R.size, R.tracking) + R.labelGap;
    if (r.respawn) {
      out.push(text(x, base, String(won), { size: R.size, fill: colour, weight: 700 }));
      x += widthOf(String(won), R.size) + R.sideGap;
      return;
    }
    for (let i = 0; i < Math.min(won, SIDE_ROUNDS_MAX_ADAPTATION); i++) {
      out.push(`<circle data-dot="${kind}" cx="${n(x + R.dot / 2)}" cy="${n(R.centre)}" r="${n(R.dot / 2)}" fill="${colour}"/>`);
      x += R.dot + R.dotGap;
    }
    x += R.sideGap;
  };
  side(sideCaps(0), CARD_COLOURS.brass, r.seal, 'seal');
  side(sideCaps(1), CARD_COLOURS.teal, r.terrorist, 'terrorist');
  out.push(text(L.width - L.side, base, r.respawn ? 'SIDE TOTALS' : 'ROUNDS WON', { size: R.labelSize, fill: C.muted, anchor: 'end', tracking: 1.5 }));
  return out.join('');
}

function tilesSvg(v: PostMatchView): string {
  const T = L.tiles;
  const a = v.awards;
  const tracked = v.match.assistsTracked;
  const tiles: { key: string; award: Award | null; value: (w: Award) => string; who?: (w: Award) => string; lead?: true }[] = [
    { key: 'MVP · SCORE', award: a.mvp, value: (w) => String(w.value), lead: true },
    { key: 'TOP FRAGGER', award: a.topFragger, value: (w) => String(w.value) },
    // the share drawn at most 100, as the HS% column (`headShotPct`: head hits can outnumber kills)
    { key: 'SHARPSHOOTER', award: a.sharpshooter, value: (w) => `${Math.min(100, w.value)}% HS` },
    ...(tracked ? [{ key: 'MOST ASSISTS', award: a.mostAssists, value: (w: Award) => String(w.value) }] : []),
    { key: 'FIRST BLOOD', award: a.firstBlood, value: (w) => `${w.value}×` },
    { key: 'BEST ROUND', award: a.bestRound, value: (w) => `${w.value}K`, who: (w) => `${w.name} · R${w.round ?? 0}` },
  ];
  const width = (L.width - 2 * L.side - (tiles.length - 1) * T.gap) / tiles.length;
  const out: string[] = [];
  tiles.forEach((t, i) => {
    const x = L.side + i * (width + T.gap);
    out.push(`<rect x="${n(x + 0.75)}" y="${n(T.top + 0.75)}" width="${n(width - 1.5)}" height="${n(T.height - 1.5)}" fill="none" stroke="${CARD_COLOURS.brass}" stroke-width="1.5"${t.lead ? '' : ` stroke-opacity="${C.tileOpacity}"`}/>`);
    out.push(text(x + T.padX, T.top + 24, t.key, { size: T.key, fill: CARD_COLOURS.brass, tracking: T.keyTracking }));
    out.push(text(x + T.padX, T.top + 58, t.award ? t.value(t.award) : '–', { size: T.value, fill: CARD_COLOURS.bone }));
    if (t.award) {
      const who = (t.who ?? ((w: Award) => w.name))(t.award);
      const room = Math.max(1, Math.floor((width - 2 * T.padX) / (T.who * T.whoAdvanceEm)));
      out.push(text(x + T.padX, T.top + 84, cut(who, room), { size: T.who, fill: C.dim }));
    }
  });
  return out.join('');
}

interface Column { label: string; width: number; value: (p: PostMatchPlayer) => string }

/** The top weapon of each name: its most kills by weapon (a tie by the weapon's name), from the kill events. */
function topWeapons(events: readonly PostMatchEvent[]): Map<string, string> {
  const counts = new Map<string, Map<string, number>>();
  for (const e of events) {
    if (!realKill(e) || !e.weapon) continue;
    const m = counts.get(e.actor) ?? new Map<string, number>();
    m.set(e.weapon, (m.get(e.weapon) ?? 0) + 1);
    counts.set(e.actor, m);
  }
  const out = new Map<string, string>();
  for (const [name, m] of counts) out.set(name, best([...m], (a, b) => b[1] - a[1] || byName(a[0], b[0]))![0]);
  return out;
}

function columnsOf(tracked: boolean, weapons: Map<string, string>): Column[] {
  const pct = (a: number, b: number): string => String(b > 0 ? Math.round((100 * a) / b) : 0);
  return [
    { label: 'SCORE', width: 66, value: (p) => String(p.score) },
    { label: 'K', width: 48, value: (p) => String(p.kills) },
    { label: 'D', width: 48, value: (p) => String(p.deaths) },
    ...(tracked ? [{ label: 'A', width: 48, value: (p: PostMatchPlayer) => String(p.assists) }] : []),
    { label: 'K/D', width: 64, value: (p) => (p.deaths > 0 ? p.kills / p.deaths : p.kills).toFixed(2) },
    { label: 'HS%', width: 56, value: (p) => String(headShotPct(p.headShots, p.kills)) },
    { label: 'ACC', width: 56, value: (p) => pct(p.hits, p.shots) },
    ...(tracked ? [{ label: 'DMG', width: 70, value: (p: PostMatchPlayer) => String(p.damage) }] : []),
    { label: 'OBJ', width: 52, value: (p) => String(p.bombsPlanted + p.bombsDefused + p.rescues) },
    { label: 'TOP WEAPON', width: 123, value: (p) => cut(weapons.get(p.name) ?? '–', POST_MATCH_WEAPON_MAX_CODEPOINTS_ADAPTATION) },
  ];
}

function sideRows(v: PostMatchView, side: 0 | 1): PostMatchPlayer[] {
  return v.players.filter((p) => p.side === side).sort((a, b) => b.score - a.score || b.kills - a.kills || byName(a.name, b.name));
}

function tableHeight(rows: number): number {
  return L.table.head + Math.max(1, rows) * L.table.row;
}

function tableSvg(v: PostMatchView, side: 0 | 1, top: number, columns: Column[], assets: CardAssets): string {
  const T = L.table;
  const rows = sideRows(v, side);
  const r = resultOf(v);
  const colour = side === 0 ? CARD_COLOURS.brass : CARD_COLOURS.teal;
  const right = L.width - L.side;
  const nameWidth = right - L.side - columns.reduce((s, c) => s + c.width, 0);
  const out: string[] = [];
  const head = top + 20;
  out.push(text(L.side, head, `${sideCaps(side)}${r.winner === side ? ' · WIN' : ''}`, { size: T.headSize, fill: colour, tracking: T.headTracking }));
  // the columns from the right edge leftwards, each with its right edge
  const ordered = [...columns].reverse();
  let x = right;
  const edges = ordered.map((c) => { const e = x; x -= c.width; return e; });
  ordered.forEach((c, i) => {
    // the weapon column reads left-aligned from its own left edge, the numbers end at their right edge
    if (c.label === 'TOP WEAPON') out.push(text(edges[i]! - c.width + 12, head, c.label, { size: T.headSize, fill: C.muted, tracking: T.headTracking }));
    else out.push(text(edges[i]!, head, c.label, { size: T.headSize, fill: C.muted, anchor: 'end', tracking: T.headTracking }));
  });
  const mvp = v.awards.mvp?.name ?? null;
  if (rows.length === 0) {
    const y = top + T.head;
    out.push(`<rect x="${n(L.side)}" y="${n(y)}" width="${n(right - L.side)}" height="1" fill="${C.rule}" fill-opacity="${C.ruleOpacity}"/>`);
    out.push(text(L.side, y + 23, 'No players', { size: T.size, fill: C.dim }));
  }
  rows.forEach((p, i) => {
    const y = top + T.head + i * T.row;
    const base = y + 23;
    if (p.name === mvp) out.push(`<rect x="${n(L.side)}" y="${n(y)}" width="${n(right - L.side)}" height="${n(T.row)}" fill="${CARD_COLOURS.brass}" fill-opacity="${C.mvpOpacity}"/>`);
    out.push(`<rect x="${n(L.side)}" y="${n(y)}" width="${n(right - L.side)}" height="1" fill="${C.rule}" fill-opacity="${C.ruleOpacity}"/>`);
    out.push(nameCellSvg({ medal: p.medal ?? 0, tag: p.tag ?? '', name: p.name }, L.side + 6, base, { size: T.size, maxWidth: nameWidth - T.nameGap - 6, assets }));
    if (p.name === mvp) out.push(text(L.side + nameWidth - 12, base, 'MVP', { size: T.mvpSize, fill: CARD_COLOURS.brass, anchor: 'end', weight: 700, tracking: 1.5 }));
    ordered.forEach((c, j) => {
      if (c.label === 'TOP WEAPON') out.push(text(edges[j]! - c.width + 12, base, c.value(p), { size: T.size, fill: CARD_COLOURS.bone }));
      else out.push(text(edges[j]!, base, c.value(p), { size: T.size, fill: CARD_COLOURS.bone, anchor: 'end' }));
    });
  });
  return out.join('');
}

/** The post-match card: 1200 wide, its height by the sides' rows. */
export function postMatchCardSvg(v: PostMatchView, assets: CardAssets): string {
  const tracked = v.match.assistsTracked;
  const columns = columnsOf(tracked, topWeapons(v.events));
  const sealTop = L.tiles.top + L.tiles.height + L.table.gap;
  const terrTop = sealTop + tableHeight(sideRows(v, 0).length) + L.table.gap;
  const height = Math.ceil(terrTop + tableHeight(sideRows(v, 1).length) + L.bottom);
  // DAY-STILLS (a browser adaptation): the match's kept variant (`settings.variant`, DAY-VARIANT-STATS) asks its own still.
  const kept = v.match.settings?.['variant'];
  const variant = typeof kept === 'string' ? kept : null;
  const shot = v.match.map ? assets.shot(v.match.map, variant) : null;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${L.width}" height="${height}" viewBox="0 0 ${L.width} ${height}">`
    + `<rect width="${L.width}" height="${height}" fill="${CARD_COLOURS.ink}"/>`
    + photoSvg(shot, L.width, height, L.band / height)
    + headerSvg(v, assets)
    + roundsSvg(v)
    + tilesSvg(v)
    + tableSvg(v, 0, sealTop, columns, assets)
    + tableSvg(v, 1, terrTop, columns, assets)
    + '</svg>';
}
