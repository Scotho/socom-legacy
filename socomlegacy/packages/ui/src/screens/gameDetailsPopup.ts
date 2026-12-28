import { CROSSROADS_XMAS, mapVariant } from '@s2u/archive/mapNames';
import { findNode, type UiNode, type UiScreen } from '../compositor/scene';
import type { DialogDesign, DialogRecord, DialogUiVar } from '../dialog';
import { uiCommandFold } from '../uiCommands';
import type { LiveLongevity, UiVarManager } from '../uiVars';
import { PAD } from '../widgets/pad';
import type { MissionRecord } from './createGameCommands';
import { BRIEFING_ROOM, drawnGameName, gameDetails, listedSeats, type GameListEntry, type RespawnAlso } from './briefingRoomCommands';

/**
 * GAME-DETAILS-POPUP (a browser adaptation, no original; waits on the owner's ruling with LOBBY-ROUND-SCORE): in the
 * briefing room, SELECT held while the cursor is on a game in the list shows everything about that game in one panel,
 * and letting go hides it -- the game lobby's own SELECT, which shows GAME DETAILS while held (`dlgGameLobby.rdr`:
 * SELECT state 1 `show_game_details`, state 3 `hide_game_details`), carried to the briefing room, where the disc binds
 * no SELECT. GAME DETAILS stays the original's few lines; the panel is where the rest goes.
 *
 * What it says: the game's name; IN PROGRESS with the round (LOBBY-ROUND-SCORE's `round`) or WAITING TO START; TYPE,
 * ROUNDS, ROUND TIME, FRIENDLY FIRE, RESPAWN when on, EQUIPMENT (GAME DETAILS' own words), PLAYERS and SPECTATORS
 * (the list row's own counts, `listedSeats`; the panel covers the row while it is up); and the rotation (central's
 * `GAME_LIST_MAPS_ADAPTATION`, or the play list's names from the mission table from an older server) with the map in
 * play in the room's gold and NOW / NEXT beside the two; a game in its lobby (not launched yet, or back between maps)
 * has NEXT beside the map it plays when it launches. No PASSWORD row (the row's PASS column shows the lock), and
 * RESPAWN only when on (the authoring seat's call, 2026-12-11: off is nearly every game). No RANKS or CLAN rows: our CREATE GAME
 * sets neither, so they would never change.
 *
 * Every map shows (the authoring seat's call, 2026-12-15: "+2 MORE" hid them): one column up to ten, two past it, which hold the
 * play list's 32; the panel is as tall as what it holds, centred down the frame. ROOM-BANS (an adaptation of its own,
 * `viewer/src/roomBans`): a CUSTOM game's EQUIPMENT says CUSTOM, a grenade limit under the default shows as GRENADES in
 * the ban colour, and a BANNED section under the columns names the banned items, a line a kind (`bannedLines`).
 *
 * How it is drawn (the swap mark's and the ping column's pattern: the disc's design copied and added to by a lookup
 * wrapper, `withGameDetailsPopup`): records copied from GAME DETAILS' own -- `backsolid.tif` at GameInfoWindow's and
 * GameInfoBackground's opacities for the bar and the body, GameDetailsHeader's caption (UIMnLOC 344, the disc's "GAME
 * DETAILS") for the title, GameInfoText's `font_text_01` WRAPPEDTEXT at its 0.7 for the columns -- so it is the
 * room's own look at the frame's 640 x 448, scaled with the rest of the menu on every screen -- over the room's own black
 * (`Progress_back`'s LittleBlack.tif) at full opacity, as the room's mission popup stands on its opaque backdrop, so the
 * list behind never shows through. The panel and the hint (SELECT's own glyph, 0xA4 in `font_text_01`, and DETAILS,
 * beside the strip's R1 TEXT CHAT) are hidden records, shown by `syncGameDetailsPopup` once a frame; nothing is
 * focusable and no binding is added, so the room's own input is the disc's. It changes nothing the game does.
 */
export const GAME_DETAILS_POPUP_ADAPTATION = 'SELECT held over a listed game: a panel of all its details in GAME DETAILS\' own look' as const;

/** The two hidden records the sync shows: the panel's root and the strip's hint. */
export const GAME_DETAILS_POPUP = { root: 'GameDetailsPopup', hint: 'GameDetailsPopupHint' } as const;

