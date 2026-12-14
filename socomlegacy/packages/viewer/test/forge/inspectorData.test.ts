// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { buildInspector, dataRows, showInspectorData } from '../../src/forge/panels/inspectorPanel';
import { mapDataGroups } from '../../src/forge/mapData';
import { billboardSpecs } from '../../src/forge/mapDataBillboards';

/**
 * The Inspector's Data (a browser adaptation, FG.R2): every field of the selected object's own record, read only,
 * under its transform -- a map data item's as the disc gives it, a placement's as the editor keeps it.
 */
describe('the Inspector data', () => {
  it('flattens a record into named rows: nested by dots, a list of numbers on one line, numbers to three places', () => {
    expect(dataRows({ name: 'Safety', kind: 1, rect: { minX: 1.23456, maxX: 2 }, at: [1, 2.5, 3], sites: [{ team: 0 }], on: true, gone: undefined, f: () => 0 }))
      .toEqual([['name', 'Safety'], ['kind', '1'], ['rect.minX', '1.235'], ['rect.maxX', '2'], ['at', '[1, 2.5, 3]'], ['sites.0.team', '0'], ['on', 'true']]);
    expect(dataRows(null)).toEqual([]);
  });

  it('shows the rows under the transform, hidden with none', () => {
    const dom = buildInspector(document);
    expect(dom.body.contains(dom.data)).toBe(true);
    // FC2-4: his Inspector holds each in a fold of its own -- Transform, then Properties (inspectorPanel.ts:118; EDITOR-MAP
    // I2) -- where the rows were the body's own children: the rows still come under the transform.
    expect([...dom.body.children].indexOf(dom.data.closest('details.fx-inspect-section')!))
      .toBeGreaterThan([...dom.body.children].indexOf(dom.fields.closest('details.fx-inspect-section')!));
    expect(dom.fields.compareDocumentPosition(dom.data) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    showInspectorData(dom, [['name', 'Safety'], ['kind', '1 (EXTRACT_ZONE)']]);
    expect(dom.data.hidden).toBe(false);
    // PR #6: a key reads as words, the raw key its title (the Forge's owner (crispy, OT.R112), 2026-11-25: "every object's
    // properties exposed, read as a person reads them"; inspectorPanel `propertyWords`).
    expect([...dom.data.querySelectorAll('dt')].map((d) => d.textContent)).toEqual(['Name', 'Kind']);
    expect([...dom.data.querySelectorAll('dt')].map((d) => d.title)).toEqual(['name', 'kind']);
    expect([...dom.data.querySelectorAll('dd')].map((d) => d.textContent)).toEqual(['Safety', '1 (EXTRACT_ZONE)']);
    showInspectorData(dom, []);
    expect(dom.data.hidden).toBe(true);
  });

  it('a row drawn again unchanged acts for what is shown now (2026-12-13: "when I try to press bake as objects on a path folder, it bakes another path folder")', () => {
    const dom = buildInspector(document);
    const hit: string[] = [];
    const rows = (who: string) => [{ label: 'Bake', kind: 'button' as const, value: 'Bake as Objects', set: () => { hit.push(who); } },
      { label: 'Name', kind: 'text' as const, value: 'x', set: (v: unknown) => { hit.push(`${who}:${String(v)}`); } }];
    showInspectorData(dom, [], rows('Path 1'));
    const first = dom.data.querySelector<HTMLButtonElement>('button[aria-label="Bake"]')!;
    showInspectorData(dom, [], rows('Path 2'));                 // the same rows, another folder's: not drawn again
    expect(dom.data.querySelector('button[aria-label="Bake"]')).toBe(first);   // the same button kept
    first.click();
    expect(hit).toEqual(['Path 2']);
    const name = dom.data.querySelector<HTMLInputElement>('input[aria-label="Name"]')!;
    name.value = 'y';
    name.dispatchEvent(new Event('change'));
    expect(hit.at(-1)).toBe('Path 2:y');
  });

  it('an editable field is an input above the read-only rows, the rows it covers left out; a change commits it', () => {
    const dom = buildInspector(document);
    const set: unknown[] = [];
    showInspectorData(dom, [['zone.name', 'Safety'], ['zone.w', '100'], ['id', 'zone_1']], [
      { label: 'Name', kind: 'text', value: 'Safety', covers: ['zone.name'], set: (v) => set.push(v) },
      { label: 'Width', kind: 'number', value: 100, covers: ['zone.w'], set: (v) => set.push(v) },
      { label: 'Team', kind: 'select', value: 'A', options: [['A', 'SEAL'], ['B', 'Terrorist']], set: (v) => set.push(v) },
      { label: 'Locked', kind: 'check', value: false, set: (v) => set.push(v) },
    ]);
    // PR #6: the object's id first of all, in words (the Forge's owner (crispy, OT.R112), 2026-11-25: "for objects that
    // have an id, move the id at the top"); the editors still above the other read-only rows.
    expect([...dom.data.querySelectorAll('dt')].map((d) => d.textContent)).toEqual(['Id', 'Name', 'Width', 'Team', 'Locked']);
    const [name, width, team, locked] = [...dom.data.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')];
    (width as HTMLInputElement).value = '240'; width!.dispatchEvent(new Event('change'));
    name!.value = 'Safety2'; name!.dispatchEvent(new Event('change'));
    team!.value = 'B'; team!.dispatchEvent(new Event('change'));
    (locked as HTMLInputElement).checked = true; locked!.dispatchEvent(new Event('change'));
    expect(set).toEqual([240, 'Safety2', 'B', true]);
  });

  it('a choice made redraws its dependants at once, the choice kept focused; a field being typed in is left alone', () => {
    const dom = buildInspector(document);
    document.body.append(dom.data);
    const editors = (map: string, door: string) => [
      { label: 'Map', kind: 'select' as const, value: map, options: [['MP2', 'MP2'], ['MP73', 'MP73']] as const, set: () => {} },
      { label: 'Door', kind: 'select' as const, value: door, options: [['bdoor_4', 'bdoor_4'], ['door_ft1', 'door_ft1']] as const, set: () => {} },
      { label: 'Name', kind: 'text' as const, value: 'x', set: () => {} },
    ];
    showInspectorData(dom, [], editors('MP2', 'bdoor_4'));
    dom.data.querySelector<HTMLSelectElement>('select')!.focus();
    showInspectorData(dom, [], editors('MP73', 'door_ft1'));       // the Map changed while focused: its door follows
    const [map, door] = [...dom.data.querySelectorAll('select')];
    expect([map!.value, door!.value]).toEqual(['MP73', 'door_ft1']);
    expect(document.activeElement).toBe(map);                       // the focus kept on the choice
    dom.data.querySelector<HTMLInputElement>('input')!.focus();
    showInspectorData(dom, [], editors('MP2', 'bdoor_4'));         // typing in Name: not redrawn under it
    expect(dom.data.querySelector('select')!.value).toBe('MP73');
    dom.data.remove();
  });

  it('a map data item carries its own record to the Inspector: a tactical zone its rectangle and its kind named', () => {
    const groups = mapDataGroups({ tac: { points: [], zones: [{ name: 'Safety', kind: 1, minX: 0, minZ: 0, maxX: 10, maxZ: 20 }] } }, () => 0);
    const spec = billboardSpecs(groups, [])[0]!;
    expect(spec.data).toMatchObject({ name: 'Safety', kind: 1, kindName: 'EXTRACT_ZONE', minX: 0, maxZ: 20 });
  });
});

/**
 * A point's place as the Transform's Position row draws it (2026-12-12: "three fields, x, y, z. like a transform widget,
 * so that I can use the same drag/interaction ux"): `kind: 'xyz'`, its three axis fields scrubbed as the Transform's.
 */
describe('the Inspector’s xyz field', () => {
  it('draws three axis fields with their chips; a typed one sets all three, a scrub previews them', () => {
    const dom = buildInspector(document);
    const set: unknown[] = [];
    const previews: unknown[] = [];
    showInspectorData(dom, [], [{ label: 'Point 1', kind: 'xyz', value: [1, 2.5, -3], covers: ['measure.point.0'],
      set: (v) => set.push(v), previewPoint: (v) => previews.push(v) }]);
    const fields = [...dom.data.querySelectorAll<HTMLInputElement>('.fx-inspect-xyz input')];
    expect(fields.map((i) => i.value)).toEqual(['1', '2.5', '-3']);
    expect([...dom.data.querySelectorAll('.fx-inspect-xyz .fx-field')].map((l) => l.className)).toEqual(['fx-field fx-field--x', 'fx-field fx-field--y', 'fx-field fx-field--z']);
    expect(fields.map((i) => i.getAttribute('aria-label'))).toEqual(['Point 1 X', 'Point 1 Y', 'Point 1 Z']);
    expect(fields.every((i) => i.classList.contains('fx-stepper'))).toBe(true);   // scrubbed as the Transform's
    fields[1]!.value = '7';
    fields[1]!.dispatchEvent(new Event('change'));
    expect(set).toEqual([[1, 7, -3]]);
    fields[0]!.dispatchEvent(new CustomEvent('fx-scrub', { detail: { value: 4, cancelled: false } }));
    fields[0]!.dispatchEvent(new CustomEvent('fx-scrub', { detail: { value: 4, cancelled: true } }));
    expect(previews).toEqual([[4, 7, -3], null]);
  });
});
