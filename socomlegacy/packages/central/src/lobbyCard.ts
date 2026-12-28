import { MAP_TABLE } from '@s2u/archive/mapNames';
import { cardAssets, type CardAssets } from './cards/assets';
import { CARD_COLOURS, etTime, logoSvg, nameCellSvg, photoSvg } from './cards/kit';
import { escapeXml, PREVIEW_SIZE, type LiveMember, type PreviewShape, type PublicLobby, variantMapName } from './lobbyData';

// The lobby's data and head live in `./lobbyData` (no card kit there: the public export keeps it alone); re-exported
// here so every importer of `./lobbyCard` is unchanged.
export * from './lobbyData';

// ---------------------------------------------------------------------------------------------------------------------
// LCM-4a (product track, an adaptation): the lobby card -- the owner's reference, `docs/specs/assets/live-cards/
// lobby-card.html` (drawn 960 x 540; here 1200 x 675, every length of it x 1.25), as the plan's LCM.R4-R5, R7 and R15
// amend it. Drawn on the card kit (`cards/kit.ts`). No drawn emblem, no "SOCOM II Legacy", no SNAPSHOT, no JOIN, no
// "players" word. Each length below is the reference's CSS length times `LOBBY_CARD_SCALE_ADAPTATION`.
// ---------------------------------------------------------------------------------------------------------------------

/** What the lobby card draws: the public summary and, for a public lobby, its roster and its match's ended rounds. */
export interface LiveLobbyCard extends PublicLobby {
  members: LiveMember[];
  rounds: { seal: number; terrorist: number; current: number; toWin: number } | null;
  respawnScore: { seal: number; terrorist: number } | null;
  nextMap: string | null;
  lobbyName: string;
  mode: string;
  watching: number;
  /**
   * LATER 854 (LCM-LB): the game's CPU seats (`RoomService.liveBots`), counted in `players` and named in no member;
   * the owner's choice (2026-11-11): counted in X and drawn as seats ("Bot", `LOBBY_CARD_BOT_SEAT_ADAPTATION`), never
   * said as a line. Absent or 0, none.
   */
  bots?: number;
  /**
   * DAY-STILLS-2 (product track, a browser adaptation: the original has no Day maps): the room's variant at its rotation
   * index (`MAP_VARIANTS`' word, `day`), asked of the stills with the map (`CardAssets.shot`); absent or null, a plain
   * room's night still. A variant with no still of its own falls back to the night one (`mapStillFile`).
   */
  variant?: string | null;
}