/**
 * The records the sync moves or sizes each frame: the black under the panel and its body (the panel's height), the
 * rule beside the settings and the one between two map columns, and (ROOM-BANS) the BANNED section's node.
 */
export const GAME_DETAILS_POPUP_PARTS = {
  under: 'GameDetailsPopupUnder', body: 'GameDetailsPopupBody', settingsRule: 'GameDetailsPopupSettingsRule',
  mapsRule: 'GameDetailsPopupMapsRule', bans: 'GameDetailsPopupBans',
} as const;

/** The variables the panel's records print (`syncGameDetailsPopup` writes them). */
export const GAME_DETAILS_POPUP_VARS = {
  name: 'GAME_DETAILS_POPUP_NAME', status: 'GAME_DETAILS_POPUP_STATUS', labels: 'GAME_DETAILS_POPUP_LABELS',
  values: 'GAME_DETAILS_POPUP_VALUES', mapsHead: 'GAME_DETAILS_POPUP_MAPS_HEAD', maps: 'GAME_DETAILS_POPUP_MAPS', mapsB: 'GAME_DETAILS_POPUP_MAPS_B',
  banLabels: 'GAME_DETAILS_POPUP_BAN_LABELS', banValues: 'GAME_DETAILS_POPUP_BAN_VALUES',
  tag: (row: number): string => `GAME_DETAILS_POPUP_TAG_${row}`, tagB: (row: number): string => `GAME_DETAILS_POPUP_TAG_B_${row}`,
} as const;

/** The variables' longevity: the seat queue's (2), so a refresh of the room's variables keeps them. */
const VAR_LONGEVITY: LiveLongevity = 2;

/** A rotation of up to this many maps is one column; a longer one, two. */
export const GAME_DETAILS_POPUP_MAP_COLUMN = 10;

/** The most maps one column holds: two columns hold the play list's 32 (`PLAY_LIST_BYTES`), so every map shows. */
export const GAME_DETAILS_POPUP_MAP_ROWS = 16;

/** ROOM-BANS: the most banned names on one line of the BANNED section. */
export const GAME_DETAILS_POPUP_BAN_NAMES = 6;

/**
 * The colours, GS scale (128 = 1.0), each a `#C` line colour (one signed byte each, so 127 at most): `text` the room's
 * grey (GameInfoText's 128, as near as a `#C` holds), `dim` the headings, `now` the map in play -- the room's own gold,
 * the bar titles' and the column headings' [83, 72, 36] (`bar_title`, `CategoryText`) brought up to the grey's
 * brightness so it reads at the panel's 0.7 text -- and `ban` (ROOM-BANS) the BANNED heading and a grenade limit.
 */
export const GAME_DETAILS_POPUP_COLORS = {
  text: [127, 127, 127] as const, dim: [80, 80, 80] as const, now: [127, 110, 55] as const, ban: [127, 70, 60] as const,
} as const;

/**
 * Where the panel stands on the 640 x 448 frame: centred across it and down it (`gameDetailsPopupGeometry`: its height
 * follows what it holds), at least `margin` from the frame's top and bottom. The columns' x from the panel's left; the
 * rows' pitch GameInfoText's 13 plus 1 for the bigger panel. `tagRight` is a one-column rotation's tags' right edge and
 * the second column's; `tagLeftRight` the first column's when there are two, before the rule between them (`mapsRule`).
 */
export const GAME_DETAILS_POPUP_LAYOUT = {
  x: 40, width: 560, bar: 26, pitch: 14, frameHeight: 448, margin: 8,
  labels: 14, values: 114, settingsRule: 196, maps: 208, tagLeftRight: 358, mapsRule: 364, mapsB: 390, tagRight: 546,
  /** The status line's baseline, and the first row's, from the bar's top. */
  status: 48, firstRow: 70,
  /** The last row's baseline to the panel's bottom; the last main row's baseline to the BANNED section's rule. */
  bottom: 12, banGap: 16,
  /** The hint's baseline on the bottom strip (InfoTextC's), and its right edge: 14 left of InfoTextC's x 360. */
  hintY: 428, hintRight: 346,
} as const;

/** The hint's caption: SELECT's glyph in `font_text_01` (0xA4), and DETAILS. */
export const GAME_DETAILS_POPUP_HINT_CAPTION = '\xa4 DETAILS';

/**
 * The most of a game's name the bar shows: past it, one fewer and "...". The bar holds 265 px right of its title at the
 * name's 0.85; 21 of `font_text_01`'s widest letter (W) and the dots measure 240 (measured 2026-12-11), so any name cut
 * so fits, and a name of up to 22 is never cut.
 */
