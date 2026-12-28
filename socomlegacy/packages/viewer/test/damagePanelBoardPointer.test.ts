import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { damagePanelFrame, damagePanelRows, stageDamageWindow } from '../src/damagePanel';
import { noInput } from '../src/gamepad';
import { boardFit, boardLayout, DEFAULT_MODEL, Hud, modernScoreboardFit, type HudModel } from '../src/hud';
import type { DamageReport } from '../src/netPage';
import { SCORE_LAYOUT, SCORE_TOP, type ScoreRowInfo } from '../src/scoreboard';

/**
 * LATER 1914, DAMAGE_BOARD_HOVER_ADAPTATION (a BROWSER ADAPTATION, product track; the owner's ask via R239: "hovers that
 * show the details"): the real HUD gives the damage seat the pointer and the board's place (`HudState.boardPointer`), read
 * from the one fit the board is drawn at (`./hudLayout` `boardFit`, taken out of `boardLayout`). Nothing here changes what
 * the game does: `boardLayout`'s output is pinned to its digests at the base (agent/damage-hover 6c53a31f74).
 */

afterEach(() => { stageDamageWindow(undefined); });

const SIZES: Record<string, { width: number; height: number }> = {
  'newweapnbkrnd.tif': { width: 128, height: 64 }, 'font_text_01.tif': { width: 512, height: 128 }, white: { width: 1, height: 1 },
  'font_special_01.tif': { width: 256, height: 64 },
};
type Frame = { width: number; height: number };
const PS2: Frame = { width: 640, height: 448 }, WIDE: Frame = { width: 1920, height: 1080 };
const FRAMES: Frame[] = [PS2, WIDE, { width: 1280, height: 720 }, { width: 800, height: 600 }];
const PRESENTATIONS = ['ps2', 'native'] as const;

const shot = (part: number | null, dmg: number) => ({ part, dmg, weapon: 'M4A1' });
const report = (): DamageReport => ({
  round: 1, life: false,
  dealt: [
    { id: 3, name: 'Charlie', hits: 2, health: 60, kill: true, shots: [shot(0, 40), shot(3, 20)] },
    { id: 2, name: 'Bravo', hits: 1, health: 25, shots: [shot(null, 25)] },
  ],
  taken: [{ id: 2, name: 'Bravo', hits: 2, health: 40, shots: [shot(4, 30), shot(5, 10)] }, { id: -4, name: null, hits: 1, health: 9 }],
});
const roomRows: ScoreRowInfo[] = [
  { id: 1, name: 'Tester', team: 'seal', kills: 2, deaths: 1, score: 3, alive: true, self: true },
  { id: 5, name: 'Alpha', team: 'seal', kills: 0, deaths: 0, score: 0, alive: true, self: false, ping: 40 },
  { id: 2, name: 'Bravo', team: 'terrorist', kills: 1, deaths: 2, score: 1, alive: false, self: false, ping: 80 },
];
const base = { ...DEFAULT_MODEL, scoreboard: true, name: 'Tester' } as HudModel;
const withRows = { ...base, scoreRows: { rows: roomRows, spectators: ['Watcher'], wins: { seal: 1, terrorist: 0 } } } as unknown as HudModel;
/**
 * The frame pixel at the centre of team `t`'s row `k` on the room's board, the inverse of `scoreboardRowAt`'s map, in the
 * place read here independently of `boardFit` (PS2: none; Modern: `modernScoreboardFit` with the rows).
 */
