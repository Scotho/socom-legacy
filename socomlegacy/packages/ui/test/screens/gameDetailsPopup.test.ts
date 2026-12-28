import { describe, expect, it } from 'vitest';
import { buildDialogScreen } from '../../src/compositor/dialogScreen';
import { findNode } from '../../src/compositor/scene';
import type { DialogDesign, DialogRecord } from '../../src/dialog';
import { UiVarManager } from '../../src/uiVars';
import { PAD } from '../../src/widgets/pad';
import { MAP_TABLE, mapRow } from '@s2u/archive/mapNames';
import { BRIEFING_ROOM, BriefingRoomCommands, gameDetails, MEDIUS_LOBBY_NAME_VAR, type GameListEntry } from '../../src/screens/briefingRoomCommands';
import type { MissionRecord } from '../../src/screens/createGameCommands';
import {
  GAME_DETAILS_POPUP, GAME_DETAILS_POPUP_COLORS, GAME_DETAILS_POPUP_LAYOUT, GAME_DETAILS_POPUP_MAP_COLUMN, GAME_DETAILS_POPUP_MAP_ROWS, GAME_DETAILS_POPUP_NAME_CHARS,
  GAME_DETAILS_POPUP_PARTS, GAME_DETAILS_POPUP_VARS, gameDetailsPopupDesign, gameDetailsPopupGeometry, gameDetailsPopupHeld, gameDetailsPopupHint, gameDetailsPopupView, syncGameDetailsPopup, withGameDetailsPopup,
} from '../../src/screens/gameDetailsPopup';

/**
 * GAME-DETAILS-POPUP (`GAME_DETAILS_POPUP_ADAPTATION`; a browser adaptation, no original; waits on the owner's ruling with
 * LOBBY-ROUND-SCORE): SELECT held over a game in the briefing room's list shows all of its details in a panel drawn
 * with the room's own GAME DETAILS pieces. Synthetic values: the mission table and the dialog here are a test's.
 */

const MISSIONS: MissionRecord[] = [
  { number: 2, name: 'FROSTFIRE', type: 2, multiplayer: true },
  { number: 51, name: 'VIGILANCE', type: 5, multiplayer: true },
  { number: 72, name: 'CROSSROADS', type: 2, multiplayer: true },
];
const stats = (o: { rounds?: number; minutes?: number; spectators?: number; slots?: number; eq?: number; list?: number[] } = {}): string => {
  const b = new Uint8Array(256);
  b[0] = 0x44; b[1] = o.rounds ?? 11; b[2] = o.minutes ?? 6; b[3] = o.spectators ?? 0; b[4] = o.slots ?? 0; b[5] = o.eq ?? 0;
  (o.list ?? [2]).forEach((m, i) => { b[8 + i] = m; });
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
};
const game = (o: Partial<GameListEntry> = {}): GameListEntry => ({
  status: 0, mediusWorldId: 7, playerCount: 12, minPlayers: 2, maxPlayers: 16, gameLevel: 2, playerSkillLevel: 0, rulesSet: 0,
  genericField1: 1, genericField2: 65000, genericField3: 0, securityLevel: 0, worldStatus: 1, gameHostType: 0, gameName: 'Invented Room',
  gameStats: stats(), endOfList: true, ...o,
});
const C = (c: readonly number[]): string => `#C${String.fromCharCode(...c)}`;
const { now, text, ban } = GAME_DETAILS_POPUP_COLORS;