/** An adaptation: the reference is drawn 960 wide, the card 1200 (LCM.R5). */
const LOBBY_CARD_SCALE_ADAPTATION = 1200 / 960;
const S = LOBBY_CARD_SCALE_ADAPTATION;
/** An adaptation: the reference's `.shot` band, the top 58% of the card, behind which the map's shot is drawn. */
const LOBBY_CARD_SHOT_BAND_ADAPTATION = 0.58;
/** An adaptation: a text's estimated advance per glyph in em (Oswald's caps and digits, a little wide so nothing overlaps). */
const LOBBY_CARD_ADVANCE_EM_ADAPTATION = 0.56;
/** An adaptation: the reference's `.top` row -- its inset (20 px top, 30 px sides), the wordmark's width (150 px), the row's height (the wordmark, 54 px). */
const LOBBY_CARD_TOP_ADAPTATION = { top: 20 * S, side: 30 * S, logoWidth: 150 * S, rowHeight: 54 * S } as const;
/** An adaptation: the top row's thin rule (`.vr`: 1 x 34 px, bone at .45, 20 px before and 22 px after) and the LIVE block's (20 px, 14 px each side). */
const LOBBY_CARD_TOP_RULE_ADAPTATION = { height: 34 * S, before: 20 * S, after: 22 * S, liveHeight: 20 * S, liveGap: 14 * S, opacity: 0.45 } as const;
/** An adaptation: the lobby line (`.lobby`: 17 px, weight 500, tracked .12em; the slash dim at weight 300 with 10 px each side; the mode at 400, bone .85). */
const LOBBY_CARD_LOBBY_LINE_ADAPTATION = { size: 17 * S, tracking: 0.12, slashGap: 10 * S, modeOpacity: 0.85, dimOpacity: 0.55 } as const;
/** An adaptation: the LIVE block (`.live`: 19 px, weight 500, tracked .04em; the red dot 13 px, 10 px before the word); the gap kept before it. */
const LOBBY_CARD_LIVE_ADAPTATION = { size: 19 * S, tracking: 0.04, dot: 13 * S, dotGap: 10 * S, minGap: 24 * S } as const;
/** An adaptation: the LIVE block's estimated advance in em (Oswald 500's digits and caps measured ~0.42 em in a resvg render, a little over). */
const LOBBY_CARD_LIVE_ADVANCE_EM_ADAPTATION = 0.46;
/** An adaptation: the map name (`.map`: 44 px left, 104 px top, 104 px at weight 700, line-height 1) and the room it may take before the count. */
const LOBBY_CARD_MAP_ADAPTATION = { left: 44 * S, top: 98 * S, size: 104 * S, weight: 700, right: 220 * S } as const;
/** An adaptation: Oswald's baseline below a line-height-1 box's top, in em (ascent 1.193, descent 0.289: the half-leading less). */
const LOBBY_CARD_BASELINE_EM_ADAPTATION = 0.952;
/** An adaptation: Oswald's cap height in em, to centre a text on a row. */
const LOBBY_CARD_CAP_EM_ADAPTATION = 0.72;
/** An adaptation: the score row (`.score`: 48 px left, its centre at 227 px; 18 px at 500 tracked .08em; groups 22 px apart). */
const LOBBY_CARD_SCORE_ADAPTATION = { left: 48 * S, centre: 227 * S, size: 18 * S, tracking: 0.08, gap: 22 * S } as const;
/** An adaptation: the rounds dots (`.dots i`: 13 px, 7 px apart, a hollow one's ring 1.6 px) and the most a side draws. */
const LOBBY_CARD_DOTS_ADAPTATION = { size: 13 * S, gap: 7 * S, ring: 1.6 * S, max: 16 } as const;
/** An adaptation: the score row's thin rule (`.score .vr`: 1 x 18 px, bone at .5, margins -4 px and -8 px inside the 22 px gaps). */
const LOBBY_CARD_SCORE_RULE_ADAPTATION = { height: 18 * S, opacity: 0.5, before: 18 * S, after: 14 * S } as const;
/** An adaptation: the UP NEXT row (`.next`: 44 px left, 380 px from the right, its centre at 251 px; the chip 22 px tall, 14 px and 16 px padding, a 12 px slant, `rgba(46,60,64,.5)`, 12 px tracked .1em at .55). */
const LOBBY_CARD_NEXT_ADAPTATION = {
  left: 44 * S, right: 380 * S, centre: 251 * S, chipHeight: 22 * S, padLeft: 14 * S, padRight: 16 * S, slant: 12 * S, fill: 'rgb(46,60,64)', fillOpacity: 0.5,
  chipSize: 12 * S, chipTracking: 0.1, chipOpacity: 0.55,
} as const;
/** An adaptation: the next map beside the chip (`.nextmap`: 4 px after it, 14 px italic at 400, tracked .08em, bone at .6 -- "kept quiet"). */
const LOBBY_CARD_NEXT_MAP_ADAPTATION = { gap: 4 * S, size: 14 * S, tracking: 0.08, opacity: 0.6 } as const;
/** An adaptation: the count (`.count`: 30 px from the right, 104 px top, 150 px wide; 64 px at 700; the rule 12 px under, 4 px in, then 8 px). */
const LOBBY_CARD_COUNT_ADAPTATION = {
  right: 30 * S, top: 104 * S, width: 150 * S, size: 64 * S, ruleGap: 12 * S, ruleInset: 4 * S, ruleAfter: 8 * S, ruleOpacity: 0.45,
} as const;
/** An adaptation: the sides (`.sides`: 34 px in, 312 px top, 44 px apart; the header 28 px at 600 over a 2 px rule, 6 px under it, 10 px after; its X/Y 18 px at 500). */
const LOBBY_CARD_SIDES_ADAPTATION = {
  side: 34 * S, top: 312 * S, gap: 44 * S, nameSize: 28 * S, nameWeight: 600, padBottom: 6 * S, rule: 2 * S, after: 10 * S, countSize: 18 * S,
} as const;
/** An adaptation: the seats (`.seats`: two columns 1.15fr / 1fr, 14 px apart; a row 35 px, 18.5 px at 500; "Open" bone at .32, weight 400) and the card's foot. */
const LOBBY_CARD_SEATS_ADAPTATION = { firstColumn: 1.15 / 2.15, columnGap: 14 * S, rowHeight: 35 * S, size: 18.5 * S, openOpacity: 0.32, foot: 16 * S } as const;
/**
 * LATER 854 (LCM-LB), as the owner chose it (Scotho, in the main controller's seat ~05:05Z 2026-11-11, relayed by 2f:
 * "X includes bots (15/16 with one person); no separate bots line"; an adaptation): a room's CPUs (the 24/7 room's,
 * BOTS-LAND) are counted in the summary's `players` (a host's `players` counts them, `ReportedGame.bots`) and named in no
 * roster, which lists the human seats. The card counts them in X, as everyone seated (`countSvg`), and draws each in a
 * seat of its own: the word "Bot" (central knows no CPU's name -- the match server draws them, `botNameFor`) in the
 * card's dim (`--dim`, bone at .55, between a name and an Open seat's .32), weight 400 -- so each side's "<filled>/<seats>"
 * and its rows agree with X. The live view does not say a CPU's side, so the card seats them one at a time on the side
 * with fewer seated, the SEALs on a tie: where the boot fill puts them (8 SEALs and 7 Terrorists with no human,
 * `match/src/roomBots.ts` `FF_FREE_SIDE_TIE_ADAPTATION`) and where a joiner leaves them (FF-5 `ffFollow`: his side gives
 * up one). A Bot seat is still one a person may take (`CPU_SEAT_REPLACEABLE_ADAPTATION`); X says it is filled.
 */