const rowPixel = (f: Frame, p: 'ps2' | 'native', t: number, k: number): { x: number; y: number } => {
  const fit = p === 'native' ? modernScoreboardFit(f, SIZES, true) : { lift: 0, scale: 1 }, s = f.height / 448, L = SCORE_LAYOUT;
  const by = L.teams[t]!.y + L.rows.dy + L.rows.pitch * k;
  return { x: f.width / 2, y: ((by - SCORE_TOP) * fit.scale + SCORE_TOP - fit.lift) * s };
};
type Pres = 'ps2' | 'native';
/** The models the pin covers: no rows, the room's rows, the rows under a pointer (the ping hover), the damage panel lit. */
const MODELS: [string, (f: Frame, p: Pres) => HudModel][] = [
  ['bare', () => base],
  ['rows', () => withRows],
  ['rows+pointer@seal1', (f, p) => ({ ...withRows, pointer: rowPixel(f, p, 0, 1) })],
  ['rows+pointer@terrorist0', (f, p) => ({ ...withRows, pointer: rowPixel(f, p, 1, 0) })],
  ['rows+pointer@off', () => ({ ...withRows, pointer: { x: 2, y: 2 } })],
  ['damage', () => ({ ...base, damagePanel: { report: damagePanelRows(report()), hint: 'hint' } }) as unknown as HudModel],
  ['damage+rows+lit', () => ({ ...withRows, damagePanel: { report: damagePanelRows(report(), 2), hint: null } }) as unknown as HudModel],
  ['damage+rows+lit+pointer', (f, p) => ({ ...withRows, pointer: rowPixel(f, p, 0, 1), damagePanel: { report: damagePanelRows(report(), 1), hint: 'h' } }) as unknown as HudModel],
];
const digest = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);

/**
 * `boardLayout`'s output at the base (6c53a31f74, before `boardFit` was taken out), per frame, presentation and model.
 * The 32 of the boards that list a spectator (`rows` and `rows+pointer@...`) re-recorded 2026-12-22 for the spectators'
 * names in white (C-4, `SPECTATOR_RGB_READING`); with the old grey put back they hash to the old 32.
 */
const BASE_DIGESTS: Record<string, string> = {
  "1280x720 native bare": "31209c2c49c97d7c",
  "1280x720 native damage": "b331d682f2f4d1d1",
  "1280x720 native damage+rows+lit": "432a707a394cebb0",
  "1280x720 native damage+rows+lit+pointer": "8b874efb25fedf2a",
  "1280x720 native rows": "48a574c5664a09ac",
  "1280x720 native rows+pointer@off": "48a574c5664a09ac",
  "1280x720 native rows+pointer@seal1": "1d81796ee55f8e4b",
  "1280x720 native rows+pointer@terrorist0": "daa3654354f284fa",
  "1280x720 ps2 bare": "fe5dd2788550d9ba",
  "1280x720 ps2 damage": "313ca5139d59b7b8",
  "1280x720 ps2 damage+rows+lit": "4b49e22a9f44e399",
  "1280x720 ps2 damage+rows+lit+pointer": "f4a342a0c6fc6624",
  "1280x720 ps2 rows": "63b5a38d5a7e2ccb",
  "1280x720 ps2 rows+pointer@off": "63b5a38d5a7e2ccb",
  "1280x720 ps2 rows+pointer@seal1": "fa8866554d6d31d1",
  "1280x720 ps2 rows+pointer@terrorist0": "e351cc58fe317035",
  "1920x1080 native bare": "249002dd6a6219a8",
  "1920x1080 native damage": "179459375332c8df",
  "1920x1080 native damage+rows+lit": "8741b380071e4cd9",
  "1920x1080 native damage+rows+lit+pointer": "098f9e4d63a2ab20",
  "1920x1080 native rows": "9c81c3a6eebbb898",
  "1920x1080 native rows+pointer@off": "9c81c3a6eebbb898",
  "1920x1080 native rows+pointer@seal1": "bb16c05f7eb6d4c2",
  "1920x1080 native rows+pointer@terrorist0": "3d89425bb4b2aaa3",
  "1920x1080 ps2 bare": "aaeed6cfc324494e",
  "1920x1080 ps2 damage": "482ef67d05846f28",
  "1920x1080 ps2 damage+rows+lit": "02cb04b46cd2e012",
  "1920x1080 ps2 damage+rows+lit+pointer": "d546374790c5b842",
  "1920x1080 ps2 rows": "47fda49b64dff40b",
  "1920x1080 ps2 rows+pointer@off": "47fda49b64dff40b",
  "1920x1080 ps2 rows+pointer@seal1": "1f51d836747ad4c6",
  "1920x1080 ps2 rows+pointer@terrorist0": "7d8d736d00393bc6",
  "640x448 native bare": "9bf033c4cdbd3d33",
  "640x448 native damage": "73653b604d500be1",
  "640x448 native damage+rows+lit": "313ab8402a49f2b0",
  "640x448 native damage+rows+lit+pointer": "03210eb972754785",
  "640x448 native rows": "3f48d63dcae92a41",
  "640x448 native rows+pointer@off": "3f48d63dcae92a41",
  "640x448 native rows+pointer@seal1": "9394e87876697950",
  "640x448 native rows+pointer@terrorist0": "c31e65e031f2281e",
  "640x448 ps2 bare": "7d659bc7e7acee1c",
  "640x448 ps2 damage": "997c8c2e028f69d4",
  "640x448 ps2 damage+rows+lit": "c21a9ae4369ffdcc",
  "640x448 ps2 damage+rows+lit+pointer": "58c1fd5bfc84ff8b",
  "640x448 ps2 rows": "813eb9006f77d8ec",
  "640x448 ps2 rows+pointer@off": "813eb9006f77d8ec",
  "640x448 ps2 rows+pointer@seal1": "c88bb2b645de25c6",
  "640x448 ps2 rows+pointer@terrorist0": "d77364a837d5c732",
  "800x600 native bare": "3921d649cf370b8e",
  "800x600 native damage": "6e673cb659606fbb",
  "800x600 native damage+rows+lit": "5d94255d097ad7e0",
  "800x600 native damage+rows+lit+pointer": "5332267f40d769c2",
  "800x600 native rows": "7d29c0c5c589856f",
  "800x600 native rows+pointer@off": "7d29c0c5c589856f",
  "800x600 native rows+pointer@seal1": "09e089554f40b618",
  "800x600 native rows+pointer@terrorist0": "0b969ecba656a989",
  "800x600 ps2 bare": "a45a5a3d57964225",
  "800x600 ps2 damage": "6c4e03c47dda598c",
  "800x600 ps2 damage+rows+lit": "69443c38576067e8",
  "800x600 ps2 damage+rows+lit+pointer": "ad592bf7f7b22718",
  "800x600 ps2 rows": "2663d436456f77a6",
  "800x600 ps2 rows+pointer@off": "2663d436456f77a6",
  "800x600 ps2 rows+pointer@seal1": "0237453272980c4a",
  "800x600 ps2 rows+pointer@terrorist0": "cbd8e67d2610cc90",
};

