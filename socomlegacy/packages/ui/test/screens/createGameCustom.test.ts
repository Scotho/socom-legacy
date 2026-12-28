import { describe, expect, it } from 'vitest';
import {
  CREATE_GAME_CUSTOM_GATE, CreateGameCustom, customCaption, CUSTOM_HELP, type CustomEquipment,
} from '../../src/screens/createGameCustom';
import { createGameRig, HAVE, ROOM } from './createGameRig';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseRdr, Zar } from '@s2u/archive';
import { FONTS_RDR } from '@s2u/scene';
import { readTextFaces } from '../../src/index';
import { measureText } from '../../src/text/layout';
import { engineCodes } from '../../src/text/codes';

/**
 * CREATE-GAME-CUSTOM (a browser adaptation, no original; the rules are the viewer's `ROOM_BANS_ADAPTATION`): CREATE GAME's
 * EQUIPMENT row gains CUSTOM after No Bombs, on the disc's own `dlgCreateGame.rdr` and scripts (the rig's).
 */
const SQUARE = 'SQUARE' as const;
const FROSTFIRE = 7;

async function custom() {
  let held: CreateGameCustom | null = null;
  const r = createGameRig({ bans: () => held?.bans() ?? null });
  const opened: CustomEquipment[] = [];
  held = new CreateGameCustom({
    valve: (name) => r.valve(name), dialog: () => r.current(), node: (cmd) => r.parts.current?.nodeCommand(cmd),
    open: (c) => { opened.push(c); },
  });
  r.host.setBindingGate(CREATE_GAME_CUSTOM_GATE, held.gate);
  r.host.setNodeRewrite(CREATE_GAME_CUSTOM_GATE, held.rewrite);
  await r.enter();
  expect(r.current()).toBe(r.dialog);
  return { r, c: held, opened };
}

/** EQUIPMENT pressed until its text reads `text` (at most a whole turn). */
function until(r: Awaited<ReturnType<typeof custom>>['r'], text: string): void {
  r.go('Eq_limit');
  for (let i = 0; i < 7 && r.text('EQ_limitsDesc') !== text; i++) r.press('CROSS', 4);
  expect(r.text('EQ_limitsDesc')).toBe(text);
}

async function create(r: Awaited<ReturnType<typeof custom>>['r']): Promise<void> {
  r.go('gamename_btn');
  r.press('CROSS', 20);
  r.type('bans');
  await r.settle(10);
  r.go('SelectGames');
  r.press('CROSS', 10);
  if (r.focused() !== 'AVAILABLE_MISSIONS') r.press('LEFT', 8);
  for (let k = 0; k < 14 && r.list('AVAILABLE_MISSIONS').focus < FROSTFIRE; k++) r.press('DOWN', 3);
  r.press('CROSS', 8);
  r.press(SQUARE, 10);
  await r.settle(5);
  r.press(SQUARE, 10);
  await r.settle(3);
}