describe('GAME-DETAILS-POPUP: what the panel says of a listed game (a browser adaptation)', () => {
  it('a game in progress: its name, the round, every setting, and the rotation with the map in play and the next', () => {
    const v = gameDetailsPopupView(game({
      worldStatus: 2, round: 5, rulesSet: 1, securityLevel: 1, playerCount: 14, gameStats: stats({ slots: 4, spectators: 2, eq: 4, list: [2, 72, 51] }),
      maps: ['Frostfire', 'Crossroads', 'Vigilance'], mapAt: 1,
    }), MISSIONS);
    expect(v.name).toBe('Invented Room');
    expect(v.status).toBe('IN PROGRESS  ROUND 5 OF 11');
    expect(v.labels).toBe('TYPE\nROUNDS\nROUND TIME\nFRIENDLY FIRE\nEQUIPMENT\nPLAYERS\nSPECTATORS\n');
    // MEDLEY: the rotation's types differ; 12 of 12 players (16 less the 4 spectator slots), 2 of 4 spectators
    expect(v.values).toBe('MEDLEY\n11\n6 MIN\nON\nNO BOMBS\n12 OF 12\n2 OF 4\n');
    expect(v.mapsHead).toBe('MAPS  (3)');
    expect(v.maps).toBe(`${C(text)}FROSTFIRE${C(now)}CROSSROADS${C(text)}VIGILANCE`);
    expect(v.tags).toEqual(['', 'NOW', 'NEXT']);
    expect([v.mapsB, v.tagsB, v.twoColumns, v.bans]).toEqual(['', [], false, null]);
  });

  it('no PASSWORD row (the list\'s PASS column shows the lock); RESPAWN only when on, after FRIENDLY FIRE', () => {
    for (const securityLevel of [0, 1]) expect(gameDetailsPopupView(game({ securityLevel }), MISSIONS).labels).not.toContain('PASSWORD');
    const off = gameDetailsPopupView(game({ rulesSet: 1 }), MISSIONS);
    expect(off.labels).not.toContain('RESPAWN');
    const on = gameDetailsPopupView(game({ rulesSet: 3 }), MISSIONS);
    expect(on.labels).toBe('TYPE\nROUNDS\nROUND TIME\nFRIENDLY FIRE\nRESPAWN\nEQUIPMENT\nPLAYERS\nSPECTATORS\n');
    expect(on.values.split('\n')[4]).toBe('ON');
  });

  it('the status as central lists it (MediusWorldStatus): WorldActive (2) in progress with its round and NOW; WorldStaging (1) waiting', () => {
    const running = gameDetailsPopupView(game({ worldStatus: 2, round: 1, maps: ['Frostfire'], mapAt: 0 }), MISSIONS);
    expect(running.status).toBe('IN PROGRESS  ROUND 1 OF 11');
    expect(running.tags).toEqual(['NOW']);
    const staging = gameDetailsPopupView(game({ worldStatus: 1, gameStats: stats({ list: [2, 72] }), maps: ['Frostfire', 'Crossroads'], mapAt: 0 }), MISSIONS);
    expect(staging.status).toBe('WAITING TO START');
    expect(staging.tags).toEqual(['NEXT', '']);
  });

  it('a game in its lobby: WAITING TO START, the map it plays when it launches marked NEXT, none in gold', () => {
    const v = gameDetailsPopupView(game({ gameStats: stats({ list: [2, 72] }), maps: ['Frostfire', 'Crossroads'], mapAt: 0 }), MISSIONS);
    expect(v.status).toBe('WAITING TO START');
    expect(v.values).toBe('DEMOLITION\n11\n6 MIN\nOFF\nNONE\n12 OF 16\nNONE\n');
    expect(v.maps).toBe(`${C(text)}FROSTFIRE${C(text)}CROSSROADS`);
    expect(v.tags).toEqual(['NEXT', '']);
  });

  it('back in its lobby between maps: NEXT on the map the rotation is at, no NOW; a one-map game and a server that sends no cursor, no mark', () => {
    const between = gameDetailsPopupView(game({ gameStats: stats({ list: [2, 72, 51] }), maps: ['Frostfire', 'Crossroads', 'Vigilance'], mapAt: 1 }), MISSIONS);
    expect(between.status).toBe('WAITING TO START');
    expect(between.tags).toEqual(['', 'NEXT', '']);
    expect(between.maps).not.toContain(C(now));
    expect(gameDetailsPopupView(game({ maps: ['Frostfire'], mapAt: 0 }), MISSIONS).tags).toEqual(['']);
    expect(gameDetailsPopupView(game({ gameStats: stats({ list: [2, 72] }), maps: ['Frostfire', 'Crossroads'] }), MISSIONS).tags).toEqual(['', '']);
  });

  it('the next of the last map is the first; a one-map game has no NEXT; in progress before its first round, no round', () => {
    const last = gameDetailsPopupView(game({ worldStatus: 2, gameStats: stats({ list: [2, 72, 51] }), maps: ['A', 'B', 'C'], mapAt: 2 }), MISSIONS);
    expect(last.tags).toEqual(['NEXT', '', 'NOW']);
    expect(last.status).toBe('IN PROGRESS');
    const one = gameDetailsPopupView(game({ worldStatus: 2, round: 2, maps: ['Frostfire'], mapAt: 0 }), MISSIONS);
    expect(one.tags).toEqual(['NOW']);
  });

  it('a round count of 0 (the server\'s own length): ROUND n alone, ROUNDS --', () => {
    const v = gameDetailsPopupView(game({ worldStatus: 2, round: 3, gameStats: stats({ rounds: 0 }), maps: ['Frostfire'], mapAt: 0 }), MISSIONS);
    expect(v.status).toBe('IN PROGRESS  ROUND 3');
    expect(v.values.split('\n')[1]).toBe('--');
  });

  it('an older server (no maps): the play list\'s names from the mission table, MP<n> for one it does not hold, no marks', () => {
    const v = gameDetailsPopupView(game({ worldStatus: 2, gameStats: stats({ list: [2, 99] }), mapAt: 0 }), MISSIONS);
    expect(v.maps).toBe(`${C(text)}FROSTFIRE${C(text)}MP99`);
    expect(v.tags).toEqual(['', '']);
    expect(v.values.split('\n')[0]).toBe('UNKNOWN');   // a play list the table does not hold: GAME DETAILS' UNAVAILABLE
  });

  it(`every map shows: one column up to ${GAME_DETAILS_POPUP_MAP_COLUMN}, two past it (the first the longer), the 32 a play list holds`, () => {
    const rotation = (n: number) => Array.from({ length: n }, (_, i) => `M${i + 1}`);
    const shown = (col: string) => col.split('#C').slice(1).map((l) => l.slice(3));
    const ten = gameDetailsPopupView(game({ worldStatus: 2, gameStats: stats({ list: Array(10).fill(2) }), maps: rotation(10), mapAt: 9 }), MISSIONS);
    expect([shown(ten.maps), ten.mapsB, ten.twoColumns, ten.mapsHead]).toEqual([rotation(10), '', false, 'MAPS  (10)']);
    expect(ten.tags).toEqual(['NEXT', '', '', '', '', '', '', '', '', 'NOW']);   // the next of the last is the first
    const twelve = gameDetailsPopupView(game({ worldStatus: 2, gameStats: stats({ list: Array(12).fill(2) }), maps: rotation(12), mapAt: 6 }), MISSIONS);
    expect(twelve.twoColumns).toBe(true);
    expect([shown(twelve.maps), shown(twelve.mapsB)]).toEqual([rotation(6), rotation(12).slice(6)]);
    expect([twelve.tags, twelve.tagsB]).toEqual([['', '', '', '', '', ''], ['NOW', 'NEXT', '', '', '', '']]);
    expect(twelve.mapsB).toContain(`${C(now)}M7`);
    expect(twelve.rows).toBe(7);   // the settings' seven; MAPS and six beside them
    const most = gameDetailsPopupView(game({ gameStats: stats({ list: Array(32).fill(2) }), maps: rotation(32), mapAt: 31 }), MISSIONS);
    expect([shown(most.maps).length, shown(most.mapsB).length]).toEqual([GAME_DETAILS_POPUP_MAP_ROWS, GAME_DETAILS_POPUP_MAP_ROWS]);
    expect(most.tagsB.at(-1)).toBe('NEXT');
    expect(most.rows).toBe(1 + GAME_DETAILS_POPUP_MAP_ROWS);
    expect([...most.maps, ...most.mapsB].join('')).not.toContain('MORE');
  });

  it('ROOM-BANS: a CUSTOM game says CUSTOM; a limit under 9 shows GRENADES in the ban colour; BANNED names them a line a kind', () => {
    const lines = (items: readonly number[]) => [
      { title: 'RIFLES', names: items.filter((id) => id >= 60).map((id) => `R${id}`) },
      { title: 'SMGS', names: items.filter((id) => id < 60).map((id) => `S${id}`) },
    ].filter((l) => l.names.length > 0);
    const v = gameDetailsPopupView(game({ bans: { items: [31, 60, 64], grenades: 6 } }), MISSIONS, undefined, lines);
    expect(v.labels).toBe('TYPE\nROUNDS\nROUND TIME\nFRIENDLY FIRE\nEQUIPMENT\nGRENADES\nPLAYERS\nSPECTATORS\n');
    // GRENADES' value alone in the ban colour: its #C ends the line before it, and the grey's ends it
    expect(v.values).toBe(`DEMOLITION\n11\n6 MIN\nOFF\nCUSTOM${C(ban)}6 MAX${C(text)}12 OF 16\nNONE\n`);
    expect(v.bans).toEqual({ labels: 'RIFLES\nSMGS\n', values: 'R60,  R64\nS31\n', rows: 2 });
    const nine = gameDetailsPopupView(game({ bans: { items: [60], grenades: 9 } }), MISSIONS, undefined, lines);
    expect(nine.labels).not.toContain('GRENADES');
    expect(nine.values).toBe('DEMOLITION\n11\n6 MIN\nOFF\nCUSTOM\n12 OF 16\nNONE\n');
    const limitOnly = gameDetailsPopupView(game({ bans: { items: [], grenades: 3 } }), MISSIONS, undefined, lines);
    expect([limitOnly.values.includes('CUSTOM'), limitOnly.values.includes('3 MAX'), limitOnly.bans]).toEqual([true, true, null]);
    expect(gameDetailsPopupView(game({ bans: { items: [], grenades: 9 } }), MISSIONS).values).toContain('\nNONE\n');   // nothing set: no limits
  });

  it('ROOM-BANS: six names a line, the title on the first; without the page\'s names, each id under ITEMS; past the frame, +n MORE', () => {
    const many = Array.from({ length: 8 }, (_, i) => 60 + i);
    const v = gameDetailsPopupView(game({ bans: { items: many, grenades: 9 } }), MISSIONS, undefined, (items) => [{ title: 'RIFLES', names: items.map(String) }]);
    expect(v.bans).toEqual({ labels: 'RIFLES\n \n', values: '60,  61,  62,  63,  64,  65\n66,  67\n', rows: 2 });
    expect(gameDetailsPopupView(game({ bans: { items: [60, 64], grenades: 9 } }), MISSIONS).bans).toEqual({ labels: 'ITEMS\n', values: '#60,  #64\n', rows: 1 });
    // the tallest main block (32 maps) and every item a line of its own: the lines the frame holds, the last "+n MORE"
    const all = Array.from({ length: 45 }, (_, i) => i + 1);
    const tall = gameDetailsPopupView(game({ gameStats: stats({ list: Array(32).fill(2) }), maps: Array(32).fill('M'), bans: { items: all, grenades: 9 } }), MISSIONS, undefined,
      (items) => items.map((id) => ({ title: `K${id}`, names: [String(id)] })));
    const g = gameDetailsPopupGeometry(tall);
    expect(g.y).toBeGreaterThanOrEqual(GAME_DETAILS_POPUP_LAYOUT.margin);
    expect(g.y + g.height).toBeLessThanOrEqual(GAME_DETAILS_POPUP_LAYOUT.frameHeight - GAME_DETAILS_POPUP_LAYOUT.margin);
    const rows = tall.bans!.values.split('\n').slice(0, -1);
    expect(rows.at(-1)).toBe(`+${45 - (rows.length - 1)} MORE`);
  });

  it('the panel is as tall as what it holds, centred down the frame; the BANNED section under the main block', () => {
    const L = GAME_DETAILS_POPUP_LAYOUT;
    const plain = gameDetailsPopupGeometry({ rows: 7, bans: null });
    expect(plain.height).toBe(L.firstRow + 6 * L.pitch + L.bottom);
    expect(plain.y).toBe(Math.round((L.frameHeight - plain.height) / 2));
    const banned = gameDetailsPopupGeometry({ rows: 7, bans: { labels: '', values: '', rows: 3 } });
    expect(banned.banTop).toBe(L.firstRow + 6 * L.pitch + L.banGap);
    expect(banned.height).toBe(banned.banTop + 4 + 4 * L.pitch + L.bottom);   // BANNED and three lines
  });

  it(`a name past ${GAME_DETAILS_POPUP_NAME_CHARS} characters is cut to fit the bar, with "..."; the room's suffix never shown`, () => {
    expect(gameDetailsPopupView(game({ gameName: 'W'.repeat(GAME_DETAILS_POPUP_NAME_CHARS) }), MISSIONS).name).toBe('W'.repeat(GAME_DETAILS_POPUP_NAME_CHARS));
    expect(gameDetailsPopupView(game({ gameName: 'W'.repeat(40) }), MISSIONS).name).toBe(`${'W'.repeat(GAME_DETAILS_POPUP_NAME_CHARS - 1)}...`);
    expect(gameDetailsPopupView(game({ gameName: 'Night Ops$~US CENTRAL' }), MISSIONS).name).toBe('Night Ops');
  });

  it('every label and value is one line: a value never wraps or adds a row', () => {
    const v = gameDetailsPopupView(game({ worldStatus: 2, round: 5, rulesSet: 3, securityLevel: 1, gameStats: stats({ slots: 8, eq: 2, list: [72] }), maps: ['Crossroads'], mapAt: 0 }), MISSIONS);
    expect(v.labels.split('\n')).toHaveLength(9);   // eight rows (RESPAWN on), each ended
    expect(v.values.split('\n')).toHaveLength(9);
    expect(v.values).toContain('SHOTGUNS ONLY\n');
  });
});

