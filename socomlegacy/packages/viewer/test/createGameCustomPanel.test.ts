// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { NO_PAD, type PadSlotName } from '@s2u/ui';
import { bannedLines, CustomEquipmentPanel, CustomPanelModel, panelLines, PANEL_COLUMNS, refusalText } from '../src/createGameCustomPanel';
import { BANNABLE_ITEMS, SIDE_SLOT_CORE } from '../src/roomBans';
import { placeFrontEndCanvas } from '../src/frontEnd';

/** CREATE-GAME-CUSTOM's panel (a browser adaptation): its lines, its moves, its answer, its DOM and its pad. */
const pad = (...down: PadSlotName[]) => ({ down: new Set(down), stickX: 0, stickY: 0 });

describe('CREATE GAME CUSTOM: the panel', () => {
  it('its lines: the grenade limits, every bannable item once under its kind, CLEAR ALL and DONE', () => {
    const lines = panelLines();
    expect(lines[0]!.cells).toEqual([{ kind: 'grenades', value: 9 }, { kind: 'grenades', value: 6 }, { kind: 'grenades', value: 3 }]);
    expect(lines.at(-1)!.cells).toEqual([{ kind: 'clear' }, { kind: 'done' }]);
    const ids = lines.flatMap((l) => l.cells).flatMap((c) => (c.kind === 'item' ? [c.id] : []));
    expect([...ids].sort((a, b) => a - b)).toEqual([...BANNABLE_ITEMS]);
    expect(lines.every((l) => l.cells.length <= PANEL_COLUMNS)).toBe(true);
    expect(lines.filter((l) => l.title !== null).map((l) => l.title)).toEqual([
      'GRENADE LIMIT', 'ASSAULT RIFLES', 'SUBMACHINE GUNS', 'SHOTGUNS', 'MACHINE GUNS', 'SNIPER RIFLES', 'LAUNCHERS', 'GRENADES', 'EXPLOSIVES', 'GEAR',
    ]);
  });

  it('the model: starts on the row\'s list, toggles, picks a limit, clears, answers ascending', () => {
    const m = new CustomPanelModel({ items: [64, 60], grenades: 6 });
    expect(m.answer()).toEqual({ items: [60, 64], grenades: 6 });
    m.press();                                                           // DEFAULT (9)
    m.move('DOWN');                                                      // the first rifle (M16A2, 51)
    expect(m.focused()).toEqual({ kind: 'item', id: 51 });
    m.press();
    m.move('RIGHT'); m.move('RIGHT'); m.move('RIGHT'); m.move('RIGHT'); m.move('RIGHT'); m.move('RIGHT');   // clamped at the line's end
    expect(m.col).toBe(PANEL_COLUMNS - 1);
    expect(m.answer()).toEqual({ items: [51, 60, 64], grenades: 9 });
    for (let i = 0; i < 40; i++) m.move('DOWN');
    expect(m.focused()).toEqual({ kind: 'done' });                       // the column kept where the line has one
    m.move('LEFT');
    expect(m.press()).toBe(false);                                       // CLEAR ALL
    expect(m.answer()).toEqual({ items: [], grenades: 9 });
    m.move('RIGHT');
    expect(m.press()).toBe(true);                                        // DONE
  });

  it('the last open primary or equipment item of a side cannot be banned: the press refused, and why', () => {
    const sealPrimaries = [...SIDE_SLOT_CORE.seal.primary];
    const m = new CustomPanelModel({ items: sealPrimaries.slice(1), grenades: 9 });
    const last = sealPrimaries[0]!;
    m.focus(m.lines.findIndex((l) => l.cells.some((c) => c.kind === 'item' && c.id === last)), 0);
    while (!(m.focused().kind === 'item' && (m.focused() as { id: number }).id === last)) m.move('RIGHT');
    expect(m.press()).toBe(false);
    expect(m.banned.has(last)).toBe(false);
    expect(m.refused).toEqual({ side: 'seal', slot: 'primary' });
    expect(refusalText(m.refused!)).toBe('Keep at least one primary open for the SEALs.');
    expect(refusalText({ side: 'terrorist', slot: 'equipment' })).toBe('The terrorists need enough equipment left to fill three slots.');
    m.press();                                                           // still refused; unbanning another clears it
    m.focus(m.lines.findIndex((l) => l.cells.some((c) => c.kind === 'item' && c.id === sealPrimaries[1])), 0);
    while (!(m.focused().kind === 'item' && (m.focused() as { id: number }).id === sealPrimaries[1])) m.move('RIGHT');
    m.press();
    expect([m.banned.has(sealPrimaries[1]!), m.refused]).toEqual([false, null]);
  });

  it('the DOM: drawn with the disc\'s names; a click bans, DONE answers and removes it', () => {
    const answers: unknown[] = [];
    const panel = new CustomEquipmentPanel({ doc: document, names: () => new Map([[60, 'M14'], [64, 'SA-80 A2']]) });
    panel.open({ items: [], grenades: 9 }, (c) => { answers.push(c); });
    expect(panel.hosting()).toBe(true);
    const cell = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('.s2u-cgc__cell')].find((b) => b.textContent === text)!;
    expect(cell('DEFAULT (9)').classList.contains('is-on')).toBe(true);
    cell('M14').click();
    cell('6').click();
    expect(cell('M14').classList.contains('is-banned')).toBe(true);
    expect(cell('#58')).toBeDefined();                                   // no name read: the id
    cell('DONE').click();
    expect(answers).toEqual([{ items: [60], grenades: 6 }]);
    expect(document.querySelector('.s2u-cgc')).toBeNull();
  });

  it('the pad: a press held from the row is no press; X bans; TRIANGLE is DONE; the menus wait for the release', () => {
    const answers: unknown[] = [];
    const panel = new CustomEquipmentPanel({ doc: document });
    panel.open({ items: [], grenades: 9 }, (c) => { answers.push(c); });
    panel.pad(pad('CROSS'));                                             // the row's X, still held
    panel.pad(NO_PAD);
    panel.pad(pad('DOWN'));
    panel.pad(NO_PAD);
    panel.pad(pad('CROSS'));                                             // the first rifle banned
    panel.pad(NO_PAD);
    panel.pad(pad('TRIANGLE'));
    expect(answers).toEqual([{ items: [51], grenades: 9 }]);
    expect(panel.hosting()).toBe(true);                                  // TRIANGLE still down
    panel.pad(NO_PAD);
    expect(panel.hosting()).toBe(false);
  });

  it('drawn over the game\'s own screen (the front end\'s canvas, z-index 1000), under the loading cover (19000)', () => {
    const canvas = document.createElement('canvas');
    placeFrontEndCanvas(canvas);
    const panel = new CustomEquipmentPanel({ doc: document });
    panel.open({ items: [], grenades: 9 }, () => {});
    const z = Number(document.querySelector<HTMLElement>('.s2u-cgc')!.style.zIndex);
    expect(z).toBeGreaterThan(Number(canvas.style.zIndex));
    expect(z).toBeLessThan(19000);
    panel.close();
  });

  it('BANNED sits on its own line above the name, never over it; every cell keeps room for it', () => {
    const panel = new CustomEquipmentPanel({ doc: document });
    panel.open({ items: [], grenades: 9 }, () => {});
    const css = document.getElementById('s2u-cgc-style')!.textContent!;
    const rule = (sel: string) => new RegExp(`${sel.replace(/[.:]/g, (c) => `\\${c}`)}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
    const mark = rule('.s2u-cgc__cell.is-banned::before');
    expect(mark).toContain("content: 'BANNED'");
    expect(mark).not.toContain('absolute');                              // in the flow: a line of its own
    expect(mark).toMatch(/display:\s*block/);
    expect(css).not.toContain('is-banned::after');                       // the old corner mark, over the name, is gone
    const cell = rule('.s2u-cgc__cell');
    expect(Number(/min-height:\s*(\d+)px/.exec(cell)?.[1])).toBeGreaterThanOrEqual(40);   // two lines, banned or not: nothing moves
    panel.close();
  });

  it('bannedLines: the details popup\'s BANNED lines -- a short title a kind, in the panel\'s order, the disc\'s names (else #id)', () => {
    const names = new Map([[60, 'M14'], [64, 'SA-80 A2'], [31, 'HK5']]);
    expect(bannedLines([64, 31, 60], names)).toEqual([{ title: 'RIFLES', names: ['M14', 'SA-80 A2'] }, { title: 'SMGS', names: ['HK5'] }]);
    expect(bannedLines([60], null)).toEqual([{ title: 'RIFLES', names: ['#60'] }]);
    expect(bannedLines([], names)).toEqual([]);
    // every bannable item lands in exactly one line, under a title of 12 letters at most (the popup's label column)
    const all = bannedLines([...BANNABLE_ITEMS], null);
    expect(all.flatMap((l) => l.names).sort()).toEqual(BANNABLE_ITEMS.map((id) => `#${id}`).sort());
    expect(all.every((l) => l.title.length <= 12)).toBe(true);
  });

  it('names read after the panel opened: refreshNames relabels its cells (the ids until then)', () => {
    let names: ReadonlyMap<number, string> | null = null;
    const panel = new CustomEquipmentPanel({ doc: document, names: () => names });
    panel.open({ items: [], grenades: 9 }, () => {});
    const labels = () => [...document.querySelectorAll<HTMLButtonElement>('.s2u-cgc__cell')].map((b) => b.textContent);
    expect(labels()).toContain('#60');
    names = new Map([[60, 'M14']]);
    panel.refreshNames();
    expect(labels()).toContain('M14');
    expect(labels()).not.toContain('#60');
    expect(labels()).toContain('#64');                                    // a name not read stays its id
    panel.close();
    panel.refreshNames();                                                // closed: nothing to do
  });

  it('NO-NONE: a ban or a lower grenade limit that would leave a side short of three slots of equipment is refused', () => {
    const m = new CustomPanelModel({ items: [122, 123, 194], grenades: 9 });   // smoke, flashbang, 2X AMMO banned: FRAG and HE carry it at 9
    const to = (want: (c: ReturnType<typeof m.focused>) => boolean) => {
      for (let li = 0; li < m.lines.length; li++) for (let ci = 0; ci < m.lines[li]!.cells.length; ci++) if (want(m.lines[li]!.cells[ci]!)) { m.focus(li, ci); return; }
      throw new Error('no such cell');
    };
    to((c) => c.kind === 'grenades' && c.value === 3);
    m.press();                                                            // 1 lethal slot + a mine: two
    expect(m.grenades).toBe(9);
    expect(m.refused?.slot).toBe('equipment');
    to((c) => c.kind === 'grenades' && c.value === 6);
    m.press();                                                            // 2 + the mine: taken
    expect([m.grenades, m.refused]).toEqual([6, null]);
    to((c) => c.kind === 'item' && c.id === 153);
    m.press();                                                            // the SEALs' mine: refused
    expect(m.banned.has(153)).toBe(false);
    expect(m.refused).toEqual({ side: 'seal', slot: 'equipment' });
  });

  it('the header counts what is set, and follows each press', () => {
    const panel = new CustomEquipmentPanel({ doc: document });
    panel.open({ items: [60, 64], grenades: 6 }, () => {});
    const status = () => document.querySelector('.s2u-cgc__status')!.textContent;
    expect(status()).toBe('2 BANNED · 6 NADES');
    document.querySelector<HTMLButtonElement>('.s2u-cgc__cell.is-banned')!.click();     // unban one
    expect(status()).toBe('1 BANNED · 6 NADES');
    panel.close();
    panel.open({ items: [], grenades: 9 }, () => {});
    expect(status()).toBe('NOTHING SET');
    panel.close();
  });

  it('Escape is DONE', () => {
    const answers: unknown[] = [];
    const panel = new CustomEquipmentPanel({ doc: document });
    panel.open({ items: [60], grenades: 3 }, (c) => { answers.push(c); });
    document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
    expect(answers).toEqual([{ items: [60], grenades: 3 }]);
    expect(document.querySelector('.s2u-cgc')).toBeNull();
  });
});
