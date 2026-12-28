// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InspectorEditor } from '../../src/forge/panels/inspectorPanel';
import { buildScriptGraph, type ScriptGraphHooks, type ScriptGraphModel, type SequenceHooks } from '../../src/forge/panels/scriptGraph';

/**
 * The Program editor's node view shown for one program and then for another that LOOKS the same (the Forge review of
 * 2026-12-22, rows 17 and 18; product track, the editor's own panel).
 *
 * Row 17: the editor decided whether to rebuild its nodes from the owner's label, its event and the kinds of its steps;
 * nothing said WHICH object it was. Two objects that match -- two plain "Switch"es, a switch and its duplicate -- kept
 * the first one's input boxes, which still wrote to the first: the box showed the new value while the selected object
 * kept the old one, and the object selected before was changed.
 * Row 18: the sequence list was not redrawn where the new program had the same sequence names (the default names always
 * match, and so do two programs with none), and its buttons kept the hooks of the program they were drawn for: remove,
 * rename and + Sequence then changed the other program.
 */
describe('the Program editor shown for a second program that looks like the first', () => {
  beforeEach(() => { document.body.replaceChildren(); });

  const model = (id: string): ScriptGraphModel => ({
    id, owner: 'Switch', event: 'When pulled', steps: [{ do: 'wait', detail: 'Wait 1 s' }], selected: 0, locked: false, addKinds: [['wait', 'Wait']],
  });
  /** One program's hooks: its Wait step's seconds, set through `set`. */
  const hooksOf = (set: (v: string | number | boolean) => void): ScriptGraphHooks => ({
    select: () => undefined, insert: () => undefined, remove: () => undefined,
    rows: () => [{ label: 'Seconds', kind: 'number', value: 1, set, scriptStep: 0 } as unknown as InspectorEditor],
  });
  const typeInto = (root: HTMLElement, value: string): void => {
    const input = root.querySelector<HTMLInputElement>('.fx-sg-node input[type="number"]');
    expect(input, 'the step\'s number field is drawn in its node').not.toBeNull();
    input!.value = value;
    input!.dispatchEvent(new Event('input', { bubbles: true }));
    input!.dispatchEvent(new Event('change', { bubbles: true }));
  };

  it('row 17: a field of the second object writes to the second object, never to the first', () => {
    const g = buildScriptGraph(document);
    document.body.append(g.root);
    const first = vi.fn(), second = vi.fn();
    g.draw(model('object-a'), hooksOf(first), '');
    g.draw(model('object-b'), hooksOf(second), '');
    typeInto(g.root, '5');
    expect(first, 'the object shown before must not be written').not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith(5);
    // The same object drawn again (a redraw after its own edit) keeps its fields: nothing is rebuilt under a typing hand.
    const field = g.root.querySelector('.fx-sg-node input[type="number"]');
    g.draw(model('object-b'), hooksOf(second), '');
    expect(g.root.querySelector('.fx-sg-node input[type="number"]')).toBe(field);
  });

  it('row 18: the sequence list\'s buttons act on the program shown now, where the names are the same', () => {
    const g = buildScriptGraph(document);
    document.body.append(g.root);
    const hooks = (): SequenceHooks => ({ pick: vi.fn(), add: vi.fn(), rename: vi.fn(), remove: vi.fn() });
    const first = hooks(), second = hooks();
    const names = { names: ['sequence_1'], at: null, locked: false };
    g.setSequences({ ...names, id: 'object-a' }, first);
    g.setSequences({ ...names, id: 'object-b' }, second);
    const add = [...g.root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === '+ Sequence');
    expect(add, 'the + Sequence button is drawn').toBeDefined();
    add!.click();
    expect(first.add).not.toHaveBeenCalled();
    expect(second.add).toHaveBeenCalledTimes(1);
    g.root.querySelector<HTMLButtonElement>('.fx-sg-seq-open')!.click();          // the program's first sequence, run
    expect(first.pick).not.toHaveBeenCalled();
    expect(second.pick).toHaveBeenCalledWith(null);
  });

  it('row 18: with no id given (an older caller), buttons drawn for one program still act on the one shown now', () => {
    const g = buildScriptGraph(document);
    document.body.append(g.root);
    const hooks = (): SequenceHooks => ({ pick: vi.fn(), add: vi.fn(), rename: vi.fn(), remove: vi.fn() });
    const first = hooks(), second = hooks();
    g.setSequences({ names: [], at: null, locked: false }, first);
    g.setSequences({ names: [], at: null, locked: false }, second);               // the same words: the list is not redrawn
    [...g.root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === '+ Sequence')!.click();
    expect(first.add).not.toHaveBeenCalled();
    expect(second.add).toHaveBeenCalledTimes(1);
  });
});