/** A minimal briefing room design: the three GAME DETAILS records the popup copies, and a bottom strip's InfoTextC. */
function roomDesign(): DialogDesign {
  const image = (name: string, x: number, y: number, opacity: number, childOf: string | null, size: [number, number]): DialogRecord => ({
    name, type: 'IMAGE', x, y, opacity, childOf, widget: { type: 'IMAGE', uivar: null, image: { filename: 'backsolid.tif', size, pulse: null } },
  } as DialogRecord);
  const textRecord = (name: string, x: number, y: number, childOf: string | null, caption: string, scale = 1): DialogRecord => ({
    name, type: 'TEXT', x, y, opacity: 1, childOf,
    widget: { type: 'TEXT', uivar: null, text: { caption, scale, font: null, hcentered: false, rightJustified: false, color: [128, 128, 128] } },
  } as DialogRecord);
  const black: DialogRecord = {
    name: 'Progress_back', type: 'IMAGE', x: 0, y: 0, opacity: 0.9, childOf: null,
    widget: { type: 'IMAGE', uivar: null, image: { filename: 'LittleBlack.tif', size: [260, 19], pulse: null } },
  } as DialogRecord;
  const wrapped: DialogRecord = {
    name: 'GameInfoText', type: 'WRAPPEDTEXT', x: 10, y: 44, opacity: 1, childOf: 'GameInfoBackground',
    widget: {
      type: 'WRAPPEDTEXT', uivar: { name: 'GAME_INFO_DETAILS', value: null, longevity: 1 },
      text: { caption: 'x', scale: 0.7, font: null, hcentered: false, rightJustified: false, color: [128, 128, 128] },
      width: 200, spacing: 13, height: 104, downArrow: null, upArrow: null, autoScroll: false, displayOneLine: false, displayableLines: null,
    },
  } as DialogRecord;
  return {
    libraries: [], usesMemcard: false, font: null, fontLib: true, background: null, bindings: [], scripts: [], models: [], dropped: [], objects: [],
    controls: [
      textRecord('InfoTextC', 360, 428, null, '\xbd TEXT CHAT', 0.95),
      image('GameInfoWindow', 16, 265, 0.7, null, [123, 24]), image('GameInfoBackground', 0, 0, 0.4, 'GameInfoWindow', [125, 130]),
      textRecord('GameDetailsHeader', 10, 26, 'GameInfoWindow', '_344_GameDetails_MSG'), wrapped, black,
    ],
  };
}