const LOBBY_CARD_BOT_SEAT_ADAPTATION = { label: 'Bot', opacity: 0.55, weight: 400, tie: 'seal' } as const;
/**
 * The lobby-cap fold (an adaptation; the owner, 2026-11-11 ~02:10Z: "put spectators as a small line BELOW the big right
 * aligned X/Y, but only if there are spectators"): ONE small line under the count, after the reference's rule --
 * "+<n> watching", only when there are any; nothing (no rule either) without. In the reference's caption size
 * (`.count .lab`, 15 px) at 500, in its dim (`--dim`, bone at .55) -- not the reference's 17 px teal "watching" line
 * (`.count .w`). The owner's choice of ~05:05Z (LATER 854): the bots are in X, never said here.
 */
const LOBBY_CARD_UNDER_COUNT_ADAPTATION = { size: 15 * S, weight: 500, opacity: 0.55, watchingPrefix: '+' } as const;
/** An adaptation: the square shape (LINK-5) is the wide card on an ink square, this share of the spare height above it (the middle). */
const LOBBY_CARD_SQUARE_TOP_ADAPTATION = 0.5;

function num(v: number): string {
  return String(Math.round(v * 100) / 100);
}

/** A text's estimated width (Oswald, `size` px, `tracking` em between glyphs). */
function textWidth(text: string, size: number, tracking = 0, advance: number = LOBBY_CARD_ADVANCE_EM_ADAPTATION): number {
  return [...text].length * size * (advance + tracking);
}

/** A text cut, by code points, to the estimated `maxWidth`. */
function fit(text: string, maxWidth: number, size: number, tracking = 0): string {
  const per = size * (LOBBY_CARD_ADVANCE_EM_ADAPTATION + tracking);
  return [...text].slice(0, Math.max(0, Math.floor(maxWidth / per))).join('');
}

/** The baseline that centres a text of `size` on `centre`. */
function centredBaseline(centre: number, size: number): number {
  return centre + (size * LOBBY_CARD_CAP_EM_ADAPTATION) / 2;
}