export const GAME_DETAILS_POPUP_NAME_CHARS = 22;

/** ROOM-BANS: one line of the BANNED section -- a kind's title and its banned items' names. */
export interface GameDetailsPopupBanLine { title: string; names: string[] }

/** ROOM-BANS: the page's grouping of banned items into the section's lines (`bannedLines`); absent, each id under ITEMS. */
export type GameDetailsPopupBanLines = (items: readonly number[]) => GameDetailsPopupBanLine[];

/**
 * What the panel says of one game. `maps` is the rotation's first column, `mapsB` its second (empty with one); `tags` and
 * `tagsB` one entry for each of their rows. `rows` is the main block's rows (the settings', or MAPS and the first
 * column's, whichever is more); `bans` the BANNED section, null with no banned item.
 */
export interface GameDetailsPopupView {
  name: string; status: string; labels: string; values: string;
  mapsHead: string; maps: string; mapsB: string; tags: string[]; tagsB: string[]; twoColumns: boolean; rows: number;
  bans: { labels: string; values: string; rows: number } | null;
}

/** `MediusWorldStatus` WorldActive (central's `WORLD_STATUS.Active`): a launched game; WorldStaging (1) is one in its lobby. */
const WORLD_ACTIVE = 2;

/** ROOM-BANS' default grenade limit (`viewer/src/roomBans` `GRENADE_LIMITS[0]`): no GRENADES row at it. */
const GRENADES_DEFAULT = 9;

const colour = (c: readonly number[]): string => `#C${String.fromCharCode(...c)}`;
const fitName = (name: string): string =>
  name.length > GAME_DETAILS_POPUP_NAME_CHARS ? `${name.slice(0, GAME_DETAILS_POPUP_NAME_CHARS - 1)}...` : name;

/** A column's lines, each ended by `\n`; a line with a colour switches to it with `#C` (which ends the line before) and back after. */
function columnText(lines: readonly (readonly [string, readonly number[] | null])[]): string {
  let out = '', cur: readonly number[] | null = null;
  lines.forEach(([t, c], i) => {
    if (i > 0) out += c !== cur ? colour(c ?? GAME_DETAILS_POPUP_COLORS.text) : '\n';
    else if (c) out += colour(c);
    cur = c; out += t;
  });
  return lines.length > 0 ? `${out}\n` : '';
}

/** The panel's main block and, with bans, its BANNED section's top: the most BANNED lines the frame holds under `rows`. */
function banRoom(rows: number): number {
  const L = GAME_DETAILS_POPUP_LAYOUT;
  const banTop = L.firstRow + (rows - 1) * L.pitch + L.banGap;
  // height = banTop + 4 + (1 + n) * pitch + bottom, within the frame less a margin each side
  return Math.floor((L.frameHeight - 2 * L.margin - L.bottom - banTop - 4) / L.pitch) - 1;
}