describe('GAME-DETAILS-POPUP: the panel\'s records on the briefing room (a browser adaptation)', () => {
  it('adds the panel and the hint, both hidden, after every record of the disc\'s, which stay as they are', () => {
    const d = roomDesign();
    const p = gameDetailsPopupDesign(d);
    expect(p.controls.slice(0, d.controls.length)).toEqual(d.controls);
    const added = p.controls.slice(d.controls.length);
    expect(added.filter((r) => r.hidden).map((r) => r.name)).toEqual([GAME_DETAILS_POPUP.root, GAME_DETAILS_POPUP.hint]);
    expect(added.filter((r) => r.name !== GAME_DETAILS_POPUP.root && r.name !== GAME_DETAILS_POPUP.hint).every((r) => r.childOf !== null)).toBe(true);
    expect(added.every((r) => r.widget.type === 'IMAGE' || r.widget.type === 'TEXT' || r.widget.type === 'WRAPPEDTEXT')).toBe(true);   // nothing focusable
    expect(gameDetailsPopupDesign(p)).toBe(p);   // idempotent
  });

  it('solid: the room\'s own black (Progress_back\'s LittleBlack.tif) at full opacity under the bar and the body, the panel\'s size', () => {
    const p = gameDetailsPopupDesign(roomDesign());
    const names = p.controls.map((r) => r.name);
    const under = p.controls.find((r) => r.name === `${GAME_DETAILS_POPUP.root}Under`)!;
    expect(under).toBeDefined();
    expect(under.widget.type === 'IMAGE' && under.widget.image).toEqual({ filename: 'LittleBlack.tif', size: [GAME_DETAILS_POPUP_LAYOUT.width, GAME_DETAILS_POPUP_LAYOUT.frameHeight - 2 * GAME_DETAILS_POPUP_LAYOUT.margin], pulse: null });   // the tallest; the sync sizes it
    expect([under.x, under.y, under.opacity, under.childOf]).toEqual([0, 0, 1, GAME_DETAILS_POPUP.root]);
    expect(names.indexOf(under.name)).toBeLessThan(names.indexOf(`${GAME_DETAILS_POPUP.root}Bar`));   // drawn first: under the rest
    const bare = roomDesign(); bare.controls = bare.controls.filter((r) => r.name !== 'Progress_back');
    expect(gameDetailsPopupDesign(bare).controls.some((r) => r.name === under.name)).toBe(false);   // no black on the screen: none
  });

  it('a design without GAME DETAILS\' records is left alone; only the briefing room is wrapped', () => {
    const bare = { ...roomDesign(), controls: [] };
    expect(gameDetailsPopupDesign(bare)).toBe(bare);
    const lookup = withGameDetailsPopup((name) => (name === 'dlgOther.rdr' || name === BRIEFING_ROOM ? roomDesign() : null));
    expect(lookup('dlgOther.rdr')!.controls).toHaveLength(roomDesign().controls.length);
    expect(lookup(BRIEFING_ROOM)!.controls.length).toBeGreaterThan(roomDesign().controls.length);
    expect(lookup('dlgMissing.rdr')).toBeNull();
  });

  it('the sync writes the view\'s variables and shows the panel and the hint; null hides it', () => {
    const screen = buildDialogScreen(gameDetailsPopupDesign(roomDesign()));
    const uiVars = new UiVarManager();
    const root = findNode(screen.backplane, GAME_DETAILS_POPUP.root)!, hint = findNode(screen.backplane, GAME_DETAILS_POPUP.hint)!;
    expect([root.visible, hint.visible]).toEqual([false, false]);
    const view = gameDetailsPopupView(game({ worldStatus: 2, round: 5, maps: ['Frostfire', 'Vigilance'], mapAt: 0, gameStats: stats({ list: [2, 51] }) }), MISSIONS);
    syncGameDetailsPopup({ view, hint: true, uiVars, screen });
    expect([root.visible, hint.visible]).toEqual([true, true]);
    const read = (n: string) => { const v = uiVars.find(n)?.value; return v?.type === 'string' ? v.value : null; };
    expect(read(GAME_DETAILS_POPUP_VARS.status)).toBe('IN PROGRESS  ROUND 5 OF 11');
    expect(read(GAME_DETAILS_POPUP_VARS.values)).toBe(view.values);
    expect([0, 1, 2].map((i) => read(GAME_DETAILS_POPUP_VARS.tag(i)))).toEqual(['NOW', 'NEXT', '']);
    // the panel's place and size follow the view: its top, the black's and the body's height, no second column's rule, no BANNED
    const g = gameDetailsPopupGeometry(view), P = GAME_DETAILS_POPUP_PARTS, L = GAME_DETAILS_POPUP_LAYOUT;
    const h = (n: string) => { const c = findNode(screen.backplane, n)!.content; return c?.kind === 'sprite' ? c.sprite.h : null; };
    expect([root.y, h(P.under), h(P.body)]).toEqual([g.y, g.height, g.height - L.bar]);
    expect([findNode(screen.backplane, P.mapsRule)!.visible, findNode(screen.backplane, P.bans)!.visible]).toEqual([false, false]);
    expect(findNode(screen.backplane, `${GAME_DETAILS_POPUP.root}Tag0`)!.x).toBe(L.tagRight);
    // twelve maps and bans: two columns, the first's tags before the rule between them, the BANNED section shown under the block
    const big = gameDetailsPopupView(game({ worldStatus: 2, gameStats: stats({ list: Array(12).fill(2) }), maps: Array(12).fill('M'), mapAt: 0, bans: { items: [60], grenades: 6 } }), MISSIONS);
    syncGameDetailsPopup({ view: big, hint: true, uiVars, screen });
    const gb = gameDetailsPopupGeometry(big), bans = findNode(screen.backplane, P.bans)!;
    expect([findNode(screen.backplane, P.mapsRule)!.visible, bans.visible, bans.y, h(P.under)]).toEqual([true, true, gb.banTop, gb.height]);
    expect(findNode(screen.backplane, `${GAME_DETAILS_POPUP.root}Tag0`)!.x).toBe(L.tagLeftRight);
    expect(read(GAME_DETAILS_POPUP_VARS.banValues)).toBe('#60\n');
    syncGameDetailsPopup({ view: null, hint: false, uiVars, screen });
    expect([root.visible, hint.visible]).toEqual([false, false]);
    syncGameDetailsPopup({ view: null, hint: false, uiVars, screen: null });   // no screen: nothing to do
  });
});

