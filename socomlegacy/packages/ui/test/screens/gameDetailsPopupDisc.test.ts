import { beforeAll, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseRdr, Zar } from '@s2u/archive';
import { MAP_VARIANTS, mapDisplayName, mapVariantLabel } from '@s2u/archive/mapNames';
import { FsAssetSource } from '@s2u/archive/node';
import { FONTS_RDR, loadLocService } from '@s2u/scene';
import { buildDialogScreen, composeScreen, loadDialog, readTextFaces } from '../../src/index';
import { UiVarManager } from '../../src/uiVars';
import { findNode } from '../../src/compositor/scene';
import { measureText } from '../../src/text/layout';
import { engineCodes } from '../../src/text/codes';
import { BRIEFING_ROOM, type GameListEntry } from '../../src/screens/briefingRoomCommands';
import {
  GAME_DETAILS_POPUP, GAME_DETAILS_POPUP_LAYOUT, GAME_DETAILS_POPUP_MAP_ROWS, GAME_DETAILS_POPUP_PARTS, gameDetailsPopupDesign,
  gameDetailsPopupGeometry, gameDetailsPopupView, syncGameDetailsPopup, type GameDetailsPopupView,
} from '../../src/screens/gameDetailsPopup';

/**
 * GAME-DETAILS-POPUP over the disc's own briefing room (`dlgMPBriefingRoom.rdr`, RUN/UI/READERC.ZAR) and its font
 * (`font_text_01`, FONTS_RDR): the panel's worst cases -- the widest map label of every map and Day / Night variant,
 * the widest values, a cut name of the widest letter -- composed by the compositor, every glyph inside the panel and no
 * column into the next; the hint clear of the strip's R1 TEXT CHAT and of a long player name. A layout check of a
 * browser adaptation, not a parity claim. The disc resolves through `SOCOM_DISC`, else `SOCOM_PC_ROOT/game/disc`; with
 * neither every test skips.
 */
const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => d !== undefined && existsSync(resolve(d, FONTS_RDR.archive))) ?? null;
const read = (p: string): Uint8Array => new Uint8Array(readFileSync(resolve(DISC ?? '', p)));

type Box = { x0: number; y0: number; x1: number; y1: number };