/** The archive's stem of a display name (`Crossroads` -> `MP72`), or null off the table. */
function stemOfMap(display: string): string | null {
  return MAP_TABLE.find((r) => r.title === display)?.stem ?? null;
}

function sideMembers(l: LiveLobbyCard, side: 'seal' | 'terrorist'): LiveMember[] {
  return l.members.filter((m) => !m.spectator && m.side === side);
}

/** Seats per side: half the lobby's places (a side's own share of `maxPlayers`). */
function seatsPerSide(max: number): number {
  return Math.max(0, Math.ceil(Math.max(0, Math.trunc(max)) / 2));
}

function topRowSvg(l: LiveLobbyCard, at: Date, assets: CardAssets, w: number): string {
  const T = LOBBY_CARD_TOP_ADAPTATION;
  const R = LOBBY_CARD_TOP_RULE_ADAPTATION;
  const L = LOBBY_CARD_LOBBY_LINE_ADAPTATION;
  const V = LOBBY_CARD_LIVE_ADAPTATION;
  const centre = T.top + T.rowHeight / 2;
  const out: string[] = [logoSvg(assets, T.side, T.top, T.logoWidth)];
  const ruleX = T.side + T.logoWidth + R.before;
  out.push(`<rect x="${num(ruleX)}" y="${num(centre - R.height / 2)}" width="1" height="${num(R.height)}" fill="${CARD_COLOURS.bone}" fill-opacity="${R.opacity}"/>`);

  // the right block, laid from the right edge: [dot] LIVE | <time> ET (an ended lobby: the time alone)
  const right = w - T.side;
  const time = etTime(at);
  const liveBase = centredBaseline(centre, V.size);
  const liveText = (x: number, s: string): string =>
    `<text x="${num(x)}" y="${num(liveBase)}" text-anchor="end" font-family="Oswald" font-weight="500" font-size="${num(V.size)}" letter-spacing="${num(V.size * V.tracking)}" fill="${CARD_COLOURS.bone}">${escapeXml(s)}</text>`;
  out.push(liveText(right, time));
  let left = right - textWidth(time, V.size, V.tracking, LOBBY_CARD_LIVE_ADVANCE_EM_ADAPTATION);
  if (!l.ended) {
    const vr = left - R.liveGap;
    out.push(`<rect x="${num(vr)}" y="${num(centre - R.liveHeight / 2)}" width="1" height="${num(R.liveHeight)}" fill="${CARD_COLOURS.bone}" fill-opacity="${R.opacity}"/>`);
    const liveEnd = vr - R.liveGap;
    out.push(liveText(liveEnd, 'LIVE'));
    const dotRight = liveEnd - textWidth('LIVE', V.size, V.tracking, LOBBY_CARD_LIVE_ADVANCE_EM_ADAPTATION) - V.dotGap;
    out.push(`<circle cx="${num(dotRight - V.dot / 2)}" cy="${num(centre)}" r="${num(V.dot / 2)}" fill="${CARD_COLOURS.live}"/>`);
    left = dotRight - V.dot;
  }

  // the lobby line: NAME / MODE in tracked capitals, cut before the right block
  if (!l.ended) {
    const x = ruleX + 1 + R.after;
    const room = left - V.minGap - x;
    const mode = l.mode.toUpperCase();
    const slash = '/';
    const tail = textWidth(slash, L.size, L.tracking) + 2 * L.slashGap + textWidth(mode, L.size, L.tracking);
    const name = fit((l.private ? 'Private match' : l.lobbyName).toUpperCase(), Math.max(0, room - tail), L.size, L.tracking);
    const base = centredBaseline(centre, L.size);
    out.push(`<text x="${num(x)}" y="${num(base)}" font-family="Oswald" font-weight="500" font-size="${num(L.size)}" letter-spacing="${num(L.size * L.tracking)}" fill="${CARD_COLOURS.bone}">`
      + `<tspan>${escapeXml(name)}</tspan>`
      + `<tspan dx="${num(L.slashGap)}" font-weight="300" fill-opacity="${L.dimOpacity}">${slash}</tspan>`
      + `<tspan dx="${num(L.slashGap)}" font-weight="400" fill-opacity="${L.modeOpacity}">${escapeXml(mode)}</tspan></text>`);
  }
  return out.join('');
}

