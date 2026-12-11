// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { RdrNode } from '@s2u/archive';
import { arsenalOf, ITEM, type Loadout, type MapArsenal } from '@s2u/scene';
import type { SimKits } from '../../src/loadout';
import { DEFAULT_SETTINGS, type ArsenalSetting } from '../../src/forge/layout';
import { buildArsenalSection } from '../../src/forge/panels/arsenalSection';
import { buildSettings, formatSetting, MAP_SETTING_ROWS, settingsMenuSection, type SettingsMenuHooks } from '../../src/forge/panels/settingsPanel';

/**
 * The Map Settings panel's match rows (CREATE GAME's RESPAWN and EQlimit, research 348 and 362) and its Weapons &
 * equipment section (`../../src/forge/panels/arsenalSection`, a browser adaptation over `./arsenalSetting`'s edits).
 */
const rec = (...pairs: [string, RdrNode][]): RdrNode[] => pairs.flatMap(([k, v]) => [k, Array.isArray(v) ? v : [v]]);
const weapon = (name: string, id: number, extra: [string, RdrNode][] = []): RdrNode[] => rec(
  ['InternalName', name], ['DisplayName', name.toUpperCase()], ['ID', String(id)], ['NumMags', '3'], ['Ammo_Capacity', '30'],
  ['AMMO_TYPES', [rec(['NAME', '5.56 x 45mm'])]], ['ModelName', name.toLowerCase()], ['IconTextureName', `${name}_icon.tif`], ...extra,
);
const arsenal = arsenalOf(['ZAMMO', [rec(['InternalName', '5.56 x 45mm'], ['ID', '8'])], 'ZWEAPON', [
  weapon('M4A1', 54), weapon('AK-47', 58), weapon('Mark 23', 15), weapon('M9', 5), weapon('M67', 121), weapon('HE', 126),
  weapon('C4', 151), weapon('LAW', 145, [['SlotCost', '2']]), weapon('M203 HE', 171), weapon('Double Ammo Load', 194),
]]);
const SEAL: Loadout = [54, 15, 121, 126, 194];
const map: MapArsenal = {
  valves: new Map([['Enable_m4Acarbine', 1], ['Enable_ak47', 8], ['Enable_Mark23', 1], ['Enable_beretta_m9', 8], ['Enable_frag', 9], ['Enable_HEgren', 9], ['Enable_c4', 0]]),
  selectable: { seal: [], terrorist: [] },
  kits: { seal: [{ type: 's1', character: 'c', loadout: SEAL }], terrorist: [{ type: 't1', character: 'c', loadout: [58, 5, 121, 126, 194] }] },
};
const kits = { table: { arsenal }, map } as unknown as SimKits;

describe('Map Settings: the match rows', () => {
  it('the lobby creator\'s own settings are no rows of the dock or the START menu (the owner, 2026-11-25); their words still format', () => {
    const lobbys = ['players', 'rounds', 'roundSeconds', 'friendlyFire', 'respawn', 'eqLimit', 'npcBehaviour'];
    expect(MAP_SETTING_ROWS.map((r) => r.id).filter((id) => lobbys.includes(id))).toEqual([]);
    expect(formatSetting('respawn', { ...DEFAULT_SETTINGS, respawn: true }, 0)).toBe('On');
    expect(['None', 'Pistols only', 'Shotguns only', 'Snipers only', 'No bombs'].map((_, i) => formatSetting('eqLimit', { ...DEFAULT_SETTINGS, eqLimit: i }, 0)))
      .toEqual(['None', 'Pistols only', 'Shotguns only', 'Snipers only', 'No bombs']);
    const dom = buildSettings(document);
    expect(dom.body.contains(dom.respawnIn) || dom.body.contains(dom.eqSel)).toBe(false);
    const hooks: SettingsMenuHooks = {
      settings: () => DEFAULT_SETTINGS, discFar: () => 0, gameTypeLabel: () => '', cycleGameType: () => {}, resetFog: () => {}, resetLighting: () => {},
      locked: () => false, step: () => {},
    };
    const ids = settingsMenuSection(hooks).map((i) => i.id);
    for (const id of lobbys) expect(ids, id).not.toContain(`setting-${id}`);
  });
});