/** The panel's text for a listed game; `banLines` names a CUSTOM game's banned items (ROOM-BANS). */
export function gameDetailsPopupView(e: GameListEntry, missions: readonly MissionRecord[], respawnAlso?: RespawnAlso, banLines?: GameDetailsPopupBanLines): GameDetailsPopupView {
  const d = gameDetails(e, missions, respawnAlso);
  const launched = e.worldStatus === WORLD_ACTIVE;
  const round = launched && e.round !== undefined ? (d.rounds > 0 ? `  ROUND ${e.round} OF ${d.rounds}` : `  ROUND ${e.round}`) : '';
  const seats = listedSeats(e);
  const bans = e.bans && (e.bans.items.length > 0 || e.bans.grenades !== GRENADES_DEFAULT) ? e.bans : null;
  // The settings, label and value. No PASSWORD: the list's PASS column shows the lock. RESPAWN only on: off is nearly every game.
  // ROOM-BANS: a CUSTOM game's EQUIPMENT, and its grenade limit in the ban colour when not the default.
  const settings: [string, string, (readonly number[] | null)?][] = [
    ['TYPE', d.mission?.typeWord ?? 'UNKNOWN'],
    ['ROUNDS', d.rounds > 0 ? String(d.rounds) : '--'],
    ['ROUND TIME', `${d.roundMinutes} MIN`],
    ['FRIENDLY FIRE', d.friendlyFire ? 'ON' : 'OFF'],
    ...(d.respawn ? [['RESPAWN', 'ON'] as [string, string]] : []),
    ['EQUIPMENT', bans ? 'CUSTOM' : d.equipment === 0 ? 'NONE' : d.equipmentWord ?? 'UNKNOWN'],
    ...(bans && bans.grenades !== GRENADES_DEFAULT ? [['GRENADES', `${bans.grenades} MAX`, GAME_DETAILS_POPUP_COLORS.ban] as [string, string, readonly number[]]] : []),
    ['PLAYERS', `${seats.players} OF ${seats.max}`],
    ['SPECTATORS', seats.spectatorMax > 0 ? `${seats.spectators} OF ${seats.spectatorMax}` : 'NONE'],
  ];
  const named = e.maps;
  const names = (named ?? d.playList.map((n) => missions.find((m) => m.multiplayer && m.number === n)?.name ?? `MP${n}`)).map((n) => n.toUpperCase());
  // OT.R251 (a browser adaptation): in two columns the fan map's credited name is its short word, the column's width;
  // every other name as the original prints it (the owner, 2026-12-20: "Keep original text").
  const twoColumns = names.length > GAME_DETAILS_POPUP_MAP_COLUMN;
  const labels = names.map((name) => (twoColumns && name === CROSSROADS_XMAS.title.toUpperCase()
    ? mapVariant(CROSSROADS_XMAS.stem, 'xmas')!.word : name));
  // The rotation's cursor (central's `mapAt`): the map in play once launched (NOW, and NEXT the one after it); in its
  // lobby -- not launched yet, or back between maps -- the map it plays when it launches (NEXT). One map: no NEXT.
  const cursor = named !== undefined && e.mapAt !== undefined && e.mapAt < names.length ? e.mapAt : null;
  const at = launched ? cursor : null;
  const next = cursor === null || names.length < 2 ? null : launched ? (cursor + 1) % names.length : cursor;
  // Every map: one column up to GAME_DETAILS_POPUP_MAP_COLUMN, past it two, the first the longer.
  const perColumn = twoColumns ? Math.min(Math.ceil(names.length / 2), GAME_DETAILS_POPUP_MAP_ROWS) : names.length;
  const column = (from: number, to: number) => {
    let txt = '';
    const tags: string[] = [];
    for (let i = from; i < to; i++) {
      txt += `${colour(i === at ? GAME_DETAILS_POPUP_COLORS.now : GAME_DETAILS_POPUP_COLORS.text)}${labels[i]}`;
      tags.push(i === at ? 'NOW' : i === next ? 'NEXT' : '');
    }
    return { txt, tags };
  };
  const first = column(0, perColumn), second = column(perColumn, Math.min(names.length, 2 * GAME_DETAILS_POPUP_MAP_ROWS));
  const rows = Math.max(settings.length, 1 + perColumn);
  // ROOM-BANS: the BANNED section, a line a kind (`banLines`), GAME_DETAILS_POPUP_BAN_NAMES names a line; past what the frame holds, "+n MORE".
  let banned: GameDetailsPopupView['bans'] = null;
  if (bans && bans.items.length > 0) {
    const groups = banLines ? banLines(bans.items) : [{ title: 'ITEMS', names: bans.items.map((id) => `#${id}`) }];
    const lines: [string, string][] = [];
    for (const g of groups) {
      for (let k = 0; k < g.names.length; k += GAME_DETAILS_POPUP_BAN_NAMES) lines.push([k === 0 ? g.title : '', g.names.slice(k, k + GAME_DETAILS_POPUP_BAN_NAMES).join(',  ')]);
    }
    const room = banRoom(rows);
    if (lines.length > room) {
      const kept = lines.slice(0, Math.max(0, room - 1));
      const more = groups.reduce((n, g) => n + g.names.length, 0) - kept.reduce((n, [, v]) => n + v.split(',  ').length, 0);
      lines.splice(0, lines.length, ...kept, ['', `+${more} MORE`]);
    }
    // A blank title holds its row with a space: a WRAPPEDTEXT collapses an empty line.
    banned = { labels: lines.map(([t]) => `${t || ' '}\n`).join(''), values: lines.map(([, v]) => `${v}\n`).join(''), rows: lines.length };
  }
  return {
    name: fitName(drawnGameName(e.gameName)),
    status: launched ? `IN PROGRESS${round}` : 'WAITING TO START',
    labels: settings.map(([l]) => `${l}\n`).join(''),
    values: columnText(settings.map(([, v, c]) => [v, c ?? null] as const)),
    mapsHead: names.length > 1 ? `MAPS  (${names.length})` : 'MAPS',
    maps: first.txt, mapsB: second.txt, tags: first.tags, tagsB: second.tags, twoColumns, rows, bans: banned,
  };
}