describe.skipIf(DISC === null)(`GAME-DETAILS-POPUP on the disc's briefing room${DISC === null ? ' (no SOCOM_DISC / SOCOM_PC_ROOT)' : ''}`, () => {
  // Read in a hook, not at the describe level: vitest runs a skipped describe's factory to collect it (BL-7).
  let faces: ReturnType<typeof readTextFaces>;
  let text01: ReturnType<typeof readTextFaces>[number];
  let design: ReturnType<typeof gameDetailsPopupDesign>;
  beforeAll(() => {
    const fz = Zar.parse(read(FONTS_RDR.archive));
    faces = readTextFaces(parseRdr(fz.data(fz.find(FONTS_RDR.member)!)));
    text01 = faces.find((f) => f.name === 'font_text_01')!;
    const z = Zar.parse(read('RUN/UI/READERC.ZAR'));
    design = gameDetailsPopupDesign(loadDialog(parseRdr(z.data(z.find(BRIEFING_ROOM)!))));
  });
  const width = (s: string, scale: number): number => measureText(text01, engineCodes(s), scale).width;

  /** Every public map label, plain and each variant's, widest first. */
  const labels = (): string[] => {
    const all = new Set<string>();
    for (let n = 1; n < 100; n++) { const d = mapDisplayName(n); if (!/^MP\d+$/i.test(d) && !/unknown/i.test(d)) all.add(d); }
    for (const v of MAP_VARIANTS) all.add(mapVariantLabel(`MP${v.level}`, v.variant));
    return [...all].sort((a, b) => width(b.toUpperCase(), 0.7) - width(a.toUpperCase(), 0.7));
  };

  /** The panel composed for `view` (the sync's variables, place and sizes) and shown; each named record's glyph box (shadows included). */
  const composed = async (view: GameDetailsPopupView) => {
    const { service } = await loadLocService(new FsAssetSource(DISC ?? ''), 'RUN/MP2.ZDB');   // the captions: the title is UIMnLOC 344
    const uiVars = new UiVarManager();
    const vars = (n: string): string | null => { const v = uiVars.find(n)?.value; return v?.type === 'string' ? v.value : null; };
    const build = () => buildDialogScreen(design, { dialog: BRIEFING_ROOM, face: (n) => faces.find((f) => f.name === n) ?? null, captions: service, uiVarString: vars });
    syncGameDetailsPopup({ view, hint: true, uiVars, screen: build() });   // the variables written: build again so the records print them
    const screen = build();
    syncGameDetailsPopup({ view, hint: true, uiVars, screen });
    const items = composeScreen(screen);
    const box = (node: string): Box | null => {
      const q = items.flatMap((i) => (i.kind === 'glyphs' && i.node === node ? i.quads : []));
      return q.length ? { x0: Math.min(...q.map((g) => g.left)), y0: Math.min(...q.map((g) => g.top)), x1: Math.max(...q.map((g) => g.right)), y1: Math.max(...q.map((g) => g.bottom)) } : null;
    };
    const popup = items.flatMap((i) => (i.kind === 'glyphs' && i.node.startsWith(GAME_DETAILS_POPUP.root) && i.node !== GAME_DETAILS_POPUP.hint ? i.quads.map((q) => ({ ...q, node: i.node })) : []));
    const sprite = (node: string) => items.find((i) => i.kind === 'sprite' && i.node === node);
    return { box, popup, sprite };
  };

  /** The worst panel: a cut name of W, the widest values, RESPAWN and GRENADES, 32 maps of the widest labels, NEXT on every row, a long BANNED list. */
  const worst = (): GameDetailsPopupView => {
    const widest = labels();
    const maps = Array.from({ length: 2 * GAME_DETAILS_POPUP_MAP_ROWS }, (_, i) => widest[i % 2]!);   // both columns the widest
    const b = new Uint8Array(256); b[0] = 0x44; b[1] = 11; b[2] = 10; b[4] = 8; b[5] = 2; maps.forEach((_, i) => { b[8 + i] = 2; });
    const e: GameListEntry = {
      status: 0, mediusWorldId: 7, playerCount: 16, minPlayers: 2, maxPlayers: 16, gameLevel: 2, playerSkillLevel: 0, rulesSet: 3, genericField1: 1,
      genericField2: 65000, genericField3: 0, securityLevel: 1, worldStatus: 2, gameHostType: 0, gameName: 'W'.repeat(40),
      gameStats: [...b].map((x) => x.toString(16).padStart(2, '0')).join(''), endOfList: true, round: 11, maps, mapAt: 0,
      bans: { items: Array.from({ length: 45 }, (_, i) => i + 1), grenades: 3 },
    };
    // the widest kind title and six wide item names a line
    const v = gameDetailsPopupView(e, [{ number: 2, name: 'SUPPRESSION', type: 5, multiplayer: true }], undefined,
      (items) => [{ title: 'MACHINE GUNS', names: items.map(() => 'SA-80 A2 W') }]);
    return { ...v, tags: v.tags.map(() => 'NEXT'), tagsB: v.tagsB.map(() => 'NEXT') };   // the wider tag on every row
  };

  it('every glyph of the panel inside it; the bar\'s title and name apart; each column clear of the next', async () => {
    const L = GAME_DETAILS_POPUP_LAYOUT, view = worst(), g = gameDetailsPopupGeometry(view);
    const { box, popup } = await composed(view);
    expect(popup.length).toBeGreaterThan(0);
    for (const q of popup) {
      expect(q.left, `${q.node} ${String.fromCharCode(q.code)}`).toBeGreaterThanOrEqual(L.x);
      expect(q.right, `${q.node} ${String.fromCharCode(q.code)}`).toBeLessThanOrEqual(L.x + L.width);
      expect(q.top, q.node).toBeGreaterThanOrEqual(g.y);
      expect(q.bottom, q.node).toBeLessThanOrEqual(g.y + g.height);
    }
    expect(g.y + g.height).toBeLessThanOrEqual(L.frameHeight - L.margin);
    const r = GAME_DETAILS_POPUP.root, P = GAME_DETAILS_POPUP_PARTS;
    const title = box(`${r}Title`)!, name = box(`${r}Name`)!, labelsBox = box(`${r}Labels`)!, values = box(`${r}Values`)!, maps = box(`${r}Maps`)!, mapsB = box(`${r}MapsB`)!;
    const tags = Array.from({ length: GAME_DETAILS_POPUP_MAP_ROWS }, (_, i) => box(`${r}Tag${i}`)!);
    const tagsB = Array.from({ length: GAME_DETAILS_POPUP_MAP_ROWS }, (_, i) => box(`${r}TagB${i}`)!);
    expect(name.x0 - title.x1).toBeGreaterThanOrEqual(8);
    expect(values.x0 - labelsBox.x1).toBeGreaterThanOrEqual(8);
    expect(L.x + L.settingsRule - values.x1, 'values to the rule').toBeGreaterThanOrEqual(4);
    expect(maps.x0 - (L.x + L.settingsRule)).toBeGreaterThanOrEqual(8);
    expect(Math.min(...tags.map((t) => t.x0)) - maps.x1, 'first column to its tags').toBeGreaterThanOrEqual(6);
    expect(L.x + L.mapsRule - Math.max(...tags.map((t) => t.x1)), 'first tags to the rule').toBeGreaterThanOrEqual(4);
    expect(mapsB.x0 - (L.x + L.mapsRule)).toBeGreaterThanOrEqual(8);
    expect(Math.min(...tagsB.map((t) => t.x0)) - mapsB.x1, 'second column to its tags').toBeGreaterThanOrEqual(6);
    // ROOM-BANS: the BANNED section under the block, its titles clear of the names
    const banLabels = box(`${P.bans}Labels`)!, banValues = box(`${P.bans}Values`)!, head = box(`${P.bans}Head`)!;
    expect(head.y0).toBeGreaterThanOrEqual(Math.max(labelsBox.y1, maps.y1));
    expect(banValues.x0 - banLabels.x1).toBeGreaterThanOrEqual(8);
  });

  it('solid: the black underlay drawn at full opacity over the whole panel, before the bar and the body', async () => {
    const L = GAME_DETAILS_POPUP_LAYOUT, r = GAME_DETAILS_POPUP.root, view = worst(), g = gameDetailsPopupGeometry(view);
    const { sprite } = await composed(view);
    const under = sprite(`${r}Under`);
    expect(under?.kind === 'sprite' && [under.texture, under.x0, under.y0, under.x1, under.y1, under.rgba[3]]).toEqual(['LittleBlack.tif', L.x, g.y, L.x + L.width, g.y + g.height, 128]);
  });

  it('the hint: on the strip\'s line, clear of R1 TEXT CHAT, and of a player name of 16 letters with its clan tag', async () => {
    const { box } = await composed(worst());
    const hint = box(GAME_DETAILS_POPUP.hint)!, chat = box('InfoTextC')!;
    expect(hint.y1).toBe(chat.y1);
    expect(chat.x0 - hint.x1).toBeGreaterThanOrEqual(8);
    const playername = design.controls.find((c) => c.name === 'playername')!;   // the strip's own name, at its scale 1
    expect(hint.x0 - (playername.x + width('[ABCD] abcdefghijklmnop', 1))).toBeGreaterThanOrEqual(4);
  });
});