describe('boardLayout: its output unchanged by the boardFit extraction (a before/after pin)', () => {
  it('every frame, both presentations, every model: the digest captured at the base', () => {
    const got: Record<string, string> = {};
    for (const f of FRAMES) for (const p of PRESENTATIONS) for (const [name, m] of MODELS) {
      got[`${f.width}x${f.height} ${p} ${name}`] = digest(boardLayout(f, m(f, p), SIZES, p));
    }
    expect(got).toEqual(BASE_DIGESTS);
  });

  it('the pin covers the ping hover: a pointer over a row draws its hover, off the rows nothing', () => {
    for (const f of FRAMES) for (const p of PRESENTATIONS) {
      const plain = digest(boardLayout(f, withRows, SIZES, p));
      const hovered = MODELS.filter(([n]) => n.startsWith('rows+pointer')).map(([, m]) => digest(boardLayout(f, m(f, p), SIZES, p)));
      expect(hovered.some((d) => d !== plain), `${f.width}x${f.height} ${p}`).toBe(true);
    }
  });
});

describe('boardFit: the place the board is drawn at', () => {
  it('PS2: no lift, no scale, whatever the frame', () => {
    for (const f of FRAMES) for (const m of [base, withRows]) expect(boardFit(f, m, SIZES, 'ps2')).toEqual({ lift: 0, scale: 1 });
  });
  it('Modern (native): modernScoreboardFit\'s lift and scale, measured with the room\'s rows when it has them', () => {
    for (const f of FRAMES) {
      for (const [m, rows] of [[base, false], [withRows, true]] as const) {
        const want = modernScoreboardFit(f, SIZES, rows);
        expect(boardFit(f, m, SIZES, 'native')).toEqual({ lift: want.lift, scale: want.scale });
      }
    }
  });
});