/** Where the panel stands for `view`: its top on the frame, its height, and the BANNED section's rule from its top. */
export function gameDetailsPopupGeometry(view: Pick<GameDetailsPopupView, 'rows' | 'bans'>): { y: number; height: number; banTop: number } {
  const L = GAME_DETAILS_POPUP_LAYOUT;
  const lastRow = L.firstRow + (view.rows - 1) * L.pitch;
  const banTop = lastRow + L.banGap;
  const height = view.bans ? banTop + 4 + (1 + view.bans.rows) * L.pitch + L.bottom : lastRow + L.bottom;
  return { y: Math.max(L.margin, Math.round((L.frameHeight - height) / 2)), height, banTop };
}

/** Whether the panel is up this frame: SELECT pressed or held, on the briefing room's game list, no popup or keyboard over it. */
export function gameDetailsPopupHeld(o: { dialog: string | null; focused: string | null; select: number; popupShown: boolean; keyboard: boolean }): boolean {
  return o.dialog !== null && uiCommandFold(o.dialog) === uiCommandFold(BRIEFING_ROOM) && o.focused === GAME_LIST
    && (o.select === PAD.FALLING || o.select === PAD.DOWN) && !o.popupShown && !o.keyboard;
}

/** Whether the strip's hint shows: wherever SELECT would open the panel, held or not. */
export function gameDetailsPopupHint(o: { dialog: string | null; focused: string | null; popupShown: boolean; keyboard: boolean }): boolean {
  return gameDetailsPopupHeld({ ...o, select: PAD.DOWN });
}

/** The briefing room's game list control (`GAMELIST`, GAMELISTVAR). */
const GAME_LIST = 'GAMELIST';