describe.runIf(HAVE)('CREATE GAME: EQUIPMENT\'s CUSTOM (CREATE-GAME-CUSTOM)', () => {
  // The value's box ends where the PLAY LIST starts: the caption is in the row's own case and as short as it reads --
  // what is set alone, with no 'Custom: ' before it ('Custom: 13 bans, 6 nades' ran past the box; the playtest, 2026-12-15).
  it('the caption: what is set, in the row\'s own case, without a prefix once something is set', () => {
    expect(customCaption({ items: [], grenades: 9 })).toBe('Custom: nothing set');
    expect(customCaption({ items: [60], grenades: 9 })).toBe('1 ban');
    expect(customCaption({ items: [], grenades: 6 })).toBe('6 nades');
    expect(customCaption({ items: [60, 64, 121], grenades: 3 })).toBe('3 bans, 3 nades');
  });

  it('the row\'s turn: the original\'s five, then CUSTOM, which opens the panel once; EQlimit stays 0 (no preset)', async () => {
    const { r, opened } = await custom();
    r.go('Eq_limit');
    const seen: string[] = [];
    for (let i = 0; i < 5; i++) { r.press('CROSS', 4); seen.push(r.text('EQ_limitsDesc')); }
    expect(seen).toEqual(['Pistols only', 'Shotguns only', 'Snipers only', 'No Bombs', 'Custom: nothing set']);
    expect(r.valve('EQlimit')).toBe(0);
    expect(opened).toEqual([{ items: [], grenades: 9 }]);
    expect(r.text('DescriptionText')).toBe(CUSTOM_HELP);
  });

  it('CUSTOM holds through another row\'s press (the scripts re-caption EQUIPMENT from EQlimit); X on it opens the panel again, no turn', async () => {
    const { r, c, opened } = await custom();
    until(r, 'Custom: nothing set');
    c.set({ items: [64, 60], grenades: 6 });
    expect(r.text('EQ_limitsDesc')).toBe('2 bans, 6 nades');
    r.go('players');
    r.press('CROSS', 4);
    r.go('FF_btn');
    r.press('CROSS', 4);
    expect(r.text('EQ_limitsDesc')).toBe('2 bans, 6 nades');
    r.go('Eq_limit');
    expect(r.text('DescriptionText')).toBe(CUSTOM_HELP);
    r.press('CROSS', 4);
    expect(opened.at(-1)).toEqual({ items: [60, 64], grenades: 6 });
    expect([r.valve('EQlimit'), r.text('EQ_limitsDesc')]).toEqual([0, '2 bans, 6 nades']);
  });

  it('the panel answering nothing banned at DEFAULT (9) ends CUSTOM: the original\'s No limitations again, and its own turn', async () => {
    const { r, c } = await custom();
    until(r, 'Custom: nothing set');
    c.set({ items: [60], grenades: 9 });
    c.set({ items: [], grenades: 9 });
    expect([r.valve('EQlimit'), r.text('EQ_limitsDesc'), c.bans()]).toEqual([0, 'No limitations', null]);
    r.go('Eq_limit');
    r.press('CROSS', 4);
    expect(r.text('EQ_limitsDesc')).toBe('Pistols only');
  });

  it('RESTORE DEFAULTS ends CUSTOM and empties its list', async () => {
    const { r, c } = await custom();
    until(r, 'Custom: nothing set');
    c.set({ items: [60], grenades: 3 });
    r.go('DefaultTourny');
    r.press('CROSS', 6);
    expect([r.valve('EQlimit'), r.text('EQ_limitsDesc'), c.bans()]).toEqual([0, 'No limitations', null]);
    until(r, 'Custom: nothing set');
  });

  it('CREATE sends the bans beside CreateGame1\'s fields while CUSTOM holds something; a preset sends none', async () => {
    const { r, c } = await custom();
    until(r, 'Custom: nothing set');
    c.set({ items: [64, 60], grenades: 6 });
    await create(r);
    expect(r.requests).toHaveLength(1);
    expect(r.requests[0]!.bans).toEqual({ items: [60, 64], grenades: 6 });
    expect(r.requests[0]!.gameName).toBe(`bans$~${ROOM.name}`);
  });

  it('a preset sends no bans', async () => {
    const { r } = await custom();
    until(r, 'Snipers only');
    await create(r);
    expect(r.requests).toHaveLength(1);
    expect('bans' in r.requests[0]!).toBe(false);
  });
});

/**
 * The caption's width in the disc's own text font (`font_text_01`, FONTS_RDR), against a value the row's box is known to
 * hold: FRIENDLY FIRE's 'Friendly Fire is enabled.' (the playtest's screen, 2026-12-15). A layout check of a browser
 * adaptation, by proportion -- not the box's own measure. `SOCOM_DISC`, else `SOCOM_PC_ROOT/game/disc`; neither, skipped.
 */
const DISC = [process.env.SOCOM_DISC, process.env.SOCOM_PC_ROOT ? resolve(process.env.SOCOM_PC_ROOT, 'game/disc') : undefined]
  .find((d) => d !== undefined && existsSync(resolve(d, FONTS_RDR.archive))) ?? null;
describe.skipIf(DISC === null)(`CREATE-GAME-CUSTOM: the caption's width in the disc's font${DISC === null ? ' (no SOCOM_DISC / SOCOM_PC_ROOT)' : ''}`, () => {
  it('every caption is narrower than FRIENDLY FIRE\'s own value', () => {
    const fz = Zar.parse(new Uint8Array(readFileSync(resolve(DISC!, FONTS_RDR.archive))));
    const face = readTextFaces(parseRdr(fz.data(fz.find(FONTS_RDR.member)!))).find((f) => f.name === 'font_text_01')!;
    const width = (t: string): number => measureText(face, engineCodes(t), 1).width;
    const held = width('Friendly Fire is enabled.');
    for (let n = 0; n <= 45; n++) for (const grenades of [9, 6, 3]) {
      const text = customCaption({ items: Array.from({ length: n }, (_, i) => i + 1), grenades });
      expect(width(text), text).toBeLessThan(held);
    }
    expect(width('Custom: 13 bans, 6 nades')).toBeGreaterThan(held);   // the caption that ran past the box
  });
});