function mapNameSvg(l: LiveLobbyCard, w: number): string {
  const M = LOBBY_CARD_MAP_ADAPTATION;
  const text = (l.ended ? 'Match ended' : variantMapName(l.map, l.variant)).toUpperCase();   // LATER 1799 (b): a Day room's name keeps its variant
  const room = w - M.left - M.right;
  const size = Math.min(M.size, room / Math.max(1, [...text].length * LOBBY_CARD_ADVANCE_EM_ADAPTATION));
  const base = M.top + M.size * LOBBY_CARD_BASELINE_EM_ADAPTATION - (M.size - size) / 2;
  return `<text x="${num(M.left)}" y="${num(base)}" font-family="Oswald" font-weight="${M.weight}" font-size="${num(size)}" fill="${CARD_COLOURS.bone}">${escapeXml(text)}</text>`;
}

function dotsSvg(won: number, toWin: number, x: number, cy: number, colour: string): { svg: string; end: number } {
  const D = LOBBY_CARD_DOTS_ADAPTATION;
  const count = Math.max(0, Math.min(D.max, Math.trunc(toWin)));
  const filled = Math.max(0, Math.min(count, Math.trunc(won)));
  const parts: string[] = [];
  for (let i = 0; i < count; i++) {
    const cx = x + i * (D.size + D.gap) + D.size / 2;
    parts.push(i < filled
      ? `<circle data-dot="won" cx="${num(cx)}" cy="${num(cy)}" r="${num(D.size / 2)}" fill="${colour}"/>`
      : `<circle data-dot="open" cx="${num(cx)}" cy="${num(cy)}" r="${num((D.size - D.ring) / 2)}" fill="none" stroke="${colour}" stroke-width="${num(D.ring)}"/>`);
  }
  return { svg: parts.join(''), end: count > 0 ? x + count * D.size + (count - 1) * D.gap : x };
}

/** The rounds row (dots per side, a rule, ROUND n), or a respawn match's side totals (LCM.R15 c); nothing else. */
function scoreSvg(l: LiveLobbyCard): string {
  const C = LOBBY_CARD_SCORE_ADAPTATION;
  const base = centredBaseline(C.centre, C.size);
  const font = `font-family="Oswald" font-weight="500" font-size="${num(C.size)}" letter-spacing="${num(C.size * C.tracking)}"`;
  if (l.rounds) {
    const r = l.rounds;
    const seal = dotsSvg(r.seal, r.toWin, C.left, C.centre, CARD_COLOURS.brass);
    const tango = dotsSvg(r.terrorist, r.toWin, seal.end + C.gap, C.centre, CARD_COLOURS.teal);
    const V = LOBBY_CARD_SCORE_RULE_ADAPTATION;
    const vr = tango.end + V.before;
    return seal.svg + tango.svg
      + `<rect x="${num(vr)}" y="${num(C.centre - V.height / 2)}" width="1" height="${num(V.height)}" fill="${CARD_COLOURS.bone}" fill-opacity="${V.opacity}"/>`
      + `<text x="${num(vr + 1 + V.after)}" y="${num(base)}" ${font} fill="${CARD_COLOURS.bone}">ROUND ${Math.max(0, Math.trunc(r.current))}</text>`;
  }
  if (l.respawnScore) {
    const s = l.respawnScore;
    return `<text x="${num(C.left)}" y="${num(base)}" ${font}>`
      + `<tspan fill="${CARD_COLOURS.brass}">SEALs ${Math.max(0, Math.trunc(s.seal))}</tspan>`
      + `<tspan fill="${CARD_COLOURS.bone}" fill-opacity="${LOBBY_CARD_LOBBY_LINE_ADAPTATION.dimOpacity}"> – </tspan>`
      + `<tspan fill="${CARD_COLOURS.teal}">${Math.max(0, Math.trunc(s.terrorist))}</tspan></text>`;
  }
  return '';
}