/** The panel's records and the hint, after the disc's own; the design as it is without GAME DETAILS' records, or once added. */
export function gameDetailsPopupDesign(design: DialogDesign): DialogDesign {
  const all = design.controls;
  if (all.some((r) => r.name === GAME_DETAILS_POPUP.root)) return design;
  const frame = all.find((r) => r.name === 'GameInfoWindow'), header = all.find((r) => r.name === 'GameDetailsHeader');
  // The room's own black (`Progress_back`'s LittleBlack.tif, in the screen's libraries), under the panel so nothing shows through.
  const black = all.find((r) => r.widget.type === 'IMAGE' && r.widget.image.filename?.toLowerCase() === 'littleblack.tif');
  const wrapped = all.find((r) => r.name === 'GameInfoText'), strip = all.find((r) => r.name === 'InfoTextC');
  if (frame?.widget.type !== 'IMAGE' || header?.widget.type !== 'TEXT' || wrapped?.widget.type !== 'WRAPPEDTEXT' || strip?.widget.type !== 'TEXT') return design;
  const L = GAME_DETAILS_POPUP_LAYOUT, root = GAME_DETAILS_POPUP.root, P = GAME_DETAILS_POPUP_PARTS;
  // The records' heights here are the tallest panel's; `syncGameDetailsPopup` sets the body's, the rules' and the BANNED section's place each frame.
  const tallest = L.frameHeight - 2 * L.margin;
  const image = frame.widget, title = header.widget, column = wrapped.widget, hint = strip.widget;
  const uivar = (name: string): DialogUiVar => ({ name, value: null, longevity: VAR_LONGEVITY });
  const panel = (name: string, x: number, y: number, width: number, height: number, opacity: number): DialogRecord => ({
    ...frame, name, x, y, opacity, childOf: root, widget: { ...image, uivar: null, image: { ...image.image, size: [width, height] } },
  });
  const text = (name: string, x: number, y: number, o: { scale: number; opacity: number; right?: boolean; color?: readonly number[]; var?: string; caption?: string | null; childOf?: string }): DialogRecord => ({
    ...header, name, x, y, opacity: o.opacity, childOf: o.childOf ?? root,
    widget: {
      ...title, uivar: o.var ? uivar(o.var) : null,
      text: { ...title.text, caption: o.caption ?? '', scale: o.scale, rightJustified: o.right === true, color: [...(o.color ?? title.text.color)] as [number, number, number] },
    },
  });
  const columnOf = (name: string, x: number, y: number, opacity: number, v: string, childOf: string = root): DialogRecord => ({
    ...wrapped, name, x, y: y + 3, opacity, childOf,   // a WRAPPEDTEXT's first line stands 3 above its y (`WRAPPED_LINE_LIFT`)
    widget: { ...column, uivar: uivar(v), text: { ...column.text, caption: '' }, width: L.width, spacing: L.pitch, height: 0 },
  });
  const s = column.text.scale, V = GAME_DETAILS_POPUP_VARS;
  const added: DialogRecord[] = [
    { ...text(root, L.x, L.margin, { scale: 1, opacity: 1 }), childOf: null, hidden: true },   // a TEXT that draws nothing: the panel's node, at full opacity
    ...(black?.widget.type === 'IMAGE' ? [{
      ...frame, name: P.under, x: 0, y: 0, opacity: 1, childOf: root,
      widget: { ...image, uivar: null, image: { ...black.widget.image, size: [L.width, tallest] as [number, number] } },
    }] : []),
    panel(`${root}Bar`, 0, 0, L.width, L.bar, frame.opacity),
    panel(P.body, 0, L.bar, L.width, tallest - L.bar, frame.opacity * 0.67),
    text(`${root}Title`, 10, L.bar, { scale: title.text.scale, opacity: 0.9, caption: title.text.caption }),
    text(`${root}Name`, L.width - 12, L.bar - 3, { scale: 0.85, opacity: 1, right: true, var: V.name }),
    text(`${root}Status`, L.labels, L.status, { scale: s, opacity: 1, color: GAME_DETAILS_POPUP_COLORS.now, var: V.status }),
    columnOf(`${root}Labels`, L.labels, L.firstRow, 0.55, V.labels),
    columnOf(`${root}Values`, L.values, L.firstRow, 0.95, V.values),
    panel(P.settingsRule, L.settingsRule, L.firstRow - 10, 1, tallest, frame.opacity * 0.9),
    text(`${root}MapsHead`, L.maps, L.firstRow, { scale: s, opacity: 0.55, var: V.mapsHead }),
    columnOf(`${root}Maps`, L.maps, L.firstRow + L.pitch, 0.9, V.maps),
    panel(P.mapsRule, L.mapsRule, L.firstRow + L.pitch - 10, 1, tallest, frame.opacity * 0.9),   // as strong as the settings' rule: NOW / NEXT read on their own side of it
    columnOf(`${root}MapsB`, L.mapsB, L.firstRow + L.pitch, 0.9, V.mapsB),
    ...Array.from({ length: GAME_DETAILS_POPUP_MAP_ROWS }, (_, row) =>
      text(`${root}Tag${row}`, L.tagRight, L.firstRow + (row + 1) * L.pitch, { scale: s, opacity: 0.9, right: true, color: GAME_DETAILS_POPUP_COLORS.now, var: V.tag(row) })),
    ...Array.from({ length: GAME_DETAILS_POPUP_MAP_ROWS }, (_, row) =>
      text(`${root}TagB${row}`, L.tagRight, L.firstRow + (row + 1) * L.pitch, { scale: s, opacity: 0.9, right: true, color: GAME_DETAILS_POPUP_COLORS.now, var: V.tagB(row) })),
    // ROOM-BANS: the BANNED section, its node moved under the main block each frame.
    { ...text(P.bans, 0, 0, { scale: 1, opacity: 1 }) },
    { ...panel(`${P.bans}Rule`, L.labels, 0, L.width - 2 * L.labels, 1, frame.opacity * 0.9), childOf: P.bans },
    text(`${P.bans}Head`, L.labels, 4 + L.pitch, { scale: s, opacity: 1, color: GAME_DETAILS_POPUP_COLORS.ban, caption: 'BANNED', childOf: P.bans }),
    columnOf(`${P.bans}Labels`, L.labels, 4 + 2 * L.pitch, 0.55, V.banLabels, P.bans),
    columnOf(`${P.bans}Values`, L.values, 4 + 2 * L.pitch, 0.95, V.banValues, P.bans),
    {
      ...strip, name: GAME_DETAILS_POPUP.hint, x: L.hintRight, y: L.hintY, childOf: null, hidden: true,
      widget: { ...hint, uivar: null, text: { ...hint.text, caption: GAME_DETAILS_POPUP_HINT_CAPTION, rightJustified: true } },
    },
  ];
  return { ...design, controls: [...all, ...added] };
}