describe('GAME-DETAILS-POPUP: when it opens', () => {
  const held = { dialog: BRIEFING_ROOM, focused: 'GAMELIST', select: PAD.DOWN, popupShown: false, keyboard: false };
  it('SELECT just pressed or held, on the briefing room\'s game list, nothing over it', () => {
    expect(gameDetailsPopupHeld(held)).toBe(true);
    expect(gameDetailsPopupHeld({ ...held, select: PAD.FALLING })).toBe(true);
    expect(gameDetailsPopupHeld({ ...held, dialog: 'dlgmpbriefingroom.RDR' })).toBe(true);
  });
  it('the hint: wherever SELECT would open it, held or not', () => {
    const { select: _select, ...here } = held;
    expect(gameDetailsPopupHint(here)).toBe(true);
    for (const o of [{ focused: 'PLAYERLIST' }, { dialog: 'dlgGameLobby.rdr' }, { popupShown: true }, { keyboard: true }]) {
      expect(gameDetailsPopupHint({ ...here, ...o }), JSON.stringify(o)).toBe(false);
    }
  });
  it('not on release or up, on another control or dialog, under a popup or with the keyboard open', () => {
    for (const o of [{ select: PAD.RISING }, { select: PAD.UP }, { focused: 'PLAYERLIST' }, { focused: null }, { dialog: 'dlgGameLobby.rdr' },
      { dialog: null }, { popupShown: true }, { keyboard: true }]) expect(gameDetailsPopupHeld({ ...held, ...o }), JSON.stringify(o)).toBe(false);
  });
});