/** The quiet UP NEXT chip and the next map, close under the score row; nothing without a next map. */
function nextSvg(l: LiveLobbyCard, w: number): string {
  if (!l.nextMap) return '';
  const N = LOBBY_CARD_NEXT_ADAPTATION;
  const M = LOBBY_CARD_NEXT_MAP_ADAPTATION;
  const label = 'UP NEXT';
  const chipW = N.padLeft + textWidth(label, N.chipSize, N.chipTracking) + N.padRight;
  const top = N.centre - N.chipHeight / 2;
  const x = N.left;
  const points = `${num(x)},${num(top)} ${num(x + chipW)},${num(top)} ${num(x + chipW - N.slant)},${num(top + N.chipHeight)} ${num(x)},${num(top + N.chipHeight)}`;
  return `<polygon points="${points}" fill="${N.fill}" fill-opacity="${N.fillOpacity}"/>`
    + `<text x="${num(x + N.padLeft)}" y="${num(centredBaseline(N.centre, N.chipSize))}" font-family="Oswald" font-weight="400" font-size="${num(N.chipSize)}" letter-spacing="${num(N.chipSize * N.chipTracking)}" fill="${CARD_COLOURS.bone}" fill-opacity="${N.chipOpacity}">${label}</text>`
    + `<text x="${num(x + chipW + M.gap)}" y="${num(centredBaseline(N.centre, M.size))}" font-family="Oswald" font-style="italic" font-weight="400" font-size="${num(M.size)}" letter-spacing="${num(M.size * M.tracking)}" fill="${CARD_COLOURS.bone}" fill-opacity="${M.opacity}">${escapeXml(fit(l.nextMap.toUpperCase(), w - N.right - x - chipW - M.gap, M.size, M.tracking))}</text>`;
}

/**
 * "<seated>/<max>" (never above the cap, no "players" word) -- `max` the room's player seats (`RoomService.lobbyLink`,
 * the lobby-cap fold: never its spectator slots) -- then, only with watchers, a short rule and one small dim line,
 * "+<n> watching" (`LOBBY_CARD_UNDER_COUNT_ADAPTATION`). The seated are everyone in a player seat, the CPUs too (the
 * owner's choice, LATER 854, `LOBBY_CARD_BOT_SEAT_ADAPTATION`): the roster's players and the bots; LCM.R16 (b): with no
 * roster (`liveRoster()` is null before a host's first report, the card then given no members) or only the summary, the
 * summary's `players` (the bots in it, the watchers apart, `LOBBY_LINK_SEATED_ADAPTATION`), capped as ever, and its
 * `watching`.
 */
function countSvg(l: LiveLobbyCard, w: number, roster: boolean): string {
  const C = LOBBY_CARD_COUNT_ADAPTATION;
  const max = Math.max(0, Math.trunc(l.maxPlayers));
  const present = roster && l.members.length > 0 ? l.members.filter((m) => !m.spectator).length + botsOf(l) : Math.max(0, Math.trunc(l.players));
  const seated = Math.min(present, max);
  const cx = w - C.right - C.width / 2;
  const base = C.top + C.size * LOBBY_CARD_BASELINE_EM_ADAPTATION;
  const ruleY = C.top + C.size + C.ruleGap;
  const out = [
    `<text x="${num(cx)}" y="${num(base)}" text-anchor="middle" font-family="Oswald" font-weight="700" font-size="${num(C.size)}" fill="${CARD_COLOURS.bone}">${seated}/${max}</text>`,
  ];
  const U = LOBBY_CARD_UNDER_COUNT_ADAPTATION;
  const watching = Math.max(0, Math.trunc(l.watching));
  if (watching > 0) {
    out.push(`<rect x="${num(cx - C.width / 2 + C.ruleInset)}" y="${num(ruleY)}" width="${num(C.width - 2 * C.ruleInset)}" height="1" fill="${CARD_COLOURS.bone}" fill-opacity="${C.ruleOpacity}"/>`);
    const top = ruleY + 1 + C.ruleAfter;
    out.push(`<text x="${num(cx)}" y="${num(top + U.size * LOBBY_CARD_BASELINE_EM_ADAPTATION)}" text-anchor="middle" font-family="Oswald" font-weight="${U.weight}" font-size="${num(U.size)}" fill="${CARD_COLOURS.bone}" fill-opacity="${U.opacity}">${escapeXml(`${U.watchingPrefix}${watching} watching`)}</text>`);
  }
  return out.join('');
}