describe('Map Settings: Weapons & equipment', () => {
  const changes: (ArsenalSetting | null)[] = [];
  const make = () => {
    const s = buildArsenalSection(document);
    s.onChange((next) => changes.push(next));
    return s;
  };

  it('says so on a map with no arsenal, and draws no grid', () => {
    const s = make();
    s.draw({ setting: null, kits: null, locked: false });
    // PR #6: one row, Arsenal -- "None on this map" (the Forge's owner (crispy, OT.R112), 2026-11-25: "there should be no mix,
    // only sub sections as header titles"; the note's words became the row's).
    expect(s.body.textContent).toMatch(/Arsenal\s*None on this map/);
    expect(s.body.querySelectorAll('input[data-side]').length).toBe(0);
  });

  it('draws a row an enabling valve each item, its sides\' bits as the map\'s; launcher rounds left to their launcher', () => {
    const s = make();
    s.draw({ setting: null, kits, locked: false });
    const row = (valve: string) => s.body.querySelector<HTMLElement>(`[data-valve="${valve}"]`);
    expect(row('Enable_c4')).not.toBeNull();
    expect(row('Enable_203HE')).toBeNull();                                  // the menu rewrites the round valves itself
    const box = (valve: string, side: string) => row(valve)!.querySelector<HTMLInputElement>(`input[data-side="${side}"]`)!;
    expect([box('Enable_m4Acarbine', 'seal').checked, box('Enable_m4Acarbine', 'terrorist').checked]).toEqual([true, false]);
    expect([box('Enable_HEgren', 'seal').checked, box('Enable_HEgren', 'terrorist').checked]).toEqual([true, true]);
    changes.length = 0;
    box('Enable_c4', 'seal').checked = true;
    box('Enable_c4', 'seal').dispatchEvent(new Event('change'));
    expect(changes).toEqual([{ valves: { Enable_c4: 1 }, kits: { seal: [], terrorist: [] } }]);
  });

  it('presets, kit slots and Map\'s own write through the same edits; a refusal is shown', () => {
    const s = make();
    s.draw({ setting: null, kits, locked: false });
    changes.length = 0;
    // PR #6: a preset is a row with its switch (a checkbox named by its aria-label), on while what it does holds (the Forge's
    // owner (crispy, OT.R112), 2026-11-25: sub-sections and rows only), where it was a lit chip with aria-pressed.
    const breach = (): HTMLInputElement => s.body.querySelector<HTMLInputElement>('input[type="checkbox"][data-preset="breach"]')!;
    expect([breach().checked, breach().getAttribute('aria-label')]).toEqual([false, 'C4 in ARMORY']);
    // The section is not in the document here, where jsdom's click runs no checkbox activation: the switch is flipped as
    // a click flips it, and its change sent.
    const flip = (): void => { const box = breach(); box.checked = !box.checked; box.dispatchEvent(new Event('change')); };
    flip();
    expect(changes.pop()).toEqual({ valves: { Enable_c4: 9 }, kits: { seal: [], terrorist: [] } });
    // Drawn with it on: lit, and a second click undoes it (the map's own).
    s.draw({ setting: { valves: { Enable_c4: 9 }, kits: { seal: [], terrorist: [] } }, kits, locked: false });
    expect(breach().checked).toBe(true);
    flip();
    expect(changes.pop()).toBeNull();
    s.draw({ setting: null, kits, locked: false });
    const slot = s.body.querySelector<HTMLSelectElement>('select[data-kit-side="terrorist"][data-kit-slot="4"]')!;
    expect([...slot.options].map((o) => o.value)).toEqual(expect.arrayContaining(['', String(ITEM.C4)]));
    expect([...slot.options].map((o) => o.value)).not.toContain('54');      // a rifle is no equipment
    slot.value = String(ITEM.C4);
    slot.dispatchEvent(new Event('change'));
    expect(changes.pop()).toEqual({ valves: { Enable_c4: 8 }, kits: { seal: [], terrorist: [{ slot: 4, id: ITEM.C4 }] } });
    // A pick the menu refuses (C4 not the SEALs') is named under the section.
    s.draw({ setting: { valves: {}, kits: { seal: [{ slot: 4, id: ITEM.C4 }], terrorist: [] } }, kits, locked: false });
    expect(s.body.querySelector('.fx-arsenal-refused')!.textContent).toMatch(/SEAL s1: pick 1 \(slot 5, C4\) refused/);
    s.body.querySelector<HTMLButtonElement>('[data-arsenal-reset]')!.click();
    expect(changes.pop()).toBeNull();
    s.draw({ setting: null, kits, locked: true });
    expect([...s.body.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement>('input, button, select')].every((e) => e.disabled)).toBe(true);
  });
});