describe('GAME-DETAILS-POPUP: the game under the cursor', () => {
  it('the game GAME DETAILS last showed, as the list now holds it; none before one, or for a name the list does not hold', () => {
    const uiVars = new UiVarManager();
    const rooms = [{ status: 0, mediusWorldId: 1, playerCount: 0, maxPlayers: 64, securityLevel: 0, genericField1: 0, lobbyName: 'Alpha', endOfList: true }];   // held records, as the room list keeps them
    const c = new BriefingRoomCommands({ uiVars, valves: () => ({ acquire() {}, set() {} }) as never, rooms: () => rooms, missions: () => MISSIONS });
    uiVars.set(uiVars.add(MEDIUS_LOBBY_NAME_VAR, null, 2), { type: 'string', value: 'Alpha' });
    c.gameListReply([game({ gameName: 'One', round: 2, worldStatus: 2 }), game({ gameName: 'Two' })]);
    expect(c.focusedGame()).toBeNull();
    c.GetGameInfo({ anim: 'x', sequence: 'NA', nodeIndex: 0, node: null, opcodeByte: 0, fn: 'GetGameInfo', arg: 'One', loc: 0, bytes: new Uint8Array(0x10) }, undefined as never, undefined);
    expect(c.focusedGame()?.gameName).toBe('One');
    c.gameListReply([game({ gameName: 'One', round: 3, worldStatus: 2 })]);   // a refresh: the entry as the list now holds it
    expect(c.focusedGame()?.round).toBe(3);
    c.GetGameInfo({ anim: 'x', sequence: 'NA', nodeIndex: 0, node: null, opcodeByte: 0, fn: 'GetGameInfo', arg: 'Gone', loc: 0, bytes: new Uint8Array(0x10) }, undefined as never, undefined);
    expect(c.focusedGame()).toBeNull();   // a name the room's list does not hold
  });

  it('none in another room until the cursor there names one, even where that room lists a game of the same name', () => {
    const uiVars = new UiVarManager();
    const rooms = ['Alpha', 'Bravo'].map((lobbyName, i) => ({ status: 0, mediusWorldId: i + 1, playerCount: 0, maxPlayers: 64, securityLevel: 0, genericField1: 0, lobbyName, endOfList: i === 1 }));
    const c = new BriefingRoomCommands({ uiVars, valves: () => ({ acquire() {}, set() {} }) as never, rooms: () => rooms, missions: () => MISSIONS });
    const lobby = uiVars.add(MEDIUS_LOBBY_NAME_VAR, null, 2);
    const info = (arg: string) => c.GetGameInfo({ anim: 'x', sequence: 'NA', nodeIndex: 0, node: null, opcodeByte: 0, fn: 'GetGameInfo', arg, loc: 0, bytes: new Uint8Array(0x10) }, undefined as never, undefined);
    uiVars.set(lobby, { type: 'string', value: 'Alpha' });
    c.gameListReply([game({ gameName: 'One', round: 2, worldStatus: 2 })]);
    info('One');
    expect(c.focusedGame()?.round).toBe(2);
    uiVars.set(lobby, { type: 'string', value: 'Bravo' });
    c.gameListReply([game({ gameName: 'One', mediusWorldId: 9 })]);
    expect(c.focusedGame()).toBeNull();   // Bravo's "One" is not the game the cursor was on
    info('One');
    expect(c.focusedGame()?.mediusWorldId).toBe(9);
  });
});