/** LATER 854: the card's CPU seats, never more than the summary's `players` (they are counted in it). */
function botsOf(l: LiveLobbyCard): number {
  return Math.max(0, Math.min(Math.trunc(l.bots ?? 0), Math.trunc(l.players)));
}

/**
 * `LOBBY_CARD_BOT_SEAT_ADAPTATION`: the CPUs a side's seats draw -- one at a time on the side with fewer seated (its people
 * and the CPUs given it so far), the SEALs on a tie, never past a side's seats.
 */
function botsBySide(l: LiveLobbyCard): Record<'seal' | 'terrorist', number> {
  const seats = seatsPerSide(l.maxPlayers);
  const filled = { seal: Math.min(sideMembers(l, 'seal').length, seats), terrorist: Math.min(sideMembers(l, 'terrorist').length, seats) };
  const out = { seal: 0, terrorist: 0 };
  for (let n = botsOf(l); n > 0; n--) {
    const free = (['seal', 'terrorist'] as const).filter((side) => filled[side] < seats);
    if (free.length === 0) break;
    const to = free.length === 1 ? free[0]! : filled.seal < filled.terrorist ? 'seal' : filled.terrorist < filled.seal ? 'terrorist' : LOBBY_CARD_BOT_SEAT_ADAPTATION.tie;
    filled[to]++;
    out[to]++;
  }
  return out;
}

/** One side: its name on a full-width rule in its colour, "<filled>/<seats>" at the rule's end, then every seat in two columns. */
function sideSvg(l: LiveLobbyCard, side: 'seal' | 'terrorist', x: number, width: number, h: number, assets: CardAssets): string {
  const D = LOBBY_CARD_SIDES_ADAPTATION;
  const E = LOBBY_CARD_SEATS_ADAPTATION;
  const colour = side === 'seal' ? CARD_COLOURS.brass : CARD_COLOURS.teal;
  const seats = seatsPerSide(l.maxPlayers);
  const members = sideMembers(l, side).slice(0, seats);
  const bots = botsBySide(l)[side];   // the owner's choice (LATER 854): the CPUs' seats, after the people's
  const nameBase = D.top + D.nameSize * LOBBY_CARD_BASELINE_EM_ADAPTATION;
  const ruleY = D.top + D.nameSize + D.padBottom;
  const out = [
    `<text x="${num(x)}" y="${num(nameBase)}" font-family="Oswald" font-weight="${D.nameWeight}" font-size="${num(D.nameSize)}" fill="${colour}">${side === 'seal' ? 'SEALs' : 'Terrorists'}</text>`,
    `<text x="${num(x + width)}" y="${num(nameBase)}" text-anchor="end" font-family="Oswald" font-weight="500" font-size="${num(D.countSize)}" fill="${colour}">${members.length + bots}/${seats}</text>`,
    `<rect x="${num(x)}" y="${num(ruleY)}" width="${num(width)}" height="${num(D.rule)}" fill="${colour}"/>`,
  ];
  // LATER 1796 (the owner, 2026-11-29: "show which players are in them"): a password lobby's seats are named as a public
  // one's -- LINK.R4's counts-only rule is withdrawn; its game name stays "Private match" (above) and its password is never drawn
  const first = ruleY + D.rule + D.after;
  const rows = Math.ceil(seats / 2);
  const rowH = rows > 0 ? Math.min(E.rowHeight, (h - E.foot - first) / rows) : E.rowHeight;
  const size = E.size * (rowH / E.rowHeight);
  const colA = (width - E.columnGap) * E.firstColumn;
  const colB = width - E.columnGap - colA;
  for (let i = 0; i < seats; i++) {
    const col = i % 2;
    const cx = col === 0 ? x : x + colA + E.columnGap;
    const cw = col === 0 ? colA : colB;
    const base = centredBaseline(first + Math.floor(i / 2) * rowH + rowH / 2, size);
    const m = members[i];
    const B = LOBBY_CARD_BOT_SEAT_ADAPTATION;
    out.push(m
      ? nameCellSvg({ medal: m.medal, tag: m.tag, name: m.name }, cx, base, { size, maxWidth: cw, assets })
      : i < members.length + bots
        ? `<text x="${num(cx)}" y="${num(base)}" font-family="Oswald" font-weight="${B.weight}" font-size="${num(size)}" fill="${CARD_COLOURS.bone}" fill-opacity="${B.opacity}">${B.label}</text>`
        : `<text x="${num(cx)}" y="${num(base)}" font-family="Oswald" font-weight="400" font-size="${num(size)}" fill="${CARD_COLOURS.bone}" fill-opacity="${E.openOpacity}">Open</text>`);
  }
  return out.join('');
}