/** The original dialog lookup with the panel on the briefing room; every other dialog unchanged. */
export function withGameDetailsPopup(lookup: (name: string) => DialogDesign | null): (name: string) => DialogDesign | null {
  const cache = new WeakMap<DialogDesign, DialogDesign>();
  return (name) => {
    const design = lookup(name);
    if (!design || uiCommandFold(name) !== uiCommandFold(BRIEFING_ROOM)) return design;
    let adapted = cache.get(design);
    if (!adapted) { adapted = gameDetailsPopupDesign(design); cache.set(design, adapted); }
    return adapted;
  };
}

/** A string variable written only when it changes (a write redraws its watchers). */
function put(uiVars: UiVarManager, name: string, value: string): void {
  const v = uiVars.add(name, null, VAR_LONGEVITY);
  if (v.value.type !== 'string' || v.value.value !== value) uiVars.set(v, { type: 'string', value });
}

const nodeOf = (screen: UiScreen, name: string): UiNode | null => findNode(screen.backplane, name) ?? findNode(screen.foreplane, name);

/** A sprite node's height (an IMAGE's quad), when the node is one. */
function sizeSprite(node: UiNode | null, height: number): void {
  if (node?.content?.kind === 'sprite') node.content.sprite.h = Math.max(0, Math.trunc(height));
}

/**
 * Once a frame: the panel shown with `view`'s text, or hidden with none; the hint shown or hidden. With a view, the
 * panel's place and height follow what it holds (`gameDetailsPopupGeometry`): its top, the black and the body, the
 * rules' lengths, the first column's tags beside it (one column: at the panel's right; two: before the rule between
 * them), the second column's rule shown with it, and the BANNED section under the main block or hidden. A screen
 * without the records, nothing.
 */
export function syncGameDetailsPopup(o: { view: GameDetailsPopupView | null; hint: boolean; uiVars: UiVarManager; screen: UiScreen | null }): void {
  if (!o.screen) return;
  const screen = o.screen;
  const root = nodeOf(screen, GAME_DETAILS_POPUP.root), hint = nodeOf(screen, GAME_DETAILS_POPUP.hint);
  if (o.view) {
    const v = o.view, V = GAME_DETAILS_POPUP_VARS, L = GAME_DETAILS_POPUP_LAYOUT, P = GAME_DETAILS_POPUP_PARTS;
    put(o.uiVars, V.name, v.name);
    put(o.uiVars, V.status, v.status);
    put(o.uiVars, V.labels, v.labels);
    put(o.uiVars, V.values, v.values);
    put(o.uiVars, V.mapsHead, v.mapsHead);
    put(o.uiVars, V.maps, v.maps);
    put(o.uiVars, V.mapsB, v.mapsB);
    put(o.uiVars, V.banLabels, v.bans?.labels ?? '');
    put(o.uiVars, V.banValues, v.bans?.values ?? '');
    for (let row = 0; row < GAME_DETAILS_POPUP_MAP_ROWS; row++) {
      put(o.uiVars, V.tag(row), v.tags[row] ?? '');
      put(o.uiVars, V.tagB(row), v.tagsB[row] ?? '');
      const tag = nodeOf(screen, `${GAME_DETAILS_POPUP.root}Tag${row}`);
      if (tag) tag.x = v.twoColumns ? L.tagLeftRight : L.tagRight;
    }
    const g = gameDetailsPopupGeometry(v);
    if (root) root.y = g.y;
    sizeSprite(nodeOf(screen, P.under), g.height);
    sizeSprite(nodeOf(screen, P.body), g.height - L.bar);
    const lastRow = L.firstRow + (v.rows - 1) * L.pitch;
    sizeSprite(nodeOf(screen, P.settingsRule), lastRow + 6 - (L.firstRow - 10));
    const mapsRule = nodeOf(screen, P.mapsRule);
    if (mapsRule) mapsRule.visible = v.twoColumns;
    sizeSprite(mapsRule, lastRow + 6 - (L.firstRow + L.pitch - 10));
    const bans = nodeOf(screen, P.bans);
    if (bans) { bans.visible = v.bans !== null; bans.y = g.banTop; }
  }
  if (root) root.visible = o.view !== null;
  if (hint) hint.visible = o.hint;
}