// The owner, 2026-12-20: "Keep original text" -- GAME DETAILS adds no rank cue to any map: the heading and each row as at
// b16d48870a; the fan map keeps only its own credited name.
it('a mixed playlist reads as the original: no asterisk, no UNRANKED heading, NOW and NEXT unchanged', () => {
  const entry = game({ gameLevel: 72, worldStatus: 2, gameStats: stats({ list: [9, 72] }),
    maps: ['Bitter Jungle', 'Frostroads'], variants: [1], mapAt: 1 });
  const view = gameDetailsPopupView(entry, MISSIONS);
  expect(view.mapsHead).toBe('MAPS  (2)');
  expect(view.maps).not.toContain('*');
  expect(view.maps).toContain('BITTER JUNGLE');
  expect(view.maps).toContain('FROSTROADS');
  expect(view.tags).toEqual(['NEXT', 'NOW']);
});

it.each(MAP_TABLE.map((m) => m.level))('MP%i in GAME DETAILS: no rank cue in its text or its maps list', (n) => {
  const missions = [...MISSIONS.filter((m) => m.number !== n), { number: n, name: mapRow(n)!.name, type: mapRow(n)!.type, multiplayer: true }];
  const entry = game({ gameLevel: n, gameStats: stats({ list: [n] }), maps: [mapRow(n)!.title], mapAt: 0 });
  expect(gameDetails(entry, missions).mission?.text).not.toContain('UNRANKED');
  const view = gameDetailsPopupView(entry, missions);
  expect(view.mapsHead).toBe('MAPS');
  expect(view.maps).not.toMatch(/\*|UNRANKED/);
});

it('uses a compact Christmas caption when the rotation spans two columns', () => {
  const maps = Array(12).fill('Crossroads') as string[];
  maps[10] = 'Frostroads';
  const view = gameDetailsPopupView(game({ gameLevel: 72, worldStatus: 2, gameStats: stats({ list: Array(12).fill(72) }),
    maps, variants: [10], mapAt: 10 }), MISSIONS);
  expect(view.mapsB).toContain(`${C(now)}FROSTROADS${C(text)}`);
  expect(view.mapsHead).not.toContain('UNRANKED');
  expect(view.tagsB[4]).toBe('NOW');
});

it('keeps ranked Day names in the original GAME DETAILS and credits the ranked event', () => {
  const day = { number: 5, name: 'ABANDONED', type: 5, multiplayer: true };
  const details = (n: number) => gameDetails(game({
    gameLevel: n, gameStats: stats({ list: [n] }), variants: [0], mapAt: 0,
  }), [...MISSIONS, day]).mission;
  expect(details(5)?.mapName).toBe('ABANDONED');
  expect(details(5)?.text).not.toContain('UNRANKED');
  expect(details(72)?.mapName).toBe('FROSTROADS');
  expect(details(72)?.text).not.toContain('UNRANKED');
});