/** The card's body (no XML head), `w` x `h`; `roster` false when only the public summary is known (no sides drawn). */
function lobbyCardBody(l: LiveLobbyCard, at: Date, assets: CardAssets, roster: boolean): string {
  const { width: w, height: h } = PREVIEW_SIZE.wide;
  const stem = l.ended ? null : stemOfMap(l.map);
  const parts = [
    `<rect width="${w}" height="${h}" fill="${CARD_COLOURS.ink}"/>`,
    photoSvg(stem ? assets.shot(stem, l.variant ?? null) : null, w, h, LOBBY_CARD_SHOT_BAND_ADAPTATION),   // DAY-STILLS-2: the room's variant's still
    topRowSvg(l, at, assets, w),
    mapNameSvg(l, w),
  ];
  if (!l.ended) {
    parts.push(scoreSvg(l), nextSvg(l, w), countSvg(l, w, roster));
    if (roster) {
      const D = LOBBY_CARD_SIDES_ADAPTATION;
      const col = (w - 2 * D.side - D.gap) / 2;
      parts.push(sideSvg(l, 'seal', D.side, col, h, assets), sideSvg(l, 'terrorist', D.side + col + D.gap, col, h, assets));
    }
  }
  return parts.join('');
}

function svgDocument(width: number, height: number, body: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`;
}

/** The lobby card, 1200 x 675 (LCM.R5). Every player's text is escaped and cut; a private lobby draws no name. */
export function liveLobbyCardSvg(l: LiveLobbyCard, at: Date, assets: CardAssets): string {
  const { width, height } = PREVIEW_SIZE.wide;
  return svgDocument(width, height, lobbyCardBody(l, at, assets, true));
}

/**
 * The card for a public summary alone (no roster, no rounds): the same card, its sides left out -- what the routes that
 * hold only a `PublicLobby` draw (a private game's card in `statsApiHttp.ts`, the square shape and a private or ended
 * game's wide card in `lobbyLinkHttp.ts`, whose public wide card is `liveLobbyCardSvg` since LCM-4b). The square shape is
 * the wide card centred on ink (`LOBBY_CARD_SQUARE_TOP_ADAPTATION`).
 */
export function lobbyPreviewSvg(lobby: PublicLobby, shape: PreviewShape, at: Date, assets: CardAssets = cardAssets()): string {
  const l: LiveLobbyCard = {
    ...lobby, members: [], rounds: null, respawnScore: null, nextMap: null, lobbyName: lobby.name, mode: lobby.mode,
    watching: lobby.watching ?? 0,   // the lobby-cap review (F1): the summary's watchers, under the count
  };
  const wide = PREVIEW_SIZE.wide;
  const body = lobbyCardBody(l, at, assets, false);
  if (shape === 'wide') return svgDocument(wide.width, wide.height, body);
  const { width, height } = PREVIEW_SIZE[shape];
  const y = (height - wide.height) * LOBBY_CARD_SQUARE_TOP_ADAPTATION;
  return svgDocument(width, height, `<rect width="${width}" height="${height}" fill="${CARD_COLOURS.ink}"/>`
    + `<svg x="0" y="${num(y)}" width="${wide.width}" height="${wide.height}" viewBox="0 0 ${wide.width} ${wide.height}">${body}</svg>`);
}