describe('the real Hud: boardPointer', () => {
  const px = (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(255) });
  const realHud = (f: Frame, presentation: 'ps2' | 'native', rows: boolean): Hud => {
    const hud = new Hud();
    hud.setBitmaps({ 'newweapnbkrnd.tif': px(128, 64), 'font_text_01.tif': px(512, 128), 'font_special_01.tif': px(256, 64) });
    hud.setPresentation(presentation);
    if (rows) hud.setScoreRows(roomRows, ['Watcher'], { seal: 1, terrorist: 0 });
    hud.setVisible(true);
    hud.setScoreboard(true);
    hud.layoutFrame(f, 0);
    return hud;
  };

  for (const presentation of PRESENTATIONS) {
    for (const rows of [false, true]) {
      it(`${presentation}${rows ? ', the room\'s rows' : ''}: the last frame, the pointer and the board's fit`, () => {
        for (const f of [PS2, WIDE]) {
          const hud = realHud(f, presentation, rows);
          const fit = presentation === 'native' ? modernScoreboardFit(f, hud.sizes(), rows) : { lift: 0, scale: 1 };
          expect(hud.boardPointer()).toEqual({ frame: f, pointer: null, lift: fit.lift, scale: fit.scale, widened: rows });
          hud.setPointer({ x: 300, y: 120 });
          const b = hud.boardPointer();
          expect(b).toEqual({ frame: f, pointer: { x: 300, y: 120 }, lift: fit.lift, scale: fit.scale, widened: rows });
          b.frame.width = 1; b.pointer!.x = 1;                                    // a copy: the HUD's own state is not the caller's
          expect(hud.boardPointer()).toEqual({ frame: f, pointer: { x: 300, y: 120 }, lift: fit.lift, scale: fit.scale, widened: rows });
          hud.setPointer(null);
          expect(hud.boardPointer().pointer).toBeNull();
        }
      });
    }
  }

  const page = { damageWindow: () => ({ kind: 'round' as const, report: report() }), screenUp: () => false };
  /** Row k's band as the real HUD draws it (`boardLayout` on its own model): the one quad the highlight adds, its centre. */
  const bandCentre = (hud: Hud, f: Frame, presentation: 'ps2' | 'native', k: number): { x: number; y: number } => {
    const m = hud.state().model as HudModel;
    const plain = boardLayout(f, { ...m, damagePanel: { report: damagePanelRows(report()), hint: null } } as HudModel, hud.sizes(), presentation);
    const lit = boardLayout(f, { ...m, damagePanel: { report: { ...damagePanelRows(report(), k), popover: undefined }, hint: null } } as HudModel, hud.sizes(), presentation);
    const extra = lit.quads.filter((q) => !plain.quads.some((p) => JSON.stringify(p) === JSON.stringify(q)));
    expect(extra).toHaveLength(1);
    return { x: extra[0]!.x, y: extra[0]!.y };
  };

  for (const presentation of PRESENTATIONS) {
    for (const rows of [false, true]) {
      it(`end to end, ${presentation}${rows ? ', the room\'s rows' : ''}: the pointer over a drawn damage row highlights that row`, () => {
        for (const f of [PS2, WIDE]) {
          const hud = realHud(f, presentation, rows);
          let t = 0;
          const frame = (over = {}) => damagePanelFrame(hud, page, new Set(), { ...noInput(), scoreboard: true, ...over }, false, 'pad', t += 16);
          frame({ inventory: true }); frame();                                    // SELECT held; the binding pressed, let go
          expect(hud.state().model.damagePanel?.report).toEqual(damagePanelRows(report(), 0));
          for (const k of [2, 1, 3, 0]) {
            hud.setPointer(bandCentre(hud, f, presentation, k));
            frame();
            expect(hud.state().model.damagePanel?.report, `${f.width}x${f.height} row ${k}`).toEqual(damagePanelRows(report(), k));
          }
        }
      });
    }
  }
});
